# protocol 구현 작업

요구사항과 설계는 같은 폴더의 `requirements.md`, `design.md`를 따른다. 결정 1~23으로 열린 질문이 모두 풀렸다. 구현 중 안으로 쓴 부분은 설계 문서에 "안"으로 표시돼 있다.

- [x] 1. 패키지 뼈대
  - [x] 1.1 `packages/protocol`에 `package.json`, `tsconfig.json`, `src/index.ts`를 만든다. 다른 워크스페이스 패키지를 의존성에 넣지 않는다. _요구사항 1_ (pnpm 워크스페이스를 위해 루트에 `pnpm-workspace.yaml`, `package.json`, `.gitignore`도 만들었다.)
  - [x] 1.2 vitest와 fast-check를 개발 의존성으로 설정한다. _요구사항 1_ (TypeScript와 `@types/node`도 개발 의존성으로 추가했다. 런타임 의존성은 없다.)

- [x] 2. 표준 메뉴 타입
  - [x] 2.1 `Menu`, `MenuItem`, `OptionGroup`, `Capability` 타입을 `src/menu.ts`에 만든다. _요구사항 5_ (`MenuStore`, `MenuCategory`, `MenuOption`도 함께 내보낸다.)
  - [x] 2.2 설계서 예시 메뉴(하루카페 1호점)를 테스트 데이터로 만들어 타입에 맞는지 확인한다. _요구사항 5.8_ (`test/fixtures/haru-cafe.ts`, `test/menu.example.test.ts`. 타입 일치는 `pnpm typecheck`가 확인한다.)

- [x] 3. 표준 메뉴 검증 함수
  - [x] 3.1 `validateMenu`를 `src/validate.ts`에 만든다. 규칙은 `duplicateId`, `negativePrice`, `unknownCategory`, `invalidOptionRange` 4개다. id 중복은 분류끼리, 항목 전체, 항목 안의 옵션 그룹, 그룹 안의 옵션 층별로 본다. _요구사항 6.2~6.6_
  - [x] 3.2 예시 테스트: 설계서 예시 메뉴가 통과한다. 경계값(가격 0, `min = 0`, `min = max`, `max = 옵션 개수`), 층이 다른 같은 id, 음수 `priceDelta`가 통과한다. _요구사항 6.2~6.6, 6.9_ (`test/validate.example.test.ts`)
  - [x] 3.3 속성 기반 테스트(fast-check) 8개를 `test/validate.property.test.ts`에 만든다. _요구사항 6_ (속성마다 300번. 속성 2는 두 방향을 각각 300번 돌려 `fc.assert`는 9번이다.)
  - [x] 3.4 위반 보고에 규칙 이름과 위치가 들어 있는지 테스트한다. _요구사항 6.7_ (`test/validate.example.test.ts`의 "위반 보고" 블록)

