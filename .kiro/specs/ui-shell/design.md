# ui-shell 설계

출처: design.md(프로젝트 설계서)의 "사용자 화면과 모드", "안전과 개인정보", "화면 동기화", `.kiro/specs/protocol`, `.kiro/specs/session-sync`, requirements.md. 설계서와 결정 기록에 없는 이름과 모양은 이 Spec이 정한 **안**이다.

## 위치와 의존
- 경로: `packages/ui-shell`, 이름은 `@phantom-hal/ui-shell`. 폰(`apps/phone`)과 키오스크(`apps/kiosk-runtime`)가 함께 쓴다.
- import하는 것: `@phantom-hal/protocol`, `react`, 같은 패키지 안의 파일만. `react`는 피어 의존성이다. 다른 워크스페이스 패키지와 앱은 import하지 않는다.
- 도구: TypeScript, React, 테스트는 vitest + fast-check. 컴포넌트 시험에는 jsdom을 쓴다(`@vitest-environment jsdom`). 소스는 `.tsx`다.
- 스타일: `src/styles.css`(임시 값). 앱이 가져다 쓴다.

## 두 층
화면은 두 층으로 나눈다. 규칙은 모두 첫 층에서 시험하고, 둘째 층은 그것을 그대로 DOM으로 옮긴다.

1. **뷰 모델 `buildView(input): ShellView`** (`view.ts`). 상태, 메뉴, 금액을 받아 "무엇을 그리고 누르면 무슨 일이 일어나는가"를 순수 데이터로 돌려준다. React를 쓰지 않는다. 누르는 것마다 `command`(intent, 콜백, 화면에만 있는 상태 변경 중 하나)를 가진다.
2. **React 컴포넌트 `UiShell`** (`UiShell.tsx`). 화면에만 있는 상태(`LocalUi`)를 들고 `buildView`를 부르고, 결과를 요소로 그린다. 누르면 `command`를 실행한다.

## 입력과 출력
```ts
type Layout = 'kiosk' | 'phone';

interface UiShellProps {
  layout: Layout;
  state: SessionState;                            // 금액(pricing), 결제 수단(paymentMethod), 가림(cover)도 여기서 읽는다
  menu: Menu;                                     // 호출한 쪽이 이미 내 언어로 바꾼 메뉴 (id와 가격은 그대로)
  onIntent: (action: IntentAction) => void;       // 사용자의 동작은 이것으로만 나간다
  paymentResult?: PaymentResultMessage | null;    // done, failed 화면용
  labels?: Partial<Labels>;                       // 고정 문구 (한국어 기본값). 결정 5
  convertPrice?: (amount: number) => string | null;   // 여행자: 환산 병기 글
  onConfirmPairing?: () => void;                  // 키오스크의 "폰의 숫자와 같으면 누르세요"
  onEnd?: () => void;                             // 키오스크 "처음으로", 폰 "그만", 묻기의 "그만할래요"
  onVoiceOrder?: () => void;                      // "말로 주문"
  onHelp?: () => void;                            // "도와줘"
}
```

### 뷰 모델
```ts
interface ShellInput {
  layout; state; menu; paymentResult; labels?; convertPrice?;
  available: { confirmPairing: boolean; end: boolean; voiceOrder: boolean; help: boolean };
  ui: LocalUi;
}

interface LocalUi {                    // 화면에만 있는 상태
  showCart: boolean;
  page: number;
  draft: { itemId: string; selections: Selections; quantity: number } | null;
}

type Command =
  | { type: 'intent'; action: IntentAction }
  | { type: 'callback'; name: 'confirmPairing' | 'end' | 'voiceOrder' | 'help' }
  | { type: 'local'; change: LocalChange };

type LocalChange =
  | { kind: 'toggleCart' }
  | { kind: 'setPage'; page: number }
  | { kind: 'toggleOption'; itemId: string; groupId: string; optionId: string; max: number }
  | { kind: 'setDraftQuantity'; itemId: string; quantity: number }
  | { kind: 'resetDraft' };

interface Button { id: string; label: string; command: Command | null; disabled: boolean }
interface Money { amount: number; text: string; converted: string | null }   // amount는 번역과 상관없는 숫자

interface ShellView {
  layout: Layout;
  scale: 'large' | 'normal';           // senior, easy → large. 모드 이름은 담지 않는다
  listStyle: boolean;                  // 폰 lowVision: 쪽 없는 목록형
  title: string | null;                // 가게 이름. 가림과 연결 확인 대기에서는 null
  header: Button | null;               // 세션 끝내기 ("처음으로" / "그만")
  cover: Button | null;                // 폰의 "화면 가리기"/"화면 보이기" → setCover. 키오스크와 가림·확인 대기에서는 null
  content: Content;
  footer: Button[];                    // "담은 것", "말로 주문", "도와줘". 가림과 연결 확인 대기에서는 []
  overlay: { text: string; keepGoing: Button; end: Button } | null;   // idlePrompt
}
```
`Content`는 `covered`, `pairing`, `browse`, `item`, `cart`, `confirmCart`, `confirmAmount`, `paying`, `done`, `failed` 중 하나다. 각 내용은 그리는 것과 `Button`을 가진다. `ShellView`에는 모드 이름, 사용자 설정 이름이 없다.

