# kiosk-runtime 요구사항 (초안: 열린 질문만 있음)

이 Spec은 아직 쓰지 않았다. 다른 Spec에서 넘어온 열린 질문을 잃지 않으려고 먼저 모아 둔다. 요구사항, 설계, 작업은 Spec을 쓸 때 채운다.

`apps/kiosk-runtime`은 화면 엔진, 상태의 주인, 포트 불러오기, 결제 모듈 호출을 맡는다(design.md "모듈 설계도").

## 열린 질문

### protocol Spec에서 옮겨 온 질문 (결정 12에서 나옴)
J. 폰 간편결제에서 결제 요청(폰이 간편결제 창을 띄우는 데 필요한 내용)을 폰에 어떻게 넘길지. 포트 `startPayment`가 결제가 끝난 뒤의 결과(`PaymentOutcome`)만 돌려주므로, 결제가 끝나기 전에 폰에 요청을 보내는 길이 포트 층 함수 6개와 세션 메시지 7개 어디에도 없다. 해커톤 범위는 가상 결제이므로 급하지 않다.

K. 결제 성공 뒤 `submitOrder`가 실패할 때의 처리, 그리고 카드 단말기를 기다리는 중에 세션이 끝날 때의 처리. 오류 표현이 설계서에 없다. 돈이 이미 나갔는데 주문이 POS에 없는 경우를 어떻게 다룰지 정해야 한다.

### session-sync Spec에서 옮겨 온 질문
M. `done` 뒤 `end`(`completed`)를 언제 보낼지. 두 화면에 주문번호를 얼마나 보여 준 뒤 키오스크가 원래 화면으로 돌아가는지. session-sync는 `endSession(session, 'completed')`를 제공할 뿐이고 시점은 정하지 않는다. `done` 뒤에는 session-sync가 모든 intent를 폐기한다.
N. session-sync의 `enteredPaying` 신호를 받고 포트 `startPayment`를 부르는 순서, 결과에 따라 `applyPaymentResult`, `submitOrder`, `paymentResult` 메시지를 보내는 순서. 설계서와 결정 12에 흐름은 있으나 호출 순서(결과 반영 먼저인지 `submitOrder` 먼저인지)는 정해지지 않았다.
O. 세션을 열 때 필요한 값의 출처: 4자리 코드, 재접속 토큰, 포트의 메뉴. session-sync는 이 값들을 만들지 않고 호출하는 쪽에서 받는다(생성 방법과 안전한 난수는 kiosk-runtime이 정한다). **처음 주문 방식(`orderType`)의 기본값**도 여기서 정한다. session-sync의 `openSession`은 `orderType`을 필수로 받고 기본값을 두지 않는다. 가게가 지원하지 않는 방식(`capabilities`에 없음)을 기본값으로 쓸 수 없다는 점도 함께 확인해야 한다.
P. 키오스크 앞 사람이 "처음으로"를 눌렀을 때, 폰의 "그만"을 받았을 때 `endSession(…, 'cancelled')`를 부르는 연결, 확인 버튼을 눌렀을 때 `confirmPairing`을 부르는 연결.

### ui-shell 답(protocol 결정 19~23)에서 나온 질문
Q. 포트 `priceCart`가 실패하거나 오래 걸릴 때. session-sync가 `pricingNeeded`를 돌려주면 kiosk-runtime이 `priceCart`를 부르고 `applyPricing(session, pricing, revision, now)`로 넘긴다. 실패하면 금액이 계속 비어 있어 화면에는 "금액을 확인하는 중"이 남고 금액 확인을 할 수 없다. 다시 부를지, 몇 번, 언제 직원 호출을 안내할지 정하지 않았다.
R. 키오스크 화면 클라이언트가 메뉴를 받는 길. 폰은 `welcome`으로 메뉴를 받지만 키오스크 화면은 `welcome`을 받지 않는다. 같은 기기 안이므로 포트 `getMenu`의 결과를 `createClient({ menu })`로 넘기고 `menuChanged`로 고치는 것을 안으로 둔다. 번역한 메뉴를 넘기는 시점(언어가 바뀔 때)도 정해야 한다.

### 이미 정해진 규칙 (Spec을 쓸 때 요구사항으로 옮긴다)
- session-sync의 결과에 `pricingNeeded`가 있으면 포트 `priceCart`를 부르고 결과를 `applyPricing`으로 넘긴다. 결과를 기다리지 않고 다음 intent를 처리해도 된다(늦게 온 결과는 session-sync가 `revision`으로 버린다).
- 포트 `startPayment`에 넘기는 결제 수단은 세션 상태 `paymentMethod`에서 바꾼다: `phone` → `payOnPhone`, `terminal` → `payAtTerminal`.
- `welcome`의 `menu`는 포트 `getMenu`의 결과에 품절·가격 변경을 반영한 것이다(session-sync의 주인 메뉴).
- `startPayment`의 결과가 성공일 때만 `submitOrder`를 부른다(protocol 결정 12, PCT 5번).
- 그다음 `paymentResult`를 양쪽에 보낸다. 성공이면 `submitOrder`가 돌려준 주문번호와 함께, 실패이면 주문번호 없이 이유 코드(`declined`, `cancelled`, `timeout`, `error`)를 담아 보낸다(결정 12, 13). 포트가 PG 원문 메시지를 이 4가지 코드로 바꿔 돌려준다.
- 세션이 끝나면 키오스크는 내 모드·언어·장바구니를 모두 지우고 원래 화면으로 돌아간다(safety.md).
