import * as fc from 'fast-check';
import type { CartLine, IntentAction, Menu, MenuItem, PayMethod, Selections } from '@phantom-hal/protocol';

/** 메뉴와 상관없는 씨앗. 실행 때 포트의 메뉴에 맞춰 장바구니 줄로 바꾼다(어느 포트에나 쓰기 위해). */
export interface LineSeed {
  pick: number;
  choices: number[];
  quantity: number;
}

export const lineSeedArb: fc.Arbitrary<LineSeed> = fc.record({
  pick: fc.nat(),
  choices: fc.array(fc.nat(), { minLength: 6, maxLength: 6 }),
  quantity: fc.integer({ min: 1, max: 3 }),
});

export const cartSeedArb = fc.array(lineSeedArb, { minLength: 1, maxLength: 4 });

export function availableItems(menu: Menu): MenuItem[] {
  return menu.items.filter((item) => !item.soldOut);
}

/** 씨앗으로 그 항목의 규칙(min~max)을 지킨 선택을 만든다. */
export function selectionsFor(item: MenuItem, choices: readonly number[]): Selections {
  const selections: Selections = {};
  item.optionGroups.forEach((group, index) => {
    const seed = choices[index % Math.max(choices.length, 1)] ?? 0;
    const count = group.min + (seed % (group.max - group.min + 1));
    const ids: string[] = [];
    for (let k = 0; k < count; k += 1) ids.push(group.options[(seed + k) % group.options.length]!.id);
    if (ids.length > 0) selections[group.id] = ids;
  });
  return selections;
}

/** 씨앗 → 담기 intent. 팔 수 있는 항목이 없으면 `null`. */
export function addItemFor(menu: Menu, seed: LineSeed): Extract<IntentAction, { kind: 'addItem' }> | null {
  const items = availableItems(menu);
  if (items.length === 0) return null;
  const item = items[seed.pick % items.length]!;
  return { kind: 'addItem', itemId: item.id, selections: selectionsFor(item, seed.choices), quantity: seed.quantity };
}

/** 씨앗 → 장바구니(줄 번호 포함). */
export function cartFor(menu: Menu, seeds: readonly LineSeed[]): CartLine[] {
  return seeds.flatMap((seed, index) => {
    const action = addItemFor(menu, seed);
    return action === null ? [] : [{ lineId: `line-${index + 1}`, itemId: action.itemId, selections: action.selections, quantity: action.quantity }];
  });
}

/** 가게가 지원하는 결제 수단 하나(카드 단말기 먼저). 폰 결제는 폰이 연결돼 있어야 한다. */
export function payMethodFor(menu: Menu, phoneConnected: boolean, seed: number): PayMethod {
  const methods: PayMethod[] = [];
  if (menu.capabilities.includes('payAtTerminal')) methods.push('terminal');
  if (menu.capabilities.includes('payOnPhone') && phoneConnected) methods.push('phone');
  return methods[seed % Math.max(methods.length, 1)] ?? 'terminal';
}

/** 비교용: 빈 그룹을 빼고 옵션 id를 정렬한 선택. */
export function normalizeSelections(selections: Selections): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(selections)
      .filter(([, ids]) => ids.length > 0)
      .map(([groupId, ids]) => [groupId, [...ids].sort()])
      .sort(([a], [b]) => (a! < b! ? -1 : 1)),
  );
}