### 어느 화면을 그리나
```
연결 확인 대기                          → pairing (코드만. 가림에서도 그린다)
가림(키오스크, state.cover)              → covered (아무것도 없음)
결제 단계가 confirmCart                 → confirmCart
        confirmAmount                   → confirmAmount
        paying                          → paying
        done                            → done
        failed                          → failed
결제 단계 없음 → 화면에만 있는 showCart → cart
              → state.screen.itemId가 메뉴에 있음 → item
              → 그 밖에는 browse
idlePrompt가 있음 (가림과 연결 확인 대기가 아닐 때) → overlay
```

### 누르면 일어나는 일
| 조작 | command |
|---|---|
| 분류 탭 | intent `navigate({ categoryId, itemId: null })` |
| 항목 | intent `navigate({ categoryId: 항목의 분류, itemId })` |
| 옵션 | local `toggleOption` (최대 1개면 바꾸고, 그 이상이면 켜고 끔) |
| 담기 | intent `addItem({ itemId, selections, quantity })`, 그다음 화면에만 있는 고르는 내용을 지운다 |
| 수량 ± | cart: intent `setQuantity`. 항목 화면: local `setDraftQuantity` |
| 주문 방식 | intent `setOrderType` |
| 결제하기 | intent `checkout` (재시도도 같다) |
| 맞아요 | intent `confirm({ stage: 'cart' })` |
| 카드로 결제할게요, 폰으로 결제할게요 | intent `confirm({ stage: 'amount', method: 'terminal' \| 'phone' })`. 금액이 장바구니와 맞을 때만 활성. `terminal`은 `payAtTerminal`, `phone`은 `payOnPhone`이 있고 `easy`가 아닐 때만 그린다 |
| 화면 가리기, 화면 보이기 (폰) | intent `setCover({ on: !state.cover })` |
| 다시 고를래요, 메뉴로 가기, 계속할게요 | intent `navigate(state.screen)` |
| 폰의 숫자와 같으면 누르세요 | callback `confirmPairing` |
| 처음으로, 그만, 그만할래요 | callback `end` |
| 말로 주문, 도와줘 | callback `voiceOrder`, `help` |
| 담은 것 | local `toggleCart` |

### 금액
- 항목의 가격(`menu.items[].price`, 옵션의 `priceDelta`)은 메뉴의 값을 그대로 보여 준다.
- 줄 금액과 합계는 `state.pricing`(`PricedCart`)만 쓴다. `buildView`는 어떤 금액도 더하거나 곱하지 않는다.
- `PricedCart`가 장바구니와 맞는지는 줄 번호의 집합이 같은지로 판단한다. 맞지 않거나 없으면 합계는 `null`이고 금액 확인의 결제 수단 버튼은 모두 비활성이다.

### 결제 중 안내
`state.paymentMethod`가 `terminal`이면 `payingTerminal`(설계서 문구 "화면 아래 카드 단말기에 카드를 대세요"), `phone`이면 `payingPhone`, 없으면 `paying`을 그린다.

### 사진
- `ItemCard.imageUrl`, `ItemDetail.imageUrl`은 메뉴의 `imageUrl`을 `safeImageUrl`로 거른 값이다. `http://`, `https://`, `/`로 시작하는 경로(`//`는 제외), `data:image/`만 통과하고 나머지(`javascript:`, `file:`, 빈 글 등)는 `null`이다. **[안]**
- DOM: `<img class="photo" src=… alt="">`. `scale-large`에서는 스타일시트가 사진을 크게 그린다.
- 금액 글(`Money.text`)은 `Intl.NumberFormat(state.lang, { style: 'currency', currency: menu.store.currency })`로 만든다. 언어 이름이 잘못됐으면 통화 코드와 숫자로 대신한다. 글은 언어에 따라 달라지지만 `Money.amount`는 그대로다.

### DOM의 표시
요소에 `data-id`(분류, 항목, 줄, 옵션의 id)와 `data-amount`(금액 숫자)를 단다. 같은 상태와 메뉴에서 언어를 바꿔도 이 값들이 같다. 클래스 이름은 `scale-large`, `layout-kiosk`처럼 모드 이름을 쓰지 않는다. 키오스크에서는 모드 이름이 글, 접근성 이름, 속성 어디에도 없다.

### 스타일
`styles.css`에 배치(`layout-kiosk`, `layout-phone`), 배율(`scale-large`, `scale-normal`), 가림(`is-covered`), 목록형(`is-list`)의 임시 값을 둔다. 디자인 값은 설계서에 없다.

