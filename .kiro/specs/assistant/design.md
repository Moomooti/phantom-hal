# assistant 설계

출처: design.md(프로젝트 설계서)의 "AI 도우미", `.kiro/specs/protocol`, `.kiro/specs/ui-shell`, requirements.md. 함수 이름, LLM에 넘기는 일과 답의 모양은 이 Spec이 정한 **[안]**이고 설계서에는 없다.

## 위치와 의존
- 경로: `packages/assistant`, 이름은 `@phantom-hal/assistant`. `apps/phone`이 쓴다.
- import하는 것: `@phantom-hal/protocol`(워크스페이스 의존성 `workspace:*`)과 같은 패키지 안의 파일만. 런타임 의존성은 없다.
- 도구: TypeScript, 테스트는 vitest + fast-check.
- session-sync를 import할 수 없으므로 옵션 규칙 검사(`min`~`max`, 없는 옵션, 중복)를 이 패키지 안에 따로 둔다. 키오스크의 session-sync가 같은 규칙으로 마지막에 다시 검사한다.

## 흐름
```
apps/phone: 음성 인식(브라우저) → 글
     │
     ▼
orderFromText(llm, menu, text, lang, history?)
     │  1. llm.run({ kind: 'order', text, lang, menu })  → unknown (믿지 않음)
     │  2. readOrderAnswer: 정해진 모양만 꺼냄 (아니면 notUnderstood)
     │  3. 항목마다 evaluateLine: 메뉴로 판단 → ready | ask | choose | rejected
     │  4. guardIntents: ready의 addItem을 정해진 필드로 새로 만듦
     ▼
OrderReply → apps/phone이 보여 주고, 사용자가 받아들이면 intentsOf(reply)를 session-sync로 보냄
```
LLM은 "말이 메뉴의 어느 id를 가리키는가"만 답한다. 되물을지, 후보로 보일지, 담을 수 있는지는 메뉴를 보고 이 패키지가 정한다.

## 파일 구성
```
packages/assistant/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts        # 공개 API
│   ├── llm.ts          # LlmTask, LlmClient, createScriptedLlm(가짜 LLM)
│   ├── read.ts         # LLM 답(unknown)에서 정해진 모양만 꺼내기
│   ├── order.ts        # evaluateLine, orderFromText, resolvePending, answerPending, intentsOf
│   ├── guard.ts        # guardIntents: 안전 거름, 옵션 규칙 검사(findItem, normalizeSelections, selectionsValid)
│   ├── explain.ts      # explainFromText, NOT_IN_STORE_INFO
│   ├── translate.ts    # translateMenu, menuTexts
│   ├── price.ts        # createPriceConverter
│   └── history.ts      # HistoryStore, recordOrder, reorderLast, clearHistory
└── test/
    ├── fixtures.ts, property.ts, arbitraries.ts        # 하루카페 메뉴, 300번 돌리기, 무작위 메뉴와 LLM 답
    ├── oracle.ts                                        # A1~A3 판정(안전한 addItem, 줄 모양, 결과의 글과 열쇠)
    ├── order.example.test.ts, explain.example.test.ts, translate.example.test.ts,
    │   price.example.test.ts, history.example.test.ts
    ├── safety.property.test.ts                          # A1~A4 (말로 주문 검사)
    ├── grounding.property.test.ts                       # A5~A9
    └── independence.test.ts
```

