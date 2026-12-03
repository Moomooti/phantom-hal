import { describe, expect, it } from 'vitest';
import type { IntentAction, Menu, SessionMessage } from '@phantom-hal/protocol';
import {
  applyMenuChange,
  applyPaymentResult,
  confirmPairing,
  endSession,
  openSession,
  phoneJoined,
  phoneLeft,
  receiveIntent,
  tick,
} from '../src/index';
import type { OwnerSession, StepResult } from '../src/index';
import {
  addAmericano,
  addBagel,
  intentOf,
  kioskInit,
  must,
  nfcInit,
  openNfc,
  openQr,
  pricedFor,
  qrInit,
  testMenu,
  welcomeFor,
  withPricing,
} from './fixtures';

const stateOf = (session: OwnerSession): SessionMessage => ({ type: 'state', state: session.state });

/** kiosk 화면에서 현재 버전 기준으로 intent를 보낸다. 반영되지 않으면 테스트를 실패시킨다. */
function accept(session: OwnerSession, action: IntentAction, from: 'phone' | 'kiosk' = 'kiosk', now = 1_000): OwnerSession {
  const result = receiveIntent(session, intentOf(session, action), from, now);
  expect(result.discarded, JSON.stringify(action)).toBeUndefined();
  return must(result.session);
}

function discard(session: OwnerSession, action: IntentAction, from: 'phone' | 'kiosk' = 'kiosk'): StepResult {
  const result = receiveIntent(session, intentOf(session, action), from, 1_000);
  expect(result.discarded, JSON.stringify(action)).toBeDefined();
  return result;
}

/** 장바구니에 줄이 둘 있는 QR 세션(version 2). */
function withCart(): OwnerSession {
  return accept(accept(openQr(), addAmericano), addBagel);
}

/** 확인 단계에 들어간 세션: checkout → confirmCart (version 3). */
function atConfirmCart(): OwnerSession {
  return accept(withCart(), { kind: 'checkout' });
}

/** confirm(cart)까지 한 세션: confirmAmount (version 4). */
function atConfirmAmount(): OwnerSession {
  // 키오스크가 포트로 계산한 금액이 담긴 뒤에야 금액 확인을 받는다.
  return withPricing(accept(atConfirmCart(), { kind: 'confirm', stage: 'cart' }));
}

/** confirm(amount)까지 한 세션: paying (version 5). */
function atPaying(): OwnerSession {
  return accept(atConfirmAmount(), { kind: 'confirm', stage: 'amount', method: 'terminal' });
}

describe('openSession', () => {
  it('NFC: 확인 대기와 4자리 코드로 시작하고, 폰에는 welcome(토큰 포함), 키오스크 화면에는 state를 보낸다', () => {
    const { session, outbound } = openSession(nfcInit(), 0);
    expect(session.state).toEqual({
      version: 0,
      screen: { categoryId: null, itemId: null },
      cart: [],
      orderType: 'dineIn',
      mode: 'senior',
      lang: 'ko',
      paymentStage: null,
      pairing: { status: 'pending', code: '0042' },
      idlePrompt: null,
      pricing: null,
      paymentMethod: null,
      cover: false,
      pricingError: false,
      assistantPrompt: null,
      menuVersion: 0,
    });
    expect(session.phone).toBe('connected');
    expect(session.reconnectToken).toBe('token-1');
    expect(outbound).toEqual([
      {
        to: 'phone',
        message: {
          type: 'welcome',
          storeName: '테스트카페',
          capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
          menu: testMenu,
          state: session.state,
          reconnectToken: 'token-1',
        },
      },
      { to: 'kiosk', message: stateOf(session) },
    ]);
  });

  it('QR: 처음부터 확인됨이다', () => {
    const { session } = openSession(qrInit(), 0);
    expect(session.state.pairing).toEqual({ status: 'confirmed' });
  });

  it('쉬운 화면(폰 없음): 폰도 토큰도 없고 키오스크 화면에만 state를 보내며 처음부터 확인됨이다', () => {
    const { session, outbound } = openSession(kioskInit(), 0);
    expect(session.phone).toBe('none');
    expect(session.reconnectToken).toBeNull();
    expect(session.state.pairing).toEqual({ status: 'confirmed' });
    expect(session.state.mode).toBe('easy');
    expect(outbound).toEqual([{ to: 'kiosk', message: stateOf(session) }]);
  });

  it('시간 초과 설정의 기본값은 3분과 30초이고, 바꿀 수 있다', () => {
    expect(openQr().config).toEqual({ idleTimeoutMs: 180_000, promptWaitMs: 30_000 });
    const custom = openSession(qrInit({ config: { idleTimeoutMs: 1_000 } }), 0).session;
    expect(custom.config).toEqual({ idleTimeoutMs: 1_000, promptWaitMs: 30_000 });
  });
});

