# session-sync 설계

출처: design.md(프로젝트 설계서)의 "화면 동기화", "연결과 세션", `.kiro/specs/protocol`, requirements.md. 구현은 이 문서와 같은 모양이다. 함수 이름과 필드는 이 Spec이 정한 것이고 설계서에는 없다.

## 위치와 의존
- 경로: `packages/session-sync`, 이름은 `@phantom-hal/session-sync`.
- import하는 것: `@phantom-hal/protocol`(워크스페이스 의존성 `workspace:*`)과 같은 패키지 안의 파일만. 다른 패키지, 앱, 런타임 의존성은 없다.
- 도구: TypeScript, 테스트는 vitest + fast-check, 패키지 관리는 pnpm workspaces.
- 순수 로직: 소켓, 타이머, 난수, 파일을 쓰지 않는다. 시간은 `now`(밀리초)를 인자로 받고, 재접속 토큰과 4자리 코드는 호출하는 쪽이 만들어 넘기고, 보낼 메시지는 반환값으로 돌려준다.

## 파일 구성
```
packages/session-sync/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts        # 공개 API
│   ├── types.ts        # Endpoint, Target, Outbound, OwnerSession, StepResult, DiscardReason 등
│   ├── client.ts       # 폰·키오스크 화면 쪽: createClient, receive, createIntent, createJoin
│   ├── owner.ts        # 키오스크 쪽 주인: openSession, receiveIntent, confirmPairing, applyPaymentResult,
│   │                   #   phoneJoined, phoneLeft, applyMenuChange, applyPricing, tick, endSession
│   ├── transitions.ts  # intent 종류별 상태 변화, 메뉴 변경 반영, updateMenu(순수 함수)
│   └── parse.ts        # parseSessionMessage: 메시지 모양 검사
└── test/
    ├── fixtures.ts, helpers.ts, property.ts          # 테스트 메뉴, 얼리기, 300번 돌리기
    ├── arbitraries.ts, runner.ts, simulation.ts      # 무작위 입력, 불변식 검사, 네트워크 모형
    ├── client.test.ts, owner.example.test.ts, parse.test.ts, independence.test.ts
    ├── owner.pricing.test.ts                         # 금액, 결제 수단, 화면 가림, welcome의 메뉴
    ├── owner.property.test.ts                        # S1~S8, S11~S13, S15
    └── convergence.property.test.ts                  # S9 (PCT 9번)
```

## 타입
```ts
type Endpoint = 'phone' | 'kiosk';                    // kiosk = 키오스크 화면
type Target = Endpoint | 'both' | 'joiner';           // joiner: 방금 join을 보낸 연결(거부 응답용)
interface Outbound { to: Target; message: SessionMessage }

interface OwnerSession {                              // 키오스크 안에만 있다
  state: SessionState;
  menu: Menu;                                         // 품절·가격을 반영한 메뉴. 담기 검사용
  phone: 'none' | 'connected' | 'disconnected';       // none = 폰 없는 쉬운 화면
  reconnectToken: string | null;
  nextLineNumber: number;
  cartRevision: number;                               // 장바구니 번호. 장바구니가 바뀔 때마다 +1. 낡은 금액 계산을 가려낸다
  lastActivityAt: number;
  config: { idleTimeoutMs: number; promptWaitMs: number };   // 기본 180_000, 30_000(임시 값)
}

interface StepResult {
  session: OwnerSession | null;                       // 끝났으면 null
  outbound: Outbound[];
  discarded?: DiscardReason;
  enteredPaying?: true;                               // kiosk-runtime이 포트 startPayment를 부른다
  pricingNeeded?: { revision: number };               // kiosk-runtime이 포트 priceCart를 부르고 applyPricing으로 넘긴다
}

type DiscardReason =
  | 'ended' | 'notConnected' | 'pairingPending' | 'stale' | 'versionAhead'
  | 'stageMismatch' | 'paymentInProgress' | 'invalid' | 'notPending' | 'busy'
  | 'notAllowed';                                     // 키오스크 화면에서 온 setCover
```

