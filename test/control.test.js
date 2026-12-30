import test from "node:test"; // 테스트 도구
import assert from "node:assert/strict"; // 결과 확인 도구
import { parseCommand } from "../frontend/commands.js"; // 음성 명령 해석
import { Room } from "../room.js"; // 휴대폰 연결 방
import { shop } from "../shopping.js"; // 상품 추천
import { parseOffers } from "../offers.js"; // 검색 결과 정리
import worker from "../worker.js"; // 서버

test("번호로 말한 화면 명령을 알아듣는다", () => { // 명령 확인
  const cases = [ // 말과 기대하는 결과
    ["1번과 2번 비교해 줘", "compare", [1, 2]], ["1, 3번 비교해줘.", "compare", [1, 3]], ["첫 번째랑 두 번째 비교해 줘", "compare", [1, 2]], // 골라 비교
    ["셋 다 비교해 줘", "compare", [1, 2, 3]], ["1번이랑 이번 비교해 줘", "compare", [1, 2]], ["3번 상품 자세히 보여줘", "detail", [3]], // 전부, 상세
    ["두 번째 거 보여줘", "detail", [2]], ["마지막 거 자세히", "detail", [3]], ["2번 찜해 줘", "save", [2]], ["2번 찜 취소", "unsave", [2]], ["1번 비교에 담아줘", "add", [1]] // 그 밖
  ]; // 목록 끝
  for (const [text, name, numbers] of cases) assert.deepEqual(parseCommand(text, 3), { name, numbers }, text); // 하나씩 확인
  for (const [text, name] of [["뒤로 가", "back"], ["처음 화면으로", "home"], ["마이페이지 열어줘", "my"], ["소리 꺼 줘", "mute"], ["그만", "stop"], ["아래로 내려", "scroll"]]) assert.equal(parseCommand(text, 3).name, name, text); // 화면 명령
  assert.equal(parseCommand("5번 자세히 보여줘", 3).name, "missing"); // 없는 번호
}); // 끝

test("상담과 검색하는 말은 AI에게 넘긴다", () => { // 가로채면 안 되는 말
  for (const text of ["비교해 줘", "1번이랑 2번 중에 뭐가 더 조용해?", "이번에 선크림 추천해 줘", "3번 사용해도 되는 마스크 찾아줘", "예산 올려 줘", "2번 배터리 어때?", "한 번 더 말해 줘", "원피스 보여줘", "처음부터 다시"]) // 예시
    assert.equal(parseCommand(text, 3), null, text); // 명령이 아니어야 함
  assert.equal(parseCommand("1번 자세히 보여줘", 0), null); // 추천한 상품이 없으면 넘기기
}); // 끝

test("키보드와 이어폰이 아닌 상품도 검색하고, 전 품목의 예산은 가져오지 않는다", async () => { // 품목 확장
  const outputs = [{ action: "search", type: "선크림", keyword: "수분", quiet: true }, { answer: "수분 선크림을 골랐어요.", reasons: [] }]; // 가짜 AI 답
  const provider = { key: "k", origin: "https://modo.test", fetcher: async () => Response.json({ search_metadata: { status: "Success" }, shopping_results: [{ title: "촉촉 선크림", price: 12000, link: "https://example.com/a", additional: [{ title: "용량", value: "50ml" }] }] }) }; // 가짜 검색
  const result = await shop({ question: "수분 선크림 찾아줘", context: { wants: { type: "이어폰", max: 30000, fit: true } } }, { run: () => ({ response: outputs.shift() }) }, "qwen", provider); // 요청
  assert.equal(result.action, "recommend"); // 추천
  assert.equal(result.query, "수분 선크림"); // 검색어
  assert.deepEqual(result.context.wants, { type: "선크림", keyword: "수분" }); // 이어폰 조건은 사라짐
  assert.deepEqual(result.items[0].specs, { 용량: "50ml" }); // 판매 정보의 사양
  assert.equal(parseOffers({ shopping_results: [{ title: "아이폰 이어폰 케이스", price: 1000, link: "https://example.com/b" }] }, "케이스").length, 1); // 다른 품목은 부속품 걸러내기 없음
}); // 끝

test("검색 키가 없으면 다른 품목은 가짜 상품을 만들지 않는다", async () => { // 키 없음
  const result = await shop({ question: "원피스" }, { run: () => ({ response: { action: "search", type: "원피스" } }) }, "qwen"); // 요청
  assert.equal(result.items, undefined); // 상품 없음
  assert.match(result.answer, /키보드와 이어폰만/); // 안내
}); // 끝

function socket() { return { readyState: 1, sent: [], send(d) { this.sent.push(JSON.parse(d)); }, close(code) { this.readyState = 3; this.code = code; } }; } // 가짜 통로
function fakeRoom() { // 가짜 방
  const all = []; // 연결 목록
  return new Room({ getWebSockets: (tag) => all.filter((s) => s.tags.includes(tag)), acceptWebSocket: (s, tags) => { s.tags = tags; all.push(s); }, getTags: (s) => s.tags }); // 방
} // 끝

