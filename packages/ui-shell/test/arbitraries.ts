import * as fc from 'fast-check';
import type {
  CartLine,
  Menu,
  Mode,
  PaymentResultMessage,
  PricedCart,
  Selections,
  SessionState,
} from '@phantom-hal/protocol';
import { INITIAL_UI } from '../src/index';
import type { Layout, LocalUi, ShellInput } from '../src/index';

/** 키오스크 화면에 나오면 안 되는 모드 이름. 무작위 이름이 우연히 이것을 포함하지 않게 거른다. */
export const MODE_NAMES = ['senior', 'lowVision', 'traveler', 'easy', '어르신', '시각장애', '여행자', '쉬운 화면'];

const wordArb = fc
  .stringMatching(/^[a-zA-Z가-힣]{1,8}$/)
  .filter((word) => !MODE_NAMES.some((name) => word.toLowerCase().includes(name.toLowerCase())));

const optionGroupSpecArb = fc.record({
  name: wordArb,
  optionCount: fc.integer({ min: 1, max: 3 }),
  min: fc.integer({ min: 0, max: 3 }),
  max: fc.integer({ min: 0, max: 3 }),
  names: fc.array(wordArb, { minLength: 3, maxLength: 3 }),
  deltas: fc.array(fc.integer({ min: -500, max: 2_000 }), { minLength: 3, maxLength: 3 }),
});

const itemSpecArb = fc.record({
  name: wordArb,
  description: wordArb,
  price: fc.integer({ min: 0, max: 100_000 }),
  soldOut: fc.boolean(),
  allergens: fc.array(wordArb, { maxLength: 2 }),
  category: fc.nat(),
  groups: fc.array(optionGroupSpecArb, { maxLength: 2 }),
  enName: fc.option(wordArb, { nil: undefined }),
});

/** 표준 메뉴 규칙을 지킨 무작위 메뉴. id는 영문자와 숫자뿐이다. */
export const menuArb: fc.Arbitrary<Menu> = fc
  .record({
    storeName: wordArb,
    currency: fc.constantFrom('KRW', 'USD', 'JPY'),
    categoryNames: fc.array(wordArb, { minLength: 1, maxLength: 3 }),
    items: fc.array(itemSpecArb, { minLength: 1, maxLength: 9 }),
    takeout: fc.boolean(),
  })
  .map(({ storeName, currency, categoryNames, items, takeout }): Menu => ({
    store: { name: storeName, currency, lang: 'ko' },
    capabilities: takeout ? ['dineIn', 'takeout', 'payAtTerminal'] : ['dineIn', 'payOnPhone'],
    categories: categoryNames.map((name, index) => ({ id: `c${index}`, name })),
    items: items.map((spec, index) => ({
      id: `i${index}`,
      category: `c${spec.category % categoryNames.length}`,
      name: spec.name,
      description: spec.description,
      price: spec.price,
      allergens: spec.allergens,
      soldOut: spec.soldOut,
      ...(spec.enName === undefined ? {} : { i18n: { en: { name: spec.enName } } }),
      optionGroups: spec.groups.map((group, groupIndex) => {
        const min = Math.min(group.min, group.optionCount);
        const max = Math.max(min, Math.min(group.max, group.optionCount));
        return {
          id: `g${groupIndex}`,
          name: group.name,
          min,
          max,
          options: Array.from({ length: group.optionCount }, (_, optionIndex) => ({
            id: `o${optionIndex}`,
            name: group.names[optionIndex]!,
            priceDelta: group.deltas[optionIndex]!,
          })),
        };
      }),
    })),
  }));

export const modeArb: fc.Arbitrary<Mode> = fc.constantFrom('senior', 'lowVision', 'traveler', 'easy');
export const layoutArb: fc.Arbitrary<Layout> = fc.constantFrom('kiosk', 'phone');

const stageArb = fc.constantFrom<SessionState['paymentStage']>(
  null,
  null,
  null,
  'confirmCart',
  'confirmAmount',
  'paying',
  'done',
  'failed',
);

/** 메뉴에 맞는 장바구니: 항목마다 첫 옵션들을 골라 규칙을 지킨 선택을 만든다. */
function cartArb(menu: Menu): fc.Arbitrary<CartLine[]> {
  return fc
    .array(fc.record({ pick: fc.nat(), quantity: fc.integer({ min: 1, max: 5 }) }), { maxLength: 4 })
    .map((specs) =>
      specs.map(({ pick, quantity }, index): CartLine => {
        const item = menu.items[pick % menu.items.length]!;
        const selections: Selections = {};
        for (const group of item.optionGroups) {
          const count = Math.max(group.min, Math.min(1, group.max));
          if (count > 0) selections[group.id] = group.options.slice(0, count).map((option) => option.id);
        }
        return { lineId: `line-${index + 1}`, itemId: item.id, selections, quantity };
      }),
    );
}

