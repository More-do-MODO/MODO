import test from "node:test";
import assert from "node:assert/strict";
import { Utterance } from "../frontend/utterance.js";
import { sentences, spokenText } from "../frontend/pronunciation.js";
import { voiceReader } from "../frontend/speech.js";

// kind: "voice"는 150Hz 목소리 같은 소리, "noise"는 쏴 하는 잡음, "rumble"은 낮게 웅 하는 소음
function audioTurn(rate = 48000) {
  const detector = new Utterance(rate);
  let at = 0, seed = 1;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647 * 2 - 1;
  function feed(seconds, volume = 0, kind = "voice") {
    const events = [];
    for (let i=0;i<Math.round(seconds*50);i++) {
      const frame = Float32Array.from({length: rate / 50}, () => {
        const t = at++ / rate;
        // 사람 말처럼 0.3초마다 잠깐 작아져요. "hum"은 크기가 일정한 웅 소리예요.
        const dip = kind === "voice" && t % 0.3 > 0.26 ? 0.3 : 1;
        return dip * volume * (kind === "noise" ? random() : Math.sin(2 * Math.PI * (kind === "rumble" ? 30 : 150) * t));
      });
      const event = detector.push(frame);
      if (event) events.push(event);
    }
    return events;
  }
  return {detector,feed};
}

test("speech is sent after three quiet seconds, and resumed speech restarts the wait", () => {
  for (const rate of [16000,44100,48000]) {
    const {detector,feed}=audioTurn(rate);
    assert.deepEqual(feed(5,0.001),[]);
    assert.deepEqual(feed(0.6,0.1),["speech"]);
    assert.deepEqual(feed(2.8),[]);
    assert.deepEqual(feed(0.6,0.05),[]);
    assert.deepEqual(feed(2.8),[]);
    assert.deepEqual(feed(0.4),["audio"]);
    assert.deepEqual(feed(5),[]);
    assert.ok(detector.samples().length > rate*4);
    assert.ok(detector.samples().length < rate*5.5);
    detector.reset();
    assert.deepEqual(feed(5),[]);
  }
});

test("steady noise and low rumble never start a turn", () => {
  for (const kind of ["noise", "rumble"]) {
    const {feed}=audioTurn();
    assert.deepEqual(feed(30,0.1,kind),["timeout"], kind);
  }
});

test("noise and short bumps after speech do not extend the turn", () => {
  const {feed}=audioTurn();
  assert.deepEqual(feed(0.6,0.1),["speech"]);
  assert.deepEqual(feed(1.5,0.2,"noise"),[]);
  assert.deepEqual(feed(0.06,0.2),[]);
  assert.deepEqual(feed(1.6,0.05,"noise"),["audio"]);
});

test("a steady hum is treated as background, even across turns", () => {
  const {detector,feed}=audioTurn();
  feed(5,0.05,"hum");
  detector.reset();
  assert.deepEqual(feed(20,0.05,"hum"),[]);
  assert.deepEqual(feed(1,0.2),["speech"]);
});

test("a much quieter voice nearby does not keep the turn open", () => {
  const {feed}=audioTurn();
  assert.deepEqual(feed(1,0.2),["speech"]);
  assert.deepEqual(feed(3.4,0.03),["audio"]);
});

test("the speaker can send right away, but not before speaking", () => {
  const {detector,feed}=audioTurn();
  assert.equal(detector.finish(), undefined);
  feed(0.6,0.1);
  assert.equal(detector.finish(), "audio");
});

test("empty or click-only sessions time out without an upload",()=>{
  const {feed}=audioTurn();
  assert.deepEqual(feed(0.04,0.5),[]);
  assert.deepEqual(feed(30),["timeout"]);
});

test("a late start preserves pre-roll and keeps captured audio at most 30s",()=>{
  const {detector,feed}=audioTurn();
  feed(25);
  assert.deepEqual(feed(31,0.04),["speech","audio"]);
  assert.equal(detector.samples().length,30*48000);
  assert.ok(detector.samples()[0] === 0);
  assert.ok(detector.samples().some(v => v > 0));
});

