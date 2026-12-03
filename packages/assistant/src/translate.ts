import type { Menu, MenuItem } from '@phantom-hal/protocol';
import type { LlmClient } from './llm';
import { safeRun } from './llm';
import { isRecord, own } from './read';

/** 번역할 글. id를 열쇠로 한다. LLM에 넘기고, 같은 모양의 답을 받는다. */
export interface MenuTexts {
  categories: Record<string, string>;
  items: Record<string, ItemTexts>;
}

export interface ItemTexts {
  name: string;
  description: string;
  allergens: string[];
  groups: Record<string, { name: string; options: Record<string, string> }>;
}

/** 메뉴의 원래 글. */
export function menuTexts(menu: Menu): MenuTexts {
  return {
    categories: Object.fromEntries(menu.categories.map((category) => [category.id, category.name])),
    items: Object.fromEntries(
      menu.items.map((item) => [
        item.id,
        {
          name: item.name,
          description: item.description,
          allergens: [...item.allergens],
          groups: Object.fromEntries(
            item.optionGroups.map((group) => [
              group.id,
              { name: group.name, options: Object.fromEntries(group.options.map((option) => [option.id, option.name])) },
            ]),
          ),
        },
      ]),
    ),
  };
}

/** 답의 `record[key]`가 비지 않은 문자열이면 그것, 아니면 원래 글. */
function text(record: unknown, key: string, original: string): string {
  if (!isRecord(record)) return original;
  const value = own(record, key);
  return typeof value === 'string' && value.trim() !== '' ? value : original;
}

function sub(record: unknown, key: string): unknown {
  return isRecord(record) ? own(record, key) : undefined;
}

/** 알레르기: 같은 개수의 비지 않은 문자열 배열일 때만 바꾼다. */
function allergens(value: unknown, original: readonly string[]): string[] {
  if (
    Array.isArray(value) &&
    value.length === original.length &&
    value.every((entry) => typeof entry === 'string' && entry.trim() !== '')
  ) {
    return [...(value as string[])];
  }
  return [...original];
}

function translateItem(item: MenuItem, answer: unknown): MenuItem {
  const groups = sub(answer, 'groups');
  const translated: MenuItem = {
    id: item.id,
    category: item.category,
    name: text(answer, 'name', item.name),
    description: text(answer, 'description', item.description),
    price: item.price,
    allergens: allergens(sub(answer, 'allergens'), item.allergens),
    soldOut: item.soldOut,
    optionGroups: item.optionGroups.map((group) => {
      const groupAnswer = sub(groups, group.id);
      const options = sub(groupAnswer, 'options');
      return {
        id: group.id,
        name: text(groupAnswer, 'name', group.name),
        min: group.min,
        max: group.max,
        options: group.options.map((option) => ({
          id: option.id,
          name: text(options, option.id, option.name),
          priceDelta: option.priceDelta,
        })),
      };
    }),
  };
  if (item.imageUrl !== undefined) translated.imageUrl = item.imageUrl;
  // 가게가 적어 둔 언어별 이름(i18n)은 그대로 둔다. 화면은 세션 언어의 i18n 이름을 먼저 쓴다.
  if (item.i18n !== undefined) translated.i18n = structuredClone(item.i18n);
  return translated;
}

/**
 * LLM 답에서 글만 골라 원래 메뉴에 덮어쓴 새 메뉴. 원래 메뉴의 모양을 따라가므로 id, 가격, `priceDelta`,
 * `min`, `max`, 품절, 분류, 사진, `capabilities`, `store`, 순서는 원래 값이다. 메뉴에 없는 id의 글은 무시한다.
 */
export function applyTexts(menu: Menu, answer: unknown): Menu {
  try {
    const categories = sub(answer, 'categories');
    const items = sub(answer, 'items');
    return {
      store: { name: menu.store.name, currency: menu.store.currency, lang: menu.store.lang },
      capabilities: [...menu.capabilities],
      categories: menu.categories.map((category) => ({ id: category.id, name: text(categories, category.id, category.name) })),
      items: menu.items.map((item) => translateItem(item, sub(items, item.id))),
    };
  } catch {
    return applyTexts(menu, undefined);
  }
}

/**
 * 메뉴를 내 언어로 바꾼다. 가게 언어와 같으면 LLM을 부르지 않는다. LLM이 실패하면 원래 메뉴(복사본)를 돌려준다.
 */
export async function translateMenu(llm: LlmClient, menu: Menu, lang: string): Promise<Menu> {
  if (lang === menu.store.lang) return applyTexts(menu, undefined);
  const answer = await safeRun(llm, { kind: 'translate', lang, texts: menuTexts(menu) });
  return applyTexts(menu, answer);
}
