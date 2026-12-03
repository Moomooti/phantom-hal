# kiosk-runtime 요구사항 (apps/kiosk-runtime, apps/relay, apps/phone)

출처: design.md의 "모듈 설계도", "연결과 세션", "화면 동기화", "결제", "AI 도우미", "안전과 개인정보", "사용자 화면과 모드", "해커톤 범위", 끝 절 "Spec 단계에서 바뀐 것", 그리고 `.kiro/specs/{protocol,session-sync,ui-shell,assistant}`의 결정 기록. 설계서를 넘어서는 것은 **[설계서 보완]**, 이 Spec이 구현 방식으로 정한 것은 **[안]**, 임시 숫자는 **[임시]**로 표시했다.

## 소개
이 Spec은 세 앱을 다룬다(사용자 결정: 하나의 Spec으로).
- `apps/kiosk-runtime`: 키오스크 화면 엔진. 포트를 불러 쓰고(포트 호스트), 상태의 주인(session-sync)을 들고, ui-shell을 키오스크 배치로 그린다.
- `apps/relay`: 중계 서버(Node + ws). 짝을 맺고 메시지를 전달할 뿐이다.
- `apps/phone`: 폰 앱(모바일 웹). ui-shell 폰 배치와 AI 도우미(assistant)를 쓴다.

## 결정 기록

### 이전 열린 질문 J~P
| # | 질문 | 결정 | 근거 |
|---|---|---|---|
| J | 폰 간편결제 요청을 폰에 넘기는 방법 | 해커톤 범위는 가상 결제다. 가상 결제 포트가 폰 결제도 키오스크 안에서 흉내 내고, 폰은 `paymentMethod`가 `phone`이면 "폰의 간편결제 창에서 결제해 주세요" 안내만 그린다. 실제 요청 전달은 만들지 않는다. **[안]** | 설계서 "해커톤 범위: 실제 결제 연동은 하지 않고 가상 결제로" |
| K | 결제 성공 뒤 `submitOrder` 실패, 결제 대기 중 세션 종료 | `submitOrder`는 3번까지 다시 부른다 **[임시]**. 그래도 실패하면 실패(`error`)로 알리고 포트 `callStaff`로 직원을 부른다(돈은 나갔을 수 있으므로 사람이 처리). 결제 중에는 "처음으로", "그만"을 받지 않고 시간 초과도 없다(session-sync). **[안]** | 설계서에 없음 |
| M | `done` 뒤 `end(completed)` 시점 | 주문번호를 10초 **[임시]** 보여 준 뒤 끝낸다. **[안]** | 설계서 "주문번호"만 있음 |
| N | 호출 순서 | `enteredPaying` → 포트 `startPayment` → 성공이면 `submitOrder` → `applyPaymentResult(true)` → `paymentResult`(주문번호). 실패면 `applyPaymentResult(false)` → `paymentResult`(이유). 상태와 결과 메시지가 함께 나가 두 화면이 같은 결과를 그린다. **[안]** | protocol 결정 12 |
| O | 세션을 열 때의 값 | 4자리 코드, 재접속 토큰, QR 코드는 `crypto.getRandomValues`로 만든다. 처음 주문 방식은 `dineIn`, 가게가 지원하지 않으면 `takeout`. 메뉴는 키오스크가 포트 `getMenu`를 직접 부른다(사용자 결정). **[안]** | 사용자 답 |
| P | 버튼 연결 | 키오스크 "처음으로"와 폰 "그만"은 `endSession(cancelled)`, 키오스크의 확인 버튼은 `confirmPairing`, "도와줘"는 포트 `callStaff`. **[안]** | session-sync 결정 |

### 사용자 답 (이번 단계)
| 내용 | 표시 |
|---|---|
| `priceCart`가 늦으면 "계산 중"을 보이고 금액 확인을 막는다(금액이 없으면 session-sync가 막는다). 5초 **[임시]**를 넘으면 실패 안내와 "다시 시도"(`retryPricing`). 늦게 온 결과도 같은 장바구니면 받는다. | [설계서 보완] |
| 키오스크는 포트 `getMenu`를 직접 부르고(상태의 주인), 키오스크 화면 클라이언트에 메뉴를 넘긴다. | [설계서 보완] |
| AI 도우미의 후보·되물음은 `SessionState.assistantPrompt`로 두 화면에 보인다. 폰만 바꿀 수 있다. "담을까요?" 확인은 어르신·시각장애 모드에서만 한다. | [설계서 보완] |
| LLM은 실제 어댑터 1개, `.env`의 `LLM_API_KEY`, `LLM_MODEL`. 키가 없으면 대체 LLM(이름 맞추기)으로 돌아 데모가 멈추지 않는다. | [설계서 보완] |
| 환율은 설정 파일의 고정 표, 언어 ko·en 필수, 이력은 폰 localStorage에 가게별 10개, 수량 상한 줄당 20 **[임시]**. | [설계서 보완] |

