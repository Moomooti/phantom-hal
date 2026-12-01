import * as fc from 'fast-check';
import type { Capability, Menu, MenuItem, OptionGroup } from '../src/index';

const idArb = fc.string({ minLength: 1, maxLength: 8 });
const textArb = fc.string({ maxLength: 12 });

const allCapabilities: Capability[] = ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'];

/** 규칙을 지킨 옵션 그룹: 옵션 id는 그룹 안에서 유일하고 0 ≤ min ≤ max ≤ 옵션 개수. */
const optionGroupArb: fc.Arbitrary<OptionGroup> = fc
  .uniqueArray(idArb, { maxLength: 4 })
  .chain((optionIds) =>
    fc.record({
      id: idArb,
      name: textArb,
      deltas: fc.array(fc.integer({ min: -5000, max: 5000 }), {
        minLength: optionIds.length,
        maxLength: optionIds.length,
      }),
      max: fc.integer({ min: 0, max: optionIds.length }),
    }).chain(({ id, name, deltas, max }) =>
      fc.integer({ min: 0, max }).map((min) => ({
        id,
        name,
        min,
        max,
        options: optionIds.map((optionId, index) => ({
          id: optionId,
          name: `option ${index}`,
          priceDelta: deltas[index]!,
        })),
      })),
    ),
  );

/** 규칙을 지킨 메뉴: id는 층 안에서 유일하고, 가격은 0 이상이며, 분류 참조와 옵션 범위가 맞다. */
export const validMenuArb: fc.Arbitrary<Menu> = fc
  .uniqueArray(fc.record({ id: idArb, name: textArb }), {
    selector: (category) => category.id,
    minLength: 1,
    maxLength: 4,
  })
  .chain((categories) =>
    fc
      .uniqueArray(
        fc.record({
          id: idArb,
          categoryIndex: fc.nat(),
          name: textArb,
          description: textArb,
          price: fc.integer({ min: 0, max: 1_000_000 }),
          allergens: fc.array(textArb, { maxLength: 2 }),
          soldOut: fc.boolean(),
          optionGroups: fc.uniqueArray(optionGroupArb, {
            selector: (group) => group.id,
            maxLength: 3,
          }),
        }),
        { selector: (item) => item.id, minLength: 1, maxLength: 5 },
      )
      .chain((rawItems) =>
        fc.subarray(allCapabilities).map(
          (capabilities): Menu => ({
            store: { name: 'store', currency: 'KRW', lang: 'ko' },
            capabilities,
            categories,
            items: rawItems.map(({ categoryIndex, ...rest }): MenuItem => ({
              ...rest,
              category: categories[categoryIndex % categories.length]!.id,
            })),
          }),
        ),
      ),
  );

/** 메뉴에 없는 분류 id를 하나 만든다. */
export function missingCategoryId(menu: Menu): string {
  const used = new Set(menu.categories.map((category) => category.id));
  let candidate = 'missing';
  while (used.has(candidate)) candidate += 'x';
  return candidate;
}

export interface ExpectedViolation {
  rule: 'negativePrice' | 'unknownCategory' | 'invalidOptionRange';
  path: string;
}

export interface ViolatingMenu {
  menu: Menu;
  expected: ExpectedViolation[];
}

/**
 * 규칙을 지킨 메뉴에서 항목마다, 옵션 그룹마다 위반을 골라 넣는다.
 * 어떤 위반을 어디에 넣었는지 `expected`로 함께 돌려준다. 위반 위치는 서로 겹치지 않는다.
 */
export const violatingMenuArb: fc.Arbitrary<ViolatingMenu> = fc
  .record({
    base: validMenuArb,
    seeds: fc.array(fc.nat(3), { minLength: 1, maxLength: 40 }),
    negatives: fc.array(fc.double({ min: -1_000_000, max: -0.0001, noNaN: true }), {
      minLength: 1,
      maxLength: 8,
    }),
  })
  .map(({ base, seeds, negatives }) => {
    const menu = structuredClone(base);
    const missing = missingCategoryId(menu);
    const expected: ExpectedViolation[] = [];
    let groupCounter = 0;

    menu.items.forEach((item, itemIndex) => {
      const seed = seeds[itemIndex % seeds.length]!;
      if (seed & 1) {
        item.price = negatives[itemIndex % negatives.length]!;
        expected.push({ rule: 'negativePrice', path: `items[${itemIndex}].price` });
      }
      if (seed & 2) {
        item.category = missing;
        expected.push({ rule: 'unknownCategory', path: `items[${itemIndex}].category` });
      }
      item.optionGroups.forEach((group, groupIndex) => {
        const groupSeed = seeds[(groupCounter + 7) % seeds.length]!;
        groupCounter += 1;
        if (groupSeed & 1) {
          group.min = group.max + 1; // min이 max보다 크다
          expected.push({
            rule: 'invalidOptionRange',
            path: `items[${itemIndex}].optionGroups[${groupIndex}]`,
          });
        }
      });
    });

    return { menu, expected };
  });