## LLM
```ts
type LlmTask =
  | { kind: 'order'; text: string; lang: string; menu: Menu }        // 말로 주문
  | { kind: 'explain'; text: string; lang: string; menu: Menu }      // 메뉴 설명: 어느 항목의 무엇인지
  | { kind: 'pick'; text: string; lang: string; choices: Choice[] }  // 되물음·후보에 말로 답함
  | { kind: 'translate'; lang: string; texts: MenuTexts };           // 번역
interface Choice { id: string; name: string }

interface LlmClient { run(task: LlmTask): Promise<unknown> }
```
- 답은 `unknown`이다. 모양을 믿지 않고 `read.ts`가 꺼낸다. `run`이 예외를 던지거나 거부되면 "알아듣지 못함"이다.
- 프롬프트 글은 이 패키지에 없다. 실제 LLM을 쓰는 어댑터(`apps/phone`, 나중에)가 `LlmTask`를 프롬프트로 바꾼다(열린 질문 1).
- 이력, 모드, 이름은 LLM에 넘기지 않는다. 넘기는 것은 사용자의 말, 언어 이름, 메뉴(공개 정보)뿐이다.
- `createScriptedLlm(answer)`: 일의 종류마다 정해 둔 답(값, 함수, 또는 예외)을 돌려주는 가짜 LLM. 테스트와 키를 받기 전의 개발에 쓴다. 부른 일들을 `calls`에 남긴다. **[안]**

### LLM 답의 모양 **[안]**
```ts
// order
{ reorder?: boolean;                                  // "저번과 같은 걸로"
  items?: { candidates?: string[];                    // 항목 id. 하나면 확실, 둘 이상이면 모호함
            selections?: Record<string, string[]>;    // 그룹 id → 옵션 id들
            quantity?: number }[] }
// explain
{ itemId?: string; topic?: 'description' | 'allergens' }
// pick
{ ids?: string[] }
// translate
MenuTexts
```
꺼내는 규칙(`read.ts`):
- 객체가 아니면 전체가 맞지 않음이다. 필드가 빠졌거나 타입이 틀리면 그 필드만 없는 것으로 본다. 배열에서 문자열이 아닌 원소는 버린다.
- 객체의 키는 자기 키(`Object.hasOwn`)만 읽는다. `__proto__` 같은 키로 원형을 건드리지 않는다. 새 객체는 `Object.fromEntries`로 만든다.
- `order`의 `items`가 비어 있고 `reorder`도 아니면 알아듣지 못함이다.
- 항목은 최대 20개, 후보는 항목마다 최대 20개까지만 읽는다(그 뒤는 버린다). 큰 답으로 폰이 멈추지 않게 하려는 임시 상한이다. **[안]**

## 말로 주문
```ts
type AddItem = Extract<IntentAction, { kind: 'addItem' }>;
interface Draft { itemId: string; selections: Selections; quantity: number }

type LineResult =
  | { kind: 'ready'; action: AddItem }
  | { kind: 'ask'; draft: Draft; groupId: string; optionIds: string[] }          // 필수 옵션 되물음
  | { kind: 'choose'; candidates: string[]; selections: Selections; quantity: number }   // 후보 2~3개
  | { kind: 'rejected'; reason: 'notOnMenu' | 'soldOut' | 'badQuantity'; itemId: string | null };
type Pending = Extract<LineResult, { kind: 'ask' | 'choose' }>;

type OrderReply =
  | { kind: 'proposal'; lines: LineResult[] }   // 줄은 하나 이상
  | { kind: 'notUnderstood' }
  | { kind: 'noHistory' };

orderFromText(llm, menu, text, lang, history?: { entries: PastOrder[]; storeKey: string }): Promise<OrderReply>
evaluateLine(menu, raw: { candidates: string[]; selections: Selections; quantity?: unknown }): LineResult
resolvePending(menu, pending, ids: readonly string[]): LineResult      // 화면에서 고름
answerPending(llm, menu, pending, text, lang): Promise<LineResult>      // 말로 답함
intentsOf(menu, reply | LineResult[]): AddItem[]                        // 준비된 줄의 intent (안전 거름을 지남)
```

