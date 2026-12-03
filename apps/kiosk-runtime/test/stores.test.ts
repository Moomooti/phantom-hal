import { describe, expect, it } from 'vitest';
import { KioskEngine } from '../src/engine/engine';
import { createStore } from '../src/stores';
import { FakeClock, FakeLink, sequenceRandom } from './harness';

async function engineFor(name: 'cafe' | 'burger') {
  const clock = new FakeClock();
  const link = new FakeLink();
  const setup = createStore(name);
  const engine = new KioskEngine({ kioskId: `${name}-1`, port: setup.port, link, clock, random: sequenceRandom() });
  await engine.start();
  return { clock, link, setup, engine };
}

describe('가게 고르기: 포트만 바꾸면 다른 키오스크가 된다', () => {
  it('burger: 훅 ①로 만든 포트로 버거 메뉴(영어 이름 포함)가 뜨고, 세트·토핑을 담아 결제하면 주문번호가 나온다', async () => {
    const { clock, setup, engine } = await engineFor('burger');
    const menu = engine.snapshot().menu!;
    expect(menu.store.name).toBe('버거하우스 강남점');
    expect(menu.items.find((item) => item.id === 'B001')?.i18n?.en?.name).toBe('Classic Burger');
    engine.startEasy();
    engine.kioskIntent({ kind: 'addItem', itemId: 'B001', selections: { SET: ['COMBO'], TOP: ['BACON'] }, quantity: 1 });
    await clock.advance(0);
    expect(engine.snapshot().state?.pricing?.total).toBe(6500 + 2500 + 1000);
    engine.kioskIntent({ kind: 'checkout' });
    engine.kioskIntent({ kind: 'confirm', stage: 'cart' });
    engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    await clock.advance(0);
    expect(engine.snapshot().paymentResult).toEqual({ type: 'paymentResult', success: true, orderNumber: 'B-001' });
    // 데모 조절판: 다음 결제를 거절로 바꿀 수 있다.
    setup.demo.setNext('declined');
    expect(setup.demo.next()).toBe('declined');
  });

  it('burger: 품절 상품(새우 버거)은 담을 수 없다', async () => {
    const { engine } = await engineFor('burger');
    engine.startEasy();
    engine.kioskIntent({ kind: 'addItem', itemId: 'B003', selections: { SET: ['SINGLE'] }, quantity: 1 });
    expect(engine.snapshot().state?.cart).toEqual([]);
  });

  it('cafe: 기본 가게는 카페다', async () => {
    const { engine } = await engineFor('cafe');
    expect(engine.snapshot().menu?.store.name).toBe('하루카페 1호점');
  });
});
