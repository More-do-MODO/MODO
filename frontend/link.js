// PC 화면과 휴대폰을 잇는 통로예요. 끊기면 알아서 다시 연결해요.
export const roomOK = (v) => /^[0-9a-f]{32}$/.test(v || ""); // 방 번호 모양이 맞는지 보기
export const newRoom = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""); // 맞히기 어려운 방 번호 만들기

export function openLink(room, role, onMessage, onStatus) { // 통로 열기 (role은 host=PC, phone=휴대폰)
  let socket, timer, wait = 1000, closed = false; // 연결, 다시 연결 예약, 기다릴 시간, 끝냈는지
  function connect() { // 연결하기
    onStatus("connecting"); // 연결 중이라고 알리기
    const url = new URL("/api/room?id=" + room + "&role=" + role, location.href); // 서버의 방 주소
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"; // 실시간 통신 주소로 바꾸기
    socket = new WebSocket(url); // 연결 시작
    socket.onopen = () => { wait = 1000; onStatus("waiting"); }; // 연결되면 상대를 기다리기
    socket.onmessage = ({ data }) => { // 메시지가 오면
      let message; // 받은 내용
      try { message = JSON.parse(data); } catch { return; } // 읽을 수 없으면 버리기
      if (message.type === "peer") onStatus(message.on ? "linked" : "waiting"); // 상대가 들어오거나 나감
      else onMessage(message); // 그 밖의 메시지 전달
    }; // 메시지 처리 끝
    socket.onclose = ({ code }) => { // 끊기면
      if (closed) return; // 직접 끊은 것이면 그대로 두기
      if (code === 4001) { closed = true; return onStatus("replaced"); } // 다른 기기가 대신 들어왔으면 멈추기
      onStatus("lost"); // 끊겼다고 알리기
      timer = setTimeout(connect, wait); // 조금 뒤 다시 연결
      wait = Math.min(wait * 2, 8000); // 점점 천천히 시도하기
    }; // 끊김 처리 끝
  } // 연결하기 끝
  connect(); // 바로 연결
  return { // 밖에서 쓸 기능
    send(message) { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }, // 보내기
    close() { closed = true; clearTimeout(timer); socket.close(1000); } // 끊기
  }; // 기능 끝
} // 통로 열기 끝
