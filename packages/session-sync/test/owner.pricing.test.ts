import { describe, expect, it } from 'vitest';
import type { IntentAction, Menu, SessionMessage } from '@phantom-hal/protocol';
import {
  applyMenuChange,
  applyPaymentResult,
  applyPricing,
  createClient,
  openSession,
  phoneJoined,
  phoneLeft,
  receive,
  receiveIntent,
  tick,
} from '../src/index';
import type { OwnerSession } from '../src/index';
import {
  addAmericano,
  addBagel,
  intentOf,
  kioskInit,
  must,
  nfcInit,
  openQr,
  pricedFor,
  qrInit,
  testMenu,
  welcomeFor,
  withPricing,
} from './fixtures';

const stateOf = (session: OwnerSession): SessionMessage => ({ type: 'state', state: session.state });

function accept(session: OwnerSession, action: IntentAction, from: 'phone' | 'kiosk' = 'kiosk') {
  const result = receiveIntent(session, intentOf(session, action), from, 1_000);
  expect(result.discarded, JSON.stringify(action)).toBeUndefined();
  return result;
}

const confirmAmount = (method: 'phone' | 'terminal'): IntentAction => ({ kind: 'confirm', stage: 'amount', method });

/** confirmAmount까지 간 세션. 금액을 담을지는 고를 수 있다. */
function atConfirmAmount(options: { priced: boolean; session?: OwnerSession } = { priced: true }): OwnerSession {
  let session = options.session ?? openQr();
  session = must(accept(session, addAmericano).session);
  session = must(accept(session, { kind: 'checkout' }).session);
  session = must(accept(session, { kind: 'confirm', stage: 'cart' }).session);
  return options.priced ? withPricing(session) : session;
}

describe('금액: 키오스크가 포트로 계산해 세션 상태에 담는다', () => {
  it('장바구니가 바뀌면 금액이 지워지고, 다시 계산하라는 신호(pricingNeeded)가 revision과 함께 나온다', () => {
    const first = accept(openQr(), addAmericano);
    expect(first.pricingNeeded).toEqual({ revision: 1 });
    const session = must(first.session);
    expect(session.state.pricing).toBeNull();
    expect(session.cartRevision).toBe(1);

    const priced = withPricing(session);
    expect(priced.state.pricing).toEqual(pricedFor(session));
    const second = accept(priced, addBagel);
    expect(second.pricingNeeded).toEqual({ revision: 2 });
    expect(must(second.session).state.pricing).toBeNull(); // 낡은 금액이 남지 않는다
  });

  it('장바구니를 바꾸지 않는 intent는 금액을 지우지 않고 다시 계산하라고도 하지 않는다', () => {
    const priced = withPricing(must(accept(openQr(), addAmericano).session));
    const nav = accept(priced, { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } });
    expect(nav.pricingNeeded).toBeUndefined();
    expect(must(nav.session).state.pricing).toEqual(priced.state.pricing);
    expect(must(nav.session).cartRevision).toBe(priced.cartRevision);
  });

  it('주문 방식을 바꿔도 다시 계산한다', () => {
    const priced = withPricing(must(accept(openQr(), addAmericano).session));
    const result = accept(priced, { kind: 'setOrderType', orderType: 'takeout' });
    expect(result.pricingNeeded).toEqual({ revision: priced.cartRevision + 1 });
    expect(must(result.session).state.pricing).toBeNull();
  });

  it('장바구니가 비면 다시 계산하라고 하지 않는다', () => {
    const session = must(accept(openQr(), addAmericano).session);
    const result = accept(session, { kind: 'setQuantity', lineId: 'line-1', quantity: 0 });
    expect(result.pricingNeeded).toBeUndefined();
    expect(must(result.session).state.pricing).toBeNull();
  });

  it('applyPricing: 포트가 계산한 금액을 그대로 상태에 담고 버전을 올려 양쪽에 보낸다', () => {
    const session = must(accept(openQr(), addAmericano).session);
    const pricing = { lines: [{ lineId: 'line-1', amount: 4500, discount: 0 }], total: 4500 };
    const result = applyPricing(session, pricing, session.cartRevision, 2_000);
    const next = must(result.session);
    expect(next.state.pricing).toEqual(pricing);
    expect(next.state.version).toBe(session.state.version + 1);
    expect(result.outbound).toEqual([{ to: 'both', message: stateOf(next) }]);
    expect(result.discarded).toBeUndefined();
  });

  it('applyPricing: 계산하는 동안 장바구니가 또 바뀌었으면(revision이 다르면) 낡은 결과로 보고 버린다', () => {
    const first = must(accept(openQr(), addAmericano).session);
    const second = must(accept(first, addBagel).session);
    const result = applyPricing(second, pricedFor(first), first.cartRevision, 2_000);
    expect(result.discarded).toBe('stale');
    expect(must(result.session)).toBe(second);
    expect(result.outbound).toEqual([]);
  });

  it('applyPricing: 줄 번호가 지금 장바구니와 맞지 않으면 버린다', () => {
    const session = must(accept(openQr(), addAmericano).session);
    const wrong = { lines: [{ lineId: 'line-9', amount: 1, discount: 0 }], total: 1 };
    const result = applyPricing(session, wrong, session.cartRevision, 2_000);
    expect(result.discarded).toBe('invalid');
    expect(must(result.session).state.pricing).toBeNull();
  });

  it('applyPricing: 이미 같은 금액이 담겨 있으면 아무것도 바꾸지 않는다', () => {
    const priced = withPricing(must(accept(openQr(), addAmericano).session));
    const result = applyPricing(priced, pricedFor(priced), priced.cartRevision, 2_000);
    expect(result.session).toBe(priced);
    expect(result.outbound).toEqual([]);
    expect(result.discarded).toBeUndefined();
  });

  it('applyPricing은 활동이 아니다', () => {
    const session = must(accept(openQr(), addAmericano).session);
    const next = must(applyPricing(session, pricedFor(session), session.cartRevision, 99_000).session);
    expect(next.lastActivityAt).toBe(session.lastActivityAt);
  });

  it('장바구니 항목의 가격이 바뀌면 금액을 지우고 다시 계산하라고 한다. 항목이 아닌 가격 변경은 건드리지 않는다', () => {
    const priced = withPricing(must(accept(openQr(), addAmericano).session));
    const changed = applyMenuChange(priced, [{ kind: 'price', itemId: 'americano', price: 5_000 }], 3_000);
    expect(must(changed.session).state.pricing).toBeNull();
    expect(changed.pricingNeeded).toEqual({ revision: priced.cartRevision + 1 });
    expect(changed.outbound.map((out) => out.message.type)).toEqual(['menuChanged', 'state']);

    const other = applyMenuChange(priced, [{ kind: 'price', itemId: 'bagel', price: 5_000 }], 3_000);
    expect(must(other.session).state.pricing).toEqual(priced.state.pricing);
    expect(other.pricingNeeded).toBeUndefined();
  });

  it('결제 중에는 메뉴 가격이 바뀌어도 금액을 지우지 않는다', () => {
    const paying = must(accept(atConfirmAmount(), confirmAmount('terminal')).session);
    const changed = applyMenuChange(paying, [{ kind: 'price', itemId: 'americano', price: 9_999 }], 3_000);
    expect(must(changed.session).state.pricing).toEqual(paying.state.pricing);
    expect(changed.pricingNeeded).toBeUndefined();
  });
});

