# 기술 구성

출처: design.md와 `.kiro/specs/protocol`의 결정 기록. 도구 선택은 설계서에 없고 사용자가 정한 내용이다(아래 "도구").

## 도구
- 패키지 관리: pnpm workspaces.
- 언어: TypeScript.
- 화면(`ui-shell`, `apps/kiosk-runtime`, `apps/phone`): React + Vite.
- `apps/relay`: Node + ws.
- 테스트: vitest + fast-check. PCT 속성 기반 테스트는 fast-check로 쓴다.
- 두 화면(키오스크·폰) 테스트: Playwright.
- React 컴포넌트 시험(`packages/ui-shell`): vitest의 jsdom 환경과 `react-dom`.
- 식별자는 영어 camelCase다.

## 기본
- TypeScript 모노레포. `packages/`(라이브러리)와 `apps/`(실행 앱)로 나눈다.
- 라이선스 MIT. 표준(프로토콜, 메뉴 형식)은 오픈소스로 공개한다.
- 화면 엔진은 웹 페이지로 만든다. 키오스크 소프트웨어가 세션 중에만 그 페이지를 띄운다.
- 폰 앱은 모바일 웹이다. iPhone은 App Clip, Android는 웹 버전으로 앱 없이 연다.

## 패키지와 앱
| 모듈 | 어디서 도나 | 책임 |
|---|---|---|
| packages/protocol | 모든 곳 | 세션 층·포트 층 메시지, 표준 메뉴 타입과 검증 |
| packages/ui-shell | 폰, 키오스크 | 화면 부품, 모드 4개, 화면 크기별 배치 |
| packages/session-sync | 폰, 중계, 키오스크 | 세션 상태, 버전, intent 처리, 동시 입력, 재연결 |
| packages/assistant | 폰 | 말을 intent로 바꾸기(만드는 intent는 `addItem`뿐), 메뉴 설명, 번역과 환산, 폰 안의 주문 이력. LLM은 바꿔 끼울 수 있는 `LlmClient`로만 부르고 테스트는 가짜 LLM을 쓴다 |
| ports/<POS> | 키오스크 | 포트 층 함수 6개를 가게 POS로 구현, 금액 계산 |
| apps/phone | 폰 | NFC·QR 연결, 내 설정, 화면 표시 |
| apps/relay | 서버 | 짝짓기, intent·state 전달, 저장 안 함 |
| apps/kiosk-runtime | 키오스크 | 화면 엔진, 상태의 주인, 포트 불러오기, 결제 모듈 호출 |
| packages/porter | 개발 시점 | POS 자료로 포트와 POS 흉내내기 생성 |
| packages/pct | 개발 시점 | 포트 적합성 검사 9개 |

`packages/assistant`는 별도 패키지로 두고 `apps/phone`이 가져다 쓴다.

## 핵심 설계
- ui-shell 하나가 폰과 키오스크에서 함께 돈다. 화면 코드를 한 번만 만든다.
- 두 화면은 영상을 주고받지 않고 같은 상태를 각자 그린다.
- 상태의 주인은 키오스크 하나다. 폰은 intent만 보내고 키오스크가 버전을 1 올린 state를 양쪽에 보낸다.
- 금액은 항상 키오스크(포트)가 계산한다.
- 늦게 온 intent가 지난 버전 기준이면 버리고 최신 state를 다시 보낸다. 모든 intent는 `baseVersion`을 담는다.
- 재연결: 폰이 마지막 버전 번호를 들고 붙으면 키오스크가 전체 state를 다시 보낸다.
- 화면(`packages/ui-shell`): 뷰 모델(`buildView`, 순수 함수)과 React 컴포넌트(`UiShell`) 두 층이다. 화면은 `SessionState`와 `Menu`를 받아 그리기만 하고, 사용자 동작은 `onIntent`로 내보낸다. 금액은 세션 상태의 `pricing`(포트가 계산한 `PricedCart`) 값만 보여 주고 화면은 더하거나 곱하지 않는다. 가림은 세션 상태의 `cover`를 따른다. 요소에 `data-id`와 `data-amount`를 달아 언어를 바꿔도 같은 값임을 확인한다(PCT 8번).

