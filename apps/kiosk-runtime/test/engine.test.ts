import { describe, expect, it } from 'vitest';
import type { IntentAction, JoinMessage, SessionMessage } from '@phantom-hal/protocol';
import { startEngine } from './harness';

const americano: IntentAction = { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 };
const join = (extra: Partial<JoinMessage> = {}): JoinMessage => ({ type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko', ...extra });
const intent = (baseVersion: number, action: IntentAction): SessionMessage => ({ type: 'intent', baseVersion, action });

/** QR로 붙은 세션(확인됨)을 만든다. */
async function qrSession() {
  const env = await startEngine();
  env.link.fromPhone('p1', join({ qrCode: env.engine.snapshot().qrCode }));
  await env.clock.advance(0);
  return env;
}

describe('세션 열기', () => {
  it('세션이 없으면 시작 화면(메뉴와 QR)만 있고 세션 상태가 없다', async () => {
    const { engine } = await startEngine();
    const view = engine.snapshot();
    expect(view.state).toBeNull();
    expect(view.menu?.store.name).toBe('하루카페 1호점');
    expect(view.qrCode).toMatch(/^qr-/);
  });

  it('QR 코드가 맞으면 확인됨으로 열고 폰에 welcome(메뉴, 토큰)을 보낸다. QR은 바로 바뀐다', async () => {
    const env = await startEngine();
    const qr = env.engine.snapshot().qrCode;
    env.link.fromPhone('p1', join({ qrCode: qr }));
    const [welcome] = env.link.toPhone('p1');
    expect(welcome?.type).toBe('welcome');
    if (welcome?.type === 'welcome') {
      expect(welcome.state.pairing).toEqual({ status: 'confirmed' });
      expect(welcome.menu.items.length).toBeGreaterThan(0);
    }
    expect(env.engine.snapshot().state?.pairing.status).toBe('confirmed');
    expect(env.engine.snapshot().qrCode).not.toBe(qr);
  });

  it('QR 코드가 없거나 낡았으면 NFC로 보고 4자리 숫자 확인 대기로 연다. 키오스크 버튼으로 확인한다', async () => {
    const env = await startEngine();
    env.link.fromPhone('p1', join({ qrCode: 'old' }));
    expect(env.engine.snapshot().state?.pairing).toEqual({ status: 'pending', code: '0042' });
    env.link.fromPhone('p1', intent(0, americano));
    expect(env.engine.snapshot().state?.cart).toEqual([]);
    env.engine.confirmPairing();
    expect(env.engine.snapshot().state?.pairing.status).toBe('confirmed');
    expect(env.link.toPhone('p1').at(-1)).toMatchObject({ type: 'state', state: { pairing: { status: 'confirmed' } } });
  });

  it('"쉬운 화면"은 폰 없이 easy 모드로 연다. 처음 주문 방식은 매장', async () => {
    const env = await startEngine();
    env.engine.startEasy();
    const state = env.engine.snapshot().state;
    expect(state?.mode).toBe('easy');
    expect(state?.orderType).toBe('dineIn');
    expect(env.link.sent).toEqual([]);
    env.engine.kioskIntent(americano);
    expect(env.engine.snapshot().state?.cart).toHaveLength(1);
  });

  it('두 번째 폰은 end(busy)를 받고 닫힌다. 같은 폰은 토큰으로 다시 붙는다', async () => {
    const env = await qrSession();
    env.link.fromPhone('p2', join());
    expect(env.link.toPhone('p2')).toEqual([{ type: 'end', reason: 'busy' }]);
    expect(env.link.closed('p2')).toBe(true);
    // 받아들이지 않은 연결의 intent와 "그만"은 무시한다(키오스크당 폰 하나).
    env.link.fromPhone('p2', intent(0, americano));
    env.link.fromPhone('p2', { type: 'end', reason: 'cancelled' });
    expect(env.engine.snapshot().state?.cart).toEqual([]);
    expect(env.engine.ownerSession()).not.toBeNull();
    env.link.phoneClosed('p1');
    env.engine.kioskIntent(americano);
    env.link.fromPhone('p3', join({ reconnectToken: 'token-2', lastVersion: 0 }));
    const back = env.link.toPhone('p3');
    expect(back[0]?.type).toBe('welcome');
    if (back[0]?.type === 'welcome') expect(back[0].state.cart).toHaveLength(1);
  });

  it('끝난 세션의 토큰으로 붙으면 end(expired)', async () => {
    const env = await startEngine();
    env.link.fromPhone('p9', join({ reconnectToken: 'gone' }));
    expect(env.link.toPhone('p9')).toEqual([{ type: 'end', reason: 'expired' }]);
    expect(env.link.closed('p9')).toBe(true);
  });
});

describe('금액 (포트 priceCart)', () => {
  it('장바구니가 바뀌면 포트로 계산해 두 화면에 금액을 보낸다', async () => {
    const env = await qrSession();
    env.link.fromPhone('p1', intent(0, americano));
    await env.clock.advance(0);
    expect(env.engine.snapshot().state?.pricing).toEqual({ lines: [{ lineId: 'line-1', amount: 5000, discount: 0 }], total: 5000 });
    expect(env.link.toPhone('p1').at(-1)).toMatchObject({ type: 'state', state: { pricing: { total: 5000 } } });
  });

  it('5초 안에 오지 않으면 실패 안내, "다시 시도"로 다시 계산한다. 늦게 온 결과도 받는다', async () => {
    const env = await qrSession();
    env.port.demo.priceDelayMs = 8_000;
    env.engine.kioskIntent(americano);
    await env.clock.advance(4_999);
    expect(env.engine.snapshot().state?.pricingError).toBe(false);
    await env.clock.advance(1);
    expect(env.engine.snapshot().state?.pricingError).toBe(true);
    expect(env.engine.snapshot().state?.pricing).toBeNull();
    await env.clock.advance(3_000);
    expect(env.engine.snapshot().state?.pricing?.total).toBe(5000);
    expect(env.engine.snapshot().state?.pricingError).toBe(false);
  });

  it('계산이 실패하면 실패 안내, 고친 뒤 retryPricing으로 금액을 받는다', async () => {
    const env = await qrSession();
    env.port.demo.priceFails = true;
    env.engine.kioskIntent(americano);
    await env.clock.advance(0);
    expect(env.engine.snapshot().state?.pricingError).toBe(true);
    env.port.demo.priceFails = false;
    env.engine.kioskIntent({ kind: 'retryPricing' });
    await env.clock.advance(0);
    expect(env.engine.snapshot().state?.pricing?.total).toBe(5000);
  });
});

/** 금액 확인까지 간 세션. */
async function atConfirmAmount() {
  const env = await qrSession();
  env.engine.kioskIntent(americano);
  await env.clock.advance(0);
  env.engine.kioskIntent({ kind: 'checkout' });
  env.engine.kioskIntent({ kind: 'confirm', stage: 'cart' });
  return env;
}

describe('결제 (가상 결제 포트)', () => {
  it('성공: 주문번호를 두 화면에 보내고, POS에 주문이 들어가며, 10초 뒤 끝나 모두 지운다', async () => {
    const env = await atConfirmAmount();
    env.engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    expect(env.engine.snapshot().state?.paymentStage).toBe('paying');
    env.engine.endFromKiosk(); // 결제 중에는 받지 않는다
    env.link.fromPhone('p1', { type: 'end', reason: 'cancelled' });
    await env.clock.advance(1_000);
    expect(env.engine.snapshot().state?.paymentStage).toBe('done');
    expect(env.engine.snapshot().paymentResult).toEqual({ type: 'paymentResult', success: true, orderNumber: 'A-001' });
    expect(env.link.toPhone('p1')).toContainEqual({ type: 'paymentResult', success: true, orderNumber: 'A-001' });
    expect(env.port.orders).toEqual([
      { lines: [{ lineId: 'line-1', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 }], orderType: 'dineIn' },
    ]);
    await env.clock.advance(10_000);
    expect(env.link.toPhone('p1').at(-1)).toEqual({ type: 'end', reason: 'completed' });
    expect(env.link.closed('p1')).toBe(true);
    expect(env.engine.snapshot()).toMatchObject({ state: null, paymentResult: null });
    expect(env.engine.ownerSession()).toBeNull();
  });

  it('실패: 이유 코드를 보내고 POS에 주문이 없다. 다시 결제하면 금액 확인으로 돌아간다', async () => {
    const env = await atConfirmAmount();
    env.port.demo.nextOutcome = 'declined';
    env.engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    await env.clock.advance(1_000);
    expect(env.engine.snapshot().state?.paymentStage).toBe('failed');
    expect(env.engine.snapshot().paymentResult).toEqual({ type: 'paymentResult', success: false, reason: 'declined' });
    expect(env.port.orders).toEqual([]);
    env.engine.kioskIntent({ kind: 'checkout' });
    expect(env.engine.snapshot().state?.paymentStage).toBe('confirmAmount');
  });

  it('submitOrder가 3번 실패하면 error로 알리고 직원을 부른다', async () => {
    const env = await atConfirmAmount();
    env.port.demo.submitFailures = 3;
    env.engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'phone' });
    await env.clock.advance(1_000);
    expect(env.engine.snapshot().paymentResult).toEqual({ type: 'paymentResult', success: false, reason: 'error' });
    expect(env.port.staffCalls).toBe(1);
  });

  it('submitOrder가 두 번 실패하고 세 번째에 되면 성공이다', async () => {
    const env = await atConfirmAmount();
    env.port.demo.submitFailures = 2;
    env.engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    await env.clock.advance(1_000);
    expect(env.engine.snapshot().paymentResult).toMatchObject({ success: true });
  });
});

