# assistant 구현 작업

요구사항과 설계는 같은 폴더의 `requirements.md`, `design.md`를 따른다. 작업마다 `pnpm typecheck`와 `pnpm test`가 통과하면 체크한다. 열린 질문(`requirements.md` 하단)에 걸린 것은 [안]으로 구현했거나 구현하지 않았고, 아래 "구현하지 않은 것"에 적었다.

- [x] 1. 패키지 뼈대
  - [x] 1.1 `packages/assistant`에 `package.json`(의존성은 `@phantom-hal/protocol`의 `workspace:*` 하나), `tsconfig.json`, `src/index.ts`를 만든다. vitest, fast-check, typescript, `@types/node`를 개발 의존성으로 둔다. _요구사항 1.1_
  - [x] 1.2 의존성 검사 테스트: protocol과 같은 패키지 안의 파일 말고는 import하지 않고, 런타임 의존성이 protocol 하나뿐이며, `process.env`를 읽지 않는지 확인한다. 검사기가 다른 import를 실제로 잡는지도 샘플로 확인한다. _요구사항 1.1, 1.2, 1.5_ (`test/independence.test.ts`)

- [x] 2. LLM 인터페이스와 답 읽기
  - [x] 2.1 `src/llm.ts`에 `LlmTask`, `LlmClient`, `createScriptedLlm`(가짜 LLM)을 만든다. _요구사항 1.2, 7.2_
  - [x] 2.2 `src/read.ts`에 order, explain, pick 답을 읽는 함수를 만든다. 자기 키만 읽고, 틀린 필드는 버리고, 상한을 둔다. _요구사항 2.2_

- [x] 3. 말로 주문과 안전 거름
  - [x] 3.1 `src/guard.ts`에 `guardIntents`를 만든다. _요구사항 6_
  - [x] 3.2 `src/order.ts`에 `evaluateLine`, `orderFromText`, `resolvePending`, `answerPending`, `intentsOf`를 만든다. _요구사항 2_ (되물음 중에 먼저 말한 옵션이 사라지던 문제를 예시 테스트가 잡아 고쳤다. 지금은 규칙을 지킨 모든 그룹의 선택을 들고 있는다.)
  - [x] 3.3 예시 테스트(설계서 문장, 되물음 이어가기, 후보, 담을 수 없음, LLM 예외와 쓰레기 답, 결제 공격 답). _요구사항 2, 6_ (`test/order.example.test.ts`)

- [x] 4. 메뉴 설명
  - [x] 4.1 `src/explain.ts`에 `NOT_IN_STORE_INFO`, `explainItem`, `explainFromText`를 만든다. _요구사항 3_
  - [x] 4.2 예시 테스트. _요구사항 3_ (`test/explain.example.test.ts`)

- [x] 5. 번역과 환산
  - [x] 5.1 `src/translate.ts`에 `menuTexts`, `applyTexts`, `translateMenu`를 만든다. _요구사항 4.1~4.4_
  - [x] 5.2 `src/price.ts`에 `createPriceConverter`를 만든다. _요구사항 4.5~4.7_
  - [x] 5.3 예시 테스트(설계서 예시 "about $3.60" 포함). _요구사항 4_ (`test/translate.example.test.ts`, `test/price.example.test.ts`)

- [x] 6. 기억
  - [x] 6.1 `src/history.ts`에 `PastOrder`, `HistoryStore`, `recordOrder`, `reorderLast`, `clearHistory`를 만들고, `orderFromText`가 `reorder` 답에 이력을 쓰게 한다. _요구사항 5_
  - [x] 6.2 예시 테스트. _요구사항 5_ (`test/history.example.test.ts`)

- [x] 7. 속성 기반 테스트 (말로 주문 검사)
  - [x] 7.1 무작위 메뉴와 LLM 답(아무 값, id가 섞인 답, 공격 답)을 만든다. _요구사항 7.2_ (`test/arbitraries.ts`, 판정은 `test/oracle.ts`)
  - [x] 7.2 A1~A4를 쓴다. _요구사항 7.3_ (`test/safety.property.test.ts`)
  - [x] 7.3 A5~A9를 쓴다. _요구사항 7.3_ (`test/grounding.property.test.ts`)
  - [x] 7.4 버그를 일부러 넣어 테스트가 잡는지 확인한다. _요구사항 7.4_ (버그 10가지: 거름의 `addItem` 검사 제거, 품절 후보 허용, `max` 검사 제거, 지어낸 id를 `notOnMenu`에 되돌려 줌, 후보 상한 5, 거름이 LLM 객체를 그대로 내보냄, 번역이 분류 id를 바꿈, 빈 알레르기를 답함, 이력 상한 무시, 환율의 통화 검사 제거. 처음에 거름의 `addItem` 검사 제거가 살아남아 "담기 필드를 갖춘 `checkout`" 예시와 속성을 더했고, 그 뒤 10가지 모두 테스트가 실패했다.)

- [x] 8. 마무리
  - [x] 8.1 `src/index.ts`에서 공개 API를 내보낸다.
  - [x] 8.2 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (assistant 63개 테스트, 속성 11개 각 300번)

## 구현하지 않은 것 (답이 필요한 열린 질문)
- 실제 LLM 어댑터, 프롬프트 글, `.env` 키(질문 1, 3). 지금은 가짜 LLM만 있다.
- 음성 인식(질문 7, `apps/phone`).
- 후보와 되물음을 키오스크 화면에도 보이는 것, 담기 전 "담을까요?" 확인(질문 8).
- `addItem` 말고의 intent(질문 2).
- 이력 저장소 구현(질문 6, `apps/phone`). 이 패키지는 인터페이스만 둔다.


- [x] 9. kiosk-runtime 단계의 사용자 답
  - [x] 9.1 수량 상한 20, 대체 LLM(`src/keyword.ts`), 실제 LLM에 보낼 글(`buildPrompt`), 두 화면 물음(`promptFor`, `src/prompt.ts`).
  - [x] 9.2 예시 테스트(`test/answers.example.test.ts`)와 대체 LLM 속성(`test/keyword.property.test.ts`, 300번: 어떤 문장이든 안전한 addItem과 메뉴의 보기만).
  - [x] 9.3 버그를 넣어 확인: 수량 상한 제거.
  - [x] 9.4 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (71개 테스트)
