// 화면을 조작하는 말을 알아듣는 곳이에요. AI에게 묻지 않고 바로 실행해서 빨라요.
const WORDS = [["첫", 1], ["두", 2], ["둘", 2], ["세", 3], ["셋", 3]]; // "첫 번째", "둘째" 같은 순서 말

function normalize(text) { // 말을 비교하기 쉽게 다듬기
  let t = String(text).replace(/[.!?~]/g, " ").replace(/\s+/g, " ").trim(); // 문장 부호와 겹친 빈칸 지우기
  for (const [word, n] of WORDS) t = t.replace(new RegExp(word + " ?(?:번째|째|번 (?=상품|제품|거|것))", "g"), n + "번"); // 순서 말을 숫자로 바꾸기
  t = t.replace(/일 ?번/g, "1번").replace(/삼 ?번/g, "3번"); // 한글로 적힌 번호 바꾸기
  t = t.replace(/(1번(?:이랑|랑|하고|과|와)? ?)이 ?번/g, "$12번"); // "1번이랑 이번"의 이번은 2번 ("이번에"와 구분)
  return t.replace(/([1-9])(?= ?(?:,|이랑|랑|하고|과|와|및)? ?[1-9] ?번)/g, "$1번"); // "1, 2번"처럼 생략한 "번" 채우기
} // 다듬기 끝

export function parseCommand(text, count = 0) { // 말에서 화면 명령 찾기 (count는 지금 추천한 상품 수)
  const t = normalize(text); // 다듬은 말
  if (!t || t.length > 30) return null; // 긴 말은 상담이나 검색으로 보고 AI에게 넘기기
  const only = (pattern) => new RegExp("^(?:" + pattern + ")(?: ?(?:해|해 줘|해줘|줘|줄래|주세요|가 줘|가줘|가자|가))?$").test(t); // 그 말만 했는지 보기

  const style = t.match(/^(친한 친구|친구|꼼꼼한 전문가|전문가|알뜰 살림꾼|알뜰|기본)(?: ?도우미)?(?: ?(?:처럼|같이|말투|모드|스타일))(?:로)? ?(?:말해|바꿔|해|설정해)(?: ?(?:줘|주세요|줄래))?$/); // "친구처럼 말해 줘"
  if (style) return { name: "persona", persona: /친구/.test(style[1]) ? "friend" : /전문가/.test(style[1]) ? "expert" : /알뜰/.test(style[1]) ? "saver" : "basic" }; // 대화 스타일 바꾸기
  if (only("그만|멈춰|조용히|그만 말해|그만 들어")) return { name: "stop" }; // 멈추기
  if (only("뒤로|뒤로 가|이전 화면(?:으로)?|돌아가|닫아|대화(?: 화면)?으로(?: 돌아가)?")) return { name: "back" }; // 뒤로 가기
  if (only("홈(?: 화면)?(?:으로)?|처음 화면(?:으로)?")) return { name: "home" }; // 처음 화면
  if (/^(?:마이 ?페이지|관심 ?상품|찜한 (?:거|것|상품|목록))(?:을|를|으로)? ?(?:보여|열어|가)/.test(t)) return { name: "my" }; // 마이페이지
  if (/^(?:소리|음성)(?:를)? ?(?:꺼|끄)/.test(t)) return { name: "mute" }; // 소리 끄기
  if (/^(?:소리|음성)(?:를)? ?켜/.test(t)) return { name: "unmute" }; // 소리 켜기
  if (only("(?:화면 )?(?:아래로|밑으로)(?: 내려)?|스크롤 내려|내려")) return { name: "scroll", down: true }; // 아래로 넘기기
  if (only("(?:화면 )?위로(?: 올려)?|스크롤 올려|올려")) return count ? null : { name: "scroll", down: false }; // 위로 넘기기 (추천 중의 "올려 줘"는 예산 이야기일 수 있어요)

  if (!count || /찾아|검색|예산|[0-9] ?(?:만|천)? ?원/.test(t)) return null; // 추천한 상품이 없거나 새로 찾는 말이면 넘기기
  const found = [...t.matchAll(/([1-9]) ?번/g)].map((m) => Number(m[1])); // 말한 번호 모으기
  if (/마지막/.test(t)) found.push(count); // "마지막 거"
  const numbers = [...new Set(found)]; // 같은 번호는 한 번만
  const out = numbers.some((n) => n > count); // 없는 번호를 말했는지
  const make = (name) => (out ? { name: "missing" } : { name, numbers }); // 명령 만들기

  if (/비교/.test(t)) { // 비교하자는 말
    if (/담/.test(t)) return numbers.length ? make("add") : null; // 비교에 담기
    if (!/비교(?:해|해서)?(?: ?(?:줘|줄래|주세요|봐|봐 줘|볼래|보여 ?줘))?$/.test(t)) return null; // 비교하며 묻는 말은 AI에게
    if (numbers.length >= 2) return make("compare"); // 번호를 골라 비교
    if (!numbers.length && count >= 2 && /전부|모두|[둘셋] ?다/.test(t)) return { name: "compare", numbers: [1, 2, 3].slice(0, count) }; // "셋 다"처럼 말하면 전부 비교
    return null; // 그 밖에는 AI에게
  } // 비교 끝
  if (numbers.length !== 1) return null; // 나머지 명령은 상품 하나에만
  if (/(?:찜|관심).*(?:빼|취소|해제|삭제)/.test(t)) return make("unsave"); // 관심 상품에서 빼기
  if (/찜|관심 ?상품|저장/.test(t)) return make("save"); // 관심 상품에 담기
  if (/자세히|상세|보여|열어|크게|살래|사러|구매|판매처|링크/.test(t)) return make("detail"); // 자세히 보기
  return null; // 명령이 아니면 AI에게
} // 명령 찾기 끝
