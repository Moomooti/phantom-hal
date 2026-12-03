# ui-shell 구현 작업

요구사항과 설계는 같은 폴더의 `requirements.md`, `design.md`를 따른다. 작업마다 `pnpm typecheck`와 `pnpm test`가 통과하면 체크했다. 이전의 열린 질문은 모두 결정으로 풀렸다(`requirements.md` 끝의 결정 기록).

- [x] 1. 패키지 뼈대
  - [x] 1.1 `packages/ui-shell`에 `package.json`(의존성은 `@phantom-hal/protocol`의 `workspace:*`, 피어 의존성은 `react`), `tsconfig.json`(`jsx: react-jsx`, `lib` DOM), `src/index.ts`를 만든다. _요구사항 1.1_
  - [x] 1.2 react, react-dom, @types/react, @types/react-dom, jsdom, typescript, vitest, fast-check, @types/node를 개발 의존성으로 설정한다. _요구사항 1_
  - [x] 1.3 의존성 검사 테스트: `@phantom-hal/protocol`, `react`, 같은 패키지 안의 파일 말고는 import하지 않는지 확인하고, 검사기가 다른 패키지 import를 실제로 잡는지도 샘플로 확인한다. _요구사항 1.7_ (`test/independence.test.ts`)

- [x] 2. 문구와 금액 글
  - [x] 2.1 `src/labels.ts`에 `Labels`와 한국어 기본값 `DEFAULT_LABELS`를 만든다. 설계서에 있는 문구(세 버튼 이름, "폰의 숫자와 같으면 누르세요")와 임시 문구를 구분해 주석으로 적는다. _요구사항 2.1, 결정 5_
  - [x] 2.2 `src/money.ts`에 `formatMoney`를 만든다. 잘못된 언어 이름에도 예외 없이 숫자와 통화 코드로 대신한다. _설계 "금액"_

- [x] 3. 뷰 모델
  - [x] 3.1 `src/view.ts`에 타입, `INITIAL_UI`, `reduceLocal`(화면에만 있는 상태 변경)을 만든다. _요구사항 1.6_
  - [x] 3.2 `buildView`: 틀(가게 이름, 세 버튼, 끝내기 버튼), 레이아웃과 모드(배율, 쪽 크기, 목록형), 화면 선택을 만든다. _요구사항 2, 3_
  - [x] 3.3 메뉴 화면(분류 탭, 항목 카드, 쪽 넘기기), 항목 화면(옵션 규칙, 수량, 담기), 장바구니 화면(줄 고치기, 주문 방식, 결제하기)을 만든다. _요구사항 5_
  - [x] 3.4 결제 확인 2단계, 결제 중, 결과(성공, 실패) 화면을 만든다. 금액은 `PricedCart`에서만 가져오고, 맞지 않으면 결제 버튼을 비활성으로 한다. _요구사항 6_
  - [x] 3.5 연결 확인 대기, 가림, 시간 초과 묻기를 만든다. _요구사항 4, 7, 8_
  - [x] 3.6 예시 테스트를 쓴다(하루카페 메뉴). _요구사항 2~8_ (`test/view.example.test.ts`)

- [x] 4. React 컴포넌트
  - [x] 4.1 `src/UiShell.tsx`와 `src/styles.css`를 만든다. 화면에만 있는 상태를 들고 `buildView`의 결과를 그린다. `data-id`, `data-amount`, 접근성 속성을 단다. _요구사항 9, 10.3_
  - [x] 4.2 jsdom 컴포넌트 시험: 요소를 눌러 `onIntent`와 콜백이 기대한 값을 받는지, 그리는 도중에 호출하지 않는지, 접근성 속성이 있는지 확인한다. _요구사항 1.3, 1.4, 9_ (`test/render.test.tsx`)

- [x] 5. 속성 기반 테스트
  - [x] 5.1 무작위 입력(메뉴, 세션 상태, 금액, 결제 결과, 레이아웃, 모드)을 만든다. _요구사항 11_ (`test/arbitraries.ts`)
  - [x] 5.2 U1, U3, U4, U5, U7을 쓴다. _요구사항 11_ (`test/view.property.test.ts`)
  - [x] 5.3 U2, U6을 쓴다. 키오스크 렌더 결과에 모드 이름이 없는지 확인한다. _요구사항 4, 7_ (`test/view.property.test.ts`, `test/privacy.property.test.tsx`)
  - [x] 5.4 **U8(PCT 8번)**을 쓴다. 뷰 모델과 DOM 두 층에서 id, 금액, intent가 같은지 확인한다. _요구사항 10_ (`test/pct8.property.test.tsx`)

