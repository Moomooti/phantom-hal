import { describe, expect, it } from 'vitest';
import type { AssistantPrompt, IntentAction, SessionMessage } from '@phantom-hal/protocol';
import {
  addItemFromChoice,
  applyMenuChange,
  applyPricing,
  assistantPromptValid,
  itemScreenForChoice,
  createClient,
  createJoin,
  openSession,
  parseSessionMessage,
  pricingFailed,
  receive,
  receiveIntent,
} from '../src/index';
import type { OwnerSession } from '../src/index';
import { addAmericano, intentOf, must, openNfc, openQr, pricedFor, qrInit, testMenu } from './fixtures';

function step(session: OwnerSession, action: IntentAction, from: 'phone' | 'kiosk' = 'phone') {
  return receiveIntent(session, intentOf(session, action), from, 1_000);
}

function accepted(session: OwnerSession, action: IntentAction, from: 'phone' | 'kiosk' = 'phone'): OwnerSession {
  const result = step(session, action, from);
  expect(result.discarded, JSON.stringify(action)).toBeUndefined();
  return must(result.session);
}

const noBase = { itemId: null, groupId: null, selections: {}, quantity: 1 };
const choices: AssistantPrompt = { kind: 'choices', text: '어느 빵이요?', choiceIds: ['bagel', 'latte'], base: noBase };
const ask: AssistantPrompt = {
  kind: 'ask',
  text: '온도는요?',
  choiceIds: ['hot', 'iced'],
  base: { itemId: 'americano', groupId: 'temp', selections: { size: ['l'] }, quantity: 2 },
};
const p = (kind: 'ask' | 'choices', text: string, choiceIds: string[], base = kind === 'ask' ? ask.base : noBase): AssistantPrompt => ({
  kind,
  text,
  choiceIds,
  base,
});

describe('도우미 물음 (assistantPrompt, 설계서 보완)', () => {
  it('폰의 setAssistantPrompt로 두 화면의 상태에 담기고, null로 지운다', () => {
    let session = openQr();
    const result = step(session, { kind: 'setAssistantPrompt', prompt: choices });
    session = must(result.session);
    expect(session.state.assistantPrompt).toEqual(choices);
    expect(result.outbound.map((out) => out.to)).toEqual(['both']);
    session = accepted(session, { kind: 'setAssistantPrompt', prompt: ask });
    expect(session.state.assistantPrompt).toEqual(ask);
    session = accepted(session, { kind: 'setAssistantPrompt', prompt: null });
    expect(session.state.assistantPrompt).toBeNull();
  });

  it('키오스크 화면에서 온 것은 notAllowed', () => {
    expect(step(openQr(), { kind: 'setAssistantPrompt', prompt: choices }, 'kiosk').discarded).toBe('notAllowed');
  });

  it('보기 id가 메뉴에 없거나, 품절 후보이거나, 글이 비었거나 길거나, 보기 개수가 틀리면 invalid', () => {
    const soldOutMenu = applyMenuChange(openQr(), [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }], 1);
    const bad: AssistantPrompt[] = [
      p('choices', '?', ['pizza', 'bagel']),
      p('choices', '?', ['hot']),
      p('ask', '?', ['bagel']),
      p('ask', '', ['hot']),
      p('ask', 'x'.repeat(201), ['hot']),
      p('ask', '?', []),
      p('ask', '?', ['hot', 'hot']),
      p('ask', '?', Array.from({ length: 11 }, (_, i) => `o${i}`)),
      // 담을 내용이 틀림
      p('ask', '?', ['s1'], { itemId: 'americano', groupId: 'temp', selections: {}, quantity: 1 }), // 다른 그룹의 보기
      p('ask', '?', ['hot'], { itemId: 'americano', groupId: 'temp', selections: { temp: ['iced'] }, quantity: 1 }), // 묻는 그룹을 이미 고름
      p('ask', '?', ['hot'], { itemId: 'americano', groupId: 'temp', selections: { size: ['r', 'l'] }, quantity: 1 }), // max 초과
      p('ask', '?', ['hot'], { itemId: 'pizza', groupId: 'temp', selections: {}, quantity: 1 }),
      p('ask', '?', ['hot'], { itemId: null, groupId: null, selections: {}, quantity: 1 }),
      p('ask', '?', ['hot'], { itemId: 'americano', groupId: 'temp', selections: {}, quantity: 21 }),
      p('choices', '?', ['bagel'], { itemId: 'bagel', groupId: null, selections: {}, quantity: 1 }),
      p('choices', '?', ['bagel', 'latte'], { itemId: null, groupId: null, selections: { temp: ['hot'] }, quantity: 1 }),
    ];
    for (const prompt of bad) {
      expect(step(openQr(), { kind: 'setAssistantPrompt', prompt }).discarded, JSON.stringify(prompt)).toBe('invalid');
    }
    expect(
      step(must(soldOutMenu.session), { kind: 'setAssistantPrompt', prompt: p('choices', '?', ['bagel']) }).discarded,
    ).toBe('invalid');
    expect(assistantPromptValid(testMenu, choices)).toBe(true);
    expect(assistantPromptValid(testMenu, ask)).toBe(true);
  });

  it('결제 단계에서는 보일 수 없고, checkout이 물음을 지운다. 지우기는 언제든 된다', () => {
    let session = accepted(openQr(), { kind: 'setAssistantPrompt', prompt: choices });
    session = accepted(session, addAmericano, 'kiosk');
    session = accepted(session, { kind: 'checkout' }, 'kiosk');
    expect(session.state.assistantPrompt).toBeNull();
    expect(step(session, { kind: 'setAssistantPrompt', prompt: choices }).discarded).toBe('stageMismatch');
    session = accepted(session, { kind: 'setAssistantPrompt', prompt: null });
  });

  it('연결 확인 대기 중에는 다른 intent처럼 버린다', () => {
    expect(step(openNfc(), { kind: 'setAssistantPrompt', prompt: choices }).discarded).toBe('pairingPending');
  });
});