## 프로토콜
- 세션 층 메시지 7개: `join`, `welcome`, `intent`, `state`, `menuChanged`, `paymentResult`, `end`. 연결 확인용 메시지는 따로 없다.
- intent 동작 10가지: `navigate`(화면 이동), `addItem`(항목 담기), `changeOption`(옵션 바꾸기), `setQuantity`(수량 바꾸기, 0이면 줄을 뺌, 줄당 20까지), `setOrderType`(주문 방식 바꾸기), `confirm`(`stage`: `cart`, 또는 `amount`와 결제 수단 `method`: `phone`/`terminal`), `checkout`(결제 시작), `setCover`(키오스크 화면 가리기, 폰에서 온 것만 받음), `setAssistantPrompt`(도우미의 되물음·후보를 두 화면에 보이기, 폰에서 온 것만 받음), `retryPricing`(금액 계산 다시 시도).
- 세션 상태에는 금액 계산 실패(`pricingError`), 도우미 물음(`assistantPrompt`), 메뉴 버전(`menuVersion`)도 있다. `menuChanged`도 메뉴 버전을 담고, 받은 쪽은 높은 버전만 반영한다.
- 키오스크 앱(`apps/kiosk-runtime`): 엔진(`KioskEngine`)이 포트 `getMenu`를 직접 부르고 session-sync 주인을 든다. 금액 계산은 5초(임시)를 넘으면 실패로 알린다. QR 주소에는 한 번 쓰는 코드(`join.qrCode`)가 있고 맞으면 연결 확인을 건너뛴다. 해커톤 범위의 포트는 가상 결제 포트다.
- 중계 서버(`apps/relay`): Node + ws. `/kiosk?id=`, `/phone?kiosk=`. 공개 배포는 Render 무료 웹 서비스(`render.yaml`, `PORT`, `/health`, `ALLOWED_ORIGINS`). GitHub Pages에 체험·키오스크(`/kiosk/`)·폰(`/phone/`) 페이지. 키오스크와는 연결 번호를 붙인 틀로 주고받는다. 키오스크가 `welcome`을 보낸 폰 하나만 intent를 보낼 수 있다.
- 폰 앱(`apps/phone`): 실제 LLM은 폰 앱 서버(Vite 미들웨어 `/api/llm`)가 `.env`의 `LLM_API_KEY`, `LLM_MODEL`로 부른다. 키는 브라우저로 가지 않는다. 키가 없으면 대체 LLM(메뉴 이름 맞추기). 환율은 `rates.json`의 고정 표, 언어는 ko·en, 이력은 localStorage에 가게별 10개.
- 검사와 포트 생성: `pnpm pct <포트 폴더>`(예: `pnpm pct ports/cafe` → "HAL Ready: 9/9"), `pnpm porter <자료 폴더>`(매핑 초안, POS 흉내내기, 어댑터 뼈대를 `ports/<이름>/`에 만들고 PCT를 돌림. 어댑터를 채우는 AI는 Kiro 훅). 포트 폴더에는 어댑터 `src/index.ts`와 검사 대상 `pct.ts`(`pctTarget`: 어댑터 + POS 흉내내기)가 있다.
- 표준 메뉴 항목은 선택 필드 `i18n: { [lang]: { name?, description? } }`를 가질 수 있다. 화면과 도우미는 세션 언어의 값을 쓰고 없으면 가게 언어(`itemName`, `itemDescription`).
- 도우미 물음(`assistantPrompt`)은 `base`(담을 항목·그룹·옵션·수량)를 담는다. 키오스크 화면에서 보기를 고르면 키오스크가 `addItem`으로 담고, 키오스크의 `addItem`·`navigate`가 물음을 지운다.
- 데모 키오스크는 카페(`kiosks/cafe` 가상 POS + `ports/cafe`)다. 버거는 자료(`vendors/burger`)만 있고 포트는 훅 시연에서 만든다. 영화관은 범위에서 뺐다.
- 실행: `pnpm relay`, `pnpm kiosk`(5173, `?demo=1`이면 데모 조절판, `?inspector=1`이나 H 키면 HAL 인스펙터, `?frame=0`이면 키오스크 몸체 없음), `pnpm phone`(5174), `pnpm demo`(5175, 체험 페이지: 키오스크와 폰을 한 페이지에 두고 브라우저 안 relay로 잇는다. LLM은 대체 LLM, 말로 주문은 글 입력. GitHub Actions가 main 푸시마다 GitHub Pages에 올린다. base는 `/phantom-hal/`).
- 가게의 원래 화면(vendor UI): 세션이 없을 때 뜨고 POS를 직접 부른다(카페 `kiosks/cafe`의 `CafeVendorUi`, 버거 `kiosks/burger`의 `BurgerVendorUi`). `ports/burger`는 어댑터와 POS 흉내내기만 두고 protocol만 쓴다. 원래 화면에서 담던 주문은 버리고, 있었으면 HAL 화면에 "진행 중이던 주문은 취소됐어요" 한 줄. 엔진 `EngineView.screen`(`vendor`/`pairing`/`hal`)이 원래 화면과 HAL 화면을 고른다. 폰 앱의 Vite는 `--configLoader runner`로 돈다(설정이 워크스페이스 TypeScript 패키지를 쓰기 때문).
- 금액: 키오스크가 장바구니가 바뀔 때마다 포트 `priceCart`로 계산해 세션 상태 `pricing`에 담아 양쪽에 보낸다. session-sync는 `pricingNeeded { revision }`으로 계산이 필요함을 알리고 `applyPricing`으로 결과를 받는다(장바구니가 그사이 바뀌었으면 버림). 금액이 없으면 금액 확인을 받지 않는다.
- `welcome`은 표준 메뉴(`menu`)를 담는다. 메뉴 항목은 선택 필드 `imageUrl`(사진)을 가질 수 있다. 이름 `checkout`은 포트 함수 `startPayment`와 구분하려고 정했다.
- 모드: `senior`, `lowVision`, `traveler`, `easy`.
- 결제 단계: `confirmCart`, `confirmAmount`, `paying`, `done`, `failed`. 결제 시작 전에는 값이 없다(`null`).
- 결제 흐름: `checkout` → `confirm(cart)` → `confirm(amount)` → 포트 `startPayment` → 결제 중. 키오스크는 현재 결제 단계와 `confirm`의 `stage`가 맞을 때만 다음 단계로 넘기고 아니면 버린다.
- 연결 확인 상태(`pairing`): 확인 대기(4자리 코드 포함) 또는 확인됨. NFC 연결은 `welcome`에서 확인 대기로 시작하고, 키오스크 앞 사람이 화면 버튼을 누르면 `state`로 확인됨을 알린다. QR 연결은 처음부터 확인됨이다. 확인 대기 중에는 폰과 키오스크 화면 어느 쪽의 intent든 버린다.
- 시간 초과를 묻는 중 표시(`idlePrompt`): 세션 상태에 마감 시각을 담는다. 묻는 중이 아니면 값이 없다.
- 재연결: `join`에 마지막 버전(`lastVersion`, 선택)과 재접속 토큰(`reconnectToken`, 선택)을 담는다. 토큰은 `welcome`으로 폰에게만 준다. 토큰이 맞으면 같은 폰의 재접속이고 키오스크가 `welcome`(메뉴와 전체 상태)을 다시 보낸다.
- `end` 사유: `completed`, `cancelled`, `timeout`, `busy`, `expired`. `busy`는 이미 다른 폰을 상대하는 중이라 두 번째 폰을 거부할 때, `expired`는 이미 끝난 세션의 재접속 토큰으로 다시 붙으려는 폰에게 보낸다. 둘 다 그 폰에게만 보내고, 폰은 `expired`를 받으면 첫 화면으로 돌아간다.
- 결제에 실패한 뒤 `checkout`을 받으면 재시도로 보고 `confirmAmount`로 돌려 금액을 다시 확인한다(장바구니 확인은 유지).
- `paymentResult`: 성공이면 주문번호를 담고, 실패이면 주문번호 없이 이유 코드(`declined`, `cancelled`, `timeout`, `error`)를 담는다.
- 포트 `startPayment`는 결제가 끝나면 `PaymentOutcome`을 돌려준다(성공 `{ ok: true, approval }`, 실패 `{ ok: false, reason }`). kiosk-runtime은 성공일 때만 `submitOrder`를 부르고 `paymentResult`를 보낸다.
- 포트 층 함수 6개: `getMenu`, `priceCart`, `submitOrder`, `startPayment`, `onMenuChange`, `callStaff`.
- 표준 메뉴 형식은 모든 가게 공통이다. 필드: `store`, `capabilities`, `categories`, `items`(옵션 그룹 포함).
- `packages/protocol`은 다른 패키지를 import하지 않고 런타임 의존성도 없다. 자세한 내용은 `.kiro/specs/protocol`을 따른다.