describe('시간 초과와 끝내기', () => {
  it('3분 무입력이면 묻고, 30초 동안 답이 없으면 끝내 모드·언어·장바구니를 지운다', async () => {
    const env = await qrSession();
    env.engine.kioskIntent(americano);
    await env.clock.advance(180_000);
    expect(env.engine.snapshot().state?.idlePrompt).not.toBeNull();
    await env.clock.advance(30_000);
    expect(env.link.toPhone('p1').at(-1)).toEqual({ type: 'end', reason: 'timeout' });
    expect(env.engine.snapshot().state).toBeNull();
    expect(JSON.stringify(env.engine.snapshot())).not.toContain('senior');
    expect(JSON.stringify(env.engine.snapshot())).not.toContain('line-1');
  });

  it('"처음으로"와 폰의 "그만"은 세션을 끝낸다', async () => {
    const first = await qrSession();
    first.engine.endFromKiosk();
    expect(first.link.toPhone('p1').at(-1)).toEqual({ type: 'end', reason: 'cancelled' });
    const second = await qrSession();
    second.link.fromPhone('p1', { type: 'end', reason: 'cancelled' });
    expect(second.engine.snapshot().state).toBeNull();
  });

  it('도와줘는 포트 callStaff를 부른다', async () => {
    const env = await qrSession();
    env.engine.callStaff();
    await env.clock.advance(0);
    expect(env.port.staffCalls).toBe(1);
  });
});

