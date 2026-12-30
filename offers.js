import { safeURL, FIELDS } from "./frontend/catalog.js";

// 공개 상품 페이지에서 확인한 참고가입니다. 실시간 검색 결과와 섞지 않습니다.
const references = [
  ["키보드", "지클릭커 OFFICEPRO WK10 퍼플", 16400, 56059454, {무게:"398g", 소음:"저소음", 크기:"풀배열", 연결:"무선 블루투스"}],
  ["키보드", "앱코 MK108 블랙", 18900, 38346917, {무게:"711g", 소음:"저소음", 크기:"풀배열", 연결:"유선"}],
  ["키보드", "로지텍 K380S 스모키블랙", 36330, 28555004, {무게:"415g", 소음:"저소음", 크기:"미니", 연결:"무선 블루투스"}],
  ["키보드", "코시 KB4121BT", 16900, 62175563, {무게:"277g", 크기:"미니", 연결:"무선 블루투스"}],
  ["이어폰", "샤오미 레드미 버즈 6 플레이", 9800, 88132856, {"착용 방식":"커널형", 방수:"IPX4 (이어버드)", 배터리:"7.5시간", 연결:"블루투스"}],
  ["이어폰", "QCY Crossky GTR2 T30", 32500, 65910779, {"착용 방식":"귀걸이형", 방수:"IPX5", 배터리:"8시간", 연결:"블루투스"}],
  ["이어폰", "QCY Crossky C30 T33", 37900, 73695026, {"착용 방식":"이어클립형", 방수:"IPX4", 배터리:"5시간", 연결:"블루투스"}],
  ["이어폰", "QCY RACE", 42900, 104940635, {"착용 방식":"귀걸이형", 방수:"IPX5", 배터리:"10시간", 연결:"블루투스"}]
];

export const referenceOffers = references.map(([type, name, price, code, specs]) => ({
  type, name, price, specs, source: "reference", link: "https://prod.danawa.com/info/?pcode=" + code
}));

export function queryFor(w) {
  const keywords = w.type === "키보드"
    ? [w.quiet && "저소음", w.small && "미니", w.keypad && "풀배열"]
    : w.type === "이어폰" ? [w.fit && "운동용", w.water && "방수"] : [];
  return [w.keyword, ...keywords, w.light && "경량", w.long && "장시간", w.type].filter(Boolean).join(" ");
}

const text = (value, size) => typeof value === "string" ? value.replace(/<[^>]*>/g,"").replace(/\s+/g," ").trim().slice(0, size) : "";
function count(value) {
  const number = typeof value === "number" ? value : Number(text(value, 24).replace(/[,원\s]/g, ""));
  return Number.isSafeInteger(number) && number > 0 && number <= 1_000_000_000 ? number : null;
}

function specifications(name, additional, type) {
  const specs = {};
  const entries = Array.isArray(additional) ? additional.slice(0, 30) : [];
  for (const row of entries) {
    const key = text(row?.title, 30);
    const value = text(row?.value, 45);
    if (!value) continue;
    // 그 밖의 상품은 판매 정보에 적힌 항목을 네 개까지 그대로 보여 줍니다.
    if (!FIELDS[type]) { if (key && Object.keys(specs).length < 4) specs[key] = value; continue; }
    if (/^(무게|제품무게|중량|이어버드 무게)$/.test(key)) specs.무게 = value;
    if (/^(배터리|사용시간|재생시간|1회충전시|음악재생시간)$/.test(key)) specs.배터리 = value;
    if (type === "키보드" && /^(키배열|배열|크기)$/.test(key)) specs.크기 = value;
    if (type === "키보드" && key === "소음") specs.소음 = value;
    if (type === "이어폰" && /^(방수|방수등급|방진방수)$/.test(key)) specs.방수 = value;
    if (type === "이어폰" && /^(착용방식|착용 방식|형태)$/.test(key)) specs["착용 방식"] = value;
  }
  if (type === "키보드") {
    if (!/저소음\s*(?:아님|미지원)/.test(name) && /저소음|무소음|무음/.test(name)) specs.소음 ??= "저소음 표기";
    const layout = name.match(/미니|텐키리스|풀배열|컴팩트|콤팩트|숫자키패드/);
    if (layout) specs.크기 ??= layout[0];
  } else if (type === "이어폰") {
    const ip = name.match(/IP[X0-6][1-9]/i);
    if (ip) specs.방수 ??= ip[0].toUpperCase();
    else if (/방수/.test(name) && !/방수\s*(?:불가|미지원|안됨)/.test(name)) specs.방수 ??= "방수 표기";
    const fit = name.match(/귀걸이형?|이어클립형?|클립형|귀찌형|오픈이어형?|커널형|오픈형|넥밴드/);
    if (fit) specs["착용 방식"] ??= fit[0];
  }
  return specs;
}

export function parseOffers(data, type) {
  const items = [];
  const seen = new Set();
  for (const group of [data?.shopping_results, data?.plus_store_results]) {
    if (!Array.isArray(group)) continue;
    for (const row of group.slice(0, 60)) {
      const name = text(row?.title, 110);
      const link = safeURL(row?.link);
      const price = count(row?.price);
      const key = name.toLowerCase().replace(/\s+/g, "");
      if (!name || !link || !price || seen.has(key) || seen.has(link)) continue;
      // 키보드와 이어폰을 찾을 때만 부속품과 서로의 상품을 걸러 냅니다.
      if (FIELDS[type] && /키스킨|키캡만|키보드\s*(?:커버|파우치)|이어팁|이어폰\s*케이스|충전케이스\s*단품/.test(name)) continue;
      if (type === "키보드" && /이어폰/.test(name)) continue;
      if (type === "이어폰" && /키보드/.test(name)) continue;
      seen.add(key);
      seen.add(link);
      const rating = Number(row.rating);
      items.push({
        source: "naver", type, name, price, link, image: safeURL(row.thumbnail),
        store: text(row.stores, 48), sponsored: row.sponsored === true || new URL(link).hostname === "ader.naver.com",
        rating: rating > 0 && rating <= 5 ? rating : null, reviews: row.reviews === 0 ? 0 : count(row.reviews),
        specs: specifications(name, row.additional, type)
      });
    }
  }
  return items;
}

