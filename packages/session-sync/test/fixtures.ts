import type { IntentAction, IntentMessage, Menu, PricedCart, WelcomeMessage } from '@phantom-hal/protocol';
import { applyPricing, openSession } from '../src/index';
import type { OwnerSession, SessionInit } from '../src/index';

/** 테스트용 메뉴. 옵션이 필수인 항목, 선택인 항목, 옵션 없는 항목, 품절 항목이 있다. */
export const testMenu: Menu = {
  store: { name: '테스트카페', currency: 'KRW', lang: 'ko' },
  capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
  categories: [
    { id: 'coffee', name: '커피' },
    { id: 'bread', name: '빵' },
  ],
  items: [
    {
      id: 'americano',
      category: 'coffee',
      name: '아메리카노',
      description: '',
      price: 4500,
      allergens: [],
      soldOut: false,
      optionGroups: [
        {
          id: 'temp',
          name: '온도',
          min: 1,
          max: 1,
          options: [
            { id: 'hot', name: '따뜻하게', priceDelta: 0 },
            { id: 'iced', name: '차갑게', priceDelta: 0 },
          ],
        },
        {
          id: 'size',
          name: '크기',
          min: 1,
          max: 1,
          options: [
            { id: 'r', name: '보통', priceDelta: 0 },
            { id: 'l', name: '큰 것', priceDelta: 500 },
          ],
        },
      ],
    },
    {
      id: 'latte',
      category: 'coffee',
      name: '라떼',
      description: '',
      price: 5000,
      allergens: ['milk'],
      soldOut: false,
      optionGroups: [
        {
          id: 'shots',
          name: '샷 추가',
          min: 0,
          max: 2,
          options: [
            { id: 's1', name: '1샷', priceDelta: 500 },
            { id: 's2', name: '2샷', priceDelta: 1000 },
          ],
        },
      ],
    },
    {
      id: 'bagel',
      category: 'bread',
      name: '베이글',
      description: '',
      price: 3000,
      allergens: [],
      soldOut: false,
      optionGroups: [],
    },
    {
      id: 'sold',
      category: 'bread',
      name: '품절 빵',
      description: '',
      price: 2000,
      allergens: [],
      soldOut: true,
      optionGroups: [],
    },
  ],
};

export const americano = { temp: ['hot'], size: ['r'] };

export const addAmericano: IntentAction = {
  kind: 'addItem',
  itemId: 'americano',
  selections: americano,
  quantity: 1,
};
export const addBagel: IntentAction = { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 2 };

export function nfcInit(overrides: Partial<Extract<SessionInit, { via: 'nfc' }>> = {}): SessionInit {
  return {
    via: 'nfc',
    code: '0042',
    reconnectToken: 'token-1',
    mode: 'senior',
    lang: 'ko',
    orderType: 'dineIn',
    menu: testMenu,
    ...overrides,
  };
}

export function qrInit(overrides: Partial<Extract<SessionInit, { via: 'qr' }>> = {}): SessionInit {
  return {
    via: 'qr',
    reconnectToken: 'token-1',
    mode: 'senior',
    lang: 'ko',
    orderType: 'dineIn',
    menu: testMenu,
    ...overrides,
  };
}

export function kioskInit(overrides: Partial<Extract<SessionInit, { via: 'kiosk' }>> = {}): SessionInit {
  return { via: 'kiosk', mode: 'easy', lang: 'ko', orderType: 'dineIn', menu: testMenu, ...overrides };
}

/** QR로 연결한(확인이 필요 없는) 세션을 연다. */
export function openQr(now = 0): OwnerSession {
  return openSession(qrInit(), now).session;
}

/** NFC로 연결하고 확인 대기인 세션을 연다. */
export function openNfc(now = 0): OwnerSession {
  return openSession(nfcInit(), now).session;
}

/** 세션의 현재 버전을 기준으로 intent 메시지를 만든다. */
export function intentOf(session: OwnerSession, action: IntentAction, baseVersion?: number): IntentMessage {
  return { type: 'intent', baseVersion: baseVersion ?? session.state.version, action };
}

/** `null`이나 `undefined`면 테스트를 실패시킨다. */
export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('값이 있어야 한다');
  return value;
}

/** 지금 장바구니에 대해 포트가 계산했다고 치는 금액(줄마다 1000원 × 수량). */
export function pricedFor(session: OwnerSession): PricedCart {
  const lines = session.state.cart.map((line) => ({ lineId: line.lineId, amount: 1000 * line.quantity, discount: 0 }));
  return { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
}

/** 지금 장바구니의 금액을 세션 상태에 담는다(키오스크가 포트로 계산해 담은 것처럼). */
export function withPricing(session: OwnerSession): OwnerSession {
  return must(applyPricing(session, pricedFor(session), session.cartRevision, 0).session);
}

/** 폰이 처음 받거나 다시 붙을 때 받는 `welcome`의 기대값. */
export function welcomeFor(session: OwnerSession): WelcomeMessage {
  return {
    type: 'welcome',
    storeName: session.menu.store.name,
    capabilities: session.menu.capabilities,
    menu: session.menu,
    state: session.state,
    reconnectToken: must(session.reconnectToken),
  };
}