## 클라이언트
```ts
interface ClientSession {
  state: SessionState | null;
  menu: Menu | null;                        // welcome으로 받고 menuChanged로 고친다. 키오스크 화면은 createClient({ menu })로 받는다
  reconnectToken: string | null;
  ended: boolean;
  endReason: EndMessage['reason'] | null;   // 끝난 이유. 폰은 expired를 받으면 첫 화면으로 돌아간다
}

createClient({ menu? }): ClientSession
receive(client, message): ClientSession
createIntent(client, action): IntentMessage | null    // baseVersion = 가진 상태의 version
createJoin(client, { kioskId, mode, lang }): JoinMessage   // 상태와 토큰이 있으면 lastVersion, reconnectToken을 담는다
```
- `receive`: `welcome`·`state`는 담긴 `version`이 현재보다 클 때만 상태를 바꾼다. `welcome`의 토큰은 항상 받아 둔다. `end`는 상태와 토큰을 비우고 `ended`로 만들어 이후 메시지를 모두 무시한다. 그 밖의 메시지는 상태를 바꾸지 않는다.
- 같은 메시지를 두 번 받아도, 순서가 뒤바뀌어도 결과가 같다.
- 메뉴: `welcome`의 메뉴는 메뉴가 없을 때, 또는 `welcome.state.version`이 지금 버전 이상일 때 받는다. `menuChanged`는 `updateMenu`(주인과 같은 함수)로 반영한다. 메뉴가 없으면 무시한다. `menuChanged`에 버전이 없어 연결된 동안 순서가 바뀌면 어긋날 수 있다(열린 질문 H).

## 주인
```ts
type SessionInit = { mode; lang; orderType; menu; config? } & (
  | { via: 'nfc'; code: string; reconnectToken: string }   // 확인 대기로 시작
  | { via: 'qr'; reconnectToken: string }                  // 처음부터 확인됨
  | { via: 'kiosk' }                                       // 폰 없는 쉬운 화면
);

openSession(init, now): { session; outbound }              // 폰의 첫 join을 받아들일 때, 또는 쉬운 화면 버튼
receiveIntent(session, message, from, now): StepResult
confirmPairing(session, now): StepResult                   // 키오스크 화면 버튼
applyPaymentResult(session, success, now): StepResult      // 포트 startPayment 결과 반영
phoneJoined(session, join, now): StepResult                // 재접속 또는 거부
phoneLeft(session, now): StepResult
applyMenuChange(session, changes, now): StepResult         // 포트 onMenuChange
applyPricing(session, pricing, revision, now): StepResult // 포트 priceCart 결과 반영
tick(session, now): StepResult                             // 시간 흐름
endSession(session, reason): StepResult                    // completed | cancelled | timeout
```
세션이 `null`이면 모든 함수가 `{ session: null, outbound: [], discarded: 'ended' }`를 돌려준다.

### `openSession`이 보내는 메시지
- NFC, QR: 폰에게 `welcome`(메뉴, 재접속 토큰 포함), 키오스크 화면에 `state`.
- 처음 `cover`는 `mode === 'lowVision'`이고, `pricing`, `paymentMethod`는 `null`이다.
- 쉬운 화면: 키오스크 화면에 `state`.

### `receiveIntent` 판정 순서
```
폰에서 왔는데 폰이 연결돼 있지 않다   → 폐기(notConnected), 활동 아님
확인 대기 중                           → 폐기(pairingPending), 다시 보내지 않음, 활동 아님(세션이 그대로)
baseVersion이 정수가 아님              → 폐기(invalid)
baseVersion < version                  → 폐기(stale), 보낸 쪽에만 최신 state
baseVersion > version                  → 폐기(versionAhead), 보낸 쪽에만 최신 state
키오스크 화면에서 온 setCover          → 폐기(notAllowed)
결제 단계와 값 검사(applyAction)       → 폐기(stageMismatch | paymentInProgress | invalid)
그 밖에는 반영                         → version + 1, idlePrompt 지움, state를 양쪽에
```
장바구니나 주문 방식이 바뀐 반영은 `pricing`을 `null`로 지우고 `cartRevision`을 1 올린다. 장바구니가 비어 있지 않으면 `pricingNeeded: { revision }`을 돌려준다.
intent가 오면(notConnected와 pairingPending 제외) 버려도 활동이라 `lastActivityAt`이 갱신된다. 묻는 중(`idlePrompt`가 있음)에 온 intent가 폐기되면 묻기를 지우고 `version`을 1 올려 state를 양쪽에 보낸다(보낸 쪽에 다시 보내는 것도 이 메시지가 겸한다).