test("Korean speech reads currency, decimals, model names and units", () => {
  assert.equal(spokenText("QCY B608은 41,900원이에요."), "큐씨와이 비 육공팔은 사만 천구백 원이에요.");
  assert.equal(spokenText("1.5만 원, 5만 원, 1,000,000원"), "만 오천 원, 오만 원, 백만 원");
  assert.deepEqual(sentences("K380S는 415g이에요. USB-C로 충전해요?"),
    ["케이 삼팔공 에스는 사백십오 그램이에요.", "유에스비 씨로 충전해요?"]);
  assert.equal(spokenText("평점 4.85점, 7.5시간, 2개, 5% 할인"), "평점 사 점 팔오점, 일곱 시간 반, 두 개, 오 퍼센트 할인");
});

test("only speak readable text and bound long Korean sentences", () => {
  assert.deepEqual(sentences("**모도** 추천! 🙂 https://example.org/3"), ["모도 추천!"]);
  assert.deepEqual(sentences("🎧 https://example.org"), []);
  const parts = sentences("가벼운 이어폰을 찾고 있어요 ".repeat(18));
  assert.ok(parts.length > 1 && parts.every(line => line.length <= 90 && line.endsWith(".")));
  assert.equal(parts.join(" ").replaceAll(".", ""), "가벼운 이어폰을 찾고 있어요 ".repeat(18).trim());
});

test("speech uses a lazy local module worker, caches replay and cancels pending speech", async t => {
  const requests = [], played = [];
  let terminated = 0;
  class Worker {
    constructor(url, options) {
      assert.equal(url.pathname.endsWith("/frontend/tts-worker.js"), true);
      assert.equal(options.type, "module");
    }
    postMessage({id, text}) {
      requests.push(text);
      if (text === "중지.") return;
      queueMicrotask(() => {
        this.onmessage({data:{id, ready:true}});
        this.onmessage({data:{id, rate:44100, pcm:Float32Array.of(0.1,0.2)}});
      });
    }
    terminate() { terminated++; }
  }
  class AudioContext {
    state = "running";
    createBuffer(channels, frames, rate) {
      assert.deepEqual([channels, frames, rate], [1,2,44100]);
      return {copyToChannel() {}};
    }
    createBufferSource() {
      return {connect(){},disconnect(){},start(){played.push(this.buffer);queueMicrotask(this.onended);}};
    }
  }
  Object.assign(globalThis, {window:{AudioContext}, AudioContext, Worker});
  t.after(() => { delete globalThis.window; delete globalThis.AudioContext; delete globalThis.Worker; });
  const reader = voiceReader(()=>{});
  reader.prepare();
  assert.equal(requests.length, 0);
  const pending = reader.speak("중지.");
  reader.stop();
  await pending;
  assert.equal(terminated, 1);
  await reader.speak("첫 번째. 5만원이에요.");
  await reader.speak("첫 번째. 5만원이에요.");
  assert.deepEqual(requests, ["중지.", "첫 번째.", "오만 원이에요."]);
  assert.equal(played.length, 4);
  assert.equal(played[0], played[2]);
  assert.equal(played[1], played[3]);
  reader.clear();
  assert.equal(terminated, 2);
});

test("model chunks are verified and only a failed or corrupt chunk retries", async t => {
  const {modelFiles} = await import("../frontend/model-files.js");
  const {createHash} = await import("node:crypto");
  const parts = ["alpha", "beta", "gamma"];
  const checksums = ["ab","cd","e"].map(data => createHash("sha256").update(data).digest("hex"));
  const calls = [], status = [];
  t.mock.method(globalThis, "fetch", async (url, {cache}) => {
    const name = url.pathname.split("/").at(-1);
    if (name === "manifest.json") return Response.json({model:{parts, checksums, bytes:5, partSize:2}});
    calls.push([name,cache]);
    if (name === "alpha" && cache !== "reload") return new Response(null, {status:500});
    if (name === "beta" && cache !== "reload") return new Response("xx");
    return new Response({alpha:"ab", beta:"cd", gamma:"e"}[name]);
  });
  const read = await modelFiles(event => status.push(event));
  assert.equal(new TextDecoder().decode(await read("model")), "abcde");
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.filter(([,cache]) => cache === "reload").map(([name]) => name).sort(), ["alpha","beta"]);
  assert.equal(status.filter(event => event.retry).length, 2);
  assert.equal(status.at(-1).progress, 100);
});
