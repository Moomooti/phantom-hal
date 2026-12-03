# 폴더 구조와 모듈 규칙

출처: design.md.

## 폴더 구조
```
phantom-hal/
├── .kiro/                   # specs, steering, hooks (gitignore 금지)
├── packages/protocol/       # 표준 프로토콜·메뉴 타입
├── packages/session-sync/   # 세션 상태와 동기화
├── packages/ui-shell/       # 공통 화면 부품 (키오스크·폰이 함께 씀)
├── packages/assistant/      # AI 도우미 (apps/phone이 가져다 씀)
├── packages/porter/         # AI 포트 생성기
├── packages/pct/            # 포트 적합성 검사
├── packages/secret-scan/    # 민감 정보 패턴 검사 (Hook 4, 개발 시점)
├── apps/kiosk-runtime/      # 키오스크 화면 엔진 + 포트 호스트
├── apps/phone/              # 폰 앱 (모바일 웹) + AI 도우미
├── apps/relay/              # 중계 서버
├── apps/demo/               # 체험 페이지 (키오스크 | 폰을 한 화면에, GitHub Pages)
├── kiosks/cafe/             # 데모용 가상 키오스크(원래 화면)와 가상 POS
├── kiosks/burger/           # 데모용 버거 키오스크의 원래 화면 (POS 흉내내기는 ports/burger, 자료는 vendors/burger, 영화관은 범위 축소)
├── vendors/                 # POS 자료 넣는 곳 (훅 트리거)
├── ports/                   # 검사를 통과한 포트
└── LICENSE                  # MIT
```
- `.kiro/`는 제출 조건상 저장소 루트에 있어야 하고 gitignore에 넣지 않는다.
- `vendors/`에 파일이 들어오면 포트 생성 훅이 돈다.
- `ports/`에는 검사를 통과한 포트만 둔다.

## 의존 규칙
앱은 패키지를 쓴다. 실행 중에 도는 패키지(ui-shell, session-sync, assistant, 포트)는 **protocol만 import**한다. 이 패키지들은 서로 직접 부르지 않는다. 그래서 포트를 바꿔도 화면과 동기화는 영향을 받지 않는다. **porter와 pct만 예외**로 다른 패키지를 불러 검사한다.

| 모듈 | 쓰는 모듈 |
|---|---|
| packages/protocol | 없음 |
| packages/ui-shell | protocol |
| packages/session-sync | protocol |
| packages/assistant | protocol |
| ports/<POS> | protocol |
| apps/phone | ui-shell, session-sync, assistant |
| apps/relay | session-sync |
| apps/kiosk-runtime | ui-shell, session-sync, ports (데모 POS는 kiosks/) |
| apps/demo | kiosk-runtime, phone, relay(frames), assistant (체험 페이지. 앱을 가져다 한 페이지에 놓는 유일한 앱) |
| packages/porter | protocol, pct |
| packages/pct | protocol, ui-shell, session-sync |

## 작업 시 주의
- 새 import를 추가하기 전에 위 표에서 허용되는지 확인한다. 실행 중 패키지가 protocol 외 패키지를 import하면 규칙 위반이다.
- 가게마다 다른 코드는 `ports/<POS>`에만 둔다. ui-shell, session-sync, 중계 서버는 모든 가게에서 같아야 한다.
- 화면 코드는 ui-shell에 한 번만 만든다. 화면 크기에 따라 배치만 달라진다.
- 중계 서버는 주문과 카드 정보를 저장하지 않는다.