export class SearchError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

export async function naverOffers(query, type, { key, cache, origin, fetcher = fetch }) {
  // 캐시 주소와 브라우저 응답에는 API 키를 넣지 않습니다.
  const cacheKey = new Request(origin + "/_catalog/v1/" + encodeURIComponent(query));
  const hit = await cache?.match(cacheKey).catch(() => undefined);
  if (hit) return hit.json();
  const url = new URL("https://serpapi.com/search.json");
  url.search = new URLSearchParams({ engine: "naver", where: "nexearch", query, api_key: key });
  let step = "fetch";
  try {
    const response = await fetcher(url.href, { signal: AbortSignal.timeout(15000), redirect: "manual" });
    step = "http-" + response.status;
    if (response.status === 429) throw new SearchError("상품 검색 사용 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.", 429);
    if ([401, 403].includes(response.status)) throw new SearchError("상품 검색 인증에 실패했어요. SerpApi 키를 확인해 주세요.", 503);
    if (!response.ok) throw new Error();
    const data = await response.json();
    step = "payload";
    if (data?.error || data?.search_metadata?.status !== "Success") throw new Error();
    step = "parse";
    const items = parseOffers(data, type);
    step = "cache";
    const ttl = items.length ? 3600 : 300;
    await cache?.put(cacheKey, Response.json(items, { headers: { "Cache-Control": "public, max-age=" + ttl } })).catch(() => {});
    return items;
  } catch (error) {
    if (error instanceof SearchError) throw error;
    // Deliberately omit the URL (contains credentials) and the upstream response.
    if (origin.startsWith("http://127.0.0.1:")) console.warn("SerpApi", step, error.name);
    throw new SearchError("상품 검색에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}

function measurement(value, unit) {
  const match = unit === "g" ? value?.match(/^([\d.]+)\s*(k?g)$/i) : value?.match(/^([\d.]+)\s*(시간|h|일)$/i);
  if (!match) return null;
  return Number(match[1]) * ({ kg: 1000, 일: 24 }[match[2].toLowerCase()] || 1);
}

// A match in Naver's general results is not proof of every requested feature.
function unverified(item, w) {
  const s = item.specs;
  const unknown = [];
  if (w.quiet && !/저소음|무소음|무음/.test(s.소음)) unknown.push("저소음");
  if (w.small && !/미니|텐키리스|컴팩트|콤팩트/.test(s.크기)) unknown.push("소형");
  if (w.keypad && !/풀배열|숫자키패드|풀사이즈/.test(s.크기)) unknown.push("숫자 키패드");
  if (w.fit && !/운동용|스포츠|러닝|런닝|귀걸이|클립|귀찌|이어후크|넥밴드/.test(item.name + " " + s["착용 방식"])) unknown.push("운동용");
  if (w.water && (!s.방수 || /불가|미지원|안됨/.test(s.방수))) unknown.push("방수");
  if (w.light && !s.무게) unknown.push("무게");
  if (w.long && !s.배터리) unknown.push("배터리");
  return unknown;
}

// 대화 스타일에 따른 추천 순서입니다. 값이 없는 상품은 뒤로 보냅니다.
const taste = {
  friend: (a, b) => (b.reviews ?? -1) - (a.reviews ?? -1),
  expert: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || (b.reviews ?? -1) - (a.reviews ?? -1)
};

export function rank(offers, w, persona) {
  const found = offers.filter(item => {
    if (item.type !== w.type) return false;
    // 검색어 일치만으로 상세 사양을 확정하지 않습니다.
    if (item.source === "reference") {
      const s = item.specs;
      const words = [item.name, ...Object.values(s)].join(" ").toLowerCase();
      if (w.keyword && !w.keyword.toLowerCase().split(" ").every(term => words.includes(term))) return false;
      if ((w.quiet && !s.소음) || (w.small && s.크기 !== "미니") || (w.keypad && s.크기 !== "풀배열")) return false;
      if ((w.fit && !/귀걸이|클립/.test(s["착용 방식"])) || (w.water && !s.방수)) return false;
    }
    if (w.keypad && /텐키리스|숫자키없음/.test(item.name)) return false;
    if (w.small && /풀배열/.test(item.name)) return false;
    return true;
  });
  return found.map(p => ({ ...p, unknown: unverified(p, w) })).sort((a, b) => {
    if (a.unknown.length !== b.unknown.length) return a.unknown.length - b.unknown.length;
    if (w.light) {
      const difference = (measurement(a.specs.무게, "g") ?? Infinity) - (measurement(b.specs.무게, "g") ?? Infinity);
      if (difference) return difference;
    }
    if (w.long) {
      const difference = measurement(b.specs.배터리, "h") - measurement(a.specs.배터리, "h");
      if (difference) return difference;
    }
    return taste[persona]?.(a, b) || a.price - b.price;
  });
}