describe('receiveIntent: 버전과 폐기', () => {
  it('반영하면 버전이 정확히 1 오르고 새 state를 양쪽에 보낸다', () => {
    const session = openQr();
    const result = receiveIntent(
      session,
      intentOf(session, { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } }),
      'phone',
      500,
    );
    const next = must(result.session);
    expect(next.state.version).toBe(1);
    expect(next.state.screen).toEqual({ categoryId: 'coffee', itemId: null });
    expect(next.lastActivityAt).toBe(500);
    expect(result.outbound).toEqual([{ to: 'both', message: stateOf(next) }]);
    expect(result.discarded).toBeUndefined();
  });

  it('설계서 장면: 키오스크에서 이미 담은 메뉴를 폰에서 또 눌러도 두 번 담기지 않는다', () => {
    const session = openQr(); // 두 화면 모두 version 0을 보고 있다
    const first = receiveIntent(session, intentOf(session, addAmericano, 0), 'kiosk', 1_000);
    const afterKiosk = must(first.session);
    // 폰은 아직 version 0 기준이다.
    const second = receiveIntent(afterKiosk, intentOf(afterKiosk, addAmericano, 0), 'phone', 1_001);

    expect(second.discarded).toBe('stale');
    expect(must(second.session).state.cart).toHaveLength(1);
    expect(must(second.session).state.version).toBe(1);
    // 폰(보낸 쪽)에만 최신 state를 다시 보낸다.
    expect(second.outbound).toEqual([{ to: 'phone', message: stateOf(afterKiosk) }]);
  });

  it('지난 버전 intent는 상태를 바꾸지 않고 보낸 쪽(키오스크 화면)에만 최신 state를 보낸다', () => {
    const session = accept(openQr(), addAmericano);
    const result = receiveIntent(session, intentOf(session, addBagel, 0), 'kiosk', 2_000);
    expect(result.discarded).toBe('stale');
    expect(must(result.session).state).toEqual(session.state);
    expect(result.outbound).toEqual([{ to: 'kiosk', message: stateOf(session) }]);
  });

  it('현재보다 높은 버전 기준 intent도 버리고 최신 state를 보낸 쪽에 보낸다', () => {
    const session = openQr();
    const result = receiveIntent(session, intentOf(session, addAmericano, 5), 'phone', 1_000);
    expect(result.discarded).toBe('versionAhead');
    expect(must(result.session).state).toEqual(session.state);
    expect(result.outbound).toEqual([{ to: 'phone', message: stateOf(session) }]);
  });

  it('baseVersion이 정수가 아니면 버리고 다시 보내지 않는다', () => {
    const session = openQr();
    for (const baseVersion of [0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = receiveIntent(session, intentOf(session, addAmericano, baseVersion), 'kiosk', 1_000);
      expect(result.discarded).toBe('invalid');
      expect(result.outbound).toEqual([]);
      expect(must(result.session).state).toEqual(session.state);
    }
  });

  it('버린 intent는 버전을 올리지 않는다', () => {
    const session = openQr();
    const result = discard(session, { kind: 'confirm', stage: 'cart' });
    expect(must(result.session).state.version).toBe(0);
    expect(result.outbound).toEqual([]);
  });

  it('입력으로 받은 세션을 바꾸지 않는다', () => {
    const session = openQr();
    const snapshot = structuredClone(session);
    receiveIntent(session, intentOf(session, addAmericano), 'kiosk', 1_000);
    expect(session).toEqual(snapshot);
  });
});