## 파일 구성
```
packages/ui-shell/
├── package.json            # peerDependencies: react
├── tsconfig.json           # jsx: react-jsx, lib: DOM
├── src/
│   ├── index.ts
│   ├── labels.ts           # Labels, DEFAULT_LABELS
│   ├── view.ts             # 뷰 모델: buildView, reduceLocal, INITIAL_UI와 타입
│   ├── money.ts            # formatMoney
│   ├── UiShell.tsx         # React 컴포넌트
│   └── styles.css
└── test/
    ├── fixtures.ts, helpers.ts, property.ts, arbitraries.ts, dom.ts   # 테스트 메뉴, 무작위 입력, 콜백 감시
    ├── view.example.test.ts          # 틀, 화면 선택, 조작과 intent
    ├── view.decisions.test.ts        # 결제 수단 버튼, 결제 중 안내, 화면 가리기 버튼, 사진
    ├── render.test.tsx               # DOM 모양, 접근성, 클릭 → onIntent (jsdom)
    ├── view.property.test.ts         # U1, U2(뷰 모델), U3, U4, U5, U6, U7
    ├── privacy.property.test.tsx     # U2, U3, U6 (DOM: 키오스크 안전, 연결 확인 대기)
    ├── pct8.property.test.tsx        # U8 (PCT 8번)
    └── independence.test.ts
```

## 테스트 전략

### 공통
- 속성 기반 테스트는 fast-check, 속성마다 300번. 본문이 끝까지 실행된 횟수를 센다.
- 입력은 무작위 메뉴(protocol 메뉴 규칙을 지킨 것, 사진 주소 포함), 그 메뉴에 맞는 세션 상태(장바구니, 화면 위치, 결제 단계, 연결 확인, 묻기, 금액, 결제 수단, 가림), 결제 결과, 레이아웃, 모드다.

### 속성
| # | 속성 | 요구사항 |
|---|---|---|
| U1 | 가림과 연결 확인 대기가 아닌 모든 입력에서 틀(가게 이름, 세 버튼의 이름과 순서)이 같다. 같은 입력의 키오스크와 폰은 같은 종류의 화면을 그리고 세 버튼이 같으며, 쪽 안의 항목은 같은 순서이고 키오스크가 더 많거나 같다 | 2 |
| U2 | 키오스크에는 모드 이름(식별자와 한국어 이름)이 글, 접근성 이름, 속성 어디에도 없다. 가린 키오스크는 글도 id도 금액도 그리지 않는다 | 4.1~4.5 |
| U3 | 입력을 바꾸지 않고(얼린 입력), 같은 입력에 같은 화면을 그리며, 그리는 도중에 콜백을 부르지 않는다 | 1 |
| U4 | 보이는 줄 금액과 합계는 `state.pricing`의 값과 같고, 메뉴 가격만 바꿔도 줄 금액과 합계가 바뀌지 않는다. 금액이 장바구니와 맞지 않으면 금액 확인의 결제 수단 버튼이 모두 비활성이다 | 5.6, 6.3 |
| U5 | 결제 단계마다 내보낼 수 있는 intent가 정해진 것뿐이다 | 6.4 |
| U6 | 연결 확인 대기에는 코드(와 키오스크의 확인 버튼)만 그리고 intent를 내보내는 조작이 없다 | 7 |
| U7 | 묻는 중이면(가림, 확인 대기가 아닐 때) 묻기가 보이고 "계속할게요"는 `navigate`, "그만할래요"는 `end` 콜백이다 | 8 |
| U8 | **PCT 8번:** 언어와 번역된 이름·설명·문구·환산 글만 바꿔도 그린 id 목록, 금액 목록, 모든 조작이 내보내는 command가 같다. intent에는 번역된 글이 없다. DOM의 `data-id`와 `data-amount`가 문서 순서까지 같고, 같은 순서의 버튼을 눌러 나온 intent가 같다 | 10 |

PCT 8번은 5개로 나누어 시험한다: 뷰 모델 서명(id, 금액, 버튼 id, 비활성, command), command의 글 값(id와 정해진 값만), 금액 숫자, DOM 속성, DOM 클릭. 번역은 언어, 메뉴의 이름·설명·알레르기·가게 이름, 모든 고정 문구, 환산 글만 바꾼다. 언어 이름이 잘못된 경우(`not a lang`)도 넣는다.

### 예시와 컴포넌트 시험
- 예시 테스트: 설계서의 하루카페 메뉴로 틀, 분류와 항목 이동, 옵션 규칙과 담기, 장바구니 고치기, 두 단계 확인, 연결 확인, 묻기, 결과를 확인한다.
- jsdom 컴포넌트 시험: 실제로 요소를 눌러 `onIntent`가 기대한 intent를 받는지, 그리는 도중에 호출하지 않는지, 접근성 속성(`button`, `aria-live`, `disabled`)이 있는지 확인한다.
