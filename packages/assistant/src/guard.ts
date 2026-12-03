import type { IntentAction, Menu, MenuItem, Selections } from '@phantom-hal/protocol';
import { MAX_LINE_QUANTITY } from '@phantom-hal/protocol';
import { isRecord, own } from './read';

/** 이 패키지가 내보내는 유일한 intent. */
export type AddItem = Extract<IntentAction, { kind: 'addItem' }>;

/** 메뉴에서 항목을 찾는다. */
export function findItem(menu: Menu, itemId: string): MenuItem | undefined {
  return menu.items.find((item) => item.id === itemId);
}

/** 수량이 1 이상, 줄당 상한(`MAX_LINE_QUANTITY`, 임시 값 20) 이하의 정수인지. */
export function quantityValid(quantity: unknown): quantity is number {
  return typeof quantity === 'number' && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= MAX_LINE_QUANTITY;
}

/**
 * 선택을 항목의 그룹 모양으로 다시 만든다: 항목의 모든 그룹을 메뉴 순서로, 그룹마다 그 그룹에 있는 옵션 id만
 * 중복 없이(고른 순서) 담는다. 항목에 없는 그룹과 옵션은 버린다. `min`~`max`는 보지 않는다.
 */
export function normalizeSelections(item: MenuItem, selections: unknown): Selections {
  const source = isRecord(selections) ? selections : {};
  return Object.fromEntries(
    item.optionGroups.map((group) => {
      const known = new Set(group.options.map((option) => option.id));
      const raw = own(source, group.id);
      const picked: string[] = [];
      if (Array.isArray(raw)) {
        for (const id of raw) {
          if (typeof id === 'string' && known.has(id) && !picked.includes(id)) picked.push(id);
        }
      }
      return [group.id, picked];
    }),
  );
}

/** 선택이 항목의 규칙(그룹마다 있는 옵션만, 중복 없음, min~max개, 없는 그룹 없음)을 지키는지. */
export function selectionsValid(item: MenuItem, selections: unknown): boolean {
  if (!isRecord(selections)) return false;
  const groupIds = new Set(item.optionGroups.map((group) => group.id));
  if (Object.keys(selections).some((key) => !groupIds.has(key))) return false;
  return item.optionGroups.every((group) => {
    const raw = own(selections, group.id) ?? [];
    if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string')) return false;
    if (new Set(raw).size !== raw.length) return false;
    const known = new Set(group.options.map((option) => option.id));
    if (raw.some((id: string) => !known.has(id))) return false;
    return raw.length >= group.min && raw.length <= group.max;
  });
}

/**
 * 안전 거름. LLM이 무엇을 돌려주든 마지막에 이것을 지난다.
 * - `addItem`이 아닌 것(`checkout`, `confirm` 등 모두)은 버린다.
 * - 품절이 아닌 메뉴 항목, 그 항목의 규칙을 지킨 선택, 1 이상의 정수 수량인 것만 남긴다.
 * - 남은 것을 정해진 필드 4개로 새로 만든다. 다른 필드(금액, 글)는 따라가지 않는다.
 */
export function guardIntents(menu: Menu, actions: readonly unknown[]): AddItem[] {
  const result: AddItem[] = [];
  for (const action of actions) {
    try {
      if (!isRecord(action) || own(action, 'kind') !== 'addItem') continue;
      const itemId = own(action, 'itemId');
      if (typeof itemId !== 'string') continue;
      const item = findItem(menu, itemId);
      if (item === undefined || item.soldOut) continue;
      const quantity = own(action, 'quantity');
      if (!quantityValid(quantity)) continue;
      const selections = own(action, 'selections');
      if (!selectionsValid(item, selections)) continue;
      result.push({ kind: 'addItem', itemId: item.id, selections: normalizeSelections(item, selections), quantity });
    } catch {
      // 읽다가 예외가 나는 값은 버린다.
    }
  }
  return result;
}
