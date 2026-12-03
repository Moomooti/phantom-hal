import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { IntentAction, SessionMessage } from '@phantom-hal/protocol';
import { openSession, parseSessionMessage } from '../src/index';
import { actionArb, openVia, stepsArb, viaArb } from './arbitraries';
import { kioskInit, nfcInit, testMenu } from './fixtures';
import { checkProperty } from './property';
import { run } from './runner';

const state = openSession(nfcInit(), 0).session.state;
const confirmedState = openSession(kioskInit(), 0).session.state;

const actions: IntentAction[] = [
  { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } },
  { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'] }, quantity: 2 },
  { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['l'] },
  { kind: 'setQuantity', lineId: 'line-1', quantity: 0 },
  { kind: 'setOrderType', orderType: 'takeout' },
  { kind: 'confirm', stage: 'amount', method: 'terminal' },
  { kind: 'checkout' },
];

const messages: SessionMessage[] = [
  { type: 'join', kioskId: 'k-1', mode: 'lowVision', lang: 'ko' },
  { type: 'join', kioskId: 'k-1', mode: 'senior', lang: 'ko', lastVersion: 4, reconnectToken: 'tok' },
  { type: 'welcome', storeName: 's', capabilities: ['dineIn', 'payOnPhone'], menu: testMenu, state, reconnectToken: 'tok' },
  ...actions.map((action): SessionMessage => ({ type: 'intent', baseVersion: 3, action })),
  { type: 'state', state },
  { type: 'state', state: { ...confirmedState, paymentStage: 'paying', idlePrompt: { deadlineAt: 99 } } },
  { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'a', soldOut: true }, { kind: 'price', itemId: 'b', price: 10 }] },
  { type: 'paymentResult', success: true, orderNumber: 'A-1' },
  { type: 'paymentResult', success: false, reason: 'declined' },
  { type: 'end', reason: 'completed' },
  { type: 'end', reason: 'busy' },
  { type: 'end', reason: 'expired' },
];

/** JSON을 거쳐 네트워크로 받은 것처럼 만든다. */
const overTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('parseSessionMessage: 올바른 모양', () => {
  it.each(messages.map((message, index) => [`${index}. ${message.type}`, message] as const))(
    '%s 메시지는 JSON을 거쳐도 그대로 통과한다',
    (_name, message) => {
      expect(parseSessionMessage(overTheWire(message))).toEqual(message);
    },
  );

  it('intent 동작 7개가 모두 통과한다', () => {
    expect(actions).toHaveLength(7);
    for (const action of actions) {
      const message: SessionMessage = { type: 'intent', baseVersion: 0, action };
      expect(parseSessionMessage(overTheWire(message)), action.kind).toEqual(message);
    }
  });
});

