# kiosk-runtime 설계 (apps/kiosk-runtime, apps/relay, apps/phone)

출처: requirements.md. 이름과 틀은 이 Spec의 **[안]**이다.

## 구성
```
apps/relay/            Node + ws
  src/relay.ts         createRelay({ port, log }) → { port, close }
  src/frames.ts        키오스크 ↔ relay 틀 타입과 검사
  src/main.ts          PORT(기본 8787)
apps/kiosk-runtime/    React + Vite
  src/engine/engine.ts KioskEngine: 세션 주인, 포트 호스트, 흐름(순수 TS, 주입: 시계·난수·링크)
  src/engine/link.ts   RelayLink: 틀을 주고받는 인터페이스와 WebSocket 구현
  src/engine/random.ts 4자리 코드, 토큰, QR 코드(crypto.getRandomValues)
  src/ports/virtual.ts 가상 결제 포트 + 데모 조절
  src/ports/haruCafe.ts 하루카페 메뉴(설계서 예시를 넓힘)
  src/ui/App.tsx       시작 화면(QR, 쉬운 화면) ↔ UiShell(kiosk), 데모 조절판(?demo=1)
apps/phone/            React + Vite
  src/controller.ts    PhoneController: 연결, 재연결, 도우미 흐름, 이력(순수 TS, 주입: 링크·LLM·저장소)
  src/link.ts          PhoneLink: 세션 메시지를 주고받는 인터페이스와 WebSocket 구현
  src/llm.ts           HttpLlmClient(/api/llm) + 대체 LLM 고르기
  src/history.ts       localStorage HistoryStore(가게별 10개)
  src/rates.json       고정 환율 표 [임시]
  server/llmProxy.ts   .env의 LLM_API_KEY, LLM_MODEL로 실제 LLM 호출(Vite 서버 미들웨어)
  src/ui/App.tsx       첫 화면(모드·언어) → UiShell(phone) + 말로 주문 + "담을까요?"
```

## relay
```ts
// relay → 키오스크
type ToKiosk = { kind: 'fromPhone'; conn: string; message: SessionMessage } | { kind: 'phoneClosed'; conn: string };
// 키오스크 → relay
type FromKiosk = { kind: 'toPhone'; conn: string; message: SessionMessage } | { kind: 'closePhone'; conn: string };
```
- 폰 연결마다 번호(`p1`, `p2`, …)를 붙인다. 키오스크마다 `phones: Map<conn, socket>`, `active: conn | null`.
- 폰 → 키오스크: `join`은 언제나, `intent`·`end`는 `active`일 때만 전달.
- 키오스크 → 폰: 허용된 종류만. `welcome`을 보내면 그 연결이 `active`. `end`를 보낸 연결이 `active`면 해제.
- 키오스크가 끊기면 그 키오스크의 폰을 모두 닫는다. 로그 함수에는 `{ event, kioskId, type? }`만 넘긴다.

## KioskEngine
```ts
interface EngineDeps {
  kioskId: string; port: Port; link: RelayLink; clock: Clock; random: RandomSource;
  config?: { idleTimeoutMs?, promptWaitMs?, pricingTimeoutMs=5000, doneHoldMs=10000, qrRotateMs=60000, submitRetries=3 };
}
class KioskEngine {
  start(): Promise<void>                // getMenu, onMenuChange, tick 타이머, QR
  snapshot(): EngineView                // 화면이 그릴 것: { menu, qrCode, state, paymentResult, ended }
  subscribe(listener): () => void
  kioskIntent(action), confirmPairing(), startEasy(), endFromKiosk(), callStaff()
  stop()
}
```
- `apply(result: StepResult)`: `session` 갱신, `outbound`를 `to`에 따라 보낸다(`phone`·`both`→ 폰 연결이 있으면 `toPhone`, `kiosk`·`both`→ 키오스크 화면 클라이언트 `receive`, `joiner`→ 지금 `join`을 보낸 연결). `pricingNeeded`면 금액 계산, `enteredPaying`이면 결제. 세션이 `null`이 되면 정리.
- 폰 `join`: 세션 없음 + 토큰 없음 → `openSession`(QR 코드 비교로 `qr`/`nfc`), 세션 없음 + 토큰 → `phoneJoined(null)`(`expired`), 세션 있음 → `phoneJoined`(재접속 `welcome` 또는 `busy` 뒤 `closePhone`).
- 금액: 요청마다 번호(`revision`)와 제한 시간 타이머. 제한 시간이 먼저면 `pricingFailed`. 결과는 언제 오든 `applyPricing`(낡으면 session-sync가 버림).
- 결제: `startPayment` → `submitOrder`(재시도) → `applyPaymentResult` → `paymentResult`를 두 화면에. `done`이면 `doneHoldMs` 뒤 `endSession(completed)`.
- 정리: 키오스크 화면 클라이언트를 새로 만들고(메뉴만 넘김), 결제 결과·폰 연결 번호를 지우고, 폰 연결을 닫고, QR을 새로 만든다.

