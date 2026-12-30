import { Buffer } from "node:buffer";
import { shop } from "./shopping.js";
import { SearchError } from "./offers.js";
import { roomOK } from "./frontend/link.js";
export { Room } from "./room.js";
import { localAI } from "./local-ai.js";
import { autoAI, gpuOn, gpuHub } from "./auto-ai.js";
export { GpuHub } from "./gpu-hub.js";

const STT = "@cf/openai/whisper-large-v3-turbo";
const CHAT = "@cf/qwen/qwen3.8-27b";

function reply(data, status = 200) {
  return Response.json(data, {
    status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
}
const error = (message, status) => reply({ error: message }, status);

// Only accept the short, uncompressed, mono 16 kHz WAV files made by the client.
function validWav(bytes) {
  if (bytes.length < 44 + 3200 || bytes.length > 44 + 30 * 32000) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return v.getUint32(0) === 0x52494646 && v.getUint32(4, true) === bytes.length - 8 &&
    v.getUint32(8) === 0x57415645 && v.getUint32(12) === 0x666d7420 &&
    v.getUint32(16, true) === 16 && v.getUint16(20, true) === 1 &&
    v.getUint16(22, true) === 1 && v.getUint32(24, true) === 16000 &&
    v.getUint32(28, true) === 32000 && v.getUint16(32, true) === 2 &&
    v.getUint16(34, true) === 16 && v.getUint32(36) === 0x64617461 &&
    v.getUint32(40, true) === bytes.length - 44 && bytes.length % 2 === 0;
}

async function transcribe(request, ai) {
  const wav = Buffer.from(await request.arrayBuffer());
  if (!validWav(wav)) return error("녹음 형식을 확인하고 다시 시도해 주세요.", 400);
  const result = await ai.run(STT, {
    audio: wav.toString("base64"), language: "ko", task: "transcribe", vad_filter: true
  });
  const text = result.text?.trim();
  return text ? reply({ text }) : error("목소리가 잘 들리지 않았어요. 다시 말씀해 주세요.", 422);
}

// PC와 휴대폰을 같은 방에 연결합니다. 방 번호를 아는 기기만 들어올 수 있어요.
async function joinRoom(request, env) {
  const { searchParams, origin } = new URL(request.url);
  if (request.headers.get("Upgrade") !== "websocket") return error("연결 방식이 올바르지 않아요.", 426);
  if (request.headers.get("Origin") !== origin) return error("이 사이트에서만 요청할 수 있어요.", 403);
  const id = searchParams.get("id");
  if (!roomOK(id) || !["host", "phone"].includes(searchParams.get("role"))) return error("연결 주소를 확인해 주세요.", 400);
  const { success } = await env.REQUESTS.limit({ key: "room:" + (request.headers.get("CF-Connecting-IP") || "local") });
  if (!success) return error("요청이 많아요. 1분 후 다시 시도해 주세요.", 429);
  return env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(request);
}

// 비밀 토큰이 같은지 확인해요. 앞에서부터 비교하다 멈추지 않아서 추측하기 어려워요.
async function sameToken(given, expected) {
  const digest = async (v) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v || ""))); // 같은 길이로 바꾸기
  const [a, b] = await Promise.all([digest(given), digest(expected)]); // 둘 다 바꾸기
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0; // 모두 같은지
}

// GPU 컴퓨터가 연결해 오는 입구예요. 토큰이 맞아야 들어올 수 있어요.
async function connectGpu(request, env) {
  if (!gpuOn(env)) return error("GPU 연결이 꺼져 있어요.", 404);
  if (request.headers.get("Upgrade") !== "websocket") return error("연결 방식이 올바르지 않아요.", 426);
  if (!await sameToken(request.headers.get("Authorization"), "Bearer " + env.GPU_TOKEN)) return error("인증에 실패했어요.", 401);
  return gpuHub(env).fetch(request);
}

// 지금 어느 AI를 쓰는지 알려 줘요 (/api/status에서 확인)
async function aiStatus(env) {
  const state = await gpuHub(env).fetch("https://gpu-hub/status").then((r) => r.json()).catch(() => ({}));
  return { using: state.stt && state.llm ? "gpu" : "cloudflare", connected: !!state.connected, stt: !!state.stt, llm: !!state.llm };
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    const apiKey = env.SERPAPI_KEY?.trim();
    if (pathname === "/api/status" && request.method === "GET") {
      return reply({ catalog: apiKey ? "naver" : "reference", ...(env.LOCAL_AI && { gpu: true }),
        ...(!env.LOCAL_AI && gpuOn(env) && { ai: await aiStatus(env) }) });
    }
    if (pathname === "/api/room") return joinRoom(request, env);
    if (pathname === "/api/gpu/connect") return connectGpu(request, env);
    const speech = pathname === "/api/transcribe";
    if (!speech && pathname !== "/api/ask") return error("페이지를 찾을 수 없어요.", 404);
    if (request.method !== "POST") return error("POST 요청만 가능해요.", 405);
    if (request.headers.has("Origin") && request.headers.get("Origin") !== origin) {
      return error("이 사이트에서만 요청할 수 있어요.", 403);
    }
    const type = request.headers.get("Content-Type")?.split(";")[0].trim();
    if (type !== (speech ? "audio/wav" : "application/json")) return error("지원하지 않는 형식입니다.", 415);
    const size = Number(request.headers.get("Content-Length"));
    if (!size) return error("입력 내용이 없어요.", 400);
    if (size > (speech ? 960044 : 32768)) return error("입력 내용이 너무 길어요.", 413);

    const ai = env.LOCAL_AI ? localAI(env) : autoAI(env); // 내 컴퓨터 모드, 아니면 GPU 우선 + 자동 전환
    try {
      const key = request.headers.get("CF-Connecting-IP") || "local";
      const { success } = await env.REQUESTS.limit({ key });
      if (!success) return error("요청이 많아요. 1분 후 다시 시도해 주세요.", 429);
      if (speech) return await transcribe(request, ai);
      const input = await request.json().catch(() => null);
      const result = await shop(input, ai, CHAT, {
        key: apiKey, origin, cache: globalThis.caches?.default
      });
      return result ? reply(result) : error("질문과 대화 조건을 확인해 주세요. 질문은 500자까지 입력할 수 있어요.", 400);
    } catch (err) {
      if (err instanceof SearchError) return error(err.message, err.status);
      // Do not log audio, conversation text or raw upstream errors.
      const limited = /\b(429|3036|3040)\b|quota|rate limit/i.test(err.message);
      if (limited) return error("AI 사용 한도에 도달했어요. 잠시 후 다시 시도해 주세요.", 429);
      const code = err.message.match(/\b[345]\d{3}\b/)?.[0]; // Cloudflare AI 오류 번호 (없을 수도 있어요)
      const reason = [err.name, code].filter(Boolean).join(" "); // 내용은 빼고 오류 종류와 번호만
      console.error("AI 실패:", reason); // 서버 기록에 남기기
      const message = speech ? "음성 인식에 실패했어요. 글로 질문해 주세요." : "AI에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.";
      return error(`${message} (원인: ${reason})`, 502); // 화면에도 원인 표시
    }
  }
};