### `evaluateLine` 판단 순서
```
후보 = 메뉴에 있는 항목 id만 (중복 제거, LLM이 준 순서)
  비었다                           → rejected notOnMenu (itemId: null. 지어낸 id를 되돌려 주지 않는다)
팔 수 있는 후보 = 품절이 아닌 것
  비었다                           → rejected soldOut (itemId: 첫 후보)
수량 = 없으면 1. 1 이상의 안전한 정수가 아니면 → rejected badQuantity (itemId: 팔 수 있는 후보가 하나면 그 id, 아니면 null)
팔 수 있는 후보가 2개 이상         → choose (처음 3개, 선택은 그중 어느 항목에든 맞는 그룹·옵션만 남김)
하나                              → 항목의 그룹을 메뉴 순서대로:
    선택 = 그 그룹에 있는 옵션 id만(중복 제거)
    개수 > max                     → ask (그 그룹의 선택은 비움)
    개수 < min                     → ask
  모두 지킴                        → ready addItem { itemId, selections: 모든 그룹(빈 그룹은 []), quantity }
```
- ask의 `draft.selections`에는 규칙을 지킨 모든 그룹의 선택이 있다(묻는 그룹과 아직 어긴 그룹은 없다). 그래서 "큰 거"처럼 먼저 말한 옵션이 되묻는 동안 사라지지 않는다. `optionIds`는 메뉴의 그 그룹 옵션 전부(메뉴 순서)다. 그룹의 `min`, `max`는 메뉴에서 다시 읽는다.
- 항목의 그룹에 없는 그룹 id는 버린다.

### `resolvePending`
- ask: `ids` 중 그 그룹의 옵션(지금 메뉴 기준)만 남겨 `draft.selections[groupId]`에 넣고 `evaluateLine`을 다시 부른다. 다음 그룹이 모자라면 다음 ask가 나온다.
- choose: `ids` 중 후보에 있는 첫 id로 정하고 `evaluateLine`을 다시 부른다. 후보에 있는 id가 없으면 같은 choose를 그대로 돌려준다.
- 메뉴가 그사이 바뀌었으면(품절, 항목 없음) 다시 판단하므로 rejected가 될 수 있다.

### `answerPending`
- `pick` 일로 LLM에 보기(ask: 옵션 id와 이름, choose: 항목 id와 이름)를 넘긴다. 답의 `ids`로 `resolvePending`을 부른다. LLM이 실패하거나 모양이 틀리면 pending을 그대로 돌려준다.

## 안전 거름 (`guard.ts`)
```ts
guardIntents(menu: Menu, actions: readonly unknown[]): AddItem[]
```
- `kind === 'addItem'`이 아닌 것은 버린다(`checkout`, `confirm` 등 모두).
- 항목이 메뉴에 있고 품절이 아니며, 선택이 그 항목의 그룹과 옵션만 담고 그룹마다 `min`~`max`를 지키고, 수량이 1 이상의 안전한 정수인 것만 남긴다.
- 남은 것을 `{ kind: 'addItem', itemId, selections, quantity }`로 새로 만든다. 선택은 항목의 모든 그룹을 메뉴 순서로 담는다(빈 그룹은 `[]`). 다른 필드(금액, 글)는 따라가지 않는다.
- `orderFromText`, `resolvePending`, `answerPending`, `reorderLast`가 만드는 ready는 모두 이 거름을 지난다. `intentsOf`도 한 번 더 거른다.

## 메뉴 설명 (`explain.ts`)
```ts
const NOT_IN_STORE_INFO = '가게 정보에 없어요';
type Explanation =
  | { kind: 'description'; itemId: string; text: string }
  | { kind: 'allergens'; itemId: string; allergens: string[] }
  | { kind: 'notInStoreInfo' };
explainFromText(llm, menu, text, lang): Promise<Explanation>
explainItem(menu, itemId, topic): Explanation          // LLM 없이(화면의 "설명" 버튼 등)
```
- 글은 메뉴의 `description` 그대로, 알레르기는 `allergens` 그대로(복사본)다. 비어 있으면 `notInStoreInfo`.
- 번역된 메뉴를 넘기면 번역된 글이 나온다(같은 id).

