# protocol 설계

출처: design.md(프로젝트 설계서)와 requirements.md의 결정 기록. 설계서에 이름이 있는 것은 확정이다. 사용자 결정으로 식별자가 정해진 것도 확정이다. 그 밖의 필드 모양은 "안"으로 표시한다.

## 위치와 의존
- 경로: `packages/protocol`. 모든 곳(폰, 중계, 키오스크, 포트, 개발 시점 도구)에서 쓴다.
- 이 패키지는 다른 패키지를 import하지 않는다. 런타임 의존성도 두지 않는다.
- 도구: TypeScript, 테스트는 vitest + fast-check, 패키지 관리는 pnpm workspaces.
- 식별자는 영어 camelCase다.

## 파일 구성(안)
```
packages/protocol/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts        # 공개 API 모음
│   ├── session.ts      # 세션 층 메시지 7개, 세션 상태
│   ├── port.ts         # 포트 층 인터페이스 6개 함수
│   ├── menu.ts         # 표준 메뉴 타입
│   └── validate.ts     # validateMenu
└── test/
    ├── menu.example.test.ts        # 설계서 예시 메뉴
    ├── validate.property.test.ts   # fast-check 속성 테스트
    └── session.types.test.ts       # 유니온 완전성 타입 테스트
```

## 세션 층

### 공통 타입
```ts
type Mode = 'senior' | 'lowVision' | 'traveler' | 'easy';       // 사용자 결정
type OrderType = 'dineIn' | 'takeout';                           // 표준 메뉴의 capabilities 값과 같은 이름(안)
type PaymentStage =                                              // [설계서 보완] 사용자 결정
  | 'confirmCart'    // 장바구니 확인
  | 'confirmAmount'  // 금액 확인
  | 'paying'         // 결제 중
  | 'done'           // 완료
  | 'failed';        // 실패

type Pairing =                                                   // [설계서 보완] 사용자 결정 8
  | { status: 'pending'; code: string }   // 확인 대기. code는 숫자 4자리 문자열(앞자리 0 허용)
  | { status: 'confirmed' };              // 확인됨
```
`paymentStage`가 `null`이면 결제를 시작하기 전이다(결정 11).

### 세션 상태
설계서가 꼽은 6가지에 연결 확인 상태, 시간 초과 묻기, 금액, 결제 수단, 화면 가림을 더해 담는다. 필드 모양은 안이다.
```ts
interface SessionState {
  version: number;                 // 상태 버전 번호
  screen: { categoryId: string | null; itemId: string | null };  // 지금 보는 화면(분류, 항목)
  cart: CartLine[];                // 장바구니
  orderType: OrderType;            // 주문 방식(매장/포장)
  mode: Mode;                      // 내 모드
  lang: string;                    // 언어
  paymentStage: PaymentStage | null;  // 결제 단계
  pairing: Pairing;                // [설계서 보완] 연결 확인 상태
  idlePrompt: IdlePrompt | null;   // [설계서 보완] 결정 17. 시간 초과를 묻는 중이면 마감 시각, 아니면 null
  pricing: PricedCart | null;      // [설계서 보완] 결정 19. 포트 priceCart의 결과. 장바구니가 바뀌면 다시 계산할 때까지 null
  paymentMethod: PayMethod | null; // [설계서 보완] 결정 21. 결제 중 이후에만 값이 있다
  cover: boolean;                  // [설계서 보완] 결정 23. 키오스크 화면을 가릴지
}

type PayMethod = 'phone' | 'terminal';   // [설계서 보완] 결정 21. 포트 PaymentMethod의 payOnPhone, payAtTerminal과 같은 뜻
interface PricedLine { lineId: string; amount: number; discount: number }   // 줄별 금액·할인
interface PricedCart { lines: PricedLine[]; total: number }                  // 합계

interface IdlePrompt { deadlineAt: number }   // 밀리초. 시계는 키오스크 쪽이 정한다

interface CartLine {               // 안
  lineId: string;                  // 줄을 가리키는 값(수량·옵션 바꾸기용)
  itemId: string;
  selections: Record<string, string[]>;  // optionGroupId → 고른 option id들
  quantity: number;
}
```
`quantity`와 `lineId`의 값 검증(음수, 정수 여부, 없는 줄)은 protocol이 하지 않는다. session-sync가 처리한다(결정 11).

