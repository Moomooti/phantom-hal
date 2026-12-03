import type {
  CartLine,
  Menu,
  MenuChange,
  PaidOrder,
  PaymentFailureReason,
  PaymentOutcome,
  PaymentRequest,
  Port,
  PricedCart,
} from '@phantom-hal/protocol';

/**
 * 카페 POS 포트. 카페 POS의 API(아래 `CafePosApi`)를 표준 포트 함수 6개로 바꾼다.
 * 포트는 protocol만 import한다. POS는 구조 타입으로만 받는다(실제 POS든 흉내내기든 같은 모양).
 */
export interface CafePosLine {
  sku: string;
  options: Record<string, string[]>;
  qty: number;
}

export interface CafePosApi {
  exportMenu(): Promise<Menu>;
  quote(lines: CafePosLine[]): Promise<{ lines: { amount: number; discount: number }[]; total: number }>;
  charge(request: { channel: 'card' | 'phone'; total: number }): Promise<{ status: 'approved' | PaymentFailureReason | 'declined' }>;
  placeOrder(order: { lines: CafePosLine[]; takeout: boolean }): Promise<{ orderNo: string }>;
  subscribe(listener: (event: { type: 'stock'; sku: string; soldOut: boolean } | { type: 'price'; sku: string; price: number }) => void): () => void;
  callStaff(): void;
}

const toPosLines = (lines: readonly CartLine[]): CafePosLine[] =>
  lines.map((line) => ({
    sku: line.itemId,
    options: Object.fromEntries(Object.entries(line.selections).map(([groupId, ids]) => [groupId, [...ids]])),
    qty: line.quantity,
  }));

const FAILURES: ReadonlySet<string> = new Set(['declined', 'cancelled', 'timeout', 'error']);

export function createCafePort(pos: CafePosApi): Port {
  return {
    // 이 POS는 메뉴를 이미 표준 메뉴 형식(JSON)으로 내보낸다.
    getMenu: () => pos.exportMenu(),

    async priceCart(cart: CartLine[]): Promise<PricedCart> {
      const quoted = await pos.quote(toPosLines(cart));
      return {
        lines: cart.map((line, index) => ({
          lineId: line.lineId,
          amount: quoted.lines[index]?.amount ?? 0,
          discount: quoted.lines[index]?.discount ?? 0,
        })),
        total: quoted.total,
      };
    },

    async submitOrder(order: PaidOrder): Promise<{ orderNumber: string }> {
      const placed = await pos.placeOrder({ lines: toPosLines(order.lines), takeout: order.orderType === 'takeout' });
      return { orderNumber: placed.orderNo };
    },

    async startPayment(request: PaymentRequest): Promise<PaymentOutcome> {
      const quoted = await pos.quote(toPosLines(request.lines));
      const result = await pos.charge({ channel: request.method === 'payOnPhone' ? 'phone' : 'card', total: quoted.total });
      if (result.status === 'approved') return { ok: true, approval: { channel: request.method } };
      // POS의 결과를 표준 이유 코드 4가지로 바꾼다. 원문은 담지 않는다.
      const reason = FAILURES.has(result.status) ? (result.status as PaymentFailureReason) : 'error';
      return { ok: false, reason };
    },

    onMenuChange(listener: (changes: MenuChange[]) => void): () => void {
      return pos.subscribe((event) =>
        listener([
          event.type === 'stock'
            ? { kind: 'soldOut', itemId: event.sku, soldOut: event.soldOut }
            : { kind: 'price', itemId: event.sku, price: event.price },
        ]),
      );
    },

    async callStaff(): Promise<void> {
      pos.callStaff();
    },
  };
}