### 이 Spec의 해석
- QR과 NFC의 구분: 키오스크 화면의 QR 주소에는 한 번 쓰는 코드(`q`)가 있고, NFC 태그 주소에는 없다. 폰은 `join.qrCode`에 담아 보내고, 코드가 지금 화면의 것과 같으면 QR 연결(확인됨), 아니면 NFC 연결(4자리 확인)이다. QR 코드는 쓰이면 바로, 또 60초마다 **[임시]** 바뀐다. **[설계서 보완]** (protocol `join.qrCode`)
- "쉬운 화면"은 폰 없이 키오스크 버튼으로 연다. 모드는 protocol의 `easy`(화면은 어르신 모드와 같다).
- 키오스크 화면의 "말로 주문"은 비활성이다(도우미는 폰에서 돈다). **[안]**
- 키오스크 화면은 가게 언어의 메뉴 이름을 그리고, 고정 문구만 세션 언어(ko, en)로 바꾼다. 번역은 폰의 도우미가 한다. **[안]** (열린 질문 1)
- 폰 화면의 모드·언어 선택은 폰에만 보이고 키오스크로는 `join`의 값으로만 간다.

## 요구사항

### 1. 앱 경계
1. 세 앱은 `packages/*`를 가져다 쓴다. 실행 중에 도는 패키지는 protocol만 바라본다는 규칙은 패키지의 것이고, 앱은 여러 패키지를 쓴다(설계서 "앱은 패키지를 쓰고").
2. relay는 protocol과 session-sync(`parseSessionMessage`)만 쓴다. kiosk-runtime은 protocol, session-sync, ui-shell을, phone은 protocol, session-sync, ui-shell, assistant를 쓴다.
3. 엔진(상태와 흐름)은 브라우저와 Node 양쪽에서 도는 순수 TypeScript로 두고, 시간·난수·통신은 주입한다. 그래서 Node에서 시험한다. **[안]**

### 2. 중계 서버 (apps/relay)
1. 키오스크는 `/kiosk?id=<kioskId>`, 폰은 `/phone?kiosk=<kioskId>`로 WebSocket을 연다. **[안]**
2. 짝 맺기와 전달만 한다. 상태를 들지 않고, 주문·카드 정보·메시지 내용을 저장하거나 기록(로그)하지 않는다. 로그에는 연결 수와 메시지 종류만 남긴다. (설계서 "중계 서버: 짝을 맺고 전달할 뿐", safety.md)
3. 폰에서 온 것은 `join`, `intent`, `end`만, 키오스크에서 폰으로는 `welcome`, `state`, `menuChanged`, `paymentResult`, `end`만 전달한다. 모양 검사(`parseSessionMessage`)를 통과하지 못하면 버린다. 한 메시지는 64KB **[임시]** 이하.
4. 키오스크당 폰 하나: 키오스크가 `welcome`을 보낸 연결만 그 키오스크의 폰이다. 다른 폰 연결의 `intent`는 키오스크로 보내지 않는다. 두 번째 폰의 `join`은 키오스크가 `end(busy)`로 답하고 relay가 그 연결을 닫는다. (PCT 6번)
5. 같은 id의 키오스크가 이미 붙어 있으면 새 키오스크 연결을 거부한다. 키오스크가 없으면 폰 연결을 닫는다.
6. 키오스크와 relay 사이에는 연결 번호를 붙인 틀(`fromPhone`, `phoneClosed`, `toPhone`, `closePhone`)을 쓴다. 폰은 틀 없이 세션 메시지만 주고받는다. **[안]**