describe('금액 확인과 결제 수단', () => {
  it('금액이 아직 없으면 금액 확인을 받지 않는다(금액을 보지 않고 확인하게 하지 않는다)', () => {
    const session = atConfirmAmount({ priced: false });
    expect(session.state.paymentStage).toBe('confirmAmount');
    const result = receiveIntent(session, intentOf(session, confirmAmount('terminal')), 'kiosk', 1_000);
    expect(result.discarded).toBe('invalid');
    expect(must(result.session).state.paymentStage).toBe('confirmAmount');
    expect(result.enteredPaying).toBeUndefined();
  });

  it('금액이 있으면 고른 결제 수단과 함께 결제 중이 된다', () => {
    for (const method of ['terminal', 'phone'] as const) {
      const result = accept(atConfirmAmount(), confirmAmount(method), 'phone');
      const next = must(result.session);
      expect(next.state.paymentStage).toBe('paying');
      expect(next.state.paymentMethod).toBe(method);
      expect(result.enteredPaying).toBe(true);
    }
  });

  it('고른 결제 수단은 결제 중에만 생기고, 결제 중에는 바뀌지 않는다', () => {
    const session = atConfirmAmount();
    expect(session.state.paymentMethod).toBeNull();
    const paying = must(accept(session, confirmAmount('terminal')).session);
    expect(paying.state.paymentMethod).toBe('terminal');
    // 결제 중에는 화면 이동도 버리므로 수단이 그대로다.
    const result = receiveIntent(paying, intentOf(paying, { kind: 'navigate', screen: { categoryId: null, itemId: null } }), 'kiosk', 1);
    expect(result.discarded).toBe('paymentInProgress');
    expect(must(result.session).state.paymentMethod).toBe('terminal');
  });

  it('실패 뒤 재시도로 금액 확인에 돌아가면 고른 수단을 지우고, 다시 골라야 한다', () => {
    const paying = must(accept(atConfirmAmount(), confirmAmount('terminal')).session);
    const failed = must(applyPaymentResult(paying, false, 2_000).session);
    expect(failed.state.paymentStage).toBe('failed');
    expect(failed.state.paymentMethod).toBe('terminal'); // 실패 안내에는 어떤 수단이었는지 남는다
    const retry = must(accept(failed, { kind: 'checkout' }).session);
    expect(retry.state.paymentStage).toBe('confirmAmount');
    expect(retry.state.paymentMethod).toBeNull();
    expect(retry.state.pricing).toEqual(failed.state.pricing); // 장바구니가 같으니 금액도 그대로다
    const again = must(accept(retry, confirmAmount('phone'), 'phone').session);
    expect(again.state.paymentMethod).toBe('phone');
  });

  it('가게가 지원하지 않는 결제 수단은 받지 않는다', () => {
    const onlyTerminal: Menu = { ...testMenu, capabilities: ['dineIn', 'takeout', 'payAtTerminal'] };
    const session = atConfirmAmount({ priced: true, session: openSession(qrInit({ menu: onlyTerminal }), 0).session });
    const phone = receiveIntent(session, intentOf(session, confirmAmount('phone')), 'phone', 1_000);
    expect(phone.discarded).toBe('invalid');
    expect(accept(session, confirmAmount('terminal')).session?.state.paymentMethod).toBe('terminal');

    const onlyPhone: Menu = { ...testMenu, capabilities: ['dineIn', 'takeout', 'payOnPhone'] };
    const other = atConfirmAmount({ priced: true, session: openSession(qrInit({ menu: onlyPhone }), 0).session });
    expect(receiveIntent(other, intentOf(other, confirmAmount('terminal')), 'kiosk', 1_000).discarded).toBe('invalid');
  });

  it('폰 결제는 폰이 연결돼 있을 때만 고를 수 있다', () => {
    const left = must(phoneLeft(atConfirmAmount(), 1_500).session);
    const result = receiveIntent(left, intentOf(left, confirmAmount('phone')), 'kiosk', 2_000);
    expect(result.discarded).toBe('invalid');
    // 카드 단말기는 폰 없이도 된다.
    expect(accept(left, confirmAmount('terminal')).session?.state.paymentStage).toBe('paying');
  });

  it('폰 없는 쉬운 화면에서는 폰 결제를 받지 않는다', () => {
    let session = openSession(kioskInit(), 0).session;
    session = must(accept(session, addAmericano).session);
    session = must(accept(session, { kind: 'checkout' }).session);
    session = withPricing(must(accept(session, { kind: 'confirm', stage: 'cart' }).session));
    expect(receiveIntent(session, intentOf(session, confirmAmount('phone')), 'kiosk', 2_000).discarded).toBe('invalid');
    expect(accept(session, confirmAmount('terminal')).session?.state.paymentMethod).toBe('terminal');
  });

  it('금액이 지워진 뒤(장바구니를 고침)에는 다시 금액이 담길 때까지 금액 확인을 받지 않는다', () => {
    const edited = must(accept(atConfirmAmount(), { kind: 'setQuantity', lineId: 'line-1', quantity: 2 }).session);
    expect(edited.state.paymentStage).toBe('confirmCart'); // 확인이 무효가 되어 돌아간다
    expect(edited.state.pricing).toBeNull();
    const again = must(accept(edited, { kind: 'confirm', stage: 'cart' }).session);
    expect(again.state.paymentStage).toBe('confirmAmount');
    expect(receiveIntent(again, intentOf(again, confirmAmount('terminal')), 'kiosk', 2_000).discarded).toBe('invalid');
    expect(accept(withPricing(again), confirmAmount('terminal')).session?.state.paymentStage).toBe('paying');
  });
});

