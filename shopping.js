import { createHmac } from "node:crypto";
import { referenceOffers, queryFor, naverOffers, rank } from "./offers.js";
import { planTurn, explainResults, relevantFacts } from "./conversation.js";
import { facts, FIELDS } from "./frontend/catalog.js";
import { PERSONAS } from "./frontend/persona.js";

// 품목은 정해 두지 않고, 짧은 상품 이름이면 모두 받습니다.
const typeOK = v => typeof v === "string" && /^[가-힣a-zA-Z0-9 ]{1,20}$/.test(v) && v.trim() === v && v !== "" && !/\d{7}/.test(v);
const features = ["quiet", "small", "keypad", "fit", "water"];
const isDevice = type => Object.hasOwn(FIELDS, type);
export const actions = ["search", "raise", "explain", "compare", "save", "reply", "reset"];
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
const validMax = v => v === "any" || (Number.isSafeInteger(v) && v > 0 && v <= 1_000_000_000);
const validText = (v, length) => typeof v === "string" && v.trim() && v.length <= length;

const keywordOK = v => typeof v === "string" && /^[가-힣a-zA-Z0-9 .+_-]{1,36}$/.test(v) && !/\d{7}/.test(v);

function validContext({wants, asked, picks, focus}) {
  if (!isObject(wants) || !["", "type", "max", "detail", "relax"].includes(asked)) return false;
  for (const [key, value] of Object.entries(wants)) {
    if (key === "type" && typeOK(value)) continue;
    if (key === "keyword" && keywordOK(value)) continue;
    if (key === "max" && validMax(value)) continue;
    if (![...features, "light", "long"].includes(key) || value !== true) return false;
  }
  if ((wants.small && wants.keypad) || (wants.light && wants.long)) return false;
  return Array.isArray(picks) && picks.length <= 3 && new Set(picks).size === picks.length &&
    picks.every(name => validText(name, 110)) &&
    Number.isInteger(focus) && focus >= -1 && focus < picks.length;
}