### 3. 키오스크 화면 엔진 (apps/kiosk-runtime)
1. 시작할 때 포트 `getMenu`로 메뉴를 받고 `onMenuChange`를 듣는다. 세션이 없을 때 온 변경도 메뉴에 반영한다.
2. 세션이 없으면 시작 화면: 가게 이름, QR(폰 주소와 한 번 쓰는 코드), "쉬운 화면" 버튼. 모드 이름이나 이전 손님의 정보는 없다.
3. 폰의 `join`(토큰 없음)이 오면 세션을 연다. QR 코드가 맞으면 확인됨, 아니면 4자리 숫자 확인 대기다. 키오스크 화면에 숫자와 "폰의 숫자와 같으면 누르세요" 버튼이 뜨고, 누르면 `confirmPairing`.
4. "쉬운 화면" 버튼은 폰 없이(`via: 'kiosk'`, 모드 `easy`) 세션을 연다.
5. 키오스크 화면 조작은 키오스크 화면 클라이언트의 intent로 주인에게 간다. 폰 연결의 intent, 재접속, 끊김은 session-sync 함수로 처리한다.
6. 1초마다 `tick`을 부른다. 3분 **[임시]** 무입력이면 묻고(30초 **[임시]**), 답이 없으면 끝낸다.
7. 금액: `pricingNeeded`가 오면 포트 `priceCart`를 부르고 결과를 `applyPricing`으로 넘긴다. 5초 **[임시]** 안에 오지 않거나 실패하면 `pricingFailed`. 기다리는 동안에도 다른 입력을 처리한다.
8. 결제: 결정 N의 순서로 포트를 부른다. 결제 수단은 `phone` → `payOnPhone`, `terminal` → `payAtTerminal`. `submitOrder`는 결정 K. 결제 결과는 두 화면에 `paymentResult`로 간다.
9. `done`이 되면 10초 **[임시]** 뒤 `end(completed)`.
10. 세션이 끝나면 모드, 언어, 장바구니, 결제 결과, 폰 연결 번호를 모두 버리고 시작 화면으로 돌아간다. 폰 연결은 `end`를 보낸 뒤 닫는다. (safety.md "끝나면 지운다")
11. 결제 중에는 "처음으로"와 폰의 `end`를 받지 않는다(결정 K).
12. "도와줘"는 포트 `callStaff`.

### 4. 가상 결제 포트 (apps/kiosk-runtime)
1. 포트 6개 함수를 흉내 낸다: 하루카페 메뉴, 금액 계산(가격 + 옵션 차액 × 수량, 할인 0), 주문번호(`A-001`부터), 결제(지연 뒤 성공 또는 실패 이유), 품절·가격 변경 알림, 직원 호출.
2. 데모 조절: 다음 결제 결과(성공, `declined`, `cancelled`, `timeout`, `error`), 금액 계산 지연과 실패, 품절 바꾸기, `submitOrder` 실패. 키오스크 화면에 `?demo=1`일 때만 조절판이 보인다. **[안]**
3. 카드 정보와 개인정보를 만들지도 담지도 않는다.

### 5. 폰 앱 (apps/phone)
1. QR·NFC 주소(`?k=<kioskId>&q=<qrCode>`)로 열린다. 처음 화면에서 모드(어르신, 시각장애, 여행자)와 언어(ko, en)를 고르고 relay에 붙어 `join`을 보낸다. 쉬운 화면 모드는 폰에 없다.
2. 받은 상태를 ui-shell 폰 배치로 그린다. 연결이 끊기면 다시 붙어 토큰으로 `join`한다. `end(expired)`면 첫 화면, `busy`면 "다른 손님이 쓰는 중" 안내.
3. "그만"은 `end(cancelled)`를 보내고 첫 화면으로 간다.
4. "말로 주문": 브라우저 음성 인식으로 말을 글로 바꾼다. 없으면 글로 입력한다. 글은 assistant `orderFromText`로 제안이 된다.
   - 준비된 줄: 어르신·시각장애 모드는 "담을까요?"(폰에서만)를 물은 뒤, 그 밖에는 바로 `addItem`을 보낸다.
   - 되물음·후보: `promptFor`로 `setAssistantPrompt`를 보내 두 화면에 보인다. 폰에서 보기를 누르거나 말로 답하면 `resolvePending`/`answerPending`, 다 정해지면 `addItem`을 보내고 물음을 지운다(`null`).
   - 알아듣지 못함, 메뉴에 없음, 품절, 수량 틀림, 이력 없음은 폰에만 안내한다.
