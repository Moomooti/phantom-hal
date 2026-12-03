# porter 설계

## 파일
```
packages/porter/src/
  read.ts       parseCsv, readVendor → { tables, standardMenus, skipped }
  mapping.ts    draftMapping(data) → MappingDraft (표 역할, fields, i18n, values, unmapped, missing)
  build.ts      buildMenu(data, mapping) → { menu, validation, defaults }
  templates.ts  만들 파일의 틀(POS 흉내내기, 어댑터 뼈대, pct.ts, package.json, tsconfig, README)
  generate.ts   generatePort(vendorDir, { out, force, skipPct, pct }) → PortResult
  cli.ts        pnpm porter
packages/pct/src/
  types.ts      PctTarget { name, create() → { port, pos: PosProbe } }, PosProbe, 결과 타입
  rig.ts        Rig: 포트 + session-sync 주인 + 두 화면 클라이언트(kiosk-runtime과 같은 호출 규칙), 네트워크 큐
  cart.ts       메뉴와 상관없는 씨앗 → 그 포트의 메뉴에 맞는 장바구니·선택·결제 수단
  rules.ts      PCT 9개(규칙마다 fast-check 무작위 입력, 실행마다 새 포트)
  run.ts        runPct(target, { numRuns=300, only }), formatReport → "HAL Ready: n/9"
  load.ts       loadTarget(<포트 폴더>) → 폴더의 pct.ts
  cli.ts        pnpm pct <포트 폴더>
```

## 포트 폴더 규칙
```
ports/<이름>/
  src/index.ts   어댑터: Port를 만든다. protocol만 import한다.
  pct.ts         export const pctTarget: PctTarget — 어댑터 + POS 흉내내기(PosProbe)
  (porter가 만들면) mapping.json, menu.draft.json, src/posMock.ts, README.md
```
`ports/cafe`는 사람이(이번 단계에서) 쓴 어댑터이고, POS 흉내내기로 `kiosks/cafe`의 가상 POS를 쓴다. **[안]**

## PCT 9개를 어느 포트에나
| # | 검사(실행마다 새 포트·새 POS) | POS 쪽 확인 |
|---|---|---|
| 1 | 무작위 품절 바꾸기 뒤 `getMenu`가 `validateMenu`를 통과 | |
| 2 | ui-shell 항목 화면의 "담기" 버튼이 내보낸 intent로 담고, 두 번 확인 뒤 결제 성공 | POS 주문의 항목·옵션·수량 = 화면 장바구니 |
| 3 | 무작위 장바구니의 `priceCart` | POS 합계 = 포트 합계 |
| 4 | POS에서 품절 | 두 화면 클라이언트가 `menuChanged`를 받음 |
| 5 | 담기 뒤 결제 전 단계(확인 전, 장바구니 확인, 금액 확인, 결제 실패, 시간 초과)에서 끝냄 | POS 주문이 늘지 않음 |
| 6 | 무작위 재접속·두 번째 폰 | 두 번째 폰만 `busy`, 자리 그대로 |
| 7 | 두 화면의 무작위 intent | `startPayment`마다 앞에 checkout·confirm(cart)·confirm(amount), 확인 뒤 장바구니 변경 없음 |
| 8 | 무작위 상태에서 ko/en으로 ui-shell을 그림(키오스크·폰) | 글을 지운 화면(id, 금액, 조작)이 같음 |
| 9 | 메시지 큐(순서 뒤바뀜, 중복)와 두 화면 동시 입력 | 다 전한 뒤 두 화면과 주인의 상태가 같음 |

- 결과: 규칙마다 본문이 끝까지 실행된 횟수(300)와 실패 이유(fast-check 반례와 원인). 포트 함수가 예외를 던지면 그 규칙이 실패다.
- 검사 자체의 검사: 기준 포트는 9/9, 규칙을 하나씩 어긴 포트는 그 규칙에서 실패한다(pct 테스트).
