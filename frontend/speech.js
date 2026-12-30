import { sentences } from "./pronunciation.js";
import { PITCH } from "./persona.js";

function systemVoice(text, signal, pitch) {
  return new Promise((resolve,reject) => {
    const synth = window.speechSynthesis;
    if (!synth) return reject(new Error("No device voice"));
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = "ko-KR";
    speech.pitch = pitch; // 기기 음성도 높낮이는 다르게
    const voice = synth.getVoices().find(v => v.localService && /^ko\b/i.test(v.lang));
    if (!voice) return reject(new Error("No local Korean voice"));
    speech.voice = voice;
    const cancel = () => { synth.cancel(); done(); };
    const timeout = setTimeout(cancel,90000);
    function done(error) {
      clearTimeout(timeout);
      signal.removeEventListener("abort",cancel);
      if (error) reject(error);
      else resolve();
    }
    signal.addEventListener("abort",cancel,{once:true});
    speech.onend = () => done();
    speech.onerror = () => done(new Error("Device voice failed"));
    synth.speak(speech);
  });
}

function play(context, buffer, signal, pitch) {
  return new Promise((resolve,reject) => {
    const source = context.createBufferSource();
    source.buffer = buffer;
    if (source.playbackRate) source.playbackRate.value = pitch; // 고른 높낮이로 재생
    source.connect(context.destination);
    const cancel = () => { source.stop(); finish(); };
    function finish(error) {
      source.disconnect();
      signal.removeEventListener("abort",cancel);
      source.onended = null;
      if (error) reject(error);
      else resolve();
    }
    signal.addEventListener("abort",cancel,{once:true});
    source.onended = () => finish();
    try { source.start(); } catch (err) { finish(err); }
  });
}

// One pending synthesis at a time. Reuse initialized sessions across turns.
function synthesizer(notice) {
  let worker, ready = false, serial = 0;
  function close() {
    worker?.terminate();
    worker = undefined;
    ready = false;
  }
  function render(text, signal, voice) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      worker ??= new Worker(new URL("./tts-worker.js", import.meta.url), {type:"module"});
      let timer;
      function finish(error, data) {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        worker.onmessage = worker.onerror = null;
        if (error) {
          if (!ready || !signal.aborted) close();
          else worker.postMessage({id:0});
          reject(error);
        } else resolve(data);
      }
      function cancel() { finish(signal.reason); }
      function watch() {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new Error("Speech timeout")), 90000);
      }
      signal.addEventListener("abort", cancel, {once:true});
      worker.onerror = () => finish(new Error("Speech worker failed"));
      worker.onmessage = ({data}) => {
        if (id !== data.id) return;
        watch();
        if (data.error) finish(new Error(data.error));
        else if (data.pcm) finish(null, data);
        else if (data.ready) {
          ready = true;
          notice("목소리를 만들고 있어요…");
        } else if (data.retry) {
          notice("일부 음성 파일을 다시 받고 있어요…");
        } else if (data.progress != null) {
          notice("음성 모델 준비 중 · " + data.progress + "%");
        }
      };
      watch();
      worker.postMessage({id, text, voice, pitch: PITCH[voice] || 1});
    });
  }
  return {render, close};
}

export function voiceReader(notice) {
  let context, current;
  let voice = "F3"; // 고른 목소리
  const engine = synthesizer(notice);
  const cache = new Map();
  function prepare() {
    if (!window.AudioContext) return;
    try {
      context ??= new AudioContext();
      if (context.state !== "running") context.resume().catch(()=>{});
    } catch { /* A local system voice may still be available. */ }
  }
  let loading, loadedFor; // 준비 중인 작업, 준비가 끝난 목소리
  // 음성 모델을 미리 받아 두고 짧게 한 번 만들어 봐요. 같은 목소리를 준비 중이면 그 작업을 같이 기다려요.
  function load() {
    if (loadedFor === voice) return Promise.resolve(); // 이미 준비됨
    if (loading?.voice === voice && !loading.job.signal.aborted) return loading.promise; // 준비하는 중
    stop(); // 다른 작업 멈추기
    const job = current = new AbortController(); // 이번 준비 작업
    const chosen = voice; // 준비할 목소리
    const promise = engine.render("네.", job.signal, chosen) // 첫 합성까지 해 두면 다음이 빨라요
      .then(() => { loadedFor = chosen; }) // 성공하면 기억
      .finally(() => { if (current === job) { current = null; notice(); } }); // 정리
    loading = {voice: chosen, job, promise}; // 진행 상황 기억
    return promise;
  }
  function stop() {
    const job = current;
    current = null;
    job?.abort();
    if (job) notice();
  }
  async function bufferFor(line, signal) {
    const chosen = voice, key = chosen + "|" + line; // 목소리마다 따로 보관
    if (cache.has(key)) return cache.get(key);
    const {pcm,rate} = await engine.render(line, signal, chosen);
    signal.throwIfAborted();
    const buffer = context.createBuffer(1, pcm.length, rate);
    buffer.copyToChannel(pcm, 0);
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(key, buffer);
    return buffer;
  }
  async function speak(text) {
    stop();
    prepare();
    const lines = sentences(text);
    // 첫 문장이 길면 쉼표에서 나눠 앞부분부터 먼저 들려줘요.
    const early = lines[0]?.length > 35 && lines[0].match(/^(.{10,30}?,)\s+(.{8,})$/);
    if (early) lines.splice(0, 1, early[1], early[2]);
    if (!lines.length) return;
    const job = current = new AbortController();
    const {signal} = job;
    let index = 0;
    try {
      if (!context) throw new Error("Audio unavailable");
      if (context.state !== "running") {
        await Promise.race([context.resume(), new Promise(resolve=>setTimeout(resolve,1000))]);
      }
      if (signal.aborted) return;
      if (context.state !== "running") throw new Error("Audio suspended");
      if (!cache.has(voice + "|" + lines[0])) notice("목소리를 만들고 있어요…");
      // Synthesize the next sentence during playback. Handle a failure only
      // after the current sentence finishes so it is never read twice.
      const load = line => bufferFor(line, signal).then(buffer => ({buffer}), error => ({error}));
      let next = load(lines[0]);
      for (; index < lines.length; index++) {
        const {buffer, error} = await next;
        if (signal.aborted) return;
        if (error) throw error;
        if (context.state !== "running") throw new Error("Audio suspended");
        if (index+1 < lines.length) next = load(lines[index+1]);
        notice("Supertonic 2로 읽고 있어요");
        await play(context, buffer, signal, PITCH[voice] || 1);
      }
    } catch (error) {
      if (signal.aborted) return;
      console.warn("Supertonic 2:", error.message);
      job.abort();
      const fallback = current = new AbortController();
      notice("기기에 설치된 한국어 음성으로 읽고 있어요.");
      try {
        await systemVoice(lines.slice(index).join(" "), fallback.signal, PITCH[voice] || 1);
        if (current === fallback) notice("고른 목소리 파일을 읽지 못해 기기 기본 음성으로 읽었어요."); // 안내를 남겨 두기
      } catch {
        if (current === fallback) notice("음성을 재생할 수 없어요. ‘다시 듣기’를 눌러 주세요.");
      } finally {
        if (current === fallback) current = null;
      }
    } finally {
      if (current === job) { current = null; notice(); }
    }
  }
  function setVoice(name) { stop(); voice = name; } // 목소리 바꾸기
  return {prepare, speak, stop, setVoice, load, clear(){stop(); cache.clear(); engine.close(); loadedFor = loading = null;}};
}
