import type { AssistantPrompt, Menu } from '@phantom-hal/protocol';
import { ASSISTANT_PROMPT_CHOICES_MAX, ASSISTANT_PROMPT_TEXT_MAX } from '@phantom-hal/protocol';
import { findItem } from './guard';
import type { LlmTask } from './llm';
import type { Pending } from './order';

/**
 * 실제 LLM 어댑터가 보낼 글. [설계서 보완] (사용자 결정: 실제 어댑터 1개)
 * 답은 JSON 하나여야 하고, 모양은 design.md "LLM 답의 모양"과 같다. 이 글을 지켜도 지키지 않아도
 * 결과는 이 패키지의 읽기와 안전 거름을 지난다. 이력, 모드, 이름은 넣지 않는다.
 */
export interface LlmPrompt {
  system: string;
  user: string;
}

const COMMON =
  'You are a kiosk ordering helper. Use only ids that appear in the given menu. ' +
  'Never invent items, never set prices or amounts, never start payment. Reply with one JSON object only.';

const SCHEMAS: Record<LlmTask['kind'], string> = {
  order:
    '{"reorder"?: boolean, "items": [{"candidates": [itemId, ...], "selections"?: {groupId: [optionId, ...]}, "quantity"?: integer}]}. ' +
    'Put one id in candidates when sure, 2-3 ids when the words are ambiguous. Set reorder true for "the same as last time".',
  explain: '{"itemId": itemId, "topic": "description" | "allergens"}. Only identify what is asked; do not answer.',
  pick: '{"ids": [id, ...]} choosing among the given choices.',
  translate:
    'The same JSON shape as the given texts, with every string translated into the target language. Keep all keys (ids) as they are.',
};

/** 메뉴를 LLM에 넘길 모양: id, 이름, 분류, 옵션 그룹(min, max), 품절. 가격은 넘기지 않는다. */
function menuForPrompt(menu: Menu): unknown {
  return {
    categories: menu.categories.map((category) => ({ id: category.id, name: category.name })),
    items: menu.items.map((item) => ({
      id: item.id,
      category: item.category,
      name: item.name,
      // 다른 언어의 이름(있으면). 여행자의 말을 알아듣는 데 쓴다.
      otherNames: Object.values(item.i18n ?? {}).flatMap((text) => (typeof text.name === 'string' && text.name !== '' ? [text.name] : [])),
      soldOut: item.soldOut,
      optionGroups: item.optionGroups.map((group) => ({
        id: group.id,
        name: group.name,
        min: group.min,
        max: group.max,
        options: group.options.map((option) => ({ id: option.id, name: option.name })),
      })),
    })),
  };
}

export function buildPrompt(task: LlmTask): LlmPrompt {
  const system = `${COMMON}\nReply shape: ${SCHEMAS[task.kind]}`;
  switch (task.kind) {
    case 'order':
    case 'explain':
      return { system, user: JSON.stringify({ lang: task.lang, menu: menuForPrompt(task.menu), words: task.text }) };
    case 'pick':
      return { system, user: JSON.stringify({ lang: task.lang, choices: task.choices, words: task.text }) };
    case 'translate':
      return { system, user: JSON.stringify({ targetLang: task.lang, texts: task.texts }) };
  }
}

/** 물음 글(ko, en). 그 밖의 언어는 영어. [안] */
const ASK_TEXT = {
  ko: (group: string) => `${group}을(를) 골라 주세요`,
  en: (group: string) => `Please choose ${group}`,
};
const CHOOSE_TEXT = { ko: '어느 것으로 할까요?', en: 'Which one would you like?' };

/**
 * 되물음·후보를 두 화면에 보일 물음(`SessionState.assistantPrompt`)으로 바꾼다. [설계서 보완]
 * 폰이 `setAssistantPrompt`로 보낸다. ask는 옵션 id, choose는 항목 id를 보기로 쓴다. 메뉴에 없으면 `null`.
 */
export function promptFor(menu: Menu, pending: Pending, lang: string): AssistantPrompt | null {
  const en = !lang.toLowerCase().startsWith('ko');
  if (pending.kind === 'choose') {
    const ids = pending.candidates.filter((id) => findItem(menu, id) !== undefined);
    return ids.length === 0
      ? null
      : {
          kind: 'choices',
          text: en ? CHOOSE_TEXT.en : CHOOSE_TEXT.ko,
          choiceIds: ids.slice(0, ASSISTANT_PROMPT_CHOICES_MAX),
          // 키오스크 화면에서 골라도 같은 수량과 옵션으로 담기게 한다.
          base: { itemId: null, groupId: null, selections: copy(pending.selections), quantity: pending.quantity },
        };
  }
  const group = findItem(menu, pending.draft.itemId)?.optionGroups.find((candidate) => candidate.id === pending.groupId);
  if (group === undefined || group.options.length === 0) return null;
  const text = (en ? ASK_TEXT.en : ASK_TEXT.ko)(group.name).slice(0, ASSISTANT_PROMPT_TEXT_MAX);
  return {
    kind: 'ask',
    text,
    choiceIds: group.options.map((option) => option.id).slice(0, ASSISTANT_PROMPT_CHOICES_MAX),
    base: {
      itemId: pending.draft.itemId,
      groupId: group.id,
      selections: copy(pending.draft.selections),
      quantity: pending.draft.quantity,
    },
  };
}

function copy(selections: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(selections).map(([groupId, ids]) => [groupId, [...ids]]));
}
