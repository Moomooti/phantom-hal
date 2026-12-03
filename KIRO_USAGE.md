# Kiro를 어떻게 썼나

설계서(`design.md`) "Kiro 활용"의 계획에 맞춰 무엇을 어디에 썼는지 정리했다. 표준은 Spec, 이식은 포트 생성기와 훅, 검증은 속성 기반 테스트(PCT)가 맡는다.

## Spec (`.kiro/specs/`)
모듈마다 requirements → design → tasks 순서로 쓰고, tasks를 끝까지 구현했다. 설계서에 없는 결정은 각 Spec의 "결정 기록"에 남기고 **[설계서 보완]**(설계서를 넘어섬), **[안]**(구현 방식), **[임시]**(임시 숫자), **[범위 축소]**로 표시했다. 답이 필요한 것은 "열린 질문"에 남겨 사용자에게 물었다. 설계서 원문은 고치지 않고 끝 절 "Spec 단계에서 바뀐 것"에만 덧붙였다.

| Spec | 다루는 것 |
|---|---|
| `protocol` | 세션 층 메시지 7개, intent 10가지, 세션 상태, 포트 층 함수 6개, 표준 메뉴와 검증(PCT 1번) |
| `session-sync` | 상태의 주인, 버전과 지난 intent 버리기, 두 번 확인, 연결 확인, 재연결, 시간 초과, 금액, 메뉴 버전 |
| `ui-shell` | 공통 화면(뷰 모델 + React), 모드 4개, 키오스크 화면 안전, 언어별 이름 |
| `assistant` | AI 도우미: 말로 주문, 메뉴 설명, 번역·환산, 이력, 넘지 않는 선 |
| `kiosk-runtime` | 키오스크 엔진, 중계 서버, 폰 앱(세 앱을 한 Spec으로) |
| `porter` | 포트 생성기(자료 읽기·뼈대·검사)와 PCT를 어느 포트에나 돌리는 검사 모음 |

## Steering (`.kiro/steering/`)
| 파일 | 내용 |
|---|---|
| `product.md` | 무엇을 왜 만드는지, 사용자, 사용 흐름, 근거 |
| `tech.md` | 도구, 패키지 책임, 프로토콜, PCT 9개, 실행 명령 |
| `structure.md` | 폴더 구조와 의존 규칙(실행 중 패키지는 protocol만 import) |
| `safety.md` | 금액은 키오스크가, 두 번 확인, 키오스크 화면에 개인정보 금지, 중계 서버는 저장 안 함, 도우미가 넘지 않는 선 |
| `wipi-glossary.md` | WIPI와 키오스크 HAL 용어 대응 |
| `scan-secrets.md` | 수동 포함(`inclusion: manual`). 훅 ④ 민감 정보 검사의 절차 |

Spec을 고칠 때마다 steering과 맞는지 함께 맞췄다(예: intent가 늘면 `tech.md`, `wipi-glossary.md`도 고침).

## Hook (`.kiro/hooks/`)
| 훅 | 파일 | 언제 | 하는 일 |
|---|---|---|---|
| ① 포트 생성 | `port-from-vendors.json` | `vendors/` 아래 파일 추가(`PostFileCreate`)·저장(`PostFileSave`) | 에이전트가 `pnpm porter`로 매핑 초안·POS 흉내내기·어댑터 뼈대를 만들고, 어댑터 코드를 작성하고, `pnpm pct`로 9개를 통과할 때까지 고친다. 설치(가게 목록에 연결)는 사람 승인 뒤에만 한다. |
| ② protocol 재검사 | `protocol-recheck.json` | `packages/protocol` 아래 파일 저장 | `pnpm recheck` = `pnpm pct:all`(모든 포트 PCT) + 전체 테스트. 결과가 에이전트에게 넘어가 요약된다. |
| ④ 민감 정보 검사 | `.kiro/steering/scan-secrets.md` | 수동(채팅에서 불러 씀) | `pnpm scan:secrets`로 저장소와 로그의 카드번호·전화번호·주민등록번호·API 키·개인 키 패턴을 찾아 가린 값으로 보고한다. |
| ③ 화면 스냅샷 | 없음 | | **[범위 축소]** ui-shell이 바뀌면 두 크기로 화면 스냅샷을 비교하는 훅은 하지 않았다. 대신 ui-shell의 속성 기반 테스트(U1~U8)가 두 배치의 구조를 비교한다. |

- **훅 ①을 실제로 돌렸다.** `vendors/burger`(CSV 3개)로 `pnpm porter`가 뼈대를 만들었을 때 PCT는 2/9였다(뼈대는 `getMenu`만 채움). 어댑터를 작성한 뒤 `pnpm pct ports/burger` → **HAL Ready: 9/9**(규칙마다 300번). 사람 승인 뒤 `apps/kiosk-runtime/src/stores.ts`에 연결해 `?store=burger`로 버거 키오스크가 뜬다.
- Kiro v1 훅 형식에는 수동 트리거가 없어 ④를 수동 포함 Steering으로 두었다. 또 파일 트리거는 에이전트가 바꾼 파일에만 반응한다(편집기에서 사람이 저장한 것은 아님).
- 훅 ②는 셸에 상관없이 돌도록 명령을 루트 스크립트 하나(`pnpm -s recheck`)로 두었다.