async function recommend(plan, context, budget, provider) {
  const { asked } = context;
  const w = { ...context.wants };
  if (typeOK(plan.type)) {
    // 품목이 바뀌면 이전 품목의 조건을 가져오지 않습니다. 옷을 찾는데 이어폰 예산이 남지 않게 합니다.
    if (w.type && w.type !== plan.type) {
      delete w.light; delete w.long; delete w.keyword;
      if (!(isDevice(w.type) && isDevice(plan.type))) delete w.max;
    }
    w.type = plan.type;
  }
  if (validMax(plan.max)) w.max = plan.max;
  if (!w.max && budget && w.type) w.max = budget;
  for (const key of features) {
    if (plan[key] === true) w[key] = true;
    if (plan[key] === false) delete w[key];
  }
  if (w.type === "키보드") { delete w.fit; delete w.water; }
  if (w.type === "이어폰") { delete w.quiet; delete w.keypad; delete w.small; }
  if (w.type && !isDevice(w.type)) for (const key of [...features, "light", "long"]) delete w[key];
  if (w.small && w.keypad) {
    if (plan.keypad) delete w.small;
    else delete w.keypad;
  }
  if (["light","long","price"].includes(plan.sort)) {
    delete w.light;
    delete w.long;
    if (plan.sort !== "price") w[plan.sort] = true;
  }
  if (plan.keyword === "") delete w.keyword;
  else if (keywordOK(plan.keyword)) {
    // 이미 필터에 있는 표현을 검색어와 조건 태그에 중복해서 넣지 않습니다.
    const used = new Set(queryFor({ ...w, keyword: "" }).split(" "));
    if (w.quiet) { used.add("조용한"); used.add("무소음"); }
    if (w.small) used.add("작은");
    if (w.light) used.add("가벼운");
    const keyword = plan.keyword.trim().split(/\s+/).filter(word => !used.has(word)).join(" ");
    if (keyword) w.keyword = keyword;
  }
  const ask = (asked, answer) => ({ action: "reply", answer, context: { wants: w, asked, picks: [], focus: -1 } });
  if (!w.type) return ask("type", plan.answer || "어떤 제품을 찾고 계세요?");
  // 검색에 필요한 정보가 충분하면 예산과 세부 조건을 따로 묻지 않습니다.
  if (plan.answer && !asked && !context.picks.length) {
    if (plan.ask === "max" && !w.max) return ask("max", plan.answer);
    if (plan.ask === "detail" && !w.keyword && !features.some(key => w[key])) return ask("detail", plan.answer);
  }

  const query = queryFor(w);
  const offers = provider.key ? await naverOffers(query, w.type, provider) : referenceOffers;
  const ranked = rank(offers, w, provider.persona);
  if (!ranked.length) {
    const message = provider.key ? "이 검색어로는 네이버에서 가격을 확인할 수 있는 상품을 찾지 못했어요."
      : isDevice(w.type) ? "저장된 참고 상품에는 이 조건에 맞는 제품이 없어요."
      : "지금은 저장해 둔 키보드와 이어폰만 보여드릴 수 있어요. 아래 링크에서 직접 찾아보세요.";
    return { ...ask("", message + " 다른 조건으로 찾아볼까요?"), query };
  }
  if (plan.action === "raise" && asked === "relax") {
    w.max = Math.ceil(Math.min(...ranked.map(p => p.price)) / 10000) * 10000;
  }
  const items = ranked.filter(p => !w.max || w.max === "any" || p.price <= w.max).slice(0, 3);
  if (!items.length) {
    const minimumPrice = Math.min(...ranked.map(p => p.price));
    return { ...ask("relax", `찾은 상품 중 가장 저렴한 가격은 ${minimumPrice.toLocaleString("ko-KR")}원이에요. 예산을 조금 올려 볼까요?`), minimumPrice, query };
  }
  const picks = items.map(p => p.name);
  const next = { wants: w, asked: "", picks, focus: -1 };
  // 후속 질문에는 상품 페이지 주소나 원본 응답 없이 검증된 사양만 다시 받습니다.
  if (provider.key) {
    next.details = items.map(describe);
    next.signature = sign(next.details, provider.key);
  }
  return { action: "recommend", query, items, context: next };
}

function describe(item, index) {
  return { number: index + 1, name: item.name, type: item.type, 가격: item.price + "원",
    ...Object.fromEntries(facts(item)), ...item.specs, 광고: !!item.sponsored, 미확인: item.unknown || [] };
}

function sign(details, key) {
  return createHmac("sha256", key).update("modo-offers-v1:" + JSON.stringify(details)).digest("hex");
}

function decide(plan, context, budget, provider) {
  const { picks, focus } = context;
  const reply = answer => ({ action: "reply", answer, context });
  if (plan.action === "reset") return { action: "reset", answer: "좋아요, 처음부터 다시! 어떤 걸 찾아볼까요?",
    context: { wants: {}, asked: "type", picks: [], focus: -1 } };
  if (plan.action === "search" || plan.action === "raise") return recommend(plan, context, budget, provider);
  if (plan.action === "compare" && picks.length < 2) return reply(plan.answer || "어떤 두 제품을 비교할까요?");
  if (plan.action === "save" || plan.action === "explain") {
    const index = Number.isInteger(plan.number) ? plan.number - 1 : focus;
    if (!picks.length) return reply(plan.action === "explain" && plan.answer ? plan.answer : "어떤 상품을 말씀하시는지 알려주세요.");
    if (index >= picks.length || index < -1) return reply(`지금 추천한 상품은 ${picks.length}개예요.`);
    if (plan.action === "save") {
      if (index < 0 && picks.length !== 1) return reply("몇 번째 상품을 찜해 둘까요?");
      context.focus = Math.max(0, index);
      return { action: "save", answer: `${picks[context.focus]}, 관심 상품에 담았어요. 실제로 결제되지는 않아요.`, context };
    }
    context.focus = Math.max(-1, index);
  }
  if (!plan.answer) throw new Error("Missing AI answer");
  return { action: plan.action === "compare" ? "compare" : "reply", answer: plan.answer, context };
}

