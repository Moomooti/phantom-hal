import * as fc from 'fast-check';
import type { IntentAction, MenuChange, Selections } from '@phantom-hal/protocol';
import { openSession } from '../src/index';
import type { OwnerSession } from '../src/index';
import { kioskInit, nfcInit, qrInit } from './fixtures';
import type { Step } from './runner';

const screenArb = fc.record({
  categoryId: fc.constantFrom<string | null>(null, 'coffee', 'bread', 'nope'),
  itemId: fc.constantFrom<string | null>(null, 'americano', 'latte', 'bagel', 'nope'),
});

const anySelectionsArb = fc.constantFrom<Selections>(
  { temp: ['hot'], size: ['r'] },
  { temp: ['iced'], size: ['l'] },
  {},
  { temp: ['hot'] },
  { shots: ['s1'] },
  { temp: ['hot', 'iced'], size: ['r'] },
);

/** 메뉴에 맞는 올바른 담기 intent. */
export const validAddArb: fc.Arbitrary<IntentAction> = fc.oneof(
  fc.record({
    kind: fc.constant('addItem' as const),
    itemId: fc.constant('americano'),
    selections: fc.constantFrom<Selections>({ temp: ['hot'], size: ['r'] }, { temp: ['iced'], size: ['l'] }),
    quantity: fc.integer({ min: 1, max: 3 }),
  }),
  fc.record({
    kind: fc.constant('addItem' as const),
    itemId: fc.constant('latte'),
    selections: fc.constantFrom<Selections>({}, { shots: ['s1'] }, { shots: ['s1', 's2'] }),
    quantity: fc.integer({ min: 1, max: 3 }),
  }),
  fc.record({
    kind: fc.constant('addItem' as const),
    itemId: fc.constant('bagel'),
    selections: fc.constant<Selections>({}),
    quantity: fc.integer({ min: 1, max: 3 }),
  }),
);

const lineIdArb = fc.constantFrom('line-1', 'line-2', 'line-3', 'line-4', 'line-9');

/** 올바르거나 올바르지 않은 값이 섞인 intent. */
export const actionArb: fc.Arbitrary<IntentAction> = fc.oneof(
  { weight: 4, arbitrary: validAddArb },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('addItem' as const),
      itemId: fc.constantFrom('americano', 'latte', 'bagel', 'sold', 'nope'),
      selections: anySelectionsArb,
      quantity: fc.constantFrom(1, 2, 0, -1, 1.5),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('navigate' as const), screen: screenArb }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('changeOption' as const),
      lineId: lineIdArb,
      groupId: fc.constantFrom('temp', 'size', 'shots', 'nope'),
      optionIds: fc.constantFrom<string[]>([], ['hot'], ['iced'], ['r'], ['l'], ['s1'], ['s1', 's2'], ['zz']),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('setQuantity' as const),
      lineId: lineIdArb,
      quantity: fc.constantFrom(0, 1, 2, 5, -1, 1.5),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('setOrderType' as const),
      orderType: fc.constantFrom('dineIn' as const, 'takeout' as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.constant<IntentAction>({ kind: 'confirm', stage: 'cart' }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('confirm' as const),
      stage: fc.constant('amount' as const),
      method: fc.constantFrom('phone' as const, 'terminal' as const),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('setCover' as const), on: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom<IntentAction>(
      {
        kind: 'setAssistantPrompt',
        prompt: {
          kind: 'choices',
          text: 'which?',
          choiceIds: ['americano', 'bagel'],
          base: { itemId: null, groupId: null, selections: {}, quantity: 1 },
        },
      },
      {
        kind: 'setAssistantPrompt',
        prompt: {
          kind: 'ask',
          text: 'temp?',
          choiceIds: ['hot', 'iced'],
          base: { itemId: 'americano', groupId: 'temp', selections: { size: ['r'] }, quantity: 2 },
        },
      },
      {
        kind: 'setAssistantPrompt',
        prompt: { kind: 'choices', text: 'bad', choiceIds: ['pizza'], base: { itemId: null, groupId: null, selections: {}, quantity: 1 } },
      },
      { kind: 'setAssistantPrompt', prompt: null },
    ),
  },
  { weight: 1, arbitrary: fc.constant<IntentAction>({ kind: 'retryPricing' }) },
  { weight: 4, arbitrary: fc.constant<IntentAction>({ kind: 'checkout' }) },
);

