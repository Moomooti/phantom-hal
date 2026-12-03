import { CafePos } from '@phantom-hal/kiosk-cafe';
import type { PctTarget } from '@phantom-hal/pct';
import { createCafePort } from './src/index';

/**
 * PCT 대상: 카페 포트 + POS 흉내내기(kiosks/cafe의 가상 POS). `pnpm pct ports/cafe`가 이 파일을 읽는다.
 * 검사 중에는 결제를 기다리지 않는다(`chargeDelayMs: 0`).
 */
export const pctTarget: PctTarget = {
  name: 'cafe',
  async create() {
    const pos = new CafePos({ chargeDelayMs: 0 });
    return {
      port: createCafePort(pos),
      pos: {
        orders: async () =>
          pos.orders().map((order) => order.lines.map((line) => ({ itemId: line.sku, selections: line.options, quantity: line.qty }))),
        posTotal: async (lines) =>
          pos.posTotal(lines.map((line) => ({ sku: line.itemId, options: line.selections, qty: line.quantity }))),
        setSoldOut: async (itemId, soldOut) => pos.setSoldOut(itemId, soldOut),
        setNextPayment: async (outcome) => {
          pos.demo.nextCharge = outcome === 'success' ? 'approved' : outcome;
        },
      },
    };
  },
};
