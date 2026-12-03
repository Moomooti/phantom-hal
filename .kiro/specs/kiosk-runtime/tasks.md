# kiosk-runtime 구현 작업

요구사항과 설계는 같은 폴더의 `requirements.md`, `design.md`를 따른다. 작업마다 `pnpm typecheck`와 `pnpm test`가 통과하면 체크했다.

- [x] 1. 앞 단계 반영(사용자 답)
  - [x] 1.1 protocol: `assistantPrompt`, `setAssistantPrompt`, `retryPricing`, `pricingError`, `menuVersion`, `join.qrCode`, 상한 값. _protocol 결정 24~28_ (77개 테스트)
  - [x] 1.2 session-sync: 위 intent와 필드 처리, `pricingFailed`, 수량 상한, 클라이언트 메뉴 버전, 모양 검사, `updateMenu` 내보내기. (230개 테스트)
  - [x] 1.3 ui-shell: 도우미 물음(두 화면), 금액 실패와 다시 시도, 수량 상한, 영어 문구. (122개 테스트)
  - [x] 1.4 assistant: 수량 상한, 대체 LLM, 실제 LLM에 보낼 글, 두 화면 물음 만들기. (71개 테스트)
- [x] 2. relay
  - [x] 2.1 틀 타입과 검사(`src/frames.ts`, 브라우저용 `@phantom-hal/relay/frames`), `createRelay`. _요구사항 2_
  - [x] 2.2 테스트(실제 ws, 8개). _요구사항 2, 6.1_
- [x] 3. 키오스크 엔진과 가상 포트
  - [x] 3.1 가상 결제 포트와 하루카페 메뉴, 데모 조절. _요구사항 4_
  - [x] 3.2 `KioskEngine`(세션, 금액, 결제, 시간, 정리). _요구사항 3_
  - [x] 3.3 테스트(가짜 시계·링크, 18개). _요구사항 3, 4, 6.1_
- [x] 4. 폰 컨트롤러
  - [x] 4.1 `PhoneController`, 이력 저장소, 환율 표, LLM 고르기. 같은 버전 기준으로 여러 intent를 보내면 뒤의 것이 버려지므로 하나씩 보내고, 버려졌으면(같은 버전의 state가 다시 옴) 한 번 다시 보낸다. _요구사항 5_
  - [x] 4.2 LLM 서버 미들웨어(`server/llmProxy.ts`). _요구사항 5.5_
  - [x] 4.3 테스트(17개). _요구사항 5, 6.1_
- [x] 5. 화면
  - [x] 5.1 키오스크 `App`(시작 화면과 QR, UiShell, 데모 조절판), WebSocket 링크(다시 붙기). _요구사항 3.2_
  - [x] 5.2 폰 `App`(첫 화면, UiShell, 음성 인식·글 입력, "담을까요?"), WebSocket 링크. _요구사항 5_
  - [x] 5.3 `vite build`가 두 앱 모두 통과한다. 키오스크 묶음에 `ws` 서버가, 폰 묶음에 LLM 주소와 키 이름이 없음을 확인했다.
- [x] 6. 끝에서 끝과 속성
  - [x] 6.1 Node 끝에서 끝 테스트(relay + 엔진 + 폰, 3개). _요구사항 6.2_
  - [x] 6.2 속성 기반 테스트(300번): 무작위 조작 뒤 폰과 키오스크 화면의 상태가 같고, 끝나면 남는 것이 없다. _요구사항 6.3_
  - [x] 6.3 버그를 넣어 확인(12가지): 금액 제한 시간, 결제 중 "처음으로", QR 판정, 받지 않은 연결의 intent, relay의 폰 하나, "담을까요?" 모드, 버려진 intent 다시 보내기, 도우미 물음 폰 전용, 메뉴 버전, `retryPricing` 조건, 키오스크의 보기 누르기, 수량 상한. 처음에 "받지 않은 연결의 intent"가 살아남아 테스트를 더했고, 그 뒤 모두 잡혔다.
- [x] 7. 마무리
  - [x] 7.1 문서(앞 단계 Spec, steering, design.md 끝 절) 갱신.
  - [x] 7.2 `pnpm -r typecheck`, `pnpm test` 통과.