describe('receiveIntent: 장바구니 intent', () => {
  it('addItem은 항상 새 줄을 만들고, 줄 번호는 line-1, line-2 순서다', () => {
    const session = accept(accept(openQr(), addAmericano), addAmericano);
    expect(session.state.cart.map((line) => line.lineId)).toEqual(['line-1', 'line-2']);
    expect(session.state.cart[0]).toEqual({
      lineId: 'line-1',
      itemId: 'americano',
      selections: { temp: ['hot'], size: ['r'] },
      quantity: 1,
    });
  });

  it('보낸 selections를 복사해 담는다(나중에 바꿔도 상태가 안 바뀐다)', () => {
    const selections = { temp: ['hot'], size: ['r'] };
    const session = accept(openQr(), { kind: 'addItem', itemId: 'americano', selections, quantity: 1 });
    selections.temp.push('iced');
    expect(session.state.cart[0]?.selections.temp).toEqual(['hot']);
  });

  it.each<[string, IntentAction]>([
    ['없는 항목', { kind: 'addItem', itemId: 'nope', selections: {}, quantity: 1 }],
    ['품절 항목', { kind: 'addItem', itemId: 'sold', selections: {}, quantity: 1 }],
    ['수량 0', { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 0 }],
    ['음수 수량', { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: -1 }],
    ['소수 수량', { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 1.5 }],
    ['필수 옵션 그룹 빠짐', { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'] }, quantity: 1 }],
    ['없는 옵션 그룹', { kind: 'addItem', itemId: 'bagel', selections: { extra: ['x'] }, quantity: 1 }],
    ['없는 옵션', { kind: 'addItem', itemId: 'americano', selections: { temp: ['warm'], size: ['r'] }, quantity: 1 }],
    ['옵션 너무 많음', { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot', 'iced'], size: ['r'] }, quantity: 1 }],
    ['같은 옵션 중복', { kind: 'addItem', itemId: 'latte', selections: { shots: ['s1', 's1'] }, quantity: 1 }],
  ])('addItem: %s이면 버린다(invalid)', (_name, action) => {
    const session = openQr();
    const result = discard(session, action);
    expect(result.discarded).toBe('invalid');
    expect(must(result.session).state).toEqual(session.state);
  });

  it('addItem: 선택 옵션 그룹은 비워 둬도 된다(min 0)', () => {
    const session = accept(openQr(), { kind: 'addItem', itemId: 'latte', selections: {}, quantity: 1 });
    expect(session.state.cart).toHaveLength(1);
  });

  it('changeOption: 옵션을 바꾼다', () => {
    const session = accept(withCart(), { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['l'] });
    expect(session.state.cart[0]?.selections).toEqual({ temp: ['hot'], size: ['l'] });
    expect(session.state.cart[1]).toEqual(withCart().state.cart[1]);
  });

  it.each<[string, IntentAction]>([
    ['없는 줄', { kind: 'changeOption', lineId: 'line-9', groupId: 'size', optionIds: ['l'] }],
    ['없는 그룹', { kind: 'changeOption', lineId: 'line-1', groupId: 'nope', optionIds: ['l'] }],
    ['없는 옵션', { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['xl'] }],
    ['필수 그룹을 비움', { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: [] }],
    ['옵션 너무 많음', { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['r', 'l'] }],
  ])('changeOption: %s이면 버린다(invalid)', (_name, action) => {
    const session = withCart();
    const result = discard(session, action);
    expect(result.discarded).toBe('invalid');
    expect(must(result.session).state).toEqual(session.state);
  });

  it('setQuantity: 수량을 바꾸고, 0이면 줄을 장바구니에서 뺀다', () => {
    const changed = accept(withCart(), { kind: 'setQuantity', lineId: 'line-2', quantity: 5 });
    expect(changed.state.cart.map((line) => [line.lineId, line.quantity])).toEqual([
      ['line-1', 1],
      ['line-2', 5],
    ]);
    const removed = accept(withCart(), { kind: 'setQuantity', lineId: 'line-1', quantity: 0 });
    expect(removed.state.cart.map((line) => line.lineId)).toEqual(['line-2']);
  });

  it('setQuantity: 줄 번호는 한 번 쓰면 다시 쓰지 않는다', () => {
    const removed = accept(withCart(), { kind: 'setQuantity', lineId: 'line-2', quantity: 0 });
    const added = accept(removed, addBagel);
    expect(added.state.cart.map((line) => line.lineId)).toEqual(['line-1', 'line-3']);
  });

  it.each<[string, IntentAction]>([
    ['음수', { kind: 'setQuantity', lineId: 'line-1', quantity: -1 }],
    ['소수', { kind: 'setQuantity', lineId: 'line-1', quantity: 1.5 }],
    ['NaN', { kind: 'setQuantity', lineId: 'line-1', quantity: Number.NaN }],
    ['없는 줄', { kind: 'setQuantity', lineId: 'line-9', quantity: 1 }],
  ])('setQuantity: %s이면 버린다(invalid)', (_name, action) => {
    const session = withCart();
    const result = discard(session, action);
    expect(result.discarded).toBe('invalid');
    expect(must(result.session).state).toEqual(session.state);
  });

  it('setOrderType: 주문 방식을 바꾼다', () => {
    const session = accept(openQr(), { kind: 'setOrderType', orderType: 'takeout' });
    expect(session.state.orderType).toBe('takeout');
  });

  it('setOrderType: 가게가 지원하지 않는 주문 방식이면 버린다(invalid)', () => {
    const noTakeout: Menu = { ...testMenu, capabilities: ['dineIn', 'payAtTerminal'] };
    const session = openSession(qrInit({ menu: noTakeout }), 0).session;
    expect(discard(session, { kind: 'setOrderType', orderType: 'takeout' }).discarded).toBe('invalid');
  });

  it('navigate: 화면을 옮기고, 없는 분류나 항목이면 버린다', () => {
    const moved = accept(openQr(), { kind: 'navigate', screen: { categoryId: 'bread', itemId: 'bagel' } });
    expect(moved.state.screen).toEqual({ categoryId: 'bread', itemId: 'bagel' });
    const result = discard(openQr(), { kind: 'navigate', screen: { categoryId: 'nope', itemId: null } });
    expect(result.discarded).toBe('invalid');
  });
});

describe('결제 단계 (두 번 확인)', () => {
  it('checkout → confirm(cart) → confirm(amount) 순서로만 paying에 간다', () => {
    const cart = withCart();
    expect(cart.state.paymentStage).toBeNull();
    const confirmCart = accept(cart, { kind: 'checkout' });
    expect(confirmCart.state.paymentStage).toBe('confirmCart');
    const confirmAmount = withPricing(accept(confirmCart, { kind: 'confirm', stage: 'cart' }));
    expect(confirmAmount.state.paymentStage).toBe('confirmAmount');

    const result = receiveIntent(confirmAmount, intentOf(confirmAmount, { kind: 'confirm', stage: 'amount', method: 'terminal' }), 'phone', 1_000);
    expect(must(result.session).state.paymentStage).toBe('paying');
    expect(result.enteredPaying).toBe(true);
  });

  it('paying이 아닌 단계로 넘어갈 때는 enteredPaying이 없다', () => {
    const session = withCart();
    const result = receiveIntent(session, intentOf(session, { kind: 'checkout' }), 'kiosk', 1_000);
    expect(result.enteredPaying).toBeUndefined();
  });

  it('단계가 맞지 않는 confirm은 버린다(stageMismatch)', () => {
    expect(discard(withCart(), { kind: 'confirm', stage: 'cart' }).discarded).toBe('stageMismatch');
    expect(discard(withCart(), { kind: 'confirm', stage: 'amount', method: 'terminal' }).discarded).toBe('stageMismatch');
    expect(discard(atConfirmCart(), { kind: 'confirm', stage: 'amount', method: 'terminal' }).discarded).toBe('stageMismatch');
    expect(discard(atConfirmAmount(), { kind: 'confirm', stage: 'cart' }).discarded).toBe('stageMismatch');
  });

  it('checkout은 결제 전 단계에서 장바구니가 비어 있지 않을 때만 받는다', () => {
    expect(discard(openQr(), { kind: 'checkout' }).discarded).toBe('invalid');
    expect(discard(atConfirmCart(), { kind: 'checkout' }).discarded).toBe('stageMismatch');
    expect(discard(atConfirmAmount(), { kind: 'checkout' }).discarded).toBe('stageMismatch');
  });

  it('확인한 뒤 장바구니가 바뀌면 확인이 무효가 되어 confirmCart로 돌아간다', () => {
    const edits: IntentAction[] = [
      addAmericano,
      { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['l'] },
      { kind: 'setQuantity', lineId: 'line-1', quantity: 3 },
      { kind: 'setOrderType', orderType: 'takeout' },
    ];
    for (const edit of edits) {
      const next = accept(atConfirmAmount(), edit);
      expect(next.state.paymentStage, JSON.stringify(edit)).toBe('confirmCart');
    }
  });

  it('confirmCart에서 장바구니를 바꿔도 confirmCart에 머문다', () => {
    const next = accept(atConfirmCart(), { kind: 'setQuantity', lineId: 'line-1', quantity: 3 });
    expect(next.state.paymentStage).toBe('confirmCart');
  });

  it('확인 단계에서 장바구니가 비면 결제 전 단계로 돌아간다', () => {
    let session = atConfirmAmount();
    session = accept(session, { kind: 'setQuantity', lineId: 'line-1', quantity: 0 });
    expect(session.state.paymentStage).toBe('confirmCart');
    session = accept(session, { kind: 'setQuantity', lineId: 'line-2', quantity: 0 });
    expect(session.state.cart).toEqual([]);
    expect(session.state.paymentStage).toBeNull();
  });

  it('결제 화면에서 메뉴로 navigate하면 결제 전 단계로 돌아간다', () => {
    const toMenu: IntentAction = { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } };
    expect(accept(atConfirmCart(), toMenu).state.paymentStage).toBeNull();
    expect(accept(atConfirmAmount(), toMenu).state.paymentStage).toBeNull();
    // 결제 전 단계에서의 navigate는 단계를 건드리지 않는다.
    expect(accept(withCart(), toMenu).state.paymentStage).toBeNull();
  });

  it('결제 중에는 장바구니를 바꾸는 intent와 navigate를 버린다(paymentInProgress)', () => {
    const paying = atPaying();
    const blocked: IntentAction[] = [
      addAmericano,
      { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['l'] },
      { kind: 'setQuantity', lineId: 'line-1', quantity: 3 },
      { kind: 'setOrderType', orderType: 'takeout' },
      { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } },
    ];
    for (const action of blocked) {
      const result = discard(paying, action);
      expect(result.discarded, JSON.stringify(action)).toBe('paymentInProgress');
      expect(must(result.session).state).toEqual(paying.state);
    }
    expect(discard(paying, { kind: 'checkout' }).discarded).toBe('stageMismatch');
    expect(discard(paying, { kind: 'confirm', stage: 'amount', method: 'terminal' }).discarded).toBe('stageMismatch');
  });

  it('결제 결과: 성공이면 done, 실패이면 failed로 가고 state를 양쪽에 보낸다', () => {
    const success = applyPaymentResult(atPaying(), true, 2_000);
    expect(must(success.session).state.paymentStage).toBe('done');
    expect(must(success.session).state.version).toBe(atPaying().state.version + 1);
    expect(success.outbound).toEqual([{ to: 'both', message: stateOf(must(success.session)) }]);

    const failure = applyPaymentResult(atPaying(), false, 2_000);
    expect(must(failure.session).state.paymentStage).toBe('failed');
  });

  it('paying이 아닐 때 받은 결제 결과는 상태를 바꾸지 않는다(성공 없이는 done이 없다)', () => {
    for (const session of [openQr(), withCart(), atConfirmCart(), atConfirmAmount()]) {
      for (const success of [true, false]) {
        const result = applyPaymentResult(session, success, 2_000);
        expect(result.discarded).toBe('stageMismatch');
        expect(must(result.session).state).toEqual(session.state);
        expect(result.outbound).toEqual([]);
      }
    }
  });

  it('done 뒤에는 모든 intent를 버린다', () => {
    const done = must(applyPaymentResult(atPaying(), true, 2_000).session);
    expect(discard(done, addAmericano).discarded).toBe('stageMismatch');
    expect(discard(done, { kind: 'checkout' }).discarded).toBe('stageMismatch');
    expect(discard(done, { kind: 'navigate', screen: { categoryId: null, itemId: null } }).discarded).toBe('stageMismatch');
  });

  it('failed에서 checkout을 받으면 재시도다: confirmAmount로 돌아가 금액을 다시 확인한다(장바구니 확인은 유지)', () => {
    const failed = must(applyPaymentResult(atPaying(), false, 2_000).session);
    const retry = accept(failed, { kind: 'checkout' });
    expect(retry.state.paymentStage).toBe('confirmAmount');
    expect(retry.state.cart).toEqual(failed.state.cart); // 장바구니는 그대로, confirm(cart)를 다시 하지 않는다
    expect(retry.state.version).toBe(failed.state.version + 1);

    // 금액을 다시 확인해야 결제가 시작된다.
    const result = receiveIntent(retry, intentOf(retry, { kind: 'confirm', stage: 'amount', method: 'terminal' }), 'kiosk', 3_000);
    expect(must(result.session).state.paymentStage).toBe('paying');
    expect(result.enteredPaying).toBe(true);
    // 다시 결제에 성공하면 done에 이른다.
    const done = must(applyPaymentResult(must(result.session), true, 4_000).session);
    expect(done.state.paymentStage).toBe('done');
  });

  it('재시도는 몇 번이고 할 수 있다', () => {
    let session = atPaying();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      session = must(applyPaymentResult(session, false, 2_000).session);
      expect(session.state.paymentStage).toBe('failed');
      session = accept(session, { kind: 'checkout' });
      session = accept(session, { kind: 'confirm', stage: 'amount', method: 'terminal' });
      expect(session.state.paymentStage).toBe('paying');
    }
  });

  it('failed에서 장바구니가 비었으면 재시도(checkout)를 버린다(invalid)', () => {
    // 결제에 실패한 사이 메뉴가 모두 품절이 되어 장바구니가 비었다.
    const failed = must(applyPaymentResult(atPaying(), false, 2_000).session);
    const emptied = must(
      applyMenuChange(
        failed,
        [
          { kind: 'soldOut', itemId: 'americano', soldOut: true },
          { kind: 'soldOut', itemId: 'bagel', soldOut: true },
        ],
        2_500,
      ).session,
    );
    expect(emptied.state.cart).toEqual([]);
    expect(emptied.state.paymentStage).toBe('failed');
    expect(discard(emptied, { kind: 'checkout' }).discarded).toBe('invalid');
  });

  // 임시 규칙: failed에서 checkout과 navigate 말고 장바구니 변경과 confirm을 어떻게 다룰지는 아직 정해지지 않았다.
  it('failed에서는 navigate(결제 전 단계로 돌아감)와 checkout(재시도)만 받고 나머지는 임시로 버린다', () => {
    const failed = must(applyPaymentResult(atPaying(), false, 2_000).session);
    expect(discard(failed, addAmericano).discarded).toBe('stageMismatch');
    expect(discard(failed, { kind: 'confirm', stage: 'amount', method: 'terminal' }).discarded).toBe('stageMismatch');
    expect(discard(failed, { kind: 'confirm', stage: 'cart' }).discarded).toBe('stageMismatch');
    const back = accept(failed, { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } });
    expect(back.state.paymentStage).toBeNull();
  });
});

