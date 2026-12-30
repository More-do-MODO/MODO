// GPU 컴퓨터와 Cloudflare를 이어 주는 중계소예요 (Cloudflare Durable Object). 소리와 대화는 저장하지 않아요.
const STALE = 60000; // 이 시간(밀리초) 동안 상태 알림이 없으면 꺼진 것으로 봐요
export const LIMIT = { stt: 15000, chat: 35000 }; // GPU 답을 기다리는 최대 시간 (넘으면 Cloudflare로 넘어가요)

export class GpuHub { // 중계소 하나
  constructor(ctx) { this.ctx = ctx; this.waiting = new Map(); } // Cloudflare 도구, 답을 기다리는 요청 목록

  async fetch(request) { // 요청이 오면
    const { pathname } = new URL(request.url); // 어떤 요청인지
    if (pathname === "/status") return Response.json(this.status()); // 상태 묻기
    if (pathname === "/run") return this.run(await request.json()); // GPU에게 일 시키기
    const [client, server] = Object.values(new WebSocketPair()); // GPU 컴퓨터와의 통로 만들기
    this.join(server); // 통로 받기
    return new Response(null, { status: 101, webSocket: client }); // 반대쪽 끝 주기
  } // 요청 처리 끝

  join(socket) { // GPU 컴퓨터가 들어오면
    for (const old of this.ctx.getWebSockets()) old.close(4001, "replaced"); // 새 연결 하나만 남기기
    this.ctx.acceptWebSocket(socket); // 연결 받기
  } // 들어오기 끝

  open() { return this.ctx.getWebSockets().filter((s) => s.readyState === 1); } // 열려 있는 연결

  find(kind) { // kind(stt 또는 chat)를 할 준비가 된 연결 찾기
    const name = kind === "stt" ? "stt" : "llm"; // 상태 이름
    return this.open().find((s) => { // 열린 연결 중에서
      const info = s.deserializeAttachment(); // 마지막 상태 알림
      return info?.[name] && Date.now() - info.at < STALE; // 준비됐고 최근에 소식이 있는 것
    }); // 찾기 끝
  } // find 끝

  status() { // 현재 상태
    return { connected: this.open().length > 0, stt: !!this.find("stt"), llm: !!this.find("chat") }; // 연결, 음성인식, 답변 모델
  } // 상태 끝

  async run({ kind, payload }) { // GPU에게 일 시키기
    const socket = this.find(kind); // 준비된 연결
    if (!socket) return new Response(null, { status: 503 }); // 없으면 바로 알려 주기
    const id = crypto.randomUUID(); // 요청 번호
    const result = await new Promise((resolve) => { // 답 기다리기
      const done = (value) => { clearTimeout(timer); this.waiting.delete(id); resolve(value); }; // 기다림 끝내기
      const timer = setTimeout(() => { // 너무 오래 걸리면
        const info = socket.deserializeAttachment(); // 마지막 상태
        socket.serializeAttachment({ ...info, [kind === "stt" ? "stt" : "llm"]: false }); // 다음 상태 알림까지 쉬게 하기
        done(null); // 실패
      }, LIMIT[kind]); // 제한 시간
      this.waiting.set(id, { socket, done }); // 기다리는 목록에 넣기
      try { socket.send(JSON.stringify({ type: "run", id, kind, ...payload })); } catch { done(null); } // 일 보내기
    }); // 기다리기 끝
    if (!result?.ok) return new Response(null, { status: 502 }); // 실패
    return Response.json(result.output); // 성공
  } // run 끝

  webSocketMessage(socket, data) { // GPU 컴퓨터가 메시지를 보내면
    if (typeof data !== "string") return; // 글이 아니면 무시
    let message; // 받은 내용
    try { message = JSON.parse(data); } catch { return; } // 읽을 수 없으면 무시
    if (message?.type === "status") { // 상태 알림이면
      socket.serializeAttachment({ stt: message.stt === true, llm: message.llm === true, at: Date.now() }); // 기억하기
    } else if (message?.type === "result") { // 일 결과면
      const job = this.waiting.get(message.id); // 기다리던 요청
      if (job?.socket === socket) job.done(message); // 전달
    } // 종류 나누기 끝
  } // 메시지 처리 끝

  webSocketClose(socket) { // 연결이 끊기면
    try { socket.close(1000); } catch { /* 이미 닫힘 */ } // 마저 닫기
    for (const job of [...this.waiting.values()]) if (job.socket === socket) job.done(null); // 기다리던 요청은 바로 실패 처리
  } // 끊김 끝

  webSocketError(socket) { this.webSocketClose(socket); } // 오류도 끊김으로 처리
} // 중계소 끝
