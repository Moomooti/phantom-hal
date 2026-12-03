import type { PctTarget } from '@phantom-hal/pct';
import { createPort } from './src/index';
import { PosMock } from './src/posMock';

/** PCT 대상(porter가 만듦). `pnpm pct ports/burger`가 이 파일을 읽는다. */
export const pctTarget: PctTarget = {
  name: 'burger',
  async create() {
    const pos = new PosMock();
    const toMock = (lines: { itemId: string; selections: Record<string, string[]>; quantity: number }[]) =>
      lines.map((line) => ({ code: line.itemId, options: line.selections, qty: line.quantity }));
    return {
      port: createPort(pos),
      pos: {
        orders: async () =>
          pos.orders().map((order) => order.map((line) => ({ itemId: line.code, selections: line.options, quantity: line.qty }))),
        posTotal: async (lines) => pos.total(toMock(lines)),
        setSoldOut: async (itemId, soldOut) => pos.setSoldOut(itemId, soldOut),
        setNextPayment: async (outcome) => {
          pos.nextCharge = outcome === 'success' ? 'approved' : outcome;
        },
      },
    };
  },
};
