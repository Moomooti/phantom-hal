import type { CartLine, Menu, MenuChange, PaymentFailureReason, Port } from '@phantom-hal/protocol';
import type { PctTarget, PosOrderLine } from '../src/index';

export const referenceMenu: Menu = {
  store: { name: 'Ref', currency: 'KRW', lang: 'ko' },
  capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
  categories: [
    { id: 'c1', name: '음료' },
    { id: 'c2', name: '빵' },
  ],
  items: [
    {
      id: 'tea',
      category: 'c1',
      name: '차',
      description: '',
      price: 3000,
      allergens: [],
      soldOut: false,
      i18n: { en: { name: 'Tea' } },
      optionGroups: [
        { id: 'temp', name: '온도', min: 1, max: 1, options: [{ id: 'hot', name: '따뜻하게', priceDelta: 0 }, { id: 'cold', name: '차갑게', priceDelta: 300 }] },
        { id: 'add', name: '추가', min: 0, max: 2, options: [{ id: 'honey', name: '꿀', priceDelta: 500 }, { id: 'lemon', name: '레몬', priceDelta: 700 }] },
      ],
    },
    { id: 'roll', category: 'c2', name: '롤', description: '', price: 2500, allergens: ['밀'], soldOut: false, optionGroups: [] },
    { id: 'cake', category: 'c2', name: '케이크', description: '', price: 5000, allergens: [], soldOut: false, optionGroups: [] },
  ],
};

export interface Flaws {
  duplicateId?: boolean;
  wrongTotal?: boolean;
  dropQuantity?: boolean;
  orderBeforePayment?: boolean;
  silentMenuChange?: boolean;
  paymentIgnoresConfirm?: boolean;
}

/** 검사 자체를 시험하는 기준 포트와 POS 흉내내기. `flaws`로 일부러 규칙을 어기게 할 수 있다. */
export function referenceTarget(flaws: Flaws = {}): PctTarget {
  return {
    name: 'reference',
    async create() {
      let menu: Menu = structuredClone(referenceMenu);
      if (flaws.duplicateId) menu.items.push({ ...menu.items[1]! });
      const orders: PosOrderLine[][] = [];
      const listeners = new Set<(changes: MenuChange[]) => void>();
      let next: 'success' | PaymentFailureReason = 'success';
      const unit = (line: CartLine) => {
        const item = menu.items.find((candidate) => candidate.id === line.itemId);
        let price = item?.price ?? 0;
        for (const group of item?.optionGroups ?? []) {
          for (const id of line.selections[group.id] ?? []) price += group.options.find((option) => option.id === id)?.priceDelta ?? 0;
        }
        return price;
      };
      const record = (lines: CartLine[]) =>
        orders.push(lines.map((line) => ({ itemId: line.itemId, selections: line.selections, quantity: flaws.dropQuantity ? 1 : line.quantity })));
      const port: Port = {
        getMenu: async () => structuredClone(menu),
        priceCart: async (cart) => {
          const lines = cart.map((line) => ({ lineId: line.lineId, amount: unit(line) * line.quantity, discount: 0 }));
          return { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) + (flaws.wrongTotal ? 100 : 0) };
        },
        submitOrder: async (order) => {
          if (!flaws.orderBeforePayment) record(order.lines);
          return { orderNumber: `R-${orders.length}` };
        },
        startPayment: async (request) => {
          if (flaws.orderBeforePayment) record(request.lines);
          const outcome = next;
          next = 'success';
          return outcome === 'success' ? { ok: true, approval: null } : { ok: false, reason: outcome };
        },
        onMenuChange: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        callStaff: async () => {},
      };
      return {
        port,
        pos: {
          orders: async () => structuredClone(orders),
          posTotal: async (lines) => lines.reduce((sum, line) => sum + unit(line) * line.quantity, 0),
          setSoldOut: async (itemId, soldOut) => {
            menu = { ...menu, items: menu.items.map((item) => (item.id === itemId ? { ...item, soldOut } : item)) };
            if (!flaws.silentMenuChange) for (const listener of listeners) listener([{ kind: 'soldOut', itemId, soldOut }]);
          },
          setNextPayment: async (outcome) => {
            next = outcome;
          },
        },
      };
    },
  };
}
