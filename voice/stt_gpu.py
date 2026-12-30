# 내 컴퓨터용 음성 인식 서버: 소리(WAV)를 받아 글자를 돌려줘요 (NVIDIA GPU가 없으면 CPU)
import io, json, os, sys, sysconfig  # 기본 도구
from http.server import BaseHTTPRequestHandler, HTTPServer  # 작은 웹 서버

if sys.platform == "win32":  # 윈도우면
    base = os.path.join(sysconfig.get_paths()["purelib"], "nvidia")  # pip으로 받은 NVIDIA 파일 위치
    for name in ("cublas", "cudnn"):  # 필요한 두 가지
        folder = os.path.join(base, name, "bin")  # DLL 폴더
        if os.path.isdir(folder):  # 있으면
            os.add_dll_directory(folder)  # 파이썬에 알려주기
            os.environ["PATH"] = folder + os.pathsep + os.environ["PATH"]  # 윈도우에도 알려주기

import ctranslate2  # 그래픽카드가 있는지 확인하는 도구
from faster_whisper import WhisperModel  # 음성 인식 모델 도구

print("음성 인식 모델을 불러오는 중... (처음에는 내려받아요)")  # 안내
if ctranslate2.get_cuda_device_count() > 0:  # NVIDIA 그래픽카드가 있으면
    model = WhisperModel("large-v3-turbo", device="cuda", compute_type="int8_float16")  # GPU에 올리기
else:  # 맥처럼 없으면
    model = WhisperModel("small", device="cpu", compute_type="int8")  # 작은 모델을 CPU로


def transcribe(wav):  # 소리 파일 -> 글자
    segments, _ = model.transcribe(io.BytesIO(wav), language="ko", vad_filter=True,
                                   condition_on_previous_text=False)  # 한국어, 잡음 구간 빼기
    return "".join(s.text for s in segments).strip()  # 이어 붙이기


class Handler(BaseHTTPRequestHandler):  # 요청 처리
    def do_POST(self):  # 소리를 받으면
        wav = self.rfile.read(int(self.headers["Content-Length"]))  # 내용 읽기
        body = json.dumps({"text": transcribe(wav)}).encode()  # 글자로 바꾸기
        self.send_response(200)  # 성공
        self.send_header("Content-Type", "application/json")  # 형식
        self.send_header("Content-Length", str(len(body)))  # 길이
        self.end_headers()  # 머리말 끝
        self.wfile.write(body)  # 보내기

    def log_message(self, *args):  # 접속 기록은 남기지 않기
        pass


if __name__ == "__main__":  # 직접 실행하면
    print("준비 완료: http://127.0.0.1:8771  (끄려면 Ctrl+C)")  # 안내
    HTTPServer(("127.0.0.1", 8771), Handler).serve_forever()  # 이 컴퓨터에서만 열기
