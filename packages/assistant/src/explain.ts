import type { Menu } from '@phantom-hal/protocol';
import { findItem } from './guard';
import type { LlmClient } from './llm';
import { safeRun } from './llm';
import { readExplainAnswer } from './read';
import type { ExplainTopic } from './read';

/** 표준 메뉴에 근거가 없을 때의 답(설계서 문구). 호출한 쪽이 다른 언어로 바꿔 보여 줄 수 있다. */
export const NOT_IN_STORE_INFO = '가게 정보에 없어요';

/** 메뉴 설명의 답. 글은 LLM이 쓰지 않고 표준 메뉴의 값 그대로다. */
export type Explanation =
  | { kind: 'description'; itemId: string; text: string }
  | { kind: 'allergens'; itemId: string; allergens: string[] }
  | { kind: 'notInStoreInfo' };

export type { ExplainTopic };

/**
 * 한 항목의 설명이나 알레르기. LLM을 부르지 않는다(화면의 버튼 등).
 * 비어 있거나 메뉴에 없는 항목이면 `notInStoreInfo`다. 빈 알레르기 목록을 "없음"으로 말하지 않는다.
 */
export function explainItem(menu: Menu, itemId: string, topic: ExplainTopic): Explanation {
  const item = findItem(menu, itemId);
  if (item === undefined) return { kind: 'notInStoreInfo' };
  if (topic === 'description') {
    return item.description.trim() === ''
      ? { kind: 'notInStoreInfo' }
      : { kind: 'description', itemId: item.id, text: item.description };
  }
  return item.allergens.length === 0
    ? { kind: 'notInStoreInfo' }
    : { kind: 'allergens', itemId: item.id, allergens: [...item.allergens] };
}

/**
 * 메뉴에 대한 질문에 답한다. LLM은 질문이 어느 항목의 무엇(설명, 알레르기)인지만 알아낸다.
 * 그 밖의 질문, 메뉴에 없는 항목, 알아듣지 못함은 모두 `notInStoreInfo`다.
 */
export async function explainFromText(llm: LlmClient, menu: Menu, text: string, lang: string): Promise<Explanation> {
  const answer = readExplainAnswer(await safeRun(llm, { kind: 'explain', text, lang, menu }));
  if (answer === null) return { kind: 'notInStoreInfo' };
  return explainItem(menu, answer.itemId, answer.topic);
}