## PhoneController
```ts
interface PhoneDeps { link: PhoneLink; llm: LlmClient; history: HistoryStore; rates: RateTable; clock: Clock }
class PhoneController {
  connect(params: { kioskId, qrCode?, mode, lang }): void
  snapshot(): PhoneView   // { phase: 'start'|'connecting'|'session'|'busy'|'ended', state, menu(번역), convertPrice, notice, confirm }
  intent(action), stop(), voice(text), choose(id), confirmYes(), confirmNo()
}
```
- 메시지는 session-sync 클라이언트로 받는다. `state.menuVersion`이 가진 메뉴 버전보다 높으면(중간 `menuChanged`를 놓침) 다시 `join`한다.
- 끊기면 1초 뒤 다시 붙어 `createJoin`(토큰)으로 `join`한다 **[임시]**.
- 도우미 흐름: `orderFromText` → ready 줄은 모아 두고, pending이 있으면 첫 pending을 `setAssistantPrompt`로 보인다. 보기를 고르면 `resolvePending`, 말이면 `answerPending`. pending이 모두 풀리면 물음을 지우고 모은 ready를 보낸다(어르신·시각장애는 "담을까요?"를 먼저).
- 결제 성공이면 그 장바구니를 `recordOrder`해 저장한다.

## LLM 서버 (`apps/phone/server/llmProxy.ts`)
- `GET /api/llm/status` → `{ available: boolean }`(키가 있는지). `POST /api/llm` 본문 `LlmTask` → assistant `buildPrompt` → `https://api.openai.com/v1/chat/completions`(`model: LLM_MODEL`, `response_format: json_object`) → 답 JSON 하나. 키는 응답과 로그에 넣지 않는다. 본문 64KB 이하.
- 폰은 시작할 때 상태를 묻고, `available`이 아니면 대체 LLM을 쓴다. 호출이 실패하면 그 호출만 대체 LLM으로 다시 한다.

## 테스트
- relay: 실제 ws로 짝 맺기, 허용 종류, 두 번째 폰, 키오스크 끊김, 로그에 내용 없음.
- 엔진: 가짜 시계·가짜 링크로 QR/NFC/쉬운 화면, 연결 확인, 무입력 묻기·끊기, 금액 제한 시간과 다시 시도, 결제 성공·실패·`submitOrder` 실패, 완료 뒤 끝내기, 끝나면 지우기, 두 번째 폰, 재접속.
- 가상 포트: 금액 계산, 주문번호, 결제 결과 조절.
- 폰: 가짜 링크·대체 LLM으로 연결, "담을까요?", 물음 흐름, 이력, 그만, 재접속.
- 끝에서 끝(Node): relay + 엔진 + 폰 컨트롤러.
- 속성(300번): 무작위 조작 뒤 엔진의 상태와 폰의 상태가 같고, 끝나면 남는 것이 없다.

## 실제 키오스크 데모 (요구사항 7~11)
```ts
type EngineScreen = 'vendor' | 'pairing' | 'hal';
interface EngineView { menu; qrCode; state; paymentResult; screen: EngineScreen; log: readonly EngineLogEntry[] }
type EngineLogEntry = { seq; at } & (
  | { event: 'join'; via: 'nfc' | 'qr' | 'kiosk' | 'reconnect'; rejected?: 'busy' | 'expired' }
  | { event: 'intent'; from: 'phone' | 'kiosk'; kind; discarded? }
  | { event: 'state'; version } | { event: 'priceCart'; total: number | null }
  | { event: 'paymentResult'; success; orderNumber?; reason? } | { event: 'end'; reason });
interface StoreSetup { name; port; demo; Vendor: ComponentType<{ onOrderComplete? }>; orientation; portName; cardReader; lastOrder() }
```
- `screen`은 `snapshot()`에서 주인 세션으로 정한다: 없음 → `vendor`, `pairing.status === 'pending'` → `pairing`, 그 밖 → `hal`.
- 기록: `apply`가 내보내는 `state`·`welcome`의 버전(같은 버전은 한 번), 폰·키오스크로 가는 `end`(거부용 `joiner`의 `end`는 join 기록의 `rejected`로)를 남긴다. join, intent, priceCart, paymentResult는 그 자리에서 남긴다. 정리(`cleanUp`) 때 paymentResult의 주문번호를 지운다.
- 앱(`src/ui/App.tsx`): `kiosk-screen`(`data-screen`) 안에 `hal`이면 `.hal-layer` 안의 `UiShell`, 아니면 `store.Vendor`와 배지(`vendor`) 또는 `.pairing-layer` 안의 `UiShell`(`pairing`). 원래 화면은 `pairing` 동안 그대로 남는다.
- 빙의 연출은 CSS(`src/kiosk.css`)만 쓴다. `.hal-layer`가 새로 그려질 때 글리치(`clip-path`, `hue-rotate`, 흔들림)와 유령 막(`::after`)이 0.9초 돈다. `prefers-reduced-motion: reduce`에서는 꺼진다.
- 화면 상자: `.kiosk-screen`에 `transform`을 걸어 ui-shell의 `position: fixed`(바닥 버튼, 겹침 화면)가 화면 안에 머물게 하고, 안쪽 `.kiosk-viewport`가 스크롤한다. 몸체가 있으면 설계 크기로 그리고 `scale()`로 창에 맞춘다.
- 카드 리더기: `CardReader`(카페)·`MockCardReader`(버거). `enabled`면 `charge('card')`가 `waitForTap()`을 기다리고, `tap()`이 승인, 제한 시간이 `timeout`. 카드 번호 같은 값은 없다. 몸체(`KioskFrame`)는 `subscribe`로 대기 중을 보고 버튼을 켠다.
- 영수증: `paymentResult.success`의 주문번호나 원래 화면의 `onOrderComplete`로 찍는다. 인스펙터의 POS 층은 그때 `store.lastOrder()`를 다시 읽는다.