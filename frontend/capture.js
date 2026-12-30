import { wav16k } from "./wav.js";

export async function post(path, body, type, signal) {
  const response = await fetch("/api/" + path, {
    method: "POST", headers: { "Content-Type": type }, body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)])
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "서비스에 연결하지 못했어요.");
  return data;
}

export function userError(err) {
  if (err.name === "NotAllowedError") return "브라우저 설정에서 마이크 접근을 허용해 주세요.";
  if (err.name === "NotFoundError") return "사용할 수 있는 마이크를 찾지 못했어요.";
  if (err.name === "NotReadableError") return "다른 앱이 마이크를 사용하고 있는지 확인해 주세요.";
  if (err.name === "TimeoutError") return "응답이 늦어지고 있어요. 다시 시도해 주세요.";
  if (err instanceof TypeError) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
  return err.message;
}

// A turn owns its microphone. Release it before any network request or playback.
async function record(signal, onMeter, onTick) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode || !window.OfflineAudioContext) {
    throw new Error("HTTPS에서 최신 브라우저로 열거나 직접 입력해 주세요.");
  }
  const context = new AudioContext();
  let stream, node, timer;
  function close() {
    clearTimeout(timer);
    node?.port.close();
    node?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    if (context.state !== "closed") context.close().catch(() => {});
  }
  signal.addEventListener("abort", close, { once: true });
  try {
    await context.resume();
    signal.throwIfAborted();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, autoGainControl: true }
    });
    signal.throwIfAborted();
    await context.audioWorklet.addModule("./voice-worklet.js");
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    onMeter(analyser);
    node = new AudioWorkletNode(context, "modo-voice", { channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1] });
    source.connect(node);
    node.connect(context.destination);
    const samples = await new Promise((resolve, reject) => {
      const fail = () => reject(new Error("마이크 입력이 중단됐어요. 다시 시도해 주세요."));
      timer = setTimeout(fail, 65000);
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      stream.getAudioTracks()[0].onended = fail;
      node.onprocessorerror = fail;
      node.port.onmessage = ({ data }) => {
        if (data.type === "tick") onTick(data);
        if (data.type === "timeout") reject(new Error("30초 동안 말소리가 없어 마이크를 껐어요."));
        if (data.type === "audio") resolve(data.samples);
      };
      node.port.postMessage("listen");
    });
    return { samples, rate: context.sampleRate };
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}

export async function hear(signal, onMeter, onTick, onProcessing) {
  const { samples, rate } = await record(signal, onMeter, onTick);
  signal.throwIfAborted();
  onProcessing();
  const offline = new OfflineAudioContext(1, Math.ceil(samples.length * 16000 / rate), 16000);
  const source = offline.createBufferSource();
  source.buffer = offline.createBuffer(1, samples.length, rate);
  source.buffer.copyToChannel(samples, 0);
  source.connect(offline.destination);
  source.start();
  const pcm = (await offline.startRendering()).getChannelData(0);
  signal.throwIfAborted();
  const { text } = await post("transcribe", wav16k(pcm), "audio/wav", signal);
  return text;
}