describe('화면 가림(setCover)', () => {
  it('시각장애 모드는 처음부터 가린다. 다른 모드는 아니다', () => {
    expect(openSession(qrInit({ mode: 'lowVision' }), 0).session.state.cover).toBe(true);
    for (const mode of ['senior', 'traveler', 'easy'] as const) {
      expect(openSession(qrInit({ mode }), 0).session.state.cover, mode).toBe(false);
    }
    expect(openSession(kioskInit(), 0).session.state.cover).toBe(false); // 쉬운 화면(폰 없음)
  });

  it('폰에서 온 setCover는 받아서 가림을 켜고 끈다', () => {
    const session = openQr();
    const on = accept(session, { kind: 'setCover', on: true }, 'phone');
    expect(must(on.session).state.cover).toBe(true);
    expect(must(on.session).state.version).toBe(session.state.version + 1);
    expect(on.outbound).toEqual([{ to: 'both', message: stateOf(must(on.session)) }]);
    const off = accept(must(on.session), { kind: 'setCover', on: false }, 'phone');
    expect(must(off.session).state.cover).toBe(false);
  });

  it('키오스크 화면에서 온 setCover는 받지 않는다(notAllowed)', () => {
    const session = openQr();
    const result = receiveIntent(session, intentOf(session, { kind: 'setCover', on: true }), 'kiosk', 1_000);
    expect(result.discarded).toBe('notAllowed');
    expect(must(result.session).state).toEqual(session.state);
    expect(result.outbound).toEqual([]);
  });

  it('연결 확인 대기 중에는 setCover도 버린다(가림은 연결 확인이 끝난 뒤에만 적용된다)', () => {
    const pending = openSession(nfcInit(), 0).session;
    const result = receiveIntent(pending, intentOf(pending, { kind: 'setCover', on: true }), 'phone', 1_000);
    expect(result.discarded).toBe('pairingPending');
    expect(must(result.session).state.cover).toBe(false);
  });

  it('결제 단계와 상관없이 받는다(결제 중에도 가림을 바꿀 수 있다)', () => {
    const paying = must(accept(atConfirmAmount(), confirmAmount('terminal')).session);
    const result = accept(paying, { kind: 'setCover', on: true }, 'phone');
    expect(must(result.session).state.cover).toBe(true);
    expect(must(result.session).state.paymentStage).toBe('paying');
  });

  it('setCover도 활동이다: 묻는 중이면 답이 된다', () => {
    const asking = must(tick(openQr(0), 180_000).session);
    const result = accept(asking, { kind: 'setCover', on: true }, 'phone');
    expect(must(result.session).state.idlePrompt).toBeNull();
  });
});