- [x] 4. 세션 상태와 세션 층 메시지
  - [x] 4.1 `Mode`(4개), `PaymentStage`(5개), `Pairing`(2개), `OrderType`, `CartLine`, `SessionState` 타입을 `src/session.ts`에 만든다. 상태는 설계서가 꼽은 6가지와 연결 확인 상태만 담는다. _요구사항 3, 2.15_
  - [x] 4.2 메시지 7개와 합집합 타입을 만든다. 연결 확인용 메시지는 더하지 않는다. `end` 사유는 3가지만 둔다. `paymentResult`는 성공일 때만 `orderNumber`를 담는 구분 유니온이다. _요구사항 2.1~2.3, 2.13, 2.14_
  - [x] 4.3 `IntentAction` 6가지(`navigate`, `addItem`, `changeOption`, `setQuantity`, `confirm`, `checkout`)를 만든다. `intent`는 `baseVersion`을 항상 담는다. `confirm`은 `stage: 'cart' | 'amount'`를 담는다. _요구사항 2.4~2.9_
  - [x] 4.4 `WelcomeMessage`가 세션 상태 전체를 담게 한다. NFC 연결의 확인 대기 상태와 4자리 코드는 `state.pairing`으로 전달한다. 코드 전용 필드는 따로 두지 않는다. _요구사항 3.4~3.9_
  - [x] 4.5 타입 설명(주석)에 규칙을 적는다. `confirm`의 `stage`와 현재 결제 단계가 맞을 때만 다음 단계로 넘기고 아니면 버린다. `checkout`은 결제 단계를 값 없음에서 장바구니 확인으로 올린다. 연결 확인 대기 중 폰 intent는 버린다. 연결 확인은 키오스크 화면 버튼으로 이뤄져 메시지가 없다. 끝내는 경로(처음으로, 그만, 3분 시간 초과)는 `end` 사유로 나타낸다. _요구사항 2.7, 2.8, 2.10~2.12_
  - [x] 4.6 타입 테스트: 메시지 7개, 모드 4개, 결제 단계 5개, intent 동작 6개, 연결 확인 상태 2개가 정확히 그 집합이고 그 밖의 값이 없는지 확인한다. `baseVersion` 누락, `confirm`의 잘못된 `stage`, 확인 대기에 `code` 누락, 실패한 `paymentResult`의 `orderNumber`가 타입 오류인지 확인한다. _요구사항 2.1, 2.2, 2.4~2.9, 2.14, 3.4_ (`test/session.types.test.ts`. 타입 오류 확인은 `@ts-expect-error`와 `pnpm typecheck`가 맡는다.)

- [x] 5. 포트 층 인터페이스
  - [x] 5.1 `Port` 인터페이스를 `src/port.ts`에 만든다. 함수 6개만 둔다. `startPayment`에는 "`checkout`, `confirm(cart)`, `confirm(amount)`가 받아들여진 뒤에만 호출" 계약을 문서 주석으로 적는다. _요구사항 4_ (인자·반환 타입 `PricedCart`, `PaidOrder`, `PaymentRequest`의 모양은 설계서의 설명만으로 정한 안이다. `design.md` "포트 층"에 적었다.)
  - [x] 5.2 `getMenu`가 표준 메뉴를 돌려주고 `priceCart`가 줄별 금액·할인·합계를 담는 타입인지 타입 테스트로 확인한다. _요구사항 4.3, 4.4_ (`test/port.types.test.ts`)

- [x] 6. 마무리
  - [x] 6.1 `src/index.ts`에서 공개 API를 내보낸다.
  - [x] 6.2 의존성 검사: 소스와 `package.json`에 다른 워크스페이스 패키지 import가 없는지 확인한다. _요구사항 1.1, 1.3_ (`test/independence.test.ts`)
  - [x] 6.3 전체 테스트와 타입 검사를 통과시킨다. (`pnpm typecheck` 통과, `pnpm test` 6개 파일 68개 테스트 통과. 결정 12 반영 뒤 수치)

- [x] 7. 결제 결과 신호 (결정 12)
  - [x] 7.1 `PaymentOutcome`(`{ ok: true; approval }` | `{ ok: false; reason }`)을 `src/port.ts`에 만들고 `Port.startPayment`가 `Promise<PaymentOutcome>`을 돌려주게 한다. `PaymentStart`는 없앤다. 타입 설명에 kiosk-runtime의 처리 규칙(성공일 때만 `submitOrder`, 그다음 `paymentResult`)을 적는다. _요구사항 4.5~4.9_
  - [x] 7.2 `src/index.ts`가 `PaymentOutcome`을 내보내게 하고 `PaymentStart` 내보내기를 뺀다. _요구사항 4.9_
  - [x] 7.3 타입 테스트를 맞춘다: `startPayment`의 반환 타입, 성공/실패 구분, 승인 정보·이유 누락 및 잘못된 필드가 타입 오류인지, 포트를 구현한 가짜 포트가 성공/실패를 돌려주는지 확인한다. _요구사항 4.6~4.9_ (`test/port.types.test.ts`)
  - [x] 7.4 `pnpm typecheck`와 `pnpm test`를 통과시킨다.