export async function shop(data, ai, model, provider = {}) {
  if (!validText(data?.question, 500)) return null;
  const { question, budget = 0, history = [], context = {}, persona = "basic" } = data;
  if (!Object.hasOwn(PERSONAS, persona)) return null;
  if (!isObject(context) || !(budget === 0 || (Number.isInteger(budget) && validMax(budget))) ||
      !Array.isArray(history) || history.length > 5 ||
      !history.every(h => validText(h?.question, 500) && validText(h?.answer, 500))) return null;
  const { wants = {}, asked = "", picks = [], focus = -1 } = context;
  const state = { wants, asked, picks, focus };
  if (!validContext(state)) return null;
  if (question.trim() === "처음부터 다시") return decide({ action: "reset" }, state, budget);
  let candidates = [];
  if (picks.length && provider.key) {
    const { details, signature } = context;
    if (!Array.isArray(details) || details.length !== picks.length || signature !== sign(details, provider.key) ||
        !details.every((item,i) => item.name === picks[i] && item.type === wants.type)) return null;
    candidates = details;
    state.details = details;
    state.signature = signature;
  } else if (picks.length) {
    const items = picks.map(name => referenceOffers.find(p => p.name === name && p.type === wants.type));
    if (items.some(p => !p)) return null;
    candidates = items.map(describe);
  }
  const turns = history.map(({ question, answer }) => ({ question, answer }));
  const plan = await planTurn(ai, model, {
    wants, asked, candidates: relevantFacts(candidates, question, turns),
    focus: focus + 1, defaultBudget: budget || null, history: turns, question
  }, persona);
  if (!actions.includes(plan.action)) throw new Error("Invalid AI action");
  // 용어 설명 등 이전 문답의 배열을 새 검색에 끌어오지 않습니다. 기존에 선택한 배열은 유지합니다.
  if (plan.action === "search" && turns.length && !asked && (plan.small || plan.keypad)) {
    const evidence = plan.layoutEvidence;
    const quoted = validText(evidence, 50) && question.includes(evidence.trim());
    if (!quoted && !/배열|키패드|텐키|[0-9]+키|크기|작은|작고|좁|미니|공간|휴대|숫자|계산|그걸로|그거/.test(question)) {
      delete plan.small;
      delete plan.keypad;
    }
  }
  const result = await decide(plan, state, budget, { ...provider, persona });
  if (!result.query) {
    if (["search", "reply", "explain", "compare"].includes(plan.action)) result.suggestions = plan.suggestions;
    return result;
  }

  // 검색을 실행한 턴에만 한 번 더 호출합니다. 두 번째 응답은 설명만 바꿀 수 있습니다.
  const found = result.items || [];
  const source = provider.key ? "naver" : "reference";
  try {
    const advice = await explainResults(ai, model, {
      question, history: turns, wants: result.context.wants, source, query: result.query,
      candidates: relevantFacts(result.context.details || found.map(describe), question, turns),
      minimumPrice: result.minimumPrice
    }, persona);
    result.answer = advice.answer;
    result.suggestions = advice.suggestions;
    result.reasons = advice.reasons;
  } catch {
    // 설명 생성에 실패해도 이미 검색한 상품을 다시 조회하거나 버리지 않습니다.
    if (found.length) {
      const first = found[0];
      const label = source === "reference" ? "저장된 참고가" : "표시 가격";
      result.answer = `첫 번째 상품은 ${first.name}이고, ${label}은 ${first.price.toLocaleString("ko-KR")}원이에요.`;
    }
  }
  return result;
}