- [x] 8. pct·porter 단계의 사용자 답
  - [x] 8.1 protocol `i18n`(항목)과 `AssistantPrompt.base`, session-sync의 `base` 검사·키오스크 addItem/navigate의 물음 지우기·`addItemFromChoice`, ui-shell의 언어별 이름과 키오스크 보기 버튼, assistant의 메뉴 순서 후보·말끝 맞추기·`base`.
  - [x] 8.2 `KioskEngine.assistantChoice`, 폰이 키오스크에서 풀린 물음을 알아채고 다음으로 넘어감.
  - [x] 8.3 키오스크가 카페 POS + 카페 포트로 뜬다(`test/cafe.test.ts`).
  - [x] 8.4 버그를 넣어 확인: 키오스크 addItem의 물음 지우기 제거, 말끝 맞추기 제거, 키오스크 보기 버튼 막기. 모두 테스트가 실패했다.

- [x] 9. 실제 키오스크 데모 (요구사항 7~11)
  - [x] 9.1 원래 화면: `CafeVendorUi`(+`vendor.css`), `BurgerVendorUi`(처음 `ports/burger/vendor/`, 마무리 단계에서 `kiosks/burger`로 옮김), 두 POS의 가상 카드 리더기, 버거 `charge`를 비동기로. _요구사항 7, 10.2_
  - [x] 9.2 엔진 `screen`과 기록(`log`), 앱의 원래 화면 ↔ HAL 화면 전환, 배지, 글리치 연출(움직임 줄이기 존중). _요구사항 8, 9.3~9.4_
  - [x] 9.3 HAL 인스펙터(H 키, `?inspector=1`). _요구사항 9_
  - [x] 9.4 키오스크 몸체(NFC 자리, 카드 리더기, 영수증, `?frame=0`). _요구사항 10_
  - [x] 9.5 테스트: 엔진 `test/screen.test.ts`(10개, 속성 300번 포함), 앱 `test/app.test.tsx`(10개), 카페 `test/vendorUi.test.tsx`(5개), 버거 `test/vendorUi.test.tsx`(4개). _요구사항 11_
  - [x] 9.6 문서: 이 Spec, design.md 끝 절, README.
- [x] 10. 마무리 단계
  - [x] 10.1 `kiosks/burger` 패키지로 버거 원래 화면 옮김, `ports/burger`는 어댑터·POS 흉내내기만(PCT 9/9).
  - [x] 10.2 원래 화면 `onCartChange`와 HAL 전환 때 버린 주문 안내(앱 테스트 4개).
  - [x] 10.3 ui-shell: 처음 메뉴 화면의 첫 분류, 알레르기 이름표(테스트 2개, 기존 예시 테스트를 새 동작에 맞춤).
  - [x] 10.4 버거 배지 위치.
- [x] 11. 체험 페이지 (요구사항 12)
  - [x] 11.1 `apps/demo`: 브라우저 안 relay, 키오스크 | 폰 배치, 위 막대와 안내 3줄.
  - [x] 11.2 키오스크 `App`의 끼워 넣기 속성(`inspectorOpen`, `onToggleInspector`, `reserve`, `badgeQr`), 폰 `App`의 `textOnly`, 두 앱 패키지의 `exports`.
  - [x] 11.3 테스트 11개, GitHub Actions Pages 배포.
- [x] 12. 진짜 폰 체험 (요구사항 13)
  - [x] 12.1 relay: HTTP 서버, `/health`, 허용 Origin, 살피기, `render.yaml`.
  - [x] 12.2 키오스크 링크 상태·깨우기, 엔진 `relay`, 배지 안내, 탭마다 다른 키오스크 id.
  - [x] 12.3 폰 음성 인식(보안 컨텍스트, 실패 시 글 입력), 정적 호스팅의 대체 LLM.
  - [x] 12.4 Pages에 키오스크·폰 페이지, 체험 페이지의 링크, README의 세 주소와 Render 방법.
## 하지 않은 것
- Playwright 두 화면 테스트(열린 질문 3). Node 끝에서 끝 테스트로 대신했다.
- 실제 결제 연동, 실제 POS 포트(해커톤 범위 밖).
