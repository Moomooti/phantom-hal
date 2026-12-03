# 포트: burger (초안)

porter가 `vendors/burger`의 자료로 만든 초안이다. 사람 승인 없이 배포하지 않는다(설계서: 사람이 승인하는 포트).

| 파일 | 내용 |
|---|---|
| `mapping.json` | 매핑 초안: 제조사 열 → 표준 메뉴 필드. 맞추지 못한 열(`unmapped`)과 빠진 필드(`missing`)를 확인한다. |
| `menu.draft.json` | 매핑으로 만든 표준 메뉴 초안 |
| `src/posMock.ts` | POS 흉내내기. PCT가 이것에 대고 돈다. |
| `src/index.ts` | 어댑터 뼈대. getMenu만 채웠고 나머지는 TODO(다음 단계의 Kiro 훅) |
| `pct.ts` | PCT 대상 |

## porter 요약
- 자료: menu.csv(8줄), options.csv(17줄), store.csv(1줄)
- 표의 역할: 항목 menu.csv, 옵션 options.csv, 가게 store.csv
- 맞춘 필드 21개, 언어 열 5개, 맞추지 못한 열 0개
- 메뉴 초안: 분류 3, 항목 8, 옵션 그룹 8
- 표준 메뉴 검증(PCT 1번 규칙): 통과
- 표준 메뉴에 자리가 없어 쓰지 않은 언어 열: menu.csv:CAT_NM_EN, options.csv:OPT_GRP_NM_EN, options.csv:OPT_NM_EN
- PCT: HAL Ready 2/9

다시 검사: `pnpm pct ports/burger`
