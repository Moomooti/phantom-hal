import type { Menu, Selections } from '@phantom-hal/protocol';
import { findItem, guardIntents, normalizeSelections, quantityValid } from './guard';
import type { AddItem } from './guard';
import type { PastOrder } from './history';
import { reorderLast } from './history';
import type { Choice, LlmClient } from './llm';
import { safeRun } from './llm';
import { readOrderAnswer, readPickAnswer } from './read';
import type { RawLine } from './read';

/** 후보는 이만큼까지 보여 준다(설계서: "후보 2~3개"). */
export const MAX_CANDIDATES = 3;

/** 담으려는 한 줄. 되물음 중에도 이 모양으로 들고 있는다. */
export interface Draft {
  itemId: string;
  selections: Selections;
  quantity: number;
}

export type RejectReason = 'notOnMenu' | 'soldOut' | 'badQuantity';

/** 말로 주문의 한 항목에 대한 판단. */
export type LineResult =
  | { kind: 'ready'; action: AddItem }
  /** 필수 옵션 되물음. `optionIds`는 메뉴의 그 그룹 옵션 전부(메뉴 순서)다. */
  | { kind: 'ask'; draft: Draft; groupId: string; optionIds: string[] }
  /** 모호함: 후보 2~3개. `selections`는 후보 중 어느 항목에든 맞는 그룹·옵션만 남긴 것이다. */
  | { kind: 'choose'; candidates: string[]; selections: Selections; quantity: number }
  /** 담을 수 없음. 메뉴에 없는 id는 되돌려 주지 않는다(`itemId: null`). */
  | { kind: 'rejected'; reason: RejectReason; itemId: string | null };

export type Pending = Extract<LineResult, { kind: 'ask' | 'choose' }>;

export type OrderReply =
  | { kind: 'proposal'; lines: LineResult[] }
  | { kind: 'notUnderstood' }
  | { kind: 'noHistory' };

/** 이력으로 다시 주문할 때 넘기는 것. 이력은 LLM에 넘기지 않는다. */
export interface HistoryInput {
  entries: readonly PastOrder[];
  storeKey: string;
}

/** 후보들 중 어느 항목에든 있는 그룹·옵션만 남긴다. */
function selectionsForCandidates(menu: Menu, candidates: readonly string[], selections: Selections): Selections {
  const entries: [string, string[]][] = [];
  for (const [groupId, ids] of Object.entries(selections)) {
    const kept = ids.filter((id) =>
      candidates.some((itemId) =>
        findItem(menu, itemId)?.optionGroups.some(
          (group) => group.id === groupId && group.options.some((option) => option.id === id),
        ),
      ),
    );
    if (kept.length > 0) entries.push([groupId, [...new Set(kept)]]);
  }
  return Object.fromEntries(entries);
}

/**
 * 한 항목을 메뉴로 판단한다. LLM은 id만 주고, 되물을지·후보로 보일지·담을 수 있는지는 여기서 정한다.
 * 판단 순서는 design.md "evaluateLine 판단 순서"를 따른다.
 */
export function evaluateLine(menu: Menu, raw: RawLine): LineResult {
  const existing = [...new Set(raw.candidates)].filter((id) => findItem(menu, id) !== undefined);
  if (existing.length === 0) return { kind: 'rejected', reason: 'notOnMenu', itemId: null };
  const available = existing.filter((id) => findItem(menu, id)?.soldOut === false);
  if (available.length === 0) return { kind: 'rejected', reason: 'soldOut', itemId: existing[0]! };

  const quantity = raw.quantity === undefined ? 1 : raw.quantity;
  if (!quantityValid(quantity)) {
    return { kind: 'rejected', reason: 'badQuantity', itemId: available.length === 1 ? available[0]! : null };
  }

  if (available.length >= 2) {
    // 후보는 메뉴 순서로 보인다(사용자 결정).
    const candidates = menu.items.map((item) => item.id).filter((id) => available.includes(id)).slice(0, MAX_CANDIDATES);
    return {
      kind: 'choose',
      candidates,
      selections: selectionsForCandidates(menu, candidates, raw.selections),
      quantity,
    };
  }

  const item = findItem(menu, available[0]!)!;
  const normalized = normalizeSelections(item, raw.selections);
  const fits = (group: (typeof item.optionGroups)[number]): boolean => {
    const count = (normalized[group.id] ?? []).length;
    return count >= group.min && count <= group.max;
  };
  // 규칙을 지킨 그룹의 선택은 모두 들고 있고, 어긴 첫 그룹(메뉴 순서)을 묻는다.
  const kept: [string, string[]][] = item.optionGroups
    .filter(fits)
    .map((group) => [group.id, normalized[group.id] ?? []]);
  const failing = item.optionGroups.find((group) => !fits(group));
  if (failing !== undefined) {
    return {
      kind: 'ask',
      draft: { itemId: item.id, selections: Object.fromEntries(kept), quantity },
      groupId: failing.id,
      optionIds: failing.options.map((option) => option.id),
    };
  }
  const [action] = guardIntents(menu, [
    { kind: 'addItem', itemId: item.id, selections: Object.fromEntries(kept), quantity },
  ]);
  // 위에서 규칙을 모두 확인했으므로 거름을 지난다. 그래도 지나지 못하면 담지 않는다.
  return action === undefined ? { kind: 'rejected', reason: 'notOnMenu', itemId: null } : { kind: 'ready', action };
}