### 결제 단계 전이 (`transitions.ts`의 `applyAction`)
```
단계별로 받는 intent
  null           모두 받는다. confirm은 단계가 안 맞아 폐기. checkout은 장바구니가 비어 있지 않을 때만(비면 invalid)
  confirmCart    장바구니 변경 → confirmCart 유지, navigate → null, confirm(cart) → confirmAmount, checkout 폐기
  confirmAmount  장바구니 변경 → confirmCart, navigate → null, confirm(amount) → paying (enteredPaying, paymentMethod = method), checkout 폐기
                 confirm(amount)는 pricing이 있고 수단을 쓸 수 있을 때만(phone: payOnPhone + 폰 연결, terminal: payAtTerminal). 아니면 invalid
  paying         장바구니 변경과 navigate → 폐기(paymentInProgress). 그 밖에는 단계가 안 맞아 폐기
  failed         navigate → null, checkout → confirmAmount (재시도. 장바구니가 비면 invalid). 나머지는 폐기 (결정 G)
  done           모두 폐기
  (어느 단계든)  setCover → cover = on

paying ──applyPaymentResult(true)──▶ done
paying ──applyPaymentResult(false)─▶ failed
확인 단계에서 장바구니가 비면 → null  (확인 단계에는 항상 비어 있지 않은 장바구니)
```
- 장바구니를 바꾸는 intent: `addItem`, `changeOption`, `setQuantity`, `setOrderType`.
- `paymentMethod`는 단계가 `null`, `confirmCart`, `confirmAmount`가 되면 지운다(`normalize`).
- `applyPaymentResult`는 `paying`일 때만 단계를 바꾼다. 상태만 바꾸고 `paymentResult` 메시지는 만들지 않는다.

### 메뉴 변경 (`applyMenuChange`)
- 메뉴를 갱신한다. 활동이 아니다.
- 결제 중(`paying`)이거나 `done`이면 장바구니와 단계는 두고 메뉴와 `menuChanged`만 반영한다.
- 아니면 품절이 된 항목의 줄을 빼고, 줄이 빠졌거나 장바구니에 있는 항목의 가격이 바뀌었으면 확인 단계(`confirmCart`, `confirmAmount`)를 `confirmCart`로 돌린다(장바구니가 비면 `null`).
- 줄이 빠졌거나 장바구니에 있는 항목의 가격이 바뀌었으면 `pricing`을 `null`로 지우고 `cartRevision`을 1 올린다. 장바구니가 비어 있지 않으면 `pricingNeeded`를 돌려준다.
- 보내는 메시지: `menuChanged`를 양쪽에, 장바구니나 단계나 금액이 바뀌었으면 이어서 `state`를 양쪽에.

### 금액 (`applyPricing`)
- `revision !== cartRevision`이면 `stale`로 버린다(계산하는 동안 장바구니가 또 바뀌었다). kiosk-runtime은 결과를 기다리지 않고 다음 intent를 처리해도 된다.
- 금액의 줄 번호 집합이 장바구니 줄 번호 집합과 같지 않으면(빠짐, 남음, 중복) `invalid`로 버린다.
- 이미 같은 금액이면 아무것도 하지 않는다.
- 반영하면 `version` + 1, state를 양쪽에. 활동이 아니다. 금액 값은 검사하지 않고 그대로 담는다.

### 폰 연결
- `phoneJoined`: `join.reconnectToken`이 세션의 토큰과 같으면 폰을 `connected`로 되돌리고 `welcome`(메뉴, 전체 상태, 같은 토큰)을 폰에 보낸다. 아니면 `end`(`busy`)를 `joiner`에게만 보내고 세션은 그대로 둔다(`discarded: 'busy'`). 세션이 이미 끝났고(`null`) join에 토큰이 있으면 `end`(`expired`)를 `joiner`에게만 보낸다. 토큰이 없으면 아무 답도 하지 않는다.
- `phoneLeft`: `connected`이면 `disconnected`로 바꾼다. 이후 state는 키오스크 화면에만 간다.
- 끊긴 폰의 자리는 세션이 끝날 때까지 토큰 보유자의 몫이다.

### 시간 초과 (`tick`)
- 결제 중(`paying`)에는 아무것도 하지 않는다.
- 묻는 중이고 `now >= deadlineAt`이면 `end`(`timeout`)를 보내고 세션을 버린다.
- 묻는 중이 아니고 `now - lastActivityAt >= idleTimeoutMs`이면 `idlePrompt = { deadlineAt: now + promptWaitMs }`로 바꾸고 `version`을 올려 state를 양쪽에 보낸다.

### 종료 (`endSession`)
`end`를 폰이 연결돼 있으면 양쪽에, 아니면 키오스크 화면에만 보내고 `session: null`을 돌려준다.

## 메시지 모양 검사 (`parse.ts`)
`parseSessionMessage(value: unknown): SessionMessage | null`. 7개 메시지와 `SessionState`(금액, 결제 수단, 가림 포함), intent 동작 8개, `welcome`의 메뉴(선택 필드 `imageUrl` 포함), 메뉴 변경, 결제 이유 코드를 구조적으로 검사한다. 정해진 필드만 허용하고(모르는 필드는 거부), 모양이 맞으면 받은 값을 그대로 돌려준다. 값이 옳은지(없는 항목, 틀린 수량)는 보지 않는다.

## 테스트 전략

