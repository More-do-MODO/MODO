# 워크스테이션에서 켜 두는 GPU 서버예요. 배포 사이트에 먼저 연결해서 음성 인식과 답변을 대신 해 줘요.
# 사용법: gpu_agent.py [--setup | --check | --install | --uninstall]  (아무것도 없으면 실행)
import base64, json, os, secrets, socket, sys, threading, time, urllib.request  # 기본 도구
from concurrent.futures import ThreadPoolExecutor  # 일을 동시에 처리하는 도구
from pathlib import Path  # 파일 위치 도구

ROOT = Path(__file__).resolve().parent.parent  # MODO 폴더
SETTINGS = ROOT / ".env.gpu"  # 설정 파일 (깃에 올라가지 않아요)
if sys.stdout is None:  # 창 없이 실행하면 (자동 실행)
    sys.stdout = sys.stderr = open(ROOT / "gpu-agent.log", "a", encoding="utf-8", buffering=1)  # 파일에 기록


def log(text):  # 시간과 함께 기록 (소리와 대화 내용은 적지 않아요)
    print(time.strftime("%H:%M:%S"), text, flush=True)


def load_settings():  # 설정 읽기
    settings = {"MODO_URL": "https://modo.voice-ai-ko.workers.dev", "GPU_TOKEN": "",
                "OLLAMA_URL": "http://127.0.0.1:11434", "OLLAMA_MODEL": "qwen3.5:9b"}  # 기본값
    if SETTINGS.exists():  # 설정 파일이 있으면
        for line in SETTINGS.read_text(encoding="utf-8-sig").splitlines():  # 한 줄씩
            key, found, value = line.partition("=")  # 이름=값 나누기
            if found and key.strip() in settings:  # 아는 이름이면
                settings[key.strip()] = value.strip()  # 바꾸기
    return settings


def setup():  # 처음 한 번: 비밀 토큰 만들기
    if load_settings()["GPU_TOKEN"]:  # 이미 있으면
        print(".env.gpu에 토큰이 이미 있어요. 그대로 써요.")
    else:  # 없으면
        with SETTINGS.open("a", encoding="utf-8") as f:  # 설정 파일에
            f.write("\nGPU_TOKEN=" + secrets.token_urlsafe(32) + "\n")  # 무작위 토큰 적기
    print("Cloudflare에도 같은 값을 넣어요 (npx wrangler secret put GPU_TOKEN):")
    print(load_settings()["GPU_TOKEN"])


def address(settings, path):  # https://... -> wss://...
    return "ws" + settings["MODO_URL"].rstrip("/")[4:] + path


def connect_hub(settings):  # 배포 사이트의 GPU 입구에 연결
    from websockets.sync.client import connect
    return connect(address(settings, "/api/gpu/connect"), open_timeout=15, max_size=4 * 1024 * 1024,
                   additional_headers={"Authorization": "Bearer " + settings["GPU_TOKEN"]})


def explain(error):  # 오류를 쉬운 말로
    code = getattr(getattr(error, "response", None), "status_code", None)  # 서버가 준 번호
    if code == 401:
        return "토큰이 달라요 (.env.gpu와 Cloudflare의 GPU_TOKEN 확인)"
    if code == 404:
        return "배포 사이트에 GPU 입구가 없어요 (새로 배포했는지, GPU_TOKEN을 넣었는지 확인)"
    return f"{type(error).__name__}: {str(error)[:200]}"


def check(settings):  # 학교 네트워크에서 연결되는지 확인 (모델은 안 불러와요)
    from websockets.sync.client import connect
    site = settings["MODO_URL"].rstrip("/")
    try:  # 1) 웹소켓 자체가 되는지 (휴대폰 연결용 입구를 잠깐 써요)
        room = address(settings, f"/api/room?id={secrets.token_hex(16)}&role=host")
        with connect(room, origin=site, open_timeout=15) as ws:
            ws.recv(timeout=10)
        print("1. WebSocket 연결: 됨")
    except Exception as error:
        print("1. WebSocket 연결: 안 됨 -", explain(error))
        return
    try:  # 2) GPU 입구에 토큰으로 들어갈 수 있는지
        with connect_hub(settings):
            print("2. GPU 입구: 됨")
    except Exception as error:
        print("2. GPU 입구: 안 됨 -", explain(error))


def ollama(settings, path, body=None, timeout=60):  # 내 컴퓨터의 Ollama에 요청
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(settings["OLLAMA_URL"] + path, data=data, timeout=timeout) as response:
        return json.load(response)


def chat(settings, message):  # 답변 만들기
    data = ollama(settings, "/api/chat", {
        "model": settings["OLLAMA_MODEL"], "messages": message["messages"], "stream": False, "format": "json",
        "think": False, "keep_alive": -1,  # 생각 과정 끄고, 모델을 계속 켜 두기
        "options": {"temperature": message.get("temperature", 0.4), "num_predict": message.get("max_tokens", 768), "num_ctx": 8192}})
    return data["message"]["content"]