/**
 * 말을 제안으로 바꾼다. LLM에는 말, 언어 이름, 메뉴만 넘긴다.
 * LLM이 실패하거나 답의 모양이 맞지 않으면 `notUnderstood`다. 예외를 던지지 않는다.
 * LLM이 "저번과 같은 걸로"(`reorder`)라고 답하면 이력이 있을 때 `reorderLast`의 결과를 돌려준다.
 */
export async function orderFromText(
  llm: LlmClient,
  menu: Menu,
  text: string,
  lang: string,
  history?: HistoryInput,
): Promise<OrderReply> {
  const answer = readOrderAnswer(await safeRun(llm, { kind: 'order', text, lang, menu }));
  if (answer === null) return { kind: 'notUnderstood' };
  if (answer.reorder) {
    return history === undefined ? { kind: 'noHistory' } : reorderLast(history.entries, history.storeKey, menu);
  }
  return { kind: 'proposal', lines: answer.items.map((raw) => evaluateLine(menu, raw)) };
}

/** 고른 id 목록에서 문자열만, 보기에 있는 것만, 중복 없이. */
function pickFrom(ids: readonly unknown[], allowed: readonly string[]): string[] {
  const picked: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && allowed.includes(id) && !picked.includes(id)) picked.push(id);
  }
  return picked;
}

/**
 * 되물음이나 후보에 화면에서 답했다. LLM을 부르지 않는다.
 * - ask: 그 그룹의 옵션(지금 메뉴 기준)만 남겨 넣고 다시 판단한다. 다음 필수 그룹이 모자라면 다음 되물음이 나온다.
 * - choose: 후보에 있는 첫 id로 정하고 다시 판단한다. 후보에 있는 id가 없으면 같은 후보를 그대로 돌려준다.
 */
export function resolvePending(menu: Menu, pending: Pending, ids: readonly unknown[]): LineResult {
  if (pending.kind === 'ask') {
    const item = findItem(menu, pending.draft.itemId);
    const group = item?.optionGroups.find((candidate) => candidate.id === pending.groupId);
    const allowed = group === undefined ? [] : group.options.map((option) => option.id);
    const selections: Selections = Object.fromEntries([
      ...Object.entries(pending.draft.selections).filter(([groupId]) => groupId !== pending.groupId),
      [pending.groupId, pickFrom(ids, allowed)],
    ]);
    return evaluateLine(menu, { candidates: [pending.draft.itemId], selections, quantity: pending.draft.quantity });
  }
  const [chosen] = pickFrom(ids, pending.candidates);
  if (chosen === undefined) return pending;
  return evaluateLine(menu, { candidates: [chosen], selections: pending.selections, quantity: pending.quantity });
}

/** 되물음·후보의 보기: id와 메뉴의 이름. */
export function choicesOf(menu: Menu, pending: Pending): Choice[] {
  if (pending.kind === 'choose') {
    return pending.candidates.flatMap((id) => {
      const item = findItem(menu, id);
      return item === undefined ? [] : [{ id, name: item.name }];
    });
  }
  const group = findItem(menu, pending.draft.itemId)?.optionGroups.find((g) => g.id === pending.groupId);
  return group === undefined ? [] : group.options.map((option) => ({ id: option.id, name: option.name }));
}

/**
 * 되물음이나 후보에 말로 답했다. LLM이 보기 중에서 고른다. LLM이 실패하거나 모양이 틀리면 pending을 그대로 돌려준다.
 */
export async function answerPending(
  llm: LlmClient,
  menu: Menu,
  pending: Pending,
  text: string,
  lang: string,
): Promise<LineResult> {
  const ids = readPickAnswer(await safeRun(llm, { kind: 'pick', text, lang, choices: choicesOf(menu, pending) }));
  if (ids.length === 0) return pending;
  return resolvePending(menu, pending, ids);
}

/** 준비된 줄의 intent. 안전 거름을 한 번 더 지난다. 보내는 일은 `apps/phone`이 한다. */
export function intentsOf(menu: Menu, reply: OrderReply | readonly LineResult[]): AddItem[] {
  const lines = Array.isArray(reply) ? reply : 'lines' in reply ? reply.lines : [];
  return guardIntents(
    menu,
    lines.flatMap((line: LineResult) => (line.kind === 'ready' ? [line.action] : [])),
  );
}