### 공통
- 속성 기반 테스트는 fast-check, 속성마다 300번. `fc.pre`로 건너뛴 입력은 세지 않고, 본문이 끝까지 실행된 횟수가 300인지 확인한다.
- `test/runner.ts`가 무작위 단계 열(intent, 시간 흐름, 확인 버튼, 결제 결과, 금액 계산, 폰 끊김·재접속, 메뉴 변경, 끝내기)을 실행하고 단계마다 불변식을 검사한다.
- 안내된 앞부분(담기 → checkout → confirm → confirm) 뒤에 무작위 단계를 붙여 결제 단계에 자주 닿게 한다. 닿는지 자체도 검사한다(`paying`, `done`, `failed`가 한 번이라도 나왔는지).
- 예시 테스트: 설계서 장면(키오스크에서 이미 담은 메뉴를 폰에서 또 눌러도 한 번만 담김).

### 속성
| # | 속성 | 요구사항 |
|---|---|---|
| S1 | `version`은 줄지 않고, 반영하면 정확히 1 오르고, 버리면 그대로다(묻기를 끝낼 때만 예외) | 2.4, 2.5 |
| S2 | 지난 버전 기준 intent는 폐기되고 상태가 안 바뀌며 보낸 쪽에만 최신 state가 간다 | 2.6 |
| S3 | 두 화면이 같은 버전 기준으로 같은 담기를 보내면 한 번만 담긴다 | 2.6 |
| S4 | 단계가 맞지 않는 `confirm`은 상태를 바꾸지 않는다 | 3.2 |
| S5 | `paying`은 `checkout` → `confirm(cart)` → `confirm(amount)`를 거쳐서만 되고, `done`은 `paying`에서 성공 결과를 받아야만 된다. 결제 중에는 장바구니·주문 방식·화면이 바뀌지 않는다 | 3.3, 3.8, 3.10 |
| S6 | 확인 대기 중 intent는 상태를 안 바꾸고, 확인 뒤에는 반영된다 | 4.2, 4.3 |
| S7 | 토큰이 맞는 `join`만 받고 그 밖에는 `busy`로 거부한다. 폰이 끊겨 있을 때 폰으로 보내지 않는다 | 5 |
| S8 | 폰이 끊겼다 붙으면 전체 state를 받고, 끊긴 동안에도 키오스크 화면의 intent가 처리된다 | 6 |
| S9 | **PCT 9번:** 손실 없는 변형과 손실·끊김이 있는 변형 모두 끝나면 폰, 키오스크 화면, 주인의 상태가 같다 | 12 |
| S10 | 클라이언트는 낮은 버전과 중복 메시지에 멱등이고 버전이 거꾸로 가지 않는다 | 7.2 |
| S11 | 묻기, 끊기, 활동 뒤 타이머 재시작 | 8 |
| S12 | 끝난 세션은 모든 호출을 받지 않는다 | 10 |
| S13 | 얼린 입력에도 예외 없이 같은 결과를 낸다 | 1.2, 1.3 |
| S14 | 보내는 모든 메시지가 모양 검사를 통과하고, 모르는 필드는 거부된다 | 11 |
| S15 | 금액은 `applyPricing`으로만 생기고 담긴 금액은 장바구니 줄과 항상 맞는다. 금액 없이는 `paying`이 되지 않는다. `cover`는 폰의 `setCover`로만 바뀐다 | 3.2-1, 9-1, 13 |

### PCT 9번을 위한 네트워크 모형 (`test/simulation.ts`)
```
세계 = 주인 + 클라이언트 둘(폰, 키오스크 화면) + 큐 셋(toOwner, toPhone, toKiosk)
이벤트: 입력, 큐에서 임의 위치의 메시지를 꺼내 전달(순서 뒤바뀜), 복사(중복), 지우기(손실),
        폰 끊김, 폰 재접속, 확인 버튼, 시간 흐름, 결제 결과, 메뉴 변경
마무리: (손실 변형이면) 폰이 다시 붙어 전체 state를 받은 뒤 남은 메시지를 모두 전달한다. 전달 순서는 무작위다.
```
- 손실은 폰 쪽의 `state`, `menuChanged`, 폰의 intent에만 일어난다. 키오스크 화면은 같은 기기 안이어서 손실이 없고, `welcome`과 `end`는 지우지 않는다(되찾는 길이 없다).
- 손실 없는 변형은 재접속 없이도 같아져야 한다. 주인이 반영할 때마다 양쪽에 state를 보내므로 가장 높은 버전의 state가 결국 도착하고, 클라이언트는 높은 버전만 받아들이기 때문이다.
- 세션이 끝났다면 키오스크 화면도 폰도 끝났음을 안다. 폰이 끊긴 사이에 끝났다면 다시 붙을 때 `end`(`expired`)를 받는다.
- 이 모형은 session-sync 안의 테스트다. `packages/pct`는 같은 규칙을 실제 포트와 화면 엔진에 적용한다.