test("방은 PC와 휴대폰 사이에서 정해진 메시지만 전달한다", () => { // 연결 확인
  const room = fakeRoom(), host = socket(), phone = socket(); // 준비
  room.join(host, "host"); room.join(phone, "phone"); // 들어오기
  assert.deepEqual(host.sent, [{ type: "peer", on: false }, { type: "peer", on: true }]); // PC에 알림
  assert.deepEqual(phone.sent, [{ type: "peer", on: true }]); // 휴대폰에 알림
  room.webSocketMessage(phone, JSON.stringify({ type: "said", text: "이어폰" })); // 말 보내기
  assert.deepEqual(host.sent.at(-1), { type: "said", text: "이어폰" }); // 전달됨
  const before = host.sent.length; // 지금 개수
  for (const bad of ["{", JSON.stringify({ type: "show" }), JSON.stringify({ type: "peer", on: false }), "가".repeat(2001)]) room.webSocketMessage(phone, bad); // 잘못된 것
  assert.equal(host.sent.length, before); // 전달 안 됨
  const next = socket(); room.join(next, "phone"); // 다른 휴대폰
  assert.equal(phone.code, 4001); // 전 휴대폰은 끊김
  room.webSocketClose(phone, 4001); // 전 휴대폰 정리
  assert.equal(host.sent.at(-1).on, true); // 여전히 연결
  next.readyState = 3; room.webSocketClose(next, 1006); // 새 휴대폰이 나감
  assert.deepEqual(host.sent.at(-1), { type: "peer", on: false }); // PC에 알림
}); // 끝

test("연결 요청은 같은 사이트의 올바른 방 번호만 받는다", async () => { // 보안 확인
  let calls = 0; // 방에 간 횟수
  const env = { REQUESTS: { limit: () => ({ success: true }) }, ROOMS: { idFromName: (v) => v, get: () => ({ fetch: () => { calls++; return new Response("ok"); } }) } }; // 가짜 환경
  const go = (query, headers = { Upgrade: "websocket", Origin: "https://modo.test" }) => worker.fetch(new Request("https://modo.test/api/room?" + query, { headers }), env); // 요청
  const id = "a".repeat(32); // 방 번호
  assert.equal((await go(`id=${id}&role=host`)).status, 200); // 정상
  assert.equal((await go(`id=1234&role=host`)).status, 400); // 짧은 번호
  assert.equal((await go(`id=${id}&role=admin`)).status, 400); // 이상한 역할
  assert.equal((await go(`id=${id}&role=host`, { Upgrade: "websocket", Origin: "https://other.test" })).status, 403); // 다른 사이트
  assert.equal((await go(`id=${id}&role=host`, {})).status, 426); // 일반 요청
  assert.equal(calls, 1); // 정상 요청만 방에 감
}); // 끝

test("대화 스타일은 AI 지시문과 추천 순서를 바꾼다", async () => { // 페르소나
  const items = [["싼 컵", 1000, 3, 4.0], ["리뷰 많은 컵", 3000, 900, 4.2], ["평점 높은 컵", 2000, 10, 4.9]]; // 가짜 상품
  const provider = { key: "k", origin: "https://modo.test", fetcher: async () => Response.json({ search_metadata: { status: "Success" }, shopping_results: items.map(([title, price, reviews, rating], i) => ({ title, price, reviews, rating, link: "https://example.com/" + i })) }) }; // 가짜 검색
  const run = async (persona) => { // 한 번 요청
    const systems = []; // AI가 받은 지시문
    const ai = { run: (_, p) => { systems.push(p.messages[0].content); return { response: systems.length === 1 ? { action: "search", type: "컵" } : { answer: "골랐어", reasons: [] } }; } }; // 가짜 AI
    const result = await shop({ question: "컵", persona }, ai, "qwen", provider); // 요청
    return { first: result.items[0].name, systems }; // 첫 상품과 지시문
  }; // 요청 끝
  assert.equal((await run("saver")).first, "싼 컵"); // 저렴한 순
  assert.equal((await run("friend")).first, "리뷰 많은 컵"); // 리뷰 순
  assert.equal((await run("expert")).first, "평점 높은 컵"); // 평점 순
  assert.ok((await run("friend")).systems.every((s) => s.includes("친한 친구"))); // 두 번 모두 스타일 적용
  assert.ok((await run("basic")).systems.every((s) => !s.includes("대화 스타일:"))); // 기본은 그대로
  assert.equal(await shop({ question: "컵", persona: "해커" }, { run() {} }, "qwen"), null); // 없는 스타일 거절
  assert.deepEqual(parseCommand("친구처럼 말해 줘"), { name: "persona", persona: "friend" }); // 말로 바꾸기
  assert.deepEqual(parseCommand("전문가 모드로 바꿔줘"), { name: "persona", persona: "expert" }); // 말로 바꾸기
  assert.equal(parseCommand("친구 선물 추천해 줘"), null); // 검색은 그대로
}); // 끝
