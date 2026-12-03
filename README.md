# 키오스크 HAL (가칭 유령 HAL, Phantom HAL)

> **바로 체험하기 (폰 없이, 설치 없이): https://moomooti.github.io/phantom-hal/**
> 한 화면 왼쪽에 키오스크, 오른쪽에 폰이 뜬다. 「📱 폰 대기」를 누르고 시작하면 된다.
> **진짜 폰으로:** PC에서 [키오스크 페이지](https://moomooti.github.io/phantom-hal/kiosk/)를 열고 배지의 QR을 폰 카메라로 찍는다. 직접 띄우는 방법은 [실제 폰 연결 버전 실행법](#실행)을 본다.

| 주소 | 무엇 |
|---|---|
| https://moomooti.github.io/phantom-hal/ | 체험: 키오스크와 폰을 한 페이지에(중계 서버 없이 브라우저 안 연결) |
| https://moomooti.github.io/phantom-hal/kiosk/ | 키오스크 페이지(PC나 태블릿). `?store=burger`, `?inspector=1`도 된다 |
| https://moomooti.github.io/phantom-hal/phone/ | 폰 페이지. 키오스크 QR이 이 주소(`?k=…&q=…`)를 담는다. https라 음성 인식이 된다 |

키오스크·폰 페이지는 Render 무료 웹 서비스의 중계 서버(`wss://phantom-hal-relay.onrender.com`)에 붙는다. 무료 서버는 15분 동안 쓰지 않으면 잠들어, 처음 열 때 배지에 "중계 서버를 깨우는 중… (최대 1분)"이 뜨고 깨어나면 저절로 붙는다.

폰을 키오스크에 대면 키오스크 화면이 내 화면으로 바뀌고, 폰에도 같은 화면이 떠서 둘이 함께 움직인다. 키오스크를 누르거나, 폰을 누르거나, 폰에 말해도 된다. 어르신, 저시력·시각장애인, 외국인 여행자를 위한 키오스크 연동 접근성 소프트웨어다. 폰이 없으면 키오스크의 "쉬운 화면" 버튼으로 같은 화면을 쓴다.

2005년 WIPI가 모든 폰에 같은 실행 환경을 깔았듯, 모든 키오스크에 같은 **화면 엔진**을 깔고 가게마다 다른 것은 **포트** 하나로 줄인다. 포트는 **PCT(포트 적합성 검사) 9개**를 모두 통과해야 "HAL Ready"가 된다. 자세한 설계는 [`design.md`](design.md), Kiro를 어떻게 썼는지는 [`KIRO_USAGE.md`](KIRO_USAGE.md)에 있다.

> 해커톤 데모다. 실제 결제 연동은 없고 가상 결제로 성공·실패를 재현한다.

## 실행

필요한 것: Node.js 22 이상, pnpm 10.

```bash
pnpm install
pnpm test            # 모든 패키지 테스트(속성 기반 테스트 포함)
pnpm pct ports/cafe  # 카페 포트 검사 → HAL Ready: 9/9
pnpm pct:all         # 모든 포트 검사
```

체험 페이지(키오스크와 폰을 한 페이지에, relay 없이 브라우저 안 연결)는 `pnpm demo`(http://localhost:5175)로 띄운다. main에 푸시하면 GitHub Actions(`.github/workflows/pages.yml`)가 GitHub Pages에 올린다.

실제 폰 연결 버전은 터미널 세 개로 띄운다.

```bash
pnpm relay   # 중계 서버  ws://<PC>:8787
pnpm kiosk   # 키오스크 화면 http://<PC>:5173
pnpm phone   # 폰 앱      http://<PC>:5174
```

- 키오스크 주소 뒤에 붙이는 것: `?store=burger`(버거 키오스크, 기본은 카페), `?demo=1`(결제 결과·품절·금액 지연을 바꾸는 데모 조절판), `?inspector=1`(HAL 인스펙터를 열어 둠. H 키로도 열고 닫음), `?frame=0`(키오스크 몸체 없이 화면만). 여러 개는 `&`로 잇는다(예: `?store=burger&inspector=1`).
- 처음에는 가게의 원래 키오스크 화면이 뜬다. 폰 없이 이 화면만으로도 주문과 가상 결제가 끝까지 된다. 카페는 세로형에 옵션 팝업이 겹치고, 버거는 가로형에 세트 업셀 팝업이 이어진다.
- 원래 화면 위의 배지("📱 폰을 대면 내 화면으로")의 QR을 폰으로 찍으면 연결되고, 키오스크가 표준 HAL 화면으로 바뀐다(QR은 매번 바뀌어 확인 없이 연결). QR 코드 없이 `http://<PC>:5174/?k=<키오스크 id>`로 열면 NFC 태그처럼 4자리 숫자 확인을 한다(키오스크 화면의 버튼을 눌러야 바뀜). 원래 화면에서 담던 주문은 넘어가지 않고 취소되며, 그때 HAL 화면에 한 줄로 알린다. 주문이 끝나거나 그만두면 원래 화면으로 돌아간다.
- 폰 없이 쓰려면 배지의 "쉬운 화면"을 누른다.
- 키오스크 몸체: 카드로 결제하면 아래 카드 리더기가 깜박인다. 누르면 승인되고(60초가 지나면 시간 초과), 영수증 출력구에서 주문번호가 찍혀 나온다.
- HAL 인스펙터는 가게 원래 화면, Phantom HAL 엔진, 포트, 가상 POS 네 층과 메시지 기록(join, intent, state 버전, priceCart, paymentResult)을 보인다. 모드 이름과 개인정보는 쓰지 않는다.

### 중계 서버를 Render에 올리기
저장소 루트의 [`render.yaml`](render.yaml)(Blueprint, 무료 플랜)이 `apps/relay`를 웹 서비스로 띄운다.
1. https://dashboard.render.com 에 GitHub 계정으로 들어간다.
2. **New → Blueprint**를 누르고 이 저장소를 고른다. 브랜치는 `main`, Blueprint 파일은 `render.yaml`.
3. 서비스 `phantom-hal-relay`(plan: free)가 보이면 **Deploy Blueprint**(또는 Apply)를 누른다.
4. 빌드가 끝나면 서비스 주소의 `/health`(https://phantom-hal-relay.onrender.com/health)를 열어 `ok`가 나오는지 본다.
5. 서비스 주소가 다르면 `.github/workflows/pages.yml`의 `VITE_RELAY_URL`을 `wss://<서비스 주소>`로 바꿔 푸시한다.

- 중계 서버 설정: `PORT`(Render가 줌), `ALLOWED_ORIGINS`(쉼표 목록. `render.yaml`은 `https://moomooti.github.io,localhost`). 목록에 없는 사이트의 페이지는 WebSocket이 403으로 거부된다. 목록이 비어 있으면(로컬 `pnpm relay`) 모두 받는다.
- 헬스체크 `/health`는 `ok`만 답한다. 중계 서버는 아무것도 저장하지 않고, 로그에는 사건과 메시지 종류만 남긴다(내용, Origin, 주문, 카드 정보 없음).
- 30초마다 ping을 보내 답이 없는 연결을 닫는다. 키오스크는 끊기면 1초마다 다시 붙고, 그동안 15초에 한 번 `/health`를 불러 잠든 서버를 깨운다.
- Pages 빌드(`.github/workflows/pages.yml`)는 키오스크에 `VITE_RELAY_URL`, `VITE_PHONE_URL`(Pages의 폰 주소), `VITE_UNIQUE_KIOSK_ID=1`(탭마다 다른 키오스크 id)을, 폰에 `VITE_RELAY_URL`, `VITE_NO_LLM_SERVER=1`(대체 LLM)을 넣는다.

### 같은 와이파이에서 폰으로 접속하기
1. PC와 폰을 같은 와이파이에 붙인다.
2. PC의 주소를 찾는다. Windows는 `ipconfig`의 "IPv4 주소", macOS는 `ipconfig getifaddr en0`(예: `192.168.0.12`).
3. 세 앱을 띄운다(위 명령). 키오스크와 폰 앱은 `--host`로 떠서 와이파이의 다른 기기도 들어올 수 있다. 중계 서버는 모든 주소에서 듣는다.
4. PC 브라우저에서 키오스크를 연다. `http://localhost:5173`으로 열어도 된다. 키오스크 서버가 시작할 때 PC의 LAN IP를 골라 QR에 넣는다(QR 아래에 주소가 보인다). 가상 어댑터(WSL, VPN) 때문에 엉뚱한 주소가 나오면 `VITE_LAN_HOST=192.168.0.12 pnpm kiosk`로 정한다.
5. 폰 카메라로 키오스크 화면의 QR을 찍는다. 폰 앱이 열리면 모드(어르신, 시각장애, 여행자)와 언어(한국어, English)를 고르고 시작한다.
6. 연결이 안 되면 PC 방화벽에서 5173, 5174, 8787 포트(Node.js)를 개인 네트워크에 허용한다.

- 주소를 따로 정하려면 환경 변수: 키오스크 `VITE_RELAY_URL`, `VITE_PHONE_URL`, `VITE_KIOSK_ID`, `VITE_STORE`, 폰 `VITE_RELAY_URL`.
- 폰 브라우저의 음성 인식은 보안 연결(https)이 필요해, 와이파이의 `http://` 주소에서는 "말로 주문"이 글 입력으로 바뀐다. Pages의 폰 페이지(https)에서는 음성 인식을 쓰고, 권한이 없거나 실패하면 글 입력으로 바뀐다.
- 실제 LLM: `apps/phone/.env.example`을 `apps/phone/.env`로 복사해 `LLM_API_KEY`, `LLM_MODEL`을 넣는다. 키는 폰 앱 서버에만 있고 브라우저로 가지 않는다. 키가 없으면 메뉴 이름을 맞추는 대체 LLM으로 돈다(예: "따뜻한 아메리카노 큰 거 하나").

### 새 POS 붙이기
```bash
pnpm porter vendors/<이름>   # 매핑 초안, POS 흉내내기, 어댑터 뼈대를 ports/<이름>/에 만들고 PCT 실행
pnpm pct ports/<이름>        # 어댑터를 채운 뒤 9/9 확인
```
Kiro에서는 `vendors/`에 자료를 넣으면 훅 ①이 이 과정을 돌리고 어댑터를 작성한다. 설치는 사람이 승인한다.

## 구조

```
packages/protocol      표준 프로토콜(세션 층 메시지 7개, 포트 층 함수 6개)·표준 메뉴 타입과 검증
packages/session-sync  세션 상태, 버전, intent 처리, 동시 입력, 재연결 (상태의 주인은 키오스크)
packages/ui-shell      키오스크·폰이 함께 쓰는 화면(React), 모드 4개, 배치만 다름
packages/assistant     폰의 AI 도우미: 말로 주문, 메뉴 설명, 번역·환산, 폰 안의 이력 (만드는 intent는 addItem뿐)
packages/pct           포트 적합성 검사 9개 (속성 기반, 규칙마다 300번) → "HAL Ready: n/9"
packages/porter        포트 생성기: 자료 읽기·매핑 초안·POS 흉내내기·어댑터 뼈대·검사 실행
packages/secret-scan   카드번호·전화번호·API 키 패턴 검사 (훅 ④)
apps/kiosk-runtime     키오스크 화면 엔진 + 포트 호스트
apps/phone             폰 앱(모바일 웹) + AI 도우미 연결
apps/relay             중계 서버(Node + ws): 짝 맺기와 전달만, 저장 안 함
kiosks/cafe            데모 카페의 메뉴 JSON(영어 이름 포함), 가상 POS, 원래 키오스크 화면
kiosks/burger          데모 버거 가게의 원래 키오스크 화면(POS 흉내내기는 ports/burger)
ports/cafe             카페 포트 (HAL Ready 9/9)
ports/burger           버거 포트 (훅 ①로 만듦, HAL Ready 9/9)
vendors/burger         버거 POS 자료(CSV)
.kiro/                 Spec, Steering, Hook
```

실행 중에 도는 패키지(ui-shell, session-sync, assistant, 포트)는 protocol만 import한다. 그래서 포트를 바꿔도 화면과 동기화는 그대로다.

## 라이선스
MIT ([`LICENSE`](LICENSE))
