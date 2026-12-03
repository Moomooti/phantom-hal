# session-sync 구현 작업

요구사항과 설계는 같은 폴더의 `requirements.md`, `design.md`를 따른다. 작업마다 `pnpm typecheck`와 `pnpm test`가 통과하면 체크했다. 열린 질문 H, I는 `requirements.md` 하단에 있고 구현을 막지 않는다.

- [x] 1. 패키지 뼈대
  - [x] 1.1 `packages/session-sync`에 `package.json`(의존성은 `@phantom-hal/protocol`의 `workspace:*` 하나), `tsconfig.json`, `src/index.ts`를 만든다. _요구사항 1_
  - [x] 1.2 vitest, fast-check, typescript, `@types/node`를 개발 의존성으로 설정하고, `test` 스크립트를 `vitest run --passWithNoTests`로 둔다. _요구사항 1_
  - [x] 1.3 의존성 검사 테스트: `@phantom-hal/protocol`과 같은 패키지 안의 파일 말고는 import하지 않고, 런타임 의존성이 `@phantom-hal/protocol` 하나뿐인지 확인한다. 검사기가 다른 패키지 import를 실제로 잡는지도 샘플로 확인한다. _요구사항 1.1, 1.4_ (`test/independence.test.ts`)

- [x] 2. 클라이언트
  - [x] 2.1 `createClient`, `receive`, `createIntent`, `createJoin`을 `src/client.ts`에 만든다. 높은 버전의 `welcome`·`state`만 받아들이고, `welcome`의 토큰을 받아 두며, `end`는 상태를 비우고 이후 메시지를 무시한다. _요구사항 7_
  - [x] 2.2 예시 테스트와 속성 S10(낮은 버전과 중복에 멱등, 순서가 달라도 같은 결과)을 쓴다. _요구사항 7.2, 12_ (`test/client.test.ts`)

- [x] 3. 주인의 기본 처리
  - [x] 3.1 `openSession`과 초기 상태를 만든다. NFC는 확인 대기와 4자리 코드, QR과 쉬운 화면은 확인됨으로 시작한다. _요구사항 2.3, 4.1_
  - [x] 3.2 `src/transitions.ts`에 intent 종류별 상태 변화를 만든다: `navigate`, `addItem`, `changeOption`, `setQuantity`(0이면 줄을 뺌), `setOrderType`. 값 검사를 포함한다. _요구사항 2.7, 2.8_
  - [x] 3.3 `receiveIntent`의 판정(폐기 사유, 지난·미래 버전 폐기와 최신 state 재전송, 반영과 버전 +1)을 만든다. _요구사항 2.2~2.6_
  - [x] 3.4 `endSession`을 만든다. 끝나면 `end`를 보내고 세션을 `null`로 돌려준다. _요구사항 10_
  - [x] 3.5 설계서 장면의 예시 테스트와 속성 S1, S2, S3, S12, S13을 쓴다. _요구사항 12_ (`test/owner.example.test.ts`, `test/owner.property.test.ts`)

- [x] 4. 결제 단계
  - [x] 4.1 `checkout`과 `confirm`의 전이, `enteredPaying`, `applyPaymentResult`를 만든다. _요구사항 3.1~3.4, 3.9, 3.10_
  - [x] 4.2 확인 뒤 장바구니 변경 시 `confirmCart`로 되돌리기, 확인 단계에서 장바구니가 비면 결제 전 단계로 되돌리기, 결제 화면에서 `navigate`하면 결제 전 단계로 되돌리기, 결제 중 장바구니 intent 폐기, `done` 뒤 모든 intent 폐기를 만든다. _요구사항 3.5~3.8, 3.11_
  - [x] 4.3 속성 S4, S5를 쓴다. 안내된 앞부분으로 `paying`, `done`, `failed`에 실제로 닿는지도 확인한다. _요구사항 12_
  - [x] 4.4 `failed` 뒤 재시도: `checkout`을 받으면 `confirmAmount`로 돌아가 금액을 다시 확인한다(장바구니 확인은 유지, 장바구니가 비면 `invalid`). 재시도를 몇 번이든 할 수 있고, 속성 S5가 `failed` → `confirmAmount` 전이를 실제로 거치는지도 확인한다. _요구사항 3.12_ (장바구니 변경과 `confirm`은 폐기한다. 결정 G)

- [x] 5. 연결 확인
  - [x] 5.1 확인 대기 중 intent 폐기(폰과 키오스크 화면 모두)와 `confirmPairing`을 만든다. _요구사항 4_
  - [x] 5.2 속성 S6을 쓴다. _요구사항 12_

- [x] 6. 폰 자리와 재연결
  - [x] 6.1 `phoneJoined`, `phoneLeft`를 만든다. 재접속 토큰이 맞으면 전체 state를 보내고, 아니면 `end`(`busy`)를 `joiner`에게만 보낸다. 폰이 끊겨 있으면 state를 키오스크 화면에만 보낸다. _요구사항 5, 6_
  - [x] 6.2 속성 S7, S8을 쓴다. _요구사항 12_

- [x] 7. 시간 초과
  - [x] 7.1 `tick`을 만든다. 제한 시간 기본값은 3분, 기다리는 시간은 30초(둘 다 임시 값, 설정 가능). 결제 중에는 묻거나 끊지 않는다. 묻는 중 표시(`idlePrompt`)를 상태에 담는다. _요구사항 8_
  - [x] 7.2 intent가 오면 활동으로 치고, 묻는 중이면 묻기를 끝내도록 한다(폐기한 intent도 포함). _요구사항 8.5, 8.6_
  - [x] 7.3 속성 S11과 예시 테스트를 쓴다. _요구사항 8, 12_

