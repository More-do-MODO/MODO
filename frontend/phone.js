// 휴대폰 마이크로 들은 말을 PC 화면에 보내요.
import { hear, userError } from "./capture.js"; // PC와 같은 녹음·음성 인식 기능
import { openLink, roomOK } from "./link.js"; // PC와 잇는 통로

const $ = (id) => document.getElementById(id); // 화면 조각 가져오기
const room = new URLSearchParams(location.hash.slice(1)).get("r"); // QR 주소에 담긴 방 번호
const LINKS = { connecting: "연결 중이에요", waiting: "PC 화면을 기다리고 있어요", linked: "PC와 연결됐어요", lost: "연결이 끊겼어요. 다시 연결하는 중이에요", replaced: "다른 휴대폰이 대신 연결됐어요", off: "연결을 해제했어요" }; // 연결 상태 글
const PC = { thinking: "MODO가 답을 준비하고 있어요", processing: "MODO가 듣고 이해하는 중이에요", speaking: "PC에서 MODO가 말하고 있어요" }; // PC 상태 글
let link = null; // 지금 통로
let recording = null; // 녹음 중이면 멈추는 도구
let timer; // 소리 크기를 보내는 반복
let sendNow = null; // 말을 시작한 뒤에 바로 보내는 기능
let spoke = false; // 말을 시작했는지

function show(state, text) { // 마이크 상태 보여주기
  document.body.dataset.mic = state; // 상태 적기
  $("state").textContent = text; // 글 보여주기
  $("mic").textContent = state === "listening" ? "그만 듣기" : "말하기"; // 버튼 글
} // 상태 끝

function status(name) { // 연결 상태 보여주기
  document.body.dataset.link = name; // 상태 적기
  $("link").textContent = LINKS[name]; // 글 보여주기
  $("mic").disabled = name !== "linked"; // 연결됐을 때만 말할 수 있게
  $("on").hidden = !["off", "replaced"].includes(name); // 다시 연결 버튼
  $("off").hidden = !$("on").hidden; // 연결 해제 버튼
  if (name !== "linked") stop(); // 끊기면 마이크도 끄기
} // 연결 상태 끝

function stop() { // 마이크 끄기
  recording?.abort(); // 녹음 멈추기
  recording = null; // 비우기
  clearInterval(timer); // 소리 크기 보내기 멈추기
  $("mic").style.setProperty("--level", 0); // 테두리 원래대로
  show("idle", "마이크 꺼짐"); // 상태 알리기
} // 끄기 끝

async function talk() { // 말하기
  const job = recording = new AbortController(); // 이번 녹음
  spoke = false; // 아직 말 전
  $("mine").textContent = ""; $("answer").textContent = ""; // 지난 내용 지우기
  show("listening", "듣고 있어요"); // 내 화면에 알리기
  link.send({ type: "mic", state: "listening" }); // PC에 알리기
  try { // 시도하기
    const text = await hear(job.signal, (analyser, finish) => { // 녹음하고 글자로 바꾸기
      sendNow = finish; // 바로 보내기 기억
      const data = new Uint8Array(analyser.frequencyBinCount); // 소리 담을 곳
      timer = setInterval(() => { // 0.15초마다
        analyser.getByteFrequencyData(data); // 지금 소리
        const level = Math.min(1, data.reduce((a, b) => a + b, 0) / data.length / 90); // 크기를 0~1로
        $("mic").style.setProperty("--level", level.toFixed(2)); // 내 버튼에 보이기
        link.send({ type: "level", value: Number(level.toFixed(2)) }); // PC에도 보내기
      }, 150); // 반복 끝
    }, ({ speaking }) => { // 진행 상황
      if (speaking && !spoke) { spoke = true; $("mic").textContent = "다 말했어요"; } // 말을 시작하면 버튼 바꾸기
    }, () => { // 녹음이 끝나면
      clearInterval(timer); // 소리 크기 보내기 멈추기
      $("mic").style.setProperty("--level", 0); // 테두리 원래대로
      show("processing", "내용을 이해하고 있어요"); // 내 화면
      link.send({ type: "mic", state: "processing" }); // PC 화면
    }); // 인식 끝
    if (job !== recording) return; // 그사이 취소했으면 버리기
    recording = null; // 녹음 끝
    show("idle", "PC로 보냈어요"); // 알리기
    $("mine").textContent = text; // 내 말 보여주기
    link.send({ type: "said", text: text.slice(0, 500) }); // PC에 말 보내기
  } catch (error) { // 실패하면
    if (job !== recording) return; // 취소한 것이면 그대로
    stop(); // 마이크 끄기
    show("error", userError(error)); // 이유 보여주기
    link.send({ type: "mic", state: "error", text: userError(error) }); // PC에도 알리기
  } // 실패 처리 끝
} // 말하기 끝

function open() { // 연결하기
  link = openLink(room, "phone", (message) => { // PC가 보낸 것
    if (message.type === "bye") { disconnect(); $("link").textContent = "PC에서 연결을 해제했어요. QR을 다시 찍어 주세요"; $("on").hidden = true; return; } // PC에서 해제
    if (message.type !== "show") return; // 그 밖에는 무시
    if (message.text) $("answer").textContent = String(message.text); // MODO의 답 보여주기
    if (!recording && PC[message.state]) show("idle", PC[message.state]); // PC 상태 보여주기
    else if (!recording && message.state === "idle") show("idle", "마이크 꺼짐"); // 대기
  }, status); // 상태 처리 연결
} // 연결 끝

function disconnect() { link?.close(); link = null; status("off"); } // 연결 해제

$("mic").onclick = () => { // 큰 버튼
  if (!recording) return talk(); // 쉬는 중이면 말하기
  if (spoke && document.body.dataset.mic === "listening") return sendNow(); // 말한 뒤에는 바로 보내기
  stop(); link.send({ type: "mic", state: "idle" }); // 말 전이면 취소
}; // 버튼 끝
$("off").onclick = () => { stop(); link?.send({ type: "mic", state: "idle" }); disconnect(); }; // 연결 해제 버튼
$("on").onclick = open; // 다시 연결 버튼
document.addEventListener("visibilitychange", () => { if (document.hidden && recording) { stop(); link.send({ type: "mic", state: "idle" }); } }); // 화면을 벗어나면 마이크 끄기

if (roomOK(room)) open(); // 방 번호가 맞으면 연결
else { $("link").textContent = "PC 화면의 QR 코드를 다시 찍어 주세요"; $("off").hidden = true; } // 아니면 안내