5. LLM: 폰 앱의 서버(Vite 개발·미리보기 서버)가 `.env`의 `LLM_API_KEY`, `LLM_MODEL`로 실제 LLM을 부른다(`/api/llm`). 키는 브라우저로 가지 않는다. 키가 없거나 서버가 실패하면 대체 LLM(assistant `createKeywordLlm`)을 쓴다. **[안]**
6. 여행자 모드: 메뉴를 내 언어로 번역해(`translateMenu`) 그리고, 설정 파일의 고정 환율 표로 가격을 함께 표시한다(`createPriceConverter`). 주문은 원래 id로 간다.
7. 이력: 결제 성공(`paymentResult` 성공)이면 그 장바구니를 폰 localStorage에 가게별 10개까지 남긴다. 가게 열쇠는 키오스크 id다. **[안]** "저번과 같은 걸로"에 쓴다.
8. 화면 가리기 버튼(`setCover`), 결제 수단 고르기는 ui-shell이 그린다.

### 6. 검증
1. 엔진·relay·폰 컨트롤러는 vitest로 시험한다. 시간은 가짜 시계로 돌린다.
2. 끝에서 끝: Node에서 실제 relay(ws), 키오스크 엔진, 폰 컨트롤러를 붙여 연결, 연결 확인, 말로 주문, 결제, 끝내기를 확인한다.
3. 속성 기반 테스트(fast-check, 300번): 무작위 조작 열(폰·키오스크 입력, 끊김, 시간 흐름, 결제 결과)에도 끝나면 키오스크 엔진과 폰의 상태가 같고(PCT 9), 세션이 끝나면 엔진에 지난 세션의 모드·언어·장바구니가 남지 않는다.

## 열린 질문
1. 키오스크 화면의 메뉴 번역: 여행자 모드에서 키오스크 화면도 "내 언어로 바뀜"(설계서)인데, 번역은 폰의 도우미가 한다. 키오스크 화면은 지금 고정 문구만 바꾼다. 폰이 번역한 메뉴를 키오스크로 보내려면 protocol 변경(메뉴 글 메시지)이나 키오스크의 번역이 필요하다.
2. 키오스크 화면에서 도우미 물음의 보기를 누르는 것: 지금은 보여 주기만 한다(물음을 바꾸는 intent는 폰 전용). 키오스크에서도 고르게 하려면 새 intent가 필요하다.
3. Playwright 두 화면 테스트: 브라우저 내려받기가 필요해 이번에는 Node 끝에서 끝 테스트로 대신했다.
4. 실제 LLM 회사: `LLM_API_KEY`, `LLM_MODEL`만 정해져 있어 OpenAI 호환 Chat Completions(`https://api.openai.com/v1/chat/completions`, JSON 답)로 정했다. 다른 회사면 주소를 바꿔야 한다. **[안]**
5. `menuChanged`의 중간 번호를 놓친 폰: 높은 번호만 반영하므로 놓친 변경은 빠진 채 남는다. 상태의 `menuVersion`이 가진 메뉴보다 높으면 폰이 다시 붙어 `welcome`으로 맞춘다. **[안]**

## 사용자 답 반영 (pct·porter 단계)
위 열린 질문 1, 2는 풀렸고 J~P와 나머지 [안]은 모두 확정이다(사용자 결정).

| 내용 | 표시 |
|---|---|
| 키오스크 메뉴 번역(열린 질문 1): 표준 메뉴 항목의 `i18n`으로 키오스크·폰 모두 세션 언어의 이름을 쓴다. 없으면 가게 언어. | [설계서 보완] |
| 키오스크에서 보기 고르기(열린 질문 2): 새 intent 없이 `KioskEngine.assistantChoice(id)`가 키오스크 화면의 `addItem`으로 담는다. 필수 옵션이 모자라 그대로 담을 수 없으면 그 항목 화면으로 간다(`navigate`). 어느 쪽이든 물음이 지워지고, 폰은 그 물음이 풀린 것으로 보고 다음 물음이나 담기로 넘어간다. | [설계서 보완] (항목 화면으로 가는 것은 [안]) |
| 키오스크는 데모 카페(`kiosks/cafe`의 가상 POS + `ports/cafe`)로 뜬다. 데모 조절판도 카페 POS를 조절한다. `src/ports/virtual.ts`는 엔진 테스트용으로 남긴다. | [안] |
| 영화관 키오스크는 범위에서 뺐다. | [범위 축소] |

