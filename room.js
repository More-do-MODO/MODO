// PC와 휴대폰 사이에서 메시지를 전해 주는 방이에요 (Cloudflare Durable Object). 내용은 저장하지 않아요.
const FROM = { phone: ["mic", "level", "said"], host: ["show", "bye"] }; // 각 기기가 보낼 수 있는 메시지 종류
const other = (role) => (role === "host" ? "phone" : "host"); // 상대편 이름

export class Room { // 방 하나
  constructor(ctx) { this.ctx = ctx; } // Cloudflare가 준 도구 기억하기

  fetch(request) { // 기기가 들어오면
    const role = new URL(request.url).searchParams.get("role"); // PC인지 휴대폰인지
    const [client, server] = Object.values(new WebSocketPair()); // 통로의 양 끝 만들기
    this.join(server, role); // 방에 넣기
    return new Response(null, { status: 101, webSocket: client }); // 반대쪽 끝을 기기에 주기
  } // 들어오기 끝

  join(socket, role) { // 방에 넣는 기능
    for (const old of this.ctx.getWebSockets(role)) old.close(4001, "replaced"); // 같은 역할은 하나만 (새 기기가 우선)
    this.ctx.acceptWebSocket(socket, [role]); // 연결 받기
    const peers = this.open(other(role)); // 상대가 있는지
    socket.send(JSON.stringify({ type: "peer", on: peers.length > 0 })); // 나에게 알리기
    for (const peer of peers) peer.send(JSON.stringify({ type: "peer", on: true })); // 상대에게 알리기
  } // 넣기 끝

  open(role) { return this.ctx.getWebSockets(role).filter((s) => s.readyState === 1); } // 열려 있는 연결만 고르기

  webSocketMessage(socket, data) { // 메시지가 오면
    if (typeof data !== "string" || data.length > 2000) return; // 너무 크거나 글이 아니면 버리기
    const [role] = this.ctx.getTags(socket); // 보낸 쪽
    let message; // 받은 내용
    try { message = JSON.parse(data); } catch { return; } // 읽을 수 없으면 버리기
    if (!FROM[role]?.includes(message?.type)) return; // 정해진 종류만 전달
    for (const peer of this.open(other(role))) peer.send(data); // 상대에게 전달
  } // 전달 끝

  webSocketClose(socket, code) { // 연결이 끊기면
    const [role] = this.ctx.getTags(socket); // 나간 쪽
    try { socket.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* 이미 닫힘 */ } // 마저 닫기
    if (this.open(role).some((s) => s !== socket)) return; // 새 기기가 대신 들어왔으면 알릴 필요 없음
    for (const peer of this.open(other(role))) peer.send(JSON.stringify({ type: "peer", on: false })); // 상대에게 알리기
  } // 끊김 처리 끝

  webSocketError(socket) { this.webSocketClose(socket, 1011); } // 오류도 끊긴 것으로 처리
} // 방 끝