### 메시지
구분 필드는 `type`이고 값은 설계서의 메시지 이름 그대로다.
```ts
type SessionMessage =
  | JoinMessage | WelcomeMessage | IntentMessage | StateMessage
  | MenuChangedMessage | PaymentResultMessage | EndMessage;

interface JoinMessage    {
  type: 'join'; kioskId: string; mode: Mode; lang: string;
  lastVersion?: number;            // [설계서 보완] 결정 15. 다시 붙을 때 마지막으로 본 버전
  reconnectToken?: string;         // [설계서 보완] 결정 15. 다시 붙을 때 welcome으로 받은 토큰
}
interface WelcomeMessage {
  type: 'welcome';
  storeName: string;
  capabilities: Capability[];
  menu: Menu;                      // [설계서 보완] 결정 20. 표준 메뉴. storeName, capabilities는 menu의 값과 같다
  state: SessionState;             // NFC면 state.pairing이 확인 대기와 코드, QR이면 확인됨
  reconnectToken: string;          // [설계서 보완] 결정 15. 이 폰에게만 준다
}
interface IntentMessage  { type: 'intent'; baseVersion: number; action: IntentAction }
interface StateMessage   { type: 'state'; state: SessionState }
interface MenuChangedMessage { type: 'menuChanged'; changes: MenuChange[] }
type PaymentFailureReason = 'declined' | 'cancelled' | 'timeout' | 'error';   // [설계서 보완] 결정 13. PG 원문 메시지는 담지 않는다
type PaymentResultMessage =
  | { type: 'paymentResult'; success: true; orderNumber: string }   // 성공일 때만 주문번호
  | { type: 'paymentResult'; success: false; reason: PaymentFailureReason };   // 실패이면 이유 코드
interface EndMessage     { type: 'end'; reason: 'completed' | 'cancelled' | 'timeout' | 'busy' | 'expired' }   // busy: 결정 16, expired: 결정 18. 둘 다 join을 보낸 폰에게만
```

### intent 동작 8가지
```ts
type IntentAction =
  | { kind: 'navigate'; screen: { categoryId: string | null; itemId: string | null } }   // 화면 이동
  | { kind: 'addItem'; itemId: string; selections: Record<string, string[]>; quantity: number }  // 항목 담기
  | { kind: 'changeOption'; lineId: string; groupId: string; optionIds: string[] }        // 옵션 바꾸기
  | { kind: 'setQuantity'; lineId: string; quantity: number }   // [설계서 보완] 수량 바꾸기. 0이면 줄을 뺌
  | { kind: 'setOrderType'; orderType: OrderType }               // [설계서 보완] 결정 14. 주문 방식 바꾸기
  | { kind: 'confirm'; stage: 'cart' }                          // [설계서 보완] 장바구니 확인
  | { kind: 'confirm'; stage: 'amount'; method: PayMethod }      // [설계서 보완] 결정 21. 금액 확인과 결제 수단
  | { kind: 'checkout' }                                         // [설계서 보완] 결제 시작. 포트 startPayment와 구분하려고 이름을 바꿈
  | { kind: 'setCover'; on: boolean };                           // [설계서 보완] 결정 23. 키오스크 화면 가리기. 폰에서 온 것만 받는다
```
- 동작 8가지는 설계서 4가지(화면 이동, 항목 담기, 옵션 바꾸기, 결제 시작)에 `setQuantity`, `setOrderType`, `confirm`, `setCover`를 더한 것이다.
- `confirm`, `checkout`, `setOrderType`의 모양은 사용자 결정으로 확정이다. 나머지 동작의 내용 필드는 안이다. 설계서는 "항목·옵션 id"로 말을 바꾼다는 것(AI 도우미)과 PCT 2번의 "항목·옵션·수량"만 근거로 한다.
- `baseVersion`: 사용자가 이 intent를 보낼 때 보던 `SessionState.version`이다. 키오스크가 현재 버전과 다르면 intent를 버리고 최신 state를 돌려준다. 이 처리는 session-sync가 맡고 protocol은 타입만 둔다.

