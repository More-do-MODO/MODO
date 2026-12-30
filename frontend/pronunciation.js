// Only the spoken copy changes. Keep the original prices and names in chat.
const digits = "영일이삼사오육칠팔구";
const letters = "에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 지".split(" ");
const names = {MODO:"모도", QCY:"큐씨와이", CROSSKY:"크로스카이", RACE:"레이스", OFFICEPRO:"오피스 프로", PRO:"프로", MAX:"맥스", MINI:"미니", PLUS:"플러스", AIR:"에어", BUDS:"버즈", BLUETOOTH:"블루투스"};
const units = {kg:"킬로그램", g:"그램", mm:"밀리미터", cm:"센티미터", mah:"밀리암페어시", hz:"헤르츠", khz:"킬로헤르츠", db:"데시벨", "%":"퍼센트"};
const native = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열", "열한", "열두"];

function number(value) {
  const [whole, fraction] = value.split(".");
  const n = Number(whole);
  if (whole.length > 12) return Array.from(value, d => digits[d] || " 점 ").join("");
  let result = "";
  if (n >= 100000000) result += number(String(Math.floor(n / 100000000))) + "억 ";
  const man = Math.floor(n / 10000) % 10000;
  if (man) result += (man === 1 && !result ? "" : number(String(man))) + "만 ";
  for (let i = 3; i >= 0; i--) {
    const d = Math.floor(n / 10 ** i) % 10;
    if (d) result += (d === 1 && i ? "" : digits[d]) + ["","십","백","천"][i];
  }
  return (result.trim() || "영") + (fraction ? " 점 " + Array.from(fraction, d => digits[d]).join("") : "");
}

function acronym(word) {
  return Array.from(word, letter => letters[letter.charCodeAt(0)-65]).join("");
}

export function spokenText(text) {
  return text.normalize("NFC")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D*#_`"'“”‘’<>()[\]{}]/gu, "")
    .replace(/[·•|/:;]/g, ", ").replace(/…+/g, ".")
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, "")
    .replace(/₩\s*(\d+)/g, "$1원")
    .replace(/(\d)\s*[-~–]\s*(?=\d)/g, "$1에서 ")
    .replace(/(\d+(?:\.\d+)?)\s*(만|천)?\s*원/g, (_, n, scale) =>
      number(scale ? String(Math.round(Number(n) * (scale === "만" ? 10000 : 1000))) : n) + " 원")
    .replace(/(\d+(?:\.\d+)?)\s*(kg|g|mm|cm|mah|khz|hz|db|%)(?![a-z])/gi,
      (_, n, unit) => number(n) + " " + units[unit.toLowerCase()])
    .replace(/(\d+(?:\.\d+)?)\s*(시간|개(?!월)|번째|가지|대(?!신))/g, (_, n, unit) => {
      if (unit === "시간" && n.endsWith(".5")) {
        const hours = n.slice(0, -2);
        return Number(hours) ? (native[hours] || number(hours)) + " 시간 반" : "삼십 분";
      }
      return (native[n] || number(n)) + " " + unit;
    })
    .replace(/([a-zA-Z]{1,5})-?(\d+)([a-zA-Z]*)/g, (_, prefix, code, suffix) => {
      const value = code.length < 3 && code[0] !== "0" ? number(code) :
        Array.from(code, d => d === "0" ? "공" : digits[d]).join("");
      return acronym(prefix.toUpperCase()) + " " + value + (suffix ? " " + acronym(suffix.toUpperCase()) : "");
    })
    .replace(/[a-zA-Z]+/g, word => names[word.toUpperCase()] || (/^[A-Z]{1,4}$/.test(word) ? acronym(word) : word))
    .replace(/\d+(?:\.\d+)?/g, number)
    .replace(/[-–—]+/g, " ")
    .replace(/\s+/g, " ").replace(/\s+([,.!?])/g, "$1").trim();
}

export function sentences(text) {
  const parts = [];
  for (let line of spokenText(text).split(/(?<=[.!?])\s+/)) {
    while (line.length > 90) {
      let split = line.lastIndexOf(" ", 89);
      if (split < 40) split = 89;
      parts.push(line.slice(0, split).replace(/[, ]*$/, "."));
      line = line.slice(split).trim();
    }
    if (/[\p{L}\p{N}]/u.test(line)) parts.push(/[.!?]$/.test(line) ? line : line.replace(/,+$/, "") + ".");
  }
  return parts;
}
