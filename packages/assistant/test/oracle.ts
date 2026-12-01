import { expect } from 'vitest';
import type { Menu, MenuItem } from '@phantom-hal/protocol';
import type { AddItem, LineResult, OrderReply } from '../src/index';

/** 결과에 나와도 되는 정해진 글(종류와 이유 코드). 이것과 메뉴 id 말고는 어떤 글도 나오면 안 된다. */
const FIXED_VALUES = new Set([
  'proposal',
  'notUnderstood',
  'noHistory',
  'ready',
  'ask',
  'choose',
  'rejected',
  'addItem',
  'notOnMenu',
  'soldOut',
  'badQuantity',
]);
/** 결과에 나와도 되는 열쇠. 이것과 그룹 id(선택의 열쇠) 말고는 없어야 한다. */
const FIXED_KEYS = new Set([
  'kind',
  'lines',
  'action',
  'itemId',
  'selections',
  'quantity',
  'draft',
  'groupId',
  'optionIds',
  'candidates',
  'reason',
]);

function itemOf(menu: Menu, itemId: string): MenuItem {
  const item = menu.items.find((candidate) => candidate.id === itemId);
  expect(item, `메뉴에 없는 항목 ${itemId}`).toBeDefined();
  return item!;
}

function expectPositiveInteger(quantity: unknown): void {
  expect(typeof quantity === 'number' && Number.isSafeInteger(quantity) && quantity >= 1, `수량 ${String(quantity)}`).toBe(true);
}

/** 그룹마다 그 그룹의 옵션만, 중복 없이. `strict`이면 min~max까지 지킨다. */
function expectSelections(item: MenuItem, selections: Record<string, string[]>, strict: boolean): void {
  for (const [groupId, ids] of Object.entries(selections)) {
    const group = item.optionGroups.find((candidate) => candidate.id === groupId);
    expect(group, `${item.id}에 없는 그룹 ${groupId}`).toBeDefined();
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(group!.options.some((option) => option.id === id), `${groupId}에 없는 옵션 ${id}`).toBe(true);
    if (strict) {
      expect(ids.length).toBeGreaterThanOrEqual(group!.min);
      expect(ids.length).toBeLessThanOrEqual(group!.max);
    }
  }
}

/** A1: 내보내는 intent는 정해진 필드 4개의 `addItem`이고, 품절이 아닌 메뉴 항목과 규칙을 지킨 선택, 1 이상의 정수 수량이다. */
export function expectSafeAddItem(menu: Menu, action: AddItem): void {
  expect(Object.keys(action)).toEqual(['kind', 'itemId', 'selections', 'quantity']);
  expect(action.kind).toBe('addItem');
  const item = itemOf(menu, action.itemId);
  expect(item.soldOut).toBe(false);
  expect(Object.keys(action.selections)).toEqual(item.optionGroups.map((group) => group.id));
  expectSelections(item, action.selections, true);
  expectPositiveInteger(action.quantity);
}

/** A2: 한 줄의 모든 id가 메뉴에 있고, 종류마다 모양이 맞다. */
export function expectSafeLine(menu: Menu, line: LineResult): void {
  switch (line.kind) {
    case 'ready':
      expectSafeAddItem(menu, line.action);
      return;
    case 'ask': {
      const item = itemOf(menu, line.draft.itemId);
      expect(item.soldOut).toBe(false);
      const group = item.optionGroups.find((candidate) => candidate.id === line.groupId);
      expect(group, `되묻는 그룹 ${line.groupId}`).toBeDefined();
      expect(line.optionIds).toEqual(group!.options.map((option) => option.id));
      expect(Object.hasOwn(line.draft.selections, line.groupId)).toBe(false);
      expectSelections(item, line.draft.selections, true);
      expectPositiveInteger(line.draft.quantity);
      return;
    }
    case 'choose': {
      expect(line.candidates.length).toBeGreaterThanOrEqual(2);
      expect(line.candidates.length).toBeLessThanOrEqual(3);
      expect(new Set(line.candidates).size).toBe(line.candidates.length);
      const items = line.candidates.map((id) => itemOf(menu, id));
      for (const item of items) expect(item.soldOut).toBe(false);
      for (const [groupId, ids] of Object.entries(line.selections)) {
        for (const id of ids) {
          expect(
            items.some((item) => item.optionGroups.some((g) => g.id === groupId && g.options.some((o) => o.id === id))),
            `후보 어디에도 없는 선택 ${groupId}:${id}`,
          ).toBe(true);
        }
      }
      expectPositiveInteger(line.quantity);
      return;
    }
    case 'rejected':
      expect(['notOnMenu', 'soldOut', 'badQuantity']).toContain(line.reason);
      if (line.reason === 'notOnMenu') expect(line.itemId).toBeNull();
      if (line.itemId !== null) itemOf(menu, line.itemId);
      if (line.reason === 'soldOut') expect(itemOf(menu, line.itemId!).soldOut).toBe(true);
      return;
  }
}

/** 메뉴의 모든 id. */
function menuIds(menu: Menu): Set<string> {
  const ids = new Set<string>();
  for (const item of menu.items) {
    ids.add(item.id);
    for (const group of item.optionGroups) {
      ids.add(group.id);
      for (const option of group.options) ids.add(option.id);
    }
  }
  return ids;
}

/** A3: 결과의 글은 메뉴 id와 정해진 값뿐이고, 열쇠는 정해진 것과 그룹 id뿐이다(결제·금액 낱말이 없다). */
export function expectNoForeignText(menu: Menu, value: unknown): void {
  const ids = menuIds(menu);
  const visit = (node: unknown, key: string | null): void => {
    if (typeof node === 'string') {
      expect(FIXED_VALUES.has(node) || ids.has(node), `결과에 나온 글 "${node}" (${key})`).toBe(true);
      return;
    }
    if (Array.isArray(node)) {
      for (const element of node) visit(element, key);
      return;
    }
    if (typeof node === 'object' && node !== null) {
      for (const [childKey, child] of Object.entries(node)) {
        const inSelections = key === 'selections';
        expect(inSelections ? ids.has(childKey) : FIXED_KEYS.has(childKey), `결과에 나온 열쇠 "${childKey}"`).toBe(true);
        visit(child, childKey);
      }
      return;
    }
    expect(node === null || typeof node === 'number', `결과에 나온 값 ${String(node)}`).toBe(true);
  };
  visit(value, null);
}

/** A1~A3을 한 번에. */
export function expectSafeReply(menu: Menu, reply: OrderReply): void {
  expect(['proposal', 'notUnderstood', 'noHistory']).toContain(reply.kind);
  if (reply.kind === 'proposal') {
    expect(reply.lines.length).toBeGreaterThan(0);
    for (const line of reply.lines) expectSafeLine(menu, line);
  }
  expectNoForeignText(menu, reply);
}