describe('키오스크 화면에서 보기 고르기 (새 intent 없음, 설계서 보완)', () => {
  it('후보: 고른 항목을 물음의 수량으로 담는 addItem을 만든다. 필수 옵션이 모자라면 null(항목 화면으로)', () => {
    const two = { ...choices, base: { ...noBase, quantity: 2 } };
    expect(addItemFromChoice(testMenu, two, 'bagel')).toEqual({ kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 2 });
    expect(addItemFromChoice(testMenu, p('choices', '?', ['americano', 'bagel']), 'americano')).toBeNull();
    expect(itemScreenForChoice(testMenu, p('choices', '?', ['americano', 'bagel']), 'americano')).toEqual({
      categoryId: 'coffee',
      itemId: 'americano',
    });
    expect(addItemFromChoice(testMenu, two, 'pizza')).toBeNull();
  });

  it('되물음: 물음의 항목과 고른 옵션, 고른 보기로 담는다', () => {
    expect(addItemFromChoice(testMenu, ask, 'iced')).toEqual({
      kind: 'addItem',
      itemId: 'americano',
      selections: { temp: ['iced'], size: ['l'] },
      quantity: 2,
    });
    const missingSize = { ...ask, base: { ...ask.base, selections: {} } };
    expect(addItemFromChoice(testMenu, missingSize, 'iced')).toBeNull();
  });

  it('키오스크 화면의 addItem·navigate가 반영되면 물음이 지워지고, 폰의 것은 지우지 않는다', () => {
    let session = accepted(openQr(), { kind: 'setAssistantPrompt', prompt: ask });
    const action = must(addItemFromChoice(testMenu, ask, 'hot'));
    const fromPhone = accepted(session, action, 'phone');
    expect(fromPhone.state.assistantPrompt).not.toBeNull();
    session = accepted(session, action, 'kiosk');
    expect(session.state.assistantPrompt).toBeNull();
    expect(session.state.cart).toHaveLength(1);
    session = accepted(session, { kind: 'setAssistantPrompt', prompt: choices });
    session = accepted(session, { kind: 'navigate', screen: { categoryId: 'coffee', itemId: 'americano' } }, 'kiosk');
    expect(session.state.assistantPrompt).toBeNull();
  });
});