describe('parseSessionMessage: 잘못된 모양', () => {
  const bad: [string, unknown][] = [
    ['null', null],
    ['문자열', 'join'],
    ['배열', []],
    ['type이 없음', { kioskId: 'k' }],
    ['모르는 type', { type: 'hello' }],
    ['join: kioskId 없음', { type: 'join', mode: 'senior', lang: 'ko' }],
    ['join: 모르는 모드', { type: 'join', kioskId: 'k', mode: 'child', lang: 'ko' }],
    ['join: lastVersion이 문자열', { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', lastVersion: '3' }],
    ['join: lastVersion이 소수', { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', lastVersion: 1.5 }],
    ['join: 모르는 필드', { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', name: '홍길동' }],
    ['welcome: 토큰 없음', { type: 'welcome', storeName: 's', capabilities: [], state }],
    ['welcome: 모르는 지원 기능', { type: 'welcome', storeName: 's', capabilities: ['delivery'], state, reconnectToken: 't' }],
    ['intent: baseVersion 없음', { type: 'intent', action: { kind: 'checkout' } }],
    ['intent: baseVersion이 소수', { type: 'intent', baseVersion: 1.5, action: { kind: 'checkout' } }],
    ['intent: 모르는 동작', { type: 'intent', baseVersion: 0, action: { kind: 'startPayment' } }],
    ['intent: confirm의 stage가 틀림', { type: 'intent', baseVersion: 0, action: { kind: 'confirm', stage: 'payment' } }],
    ['intent: setOrderType 값이 틀림', { type: 'intent', baseVersion: 0, action: { kind: 'setOrderType', orderType: 'delivery' } }],
    ['intent: 동작에 모르는 필드', { type: 'intent', baseVersion: 0, action: { kind: 'checkout', note: 'x' } }],
    ['intent: addItem의 selections가 틀림', { type: 'intent', baseVersion: 0, action: { kind: 'addItem', itemId: 'a', selections: { g: 'hot' }, quantity: 1 } }],
    ['state: 상태 없음', { type: 'state' }],
    ['state: 버전이 음수가 아닌 문자열', { type: 'state', state: { ...state, version: '1' } }],
    ['state: 결제 단계가 틀림', { type: 'state', state: { ...state, paymentStage: 'pending' } }],
    ['state: 확인 대기에 코드 없음', { type: 'state', state: { ...state, pairing: { status: 'pending' } } }],
    ['state: 코드가 4자리가 아님', { type: 'state', state: { ...state, pairing: { status: 'pending', code: '12345' } } }],
    ['state: 확인됨에 코드', { type: 'state', state: { ...state, pairing: { status: 'confirmed', code: '0042' } } }],
    ['state: idlePrompt 모양이 틀림', { type: 'state', state: { ...state, idlePrompt: { deadline: 5 } } }],
    ['state: 모르는 필드', { type: 'state', state: { ...state, nickname: '홍길동' } }],
    ['state: 장바구니 줄 모양이 틀림', { type: 'state', state: { ...state, cart: [{ lineId: 'l' }] } }],
    ['menuChanged: 모르는 변경', { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'rename', itemId: 'a' }] }],
    ['paymentResult: 성공인데 주문번호 없음', { type: 'paymentResult', success: true }],
    ['paymentResult: 성공에 이유', { type: 'paymentResult', success: true, orderNumber: 'A', reason: 'error' }],
    ['paymentResult: 실패인데 이유 없음', { type: 'paymentResult', success: false }],
    ['paymentResult: 실패에 PG 원문 메시지', { type: 'paymentResult', success: false, reason: 'CARD LIMIT EXCEEDED 1234-****' }],
    ['paymentResult: 실패에 주문번호', { type: 'paymentResult', success: false, reason: 'error', orderNumber: 'A' }],
    ['end: 모르는 사유', { type: 'end', reason: 'bored' }],
  ];

  it.each(bad)('%s이면 거부한다', (_name, value) => {
    expect(parseSessionMessage(value)).toBeNull();
  });

  it('예외를 던지지 않는다', () => {
    const weird = [undefined, 0, NaN, true, () => 1, Symbol('x'), { type: Symbol('t') }, Object.create(null)];
    for (const value of weird) expect(() => parseSessionMessage(value)).not.toThrow();
  });
});

describe('parseSessionMessage: 속성 기반 테스트', () => {
  it('S14. 주인이 보내는 모든 메시지는 JSON을 거쳐도 모양 검사를 통과한다', () => {
    let checked = 0;
    checkProperty(fc.record({ via: viaArb, steps: stepsArb }), ({ via, steps }) => {
      for (const { result } of run(openVia(via), steps)) {
        for (const { message } of result.outbound) {
          expect(parseSessionMessage(overTheWire(message)), JSON.stringify(message)).toEqual(message);
          checked += 1;
        }
      }
    });
    expect(checked).toBeGreaterThan(0);
  });

  it('S14. 클라이언트가 만드는 모든 intent는 모양 검사를 통과한다', () => {
    checkProperty(fc.record({ action: actionArb, baseVersion: fc.nat() }), ({ action, baseVersion }) => {
      const message: SessionMessage = { type: 'intent', baseVersion, action };
      expect(parseSessionMessage(overTheWire(message))).toEqual(message);
    });
  });

  it('S14. 통과한 메시지에 모르는 필드를 하나 더하면 거부한다', () => {
    checkProperty(
      fc.record({ index: fc.nat(), key: fc.constantFrom('extra', 'name', 'card', '__proto__x') }),
      ({ index, key }) => {
        const message = messages[index % messages.length]!;
        const tampered = { ...(overTheWire(message) as Record<string, unknown>), [key]: 'x' };
        expect(parseSessionMessage(tampered)).toBeNull();
      },
    );
  });
});
