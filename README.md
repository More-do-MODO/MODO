# MODO

[MODO 열기](https://modo.voice-ai-ko.workers.dev)

의류, 뷰티, 생활용품 등 원하는 상품을 글이나 한국어 음성으로 찾고 비교하는 서비스입니다. SerpApi 키가 없으면 저장해 둔 키보드와 이어폰만 보여 줍니다. 하나의 Cloudflare Worker가 `frontend/` 정적 파일과 `/api/*` 요청을 처리합니다. 결제는 상품 링크를 통해 판매처에서 진행합니다.

## 화면

처음 화면에서 목소리와 대화 스타일을 고르고 시작합니다.

![MODO 시작 화면](docs/screenshot.png)

시작하면 대화 화면이 열립니다. 가운데 버튼을 누르고 말하거나, 아래에 글로 입력할 수 있습니다.

![MODO 대화 화면](docs/screenshot-chat.png)

‘휴대폰 마이크’를 누르면 QR 코드가 나옵니다. 휴대폰으로 찍으면 휴대폰이 마이크가 됩니다.

![휴대폰 마이크 연결 화면](docs/screenshot-phone.png)

마이페이지에서 자주 쓰는 예산, 관심 상품, 최근 검색을 볼 수 있습니다.

![MODO 마이페이지](docs/screenshot-mypage.png)

## 발표 자료

미니 해커톤 발표용 슬라이드입니다. [MODO-slides.pptx 내려받기](docs/MODO-slides.pptx)

아래는 같은 내용을 글로 정리한 것입니다.

**1. MODO** — 말로 찾는 AI 쇼핑 어시스턴트

**2. 어떻게 동작하나요**

말하기 → 음성 인식 → 의도 해석 → 상품 검색 → 음성 답변. 한 번 말하면 다섯 단계가 자동으로 이어집니다.

**3. 사용한 모델** — 아래 [사용하는 모델](#사용하는-모델) 참고

음성 인식과 대화는 서버(Cloudflare)에서, 음성 합성만 브라우저에서 직접 돌립니다.

**4. 사용한 기술**

| 기술 | 역할 |
| --- | --- |
| Cloudflare Workers | 화면과 API를 한 서버에서 처리 |
| Durable Objects | PC와 휴대폰을 실시간으로 연결 |
| HTML + JavaScript | 프레임워크 없이 직접 구현 |
| SerpApi · 네이버 쇼핑 | 상품명 · 가격 · 링크 가져오기 |

**5. 음성 부분에서 신경 쓴 것**

- 목소리 10종 — 시작 전에 골라서 미리 들어 봅니다
- 대화 스타일 4종 — 기본 · 친한 친구 · 꼼꼼한 전문가 · 알뜰 살림꾼
- 말소리 판별 — 목소리처럼 반복되는 소리만 말로 인식합니다
- 휴대폰을 마이크로 — QR 코드를 찍으면 휴대폰에서 말할 수 있습니다

## 사용하는 모델

| 용도 | 모델 | 실행 위치 |
| --- | --- | --- |
| 대화 및 조건 해석 | [Qwen 3.8 27B](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/) | Workers AI의 `@cf/qwen/qwen3.8-27b` |
| 한국어 음성 인식 | [Whisper Large v3 Turbo](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/) | Workers AI의 `@cf/openai/whisper-large-v3-turbo` |
| 한국어 음성 출력 | [Supertonic 2](https://huggingface.co/Supertone/supertonic-2) · 목소리 10개 | 브라우저의 Web Worker에서 ONNX Runtime Web의 WebAssembly CPU 백엔드로 실행 |

### 답변 읽기

처음 음성을 재생할 때 모델과 실행 파일 약 278MB를 사이트에서 내려받습니다. 모델 파일은 브라우저 캐시가 유지되는 동안 재사용합니다. 소리를 끄고 글로만 대화하면 음성 모델을 받지 않습니다. ‘다시 듣기’를 누르면 소리 설정과 관계없이 해당 답변을 읽습니다.

- 한국어 음성(기본 F3)에 속도 1.04, 합성 5단계를 적용합니다. 화면에 표시하는 원문은 유지하면서 읽을 때만 가격, 단위, 모델명 등을 풀어 씁니다. 한 문장을 재생하는 동안 다음 문장을 준비합니다.
- CPU 성능과 메모리에 따라 준비 시간이 달라집니다. 모델을 실행할 수 없으면 기기에 설치된 한국어 음성으로 남은 부분을 읽습니다. 기기 음성도 없으면 다시 듣기 안내를 표시합니다.
- `npm run dev`, `npm run check`, `npm run deploy`는 모두 [모델 준비 스크립트](scripts/prepare-tts.mjs)를 먼저 실행합니다. 이미 만들어 둔 파일과 `~/.cache/supertonic2`를 순서대로 확인합니다. 파일이 없거나 해시가 다르면 지정한 버전을 Hugging Face에서 받아 SHA-256을 확인합니다.
- [Cloudflare 정적 파일 크기 제한](https://developers.cloudflare.com/workers/platform/limits/)에 맞춰 모델 원본을 8MiB 단위로 분할합니다. 생성된 `frontend/tts-assets/`는 Git에 포함하지 않습니다. Wrangler를 직접 실행할 때는 먼저 `npm run tts`를 실행하세요.
- Supertonic 2에는 [BigScience Open RAIL-M 이용 조건과 사용 제한](https://huggingface.co/Supertone/supertonic-2/blob/75e6727618a02f323c720cba9478152d4bc16ca4/LICENSE)이 적용됩니다. 배포본에 모델 라이선스 원문과 [ONNX Runtime MIT 라이선스](frontend/onnxruntime-LICENSE.txt)를 포함합니다.

## 음성으로 화면 조작

추천 카드의 번호로 말하면 AI를 거치지 않고 바로 실행합니다. 규칙은 [commands.js](frontend/commands.js)에 있습니다.

- "1번과 2번 비교해 줘", "3번 상품 자세히 보여줘", "2번 찜해 줘", "1번 비교에 담아줘"
- "뒤로 가", "처음 화면으로", "마이페이지 열어줘", "아래로 내려", "소리 꺼 줘", "그만"

## 휴대폰을 마이크로 쓰기

PC 화면 위의 ‘휴대폰 마이크’를 누르고 QR 코드를 휴대폰으로 찍습니다. 휴대폰에서 인식한 글이 PC 대화에 전달됩니다. 두 기기 사이의 메시지는 [Durable Object](room.js)가 전달만 하고 저장하지 않습니다.

휴대폰 마이크는 https 주소에서만 켜지므로 배포한 사이트에서 사용하세요. `localhost`는 휴대폰에서 열 수 없습니다. 처음 배포할 때 Durable Object가 함께 만들어집니다.

## 목소리와 대화 스타일

처음 화면에서 목소리(여성 5, 남성 5)와 대화 스타일을 고릅니다. 위쪽 ‘목소리’ 버튼으로 다시 바꿀 수 있습니다. 대화 스타일은 "친구처럼 말해 줘", "전문가 모드로 바꿔 줘"라고 말합니다. AI가 만드는 답의 말투가 바뀝니다. 친한 친구는 리뷰가 많은 상품을, 꼼꼼한 전문가는 평점이 높은 상품을 먼저 보여 줍니다. 화면의 고정 안내 문구는 같습니다.

## 준비 화면

‘이대로 시작하기’를 누르면 음성 모델을 먼저 준비하고, 끝나면 음성 대화 화면으로 넘어갑니다. 실패하면 다시 시도하거나 소리 없이 시작할 수 있습니다.

## 말소리 판별

크기만 보지 않고 목소리처럼 반복되는 소리만 말로 봅니다. 말이 끝나고 3초 동안 조용하면 전송하며, ‘다 말했어요’를 누르면 바로 보냅니다. 주변의 TV나 다른 사람 목소리는 구분하지 못합니다. 기준은 [utterance.js](frontend/utterance.js)에 있습니다.

## 네이버 상품 검색

- [SerpApi의 네이버 검색](https://serpapi.com/naver-shopping-results)에서 `shopping_results`와 `plus_store_results`를 읽습니다. 검색어에 따라 쇼핑 카드가 없을 수 있습니다. 이 경우 직접 검색 링크를 제공합니다.
- Worker가 상품명, 판매처, 표시 가격, 사진과 링크를 정리하고 중복 및 예산 초과 상품을 제외합니다. 요청한 조건이 명시된 후보를 우선하여 최대 세 개를 표시합니다. 미확인 속성은 별도로 표시합니다. 배송비, 쿠폰, 옵션 가격, 품절 여부는 판매 페이지에서 확인하세요.
- 같은 검색어는 Cloudflare 캐시에서 최대 1시간 재사용합니다. 결과가 비어 있으면 5분간 보관합니다. 비교·찜·사양 질문에는 기존 추천에 서명된 상품 정보만 재사용합니다. [SerpApi 이용 한도](https://serpapi.com/pricing)와 Workers AI 이용량은 별도입니다.
- 키가 없는 경우에만 [저장한 상품 8개](offers.js)의 다나와 참고가와 원본 링크를 표시합니다. 상품 사진이 없을 때는 기존 분류별 그림을 표시합니다. 실시간 검색 실패나 한도 초과 시에는 오류를 알립니다.

## 대화와 추천

일반적인 용어 질문이나 구매 고민에는 상품 검색 없이 대답합니다. 상품을 고를 때는 목적이 충분히 구체적이면 예산을 말하지 않아도 바로 검색합니다. 필요한 경우에만 한 가지를 되묻습니다.

검색한 턴에는 Qwen을 두 번 호출합니다. 첫 호출에서 사용자의 의도와 조건을 해석하고, 두 번째 호출에서 검색 결과와 대화 맥락을 보고 답변, 카드별 추천 이유, 후속 선택지를 작성합니다. 두 번째 호출은 상품 검색 횟수를 추가로 쓰지 않지만 AI 사용량과 응답 시간이 늘 수 있습니다. 설명 생성이 지연되거나 실패해도 조회된 카드를 제공할 수 있도록 기본 설명을 준비합니다.

## 실행과 배포

Node.js 22.19 이상과 Workers AI를 사용할 수 있는 Cloudflare 계정이 필요합니다. [SerpApi 키 관리](https://serpapi.com/manage-api-key)에서 키를 발급받고 저장소 루트의 `.dev.vars`에 다음 한 줄을 저장합니다. 키는 Git에 커밋하거나 브라우저 코드에 넣지 마세요.

```dotenv
SERPAPI_KEY="본인 키"
```

저장소 루트에서 다음 명령을 실행합니다. 키를 바꿀 때는 개발 서버를 재시작합니다.

```sh
npm ci
npm run check
npx wrangler login
npm run dev
```

- 이미 로그인한 환경에서는 로그인 단계를 생략할 수 있습니다. 터미널에 표시된 로컬 주소를 엽니다. 마이크는 localhost 또는 HTTPS에서 권한을 허용해야 사용할 수 있습니다.
- `npm test`는 모의 응답으로 테스트합니다. `npm run check`는 테스트와 Wrangler 배포 사전 검사를 수행합니다. 두 명령 모두 운영 서비스를 변경하지 않습니다.
- `npm run dev`에서 질문이나 음성 인식을 사용하면 [원격 Workers AI 바인딩](https://developers.cloudflare.com/workers-ai/configuration/bindings/)을 통해 실제 계정 사용량이 발생합니다. 브라우저에 API 키를 넣을 필요가 없습니다.
- 운영에 올릴 때는 배포 대상 계정과 [wrangler.jsonc](wrangler.jsonc)의 Worker 이름 `modo`를 확인합니다. 같은 이름의 Worker가 있으면 해당 서비스가 업데이트됩니다. [Wrangler의 --secrets-file 옵션](https://developers.cloudflare.com/workers/configuration/secrets/)은 파일의 모든 값을 업로드하므로 `.dev.vars`에는 운영에 사용할 키만 두세요.

```sh
npm run deploy -- --secrets-file .dev.vars
```

배포 후 서비스 주소의 `/api/status`에서 `{"catalog":"naver"}`가 표시되면 키가 설정된 상태입니다. 실제 인증과 잔여 한도는 상품 검색으로 확인합니다. 키가 없으면 `{"catalog":"reference"}`가 표시됩니다.

## 확인할 대화

1. “도서관에서 쓸 5만 원 이하 키보드 추천해 줘”라고 입력합니다. 저소음과 가격 조건에 맞는 카드가 최대 세 개 표시됩니다.
2. “두 번째 건 배터리가 얼마나 가?”라고 물어보고, “비교해 줘”로 비교표를 엽니다.
3. 대화로 돌아가 “첫 번째 걸 찜해 줘”라고 말한 뒤 마이페이지에서 관심 상품을 확인합니다.
4. 새 대화에서 음성 버튼을 눌러 “운동용 이어폰”이라고 말합니다. 말을 마치고 3초가 지나면 자동 전송됩니다.

## 데이터 처리

- `POST /api/transcribe`는 최대 30초의 16 kHz 모노 PCM WAV를 검증한 뒤 Whisper로 보냅니다. 녹음이 끝나면 마이크를 닫고 답변을 기다립니다.
- `POST /api/ask`는 질문 500자, 최근 최대 다섯 번의 문답, 검색 조건, 후보 정보와 기본 예산을 받습니다. Qwen이 해석한 상품 종류, 키워드, 조건으로 검색어를 구성해 SerpApi에 보냅니다. 후속 질문에서는 상품명과 확인된 사양, 가격을 Qwen에 제공합니다. 검색 카드와 관심 상품의 금액은 조회 시점의 표시 가격입니다.
- 음성 읽기는 기본으로 켜져 있습니다. 합성용 답변 텍스트는 브라우저 안에서만 처리합니다. 재생한 음성은 최근 12문장까지 탭 메모리에 보관하며 새 대화를 시작하면 지웁니다.
- 최근 검색, 관심 상품, 기본 예산은 브라우저의 `localStorage`에 저장됩니다. Worker 코드에서 대화와 녹음을 별도로 저장하거나 로그로 남기지 않습니다.
- 두 API는 IP 기준 60초당 20회 제한을 공유합니다. 음성 질문은 일반적으로 인식과 대화 두 요청을 사용합니다. Workers AI와 SerpApi의 서비스별 사용 한도도 적용됩니다.

## GPU 모드 (Windows, NVIDIA RTX A4000)

음성 인식(faster-whisper)과 답변(Ollama `qwen3.5:9b`)을 이 컴퓨터의 GPU에서 처리하고, 목소리는 브라우저의 WebGPU로 만듭니다. 상품 검색(SerpApi)은 인터넷을 씁니다.

처음 한 번:

```powershell
git clone https://github.com/More-do-MODO/MODO.git
cd MODO
npm install
py -m venv gpu-env
gpu-env\Scripts\python -m pip install -r voice\requirements-gpu.txt
ollama pull qwen3.5:9b
```

네이버 검색을 쓰려면 `.dev.vars` 파일에 `SERPAPI_KEY=...`를 넣습니다. 켤 때는 터미널 두 개를 씁니다.

```powershell
gpu-env\Scripts\python voice\stt_gpu.py
```

```powershell
npm run dev:gpu
```

Chrome에서 http://localhost:8787 을 엽니다. 터미널의 `[GPU]` 줄에 단계별 걸린 시간이 나옵니다.

## GPU 자동 연결 (배포 사이트 + A4000)

배포 사이트는 그대로 쓰고, GPU 컴퓨터가 켜져 있으면 음성 인식과 답변을 그 컴퓨터에서 처리합니다. 꺼져 있거나 실패하거나 늦으면 Cloudflare Workers AI로 넘어갑니다. 목소리는 지금처럼 브라우저에서 만듭니다. GPU 컴퓨터가 사이트로 먼저 연결(WebSocket)하므로 Cloudflare Tunnel이나 포트 열기가 필요 없습니다.

> 학교 네트워크에서 이런 연결을 써도 되는지 선생님이나 전산 담당자에게 먼저 확인하세요.

GPU 컴퓨터(Windows)에서 처음 한 번. 위 "GPU 모드"의 설치를 마친 뒤 실행합니다.

```powershell
# 도구 설치 (websockets가 추가됐어요)
gpu-env\Scripts\python -m pip install -r voice\requirements-gpu.txt
# 네트워크 확인: "1. ... 됨"이면 진행 (2번은 배포 전이라 "안 됨"이 정상)
gpu-env\Scripts\python voice\gpu_agent.py --check
# 비밀 토큰 만들기 (.env.gpu에 저장, 화면의 값은 남에게 보내지 않기)
gpu-env\Scripts\python voice\gpu_agent.py --setup
# Cloudflare에 같은 토큰 넣기 (물어보면 위의 값 붙여넣기)
npx wrangler secret put GPU_TOKEN
# 배포
npm run deploy
# GPU 서버 켜기 ("연결됨"이 뜨면 성공)
gpu-env\Scripts\python voice\gpu_agent.py
# Windows 로그인 때 자동 실행 (끌 때는 --uninstall)
gpu-env\Scripts\python voice\gpu_agent.py --install
```

- 확인: `https://<배포 주소>/api/status`의 `ai.using`이 `gpu`면 GPU를 쓰는 중입니다.
- 자동 실행 기록은 `gpu-agent.log`에 남습니다. 소리와 대화 내용은 적지 않습니다.
- 답변 모델은 빠른 응답을 위해 GPU 메모리에 계속 올려 둡니다.
