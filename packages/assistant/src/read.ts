import type { Selections } from '@phantom-hal/protocol';

/**
 * LLM 답(`unknown`)에서 정해진 모양만 꺼낸다. 답을 믿지 않는다.
 * - 객체가 아니면 맞지 않음이다. 틀린 필드는 그 필드만 없는 것으로 본다.
 * - 자기 키(`Object.hasOwn`)만 읽는다. 새 객체는 `Object.fromEntries`로 만들어 원형을 건드리지 않는다.
 * - 값을 읽다가 예외가 나면(이상한 객체) 맞지 않음으로 본다.
 */

/** 항목은 이만큼까지만 읽는다. 큰 답으로 폰이 멈추지 않게 하려는 임시 상한이다. */
export const MAX_ITEMS = 20;
/** 한 항목의 후보, 한 그룹의 옵션, 고른 id는 이만큼까지만 읽는다. */
export const MAX_IDS = 20;
/** 한 항목의 선택에서 그룹은 이만큼까지만 읽는다. */
export const MAX_GROUPS = 20;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 자기 키의 값. 없으면 `undefined`. */
export function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 문자열 배열에서 문자열만, 중복 없이, 앞에서부터 `limit`개. 배열이 아니면 빈 배열. */
export function readStrings(value: unknown, limit = MAX_IDS): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const element of value.slice(0, limit * 4)) {
    if (typeof element === 'string' && !seen.has(element)) seen.add(element);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

/** 그룹 id → 옵션 id들. 문자열 배열이 아닌 값의 그룹은 버린다. */
export function readSelections(value: unknown): Selections {
  if (!isRecord(value)) return {};
  const entries: [string, string[]][] = [];
  for (const key of Object.keys(value).slice(0, MAX_GROUPS)) {
    const ids = own(value, key);
    if (Array.isArray(ids)) entries.push([key, readStrings(ids)]);
  }
  return Object.fromEntries(entries);
}

/** 말로 주문의 한 항목. `quantity`는 읽은 그대로(검사는 order.ts가 한다). 없으면 `undefined`. */
export interface RawLine {
  candidates: string[];
  selections: Selections;
  quantity: unknown;
}

export interface OrderAnswer {
  reorder: boolean;
  items: RawLine[];
}

function guarded<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** order 답: `{ reorder?: boolean; items?: { candidates?, selections?, quantity? }[] }`. 맞지 않으면 `null`. */
export function readOrderAnswer(value: unknown): OrderAnswer | null {
  return guarded(() => {
    if (!isRecord(value)) return null;
    const reorder = own(value, 'reorder') === true;
    const rawItems = own(value, 'items');
    const items: RawLine[] = [];
    if (Array.isArray(rawItems)) {
      for (const entry of rawItems.slice(0, MAX_ITEMS)) {
        if (!isRecord(entry)) continue;
        const quantity = own(entry, 'quantity');
        items.push({
          candidates: readStrings(own(entry, 'candidates')),
          selections: readSelections(own(entry, 'selections')),
          // 숫자가 아닌 수량(문자열 등)도 그대로 넘겨 badQuantity로 판단하게 한다. 원래 값은 결과에 담기지 않는다.
          quantity: typeof quantity === 'number' ? quantity : quantity === undefined ? undefined : Number.NaN,
        });
      }
    }
    if (!reorder && items.length === 0) return null;
    return { reorder, items };
  }, null);
}

export type ExplainTopic = 'description' | 'allergens';

/** explain 답: `{ itemId?: string; topic?: 'description' | 'allergens' }`. 맞지 않으면 `null`. */
export function readExplainAnswer(value: unknown): { itemId: string; topic: ExplainTopic } | null {
  return guarded(() => {
    if (!isRecord(value)) return null;
    const itemId = own(value, 'itemId');
    const topic = own(value, 'topic');
    if (typeof itemId !== 'string') return null;
    if (topic !== 'description' && topic !== 'allergens') return null;
    return { itemId, topic };
  }, null);
}

/** pick 답: `{ ids?: string[] }`. 맞지 않으면 빈 배열. */
export function readPickAnswer(value: unknown): string[] {
  return guarded(() => (isRecord(value) ? readStrings(own(value, 'ids')) : []), []);
}
