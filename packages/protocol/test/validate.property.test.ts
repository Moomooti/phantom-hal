import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateMenu } from '../src/index';
import type { Menu, MenuViolation } from '../src/index';
import { missingCategoryId, validMenuArb, violatingMenuArb } from './arbitraries';
import { deepFreeze } from './helpers';

/** 속성마다 무작위 입력을 넣는 횟수. */
export const NUM_RUNS = 300;

/**
 * 속성을 NUM_RUNS번 돌린다. `fc.pre`로 건너뛴 입력은 세지 않고,
 * 본문이 끝까지 실행된 횟수가 정확히 NUM_RUNS인지 확인한다.
 */
function checkProperty<T>(arbitrary: fc.Arbitrary<T>, body: (value: T) => void): void {
  let completed = 0;
  fc.assert(
    fc.property(arbitrary, (value) => {
      body(value);
      completed += 1;
    }),
    { numRuns: NUM_RUNS },
  );
  expect(completed).toBe(NUM_RUNS);
}

function violationsOf(menu: Menu): MenuViolation[] {
  const result = validateMenu(menu);
  return result.ok ? [] : result.violations;
}

function keyOf(violation: { rule: string; path: string }): string {
  return `${violation.rule}@${violation.path}`;
}

/** 같은 층에서 id를 복사해 넣을 수 있는 자리. 원소가 2개 이상인 층만 모은다. */
interface Layer {
  size: number;
  copyId(menu: Menu, from: number, to: number): void;
  path(to: number): string;
}

function duplicableLayers(menu: Menu): Layer[] {
  const layers: Layer[] = [
    {
      size: menu.categories.length,
      copyId: (m, from, to) => void (m.categories[to]!.id = m.categories[from]!.id),
      path: (to) => `categories[${to}].id`,
    },
    {
      size: menu.items.length,
      copyId: (m, from, to) => void (m.items[to]!.id = m.items[from]!.id),
      path: (to) => `items[${to}].id`,
    },
  ];
  menu.items.forEach((item, itemIndex) => {
    layers.push({
      size: item.optionGroups.length,
      copyId: (m, from, to) => {
        const groups = m.items[itemIndex]!.optionGroups;
        groups[to]!.id = groups[from]!.id;
      },
      path: (to) => `items[${itemIndex}].optionGroups[${to}].id`,
    });
    item.optionGroups.forEach((group, groupIndex) => {
      layers.push({
        size: group.options.length,
        copyId: (m, from, to) => {
          const options = m.items[itemIndex]!.optionGroups[groupIndex]!.options;
          options[to]!.id = options[from]!.id;
        },
        path: (to) => `items[${itemIndex}].optionGroups[${groupIndex}].options[${to}].id`,
      });
    });
  });
  return layers.filter((layer) => layer.size >= 2);
}

