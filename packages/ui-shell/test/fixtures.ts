import type { Menu, PricedCart, SessionState } from '@phantom-hal/protocol';
import { INITIAL_UI } from '../src/index';
import type { ShellInput } from '../src/index';

/** 설계서의 하루카페 예시를 늘린 테스트 메뉴. 분류 둘, 필수 옵션 항목, 선택 옵션 항목, 옵션 없는 항목, 품절 항목이 있다. */
export const cafeMenu: Menu = {
  store: { name: '하루카페 1호점', currency: 'KRW', lang: 'ko' },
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
      description: '에스프레소에 물을 더한 커피',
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
      description: '우유를 넣은 커피',
      price: 5000,
      allergens: ['우유'],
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

/** 결제 전, 처음 화면의 세션 상태(확인됨). */
export function baseState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    version: 0,
    screen: { categoryId: null, itemId: null },
    cart: [],
    orderType: 'dineIn',
    mode: 'senior',
    lang: 'ko',
    paymentStage: null,
    pairing: { status: 'confirmed' },
    idlePrompt: null,
    pricing: null,
    paymentMethod: null,
    // 세션을 열 때 정해지는 처음 값과 같다: 시각장애 모드는 가린다.
    cover: overrides.mode === 'lowVision',
    pricingError: false,
    assistantPrompt: null,
    menuVersion: 0,
    ...overrides,
  };
}

/** 장바구니에 두 줄이 있는 상태: 아메리카노(따뜻하게, 보통) 1잔, 베이글 2개. */
export const cartLines: SessionState['cart'] = [
  { lineId: 'line-1', itemId: 'americano', selections: { temp: ['hot'], size: ['r'] }, quantity: 1 },
  { lineId: 'line-2', itemId: 'bagel', selections: {}, quantity: 2 },
];

/** 위 장바구니에 대해 포트가 계산한 금액(예시 숫자). */
export const cartPricing: PricedCart = {
  lines: [
    { lineId: 'line-1', amount: 4500, discount: 0 },
    { lineId: 'line-2', amount: 6000, discount: 0 },
  ],
  total: 10500,
};

export const ALL_CALLBACKS = { confirmPairing: true, end: true, voiceOrder: true, help: true };

/** 뷰 모델 입력. 기본은 키오스크, 어르신 모드, 결제 전, 콜백 모두 있음이다. */
export function shellInput(
  overrides: Omit<Partial<ShellInput>, 'state'> & {
    state?: Partial<SessionState>;
    /** 편의: 세션 상태의 `pricing`을 정한다. */
    pricing?: PricedCart | null;
    /** 편의: 세션 상태의 `cover`를 정한다. */
    covered?: boolean;
  } = {},
): ShellInput {
  const { state, pricing, covered, ...rest } = overrides;
  return {
    layout: 'kiosk',
    state: baseState({
      ...state,
      ...(pricing === undefined ? {} : { pricing }),
      ...(covered === undefined ? {} : { cover: covered }),
    }),
    menu: cafeMenu,
    paymentResult: null,
    available: ALL_CALLBACKS,
    ui: INITIAL_UI,
    ...rest,
  };
}
