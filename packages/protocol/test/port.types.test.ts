import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  CartLine,
  Menu,
  MenuChange,
  PaidOrder,
  PaymentFailureReason,
  PaymentMethod,
  PaymentOutcome,
  PaymentRequest,
  Port,
  PricedCart,
  PricedLine,
} from '../src/index';
import { haruCafeMenu } from './fixtures/haru-cafe';

describe('포트 층 타입', () => {
  it('포트의 함수는 설계서의 6개뿐이다', () => {
    expectTypeOf<keyof Port>().toEqualTypeOf<
      'getMenu' | 'priceCart' | 'submitOrder' | 'startPayment' | 'onMenuChange' | 'callStaff'
    >();
  });

  it('getMenu는 표준 메뉴를 돌려준다', () => {
    expectTypeOf<Port['getMenu']>().toEqualTypeOf<() => Promise<Menu>>();
  });

  it('priceCart는 장바구니를 받아 줄별 금액·할인과 합계를 돌려준다', () => {
    expectTypeOf<Port['priceCart']>().toEqualTypeOf<(cart: CartLine[]) => Promise<PricedCart>>();
    expectTypeOf<keyof PricedCart>().toEqualTypeOf<'lines' | 'total'>();
    expectTypeOf<keyof PricedLine>().toEqualTypeOf<'lineId' | 'amount' | 'discount'>();
    expectTypeOf<PricedLine['amount']>().toEqualTypeOf<number>();
    expectTypeOf<PricedLine['discount']>().toEqualTypeOf<number>();
    expectTypeOf<PricedCart['total']>().toEqualTypeOf<number>();
  });

  it('submitOrder는 결제가 끝난 주문을 받아 주문번호를 돌려준다', () => {
    expectTypeOf<Port['submitOrder']>().toEqualTypeOf<
      (order: PaidOrder) => Promise<{ orderNumber: string }>
    >();
  });

  it('startPayment는 결제 방식을 받고, 결제가 끝나면 결과(PaymentOutcome)를 돌려준다', () => {
    expectTypeOf<Port['startPayment']>().toEqualTypeOf<
      (request: PaymentRequest) => Promise<PaymentOutcome>
    >();
    expectTypeOf<PaymentMethod>().toEqualTypeOf<'payOnPhone' | 'payAtTerminal'>();
  });

  it('PaymentOutcome은 성공이면 승인 정보, 실패이면 이유를 담는다', () => {
    expectTypeOf<PaymentOutcome['ok']>().toEqualTypeOf<boolean>();
    expectTypeOf<Extract<PaymentOutcome, { ok: true }>>().toEqualTypeOf<{
      ok: true;
      approval: unknown;
    }>();
    expectTypeOf<Extract<PaymentOutcome, { ok: false }>>().toEqualTypeOf<{
      ok: false;
      reason: PaymentFailureReason;
    }>();

    const success: PaymentOutcome = { ok: true, approval: { approvalNumber: '12345678' } };
    const failure: PaymentOutcome = { ok: false, reason: 'declined' };
    // @ts-expect-error 성공인데 승인 정보가 없다.
    const noApproval: PaymentOutcome = { ok: true };
    // @ts-expect-error 실패인데 이유가 없다.
    const noReason: PaymentOutcome = { ok: false };
    // @ts-expect-error 실패에는 승인 정보를 담지 않는다.
    const failedWithApproval: PaymentOutcome = { ok: false, reason: 'error', approval: {} };
    // @ts-expect-error 이유는 정해진 코드 4가지뿐이다. PG 원문 메시지는 담을 수 없다.
    const rawReason: PaymentOutcome = { ok: false, reason: 'CARD LIMIT EXCEEDED' };
    expect([success, failure, noApproval, noReason, failedWithApproval, rawReason]).toHaveLength(6);

    // ok로 좁히면 성공은 approval, 실패는 reason만 읽을 수 있다.
    function describeOutcome(outcome: PaymentOutcome): string {
      if (outcome.ok) {
        expectTypeOf(outcome).toEqualTypeOf<{ ok: true; approval: unknown }>();
        return 'approved';
      }
      expectTypeOf(outcome).toEqualTypeOf<{ ok: false; reason: PaymentFailureReason }>();
      return outcome.reason;
    }
    expect(describeOutcome(success)).toBe('approved');
    expect(describeOutcome(failure)).toBe('declined');
  });

  it('Port에는 PaymentStart 같은 결제 시작 전용 타입이 없다(결과는 PaymentOutcome 하나다)', () => {
    type StartPaymentResult = Awaited<ReturnType<Port['startPayment']>>;
    expectTypeOf<StartPaymentResult>().toEqualTypeOf<PaymentOutcome>();
  });

  it('onMenuChange는 menuChanged 메시지와 같은 변경 타입을 받고 구독 해제 함수를 돌려준다', () => {
    expectTypeOf<Port['onMenuChange']>().toEqualTypeOf<
      (listener: (changes: MenuChange[]) => void) => () => void
    >();
  });

  it('callStaff는 직원을 호출한다', () => {
    expectTypeOf<Port['callStaff']>().toEqualTypeOf<() => Promise<void>>();
  });

  it('포트를 실제로 구현할 수 있다', async () => {
    const listeners = new Set<(changes: MenuChange[]) => void>();
    const port: Port = {
      getMenu: async () => structuredClone(haruCafeMenu),
      priceCart: async (cart) => {
        const lines = cart.map((line) => ({ lineId: line.lineId, amount: 4500 * line.quantity, discount: 0 }));
        return { lines, total: lines.reduce((sum, line) => sum + line.amount - line.discount, 0) };
      },
      submitOrder: async () => ({ orderNumber: 'A-17' }),
      startPayment: async (request) =>
        request.method === 'payAtTerminal'
          ? { ok: true, approval: { terminal: 'T-1' } } // 카드 단말기가 카드를 받고 끝나면 돌려준다
          : { ok: false, reason: 'cancelled' },
      onMenuChange: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      callStaff: async () => {},
    };

    const cart: CartLine[] = [{ lineId: 'l1', itemId: 'americano', selections: {}, quantity: 2 }];
    expect(await port.priceCart(cart)).toEqual({
      lines: [{ lineId: 'l1', amount: 9000, discount: 0 }],
      total: 9000,
    });
    expect(await port.startPayment({ method: 'payAtTerminal', lines: cart, orderType: 'dineIn' })).toEqual({
      ok: true,
      approval: { terminal: 'T-1' },
    });
    expect(await port.startPayment({ method: 'payOnPhone', lines: cart, orderType: 'dineIn' })).toEqual({
      ok: false,
      reason: 'cancelled',
    });

    const received: MenuChange[][] = [];
    const unsubscribe = port.onMenuChange((changes) => received.push(changes));
    listeners.forEach((listener) => listener([{ kind: 'soldOut', itemId: 'americano', soldOut: true }]));
    unsubscribe();
    listeners.forEach((listener) => listener([{ kind: 'price', itemId: 'americano', price: 5000 }]));
    expect(received).toEqual([[{ kind: 'soldOut', itemId: 'americano', soldOut: true }]]);
  });
});