## PCT: 속성 기반 테스트로 검증
- 포트와 화면 엔진은 PCT 9개를 모두 통과해야 "HAL Ready"가 된다.
- 무작위 메뉴, 무작위 장바구니, 무작위 동시 입력과 연결 끊김을 수백 번 넣는다.
- 검사 대상은 진짜 POS가 아니라 API 문서로 만든 POS 흉내내기다.
- 9개 규칙:
  1. 표준 메뉴가 형식에 맞는다. 규칙: id 중복 없음(분류끼리, 항목은 메뉴 전체, 옵션 그룹은 항목 안, 옵션은 그룹 안), 가격 0 이상, `item.category`가 실제 분류 id, `min`·`max`는 정수이고 0 ≤ min ≤ max ≤ 옵션 개수. `priceDelta` 음수는 허용한다. (설계서 원문은 앞의 세 가지이며 `category` 참조와 정수·범위 조건은 Spec 단계에서 더했다.)
  2. 화면에서 담은 장바구니와 POS에 들어간 주문이 항목·옵션·수량까지 같다.
  3. 포트가 계산한 합계와 POS 합계가 같다.
  4. POS에서 품절되면 menuChanged가 두 화면에 도착한다.
  5. 결제 전 어느 단계에서 끊겨도 POS에 주문이 남지 않는다.
  6. 한 키오스크에는 한 번에 폰 하나만 연결된다.
  7. 사용자 확인 없이는 결제가 시작되지 않는다.
  8. 언어를 바꿔도 id와 금액은 그대로다.
  9. 키오스크와 폰에 무작위 순서로 동시에 입력해도 끝나면 두 화면의 상태가 같다.
