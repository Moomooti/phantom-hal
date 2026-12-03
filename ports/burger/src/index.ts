import type {
  CartLine,
  MenuChange,
  PaidOrder,
  PaymentFailureReason,
  PaymentOutcome,
  PaymentRequest,
  Port,
  PricedCart,
} from '@phantom-hal/protocol';
import type { MockLine, PosMock } from './posMock';

/**
 * 버거하우스 POS 포트(훅 ① 실행: porter 뼈대 → 어댑터 작성). 포트 층 함수 6개를 이 POS의 API로 구현한다.
 * - 금액은 POS가 계산한다(`unitPrice`, `total`). 포트는 지어내지 않는다.
 * - 결제(`charge`)가 승인된 뒤에만 주문을 넣는다(`submitOrder`는 kiosk-runtime이 성공일 때만 부른다. PCT 5번).
 * - POS의 결과를 표준 이유 코드 4가지로 바꾼다. 원문은 담지 않는다.
 * 사람 승인 전에는 설치(배포)하지 않는다(설계서: 사람이 승인하는 포트).
 */
export function createPort(pos: PosMock): Port {
  const toMock = (lines: readonly CartLine[]): MockLine[] =>
    lines.map((line) => ({
      code: line.itemId,
      options: Object.fromEntries(Object.entries(line.selections).map(([groupId, ids]) => [groupId, [...ids]])),
      qty: line.quantity,
    }));
  const failures: ReadonlySet<string> = new Set(['declined', 'cancelled', 'timeout', 'error']);
  let staffCalls = 0;

  return {
    getMenu: async () => pos.products(),

    async priceCart(cart: CartLine[]): Promise<PricedCart> {
      const lines = toMock(cart).map((line, index) => ({
        lineId: cart[index]!.lineId,
        amount: pos.unitPrice(line) * line.qty,
        discount: 0,
      }));
      return { lines, total: pos.total(toMock(cart)) };
    },

    async submitOrder(order: PaidOrder): Promise<{ orderNumber: string }> {
      const number = pos.place(toMock(order.lines));
      return { orderNumber: `B-${number.padStart(3, '0')}` };
    },

    async startPayment(request: PaymentRequest): Promise<PaymentOutcome> {
      const status = await pos.charge(request.method === 'payOnPhone' ? 'phone' : 'card');
      if (status === 'approved') return { ok: true, approval: { pos: 'burger' } };
      return { ok: false, reason: failures.has(status) ? (status as PaymentFailureReason) : 'error' };
    },

    onMenuChange(listener: (changes: MenuChange[]) => void): () => void {
      return pos.onStock((code, soldOut) => listener([{ kind: 'soldOut', itemId: code, soldOut }]));
    },

    async callStaff(): Promise<void> {
      // 이 POS 자료에는 직원 호출 API가 없다. 키오스크 쪽 호출벨로 대신한다(열린 질문).
      staffCalls += 1;
    },
  };
}
