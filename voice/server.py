# MODO 음성 서버: 듣기(STT)는 Whisper, 말하기(TTS)는 Supertonic 3가 맡아요
import io  # 소리 파일을 메모리에서 만드는 도구
import json  # 데이터를 주고받는 형식을 다루는 도구
import os  # 파일 위치를 찾는 도구
import time  # 걸린 시간을 재는 도구
import wave  # 소리 파일(wav)을 만드는 도구
from concurrent.futures import ThreadPoolExecutor  # GPU 일을 한 줄로 세우는 도구
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # 웹 서버를 만드는 도구

import mlx_whisper  # 맥 GPU용 듣기 도구
import numpy as np  # 소리를 숫자로 다루는 도구
from supertonic import TTS  # 말하기 도구 (Supertonic)

from reading import readable  # 숫자와 영어를 읽기 좋게 바꾸는 기능 (reading.py)

PORT = 8770  # 웹페이지 번호 (땅콩이와 안 겹치게)
STT = "mlx-community/whisper-large-v3-turbo"  # 듣기 모델
VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"]  # 고를 수 있는 목소리 (F는 여자, M은 남자)
HINT = "키보드, 이어폰, 예산, 만 원 이하, 저소음, 방수, 배터리, 비교해 줘"  # 듣기 모델에게 미리 알려주는 쇼핑 단어
HERE = os.path.dirname(os.path.abspath(__file__))  # 이 파일이 있는 폴더
PAGES = {"/": "../frontend/index.html", "/test": "test.html"}  # 주소마다 보여줄 화면
worker = ThreadPoolExecutor(max_workers=1)  # 음성 일은 한 번에 하나씩만 하기
engine = {}  # 불러온 말하기 모델을 담는 곳
made = {}  # 만들어 둔 목소리를 담는 곳 (같은 말은 다시 안 만들기)


def listen(data):  # 목소리를 글자로 바꾸는 기능 (STT)
    sound = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768  # 받은 소리를 숫자로 바꾸기
    if len(sound) < 4800 or np.abs(sound).max() < 0.01:  # 너무 짧거나 조용하면
        return ""  # 아무 말도 안 한 것으로 하기
    result = mlx_whisper.transcribe(sound, path_or_hf_repo=STT, language="ko", initial_prompt=HINT, condition_on_previous_text=False)  # 한국어로 알아듣기
    text = result["text"].strip()  # 알아들은 글자
    return "" if text == HINT else text  # 힌트를 그대로 따라 말했으면 버리기


def speak(text, voice):  # 글자를 목소리로 바꾸는 기능 (TTS)
    key = (text, voice)  # 어떤 말을 어떤 목소리로 했는지
    if key in made:  # 전에 만든 적이 있으면
        return made[key]  # 바로 돌려주기
    if "tts" not in engine:  # 아직 모델을 안 불러왔으면
        print("말하기 모델을 불러오는 중이에요: Supertonic 3")  # 안내하기
        engine["tts"] = TTS(auto_download=True)  # 모델 불러오기 (처음에는 내려받기)
    tts = engine["tts"]  # 불러온 모델 꺼내기
    result, _ = tts.synthesize(readable(text), voice_style=tts.get_voice_style(voice), lang="ko")  # 한국어 목소리 만들기
    sound = np.asarray(result, dtype=np.float32).reshape(-1)  # 소리를 한 줄로 펴기
    if not len(sound):  # 만들어진 소리가 없으면
        raise ValueError("목소리를 만들지 못했어요")  # 멈추기
    file = io.BytesIO()  # 빈 소리 파일 준비하기
    with wave.open(file, "wb") as wav:  # 소리 파일 쓰기 시작
        wav.setnchannels(1)  # 소리 줄기 하나
        wav.setsampwidth(2)  # 소리의 정밀도
        wav.setframerate(tts.sample_rate)  # 소리의 빠르기
        wav.writeframes((np.clip(sound, -1, 1) * 32767).astype(np.int16).tobytes())  # 목소리 넣기
    if len(made) >= 100:  # 100개가 넘으면
        made.pop(next(iter(made)))  # 가장 오래된 것 버리기
    made[key] = file.getvalue()  # 다음에 쓰게 담아두기
    return made[key]  # 완성된 소리 돌려주기