describe('연결 확인 (NFC 확인 대기)', () => {
  it('확인 대기 중에는 폰과 키오스크 화면 어느 쪽의 intent든 버리고 다시 보내지 않는다', () => {
    const session = openNfc();
    for (const from of ['phone', 'kiosk'] as const) {
      const result = receiveIntent(session, intentOf(session, addAmericano), from, 1_000);
      expect(result.discarded).toBe('pairingPending');
      expect(result.outbound).toEqual([]);
      expect(must(result.session).state).toEqual(session.state);
    }
    // 지난 버전 기준이어도 다시 보내지 않는다.
    const stale = receiveIntent(session, intentOf(session, addAmericano, -1), 'phone', 1_000);
    expect(stale.discarded).toBe('pairingPending');
    expect(stale.outbound).toEqual([]);
  });

  it('키오스크 화면 버튼을 누르면 확인됨이 되고, 버전이 오르고, state가 양쪽에 간다', () => {
    const result = confirmPairing(openNfc(), 3_000);
    const next = must(result.session);
    expect(next.state.pairing).toEqual({ status: 'confirmed' });
    expect(next.state.version).toBe(1);
    expect(result.outbound).toEqual([{ to: 'both', message: stateOf(next) }]);
  });

  it('확인된 뒤에는 intent를 받는다', () => {
    const confirmed = must(confirmPairing(openNfc(), 3_000).session);
    expect(accept(confirmed, addAmericano).state.cart).toHaveLength(1);
  });

  it('확인 대기가 아닐 때 버튼을 눌러도 아무 일도 없다', () => {
    const session = openQr();
    const result = confirmPairing(session, 3_000);
    expect(result.discarded).toBe('notPending');
    expect(must(result.session).state).toEqual(session.state);
    expect(result.outbound).toEqual([]);
  });

  it('확인 대기 중 버려진 intent는 활동이 아니다: 시간 초과 타이머가 새로 시작하지 않는다', () => {
    const session = openNfc(0);
    // 현장에 없는 사람이 계속 intent를 보낸다.
    let current = session;
    for (const [from, now] of [['phone', 60_000], ['kiosk', 120_000], ['phone', 170_000]] as const) {
      const result = receiveIntent(current, intentOf(current, addAmericano), from, now);
      expect(result.discarded).toBe('pairingPending');
      expect(result.session).toBe(current); // 세션이 아예 바뀌지 않는다
      expect(must(result.session).lastActivityAt).toBe(0);
      current = must(result.session);
    }
    // 처음 열린 시각부터 3분이 지나면 묻는다.
    expect(must(tick(current, 180_000).session).state.idlePrompt).toEqual({ deadlineAt: 210_000 });
  });

  it('묻는 중에 확인 대기의 intent가 와도 답이 아니다: 마감이 지나면 끊긴다', () => {
    const asking = must(tick(openNfc(0), 180_000).session);
    const result = receiveIntent(asking, intentOf(asking, addAmericano), 'phone', 200_000);
    expect(result.discarded).toBe('pairingPending');
    expect(result.session).toBe(asking);
    expect(result.outbound).toEqual([]);
    expect(tick(must(result.session), 210_000).session).toBeNull();
  });

  it('확인 버튼은 새 메시지를 만들지 않는다(state 하나뿐)', () => {
    const result = confirmPairing(openNfc(), 3_000);
    expect(result.outbound.map((out) => out.message.type)).toEqual(['state']);
  });
});