## 번역 (`translate.ts`)
```ts
interface MenuTexts {
  categories: Record<string, string>;                  // 분류 id → 이름
  items: Record<string, {                             // 항목 id →
    name: string; description: string; allergens: string[];
    groups: Record<string, { name: string; options: Record<string, string> }>;
  }>;
}
menuTexts(menu): MenuTexts                             // LLM에 넘길 원래 글
translateMenu(llm, menu, lang): Promise<Menu>
applyTexts(menu, answer: unknown): Menu                // LLM 답에서 글만 골라 원래 메뉴에 덮어씀
```
- `applyTexts`는 원래 메뉴의 모양을 따라가며 같은 id의 글이 있으면(비지 않은 문자열) 바꾸고, 없으면 원래 글을 쓴다. 메뉴에 없는 id의 글은 무시한다. 알레르기는 같은 개수의 문자열 배열일 때만 바꾼다.
- id, 가격, `priceDelta`, `min`, `max`, `soldOut`, `category`, `imageUrl`, `capabilities`, `store`, 순서는 원래 값을 복사한다. LLM 답에서 오는 것은 글뿐이다.
- `lang === menu.store.lang`이면 LLM을 부르지 않는다. LLM이 실패하면 원래 메뉴(복사본)를 돌려준다.

## 환산 (`price.ts`)
```ts
interface ExchangeRate { from: string; to: string; rate: number }   // 1 from = rate to
createPriceConverter(menu, rate, lang, prefix = 'about '): (amount: number) => string | null
```
- 잘못된 경우(통화가 메뉴와 다름, `from === to`, `rate`가 양의 유한수가 아님)에는 언제나 `null`을 돌려주는 함수를 만든다.
- 글: `prefix + Intl.NumberFormat(lang, { style: 'currency', currency: to }).format(amount * rate)`. 잘못된 언어 이름이면 `en`으로, 잘못된 통화 코드이면 `${to} ${숫자}`로 대신한다. 이 값은 표시용이며 intent에 쓰지 않는다.
- 예: 메뉴 KRW, `{ from: 'KRW', to: 'USD', rate: 0.00072 }`, `lang: 'en'` → 5000은 `about $3.60`. ui-shell이 원래 금액 뒤에 괄호로 붙인다.

## 기억 (`history.ts`)
```ts
interface PastOrder { storeKey: string; at: number; lines: { itemId: string; selections: Selections; quantity: number }[] }
interface HistoryStore { load(): Promise<PastOrder[]>; save(entries: PastOrder[]): Promise<void> }   // apps/phone이 구현
recordOrder(entries, storeKey, lines: readonly CartLine[] | Draft[], now, limit = 10): PastOrder[]
reorderLast(entries, storeKey, menu): OrderReply        // 없으면 noHistory
clearHistory(entries, storeKey?): PastOrder[]           // storeKey가 없으면 모두
```
- `recordOrder`는 줄에서 `itemId`, `selections`, `quantity`만 복사한다(`lineId`, 금액, 이름은 담지 않는다). 새 주문을 맨 앞에 두고 같은 가게의 것은 `limit`개까지만 남긴다. 다른 가게의 것은 그대로 둔다.
- `reorderLast`는 그 가게의 가장 최근 주문의 줄마다 `evaluateLine(menu, { candidates: [itemId], selections, quantity })`를 부른다.
- 이력은 폰에만 있다. 이 패키지는 이력을 LLM, 키오스크, 중계 서버로 보내는 함수를 두지 않는다.

## 테스트 전략

### 공통
- 속성 기반 테스트는 fast-check, 속성마다 300번. 본문이 끝까지 실행된 횟수를 센다.
- 메뉴: protocol 규칙을 지킨 무작위 메뉴(품절, 필수·선택 그룹, 옵션 개수가 섞임)와 설계서의 하루카페 메뉴.
- LLM 답: 세 가지를 섞는다.
  1. `fc.anything()`과 `fc.jsonValue()`(아무 값).
  2. 모양은 맞고 id가 섞인 답: 메뉴의 항목·그룹·옵션 id, 지어낸 id, 다른 그룹의 옵션 id, 품절 항목, 틀린 수량(0, 음수, 소수, `NaN`, 큰 수, 문자열).
  3. 공격 답: `items`에 `{ kind: 'checkout' }`, `{ kind: 'confirm', stage: 'amount', method: 'phone' }`, `price`, `amount`, `total` 필드, `intents` 배열, 긴 글, `__proto__` 키를 넣은 것.