describe('welcome과 클라이언트의 메뉴', () => {
  it('세션을 열면 폰에게 표준 메뉴 전체를 담은 welcome을 보낸다', () => {
    const { session, outbound } = openSession(qrInit(), 0);
    expect(outbound[0]).toEqual({ to: 'phone', message: welcomeFor(session) });
    const welcome = outbound[0]!.message;
    expect(welcome.type === 'welcome' && welcome.menu).toEqual(testMenu);
  });

  it('다시 붙는 폰은 그동안의 메뉴 변경이 반영된 메뉴와 전체 상태를 welcome으로 받는다', () => {
    let session = openQr();
    session = must(phoneLeft(session, 1_000).session);
    session = must(applyMenuChange(session, [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }], 2_000).session);
    const result = receiveIntent(session, intentOf(session, addAmericano), 'kiosk', 3_000);
    session = must(result.session);
    const join = { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', reconnectToken: 'token-1' } as const;
    const welcome = phoneJoined(session, join, 4_000).outbound[0]!.message;
    expect(welcome.type).toBe('welcome');
    if (welcome.type === 'welcome') {
      expect(welcome.menu.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
      expect(welcome.state).toEqual(session.state);
    }
  });

  it('클라이언트: welcome으로 메뉴를 받고, menuChanged를 반영한다', () => {
    const { session, outbound } = openSession(qrInit(), 0);
    let phone = receive(createClient(), outbound[0]!.message);
    expect(phone.menu).toEqual(session.menu);
    phone = receive(phone, { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }] });
    expect(phone.menu?.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
    phone = receive(phone, { type: 'menuChanged', menuVersion: 2, changes: [{ kind: 'price', itemId: 'latte', price: 5_500 }] });
    expect(phone.menu?.items.find((item) => item.id === 'latte')?.price).toBe(5_500);
    // 메뉴는 원래 객체를 바꾸지 않는다.
    expect(testMenu.items.find((item) => item.id === 'bagel')?.soldOut).toBe(false);
  });

  it('클라이언트: 낡은 welcome은 최신 메뉴를 덮어쓰지 않는다', () => {
    const { session, outbound } = openSession(qrInit(), 0);
    const oldWelcome = outbound[0]!.message;
    const newer = must(accept(session, addAmericano).session);
    let phone = receive(createClient(), { type: 'state', state: newer.state });
    phone = receive(phone, { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }] }); // 메뉴가 아직 없어 무시
    expect(phone.menu).toBeNull();
    phone = receive(phone, oldWelcome); // 낡은 welcome: 상태는 받지 않지만 메뉴는 없으니 채워야 한다
    expect(phone.state?.version).toBe(newer.state.version);
    expect(phone.menu).toEqual(session.menu);
    // 이후 menuChanged가 반영된 뒤 다시 낡은 welcome이 오면 메뉴를 되돌리지 않는다.
    phone = receive(phone, { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }] });
    phone = receive(phone, oldWelcome);
    expect(phone.menu?.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
  });

  it('클라이언트: 키오스크 화면은 처음부터 메뉴를 넘겨 받을 수 있다', () => {
    const kiosk = createClient({ menu: testMenu });
    expect(kiosk.menu).toBe(testMenu);
    const changed = receive(kiosk, { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }] });
    expect(changed.menu?.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
  });
});