## MCP
| 서버 | 상태 | 쓴 곳 |
|---|---|---|
| Context7 (최신 라이브러리 문서) | 연결됨. `.kiro/settings/mcp.json`(아래). | Vite 설정 불러오기 방식. 아래 "Context7로 확인한 것" |
| Playwright (브라우저 자동화로 두 화면 테스트) | **[범위 축소]** | 대신 Node 끝에서 끝 테스트(실제 relay + 키오스크 엔진 + 폰 컨트롤러)와 PCT 9번(무작위 동시 입력 뒤 두 화면 상태가 같음)으로 확인했다. |

`.kiro/settings/mcp.json`:
```json
{
  "mcpServers": {
    "context7": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

### Context7로 확인한 것
- **문제:** `apps/phone/vite.config.ts`가 워크스페이스의 TypeScript 패키지(`packages/assistant`, LLM 서버 미들웨어가 `buildPrompt`를 씀)를 import한다. 기본 불러오기로는 `Cannot find module '.../assistant/src/llm'`로 설정을 읽지 못했다.
- **조회:** Context7 MCP의 `resolve-library-id`("Vite")로 `/vitejs/vite`를 골랐다. 이어서 `query-docs`로 `--configLoader`의 `bundle`, `runner`, `native` 차이를 물었다. 버전은 프로젝트에 맞춰 7을 지정했고, Context7은 v7.3.5 문서를 돌려주었다(설치된 것은 7.3.8).
- **문서가 말한 것:**
  - 기본 `bundle`은 esbuild로 설정을 임시 파일 하나로 묶는다. 이 방식은 "모노레포에서 TypeScript 파일을 import할 때 문제가 될 수 있다"고 적혀 있다.
  - `runner`(실험 기능)는 모듈 러너로 파일을 그때그때 바꾸어 읽는다. 설정 파일 안의 CJS는 지원하지 않는다.
  - `native`(실험 기능)는 런타임이 직접 읽는다. 설정이 import한 모듈이 바뀌어도 서버가 다시 시작되지 않는다. 그리고 `vite dev`에만 있다.
  - `vite build`와 `vite preview`도 `--configLoader runner`를 받는다.
- **반영:** `apps/phone`의 `dev`, `build`, `preview`, `test` 스크립트를 모두 `--configLoader runner`로 두었다. 확장자 없는 import와 개발 서버 자동 재시작이 필요해 `native`는 쓰지 않았다. 설정 파일은 ESM이라 `runner`의 CJS 제약에 걸리지 않는다.
- **이전 기록 정정:** 이전 판에서는 MCP 연결 전이라 Context7 공개 문서 주소로 조회한 것을 적었다. 이번에는 MCP 도구로 다시 조회해 위 내용을 확인했다.

## 속성 기반 테스트 (fast-check, 규칙마다 300번)
설계서: "PCT 9개 + 말로 주문 검사". 모든 속성은 본문이 끝까지 실행된 횟수가 300인지 세어 확인한다. 테스트가 실제로 버그를 잡는지 구현에 일부러 버그를 넣어(돌연변이) 확인했다.

| 어디 | 무엇 |
|---|---|
| `packages/pct` | **PCT 9개**를 어느 포트에나: 메뉴 형식, 화면 장바구니 = POS 주문, 포트 합계 = POS 합계, 품절 알림이 두 화면에, 결제 전에 끊겨도 주문 없음, 폰 하나, 확인 없이 결제 없음, 언어를 바꿔도 id·금액 그대로, 무작위 동시 입력 뒤 두 화면 같음. 기준 포트는 9/9, 규칙을 어긴 포트 5종은 그 규칙에서 실패함을 시험한다. |
| `ports/cafe`, `ports/burger` | 각 포트의 `pnpm test`가 PCT 9/9를 확인한다. |
| `packages/protocol` | 표준 메뉴 검증 규칙(PCT 1번) |
| `packages/session-sync` | 버전, 지난 intent, 두 번 확인, 연결 확인, 재연결, 시간 초과, 금액, 네트워크 모형(지연·순서 뒤바뀜·중복·손실)에서 두 화면 수렴(PCT 9번) |
| `packages/ui-shell` | 틀, 키오스크에 모드 이름 없음·가림, 금액은 포트 값만, 결제 단계의 intent, 언어를 바꿔도 id·금액·intent 그대로(PCT 8번) |
| `packages/assistant` | **말로 주문 검사**: LLM이 무엇을 돌려주든 결과 intent는 메뉴 id만 쓰는 `addItem`이고 결제·금액 intent가 없음, 메뉴 설명은 메뉴 값 그대로, 번역해도 id·가격 그대로 |
| `apps/kiosk-runtime` | 무작위 조작(입력, 끊김, 시간, 결제, 품절) 뒤 폰과 키오스크 화면이 같고, 끝나면 아무것도 남지 않음 |

## 범위 축소 목록
| 항목 | 대신 한 것 |
|---|---|
| 훅 ③ 화면 스냅샷 비교 | ui-shell 속성 기반 테스트 |
| Playwright MCP·두 화면 브라우저 테스트 | Node 끝에서 끝 테스트, PCT 9번 |
| 영화관 키오스크(좌석 API, 선택 기능) | 카페와 버거만 |
| porter의 DB 스키마·API 문서 읽기 | CSV·JSON만 읽음. API 문서가 없어 POS 흉내내기는 일반형 |
| porter 안에서 AI가 어댑터 작성 | 훅 ①의 에이전트가 작성 |
| 실제 결제 연동(설계서의 해커톤 범위) | 가상 결제 포트로 성공·실패 재현 |
