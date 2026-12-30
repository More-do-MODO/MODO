// 네이버 검색 결과와 저장해 둔 상품 모두 같은 비교 항목을 씁니다.
export function facts(item) {
  const fields = item.type === "키보드" ? ["무게", "배터리", "소음", "크기"] : ["무게", "배터리", "착용 방식", "방수"];
  return [...fields.map(key => [key, item.specs[key] || "확인 불가"]),
    ["판매처", item.store || "확인 불가"],
    ["평점", item.rating ? String(item.rating) : "확인 불가"],
    ["리뷰", item.reviews == null ? "확인 불가" : item.reviews.toLocaleString("ko-KR") + "개"]];
}

export function safeURL(value) {
  if (typeof value !== "string" || value.length > 4096) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export function productKey(p) {
  return JSON.stringify([p.source, p.name, p.store]);
}

export function shoppingURL(query) {
  return "https://search.shopping.naver.com/search/all?query=" + encodeURIComponent(query);
}