describe('validateMenu: 속성 기반 테스트', () => {
  it('1. 규칙을 지켜 만든 임의 메뉴는 통과한다', () => {
    checkProperty(validMenuArb, (menu) => {
      expect(validateMenu(menu)).toEqual({ ok: true });
    });
  });

  it('2. 같은 층의 id를 복사해 넣으면 duplicateId로 실패하고, 다른 층끼리 같은 id는 통과한다', () => {
    // 2-1. 같은 층 안에서 앞 원소의 id를 뒤 원소에 복사하면 뒤 원소 위치가 보고된다.
    checkProperty(
      fc.record({ menu: validMenuArb, pickLayer: fc.nat(), pickFrom: fc.nat(), pickTo: fc.nat() }),
      ({ menu, pickLayer, pickFrom, pickTo }) => {
        const layers = duplicableLayers(menu);
        fc.pre(layers.length > 0);
        const layer = layers[pickLayer % layers.length]!;
        const from = pickFrom % (layer.size - 1);
        const to = from + 1 + (pickTo % (layer.size - 1 - from));

        const mutated = structuredClone(menu);
        layer.copyId(mutated, from, to);

        const violations = violationsOf(mutated);
        expect(violations.map(keyOf)).toContain(keyOf({ rule: 'duplicateId', path: layer.path(to) }));
      },
    );

    // 2-2. 어느 층에서도 안 쓰는 id 하나를 모든 층에 한 번씩 넣어도 통과한다.
    checkProperty(validMenuArb, (menu) => {
      const used = new Set<string>();
      menu.categories.forEach((c) => used.add(c.id));
      menu.items.forEach((item) => {
        used.add(item.id);
        item.optionGroups.forEach((group) => {
          used.add(group.id);
          group.options.forEach((option) => used.add(option.id));
        });
      });
      let shared = 'shared';
      while (used.has(shared)) shared += 'x';

      const mutated = structuredClone(menu);
      const renamed = mutated.categories[0]!.id;
      mutated.categories[0]!.id = shared; // 분류
      mutated.items.forEach((item) => {
        if (item.category === renamed) item.category = shared;
      });
      mutated.items[0]!.id = shared; // 항목
      mutated.items.forEach((item) => {
        const group = item.optionGroups[0];
        if (!group) return;
        group.id = shared; // 옵션 그룹 (항목마다 하나씩)
        const option = group.options[0];
        if (option) option.id = shared; // 옵션 (그룹마다 하나씩)
      });

      expect(validateMenu(mutated)).toEqual({ ok: true });
    });
  });

  it('3. 항목 가격 하나를 음수로 바꾸면 negativePrice로 실패한다', () => {
    checkProperty(
      fc.record({
        menu: validMenuArb,
        pick: fc.nat(),
        price: fc.double({ min: -1_000_000, max: -0.0001, noNaN: true }),
      }),
      ({ menu, pick, price }) => {
        const mutated = structuredClone(menu);
        const index = pick % mutated.items.length;
        mutated.items[index]!.price = price;

        expect(violationsOf(mutated).map(keyOf)).toEqual([
          keyOf({ rule: 'negativePrice', path: `items[${index}].price` }),
        ]);
      },
    );
  });

  it('4. 항목의 분류를 없는 id로 바꾸면 unknownCategory로 실패한다', () => {
    checkProperty(fc.record({ menu: validMenuArb, pick: fc.nat() }), ({ menu, pick }) => {
      const mutated = structuredClone(menu);
      const index = pick % mutated.items.length;
      mutated.items[index]!.category = missingCategoryId(mutated);

      expect(violationsOf(mutated).map(keyOf)).toEqual([
        keyOf({ rule: 'unknownCategory', path: `items[${index}].category` }),
      ]);
    });
  });

  it('5. 옵션 그룹의 min/max를 음수, 소수, min > max, max > 옵션 개수로 바꾸면 invalidOptionRange로 실패한다', () => {
    const breakers = {
      negativeMin: (group) => void (group.min = -1),
      fractionalMin: (group) => void (group.min = 0.5),
      fractionalMax: (group) => void (group.max = group.options.length + 0.5),
      minGreaterThanMax: (group) => void (group.min = group.max + 1),
      maxExceedsCount: (group) => void (group.max = group.options.length + 1),
    } satisfies Record<string, (group: Menu['items'][number]['optionGroups'][number]) => void>;

    checkProperty(
      fc.record({
        menu: validMenuArb,
        pick: fc.nat(),
        kind: fc.constantFrom(...(Object.keys(breakers) as (keyof typeof breakers)[])),
      }),
      ({ menu, pick, kind }) => {
        const slots = menu.items.flatMap((item, itemIndex) =>
          item.optionGroups.map((_, groupIndex) => ({ itemIndex, groupIndex })),
        );
        fc.pre(slots.length > 0);
        const { itemIndex, groupIndex } = slots[pick % slots.length]!;

        const mutated = structuredClone(menu);
        breakers[kind](mutated.items[itemIndex]!.optionGroups[groupIndex]!);

        expect(violationsOf(mutated).map(keyOf)).toEqual([
          keyOf({
            rule: 'invalidOptionRange',
            path: `items[${itemIndex}].optionGroups[${groupIndex}]`,
          }),
        ]);
      },
    );
  });

  it('6. priceDelta를 어떤 값(음수 포함)으로 바꿔도 결과가 바뀌지 않는다', () => {
    checkProperty(
      fc.record({
        scenario: violatingMenuArb,
        deltas: fc.array(fc.double({ noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 8,
        }),
      }),
      ({ scenario, deltas }) => {
        const before = validateMenu(scenario.menu);

        const mutated = structuredClone(scenario.menu);
        let counter = 0;
        for (const item of mutated.items) {
          for (const group of item.optionGroups) {
            for (const option of group.options) {
              option.priceDelta = deltas[counter % deltas.length]!;
              counter += 1;
            }
          }
        }

        expect(validateMenu(mutated)).toEqual(before);
      },
    );
  });

  it('7. 위반이 여러 개이면 모두, 그리고 그것만 보고한다', () => {
    checkProperty(violatingMenuArb, ({ menu, expected }) => {
      const actual = violationsOf(menu).map(keyOf).sort();
      expect(actual).toEqual(expected.map(keyOf).sort());
      expect(validateMenu(menu).ok).toBe(expected.length === 0);
    });
  });

  it('8. 입력을 바꾸지 않고, 같은 입력에 같은 결과를 낸다', () => {
    checkProperty(violatingMenuArb, ({ menu }) => {
      const snapshot = structuredClone(menu);
      deepFreeze(menu); // 바꾸려 하면 예외가 난다
      const first = validateMenu(menu);
      const second = validateMenu(menu);
      expect(second).toEqual(first);
      expect(menu).toEqual(snapshot);
    });
  });
});