describe('금액 계산 실패와 다시 시도 (설계서 보완)', () => {
  function withCart(): { session: OwnerSession; revision: number } {
    const result = step(openQr(), addAmericano, 'kiosk');
    return { session: must(result.session), revision: must(result.pricingNeeded).revision };
  }

  it('pricingFailed는 지금 장바구니 번호일 때만 pricingError를 켜고 state를 양쪽에 보낸다', () => {
    const { session, revision } = withCart();
    const result = pricingFailed(session, revision, 6_000);
    const next = must(result.session);
    expect(next.state.pricingError).toBe(true);
    expect(next.state.version).toBe(session.state.version + 1);
    expect(result.outbound).toEqual([{ to: 'both', message: { type: 'state', state: next.state } }]);
    expect(pricingFailed(next, revision, 7_000).outbound).toEqual([]);
    expect(pricingFailed(session, revision - 1, 6_000).discarded).toBe('stale');
  });

  it('금액이 이미 담겼으면 실패 알림은 낡은 것이다', () => {
    const { session, revision } = withCart();
    const priced = must(applyPricing(session, pricedFor(session), revision, 1).session);
    expect(pricingFailed(priced, revision, 6_000).discarded).toBe('stale');
  });

  it('retryPricing은 실패한 뒤에만 받고, 표시를 끄고 같은 장바구니 번호로 다시 계산하게 한다', () => {
    const { session, revision } = withCart();
    expect(step(session, { kind: 'retryPricing' }, 'kiosk').discarded).toBe('invalid');
    const failed = must(pricingFailed(session, revision, 6_000).session);
    const result = step(failed, { kind: 'retryPricing' }, 'kiosk');
    expect(result.discarded).toBeUndefined();
    expect(must(result.session).state.pricingError).toBe(false);
    expect(result.pricingNeeded).toEqual({ revision });
    // 다시 계산한 결과는 같은 번호로 받아들인다.
    const retried = must(result.session);
    expect(must(applyPricing(retried, pricedFor(retried), revision, 1).session).state.pricing).not.toBeNull();
  });

  it('실패로 표시한 뒤 같은 장바구니의 결과가 늦게 오면 받아들이고 실패 표시를 끈다', () => {
    const { session, revision } = withCart();
    const failed = must(pricingFailed(session, revision, 6_000).session);
    const late = must(applyPricing(failed, pricedFor(failed), revision, 7_000).session);
    expect(late.state.pricing).not.toBeNull();
    expect(late.state.pricingError).toBe(false);
  });

  it('장바구니가 바뀌면 실패 표시가 꺼지고 새로 계산한다', () => {
    const { session, revision } = withCart();
    const failed = must(pricingFailed(session, revision, 6_000).session);
    const result = step(failed, addAmericano, 'kiosk');
    expect(must(result.session).state.pricingError).toBe(false);
    expect(result.pricingNeeded).toEqual({ revision: revision + 1 });
  });

  it('실패 중에는 금액이 없으므로 금액 확인을 받지 않는다', () => {
    let { session, revision } = withCart();
    session = accepted(session, { kind: 'checkout' }, 'kiosk');
    session = accepted(session, { kind: 'confirm', stage: 'cart' }, 'kiosk');
    session = must(pricingFailed(session, revision, 6_000).session);
    expect(step(session, { kind: 'confirm', stage: 'amount', method: 'terminal' }, 'kiosk').discarded).toBe('invalid');
  });
});

describe('줄당 수량 상한 20 (임시 값)', () => {
  it('addItem과 setQuantity는 20까지 받는다', () => {
    const add = (quantity: number): IntentAction => ({ kind: 'addItem', itemId: 'bagel', selections: {}, quantity });
    expect(step(openQr(), add(20), 'kiosk').discarded).toBeUndefined();
    expect(step(openQr(), add(21), 'kiosk').discarded).toBe('invalid');
    const session = accepted(openQr(), add(1), 'kiosk');
    expect(step(session, { kind: 'setQuantity', lineId: 'line-1', quantity: 20 }, 'kiosk').discarded).toBeUndefined();
    expect(step(session, { kind: 'setQuantity', lineId: 'line-1', quantity: 21 }, 'kiosk').discarded).toBe('invalid');
  });
});

