import type { Menu } from '@phantom-hal/protocol';
import type { LlmClient, LlmTask } from './llm';

/**
 * 키가 없을 때 쓰는 대체 LLM(사용자 결정: 키가 없으면 가짜 LLM으로 대체해 데모가 멈추지 않게). [설계서 보완]
 * 말 속에 메뉴의 이름이 들어 있는지만 보고 답한다. 답의 모양은 실제 LLM과 같다(design.md "LLM 답의 모양").
 * - order: 항목 이름이 있으면 그 항목, 없고 분류 이름이 있으면 그 분류의 항목들(후보), 옵션 이름이 있으면 그 옵션,
 *   숫자나 "하나/둘/셋…"이 있으면 수량. "저번", "지난번", "same as last"가 있으면 `reorder`.
 * - explain: 항목 이름과 "알레르기/allerg" 여부.
 * - pick: 보기 이름이 들어 있으면 그 보기, 아니면 "첫/1" 같은 순서 말.
 * - translate: 번역하지 않는다(답 없음 → 원래 메뉴).
 * 판단은 모두 이 패키지의 안전 거름을 다시 지난다.
 */
export function createKeywordLlm(): LlmClient {
  return {
    async run(task: LlmTask): Promise<unknown> {
      switch (task.kind) {
        case 'order':
          return orderAnswer(task.menu, task.text);
        case 'explain':
          return explainAnswer(task.menu, task.text);
        case 'pick':
          return { ids: pickIds(task.choices, task.text) };
        case 'translate':
          return undefined;
      }
    },
  };
}

const norm = (text: string): string => text.toLowerCase().replace(/\s+/g, '');

/** 말끝을 떼고 비교할 줄기. "따뜻하게"·"따뜻한" → "따뜻", "큰 것"·"큰 거" → "큰". [안] */
const ENDINGS = ['하게요', '하게', '한', '히', '게요', '게', '것', '거', '으로', '로', '요'];

function stem(word: string): string {
  const n = norm(word);
  for (const ending of ENDINGS) {
    if (n.length > ending.length && n.endsWith(ending)) return n.slice(0, -ending.length);
  }
  return n;
}

/** 말 속에 이 이름이 있는지: 이름 그대로, 또는 말끝을 뗀 줄기가 있으면. */
function mentions(said: string, name: string): boolean {
  if (name.trim() === '') return false;
  const whole = norm(name);
  if (said.includes(whole)) return true;
  const root = stem(name);
  return root !== whole && root.length > 0 && said.includes(root);
}

/** 항목의 모든 이름(가게 언어 + i18n). */
function itemNames(item: Menu['items'][number]): string[] {
  return [item.name, ...Object.values(item.i18n ?? {}).flatMap((text) => (typeof text.name === 'string' ? [text.name] : []))];
}

const NUMBER_WORDS: [RegExp, number][] = [
  [/(하나|한\s?(잔|개|그릇|접시))|\bone\b/i, 1],
  [/(둘|두\s?(잔|개|그릇|접시))|\btwo\b/i, 2],
  [/(셋|세\s?(잔|개|그릇|접시))|\bthree\b/i, 3],
  [/(넷|네\s?(잔|개|그릇|접시))|\bfour\b/i, 4],
  [/(다섯)|\bfive\b/i, 5],
];

function quantityIn(text: string): number | undefined {
  const digits = /(\d+)\s*(잔|개|그릇|접시|cups?|x)?/i.exec(text);
  if (digits !== null) return Number(digits[1]);
  for (const [pattern, value] of NUMBER_WORDS) if (pattern.test(text)) return value;
  return undefined;
}

function orderAnswer(menu: Menu, text: string): unknown {
  const said = norm(text);
  if (/저번|지난번|sameaslast|thesameasbefore/.test(said)) return { reorder: true };
  // 항목 이름은 그대로 맞춘다(줄기로 맞추면 짧은 이름이 엉뚱하게 걸린다). 다른 언어의 이름(i18n)도 본다.
  const named = menu.items.filter((item) => itemNames(item).some((name) => name.trim() !== '' && said.includes(norm(name))));
  const candidates =
    named.length > 0
      ? named.map((item) => [item.id])
      : menu.categories
          .filter((category) => category.name !== '' && said.includes(norm(category.name)))
          .map((category) => menu.items.filter((item) => item.category === category.id).map((item) => item.id));
  if (candidates.length === 0) return { items: [] };
  const quantity = quantityIn(text);
  return {
    items: candidates.map((ids) => {
      const selections: Record<string, string[]> = {};
      for (const id of ids) {
        const item = menu.items.find((candidate) => candidate.id === id);
        for (const group of item?.optionGroups ?? []) {
          // 옵션 이름은 말끝을 떼고도 맞춘다("따뜻한" ↔ "따뜻하게", "큰 거" ↔ "큰 것").
          const picked = group.options.filter((option) => mentions(said, option.name));
          if (picked.length > 0 && selections[group.id] === undefined) selections[group.id] = picked.map((option) => option.id);
        }
      }
      return quantity === undefined ? { candidates: ids, selections } : { candidates: ids, selections, quantity };
    }),
  };
}

function explainAnswer(menu: Menu, text: string): unknown {
  const said = norm(text);
  const item = menu.items.find((candidate) => candidate.name !== '' && said.includes(norm(candidate.name)));
  if (item === undefined) return {};
  return { itemId: item.id, topic: /알레르기|알러지|allerg/.test(said) ? 'allergens' : 'description' };
}

const ORDINALS: RegExp[] = [/첫|1번|first|\b1\b/i, /두\s?번째|2번|second|\b2\b/i, /세\s?번째|3번|third|\b3\b/i];

function pickIds(choices: readonly { id: string; name: string }[], text: string): string[] {
  const said = norm(text);
  const byName = choices.filter((choice) => mentions(said, choice.name));
  if (byName.length > 0) return byName.map((choice) => choice.id);
  const index = ORDINALS.findIndex((pattern) => pattern.test(text));
  const choice = index >= 0 ? choices[index] : undefined;
  return choice === undefined ? [] : [choice.id];
}