### menuChanged 내용(안)
```ts
type MenuChange =
  | { kind: 'soldOut'; itemId: string; soldOut: boolean }   // 품절
  | { kind: 'price'; itemId: string; price: number };       // 가격 변경
```
포트의 `onMenuChange`도 같은 `MenuChange`를 쓴다.

### 결제 단계 흐름 (설계서 보완)
```
paymentStage:  null ──checkout──▶ confirmCart ──confirm(cart)──▶ confirmAmount ──confirm(amount)──▶ paying ──▶ done | failed
                                                                                                    └ 이때 포트 startPayment 호출
```
- `confirm`의 `stage`와 현재 `paymentStage`의 대응: `cart` ↔ `confirmCart`, `amount` ↔ `confirmAmount`.
- 금액 확인 `confirm(amount)`는 결제 수단 `method`를 담는다(결정 21). kiosk-runtime은 포트에 넘길 때 `phone` → `payOnPhone`, `terminal` → `payAtTerminal`로 바꾼다. 금액(`pricing`)이 없을 때의 금액 확인은 버린다(session-sync).
- 키오스크는 대응이 맞을 때만 다음 단계로 넘긴다. 맞지 않으면 그 intent를 버린다. 이 처리는 session-sync와 kiosk-runtime이 하고, protocol은 타입과 계약 설명만 둔다.
- 포트 `startPayment`는 `confirm(amount)`가 받아들여져 `paying`으로 넘어갈 때만 부른다. 검증은 PCT 7번이 한다.
- `paying`에서 `done` 또는 `failed`로 가는 것은 포트 `startPayment`가 돌려준 `PaymentOutcome`의 성공/실패를 따르고, `paymentResult`의 성공/실패와도 같다(안). 성공일 때만 `submitOrder`를 부르고, 그 뒤 `paymentResult`를 보낸다.

### 연결 확인 (설계서 보완)
- NFC: 키오스크가 `welcome`을 보낼 때 `state.pairing`은 `{ status: 'pending', code }`다. 폰은 코드를 화면에 보여 준다. 키오스크 화면에는 "폰의 숫자와 같으면 누르세요" 버튼이 뜬다. 키오스크 앞 사람이 누르면 키오스크가 화면을 내 화면으로 바꾸고, `pairing`이 `{ status: 'confirmed' }`인 `state`를 양쪽에 보낸다.
- 버튼 입력은 키오스크 안에서 일어나므로 protocol에 메시지가 없다. 새 메시지는 만들지 않는다.
- QR: 처음부터 `{ status: 'confirmed' }`다.
- 확인 대기 중에는 폰이 보낸 intent를 키오스크가 버린다(결정 10). 처리는 session-sync와 kiosk-runtime이 하고, protocol은 타입 설명에만 적는다.
- 확인 대기 중에도 끝낼 수 있다. 키오스크 "처음으로"(`end` 취소), 폰 "그만"(`end` 취소), 3분 시간 초과(먼저 묻고 답이 없으면 `end` 시간 초과)다. 3분은 설계서의 임시 값이다. 이 동작은 session-sync와 kiosk-runtime이 구현한다.
- 코드 생성과 비교, 키오스크 화면에서 코드 숫자를 보여 줄지는 protocol이 정하지 않는다. 코드의 형식(숫자 4자리 문자열)만 정한다.

## 포트 층

