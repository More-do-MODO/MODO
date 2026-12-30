// Supertonic 2 runs entirely in this worker, including on devices without WebGPU.
import { modelFiles } from "./model-files.js";
import * as ort from "./tts-assets/ort.wasm.bundle.min.mjs";

const assets = new URL("./tts-assets/", import.meta.url);
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: new URL("ort-wasm-simd-threaded.wasm", assets).href };

async function load(id) {
  const read = await modelFiles(status => postMessage({id, ...status}));
  async function json(name) {
    return JSON.parse(new TextDecoder().decode(await read(name)));
  }
  async function session(name) {
    return ort.InferenceSession.create(await read(name + ".onnx"), {executionProviders:["wasm"]});
  }
  const {ae, ttl} = await json("tts.json");
  const index = await json("unicode_indexer.json");
  const voice = await json("F3.json");
  const style = ({data, dims}) => new ort.Tensor("float32", Float32Array.from(data.flat(Infinity)), dims);
  // Load one network at a time to avoid keeping multiple full weight buffers in JS.
  return {
    rate: ae.sample_rate,
    stride: ae.base_chunk_size * ttl.chunk_compress_factor,
    channels: ttl.latent_dim * ttl.chunk_compress_factor,
    index, style_dp: style(voice.style_dp), style_ttl: style(voice.style_ttl),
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
const steps = 8;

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

async function generate(id, text) {
  const {rate, stride, channels, index, style_dp, style_ttl, predictor, encoder, estimator, vocoder} = model;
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
self.onmessage = async ({data:{id, text}}) => {
  active = id;
  if (!text) return;
  try {
    if (!model) {
      model = await load(id);
      postMessage({id, ready:true});
    }
    if (id === active) await generate(id, text);
  } catch (error) {
    postMessage({id, error:error.message || "Speech synthesis failed"});
  }
};