남은 열린 질문: 3(Playwright), 4(실제 LLM 회사).

## 실제 키오스크 데모 (이번 단계)
사용자 요청: 설계서 "세션이 끝나면 원래 화면으로 돌아간다"의 "원래 화면"을 만들고, 데모를 실제 키오스크 구조처럼 바꾼다(A 원래 화면, B 빙의 전환, D 인스펙터, C 몸체).

### 7. 가게의 원래 화면 (vendor UI) **[설계서 보완]**
1. 카페(`kiosks/cafe`, `CafeVendorUi`)와 버거(`kiosks/burger`, `BurgerVendorUi`)에 각 가게의 원래 주문 화면을 둔다. 같은 표준 메뉴를 쓰고 화면은 일부러 다르다.
   - 카페: 세로형, 위 프로모션 배너(돌아감), 작은 글씨, 분류 탭 9개, 옵션 팝업이 단계마다 겹침(`--depth`).
   - 버거: 가로형, 빨강·노랑, 왼쪽 분류 막대, 오른쪽 주문 내역, 담은 뒤 세트 → 음료 → 사이드 업셀 팝업.
2. 폰 없이 원래 화면만으로 주문과 가상 결제가 끝까지 된다. 원래 화면은 POS를 직접 부르고(HAL 엔진을 거치지 않음), 결제가 승인된 뒤에만 POS에 주문을 넣는다.
3. 버거 화면은 데모 가상 키오스크 `kiosks/burger`에 둔다. `ports/burger`는 어댑터와 POS 흉내내기만 두고 React에 기대지 않는다(포트는 protocol만). 원래 화면은 POS 흉내내기(`@phantom-hal/port-burger/pos`)를 쓴다.

### 8. 빙의 전환 **[설계서 보완]**
1. `EngineView.screen`: 세션 없음 `vendor`, NFC 확인 대기 `pairing`, 연결 확인됨(QR, NFC 확인 뒤, 쉬운 화면) `hal`.
2. `pairing`이면 원래 화면 위에 확인 화면만 겹친다. 아직 바뀌지 않는다. **[안]**
3. `hal`이 되면 짧은 글리치·유령 연출 뒤 표준 HAL 화면이 뜬다. `prefers-reduced-motion: reduce`이면 연출 없이 바로 바뀐다.
4. 주문 완료·그만·처음으로·시간 초과로 끝나면 `vendor`로 돌아간다. 원래 화면은 새로 그려진다(이전 손님의 원래 화면 장바구니도 남지 않음).
5. 시작 화면의 QR과 "쉬운 화면" 버튼은 원래 화면 위의 작은 배지("📱 폰을 대면 내 화면으로")로 옮긴다. 배지는 가게 화면의 결제 버튼을 가리지 않는 자리에 둔다.

### 9. HAL 인스펙터 **[설계서 보완]**
1. H 키(글 입력 중 제외)나 `?inspector=1`로 오른쪽 판을 열고 닫는다.
2. 네 층을 위에서 아래로: 가게 원래 화면(가게 이름), Phantom HAL 엔진(화면 모드, 세션 유무, 글씨 배율, 가림, 상태 버전), 포트(포트 이름, PCT 9/9), POS(가상, 마지막 주문번호). 지금 화면을 맡은 층을 밝게 보인다.
3. 아래에 메시지 기록: join(연결 방식, 거부 이유), intent(보낸 쪽, 종류, 버린 이유), state 버전, priceCart 합계(실패), paymentResult(성공·주문번호 또는 실패 코드), end 사유. 엔진의 최근 60개(`EngineView.log`).
4. 기록과 판에 모드 이름, 언어, 장바구니 내용, 4자리 코드, 재접속 토큰을 쓰지 않는다. 모드는 글씨 배율로만 나타낸다. 세션이 끝나면 기록의 주문번호를 지운다(엔진이 결제 결과를 버린다는 규칙). **[안]**
5. 포트 층의 "PCT 9/9"는 마지막 `pnpm pct` 결과를 적은 값이다(화면에서 PCT를 돌리지 않는다). **[안]**