describe('폰 연결, 거부, 재연결', () => {
  it('폰이 끊겨도 키오스크 화면은 계속 쓸 수 있고, state는 키오스크 화면에만 간다', () => {
    const left = must(phoneLeft(openQr(), 1_000).session);
    expect(left.phone).toBe('disconnected');
    const result = receiveIntent(left, intentOf(left, addAmericano), 'kiosk', 2_000);
    expect(must(result.session).state.cart).toHaveLength(1);
    expect(result.outbound).toEqual([{ to: 'kiosk', message: stateOf(must(result.session)) }]);
  });

  it('끊긴 폰에서 온 intent는 버린다(notConnected)', () => {
    const left = must(phoneLeft(openQr(), 1_000).session);
    const result = receiveIntent(left, intentOf(left, addAmericano), 'phone', 2_000);
    expect(result.discarded).toBe('notConnected');
    expect(must(result.session).state).toEqual(left.state);
    expect(must(result.session).lastActivityAt).toBe(left.lastActivityAt); // 활동으로 치지 않는다
  });

  it('토큰이 맞는 join은 같은 폰의 재접속이다: 폰을 연결 상태로 되돌리고 전체 state를 보낸다', () => {
    let session = accept(openQr(), addAmericano);
    session = must(phoneLeft(session, 1_000).session);
    session = accept(session, addBagel); // 끊긴 동안 키오스크 화면에서 담음
    const result = phoneJoined(
      session,
      { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', lastVersion: 1, reconnectToken: 'token-1' },
      3_000,
    );
    const next = must(result.session);
    expect(next.phone).toBe('connected');
    expect(next.state).toEqual(session.state); // 상태는 바뀌지 않는다
    expect(result.outbound).toEqual([{ to: 'phone', message: welcomeFor(next) }]);
    expect(result.discarded).toBeUndefined();
  });

  it('lastVersion이 현재와 같아도, 틀려도 전체 state를 다시 보낸다', () => {
    const left = must(phoneLeft(accept(openQr(), addAmericano), 1_000).session);
    for (const lastVersion of [0, 1, 99, undefined]) {
      const result = phoneJoined(
        left,
        { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', lastVersion, reconnectToken: 'token-1' },
        3_000,
      );
      expect(result.outbound).toEqual([{ to: 'phone', message: welcomeFor(must(result.session)) }]);
    }
  });

  it('토큰이 없거나 다른 join은 거부한다: join을 보낸 쪽에만 end(busy)를 보내고 세션은 그대로다', () => {
    const connected = accept(openQr(), addAmericano);
    const left = must(phoneLeft(connected, 1_000).session);
    for (const session of [connected, left]) {
      for (const reconnectToken of [undefined, 'wrong', '']) {
        const result = phoneJoined(
          session,
          { type: 'join', kioskId: 'k', mode: 'traveler', lang: 'en', reconnectToken },
          3_000,
        );
        expect(result.discarded).toBe('busy');
        expect(result.outbound).toEqual([{ to: 'joiner', message: { type: 'end', reason: 'busy' } }]);
        expect(must(result.session)).toEqual(session);
      }
    }
  });

  it('폰 없는 세션(쉬운 화면)에 붙으려는 폰도 거부한다', () => {
    const session = openSession(kioskInit(), 0).session;
    const result = phoneJoined(session, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', reconnectToken: 'x' }, 1_000);
    expect(result.discarded).toBe('busy');
    expect(result.outbound).toEqual([{ to: 'joiner', message: { type: 'end', reason: 'busy' } }]);
  });

  it('끊긴 폰의 자리는 세션이 끝날 때까지 비우지 않는다: 새 폰은 거부되고 원래 폰은 돌아올 수 있다', () => {
    const left = must(phoneLeft(openQr(), 1_000).session);
    expect(phoneJoined(left, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko' }, 2_000).discarded).toBe('busy');
    const back = phoneJoined(left, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', reconnectToken: 'token-1' }, 3_000);
    expect(must(back.session).phone).toBe('connected');
  });

  it('재접속은 활동으로 치지 않는다', () => {
    const left = must(phoneLeft(openQr(5_000), 6_000).session);
    const back = phoneJoined(left, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', reconnectToken: 'token-1' }, 9_000);
    expect(must(back.session).lastActivityAt).toBe(5_000);
  });
});

describe('시간 초과', () => {
  it('활동 없이 3분이 되기 전에는 아무 일도 없다', () => {
    const session = openQr(0);
    const result = tick(session, 179_999);
    expect(result.session).toBe(session);
    expect(result.outbound).toEqual([]);
  });

  it('3분 동안 활동이 없으면 먼저 묻는다: 마감 시각(30초 뒤)을 담은 state를 양쪽에 보낸다', () => {
    const result = tick(openQr(0), 180_000);
    const next = must(result.session);
    expect(next.state.idlePrompt).toEqual({ deadlineAt: 210_000 });
    expect(next.state.version).toBe(1);
    expect(result.outbound).toEqual([{ to: 'both', message: stateOf(next) }]);
  });

  it('이미 묻는 중이면 마감 전에는 다시 묻지 않는다', () => {
    const asking = must(tick(openQr(0), 180_000).session);
    const result = tick(asking, 209_999);
    expect(result.session).toBe(asking);
    expect(result.outbound).toEqual([]);
  });

  it('묻고 30초 안에 답이 없으면 end(timeout)을 양쪽에 보내고 세션을 버린다', () => {
    const asking = must(tick(openQr(0), 180_000).session);
    const result = tick(asking, 210_000);
    expect(result.session).toBeNull();
    expect(result.outbound).toEqual([{ to: 'both', message: { type: 'end', reason: 'timeout' } }]);
  });

  it('묻는 중에 intent가 오면 답이다: 묻기를 끝내고 반영한다', () => {
    const asking = must(tick(openQr(0), 180_000).session);
    const next = accept(asking, addAmericano, 'phone', 190_000);
    expect(next.state.idlePrompt).toBeNull();
    expect(next.state.cart).toHaveLength(1);
    expect(next.state.version).toBe(2);
    // 타이머가 새로 시작한다.
    expect(tick(next, 190_000 + 179_999).session).toBe(next);
    expect(must(tick(next, 190_000 + 180_000).session).state.idlePrompt).not.toBeNull();
  });

  it('묻는 중에 온 intent는 버려도 답이다: 묻기를 끝내고 버전이 오르고 state가 양쪽에 간다', () => {
    const asking = must(tick(openQr(0), 180_000).session);
    const result = receiveIntent(asking, intentOf(asking, { kind: 'checkout' }), 'kiosk', 190_000); // 빈 장바구니라 버려짐
    expect(result.discarded).toBe('invalid');
    const next = must(result.session);
    expect(next.state.idlePrompt).toBeNull();
    expect(next.state.version).toBe(asking.state.version + 1);
    expect(result.outbound).toEqual([{ to: 'both', message: stateOf(next) }]);
    expect(next.lastActivityAt).toBe(190_000);
  });

  it('묻고 있지 않을 때 버려진 intent도 활동이라 타이머가 새로 시작한다', () => {
    const session = openQr(0);
    const result = receiveIntent(session, intentOf(session, { kind: 'checkout' }), 'kiosk', 100_000);
    expect(result.discarded).toBe('invalid');
    expect(must(result.session).lastActivityAt).toBe(100_000);
    expect(tick(must(result.session), 100_000 + 179_999).outbound).toEqual([]);
  });

  it('연결 확인 대기 중에도 같은 규칙이 적용된다', () => {
    const asking = must(tick(openNfc(), 180_000).session);
    expect(asking.state.idlePrompt).not.toBeNull();
    expect(tick(asking, 210_000).session).toBeNull();
    // 확인 버튼을 누르면 답이다.
    const answered = must(confirmPairing(asking, 190_000).session);
    expect(answered.state.idlePrompt).toBeNull();
    expect(answered.state.pairing).toEqual({ status: 'confirmed' });
  });

  it('결제 중에는 시간 초과로 끊거나 묻지 않는다', () => {
    const paying = atPaying();
    const result = tick(paying, 10_000_000);
    expect(result.session).toBe(paying);
    expect(result.outbound).toEqual([]);
  });

  it('결제 결과를 받으면 활동이다', () => {
    const done = must(applyPaymentResult(atPaying(), true, 50_000).session);
    expect(done.lastActivityAt).toBe(50_000);
  });

  it('제한 시간 설정을 바꿀 수 있다', () => {
    const session = openSession(qrInit({ config: { idleTimeoutMs: 1_000, promptWaitMs: 500 } }), 0).session;
    const asking = must(tick(session, 1_000).session);
    expect(asking.state.idlePrompt).toEqual({ deadlineAt: 1_500 });
    expect(tick(asking, 1_500).session).toBeNull();
  });

  it('폰이 끊겨 있어도 타이머는 돈다: 묻기와 end는 키오스크 화면에만 간다', () => {
    const left = must(phoneLeft(openQr(0), 1_000).session);
    const asking = tick(left, 180_000);
    expect(asking.outbound.map((out) => out.to)).toEqual(['kiosk']);
    const ended = tick(must(asking.session), 210_000);
    expect(ended.outbound).toEqual([{ to: 'kiosk', message: { type: 'end', reason: 'timeout' } }]);
  });
});

describe('메뉴 변경', () => {
  it('품절이 되면 장바구니에서 그 항목을 빼고 menuChanged와 state를 양쪽에 보낸다', () => {
    const session = withCart();
    const result = applyMenuChange(session, [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }], 5_000);
    const next = must(result.session);
    expect(next.state.cart.map((line) => line.itemId)).toEqual(['americano']);
    expect(next.state.version).toBe(session.state.version + 1);
    expect(next.menu.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
    expect(result.outbound).toEqual([
      {
        to: 'both',
        message: { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }] },
      },
      { to: 'both', message: stateOf(next) },
    ]);
  });

  it('품절이 된 항목은 더 담을 수 없고, 다시 판매하면 담을 수 있다', () => {
    let session = must(applyMenuChange(openQr(), [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }], 1_000).session);
    expect(discard(session, addBagel).discarded).toBe('invalid');
    session = must(applyMenuChange(session, [{ kind: 'soldOut', itemId: 'bagel', soldOut: false }], 2_000).session);
    expect(accept(session, addBagel).state.cart).toHaveLength(1);
  });

  it('확인 단계 중에 품절이나 가격 변경이 장바구니에 닿으면 confirmCart로 돌아간다', () => {
    const soldOut = must(
      applyMenuChange(atConfirmAmount(), [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }], 5_000).session,
    );
    expect(soldOut.state.paymentStage).toBe('confirmCart');

    const priceChange = applyMenuChange(atConfirmAmount(), [{ kind: 'price', itemId: 'americano', price: 5_000 }], 5_000);
    const next = must(priceChange.session);
    expect(next.state.paymentStage).toBe('confirmCart');
    expect(next.menu.items.find((item) => item.id === 'americano')?.price).toBe(5_000);
    expect(priceChange.outbound.map((out) => out.message.type)).toEqual(['menuChanged', 'state']);
  });

  it('장바구니에 없는 항목의 가격 변경은 메뉴 버전만 올리고 장바구니·단계·금액은 그대로다', () => {
    const session = atConfirmAmount();
    const result = applyMenuChange(session, [{ kind: 'price', itemId: 'latte', price: 5_500 }], 5_000);
    expect(must(result.session).state).toEqual({
      ...session.state,
      version: session.state.version + 1,
      menuVersion: session.state.menuVersion + 1,
    });
    expect(result.outbound.map((out) => out.message.type)).toEqual(['menuChanged', 'state']);
    expect(must(result.session).menu.items.find((item) => item.id === 'latte')?.price).toBe(5_500);
  });

  it('결제 전 단계에서 장바구니 항목의 가격이 바뀌면 메뉴 버전만 오르고 장바구니는 그대로다(금액은 포트가 다시 계산한다)', () => {
    const session = withCart();
    const result = applyMenuChange(session, [{ kind: 'price', itemId: 'americano', price: 6_000 }], 5_000);
    expect(must(result.session).state).toEqual({
      ...session.state,
      version: session.state.version + 1,
      menuVersion: session.state.menuVersion + 1,
    });
    expect(result.outbound.map((out) => out.message.type)).toEqual(['menuChanged', 'state']);
  });

  it('확인 단계에서 장바구니가 모두 품절로 비면 결제 전 단계로 돌아간다', () => {
    const changes = [
      { kind: 'soldOut', itemId: 'americano', soldOut: true },
      { kind: 'soldOut', itemId: 'bagel', soldOut: true },
    ] as const;
    const next = must(applyMenuChange(atConfirmAmount(), [...changes], 5_000).session);
    expect(next.state.cart).toEqual([]);
    expect(next.state.paymentStage).toBeNull();
  });

  it('결제 중에는 장바구니와 결제 단계를 건드리지 않는다. 메뉴와 menuChanged만 반영한다', () => {
    const paying = atPaying();
    const result = applyMenuChange(paying, [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }], 5_000);
    expect(must(result.session).state).toEqual({
      ...paying.state,
      version: paying.state.version + 1,
      menuVersion: paying.state.menuVersion + 1,
    });
    expect(must(result.session).menu.items.find((item) => item.id === 'bagel')?.soldOut).toBe(true);
    expect(result.outbound.map((out) => out.message.type)).toEqual(['menuChanged', 'state']);
  });

  it('메뉴 변경은 활동으로 치지 않는다', () => {
    const session = openQr(1_000);
    const result = applyMenuChange(session, [{ kind: 'price', itemId: 'bagel', price: 3_500 }], 9_000);
    expect(must(result.session).lastActivityAt).toBe(1_000);
  });
});

describe('세션 종료', () => {
  it('end를 양쪽에 보내고 세션을 버린다', () => {
    const result = endSession(withCart(), 'cancelled');
    expect(result.session).toBeNull();
    expect(result.outbound).toEqual([{ to: 'both', message: { type: 'end', reason: 'cancelled' } }]);
  });

  it('완료, 취소, 시간 초과 사유를 담는다', () => {
    for (const reason of ['completed', 'cancelled', 'timeout'] as const) {
      expect(endSession(openQr(), reason).outbound).toEqual([{ to: 'both', message: { type: 'end', reason } }]);
    }
  });

  it('폰이 끊겨 있거나 폰 없는 세션이면 키오스크 화면에만 보낸다', () => {
    const left = must(phoneLeft(openQr(), 1_000).session);
    expect(endSession(left, 'cancelled').outbound.map((out) => out.to)).toEqual(['kiosk']);
    const easy = openSession(kioskInit(), 0).session;
    expect(endSession(easy, 'completed').outbound.map((out) => out.to)).toEqual(['kiosk']);
  });

  it('끝난 세션의 재접속 토큰으로 join하면 end(expired)를 join을 보낸 쪽에만 보낸다', () => {
    const ended = endSession(withCart(), 'cancelled').session;
    const result = phoneJoined(
      ended,
      { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', lastVersion: 3, reconnectToken: 'token-1' },
      9_000,
    );
    expect(result.session).toBeNull();
    expect(result.outbound).toEqual([{ to: 'joiner', message: { type: 'end', reason: 'expired' } }]);
    expect(result.discarded).toBe('ended');
  });

  it('끝난 세션에 토큰 없이 join하면 아무 답도 하지 않는다(새 폰의 첫 접속은 호출하는 쪽이 새 세션으로 연다)', () => {
    const result = phoneJoined(null, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko' }, 9_000);
    expect(result).toEqual({ session: null, outbound: [], discarded: 'ended' });
  });

  it('끝난 세션(null)은 어떤 호출도 받지 않는다', () => {
    const ended = endSession(withCart(), 'completed').session;
    expect(ended).toBeNull();
    const join = { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko' } as const;
    const results = [
      receiveIntent(ended, { type: 'intent', baseVersion: 0, action: addAmericano }, 'kiosk', 1),
      confirmPairing(ended, 1),
      applyPaymentResult(ended, true, 1),
      phoneJoined(ended, join, 1),
      phoneLeft(ended, 1),
      applyMenuChange(ended, [], 1),
      tick(ended, 1),
      endSession(ended, 'cancelled'),
    ];
    for (const result of results) {
      expect(result).toEqual({ session: null, outbound: [], discarded: 'ended' });
    }
  });
});
