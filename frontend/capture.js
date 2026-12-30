import { wav16k } from "./wav.js";

export async function post(path, body, type, signal) {
  const response = await fetch("/api/" + path, {
    method: "POST", headers: { "Content-Type": type }, body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)])
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error || "서비스에 연결하지 못했어요."), { status: response.status });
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
      // 잡음 억제를 켜고, 조용할 때 소음을 키우는 자동 음량 조절은 꺼요
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false }
    });
    signal.throwIfAborted();
    await context.audioWorklet.addModule("./voice-worklet.js");
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    node = new AudioWorkletNode(context, "modo-voice", { channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1] });
    const highpass = context.createBiquadFilter(); // 낮게 웅 하는 소리를 깎는 거름망
    highpass.type = "highpass"; highpass.frequency.value = 100; // 100Hz 아래를 줄여요
    source.connect(highpass); highpass.connect(node);
    node.connect(context.destination);
    onMeter(analyser, () => node.port.postMessage("finish")); // 두 번째 값은 "지금 보내기" 기능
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

// 잡음만 녹음됐을 때 음성 인식 모델이 자주 지어내는 문장입니다. 말하지 않은 것으로 처리합니다.
const phantom = /^(?:시청해 ?주셔서 감사합니다|구독과 좋아요(?:를)? 부탁(?:드립니다|드려요)|MBC 뉴스 .{0,10}입니다)[.!]?$/;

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
  if (phantom.test(text)) throw Object.assign(new Error("목소리가 잘 들리지 않았어요. 다시 말씀해 주세요."), { status: 422 });
  return text;
}
