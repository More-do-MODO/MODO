// Supertonic 2 runs entirely in this worker, including on devices without WebGPU.
import { modelFiles } from "./model-files.js";
import * as cpuOrt from "./tts-assets/ort.wasm.bundle.min.mjs";
let ort = cpuOrt; // GPU 모드면 바꿔요

const assets = new URL("./tts-assets/", import.meta.url);
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: new URL("ort-wasm-simd-threaded.wasm", assets).href };

let cpuOnly = false, onGpu = false; // GPU에서 실패하면 CPU만 써요

async function load(id) {
  const read = await modelFiles(status => postMessage({id, ...status}));
  // GPU 모드(npm run dev:gpu)이고 브라우저가 GPU를 쓸 수 있으면 목소리도 GPU에서 만들어요
  const server = await fetch("/api/status").then(r => r.json()).catch(() => ({}));
  const gpu = !!(!cpuOnly && server.gpu && navigator.gpu && await navigator.gpu.requestAdapter({powerPreference:"high-performance"}));
  onGpu = gpu; // 지금 GPU를 쓰는지 기억
  ort = cpuOrt; // 기본은 CPU
  if (gpu) {
    ort = await import("./tts-assets/ort.webgpu.bundle.min.mjs");
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = await read("ort-gpu.wasm");
  }
  console.log("목소리 생성 장치:", gpu ? "GPU" : "CPU");
  async function json(name) {
    return JSON.parse(new TextDecoder().decode(await read(name)));
  }
  async function session(name) {
    return ort.InferenceSession.create(await read(name + ".onnx"), {executionProviders: gpu ? ["webgpu", "wasm"] : ["wasm"]});
  }
  const {ae, ttl} = await json("tts.json");
  const index = await json("unicode_indexer.json");
  const style = ({data, dims}) => new ort.Tensor("float32", Float32Array.from(data.flat(Infinity)), dims);
  // Load one network at a time to avoid keeping multiple full weight buffers in JS.
  const styles = new Map(); // 한 번 읽은 목소리 보관
  async function voiceStyle(name) { // 고른 목소리 읽기
    if (!styles.has(name)) { // 처음 쓰는 목소리면
      const voice = await json(name + ".json"); // 파일 받기
      styles.set(name, {style_dp: style(voice.style_dp), style_ttl: style(voice.style_ttl)}); // 보관
    } // 받기 끝
    return styles.get(name); // 돌려주기
  } // 목소리 읽기 끝
  return {
    voiceStyle,
    rate: ae.sample_rate,
    stride: ae.base_chunk_size * ttl.chunk_compress_factor,
    channels: ttl.latent_dim * ttl.chunk_compress_factor,
    index,
    predictor: await session("duration_predictor"),
    encoder: await session("text_encoder"),
    estimator: await session("vector_estimator"),
    vocoder: await session("vocoder")
  };
}

const mask = n => new ort.Tensor("float32", new Float32Array(n).fill(1), [1, 1, n]);
const scalar = n => new ort.Tensor("float32", Float32Array.of(n), [1]);

function noise(channels, frames) {
  const values = new Float32Array(channels * frames);
  for (let i = 0; i < values.length; i += 2) {
    const radius = Math.sqrt(-2 * Math.log(1 - Math.random()));
    const angle = 2 * Math.PI * Math.random();
    values[i] = radius * Math.cos(angle);
    values[i+1] = radius * Math.sin(angle);
  }
  return new ort.Tensor("float32", values, [1, channels, frames]);
}

async function run(session, inputs) {
  const result = await session.run(inputs);
  return result[session.outputNames[0]];
}

const speed = 1.04;
const steps = 5; // 합성 반복 횟수: 줄이면 빨라지고 음질은 조금 거칠어져요

function prepareAudio(wave, rate) {
  // The model already pads both ends. Leave a short breath between sentences.
  let start = 0, end = wave.length;
  while (start < end && Math.abs(wave[start]) < 0.002) start++;
  while (end > start && Math.abs(wave[end - 1]) < 0.002) end--;
  if (start === end) throw new Error("Empty speech");
  const pcm = wave.slice(Math.max(0, start - Math.round(rate * 0.07)), end + Math.round(rate * 0.16));
  let peak = 0, energy = 0;
  for (const sample of pcm) {
    peak = Math.max(peak, Math.abs(sample));
    energy += sample * sample;
  }
  if (!Number.isFinite(energy)) throw new Error("Invalid speech samples");
  const gain = Math.min(2, 0.94 / peak, 0.075 / Math.sqrt(energy / pcm.length));
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return pcm;
}

async function generate(id, text, voice) {
  const {rate, stride, channels, index, voiceStyle, predictor, encoder, estimator, vocoder} = model;
  const {style_dp, style_ttl} = await voiceStyle(voice);
  // The indexer expects decomposed Hangul, including separate final consonants.
  const tokens = Array.from("<ko>" + text.normalize("NFKD") + "</ko>", ch => {
    const token = index[ch.codePointAt(0)];
    return BigInt(token >= 0 ? token : index[32]);
  });
  const text_ids = new ort.Tensor("int64", BigInt64Array.from(tokens), [1, tokens.length]);
  const text_mask = mask(tokens.length);
  const duration = (await run(predictor, {text_ids, text_mask, style_dp})).data[0] / speed;
  if (!(duration > 0 && duration <= 45)) throw new Error("Invalid speech duration");
  const samples = Math.floor(duration * rate);
  const frames = Math.ceil(samples / stride);
  const text_emb = await run(encoder, {text_ids, text_mask, style_ttl});
  const inputs = {text_emb, style_ttl, text_mask, latent_mask:mask(frames), total_step:scalar(steps)};
  let latent = noise(channels, frames);
  for (let step = 0; step < steps; step++) {
    // A single-threaded WASM call blocks worker messages until we yield.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (id !== active) return;
    latent = await run(estimator, {...inputs, noisy_latent:latent, current_step:scalar(step)});
  }
  const output = await run(vocoder, {latent});
  const pcm = prepareAudio(output.data.subarray(0, samples), rate);
  postMessage({id, rate, pcm}, [pcm.buffer]);
}

let model, active;
self.onmessage = async ({data:{id, text, voice = "F3"}}) => {
  active = id;
  if (!text) return;
  for (;;) { // GPU에서 실패하면 CPU로 한 번 더
    try {
      if (!model) {
        model = await load(id);
        postMessage({id, ready:true});
      }
      if (id === active) await generate(id, text, voice);
      return; // 성공
    } catch (error) {
      console.error("목소리 오류:", error); // F12 콘솔에서 이유 확인
      if (!onGpu) return postMessage({id, error:error.message || "Speech synthesis failed"}); // CPU도 실패
      cpuOnly = true; onGpu = false; model = undefined; // CPU로 처음부터
    }
  }
};
