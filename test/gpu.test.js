import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { autoAI } from "../auto-ai.js";
import { GpuHub, LIMIT } from "../gpu-hub.js";

// 가짜 연결: 보낸 메시지를 받아 답을 돌려줘요
function fake(reply) {
  let info = null;
  const sockets = [];
  const hub = new GpuHub({ getWebSockets: () => sockets, acceptWebSocket: (s) => sockets.push(s) });
  const socket = {
    readyState: 1,
    serializeAttachment: (v) => { info = v; }, deserializeAttachment: () => info,
    close() { this.readyState = 3; },
    send(text) { const job = JSON.parse(text); queueMicrotask(() => reply(hub, socket, job)); }
  };
  return { hub, socket };
}
const ready = (hub, socket) => hub.webSocketMessage(socket, JSON.stringify({ type: "status", stt: true, llm: true }));
const envWith = (hub, run) => ({ GPU_TOKEN: "secret", AI: { run },
  GPU_HUB: { idFromName: () => 1, get: () => ({ fetch: (url, init) => hub.fetch(new Request(url, init)) }) } });
const chatInput = { messages: [], temperature: 0.3, max_completion_tokens: 10 };
const cloud = () => ({ response: "cloud" });
const answering = (output, ok = true) => (hub, socket, job) =>
  hub.webSocketMessage(socket, JSON.stringify({ type: "result", id: job.id, ok, output }));

test("GPU가 준비되면 GPU 답을 쓴다", async () => {
  const { hub, socket } = fake(answering({ response: '{"action":"reply","answer":"안녕"}' }));
  hub.join(socket); ready(hub, socket);
  const out = await autoAI(envWith(hub, cloud)).run("m", chatInput);
  assert.match(out.response, /안녕/);
});

test("꺼짐, 준비 전, 실패, 이상한 답이면 Cloudflare AI로 넘어간다", async () => {
  const cases = [
    [answering({}), false, false],
    [answering({}), true, false],
    [answering(null, false), true, true],
    [answering({ response: "JSON 아님" }), true, true],
    [answering({ response: '{"action":"purchase"}' }), true, true],
    [(hub, socket) => hub.webSocketClose(socket), true, true]
  ];
  for (const [reply, connected, isReady] of cases) {
    const { hub, socket } = fake(reply);
    if (connected) hub.join(socket);
    if (isReady) ready(hub, socket);
    assert.equal((await autoAI(envWith(hub, cloud)).run("m", chatInput)).response, "cloud");
  }
});

test("GPU가 너무 늦으면 Cloudflare AI로 넘어가고 잠시 쉬게 한다", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let sent;
  const { hub, socket } = fake(() => sent());
  hub.join(socket); ready(hub, socket);
  const waiting = new Promise((resolve) => { sent = resolve; });
  const result = autoAI(envWith(hub, cloud)).run("m", chatInput);
  await waiting;
  t.mock.timers.tick(LIMIT.chat);
  assert.equal((await result).response, "cloud");
  assert.equal(hub.status().llm, false);
});

test("토큰 설정이 없으면 원래 Cloudflare AI 그대로", () => {
  const AI = { run: cloud };
  assert.equal(autoAI({ AI }), AI);
});

test("GPU 입구는 토큰이 맞아야 들어온다", async () => {
  const { hub } = fake(() => {});
  hub.fetch = async () => new Response("입장");
  const env = envWith(hub, cloud);
  const knock = (token, e = env) => worker.fetch(new Request("https://modo.test/api/gpu/connect",
    { headers: { Upgrade: "websocket", ...(token && { Authorization: "Bearer " + token }) } }), e);
  assert.equal((await knock()).status, 401);
  assert.equal((await knock("wrong")).status, 401);
  assert.equal((await knock("secret")).status, 200);
  assert.equal((await knock("secret", { AI: {} })).status, 404);
});