### 10. 키오스크 몸체 **[설계서 보완]**
1. 화면을 키오스크 몸체로 감싼다. 위에 NFC 자리("여기에 폰을 대세요", 확인 대기 중 빛남), 아래에 카드 리더기와 영수증 출력구.
2. 카드 리더기: 몸체가 있으면 두 POS의 가상 카드 리더기를 켠다. 카드 결제(HAL의 `terminal`, 원래 화면의 카드)는 리더기를 눌러야 승인되고, 60초 안에 누르지 않으면 `timeout`이다. **[임시]**
3. 영수증: HAL 결제 성공이나 원래 화면 주문이 끝나면 주문번호 종이가 찍혀 나온다.
4. 몸체는 세로로 서 있고 화면 방향은 가게 화면을 따른다(카페 720×1280, 버거 1280×800, 창에 맞춰 줄임). **[안]**
5. `?frame=0`이면 몸체 없이 화면만 창에 꽉 차게 그린다(카드 리더기는 꺼짐).

### 11. 검증
1. 엔진: 화면 모드 전환(QR, NFC 대기·확인, 쉬운 화면, 처음으로, 그만, 대기 중 시간 초과, 주문 완료), 기록의 순서·내용, 기록에 모드·언어·코드·토큰·상품 id가 없음(fast-check 300번).
2. 앱(jsdom): 원래 화면과 배지, 버거의 가로형, 배지 버튼 → HAL → 처음으로 → 원래 화면, QR → HAL → 그만 → 원래 화면, NFC 확인 겹침, 시간 초과 복귀, 카드 리더기 승인 → 영수증 → 원래 화면, `?frame=0`, 인스펙터 H 키와 `?inspector=1`, 인스펙터 글에 모드 이름 없음.
3. 원래 화면(jsdom): 카페의 겹치는 옵션 팝업과 주문·거절·리더기 대기·품절, 버거의 업셀 연쇄와 주문·업셀 거절·거절된 결제.
## 마무리 단계 (사용자 확인 뒤)
| 내용 | 표시 |
|---|---|
| 버거 원래 화면을 `kiosks/burger`(`@phantom-hal/kiosk-burger`)로 옮기고 `ports/burger`에서 React 의존성을 뺐다. PCT 9/9 그대로. | [설계서 보완] |
| 원래 화면에서 담던 주문은 버린다. 원래 화면이 `onCartChange`로 담긴 것이 있는지 알리고, 있었으면 HAL 화면이 뜰 때(NFC는 확인 뒤) "진행 중이던 주문은 취소됐어요" / "Your previous order was cleared"(세션 언어, ui-shell 문구와 같은 규칙)를 6초 보인다. 가린 화면에는 그리지 않는다. | [설계서 보완] [임시] |
| HAL 메뉴 화면은 처음(`screen.categoryId`가 `null`)에 첫 번째 분류가 골라진 것으로 보고 그 분류만 보인다(ui-shell 뷰 모델). 세션 상태는 바꾸지 않는다. | [설계서 보완] |
| 항목 화면 알레르기 앞에 이름표 "알레르기:" / "Allergens:"(`labels.allergens`). | [설계서 보완] |
| 버거 원래 화면의 폰 배지를 메뉴 칸 오른쪽 아래(분류 막대와 주문 내역 사이)로 옮겼다. | [안] |
| PCT 8번이 글로 보는 필드에 `allergensLabel`(알레르기 이름표)을 더했다. 이름표는 언어마다 다른 글이고 id·금액·조작이 아니다. 카페·버거 포트 모두 9/9. | [설계서 보완] |

## 체험 페이지 (apps/demo) **[설계서 보완]**
사용자 요청: 제출 조건의 "작동하는 앱 URL". 심사위원이 폰 없이 바로 써 보는 페이지를 GitHub Pages에 올린다.