- [x] 8. 메뉴 변경과 메시지 모양 검사
  - [x] 8.1 `applyMenuChange`를 만든다. 품절이면 줄을 빼고 `menuChanged`와 `state`를 보내고, 가격 변경은 `menuChanged`만 보내며, 확인 단계 중이면 `confirmCart`로 돌린다. _요구사항 9_
  - [x] 8.2 `parseSessionMessage`를 `src/parse.ts`에 만든다. 정해진 필드만 허용한다. _요구사항 11_
  - [x] 8.3 예시 테스트와 속성 S14를 쓴다. _요구사항 11, 12_ (`test/parse.test.ts`)

- [x] 9. PCT 9번 속성
  - [x] 9.1 `test/simulation.ts`에 네트워크 모형(지연, 순서 뒤바뀜, 중복, 손실, 폰 끊김과 재연결)을 만든다. _요구사항 12_
  - [x] 9.2 속성 S9를 쓴다. 손실 없는 변형, 손실과 재연결이 있는 변형, 두 화면이 같은 버전에서 동시에 여러 번 입력하는 변형을 각각 300번 돌린다. _요구사항 12_ (`test/convergence.property.test.ts`)

- [x] 10. 마무리
  - [x] 10.1 `src/index.ts`에서 공개 API를 내보낸다.
  - [x] 10.2 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (session-sync 174개, protocol 72개 테스트)
  - [x] 10.3 열린 질문 15(중계 서버가 쓰는 것, 모양 검사), 16(`menuChanged`), 17(PCT 5번의 몫)을 반영했다.
  - [x] 10.5 (질문 A~C 뒤) 결제 실패 뒤 재시도, 끝난 세션의 토큰으로 `join`하면 `end`(`expired`), 확인 대기 중 폐기한 intent는 활동이 아님을 반영했다. 클라이언트에 `endReason`을 더했다. 네트워크 모형에서 폰이 끊긴 사이 세션이 끝나도 다시 붙을 때 `expired`를 받아 끝났음을 알게 되었다. (session-sync 183개 테스트)
  - [x] 10.4 속성 기반 테스트가 실제로 버그를 잡는지 확인했다: 구현에 일부러 버그 14가지(지난 버전 폐기 제거, 확인 대기 검사 제거, 클라이언트가 낮은 버전 수락, `confirm` 단계 검사 제거, 성공 없이 `done`, 거부 없이 재접속 수락, 끊긴 폰에 전송, 버전 안 올림, 묻기를 안 지움, 확인 뒤 장바구니 변경이 단계를 안 되돌림, 결제 중 장바구니 변경 허용, 지난 버전 재전송 제거, 결제 중 시간 초과, 모양 검사에서 모르는 필드 허용)를 넣었을 때 모두 테스트가 실패했다.

- [x] 11. ui-shell 질문의 답 반영 (protocol 결정 19~23)
  - [x] 11.1 금액: 장바구니나 주문 방식을 바꾼 반영과 장바구니에 닿은 메뉴 변경이 `pricing`을 지우고 `cartRevision`을 올리며, 장바구니가 비어 있지 않으면 `pricingNeeded`를 돌려준다. `applyPricing`을 만든다(`stale`, `invalid`, 같은 값이면 그대로, 활동 아님). _요구사항 9.3, 13_
  - [x] 11.2 금액 확인: `pricing`이 없거나 수단을 쓸 수 없으면 `invalid`. 받으면 `paymentMethod`를 담고, 결제 전·확인 단계로 돌아가면 지운다. _요구사항 3.2-1, 3.2-2_
  - [x] 11.3 화면 가림: 처음 `cover`는 `lowVision`이면 참. `setCover`는 폰에서 온 것만 받고(키오스크 화면이면 `notAllowed`), 확인 대기 중이면 `pairingPending`. _요구사항 2.6, 9-1_
  - [x] 11.4 `welcome`에 메뉴를 담고, 토큰이 맞는 재접속에도 `welcome`으로 답한다. 클라이언트가 메뉴를 가지고 `menuChanged`를 `updateMenu`로 반영한다. _요구사항 6.2, 7.3-1_
  - [x] 11.5 모양 검사: 세션 상태의 새 필드, `confirm`의 `method`, `setCover`, `welcome.menu`(`imageUrl` 포함). _요구사항 11_
  - [x] 11.6 예시 테스트(`test/owner.pricing.test.ts`)와 속성 S15를 쓰고, 무작위 단계에 금액 계산을 더해 S1~S14와 S9가 새 필드에서도 성립하는지 확인한다. _요구사항 12_
  - [x] 11.7 버그를 넣어 테스트가 잡는지 확인했다: 금액 확인의 `pricing === null` 검사 제거, 키오스크 화면의 `setCover` 허용. 둘 다 테스트가 실패했다.
  - [x] 11.8 `pnpm typecheck`와 `pnpm test`를 통과시킨다. (session-sync 214개 테스트)


- [x] 12. kiosk-runtime 단계의 사용자 답
  - [x] 12.1 `setAssistantPrompt`(폰 전용, 보기 검사, 결제 전만), `retryPricing`, `pricingFailed`, 실패 표시 끄기, 수량 상한, `menuVersion`(주인과 클라이언트), 모양 검사. 
  - [x] 12.2 예시 테스트(`test/owner.answers.test.ts`)와 무작위 단계에 새 intent와 금액 실패를 더했다(S1~S15, S9가 그대로 성립).
  - [x] 12.3 버그를 넣어 확인: 도우미 물음의 폰 전용 검사 제거, 클라이언트의 메뉴 버전 검사 제거, `retryPricing`의 조건 제거.
  - [x] 12.4 `pnpm typecheck`와 `pnpm test`를 통과시킨다.
