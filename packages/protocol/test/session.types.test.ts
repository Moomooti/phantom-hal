import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  AssistantPrompt,
  CartLine,
  EndMessage,
  IdlePrompt,
  IntentAction,
  IntentMessage,
  JoinMessage,
  Menu,
  MenuChange,
  MenuChangedMessage,
  Mode,
  OrderType,
  Pairing,
  PaymentFailureReason,
  PaymentResultMessage,
  PaymentStage,
  PayMethod,
  PricedCart,
  SessionMessage,
  SessionState,
  StateMessage,
  WelcomeMessage,
} from '../src/index';

/** 모든 메시지 종류를 빠짐없이 다뤄야 컴파일된다. 종류가 늘거나 줄면 타입 오류가 난다. */
function describeMessage(message: SessionMessage): string {
  switch (message.type) {
    case 'join':
    case 'welcome':
    case 'intent':
    case 'state':
    case 'menuChanged':
    case 'paymentResult':
    case 'end':
      return message.type;
    default: {
      const unreachable: never = message;
      return unreachable;
    }
  }
}

/** 모든 intent 동작을 빠짐없이 다뤄야 컴파일된다. */
function describeAction(action: IntentAction): string {
  switch (action.kind) {
    case 'navigate':
    case 'addItem':
    case 'changeOption':
    case 'setQuantity':
    case 'setOrderType':
    case 'setCover':
    case 'setAssistantPrompt':
    case 'retryPricing':
    case 'confirm':
    case 'checkout':
      return action.kind;
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

const sampleState: SessionState = {
  version: 3,
  screen: { categoryId: 'coffee', itemId: null },
  cart: [{ lineId: 'line-1', itemId: 'americano', selections: { temp: ['hot'] }, quantity: 1 }],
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
};

const sampleMenu: Menu = {
  store: { name: '하루카페 1호점', currency: 'KRW', lang: 'ko' },
  capabilities: ['dineIn', 'takeout'],
  categories: [{ id: 'coffee', name: '커피' }],
  items: [],
};

describe('세션 층 타입: 집합이 정확히 설계와 같다', () => {
  it('메시지 종류는 7개다', () => {
    expectTypeOf<SessionMessage['type']>().toEqualTypeOf<
      'join' | 'welcome' | 'intent' | 'state' | 'menuChanged' | 'paymentResult' | 'end'
    >();
  });

  it('모드는 4개다', () => {
    expectTypeOf<Mode>().toEqualTypeOf<'senior' | 'lowVision' | 'traveler' | 'easy'>();
  });

  it('결제 단계는 5개다', () => {
    expectTypeOf<PaymentStage>().toEqualTypeOf<
      'confirmCart' | 'confirmAmount' | 'paying' | 'done' | 'failed'
    >();
  });

  it('intent 동작은 10개이고 setOrderType, setCover, checkout이 있고 startPayment는 없다', () => {
    expectTypeOf<IntentAction['kind']>().toEqualTypeOf<
      | 'navigate'
      | 'addItem'
      | 'changeOption'
      | 'setQuantity'
      | 'setOrderType'
      | 'setCover'
      | 'setAssistantPrompt'
      | 'retryPricing'
      | 'confirm'
      | 'checkout'
    >();
    // @ts-expect-error startPayment는 포트 함수 이름이다. intent 동작이 아니다.
    const wrong: IntentAction = { kind: 'startPayment' };
    expect(wrong).toBeDefined();
  });

  it('setOrderType은 매장/포장 값만 받는다', () => {
    const ok: IntentAction = { kind: 'setOrderType', orderType: 'takeout' };
    // @ts-expect-error orderType이 없다.
    const missing: IntentAction = { kind: 'setOrderType' };
    // @ts-expect-error 주문 방식이 아닌 값이다.
    const wrong: IntentAction = { kind: 'setOrderType', orderType: 'delivery' };
    expect([ok, missing, wrong]).toHaveLength(3);
  });

  it('연결 확인 상태는 2개다', () => {
    expectTypeOf<Pairing['status']>().toEqualTypeOf<'pending' | 'confirmed'>();
  });

  it('end 사유는 5개다(busy는 두 번째 폰을 거부할 때, expired는 끝난 세션의 토큰으로 다시 붙을 때)', () => {
    expectTypeOf<EndMessage['reason']>().toEqualTypeOf<
      'completed' | 'cancelled' | 'timeout' | 'busy' | 'expired'
    >();
  });

  it('주문 방식은 dineIn, takeout이다', () => {
    expectTypeOf<OrderType>().toEqualTypeOf<'dineIn' | 'takeout'>();
  });

  it('세션 상태의 필드는 설계서의 6가지와 연결 확인 상태, 묻는 중 표시다', () => {
    expectTypeOf<keyof SessionState>().toEqualTypeOf<
      | 'version'
      | 'screen'
      | 'cart'
      | 'orderType'
      | 'mode'
      | 'lang'
      | 'paymentStage'
      | 'pairing'
      | 'idlePrompt'
      | 'pricing'
      | 'paymentMethod'
      | 'cover'
      | 'pricingError'
      | 'assistantPrompt'
      | 'menuVersion'
    >();
    expectTypeOf<SessionState['assistantPrompt']>().toEqualTypeOf<AssistantPrompt | null>();
    expectTypeOf<keyof AssistantPrompt>().toEqualTypeOf<'kind' | 'text' | 'choiceIds' | 'base'>();
    expectTypeOf<AssistantPrompt['kind']>().toEqualTypeOf<'ask' | 'choices'>();
    expectTypeOf<SessionState['pricing']>().toEqualTypeOf<PricedCart | null>();
    expectTypeOf<SessionState['paymentMethod']>().toEqualTypeOf<PayMethod | null>();
    expectTypeOf<SessionState['cover']>().toEqualTypeOf<boolean>();
    expectTypeOf<SessionState['paymentStage']>().toEqualTypeOf<PaymentStage | null>();
    expectTypeOf<SessionState['idlePrompt']>().toEqualTypeOf<IdlePrompt | null>();
    expectTypeOf<keyof IdlePrompt>().toEqualTypeOf<'deadlineAt'>();
  });

  it('메시지마다 설계서와 결정 기록의 내용만 담는다', () => {
    expectTypeOf<keyof JoinMessage>().toEqualTypeOf<
      'type' | 'kioskId' | 'mode' | 'lang' | 'lastVersion' | 'reconnectToken' | 'qrCode'
    >();
    // welcome에는 4자리 코드 전용 필드가 없다. 코드는 state.pairing으로 간다.
    expectTypeOf<keyof WelcomeMessage>().toEqualTypeOf<
      'type' | 'storeName' | 'capabilities' | 'menu' | 'state' | 'reconnectToken'
    >();
    expectTypeOf<keyof IntentMessage>().toEqualTypeOf<'type' | 'baseVersion' | 'action'>();
    expectTypeOf<keyof StateMessage>().toEqualTypeOf<'type' | 'state'>();
    expectTypeOf<keyof MenuChangedMessage>().toEqualTypeOf<'type' | 'menuVersion' | 'changes'>();
    expectTypeOf<keyof EndMessage>().toEqualTypeOf<'type' | 'reason'>();
  });

  it('menuChanged의 변경은 품절과 가격 두 가지다', () => {
    expectTypeOf<MenuChange['kind']>().toEqualTypeOf<'soldOut' | 'price'>();
  });
});

describe('세션 층 타입: 잘못된 값은 타입 오류다', () => {
  it('intent는 baseVersion이 없으면 타입 오류다', () => {
    // @ts-expect-error baseVersion을 빠뜨렸다.
    const missing: IntentMessage = { type: 'intent', action: { kind: 'checkout' } };
    const ok: IntentMessage = { type: 'intent', baseVersion: 4, action: { kind: 'checkout' } };
    expect(missing).toBeDefined();
    expect(ok.baseVersion).toBe(4);
  });

  it('confirm의 stage는 cart, amount만 허용하고, 금액 확인(amount)에는 결제 수단이 필요하다', () => {
    const cart: IntentAction = { kind: 'confirm', stage: 'cart' };
    const amount: IntentAction = { kind: 'confirm', stage: 'amount', method: 'terminal' };
    // @ts-expect-error 허용하지 않는 stage다.
    const wrong: IntentAction = { kind: 'confirm', stage: 'payment' };
    // @ts-expect-error stage가 없다.
    const missing: IntentAction = { kind: 'confirm' };
    // @ts-expect-error 금액 확인에는 결제 수단이 있어야 한다.
    const noMethod: IntentAction = { kind: 'confirm', stage: 'amount' };
    // @ts-expect-error 결제 수단은 phone, terminal뿐이다.
    const wrongMethod: IntentAction = { kind: 'confirm', stage: 'amount', method: 'cash' };
    // @ts-expect-error 장바구니 확인에는 결제 수단이 없다.
    const cartWithMethod: IntentAction = { kind: 'confirm', stage: 'cart', method: 'phone' };
    expect([cart, amount, wrong, missing, noMethod, wrongMethod, cartWithMethod]).toHaveLength(7);
    expectTypeOf<PayMethod>().toEqualTypeOf<'phone' | 'terminal'>();
  });

  it('setCover는 켜고 끌 값(on)을 가진다', () => {
    const on: IntentAction = { kind: 'setCover', on: true };
    // @ts-expect-error on이 없다.
    const missing: IntentAction = { kind: 'setCover' };
    // @ts-expect-error on은 참/거짓이다.
    const wrong: IntentAction = { kind: 'setCover', on: 'yes' };
    expect([on, missing, wrong]).toHaveLength(3);
  });

  it('세션 상태의 금액(pricing)은 포트가 계산한 줄별 금액·할인과 합계를 담는다', () => {
    const priced: SessionState = {
      ...sampleState,
      pricing: { lines: [{ lineId: 'line-1', amount: 4500, discount: 0 }], total: 4500 },
    };
    // @ts-expect-error 합계가 없다.
    const noTotal: SessionState = { ...sampleState, pricing: { lines: [] } };
    expect([priced, noTotal]).toHaveLength(2);
  });

  it('연결 확인 대기에는 code가 필요하고 확인됨에는 code가 없다', () => {
    const pending: Pairing = { status: 'pending', code: '0042' };
    const confirmed: Pairing = { status: 'confirmed' };
    // @ts-expect-error 확인 대기인데 code가 없다.
    const noCode: Pairing = { status: 'pending' };
    // @ts-expect-error 확인됨에는 code를 담지 않는다.
    const extraCode: Pairing = { status: 'confirmed', code: '0042' };
    expect([pending, confirmed, noCode, extraCode]).toHaveLength(4);
  });

  it('paymentResult는 성공일 때만 주문번호를, 실패일 때만 이유 코드를 담는다', () => {
    const success: PaymentResultMessage = { type: 'paymentResult', success: true, orderNumber: 'A-17' };
    const failure: PaymentResultMessage = { type: 'paymentResult', success: false, reason: 'declined' };
    // @ts-expect-error 성공인데 주문번호가 없다.
    const noNumber: PaymentResultMessage = { type: 'paymentResult', success: true };
    // @ts-expect-error 실패에는 주문번호를 담지 않는다.
    const failedWithNumber: PaymentResultMessage = { type: 'paymentResult', success: false, reason: 'error', orderNumber: 'A-17' };
    // @ts-expect-error 실패인데 이유 코드가 없다.
    const noReason: PaymentResultMessage = { type: 'paymentResult', success: false };
    // @ts-expect-error 성공에는 이유 코드를 담지 않는다.
    const successWithReason: PaymentResultMessage = { type: 'paymentResult', success: true, orderNumber: 'A-17', reason: 'error' };
    expect([success, failure, noNumber, failedWithNumber, noReason, successWithReason]).toHaveLength(6);
  });

  it('결제 실패 이유는 4가지 코드뿐이고, PG 원문 메시지는 담을 수 없다', () => {
    expectTypeOf<PaymentFailureReason>().toEqualTypeOf<'declined' | 'cancelled' | 'timeout' | 'error'>();
    expectTypeOf<Extract<PaymentResultMessage, { success: false }>['reason']>().toEqualTypeOf<PaymentFailureReason>();
    // @ts-expect-error 정해진 코드가 아닌 문자열(PG 원문 메시지 같은 것)은 담을 수 없다.
    const raw: PaymentResultMessage = { type: 'paymentResult', success: false, reason: 'CARD LIMIT EXCEEDED 1234-****' };
    expect(raw).toBeDefined();
  });

  it('join의 lastVersion과 reconnectToken은 선택이고, welcome의 reconnectToken은 필수다', () => {
    const first: JoinMessage = { type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko' };
    const again: JoinMessage = {
      type: 'join',
      kioskId: 'k1',
      mode: 'senior',
      lang: 'ko',
      lastVersion: 7,
      reconnectToken: 'tok-1',
    };
    // @ts-expect-error lastVersion은 숫자다.
    const wrongVersion: JoinMessage = { type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko', lastVersion: '7' };
    // @ts-expect-error welcome에는 reconnectToken이 있어야 한다.
    const noToken: WelcomeMessage = { type: 'welcome', storeName: 's', capabilities: [], state: sampleState };
    expect([first, again, wrongVersion, noToken]).toHaveLength(4);
  });

  it('시간 초과를 묻는 중 표시는 마감 시각을 담고, 아니면 null이다', () => {
    const asking: SessionState = { ...sampleState, idlePrompt: { deadlineAt: 1_000 } };
    // @ts-expect-error 마감 시각이 숫자가 아니다.
    const wrong: SessionState = { ...sampleState, idlePrompt: { deadlineAt: 'soon' } };
    expect([asking, wrong]).toHaveLength(2);
  });

  it('세션 상태에 설계에 없는 필드를 넣으면 타입 오류다', () => {
    // @ts-expect-error 설계에 없는 필드다.
    const extra: SessionState = { ...sampleState, nickname: '홍길동' };
    expect(extra).toBeDefined();
  });
});

describe('세션 층 메시지 예시', () => {
  it('7개 종류를 모두 만들 수 있고, 모두 구분된다', () => {
    const cartLine: CartLine = sampleState.cart[0]!;
    const messages: SessionMessage[] = [
      { type: 'join', kioskId: 'kiosk-1', mode: 'lowVision', lang: 'ko' },
      {
        type: 'welcome',
        storeName: '하루카페 1호점',
        capabilities: ['dineIn', 'takeout'],
        menu: sampleMenu, // 폰이 메뉴를 그리는 표준 메뉴
        state: sampleState, // NFC 연결: pairing이 확인 대기와 코드를 담는다
        reconnectToken: 'tok-1',
      },
      { type: 'intent', baseVersion: 3, action: { kind: 'setQuantity', lineId: cartLine.lineId, quantity: 0 } },
      { type: 'state', state: { ...sampleState, version: 4, pairing: { status: 'confirmed' } } },
      { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'americano', soldOut: true }] },
      { type: 'paymentResult', success: true, orderNumber: 'A-17' },
      { type: 'end', reason: 'expired' },
    ];
    expect(messages.map(describeMessage)).toEqual([
      'join',
      'welcome',
      'intent',
      'state',
      'menuChanged',
      'paymentResult',
      'end',
    ]);
  });

  it('intent 동작 8개를 모두 만들 수 있다', () => {
    const actions: IntentAction[] = [
      { kind: 'navigate', screen: { categoryId: 'coffee', itemId: 'americano' } },
      { kind: 'addItem', itemId: 'americano', selections: { temp: ['iced'], size: ['l'] }, quantity: 1 },
      { kind: 'changeOption', lineId: 'line-1', groupId: 'size', optionIds: ['r'] },
      { kind: 'setQuantity', lineId: 'line-1', quantity: 2 },
      { kind: 'setOrderType', orderType: 'takeout' },
      { kind: 'setCover', on: true },
      { kind: 'confirm', stage: 'amount', method: 'phone' },
      { kind: 'checkout' },
    ];
    expect(actions.map(describeAction)).toEqual([
      'navigate',
      'addItem',
      'changeOption',
      'setQuantity',
      'setOrderType',
      'setCover',
      'confirm',
      'checkout',
    ]);
  });
});