describe('메뉴 버전 (설계서 보완)', () => {
  it('메뉴 변경마다 menuVersion이 1 오르고 menuChanged가 같은 번호를 담는다', () => {
    let session = openQr();
    const first = applyMenuChange(session, [{ kind: 'price', itemId: 'latte', price: 1 }], 1);
    session = must(first.session);
    expect(session.state.menuVersion).toBe(1);
    expect(first.outbound[0]!.message).toMatchObject({ type: 'menuChanged', menuVersion: 1 });
    const second = applyMenuChange(session, [{ kind: 'price', itemId: 'latte', price: 2 }], 2);
    expect(must(second.session).state.menuVersion).toBe(2);
    expect(second.outbound[0]!.message).toMatchObject({ type: 'menuChanged', menuVersion: 2 });
  });

  it('클라이언트는 가진 메뉴보다 높은 버전만 반영하고 지난 버전은 버린다', () => {
    const { outbound } = openSession(qrInit(), 0);
    let phone = receive(createClient(), outbound[0]!.message);
    expect(phone.menuVersion).toBe(0);
    const v2: SessionMessage = { type: 'menuChanged', menuVersion: 2, changes: [{ kind: 'price', itemId: 'latte', price: 2 }] };
    const v1: SessionMessage = { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'price', itemId: 'latte', price: 1 }] };
    phone = receive(phone, v2);
    expect(phone.menuVersion).toBe(2);
    const late = receive(phone, v1);
    expect(late).toBe(phone);
    expect(receive(phone, v2)).toBe(phone);
    expect(phone.menu?.items.find((item) => item.id === 'latte')?.price).toBe(2);
  });

  it('키오스크 화면 클라이언트는 메뉴와 버전을 넘겨받을 수 있다', () => {
    const kiosk = createClient({ menu: testMenu, menuVersion: 3 });
    const old: SessionMessage = { type: 'menuChanged', menuVersion: 3, changes: [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }] };
    expect(receive(kiosk, old)).toBe(kiosk);
  });
});

describe('모양 검사: 새 필드와 intent', () => {
  it('새 intent, 상태 필드, menuVersion, qrCode를 받고, 틀린 모양은 거부한다', () => {
    const session = accepted(openQr(), { kind: 'setAssistantPrompt', prompt: ask });
    const good: unknown[] = [
      { type: 'intent', baseVersion: 1, action: { kind: 'setAssistantPrompt', prompt: choices } },
      { type: 'intent', baseVersion: 1, action: { kind: 'setAssistantPrompt', prompt: null } },
      { type: 'intent', baseVersion: 1, action: { kind: 'retryPricing' } },
      { type: 'state', state: session.state },
      { type: 'menuChanged', menuVersion: 0, changes: [] },
      createJoin(createClient(), { kioskId: 'k', mode: 'senior', lang: 'ko', qrCode: 'q-1' }),
    ];
    for (const value of good) expect(parseSessionMessage(JSON.parse(JSON.stringify(value))), JSON.stringify(value)).not.toBeNull();
    const bad: unknown[] = [
      { type: 'intent', baseVersion: 1, action: { kind: 'retryPricing', now: true } },
      { type: 'intent', baseVersion: 1, action: { kind: 'setAssistantPrompt', prompt: { ...choices, kind: 'confirm' } } },
      { type: 'intent', baseVersion: 1, action: { kind: 'setAssistantPrompt', prompt: { kind: 'ask', text: '', choiceIds: [] } } },
      { type: 'intent', baseVersion: 1, action: { kind: 'setAssistantPrompt', prompt: { ...choices, base: { ...noBase, extra: 1 } } } },
      { type: 'intent', baseVersion: 1, action: { kind: 'setAssistantPrompt' } },
      { type: 'menuChanged', changes: [] },
      { type: 'menuChanged', menuVersion: 1.5, changes: [] },
      { type: 'state', state: { ...session.state, menuVersion: -1 } },
      { type: 'state', state: { ...session.state, pricingError: 'no' } },
      { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', qrCode: 5 },
    ];
    for (const value of bad) expect(parseSessionMessage(value), JSON.stringify(value)).toBeNull();
  });
});
