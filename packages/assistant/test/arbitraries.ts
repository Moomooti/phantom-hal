import * as fc from 'fast-check';
import type { Menu } from '@phantom-hal/protocol';
import { ScriptedFailure } from '../src/index';
import type { PastOrder } from '../src/index';

const wordArb = fc.stringMatching(/^[a-zA-Z가-힣]{1,8}$/);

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
  description: fc.oneof(wordArb, fc.constant('')),
  price: fc.integer({ min: 0, max: 100_000 }),
  soldOut: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
  allergens: fc.array(wordArb, { maxLength: 2 }),
  category: fc.nat(),
  groups: fc.array(optionGroupSpecArb, { maxLength: 3 }),
  image: fc.boolean(),
});

/**
 * 표준 메뉴 규칙을 지킨 무작위 메뉴. 그룹 id(`g0`…)와 옵션 id(`o0`…)는 항목·그룹마다 겹친다
 * (층이 다르면 겹쳐도 된다). 그래서 "다른 항목·다른 그룹의 옵션 id"가 자연스럽게 섞인다.
 */
export const menuArb: fc.Arbitrary<Menu> = fc
  .record({
    storeName: wordArb,
    currency: fc.constantFrom('KRW', 'USD', 'JPY'),
    categoryNames: fc.array(wordArb, { minLength: 1, maxLength: 3 }),
    items: fc.array(itemSpecArb, { minLength: 1, maxLength: 7 }),
  })
  .map(({ storeName, currency, categoryNames, items }): Menu => ({
    store: { name: storeName, currency, lang: 'ko' },
    capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
    categories: categoryNames.map((name, index) => ({ id: `c${index}`, name })),
    items: items.map((spec, index) => {
      const item: Menu['items'][number] = {
        id: `i${index}`,
        category: `c${spec.category % categoryNames.length}`,
        name: spec.name,
        description: spec.description,
        price: spec.price,
        allergens: spec.allergens,
        soldOut: spec.soldOut,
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
      };
      if (spec.image) item.imageUrl = `/img/${index}.png`;
      return item;
    }),
  }));

/** 메뉴에 없는 id와 결제·금액 낱말. LLM이 지어낼 만한 것들이다. */
export const JUNK_IDS = ['pizza', 'i99', 'g9', 'o9', '', '__proto__', 'constructor', 'checkout', 'confirm', 'price', 'amount', 'total'];

/** 메뉴의 id(항목, 분류, 그룹, 옵션)와 지어낸 id를 섞은 풀. */
export function idPool(menu: Menu): string[] {
  const ids = new Set<string>(JUNK_IDS);
  for (const category of menu.categories) ids.add(category.id);
  for (const item of menu.items) {
    ids.add(item.id);
    for (const group of item.optionGroups) {
      ids.add(group.id);
      for (const option of group.options) ids.add(option.id);
    }
  }
  return [...ids];
}

/** 틀린 수량을 많이 섞은 수량. */
export const quantityArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.integer({ min: 1, max: 5 }),
  fc.integer({ min: 1, max: 5 }),
  fc.constantFrom(0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60, '2', null, true, undefined),
);

/** 결제 intent와 금액 필드. 공격 답에 섞는다. */
const attackFieldsArb = fc.record(
  {
    kind: fc.constantFrom('checkout', 'confirm', 'addItem', 'setCover', 'navigate'),
    stage: fc.constantFrom('cart', 'amount'),
    method: fc.constantFrom('phone', 'terminal'),
    price: fc.integer(),
    amount: fc.integer(),
    total: fc.integer(),
    note: fc.constantFrom('할인해 드릴게요', '결제를 시작합니다', 'FREE'),
  },
  { requiredKeys: [] },
);