### 12. 체험 페이지
1. 한 화면 왼쪽에 키오스크(`kiosk-runtime`의 `App`, 몸체 포함), 오른쪽에 모바일 크기(390×780, 창에 맞춰 줄임)의 폰 앱(`phone`의 `App`). 좁은 창에서는 위아래로 놓는다.
2. relay 대신 브라우저 안 relay(`apps/demo/src/memoryRelay.ts`). 메시지를 JSON 글로 바꿔 apps/relay의 검사(`parsePhoneText`, `parseKioskText`)를 지난 것만, apps/relay와 같은 규칙(키오스크가 `welcome`을 보낸 폰만 intent·end, 받아들이지 않은 폰에는 `end`만)으로 다음 차례에 전달한다. 저장하지 않는다.
3. 위 막대: 가게 선택(카페/버거, `?store=`로 다시 엶), "📱 폰 대기"(그때의 QR 코드로 폰 앱을 엶), 인스펙터 토글, 한국어/English, 처음 온 사람을 위한 안내 3줄.
4. LLM 키 없이 대체 LLM(`createKeywordLlm`). 폰 앱의 `textOnly`로 "말로 주문"을 글 입력으로 받는다. 안내의 예문은 대체 LLM으로 실제로 담긴다(테스트).
5. 배지의 QR은 그리지 않는다(`badgeQr={false}`). 체험 중 QR은 30분마다 바뀐다. **[안]** **[임시]**
6. GitHub Actions(`.github/workflows/pages.yml`): main 푸시마다 체험 페이지 테스트 → 빌드(base `/<저장소 이름>/`) → GitHub Pages.
7. 검증: 브라우저 안 relay 규칙 3개, 엔진 + 폰 컨트롤러 + 브라우저 안 relay 3개(카페·버거, 한국어·영어 예문), 페이지(jsdom) 5개.
### 13. 진짜 폰 체험 (Render relay + Pages의 키오스크·폰 페이지) **[설계서 보완]**
1. `render.yaml`(Blueprint, `plan: free`): `apps/relay`를 Node 웹 서비스로. 빌드 `npx pnpm@10.31.0 install --filter "@phantom-hal/relay..."`, 시작 `tsx src/main.ts`, `healthCheckPath: /health`, `ALLOWED_ORIGINS=https://moomooti.github.io,localhost`.
2. relay: HTTP 서버 위에 WebSocket. `PORT`(없으면 8787), `HOST`(없으면 0.0.0.0). `GET|HEAD /health` → 200 `ok`(`cache-control: no-store`), 그 밖 404. `ALLOWED_ORIGINS`(쉼표 목록, `localhost`는 http·https의 localhost·127.0.0.1·[::1]의 모든 포트)가 있으면 목록 밖 Origin과 Origin 없는 업그레이드를 403으로 거부하고 `originRejected`만 남긴다. 없으면 모두 받는다. 30초(임시)마다 ping, 답이 없으면 닫는다. 종료 신호에 연결을 닫고 나간다.
3. Pages 빌드(`.github/workflows/pages.yml`): 체험 `/`, 키오스크 `/kiosk/`(`VITE_RELAY_URL`, `VITE_PHONE_URL=https://<소유자>.github.io/<저장소>/phone`, `VITE_UNIQUE_KIOSK_ID=1`), 폰 `/phone/`(`VITE_RELAY_URL`, `VITE_NO_LLM_SERVER=1`). relay 주소는 `wss://phantom-hal-relay.onrender.com`(Render, `/health` 확인됨). 폰 묶음에 `LLM_API_KEY`가 없음을 빌드에서 확인한다.
4. 키오스크 링크(`webSocketRelayLink`): `onStatus`로 붙었는지 알리고, 끊기면 1초 뒤 다시 붙으며 그동안 15초에 한 번 `/health`(no-cors)를 불러 깨운다. 엔진 `EngineView.relay`(`connected`/`connecting`). 배지는 1.5초 넘게 못 붙으면 "중계 서버를 깨우는 중… (최대 1분)"을 보이고 QR을 흐리게 한다. **[임시]**
5. 공개 relay에서 여러 사람이 동시에 열어도 부딪히지 않게 키오스크 페이지는 탭마다 `<가게>-<6자리>` id를 쓴다. **[안]**
6. 폰: 보안 컨텍스트(https, localhost)에서만 음성 인식. 없거나 `onerror`·예외면 글 입력. 정적 호스팅은 LLM 서버를 묻지 않고 대체 LLM.
7. 체험 페이지 위에 "진짜 폰으로 해 보기 → 키오스크 페이지" 링크(`./kiosk/?store=<가게>`).
8. 검증: relay 6개(Origin 목록, /health, 허용·거부, 목록 없음, 살피기), 링크·엔진·QR 주소 4개, 배지 1개, 폰 음성 3개, 체험 페이지 링크 1개.