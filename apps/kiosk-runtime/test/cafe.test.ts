import { describe, expect, it } from 'vitest';
import { CafePos } from '@phantom-hal/kiosk-cafe';
import { createCafePort } from '@phantom-hal/port-cafe';
import { KioskEngine } from '../src/engine/engine';
import { FakeClock, FakeLink, sequenceRandom } from './harness';

/** 실제 앱과 같은 구성: 데모 카페 POS(kiosks/cafe) + 카페 포트(ports/cafe). */
async function cafeEngine() {
  const clock = new FakeClock();
  const link = new FakeLink();
  const pos = new CafePos({ chargeDelayMs: 1_000, wait: (ms) => new Promise((resolve) => clock.setTimeout(resolve, ms)) });
  const engine = new KioskEngine({ kioskId: 'k1', port: createCafePort(pos), link, clock, random: sequenceRandom() });
  await engine.start();
  return { clock, link, pos, engine };
}

describe('kiosk-runtime + 카페 POS', () => {
  it('카페 메뉴(영어 i18n 포함)로 뜨고, 쉬운 화면에서 담아 결제하면 카페 POS에 주문이 들어간다', async () => {
    const { clock, pos, engine } = await cafeEngine();
    expect(engine.snapshot().menu?.items.find((item) => item.id === 'americano')?.i18n?.en?.name).toBe('Americano');
    engine.startEasy();
    engine.kioskIntent({ kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 2 });
    await clock.advance(0);
    expect(engine.snapshot().state?.pricing?.total).toBe(10_000);
    engine.kioskIntent({ kind: 'checkout' });
    engine.kioskIntent({ kind: 'confirm', stage: 'cart' });
    engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    await clock.advance(1_000);
    expect(engine.snapshot().paymentResult).toEqual({ type: 'paymentResult', success: true, orderNumber: 'C-001' });
    expect(pos.orders()).toEqual([
      { orderNo: 'C-001', lines: [{ sku: 'americano', options: { temp: ['hot'], size: ['l'] }, qty: 2 }], takeout: false },
    ]);
  });

  it('카페 POS의 품절이 두 화면에 menuChanged로 간다', async () => {
    const { link, pos, engine } = await cafeEngine();
    link.fromPhone('p1', { type: 'join', kioskId: 'k1', mode: 'traveler', lang: 'en', qrCode: engine.snapshot().qrCode });
    pos.setSoldOut('scone', true);
    expect(link.toPhone('p1')).toContainEqual({ type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'scone', soldOut: true }] });
    expect(engine.snapshot().menu?.items.find((item) => item.id === 'scone')?.soldOut).toBe(true);
  });
});