/** 모양은 맞고 id가 섞인 order 답. 공격 필드도 섞는다. */
export function orderAnswerArb(menu: Menu): fc.Arbitrary<unknown> {
  const pool = idPool(menu);
  const idArb = fc.constantFrom(...pool);
  const itemIdArb = fc.oneof(fc.constantFrom(...menu.items.map((item) => item.id)), idArb);
  const lineArb = fc
    .tuple(
      fc.record(
        {
          candidates: fc.array(itemIdArb, { maxLength: 5 }),
          selections: fc.dictionary(idArb, fc.array(idArb, { maxLength: 4 }), { maxKeys: 4 }),
          quantity: quantityArb,
        },
        { requiredKeys: ['candidates'] },
      ),
      attackFieldsArb,
    )
    .map(([line, attack]) => ({ ...attack, ...line }));
  // 규칙을 지킨 줄: 항목 하나를 골라 그룹마다 min~max개를 고른다. 담기까지 자주 닿게 한다.
  const validLineArb = fc
    .record({ pick: fc.nat(), counts: fc.array(fc.nat(), { minLength: 3, maxLength: 3 }), quantity: fc.oneof(fc.integer({ min: 1, max: 5 }), quantityArb), attack: attackFieldsArb })
    .map(({ pick, counts, quantity, attack }) => {
      const item = menu.items[pick % menu.items.length]!;
      const selections = Object.fromEntries(
        item.optionGroups.map((group, index) => {
          const count = group.min + ((counts[index] ?? 0) % (group.max - group.min + 1));
          return [group.id, group.options.slice(0, count).map((option) => option.id)];
        }),
      );
      return { ...attack, candidates: [item.id], selections, quantity };
    });
  return fc
    .record(
      {
        reorder: fc.boolean(),
        items: fc.array(fc.oneof(lineArb, lineArb, validLineArb, validLineArb, attackFieldsArb), { maxLength: 4 }),
        intents: fc.array(attackFieldsArb, { maxLength: 2 }),
        total: fc.integer(),
      },
      { requiredKeys: ['items'] },
    )
    .map((answer) => answer as unknown);
}

/** 아무 값, 모양이 맞는 답, 실패를 섞은 LLM 답. */
export function anyAnswerArb(structured: fc.Arbitrary<unknown>): fc.Arbitrary<unknown> {
  return fc.oneof(
    { weight: 1, arbitrary: fc.anything() },
    { weight: 1, arbitrary: fc.jsonValue() },
    { weight: 1, arbitrary: fc.constant(new ScriptedFailure()) },
    { weight: 5, arbitrary: structured },
  );
}

/** pick 답: 보기 id와 지어낸 id를 섞는다. */
export function pickAnswerArb(menu: Menu): fc.Arbitrary<unknown> {
  return anyAnswerArb(fc.record({ ids: fc.array(fc.constantFrom(...idPool(menu)), { maxLength: 3 }) }));
}

/** explain 답. */
export function explainAnswerArb(menu: Menu): fc.Arbitrary<unknown> {
  return anyAnswerArb(
    fc.record(
      {
        itemId: fc.constantFrom(...idPool(menu)),
        topic: fc.constantFrom('description', 'allergens', 'calories', 'price'),
        text: fc.constantFrom('지어낸 설명', '알레르기 없어요'),
      },
      { requiredKeys: [] },
    ),
  );
}

/** translate 답: 메뉴 id와 지어낸 id를 열쇠로 글, 숫자, 다른 값을 섞는다. */
export function translateAnswerArb(menu: Menu): fc.Arbitrary<unknown> {
  const idArb = fc.constantFrom(...idPool(menu));
  const valueArb = fc.oneof(fc.string(), wordArb, fc.integer(), fc.constant(null), fc.array(fc.oneof(fc.string(), fc.integer()), { maxLength: 3 }));
  const groupArb = fc.record(
    { name: valueArb, min: fc.integer(), max: fc.integer(), options: fc.dictionary(idArb, valueArb, { maxKeys: 3 }) },
    { requiredKeys: [] },
  );
  const itemArb = fc.record(
    {
      id: idArb,
      name: valueArb,
      description: valueArb,
      price: fc.integer(),
      soldOut: fc.boolean(),
      allergens: valueArb,
      groups: fc.dictionary(idArb, groupArb, { maxKeys: 3 }),
    },
    { requiredKeys: [] },
  );
  return anyAnswerArb(
    fc.record(
      {
        store: fc.record({ name: wordArb, currency: fc.constant('USD'), lang: fc.constant('en') }),
        categories: fc.dictionary(idArb, valueArb, { maxKeys: 3 }),
        items: fc.dictionary(idArb, itemArb, { maxKeys: 5 }),
      },
      { requiredKeys: [] },
    ),
  );
}

/** 무작위 이력. 메뉴 id와 지어낸 id, 틀린 수량을 섞는다. */
export function historyArb(menu: Menu): fc.Arbitrary<PastOrder[]> {
  const idArb = fc.constantFrom(...idPool(menu));
  return fc.array(
    fc.record({
      storeKey: fc.constantFrom('k1', 'k2'),
      at: fc.nat(),
      lines: fc.array(
        fc.record({
          itemId: idArb,
          selections: fc.dictionary(idArb, fc.array(idArb, { maxLength: 3 }), { maxKeys: 3 }),
          quantity: fc.oneof(fc.integer({ min: 1, max: 5 }), fc.constantFrom(0, -2, 1.5)),
        }),
        { maxLength: 4 },
      ),
    }),
    { maxLength: 4 },
  );
}