/** 메뉴에 맞는 세션 상태. 결제 단계, 연결 확인, 묻기가 섞여 있다. */
export function stateArb(menu: Menu): fc.Arbitrary<SessionState> {
  return cartArb(menu).chain((cart) =>
    fc
      .record({
        version: fc.nat(50),
        categoryId: fc.constantFrom<string | null>(null, ...menu.categories.map((category) => category.id)),
        itemId: fc.oneof(
          { weight: 3, arbitrary: fc.constant<string | null>(null) },
          { weight: 3, arbitrary: fc.constantFrom<string | null>(...menu.items.map((item) => item.id)) },
          { weight: 1, arbitrary: fc.constant<string | null>('ghost') },
        ),
        orderType: fc.constantFrom('dineIn' as const, 'takeout' as const),
        mode: modeArb,
        lang: fc.constantFrom('ko', 'en', 'ja', 'fr'),
        paymentStage: stageArb,
        pairing: fc.oneof(
          { weight: 5, arbitrary: fc.constant<SessionState['pairing']>({ status: 'confirmed' }) },
          {
            weight: 1,
            arbitrary: fc
              .integer({ min: 0, max: 9999 })
              .map((n): SessionState['pairing'] => ({ status: 'pending', code: String(n).padStart(4, '0') })),
          },
        ),
        idlePrompt: fc.oneof(
          { weight: 3, arbitrary: fc.constant<SessionState['idlePrompt']>(null) },
          { weight: 1, arbitrary: fc.nat().map((deadlineAt): SessionState['idlePrompt'] => ({ deadlineAt })) },
        ),
        // 포트가 계산한 금액. 장바구니와 맞는 것, 없는 것, 맞지 않는 것이 섞여 있다.
        pricing: pricingArb(cart),
        paymentMethod: fc.constantFrom<SessionState['paymentMethod']>(null, null, 'phone', 'terminal'),
        cover: fc.boolean(),
        pricingError: fc.boolean(),
        menuVersion: fc.nat(5),
        assistantPrompt: fc.oneof(
          { weight: 3, arbitrary: fc.constant<SessionState['assistantPrompt']>(null) },
          {
            weight: 1,
            arbitrary: fc
              .subarray(menu.items.map((item) => item.id), { minLength: 1, maxLength: Math.min(3, menu.items.length) })
              .map(
                (choiceIds): SessionState['assistantPrompt'] => ({
                  kind: 'choices',
                  text: 'which one?',
                  choiceIds,
                  base: { itemId: null, groupId: null, selections: {}, quantity: 1 },
                }),
              ),
          },
          {
            weight: 1,
            arbitrary: fc.constant<SessionState['assistantPrompt']>(
              (() => {
                const item = menu.items.find((candidate) => candidate.optionGroups.length > 0);
                const group = item?.optionGroups[0];
                return item === undefined || group === undefined
                  ? null
                  : {
                      kind: 'ask',
                      text: 'which option?',
                      choiceIds: group.options.map((option) => option.id),
                      base: { itemId: item.id, groupId: group.id, selections: {}, quantity: 1 },
                    };
              })(),
            ),
          },
        ),
      })
      .map(
        ({ categoryId, itemId, ...rest }): SessionState => ({
          ...rest,
          cart,
          screen: { categoryId, itemId },
        }),
      ),
  );
}
/** 포트가 계산한 금액. 장바구니와 맞는 것, 없는 것, 맞지 않는 것이 섞여 있다. */
export function pricingArb(cart: CartLine[]): fc.Arbitrary<PricedCart | null> {
  const matching = fc
    .record({
      amounts: fc.array(fc.integer({ min: 0, max: 200_000 }), { minLength: cart.length, maxLength: cart.length }),
      discounts: fc.array(fc.constantFrom(0, 0, 100, 500), { minLength: cart.length, maxLength: cart.length }),
      total: fc.integer({ min: 0, max: 1_000_000 }),
    })
    .map(({ amounts, discounts, total }): PricedCart => ({
      lines: cart.map((line, index) => ({ lineId: line.lineId, amount: amounts[index]!, discount: discounts[index]! })),
      total,
    }));
  const mismatched = matching.map(
    (priced): PricedCart => ({ ...priced, lines: [...priced.lines, { lineId: 'line-99', amount: 1, discount: 0 }] }),
  );
  return fc.oneof(
    { weight: 6, arbitrary: matching },
    { weight: 1, arbitrary: fc.constant<PricedCart | null>(null) },
    { weight: 1, arbitrary: mismatched },
  );
}

export const paymentResultArb: fc.Arbitrary<PaymentResultMessage | null> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<PaymentResultMessage | null>(null) },
  {
    weight: 1,
    arbitrary: fc
      .stringMatching(/^[A-Z]-[0-9]{1,3}$/)
      .map((orderNumber): PaymentResultMessage => ({ type: 'paymentResult', success: true, orderNumber })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom('declined' as const, 'cancelled' as const, 'timeout' as const, 'error' as const)
      .map((reason): PaymentResultMessage => ({ type: 'paymentResult', success: false, reason })),
  },
);

const uiArb: fc.Arbitrary<LocalUi> = fc.record({
  showCart: fc.boolean(),
  page: fc.nat(3),
  draft: fc.constant(null),
});

/** 뷰 모델 입력: 레이아웃, 모드, 메뉴, 상태(금액, 결제 수단, 가림 포함), 결제 결과, 콜백 유무를 섞는다. */
export const inputArb: fc.Arbitrary<ShellInput> = menuArb.chain((menu) =>
  stateArb(menu).chain((state) =>
    fc
      .record({
        layout: layoutArb,
        paymentResult: paymentResultArb,
        available: fc.record({
          confirmPairing: fc.boolean(),
          end: fc.boolean(),
          voiceOrder: fc.boolean(),
          help: fc.boolean(),
        }),
        ui: uiArb,
      })
      .map((rest): ShellInput => ({ ...rest, state, menu })),
  ),
);
/** 화면에만 있는 상태가 처음 그대로인 입력. */
export const freshInputArb: fc.Arbitrary<ShellInput> = inputArb.map((input) => ({ ...input, ui: INITIAL_UI }));