export const menuChangesArb: fc.Arbitrary<MenuChange[]> = fc.constantFrom<MenuChange[]>(
  [{ kind: 'soldOut', itemId: 'americano', soldOut: true }],
  [{ kind: 'soldOut', itemId: 'americano', soldOut: false }],
  [{ kind: 'soldOut', itemId: 'bagel', soldOut: true }],
  [{ kind: 'soldOut', itemId: 'bagel', soldOut: false }],
  [{ kind: 'soldOut', itemId: 'sold', soldOut: false }],
  [{ kind: 'price', itemId: 'americano', price: 5_000 }],
  [{ kind: 'price', itemId: 'latte', price: 5_500 }],
  [
    { kind: 'soldOut', itemId: 'americano', soldOut: true },
    { kind: 'soldOut', itemId: 'bagel', soldOut: true },
  ],
);

const endpointArb = fc.constantFrom('phone' as const, 'kiosk' as const);

export const intentStepArb: fc.Arbitrary<Step> = fc.record({
  t: fc.constant('intent' as const),
  from: endpointArb,
  base: fc.oneof(
    { weight: 8, arbitrary: fc.constant('current' as const) },
    { weight: 1, arbitrary: fc.constant('stale' as const) },
    { weight: 1, arbitrary: fc.constant('ahead' as const) },
  ),
  action: actionArb,
});

/** 한 번의 무작위 단계. 끝내기(`end`)는 드물게 섞는다. */
export const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 16, arbitrary: intentStepArb },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('tick' as const),
      advance: fc.constantFrom(0, 1_000, 30_000, 60_000, 179_999, 180_000, 200_000),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ t: 'confirmPairing' }) },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant('paymentResult' as const), success: fc.boolean() }),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ t: 'phoneLeft' }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('phoneJoin' as const),
      token: fc.constantFrom('right' as const, 'right' as const, 'right' as const, 'wrong' as const, 'none' as const),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('menuChange' as const), changes: menuChangesArb }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('pricing' as const),
      fresh: fc.constantFrom(true, true, true, false),
      fail: fc.constantFrom(false, false, false, true),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('end' as const),
      reason: fc.constantFrom('completed' as const, 'cancelled' as const, 'timeout' as const),
    }),
  },
);

export const stepsArb: fc.Arbitrary<Step[]> = fc.array(stepArb, { minLength: 1, maxLength: 40 });

/**
 * 세션을 끝내거나 시간 초과를 묻게 하지 않는 단계. 세션이 살아 있어야 하는 속성에서 쓴다.
 * (끝내기와 시간 흐름은 따로 시험한다.)
 */
export const calmStepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 16, arbitrary: intentStepArb },
  { weight: 1, arbitrary: fc.constant<Step>({ t: 'confirmPairing' }) },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant('paymentResult' as const), success: fc.boolean() }),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ t: 'phoneLeft' }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('phoneJoin' as const),
      token: fc.constantFrom('right' as const, 'right' as const, 'wrong' as const, 'none' as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('menuChange' as const), changes: menuChangesArb }) },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('pricing' as const),
      fresh: fc.constantFrom(true, true, true, false),
      fail: fc.constantFrom(false, false, false, true),
    }),
  },
);

export const calmStepsArb: fc.Arbitrary<Step[]> = fc.array(calmStepArb, { minLength: 0, maxLength: 40 });

export type Via = 'nfc' | 'qr' | 'kiosk';

export const viaArb: fc.Arbitrary<Via> = fc.constantFrom('nfc', 'qr', 'kiosk');

export function openVia(via: Via, now = 0): OwnerSession {
  const init = via === 'nfc' ? nfcInit() : via === 'qr' ? qrInit() : kioskInit();
  return openSession(init, now).session;
}

/**
 * 결제 단계까지 가는 안내된 앞부분: (NFC면 확인 버튼) → 올바른 담기 → checkout → confirm(cart) → confirm(amount).
 * 무작위 단계만으로는 `paying`에 거의 가지 못하므로 이 앞부분 뒤에 무작위 단계를 붙인다.
 */
export function payFlowPrefix(via: Via, from: 'phone' | 'kiosk', add: IntentAction): Step[] {
  const intent = (action: IntentAction): Step => ({ t: 'intent', from, base: 'current', action });
  return [
    ...(via === 'nfc' ? ([{ t: 'confirmPairing' }] as Step[]) : []),
    intent(add),
    intent({ kind: 'checkout' }),
    intent({ kind: 'confirm', stage: 'cart' }),
    { t: 'pricing', fresh: true }, // 키오스크가 포트로 계산한 금액이 담긴다
    intent({ kind: 'confirm', stage: 'amount', method: 'terminal' }),
  ];
}