- [x] 6. 마무리
  - [x] 6.1 `src/index.ts`에서 공개 API를 내보낸다.
  - [x] 6.2 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (ui-shell 101개 테스트)
  - [x] 6.3 속성 기반 테스트가 실제로 버그를 잡는지 확인한다: 구현에 일부러 버그 14가지를 넣어 보았다.

- [x] 7. 열린 질문의 답 반영 (결정 1~4, protocol 결정 19~23)
  - [x] 7.1 금액과 가림을 세션 상태(`state.pricing`, `state.cover`)에서 읽는다. `pricing`, `covered` 입력을 없앤다. _요구사항 1.2, 4.4, 5.6_
  - [x] 7.2 금액 확인에 결제 수단 버튼(`PayChoice`, 카드 단말기 먼저)을 둔다. 가게의 `capabilities`로 거르고 `easy`에는 폰 결제를 두지 않는다. 금액이 없거나 맞지 않으면 모두 비활성이다. _요구사항 6.2, 6.3_
  - [x] 7.3 `paying` 안내를 `paymentMethod`별로 그린다(`payingTerminal`, `payingPhone`, `paying`). _요구사항 6.5_
  - [x] 7.4 폰 위쪽에 `setCover` 버튼(`ShellView.cover`)을 둔다. 키오스크에는 없다. _요구사항 4.4_
  - [x] 7.5 사진: `imageUrl`을 `safeImageUrl`로 거르고 `<img class="photo" alt="">`로 그린다. 큰 글씨 배율에서 크게 그린다. _요구사항 3.6_
  - [x] 7.6 예시 테스트(`test/view.decisions.test.ts`)와 DOM 테스트(`test/render.test.tsx`의 가리기 버튼, 사진)를 쓰고, 무작위 입력과 U1~U8을 새 상태 필드에 맞춘다. _요구사항 11_
  - [x] 7.7 버그를 넣어 테스트가 잡는지 확인했다: 가림을 `cover`와 상관없이 켬, `easy`에서도 폰 결제 버튼을 그림. 둘 다 테스트가 실패했다.
  - [x] 7.8 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (ui-shell 115개 테스트)

## 안으로 구현한 것 (결정 5~15로 확정)
- 문구: 설계서에 있는 문구는 세 버튼 이름, "폰의 숫자와 같으면 누르세요", "화면 아래 카드 단말기에 카드를 대세요"뿐이다. 나머지는 임시 문구다(결정 5).
- 쪽 크기: 모든 모드에 키오스크 6개, 폰 4개. 폰 `lowVision`은 쪽 없는 목록(결정 4).
- 배율: `senior`와 `easy`는 큰 글씨 클래스, 나머지는 보통. 스타일시트의 값은 임시다(결정 8).
- 가림: 세션 상태 `cover`. 연결 확인 대기는 가려도 그린다(결정 4', 9).
- 묻기의 "계속할게요"는 현재 위치로 `navigate`한다(결정 12). 남은 시간은 그리지 않는다(결정 11).
- 세션 끝내기 버튼은 틀 위쪽에 두고 `onEnd`가 있을 때만 그린다(결정 7).
- 금액 확인: 금액이 장바구니와 맞을 때만 결제 수단 버튼을 켠다(요구사항 6.3).
- 사진 주소는 `http(s)://`, `/` 경로, `data:image/`만 그린다.

## 구현하지 않은 것
- `lowVision`의 "말하기 우선", 두 화면의 장바구니 보기와 옵션 고르기 맞춤: 결정 9, 6, 14에 따라 하지 않는다.


- [x] 8. kiosk-runtime 단계의 사용자 답
  - [x] 8.1 도우미 물음 패널(`AssistantPanel`, `choice` 명령, `onAssistantChoice`), 금액 실패(`PricingErrorView`, `retryPricing`), 수량 상한, `EN_LABELS`·`labelsFor`, 스타일.
  - [x] 8.2 예시 테스트(`test/view.answers.test.ts`), 무작위 입력과 U8 허용 글 갱신.
  - [x] 8.3 버그를 넣어 확인: 키오스크·콜백 없는 폰에서도 보기를 누를 수 있게 함.
  - [x] 8.4 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (122개 테스트)
