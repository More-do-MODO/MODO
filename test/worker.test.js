import { localAI } from "../local-ai.js";
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { wav16k } from "../frontend/wav.js";

const origin = "https://modo.test";
function send(body, run, { path = "/api/ask", contentType = "application/json", source = origin, allowed = true } = {}) {
  const bytes = body instanceof ArrayBuffer ? body : JSON.stringify(body);
  const headers = { "Content-Length": String(Buffer.byteLength(bytes)), "Content-Type": contentType, Origin: source };
  const request = new Request(origin + path, { method: "POST", body: bytes, headers });
  return worker.fetch(request, { AI: { run }, REQUESTS: { limit: () => ({ success: allowed }) } });
}

async function ask(question, plan, context, budget = 0) {
  const response = await send({ question, context, budget }, () => ({ response: JSON.stringify(plan) }));
  assert.equal(response.status, 200);
  return response.json();
}

test("Qwen interprets intent and only matching catalog items become cards", async () => {
  let call;
  const response = await send({ question: "도서관에서 쓸 키보드 5만 원까지" }, (model, input) => {
    call = { model, input };
    const plan = { action: "search", type: "키보드", max: 50000, quiet: true, answer: "도서관에서는 조용한 키보드가 좋아요.", picks: ["없는 상품"] };
    return { choices: [{ message: { content: JSON.stringify(plan) } }] };
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(call.model, "@cf/qwen/qwen3.8-27b");
  assert.equal(call.input.chat_template_kwargs.enable_thinking, false);
  assert.equal(call.input.response_format.type, "json_object");
  const result = await response.json();
  assert.equal(result.action, "recommend");
  assert.match(result.answer, /도서관/);
  assert.deepEqual(result.context.picks, ["지클릭커 OFFICEPRO WK10 퍼플", "앱코 MK108 블랙", "로지텍 K380S 스모키블랙"]);
});

test("budget, follow-up filters and sort carry over without mixing categories", async () => {
  const start = await ask("키보드", { action: "search", type: "키보드", ask: "max", answer: "얼마 안에서 골라 볼까요?" });
  assert.equal(start.context.asked, "max");
  assert.equal(start.answer,"얼마 안에서 골라 볼까요?");
  const max = await ask("5만 원", { action: "search", max: 50000 }, start.context);
  assert.equal(max.context.asked, "");
  assert.equal(max.action, "recommend");
  const quiet = await ask("작고 조용하게", { action: "search", quiet: true, small: true }, max.context);
  assert.deepEqual(quiet.context.picks, ["로지텍 K380S 스모키블랙"]);
  const keypad = await ask("숫자 키패드가 필요해", { action: "search", keypad: true }, quiet.context);
  assert.deepEqual(keypad.context.picks, ["지클릭커 OFFICEPRO WK10 퍼플", "앱코 MK108 블랙"]);
  const buds = await ask("대신 운동용 이어폰으로", { action: "search", type: "이어폰", fit: true, water: true }, keypad.context);
  assert.deepEqual(buds.context.wants, { type: "이어폰", max: 50000, fit: true, water: true });
  const sorted = await ask("더 가벼운 순", { action: "search", sort: "light" }, buds.context);
  assert.deepEqual(sorted.context.picks, ["QCY Crossky GTR2 T30", "QCY Crossky C30 T33", "QCY RACE"]);
  const changed = await ask("방수는 빼고 오래가는 순", { action: "search", sort: "long", water: false }, sorted.context);
  assert.deepEqual(changed.context.wants, { type: "이어폰", max: 50000, fit: true, long: true });
  assert.equal(changed.context.picks[0], "QCY RACE");
});

test("budget increases require a relaxation turn and unlimited budgets survive JSON", async () => {
  const params = { action: "search", type: "이어폰", water: true, fit: true };
  const low = await ask("방수 이어폰", params, undefined, 30000);
  assert.equal(low.context.asked, "relax");
  assert.deepEqual(low.context.picks, []);
  const raised = await ask("응, 올려줘", { action: "raise" }, low.context);
  assert.equal(raised.context.wants.max, 40000);
  assert.deepEqual(raised.context.picks, ["QCY Crossky GTR2 T30", "QCY Crossky C30 T33"]);
  const any = await ask("가격 상관없어", { action: "search", max: "any" }, raised.context, 30000);
  assert.equal(any.context.wants.max, "any");
  assert.equal(any.context.picks.length, 3);
  const reset = await ask("처음부터 다시", null, any.context);
  assert.deepEqual(reset.context, { wants: {}, asked: "type", picks: [], focus: -1 });
});

test("follow-up answers see trusted specs, preserve focus and save only a valid selection", async () => {
  const context = { wants: { type: "키보드" }, picks: ["로지텍 K380S 스모키블랙", "앱코 MK108 블랙"] };
  const answer = "앱코 MK108 블랙의 배터리 사용 시간은 확인할 수 없어요.";
  let input;
  const response = await send({ question: "두 번째 배터리 어때?", context }, (_, params) => {
    input = JSON.parse(params.messages[1].content);
    return { response: { action: "explain", number: 2, answer } };
  });
  const explained = await response.json();
  assert.equal(input.candidates[1].배터리, "확인 불가");
  assert.equal(input.candidates[0].가격, "36330원");
  assert.equal(explained.answer, answer);
  assert.equal(explained.context.focus, 1);
  const compared = await ask("비교", { action: "compare", answer: "로지텍 K380S가 더 가벼워요." }, explained.context);
  assert.equal(compared.action, "compare");
  assert.equal((await ask("그걸로 찜", { action: "save" }, compared.context)).action, "save");
  assert.equal((await ask("3번 찜", { action: "save", number: 3 }, compared.context)).action, "reply");
  assert.equal((await ask("찜", { action: "save" }, context)).action, "reply");
});

test("Whisper receives Korean 16 kHz mono input as base64", async () => {
  const wav = wav16k(new Float32Array(16000));
  const options = { path: "/api/transcribe", contentType: "audio/wav" };
  let call;
  const response = await send(wav, (model, input) => {
    call = { model, input };
    return { text: " 운동용 이어폰 " };
  }, options);
  assert.equal(call.model, "@cf/openai/whisper-large-v3-turbo");
  assert.deepEqual(call.input, { language: "ko", task: "transcribe", vad_filter: true, audio: Buffer.from(wav).toString("base64") });
  assert.deepEqual(await response.json(), { text: "운동용 이어폰" });
  assert.equal((await send(wav, () => ({ text: " " }), options)).status, 422);
  new DataView(wav).setUint32(24, 44100, true);
  assert.equal((await send(wav, null, options)).status, 400);
  assert.equal((await send(new ArrayBuffer(960045), null, options)).status, 413);
});

test("invalid requests are rejected before inference", async () => {
  let calls = 0;
  const run = () => { calls++; };
  const data = { question: "상품 추천" };
  for (const body of [
    {}, { question: " " }, { question: "가".repeat(501) }, { ...data, history: [{ role: "system" }] },
    { ...data, context: { wants: { max: -1 } } }, { ...data, context: { wants: { type: "이어폰" }, picks: ["소복 풀"] } },
    { ...data, context: { wants: { type: "<img>" } } }, { ...data, context: { focus: 3 } }
  ]) assert.equal((await send(body, run)).status, 400);
  assert.equal((await worker.fetch(new Request(origin + "/api/ask"), {})).status, 405);
  assert.equal((await send(data, run, { source: "https://other.test" })).status, 403);
  assert.equal((await send(data, run, { contentType: "text/plain" })).status, 415);
  assert.equal((await send(data, run, { allowed: false })).status, 429);
  assert.equal((await send(data, run, { path: "/api/nope" })).status, 404);
  assert.equal(calls, 0);
});

test("invalid AI output and provider errors do not leak upstream details", async () => {
  for (const [run, status] of [
    [() => ({ response: "not JSON" }), 502],
    [() => ({ response: { action: "purchase" } }), 502],
    [() => { throw new Error("quota: private"); }, 429],
    [() => { throw new Error("private"); }, 502]
  ]) {
    const response = await send({ question: "안녕" }, run);
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private/);
  }
});

test("GPU 모드는 Cloudflare AI 대신 이 컴퓨터의 AI를 부른다", async () => { // 로컬 AI
  const calls = []; // 요청 기록
  const ai = localAI({ STT_URL: "http://stt", OLLAMA_URL: "http://ollama", OLLAMA_MODEL: "m" }, async (url, o) => { calls.push([url, o.body]); return Response.json(url === "http://stt" ? { text: "안녕" } : { message: { content: "{}" } }); }); // 가짜 서버
  assert.deepEqual(await ai.run("x", { audio: Buffer.from("abc").toString("base64") }), { text: "안녕" }); // 음성 인식
  assert.deepEqual(await ai.run("x", { messages: [], temperature: 0.3, max_completion_tokens: 10 }), { response: "{}" }); // 답변
  assert.equal(calls[1][0], "http://ollama/api/chat"); // 주소
  assert.equal(JSON.parse(calls[1][1]).think, false); // 생각 과정 끔
}); // 끝
