/**
 * 포트 층: 화면 엔진 ↔ 포트 ↔ 가게 내부 시스템.
 *
 * 포트는 가게 내부의 메뉴 DB와 POS를 표준 메뉴와 아래 함수 6개로 바꿔 주는 어댑터다.
 * 출처: design.md "표준 프로토콜 (HAL API)"의 포트 층 함수 표.
 *
 * 함수 6개의 이름과 역할은 설계서 그대로다. 인자와 반환 타입의 모양은 설계서에 이름이 없어서
 * 설계서의 설명에 나온 내용만으로 정한 안이다(`.kiro/specs/protocol/design.md` "포트 층").
 */

import type { Capability, Menu } from './menu';
import type { CartLine, MenuChange, OrderType, PaymentFailureReason, PricedCart } from './session';

// `PricedLine`, `PricedCart`는 세션 상태에 담기므로 session.ts에 있다.

/** `submitOrder`가 받는 결제가 끝난 주문. 항목·옵션·수량은 장바구니와 같아야 한다(PCT 2번). */
export interface PaidOrder {
  lines: CartLine[];
  orderType: OrderType;
}

/** 결제 방식. 표준 메뉴의 `payOnPhone`(폰 간편결제), `payAtTerminal`(카드 단말기)과 같다. */
export type PaymentMethod = Extract<Capability, 'payOnPhone' | 'payAtTerminal'>;

/** `startPayment`가 받는 요청. 금액은 포트가 장바구니로 직접 계산한다. */
export interface PaymentRequest {
  method: PaymentMethod;
  lines: CartLine[];
  orderType: OrderType;
}

/**
 * `startPayment`가 결제가 끝난 뒤 돌려주는 결과.
 *
 * - 성공(`ok: true`): `approval`에 승인 정보를 담는다. 내용은 가게 결제 모듈과 PG마다 달라서
 *   protocol이 정하지 않는다.
 * - 실패(`ok: false`): `reason`에 이유 코드(`declined`, `cancelled`, `timeout`, `error`)를 담는다.
 *   PG나 결제 모듈의 원문 메시지는 담지 않는다. 포트가 원문을 코드로 바꿔 돌려준다.
 *
 * kiosk-runtime은 이 결과를 보고 다음과 같이 한다(구현은 kiosk-runtime이 하고, PCT 5번이 확인한다).
 * - 성공일 때만 `submitOrder`를 부른다. 실패하면 부르지 않으므로 POS에 주문이 남지 않는다.
 * - `paymentResult`를 양쪽에 보낸다. 성공이면 `submitOrder`가 돌려준 주문번호와 함께, 실패이면
 *   주문번호 없이 같은 이유 코드를 담아 보낸다.
 */
export type PaymentOutcome =
  | { ok: true; approval: unknown }
  | { ok: false; reason: PaymentFailureReason };

/**
 * 포트가 구현하는 함수 6개.
 *
 * 호출 규칙(kiosk-runtime과 session-sync가 지키고, PCT 7번이 확인한다):
 * `startPayment`는 `checkout` → `confirm`(cart) → `confirm`(amount)가 모두 받아들여진 뒤에만
 * 부른다. 사용자 확인 없이는 결제를 시작하지 않는다.
 */
export interface Port {
  /** 가게 메뉴를 표준 메뉴 형식으로 돌려준다. */
  getMenu(): Promise<Menu>;

  /** 장바구니를 넣으면 줄별 금액·할인·합계를 가게 기준으로 계산한다. 금액 계산은 포트만 한다. */
  priceCart(cart: CartLine[]): Promise<PricedCart>;

  /**
   * 결제가 끝난 주문을 POS에 넣고 주문번호를 받는다.
   * `startPayment`의 결과가 성공(`ok: true`)일 때만 부른다.
   */
  submitOrder(order: PaidOrder): Promise<{ orderNumber: string }>;

  /**
   * 폰 결제 요청을 만들거나 카드 단말기를 대기시키고, 결제가 끝나면 그 결과를 돌려준다.
   * 카드 단말기는 카드를 대기하다가 결과가 나오면 돌려준다.
   * 금액 확인(`confirm` amount) 뒤에만 부른다.
   */
  startPayment(request: PaymentRequest): Promise<PaymentOutcome>;

  /** POS의 품절·가격 변경을 알려 준다. 돌려받은 함수를 부르면 구독을 끝낸다. */
  onMenuChange(listener: (changes: MenuChange[]) => void): () => void;

  /** 직원을 호출한다. */
  callStaff(): Promise<void>;
}