- 속성 기반 테스트는 PCT 9개 외에 말로 주문 검사에도 쓴다.

## AI 포트 생성기(개발 시점, 기종·POS마다 한 번)
1. 넣기: 메뉴 내보내기 파일(JSON, CSV, DB 스키마), POS API 문서.
2. 매핑: 제조사 필드를 표준 메뉴 필드에 연결(예: `PRD_NM` → `name`, `OPT_GRP` → `optionGroups`).
3. 어댑터 코드: 포트 층 함수 6개를 제조사 API로 구현.
4. POS 흉내내기: API 문서로 모의 POS 서버 생성.
5. 검사: PCT를 돌리고 실패 이유를 AI에 돌려보내 고친다.
6. 사람 승인: 개발자 승인 없이는 배포하지 않는다.

## 연결과 세션
- NFC와 QR을 같은 무게로 둔다. QR은 세션마다 바뀌게 할 수 있다.
- NFC 태그 주소는 고정이므로 4자리 코드 확인 단계를 둔다. 폰에 코드가 뜨고, 키오스크 화면의 "폰의 숫자와 같으면 누르세요" 버튼을 키오스크 앞 사람이 눌러야 화면이 바뀐다. QR에는 필요 없다.
- 키오스크는 연결 중인 폰 하나만 받는다.
- 시간 초과: 3분 무동작이면 먼저 묻고(`idlePrompt`), 30초 기다려 답이 없으면 끊는다. 폰이든 키오스크 화면이든 intent가 오면 활동이다. 연결 확인 대기 중에도 같다. 3분과 30초는 임시 값이다. 키오스크 "처음으로"와 폰 "그만"으로도 끝낸다.

## Kiro 훅과 MCP
- Hook 1 (`.kiro/hooks/port-from-vendors.json`): `vendors/`에 POS 자료가 추가·저장되면 에이전트가 porter → 어댑터 작성 → `pnpm pct` 9/9까지 고침 → 요약. 설치는 사람 승인.
- Hook 2 (`.kiro/hooks/protocol-recheck.json`): `packages/protocol` 저장 시 `pnpm recheck`(모든 포트 PCT + 전체 테스트).
- Hook 3: 화면 스냅샷 비교는 범위 축소(ui-shell 속성 기반 테스트가 대신).
- Hook 4: 수동 실행. v1 훅에 수동 트리거가 없어 수동 포함 Steering `scan-secrets.md`와 `pnpm scan:secrets`.
- MCP: Context7(`.kiro/settings/mcp.json`). Playwright MCP는 범위 축소.

## 해커톤 범위
- 실제 결제 연동은 하지 않고 가상 결제로 성공·실패를 재현한다.
- 데모용 가상 키오스크: 카페(JSON), 버거(CSV), 영화관(좌석 API).
