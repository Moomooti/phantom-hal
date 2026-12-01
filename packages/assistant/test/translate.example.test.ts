import { describe, expect, it } from 'vitest';
import type { Menu } from '@phantom-hal/protocol';
import { applyTexts, createScriptedLlm, menuTexts, ScriptedFailure, translateMenu } from '../src/index';
import { cafeMenu } from './fixtures';

/** 글을 뺀 메뉴의 뼈대: id, 가격, 구조. */
function skeleton(menu: Menu) {
  return {
    store: menu.store,
    capabilities: menu.capabilities,
    categories: menu.categories.map((category) => category.id),
    items: menu.items.map((item) => ({
      id: item.id,
      category: item.category,
      price: item.price,
      soldOut: item.soldOut,
      imageUrl: item.imageUrl,
      allergenCount: item.allergens.length,
      groups: item.optionGroups.map((group) => ({
        id: group.id,
        min: group.min,
        max: group.max,
        options: group.options.map((option) => [option.id, option.priceDelta]),
      })),
    })),
  };
}

describe('번역', () => {
  it('LLM에는 메뉴의 원래 글을 id로 묶어 넘긴다', async () => {
    const llm = createScriptedLlm({ translate: {} });
    await translateMenu(llm, cafeMenu, 'en');
    expect(llm.calls).toEqual([{ kind: 'translate', lang: 'en', texts: menuTexts(cafeMenu) }]);
    expect(menuTexts(cafeMenu).items.americano?.groups.size?.options.l).toBe('큰 것');
  });

  it('글만 바뀌고 id, 가격, 구조, 사진은 그대로다. 번역이 없는 글은 원래 글이다', async () => {
    const llm = createScriptedLlm({
      translate: {
        categories: { coffee: 'Coffee' },
        items: {
          americano: {
            name: 'Americano',
            groups: { temp: { name: 'Temperature', options: { hot: 'Hot', iced: 'Iced' } }, size: { options: { l: 'Large' } } },
          },
          latte: { description: 'Coffee with milk', allergens: ['Milk'] },
        },
      },
    });
    const menu = await translateMenu(llm, cafeMenu, 'en');
    expect(skeleton(menu)).toEqual(skeleton(cafeMenu));
    expect(menu.categories.map((category) => category.name)).toEqual(['Coffee', '빵']);
    const americano = menu.items[0]!;
    expect(americano.name).toBe('Americano');
    expect(americano.optionGroups.map((group) => group.name)).toEqual(['Temperature', '크기']);
    expect(americano.optionGroups[1]!.options.map((option) => option.name)).toEqual(['보통', 'Large']);
    expect(menu.items[1]!.description).toBe('Coffee with milk');
    expect(menu.items[1]!.allergens).toEqual(['Milk']);
  });

  it('숫자와 id를 바꾸려 해도, 지어낸 id의 글이 와도 무시한다', () => {
    const menu = applyTexts(cafeMenu, {
      store: { name: 'Other', currency: 'USD', lang: 'en' },
      categories: { coffee: 7, tea: 'Tea' },
      items: {
        americano: { id: 'x', price: 1, name: '', soldOut: true, allergens: ['a', 'b'] },
        pizza: { name: 'Pizza' },
        latte: { allergens: ['Milk', 'Nuts'], groups: { shots: { min: 2, options: { s1: 3, s9: 'x' } } } },
      },
    });
    expect(menu).toEqual(cafeMenu);
  });

  it('가게 언어와 같으면 LLM을 부르지 않는다. LLM이 실패하면 원래 메뉴다', async () => {
    const same = createScriptedLlm({ translate: { categories: { coffee: 'X' } } });
    expect(await translateMenu(same, cafeMenu, 'ko')).toEqual(cafeMenu);
    expect(same.calls).toEqual([]);
    const failing = createScriptedLlm({ translate: new ScriptedFailure() });
    expect(await translateMenu(failing, cafeMenu, 'en')).toEqual(cafeMenu);
  });

  it('돌려준 메뉴는 원래 메뉴와 객체를 나누지 않는다', async () => {
    const menu = await translateMenu(createScriptedLlm({}), cafeMenu, 'en');
    menu.items[0]!.optionGroups[0]!.options[0]!.name = 'changed';
    menu.items[2]!.allergens.push('x');
    expect(cafeMenu.items[0]!.optionGroups[0]!.options[0]!.name).toBe('따뜻하게');
    expect(cafeMenu.items[2]!.allergens).toEqual(['밀']);
  });
});