```ts
interface Port {
  getMenu(): Promise<Menu>;
  priceCart(cart: CartLine[]): Promise<PricedCart>;
  submitOrder(order: PaidOrder): Promise<{ orderNumber: string }>;
  startPayment(request: PaymentRequest): Promise<PaymentOutcome>;   // checkout, confirm(cart), confirm(amount) 이후에만 호출. 결제가 끝나면 결과를 돌려줌
  onMenuChange(listener: (changes: MenuChange[]) => void): () => void;
  callStaff(): Promise<void>;
}
```
- 함수 이름 6개와 역할은 설계서 그대로다. 인자·반환 타입 모양은 구현에서 정한 안이고, 설계서의 설명에 나온 내용만 담았다.
  ```ts
  // PricedLine, PricedCart는 세션 상태에 담기므로 session.ts에 있다(결정 19, 위 "세션 상태")
  interface PaidOrder { lines: CartLine[]; orderType: OrderType }              // 항목·옵션·수량은 장바구니와 같다(PCT 2번)
  type PaymentMethod = 'payOnPhone' | 'payAtTerminal'                         // 표준 메뉴 capabilities의 두 값
  interface PaymentRequest { method: PaymentMethod; lines: CartLine[]; orderType: OrderType }  // 금액은 포트가 직접 계산
  type PaymentOutcome =                                                        // [설계서 보완] 결정 12
    | { ok: true; approval: unknown }   // 성공. 승인 정보의 내용은 결제 모듈·PG마다 달라 protocol이 정하지 않는다
    | { ok: false; reason: PaymentFailureReason };    // 실패. 이유 코드 4가지(결정 13). 포트가 PG 원문을 코드로 바꿔 돌려준다
  ```
  필드 이름 `approval`과 `reason`은 안이다. 사용자 결정은 "성공이면 승인 정보, 실패이면 이유"까지다.
- `PricedCart`는 줄별 금액, 할인, 합계를 담는다. 금액은 포트가 계산하고 protocol은 계산하지 않는다.
- `submitOrder`는 결제가 끝난 주문만 받고 주문번호를 돌려준다.
- `startPayment`는 폰 결제 요청을 만들거나 카드 단말기를 대기시키고, 결제가 끝나면 `PaymentOutcome`을 돌려준다. 카드 단말기는 카드를 대기하다가 결과가 나오면 돌려준다.
- 결제 결과 처리(결정 12, kiosk-runtime이 구현하고 PCT 5번이 확인한다):
  1. `startPayment`의 결과가 `ok: true`일 때만 `submitOrder`를 부른다. `ok: false`이면 부르지 않으므로 POS에 주문이 남지 않는다.
  2. 그다음 `paymentResult`를 양쪽에 보낸다. 성공이면 `submitOrder`가 돌려준 주문번호와 함께(`success: true`), 실패이면 주문번호 없이 `PaymentOutcome`의 이유 코드와 함께(`success: false`) 보낸다.
  3. 결제 단계는 성공이면 `done`, 실패이면 `failed`로 간다(안).
- 폰 결제 요청을 폰에 넘기는 방법은 정하지 않았다. kiosk-runtime Spec의 열린 질문이다(`.kiro/specs/kiosk-runtime/requirements.md` J, K).
- 모든 비동기 함수는 `Promise`를 돌려준다. 오류 표현(예외 종류)은 설계서에 없어 정하지 않았다.

## 표준 메뉴

설계서의 JSON 모양 그대로다. 선택 필드 `imageUrl`만 더했다(결정 22).

```ts
type Capability = 'dineIn' | 'takeout' | 'payOnPhone' | 'payAtTerminal';

interface Menu {
  store: { name: string; currency: string; lang: string };
  capabilities: Capability[];
  categories: { id: string; name: string }[];
  items: MenuItem[];
}

interface MenuItem {
  id: string;
  category: string;          // categories[].id를 가리킴
  name: string;
  description: string;
  price: number;
  allergens: string[];
  soldOut: boolean;
  optionGroups: OptionGroup[];
  imageUrl?: string;         // [설계서 보완] 결정 22. 사진 주소. 안전한 주소인지는 ui-shell이 거른다
}

interface OptionGroup {
  id: string;
  name: string;
  min: number;
  max: number;
  options: { id: string; name: string; priceDelta: number }[];
}
```
- `allergens`의 원소 타입은 설계서 예시가 빈 배열이라 알 수 없다. 문자열로 두는 것은 안이다.
- `currency`, `lang`의 값 집합은 설계서에 없어 문자열로 둔다.

## 검증 함수 (PCT 1번)