- [x] 8. 결제 실패 이유 코드 (결정 13)
  - [x] 8.1 `PaymentFailureReason`(`declined`, `cancelled`, `timeout`, `error`)을 `src/session.ts`에 만들고, 실패한 `paymentResult`와 `PaymentOutcome`의 실패가 이 코드를 담게 한다. 내보내기에 추가한다. _요구사항 2.14, 4.7, 4.8_
  - [x] 8.2 타입 테스트를 맞춘다: 이유 코드가 4가지뿐이고, 실패에 이유가 없거나 정해진 코드가 아닌 문자열(PG 원문 같은 것)이면, 성공에 이유를 담으면 타입 오류인지 확인한다. _요구사항 2.14_ (`test/session.types.test.ts`, `test/port.types.test.ts`)
  - [x] 8.3 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (69개 테스트)

- [x] 9. session-sync 결정 반영 (결정 14~17)
  - [x] 9.1 intent에 `setOrderType`(`{ orderType }`)을 더한다. _요구사항 2.4, 2.17_
  - [x] 9.2 `join`에 선택 필드 `lastVersion`, `reconnectToken`을, `welcome`에 `reconnectToken`을 더한다. _요구사항 2.16_
  - [x] 9.3 `end` 사유에 `busy`를 더한다. _요구사항 2.13_
  - [x] 9.4 세션 상태에 `idlePrompt`(`IdlePrompt | null`)를 더하고 `IdlePrompt`를 내보낸다. _요구사항 3.1, 3.11_
  - [x] 9.5 타입 테스트를 맞춘다: intent 7개, `end` 사유 4개, `join`·`welcome` 필드, 세션 상태 필드 9개, `idlePrompt` 타입, `setOrderType`·`lastVersion`·`reconnectToken`·`idlePrompt`의 잘못된 값이 타입 오류인지 확인한다. (`test/session.types.test.ts`)
  - [x] 9.6 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (72개 테스트)

- [x] 10. 세션 만료 응답 (결정 18)
  - [x] 10.1 `end`의 사유에 `expired`를 더한다. _요구사항 2.13_
  - [x] 10.2 타입 테스트를 `end` 사유 5개로 맞춘다. (`test/session.types.test.ts`)
  - [x] 10.3 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (72개 테스트)

- [x] 11. ui-shell 질문의 답 반영 (결정 19~23)
  - [x] 11.1 `PricedLine`, `PricedCart`를 `src/session.ts`로 옮기고 세션 상태에 `pricing: PricedCart | null`을 더한다. 포트의 `priceCart`는 같은 타입을 쓴다. _요구사항 3.1, 3.13_
  - [x] 11.2 `welcome`에 `menu: Menu`를 더한다. _요구사항 2.18_
  - [x] 11.3 `PayMethod`(`phone`, `terminal`)를 만들고 `confirm`을 `{ stage: 'cart' }`와 `{ stage: 'amount'; method }`로 나눈다. 세션 상태에 `paymentMethod: PayMethod | null`을 더한다. _요구사항 2.6, 3.14_
  - [x] 11.4 메뉴 항목에 선택 필드 `imageUrl`을 더한다. `validateMenu`의 규칙은 그대로다. _요구사항 5.7-1, 6.8_
  - [x] 11.5 intent에 `setCover`(`{ on }`)를, 세션 상태에 `cover: boolean`을 더한다. _요구사항 2.4, 2.19, 3.15_
  - [x] 11.6 타입 테스트를 맞춘다: intent 8개, 결제 수단 2개, 세션 상태 필드 12개, 금액 확인의 `method` 누락이 타입 오류, `welcome`의 `menu`. (`test/session.types.test.ts`, `test/port.types.test.ts`)
  - [x] 11.7 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (74개 테스트)


- [x] 12. kiosk-runtime 단계의 사용자 답 (결정 24~28)
  - [x] 12.1 `AssistantPrompt`, 세션 상태 `assistantPrompt`·`pricingError`·`menuVersion`, intent `setAssistantPrompt`·`retryPricing`, `menuChanged.menuVersion`, `join.qrCode`, 상한 상수를 더한다.
  - [x] 12.2 타입 테스트(`test/session.types.test.ts`, `test/session.answers.types.test.ts`).
  - [x] 12.3 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (77개 테스트)