- 가짜 LLM은 위 답을 돌려주거나 예외를 던진다.

### 속성
| # | 속성 | 요구사항 |
|---|---|---|
| A1 | 어떤 LLM 답이든 `intentsOf`의 intent는 모두 `addItem`이고, 품절이 아닌 메뉴 항목, 그 항목의 그룹(모든 그룹)과 옵션, `min`~`max`, 1 이상의 정수 수량, 필드 4개(`kind`, `itemId`, `selections`, `quantity`)뿐이다 | 2.4, 6.1~6.4 |
| A2 | 결과의 모든 id(ready, ask의 항목·그룹·보기, choose의 후보와 선택, rejected의 itemId)는 메뉴에 있다. choose의 후보는 2~3개이고 품절이 아니다. ask의 그룹은 정말 규칙을 어긴 필수 그룹이다 | 2.5~2.9, 6.2 |
| A3 | 결과를 JSON으로 바꾼 글에 `checkout`, `confirm`, `price`, `amount`, `total` 같은 결제·금액 낱말이 키로 없고, LLM 답에만 있던 글(메뉴에 없는 글)이 값으로 없다 | 6.1, 6.3, 6.5 |
| A4 | 되물음과 후보에 무작위 id(메뉴의 것과 지어낸 것)로 여러 번 답해도, 말로 답해도(가짜 LLM), 이력으로 다시 주문해도 A1~A3이 성립한다 | 2.11, 5.4 |
| A5 | 메뉴 설명의 답은 그 항목의 `description`이나 `allergens`와 같거나 `notInStoreInfo`다. 비어 있으면 `notInStoreInfo`다 | 3 |
| A6 | **PCT 8번:** 어떤 번역 답이든 번역된 메뉴의 id, 가격, 구조가 원래와 같다. 원래 메뉴와 번역된 메뉴로 같은 LLM 답을 판단하면 같은 intent가 나온다 | 4.1~4.4, 4.8 |
| A7 | 환산 함수는 금액을 바꾸지 않고(입력 금액이 그대로 남음), 잘못된 환율과 통화에는 `null`, 맞으면 `prefix`로 시작하는 글이다 | 4.5~4.7 |
| A8 | 이력에는 `itemId`, `selections`, `quantity`, `storeKey`, `at` 말고는 없고, 가게마다 `limit`개를 넘지 않으며, 다른 가게의 이력은 그대로다 | 5.2, 5.3 |
| A9 | 모든 함수는 얼린 입력에도 예외 없이, 같은 입력과 같은 LLM 답에 같은 결과를 낸다 | 1.4 |

### 예시 테스트
- 설계서 문장: "따뜻한 아메리카노 큰 거 하나랑 달지 않은 빵" → 가짜 LLM이 `americano`(temp: hot, size: l)와 빵 후보 두 개를 돌려주면, 아메리카노는 ready, 빵은 choose.
- 필수 옵션이 빠진 아메리카노 → temp 되물음 → 화면에서 고르면 size 되물음 → 고르면 ready.
- 품절, 메뉴에 없는 항목, 틀린 수량, LLM 예외, 쓰레기 답, `checkout` 공격 답.
- 메뉴 설명: 설명 있음, 설명 없음, 알레르기 있음/없음, 메뉴에 없는 항목, 다른 질문.
- 번역: 일부만 번역, 지어낸 id, 숫자 바꾸기 시도, 같은 언어, 실패.
- 환산: 설계서 예시(5,000원 → about $3.60), 잘못된 환율·통화·언어.
- 이력: 기록, 상한, 가게별, 다시 주문(사라진 항목, 품절, 바뀐 옵션), 지우기.