```ts
type MenuViolationRule =
  | 'duplicateId'
  | 'negativePrice'
  | 'unknownCategory'        // PCT 1번 확장
  | 'invalidOptionRange';    // PCT 1번 확장. min/max 정수, 0 ≤ min ≤ max ≤ 옵션 개수

interface MenuViolation {
  rule: MenuViolationRule;
  path: string;      // 예: 'items[2].optionGroups[0]'
  message: string;   // 어느 조건을 어겼는지 (예: 'max exceeds option count')
}

type MenuValidation =
  | { ok: true }
  | { ok: false; violations: MenuViolation[] };

function validateMenu(menu: Menu): MenuValidation;
```

- 순수 함수다. 입력을 바꾸지 않고 예외를 던지지 않는다.
- 규칙 4개를 검사한다. 설계서 원문 3개(id 중복, 가격 0 이상, `min ≤ max`) 중 `min ≤ max`는 `invalidOptionRange`에 합쳤고, `unknownCategory`와 `min`·`max`의 정수·범위 조건이 사용자 결정으로 더해졌다.
- id 중복은 같은 층 안에서만 본다.
  - 분류 id: `categories` 안
  - 항목 id: `items` 전체
  - 옵션 그룹 id: 한 항목의 `optionGroups` 안
  - 옵션 id: 한 그룹의 `options` 안
  - 층이 다르면 같은 id여도 통과한다(예: 분류 `coffee`와 항목 `coffee`, 두 항목이 각자 `temp` 그룹을 가짐).
- `priceDelta`는 검사하지 않는다. 음수도 통과한다.
- 모든 위반을 한 번에 모아 돌려준다. 첫 위반에서 멈추지 않는다.
- 규칙 이름과 `path` 형식은 안이다.
- 필드 타입이 맞는지(문자열 자리에 숫자 등)는 이 함수의 규칙이 아니다. 외부 JSON을 받는 경계의 파싱은 이 Spec 범위 밖이다.

## 테스트 전략
- 예시 테스트: 설계서의 하루카페 예시 메뉴가 통과한다. 층이 다른 같은 id, `priceDelta` 음수, `min = 0`, `min = max`, `max = 옵션 개수`가 통과한다.
- 속성 기반 테스트(fast-check): 아래 속성이 항상 성립한다.
  1. 규칙을 지켜 만든 임의 메뉴는 통과한다.
  2. 같은 층의 id 하나를 복사해 넣은 메뉴는 `duplicateId`로 실패한다. 다른 층에 같은 id를 넣은 메뉴는 통과한다.
  3. 가격 하나를 음수로 바꾼 메뉴는 `negativePrice`로 실패한다.
  4. `item.category`를 없는 id로 바꾼 메뉴는 `unknownCategory`로 실패한다.
  5. 옵션 그룹의 `min`/`max`를 음수, 소수, `min > max`, `max > 옵션 개수` 중 하나로 바꾼 메뉴는 `invalidOptionRange`로 실패한다.
  6. `priceDelta`를 임의의 값(음수 포함)으로 바꿔도 결과가 같다.
  7. 위반이 여러 개이면 모두 보고된다.
  8. 검증은 입력을 바꾸지 않고, 같은 입력에 같은 결과를 낸다.
- 타입 테스트: 메시지 종류가 7개이고, 모드 4개, 결제 단계 5개, intent 동작 8개(`checkout`, `setOrderType`, `setCover` 포함, `startPayment` 없음), 연결 확인 상태 2개, `end` 사유 5개, 결제 수단 2개(`phone`, `terminal`)가 정확히 그 집합이다. `intent`에 `baseVersion`이 없거나 `confirm`의 `stage`가 `cart`/`amount` 밖이거나, 금액 확인에 `method`가 없으면 타입 오류가 난다. 세션 상태는 필드 12개, `welcome`은 `menu`를 담는다. `Pairing`의 확인 대기에는 `code`가 필요하고 확인됨에는 `code`가 없다. 실패한 `paymentResult`에는 `orderNumber`가 없고 성공한 것에는 있다.
- 의존성 검사: `package.json`과 소스에 다른 워크스페이스 패키지 import가 없는지 확인한다.
