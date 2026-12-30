import test from "node:test";
import assert from "node:assert/strict";
import { shop } from "../shopping.js";
import { naverOffers, parseOffers, rank, SearchError } from "../offers.js";
import worker from "../worker.js";

const sample = {
  search_metadata: { status: "Success" },
  shopping_results: [
    { title: "저소음 A", stores: "테스트몰", price: 49000, rating: 4.7, reviews: 0, link: "https://ader.naver.com/one",
      thumbnail: "https://shopping-phinf.pstatic.net/one.jpg", additional: [{title:"무게", value:"310g"}] },
    { title: "저소음 B", price: "32,000원", reviews: 341, link: "https://cr3.shopping.naver.com/two", thumbnail: "javascript:alert(1)" },
    { title: "저소음 C", price: 55000, link: "https://smartstore.naver.com/three" },
    { title: "저소음 B", price: 32000, link: "https://example.org/duplicate" },
    { title: "불명", link: "https://example.org/no-price" },
    { title: "잘못된 주소", price: 1, link: "javascript:alert(1)" }
  ],
  plus_store_results: [
    { title: "저소음 D", price: 40000, sponsored: true, link: "https://smartstore.naver.com/four", additional: [{title:"무게",value:"1.1kg"}] }
  ]
};

function mockProvider(data = sample) {
  const records = new Map();
  const calls = [];
  return {
    key: "dummy-for-test", origin: "https://modo.test", calls, records,
    fetcher: async url => { calls.push(new URL(url)); return Response.json(data); },
    cache: {
      async match(r) { return records.get(r.url)?.clone(); },
      async put(r, response) { records.set(r.url, response); }
    }
  };
}
const plan = { action:"search", type:"키보드", quiet:true, max:50000, answer:"조용한 키보드를 골라볼게요." };
function query(provider, response, context, callback, question = "도서관에서 사용할 만한 제품을 찾고 있어요") {
  const ai = { run: (_, input) => {
    const turn = JSON.parse(input.messages[1].content);
    if (turn.source) return { response: {
      answer: turn.source === "reference" ? "저장된 참고 가격을 확인했어요." : "검색한 상품이에요.",
      reasons: turn.candidates.map(p => ({number:p.number, price:parseInt(p.가격), text:p.name + "의 사양을 확인해 보세요."}))
    } };
    callback?.(turn);
    return { response: JSON.stringify(response) };
  } };
  return shop({question,context}, ai, "qwen", provider);
}

test("Naver shopping and Plus Store listings keep valid offers and flag sponsored items", () => {
  const offers = parseOffers(sample, "키보드");
  assert.equal(offers.length, 4);
  assert.equal(offers[0].sponsored, true);
  assert.equal(offers[0].reviews, 0);
  assert.equal(offers[0].image, sample.shopping_results[0].thumbnail);
  assert.equal(offers[1].price, 32000);
  assert.equal(offers[1].image, "");
  assert.equal(offers[3].sponsored, true);
  assert.deepEqual(rank(offers, {type:"키보드",light:true}).map(p=>p.name), ["저소음 A","저소음 D","저소음 B","저소음 C"]);
});

test("only structured terms reach SerpApi and changing the budget reuses the same cached response", async () => {
  const provider = mockProvider();
  const first = await query(provider, { ...plan, max: undefined, ask: "max", answer: "최대 얼마로 찾아볼까요?" });
  assert.equal(first.context.asked, "max");
  assert.equal(provider.calls.length, 0);
  const result = await query(provider, {action:"search",max:50000}, first.context);
  assert.deepEqual(result.context.picks, ["저소음 B","저소음 D","저소음 A"]);
  assert.equal(result.items[0].source, "naver");
  const url = provider.calls[0];
  assert.equal(url.origin, "https://serpapi.com");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    engine: "naver", where: "nexearch", query: "저소음 키보드", api_key: provider.key
  });
  assert.ok(!JSON.stringify(result).includes(provider.key));
  assert.ok(![...provider.records.keys()][0].includes(provider.key));
  const low = await query(provider, {action:"search", max:20000}, result.context);
  assert.equal(low.context.asked, "relax");
  assert.deepEqual(low.context.picks, []);
  const high = await query(provider, {action:"raise"}, low.context);
  assert.equal(high.context.wants.max, 40000);
  assert.equal(provider.calls.length, 1);
});

test("follow-ups reuse trusted specs with missing values marked unknown, even after a cache miss", async () => {
  const provider = mockProvider();
  const result = await query(provider, plan);
  provider.records.clear();
  const next = await query(provider, {action:"compare",answer:"두 번째 제품이 더 무거워요."}, result.context, input => {
    assert.equal(input.candidates[0].배터리, "확인 불가");
    assert.equal(input.candidates[0].평점, "확인 불가");
    assert.equal(input.candidates[1].무게, "1.1kg");
    assert.equal(input.candidates[2].평점, "4.7");
    assert.ok(!JSON.stringify(input.candidates).includes("https://"));
  }, "평점과 무게를 비교해 줘");
  assert.equal(next.action,"compare");
  const saved = await query(provider, {action:"save", number:2}, next.context);
  assert.equal(saved.context.focus,1);
  saved.context.details[0].가격="1원";
  assert.equal(await query(provider, {action:"compare"}, saved.context),null);
  assert.equal(provider.calls.length,1);
});

test("no results and authentication, rate limit and network failures never turn into fake offers", async () => {
  const empty = await query(mockProvider({search_metadata:{status:"Success"}}),plan);
  assert.equal(empty.action, "reply");
  assert.equal(empty.query,"저소음 키보드");
  assert.deepEqual(empty.context.picks,[]);
  for (const [status, expected] of [[401,503],[403,503],[429,429],[500,502],[200,502]]) {
    const provider = mockProvider();
    provider.fetcher = () => Response.json({error:provider.key},{status});
    await assert.rejects(naverOffers("키보드","키보드", provider), e =>
      e instanceof SearchError && e.status === expected && !e.message.includes(provider.key));
    assert.equal(provider.records.size,0);
  }
});

test("status reveals only search mode and offline recommendations have real reference links", async () => {
  for (const key of ["", "dummy-for-test"]) {
    const r = await worker.fetch(new Request("https://modo.test/api/status"), {SERPAPI_KEY:key});
    assert.deepEqual(await r.json(), {catalog:key ? "naver":"reference"});
  }
  const result = await query({},plan);
  assert.match(result.answer,/참고 가격/);
  assert.ok(result.items.every(p=>p.source==="reference" && p.link.startsWith("https://prod.danawa.com/")));
});

test("explicit conditions rank above cheaper unverified matches", () => {
  const data = { shopping_results: [
    {title:"일반 키보드", price:10000, link:"https://smartstore.naver.com/p1"},
    {title:"저소음 키보드", price:20000, link:"https://smartstore.naver.com/p2"}
  ]};
  const items = rank(parseOffers(data, "키보드"), {type:"키보드", quiet:true});
  assert.equal(items[0].name, "저소음 키보드");
  assert.deepEqual(items[0].unknown, []);
  assert.deepEqual(items[1].unknown, ["저소음"]);
});