def llm_ready(settings):  # Ollama에 모델이 있는지
    try:
        names = [m["name"] for m in ollama(settings, "/api/tags", timeout=3)["models"]]
        return settings["OLLAMA_MODEL"] in names
    except Exception:
        return False


def prepare_models(settings):  # 모델을 미리 불러와서 첫 대답이 느리지 않게
    transcribe = None
    try:  # 음성 인식
        import numpy, stt_gpu  # 불러오는 순간 모델이 올라가요
        list(stt_gpu.model.transcribe(numpy.zeros(16000, dtype=numpy.float32), language="ko")[0])  # 빈 소리로 시험
        transcribe = stt_gpu.transcribe
        log("음성 인식 준비 완료")
    except Exception as error:
        log("음성 인식 준비 실패 - " + explain(error))
    try:  # 답변 모델
        chat(settings, {"messages": [{"role": "user", "content": '{"hi":true} 를 JSON으로 답해'}], "max_tokens": 20})
        log("답변 모델 준비 완료")
    except Exception as error:
        log("답변 모델 준비 실패 (Ollama가 켜져 있고 모델을 받았는지 확인) - " + explain(error))
    return transcribe


def serve(settings):  # 계속 연결해 두고 일 받기
    lock = socket.socket()  # 두 번 켜지는 것 막기용
    try:
        lock.bind(("127.0.0.1", 8772))
    except OSError:
        log("GPU 서버가 이미 켜져 있어요.")
        return
    if not settings["GPU_TOKEN"]:
        log("토큰이 없어요. 먼저 --setup 을 실행하세요.")
        return
    transcribe = prepare_models(settings)
    stt_lock = threading.Lock()  # 음성 인식은 한 번에 하나씩
    pool = ThreadPoolExecutor(max_workers=4)

    def handle(ws, message):  # 일 하나 처리
        started = time.time()
        try:
            if message["kind"] == "stt":
                with stt_lock:
                    output = {"text": transcribe(base64.b64decode(message["audio"]))}
            else:
                output = {"response": chat(settings, message)}
            result = {"type": "result", "id": message["id"], "ok": True, "output": output}
        except Exception as error:
            log("처리 실패 - " + type(error).__name__)
            result = {"type": "result", "id": message["id"], "ok": False}
        try:
            ws.send(json.dumps(result))
            log(f"{message['kind']} {time.time() - started:.1f}초")
        except Exception:
            log("결과를 보내지 못했어요 (연결 끊김)")

    wait = 1  # 다시 연결까지 기다릴 시간
    while True:  # 끊겨도 계속 다시 연결
        try:
            with connect_hub(settings) as ws:
                log("연결됨: " + settings["MODO_URL"])
                wait, next_status = 1, 0
                while True:
                    if time.time() >= next_status:  # 20초마다 상태 알리기
                        ws.send(json.dumps({"type": "status", "stt": transcribe is not None, "llm": llm_ready(settings)}))
                        next_status = time.time() + 20
                    try:
                        message = json.loads(ws.recv(timeout=1))
                    except TimeoutError:
                        continue
                    if message.get("type") == "run":
                        pool.submit(handle, ws, message)
        except KeyboardInterrupt:
            log("끕니다")
            return
        except Exception as error:
            if getattr(getattr(error, "rcvd", None), "code", None) == 4001:  # 다른 GPU 컴퓨터가 대신 연결
                wait = 60
            log(f"연결 끊김, {wait}초 뒤 다시 연결 - " + explain(error))
        time.sleep(wait)
        wait = min(wait * 2, 30)


def startup_file():  # Windows '시작 프로그램' 폴더의 파일
    return Path(os.environ["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs/Startup/modo-gpu.cmd"


def autostart(on):  # 자동 실행 켜기/끄기
    if sys.platform != "win32":
        print("Windows에서만 쓸 수 있어요.")
        return
    if on:
        python = ROOT / "gpu-env/Scripts/pythonw.exe"  # 창 없이 실행하는 파이썬
        startup_file().write_text(f'@start "" "{python}" "{Path(__file__).resolve()}"\n', encoding="oem")
        print("Windows에 로그인하면 자동으로 켜져요:", startup_file())
    else:
        startup_file().unlink(missing_ok=True)
        print("자동 실행을 껐어요.")


if __name__ == "__main__":
    option = sys.argv[1] if len(sys.argv) > 1 else ""
    if option == "--setup":
        setup()
    elif option == "--check":
        check(load_settings())
    elif option in ("--install", "--uninstall"):
        autostart(option == "--install")
    else:
        serve(load_settings())