describe('키오스크 화면에서 도우미 물음 고르기', () => {
  const base = { itemId: null, groupId: null, selections: {}, quantity: 2 };

  it('후보를 고르면 키오스크의 addItem으로 담고 물음이 지워진다', async () => {
    const env = await qrSession();
    env.link.fromPhone('p1', intent(0, { kind: 'setAssistantPrompt', prompt: { kind: 'choices', text: '?', choiceIds: ['bagel', 'ciabatta'], base } }));
    expect(env.engine.snapshot().state?.assistantPrompt).not.toBeNull();
    env.engine.assistantChoice('ciabatta');
    const state = env.engine.snapshot().state;
    expect(state?.cart.map((line) => [line.itemId, line.quantity])).toEqual([['ciabatta', 2]]);
    expect(state?.assistantPrompt).toBeNull();
    expect(env.link.toPhone('p1').at(-1)).toMatchObject({ type: 'state', state: { assistantPrompt: null } });
  });

  it('필수 옵션이 모자란 후보는 그 항목 화면으로 가고 물음이 지워진다', async () => {
    const env = await qrSession();
    env.link.fromPhone('p1', intent(0, { kind: 'setAssistantPrompt', prompt: { kind: 'choices', text: '?', choiceIds: ['americano', 'latte'], base } }));
    env.engine.assistantChoice('americano');
    const state = env.engine.snapshot().state;
    expect(state?.screen).toEqual({ categoryId: 'coffee', itemId: 'americano' });
    expect(state?.cart).toEqual([]);
    expect(state?.assistantPrompt).toBeNull();
  });

  it('되물음의 보기를 고르면 물음의 항목과 옵션으로 담는다. 보기에 없는 id는 무시한다', async () => {
    const env = await qrSession();
    const ask = {
      kind: 'ask' as const,
      text: '?',
      choiceIds: ['hot', 'iced'],
      base: { itemId: 'americano', groupId: 'temp', selections: { size: ['l'] }, quantity: 1 },
    };
    env.link.fromPhone('p1', intent(0, { kind: 'setAssistantPrompt', prompt: ask }));
    env.engine.assistantChoice('pizza');
    expect(env.engine.snapshot().state?.assistantPrompt).not.toBeNull();
    env.engine.assistantChoice('hot');
    expect(env.engine.snapshot().state?.cart).toEqual([
      { lineId: 'line-1', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
    ]);
  });
});

describe('메뉴 변경', () => {
  it('품절이 되면 두 화면에 menuChanged(메뉴 버전)와 장바구니에서 뺀 상태가 간다', async () => {
    const env = await qrSession();
    env.engine.kioskIntent(americano);
    env.port.change([{ kind: 'soldOut', itemId: 'americano', soldOut: true }]);
    expect(env.link.toPhone('p1')).toContainEqual({
      type: 'menuChanged',
      menuVersion: 1,
      changes: [{ kind: 'soldOut', itemId: 'americano', soldOut: true }],
    });
    expect(env.engine.snapshot().state?.cart).toEqual([]);
    expect(env.engine.snapshot().menu?.items.find((item) => item.id === 'americano')?.soldOut).toBe(true);
  });

  it('세션이 없을 때의 변경도 메뉴에 반영되어 다음 세션의 welcome에 담긴다', async () => {
    const env = await startEngine();
    env.port.change([{ kind: 'soldOut', itemId: 'bagel', soldOut: true }]);
    env.link.fromPhone('p1', join());
    const [welcome] = env.link.toPhone('p1');
    expect(welcome?.type === 'welcome' && welcome.menu.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
  });
});
