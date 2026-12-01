import type { Menu, Selections } from '@phantom-hal/protocol';
import { evaluateLine } from './order';
import type { OrderReply } from './order';

/** 가게마다 남기는 지난 주문 개수의 기본값(임시 값). */
export const DEFAULT_HISTORY_LIMIT = 10;

/** 지난 주문의 한 줄. 금액과 이름은 담지 않는다. */
export interface PastLine {
  itemId: string;
  selections: Selections;
  quantity: number;
}

/** 지난 주문 하나. 폰에만 저장한다. */
export interface PastOrder {
  /** 가게를 가리키는 열쇠. 호출한 쪽(`apps/phone`)이 정한다. */
  storeKey: string;
  /** 기록한 시각(밀리초). */
  at: number;
  lines: PastLine[];
}

/**
 * 이력 저장소. `apps/phone`이 폰 안의 저장소로 구현한다. 이 패키지는 저장소를 직접 쓰지 않고,
 * 이력을 LLM, 키오스크, 중계 서버로 보내는 함수를 두지 않는다.
 */
export interface HistoryStore {
  load(): Promise<PastOrder[]>;
  save(entries: PastOrder[]): Promise<void>;
}

function copyLine(line: { itemId: string; selections: Selections; quantity: number }): PastLine {
  return {
    itemId: line.itemId,
    selections: Object.fromEntries(Object.entries(line.selections).map(([groupId, ids]) => [groupId, [...ids]])),
    quantity: line.quantity,
  };
}

/**
 * 새 주문을 맨 앞에 더한 새 이력을 돌려준다. 줄에서 `itemId`, `selections`, `quantity`만 복사한다
 * (`lineId`, 금액, 이름은 담지 않는다). 같은 가게의 것은 최근 `limit`개만 남기고, 다른 가게의 것은 그대로 둔다.
 * 빈 주문은 더하지 않는다.
 */
export function recordOrder(
  entries: readonly PastOrder[],
  storeKey: string,
  lines: readonly { itemId: string; selections: Selections; quantity: number }[],
  now: number,
  limit: number = DEFAULT_HISTORY_LIMIT,
): PastOrder[] {
  const existing = entries.map((entry) => ({ storeKey: entry.storeKey, at: entry.at, lines: entry.lines.map(copyLine) }));
  if (lines.length === 0) return existing;
  const added: PastOrder = { storeKey, at: now, lines: lines.map(copyLine) };
  const keep = Math.max(0, Math.floor(limit));
  let sameStore = 0;
  return [added, ...existing].filter((entry) => {
    if (entry.storeKey !== storeKey) return true;
    sameStore += 1;
    return sameStore <= keep;
  });
}

/** 그 가게의 가장 최근 주문. 앞에 있을수록 최근이다. */
function lastOrder(entries: readonly PastOrder[], storeKey: string): PastOrder | undefined {
  return entries.find((entry) => entry.storeKey === storeKey && entry.lines.length > 0);
}

/**
 * "저번과 같은 걸로". 그 가게의 가장 최근 주문을 지금 메뉴로 다시 판단한다. 사라진 항목, 품절, 바뀐 옵션은
 * 말로 주문과 같은 규칙으로 담을 수 없음이나 되물음이 된다. 이력이 없으면 `noHistory`다.
 */
export function reorderLast(entries: readonly PastOrder[], storeKey: string, menu: Menu): OrderReply {
  const order = lastOrder(entries, storeKey);
  if (order === undefined) return { kind: 'noHistory' };
  return {
    kind: 'proposal',
    lines: order.lines.map((line) =>
      evaluateLine(menu, { candidates: [line.itemId], selections: line.selections, quantity: line.quantity }),
    ),
  };
}

/** 이력을 지운다. `storeKey`를 주면 그 가게의 것만, 아니면 모두. */
export function clearHistory(entries: readonly PastOrder[], storeKey?: string): PastOrder[] {
  if (storeKey === undefined) return [];
  return entries
    .filter((entry) => entry.storeKey !== storeKey)
    .map((entry) => ({ storeKey: entry.storeKey, at: entry.at, lines: entry.lines.map(copyLine) }));
}
