// GPU 컴퓨터가 켜져 있으면 먼저 쓰고, 안 되면 Cloudflare Workers AI로 넘어가요. ai.run() 모양은 그대로예요.
import { actions } from "./shopping.js"; // 쇼핑 도우미가 알아듣는 행동 목록

export const gpuOn = (env) => !!(env.GPU_TOKEN && env.GPU_HUB); // GPU 연결 설정이 있는지
export const gpuHub = (env) => env.GPU_HUB.get(env.GPU_HUB.idFromName("gpu")); // 중계소 찾기

function usable(response) { // GPU 모델의 답이 쓸 만한지 확인
  try { // 읽어 보기
    const out = JSON.parse(response); // 글을 자료로 바꾸기
    if (out.action !== undefined) return actions.includes(out.action); // 행동이 있으면 아는 것이어야 해요
    return typeof out.answer === "string" && out.answer.trim() !== ""; // 아니면 대답이 있어야 해요
  } catch { return false; } // 읽을 수 없으면 못 써요
} // 확인 끝

async function askGpu(env, input) { // GPU에게 묻기
  const kind = input.audio ? "stt" : "chat"; // 음성인식인지 답변인지
  const payload = input.audio ? { audio: input.audio } // 소리
    : { messages: input.messages, temperature: input.temperature, max_tokens: input.max_completion_tokens }; // 대화
  const response = await gpuHub(env).fetch("https://gpu-hub/run", { method: "POST", body: JSON.stringify({ kind, payload }) }); // 중계소에 부탁
  if (!response.ok) return null; // 꺼져 있거나 실패
  const output = await response.json(); // 결과 읽기
  if (kind === "stt") return typeof output.text === "string" ? output : null; // 글자가 왔는지
  return usable(output.response) ? output : null; // 답이 쓸 만한지
} // 묻기 끝

export function autoAI(env) { // 자동 전환 AI
  if (!gpuOn(env)) return env.AI; // 설정이 없으면 원래대로 Cloudflare AI
  return { // ai.run 흉내
    async run(model, input) { // 모델 실행
      const started = Date.now(); // 시작 시간
      const output = await askGpu(env, input).catch(() => null); // GPU 먼저
      const job = input.audio ? "음성 인식" : "답변 생성"; // 하는 일 (내용은 안 적어요)
      console.log(`[${output ? "GPU" : "Cloudflare로 전환"}] ${job} ${((Date.now() - started) / 1000).toFixed(1)}초`); // 기록
      return output || env.AI.run(model, input); // 안 되면 Cloudflare AI
    } // 실행 끝
  }; // 모양 끝
} // autoAI 끝