class Server(BaseHTTPRequestHandler):  # 웹 서버가 할 일을 정하기
    def reply(self, code, kind, body, seconds=0.0):  # 결과를 돌려주는 기능
        self.send_response(code)  # 성공인지 실패인지 알려주기
        self.send_header("Content-Type", kind)  # 결과의 종류 알려주기
        self.send_header("Content-Length", str(len(body)))  # 결과의 길이 알려주기
        self.send_header("X-Seconds", "%.2f" % seconds)  # 걸린 시간 알려주기
        self.end_headers()  # 안내 끝내기
        self.wfile.write(body)  # 결과 내용 보내기

    def send(self, data, code=200, seconds=0.0):  # 글자로 된 결과를 돌려주는 기능
        self.reply(code, "application/json; charset=utf-8", json.dumps(data, ensure_ascii=False).encode(), seconds)  # 글자로 바꿔 보내기

    def do_GET(self):  # 누가 화면을 열면
        path = self.path.split("?")[0]  # 주소만 떼어내기
        if path == "/voices":  # 목소리 목록을 달라고 하면
            return self.send({"voices": VOICES})  # 목록 보내기
        if path not in PAGES:  # 없는 주소면
            return self.send({"error": "없는 페이지예요"}, 404)  # 보여주지 않기
        with open(os.path.join(HERE, PAGES[path]), "rb") as file:  # 화면 파일 열기
            self.reply(200, "text/html; charset=utf-8", file.read())  # 화면 보여주기

    def do_POST(self):  # 누가 듣기나 말하기를 부탁하면
        size = int(self.headers.get("Content-Length") or 0)  # 보낸 내용의 길이
        if not 0 < size <= 2000000:  # 비었거나 너무 길면
            return self.send({"error": "내용이 없거나 너무 길어요"}, 413)  # 거절하기
        data = self.rfile.read(size)  # 보낸 내용 읽기
        start = time.time()  # 시작한 시각 기억하기
        try:  # 아래를 시도하기
            if self.path == "/stt":  # 듣기를 부탁하면
                text = worker.submit(listen, data).result()  # GPU로 알아듣기
                took = time.time() - start  # 걸린 시간
                print("듣기 %.1f초: %s" % (took, text))  # 터미널에 보여주기
                self.send({"text": text}, seconds=took)  # 글자 보내기
            elif self.path == "/tts":  # 말하기를 부탁하면
                want = json.loads(data)  # 부탁한 내용 읽기
                text, voice = str(want["text"])[:300].strip(), want.get("voice", "F1")  # 글과 목소리 꺼내기
                if not text or voice not in VOICES:  # 내용이 이상하면
                    return self.send({"error": "잘못된 요청이에요"}, 400)  # 거절하기
                sound = worker.submit(speak, text, voice).result()  # Supertonic으로 목소리 만들기
                took = time.time() - start  # 걸린 시간
                print("말하기 %.1f초: %s" % (took, readable(text)))  # 실제로 읽은 글 보여주기
                self.reply(200, "audio/wav", sound, took)  # 목소리 보내기
            else:  # 그 밖의 부탁이면
                self.send({"error": "없는 기능이에요"}, 404)  # 거절하기
        except (json.JSONDecodeError, KeyError, TypeError, AttributeError):  # 내용이 이상하면
            self.send({"error": "잘못된 요청이에요"}, 400)  # 거절하기
        except Exception as problem:  # 그 밖의 문제가 생기면
            print("오류:", repr(problem))  # 터미널에 이유 보여주기
            self.send({"error": "음성 모델에 문제가 생겼어요. 터미널을 확인해 주세요"}, 500)  # 안내하기

    def log_message(self, *args):  # 접속 기록은
        pass  # 보여주지 않기 (터미널을 깔끔하게)


if __name__ == "__main__":  # 이 파일을 직접 켰을 때만
    print("음성 모델을 준비하는 중이에요. 처음에는 내려받느라 오래 걸려요")  # 안내하기
    worker.submit(listen, (np.sin(np.arange(16000) / 9) * 9000).astype(np.int16).tobytes()).result()  # 듣기 모델 미리 깨우기
    worker.submit(speak, "안녕하세요", "F1").result()  # 말하기 모델 미리 깨우기
    print("MODO 화면:", "http://localhost:%d" % PORT)  # 주소 알려주기
    print("목소리 평가:", "http://localhost:%d/test" % PORT)  # 평가 화면 주소 알려주기
    ThreadingHTTPServer(("127.0.0.1", PORT), Server).serve_forever()  # 끌 때까지 계속 켜 두기
