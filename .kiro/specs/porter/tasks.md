# porter·pct 구현 작업

- [x] 1. packages/pct: PCT 9개를 어느 포트에나
  - [x] 1.1 `PctTarget`·`PosProbe` 규칙, `Rig`(검사용 화면 엔진), 메뉴와 상관없는 씨앗.
  - [x] 1.2 규칙 9개(규칙마다 300번), `runPct`, `formatReport`("HAL Ready: n/9"), `pnpm pct <포트 폴더>`.
  - [x] 1.3 테스트: 기준 포트 9/9(300번씩), 규칙을 어긴 포트 5종(id 중복, 수량 바꿈, 합계 다름, 품절 안 알림, 결제 전 주문)이 그 규칙에서 실패, 예외를 던지는 뼈대의 실패 이유가 보고됨.
- [x] 2. kiosks/cafe와 ports/cafe
  - [x] 2.1 카페 메뉴 JSON(영어 i18n), 가상 카페 POS(금액, 가상 결제, 주문, 품절·가격 알림, 데모 조절).
  - [x] 2.2 카페 포트 어댑터와 `pct.ts`. `pnpm pct ports/cafe` → HAL Ready: 9/9(테스트로 고정).
  - [x] 2.3 kiosk-runtime이 카페 POS + 카페 포트로 뜬다(데모 조절판도 카페 POS로).
- [x] 3. packages/porter
  - [x] 3.1 자료 읽기(CSV, JSON), 매핑 초안, 메뉴 초안과 검증.
  - [x] 3.2 POS 흉내내기·어댑터 뼈대·pct.ts·README 만들기, 마지막에 PCT.
  - [x] 3.3 `pnpm porter <자료 폴더>`. 이미 있는 포트는 `--force` 없이 덮어쓰지 않는다.
  - [x] 3.4 테스트: 버거 자료의 매핑·메뉴 초안, 임시 폴더의 뼈대와 PCT(9/9 아님), 카페 JSON은 그대로.
- [x] 4. vendors/burger: 버거 POS 자료(CSV 3개와 설명). 포트는 만들지 않는다.
- [x] 5. 문서와 전체 검사.

- [x] 6. 훅과 버거 포트
  - [x] 6.1 훅 ①(`.kiro/hooks/port-from-vendors.json`), 훅 ②(`protocol-recheck.json`, `pnpm recheck`), 훅 ④(수동 포함 Steering `scan-secrets.md`, `packages/secret-scan`).
  - [x] 6.2 훅 ①을 vendors/burger로 실행: porter 뼈대 2/9 → 어댑터 작성 → `pnpm pct ports/burger` 9/9. kiosk-runtime `?store=burger`.
  - [x] 6.3 porter가 만드는 포트에 `pnpm test`(PCT 9/9 확인)와 `./pos` 내보내기, jsx 설정을 더했다.

## 하지 않은 것
- porter 안에서 AI가 어댑터를 작성하는 것(훅 ①의 에이전트가 한다).
- 영화관 키오스크(사용자 결정, [범위 축소]).
