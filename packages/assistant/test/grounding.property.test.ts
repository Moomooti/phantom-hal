import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Menu } from '@phantom-hal/protocol';
import {
  applyTexts,
  createPriceConverter,
  createScriptedLlm,
  explainFromText,
  intentsOf,
  orderFromText,
  recordOrder,
  reorderLast,
  translateMenu,
} from '../src/index';
import type { PastOrder } from '../src/index';
import { anyAnswerArb, explainAnswerArb, historyArb, menuArb, orderAnswerArb, translateAnswerArb } from './arbitraries';
import { checkAsyncProperty, checkProperty, deepFreeze } from './property';

/** 글을 뺀 메뉴의 뼈대: id, 가격, 구조, 사진, 가게. */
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

describe('근거와 번역', () => {
  it('A5. 메뉴 설명의 답은 그 항목의 description이나 allergens 그대로이거나 가게 정보에 없음이다', async () => {
    const seen = new Set<string>();
    const arb = menuArb.chain((menu) => fc.record({ menu: fc.constant(menu), answer: explainAnswerArb(menu) }));
    await checkAsyncProperty(arb, async ({ menu, answer }) => {
      const result = await explainFromText(createScriptedLlm({ explain: answer }), menu, '질문', 'ko');
      seen.add(result.kind);
      if (result.kind === 'notInStoreInfo') {
        expect(Object.keys(result)).toEqual(['kind']);
        return;
      }
      const item = menu.items.find((candidate) => candidate.id === result.itemId);
      expect(item).toBeDefined();
      if (result.kind === 'description') {
        expect(Object.keys(result)).toEqual(['kind', 'itemId', 'text']);
        expect(result.text).toBe(item!.description);
        expect(result.text.trim()).not.toBe('');
      } else {
        expect(Object.keys(result)).toEqual(['kind', 'itemId', 'allergens']);
        expect(result.allergens).toEqual(item!.allergens);
        expect(result.allergens.length).toBeGreaterThan(0);
      }
    });
    for (const kind of ['description', 'allergens', 'notInStoreInfo']) expect(seen.has(kind), kind).toBe(true);
  });

  it('A6 (PCT 8번). 어떤 번역 답이든 번역된 메뉴의 id, 가격, 구조가 원래와 같다', async () => {
    const arb = menuArb.chain((menu) =>
      fc.record({ menu: fc.constant(menu), answer: translateAnswerArb(menu), lang: fc.constantFrom('en', 'ja', 'ko') }),
    );
    await checkAsyncProperty(arb, async ({ menu, answer, lang }) => {
      const translated = await translateMenu(createScriptedLlm({ translate: answer }), menu, lang);
      expect(skeleton(translated)).toEqual(skeleton(menu));
      // 글은 모두 비지 않은 문자열이다.
      for (const item of translated.items) {
        expect(typeof item.name === 'string' && item.name !== '').toBe(true);
        for (const allergen of item.allergens) expect(typeof allergen).toBe('string');
      }
    });
  });

  it('A6 (PCT 8번). 원래 메뉴와 번역된 메뉴로 같은 LLM 답을 판단하면 같은 intent와 같은 제안이 나온다', async () => {
    const arb = menuArb.chain((menu) =>
      fc.record({
        menu: fc.constant(menu),
        translation: translateAnswerArb(menu),
        order: anyAnswerArb(orderAnswerArb(menu)),
      }),
    );
    await checkAsyncProperty(arb, async ({ menu, translation, order }) => {
      const translated = applyTexts(menu, translation);
      const original = await orderFromText(createScriptedLlm({ order }), menu, '말', 'ko');
      const fromTranslated = await orderFromText(createScriptedLlm({ order }), translated, 'words', 'en');
      expect(fromTranslated).toEqual(original);
      expect(intentsOf(translated, fromTranslated)).toEqual(intentsOf(menu, original));
    });
  });

  it('A7. 환산 함수는 잘못된 환율·통화에 null이고, 맞으면 앞말로 시작하는 글이다. 금액은 그대로다', () => {
    const arb = fc.record({
      menu: menuArb,
      from: fc.constantFrom('KRW', 'USD', 'JPY'),
      to: fc.constantFrom('KRW', 'USD', 'JPY', 'EUR', 'bad currency'),
      rate: fc.oneof(fc.double(), fc.double({ min: 0.0001, max: 2000, noNaN: true })),
      lang: fc.constantFrom('en', 'ko', 'ja', 'not a lang'),
      amounts: fc.array(fc.oneof(fc.integer({ min: 0, max: 1_000_000 }), fc.double()), { minLength: 1, maxLength: 5 }),
    });
    let formatted = 0;
    checkProperty(arb, ({ menu, from, to, rate, lang, amounts }) => {
      const before = [...amounts];
      const convert = createPriceConverter(menu, { from, to, rate }, lang);
      const usable = from === menu.store.currency && from !== to && Number.isFinite(rate) && rate > 0;
      for (const amount of amounts) {
        const result = convert(amount);
        if (!usable || !Number.isFinite(amount) || !Number.isFinite(amount * rate)) {
          expect(result).toBeNull();
        } else {
          expect(typeof result === 'string' && result.startsWith('about ')).toBe(true);
          formatted += 1;
        }
      }
      expect(amounts).toEqual(before);
    });
    expect(formatted).toBeGreaterThan(30);
  });

  it('A8. 이력에는 정해진 필드만 있고, 가게마다 limit개를 넘지 않으며, 다른 가게의 이력은 그대로다', () => {
    const arb = menuArb.chain((menu) =>
      fc.record({
        menu: fc.constant(menu),
        limit: fc.integer({ min: 0, max: 4 }),
        steps: fc.array(
          fc.record({
            storeKey: fc.constantFrom('k1', 'k2', 'k3'),
            lines: fc.array(
              fc.record({
                lineId: fc.constant('line-1'),
                itemId: fc.constantFrom(...menu.items.map((item) => item.id)),
                selections: fc.constant({}),
                quantity: fc.integer({ min: 1, max: 3 }),
              }),
              { maxLength: 3 },
            ),
          }),
          { maxLength: 8 },
        ),
      }),
    );
    checkProperty(arb, ({ limit, steps }) => {
      let history: PastOrder[] = [];
      steps.forEach((step, at) => {
        const previous = history;
        const before = history.filter((entry) => entry.storeKey !== step.storeKey);
        history = recordOrder(history, step.storeKey, step.lines, at, limit);
        expect(history.filter((entry) => entry.storeKey !== step.storeKey)).toEqual(before);
        expect(history.filter((entry) => entry.storeKey === step.storeKey).length).toBeLessThanOrEqual(limit);
        // 빈 주문은 이력을 바꾸지 않는다. 아니면 새 주문이 맨 앞이다(limit이 0이 아닐 때).
        if (step.lines.length === 0) expect(history).toEqual(previous);
        else if (limit > 0) expect(history[0]).toMatchObject({ storeKey: step.storeKey, at });
        for (const entry of history) {
          expect(Object.keys(entry)).toEqual(['storeKey', 'at', 'lines']);
          for (const line of entry.lines) expect(Object.keys(line)).toEqual(['itemId', 'selections', 'quantity']);
        }
      });
    });
  });

  it('A9. 얼린 입력에도 예외 없이, 같은 입력과 같은 LLM 답에 같은 결과를 낸다', async () => {
    const arb = menuArb.chain((menu) =>
      fc.record({
        menu: fc.constant(menu),
        order: anyAnswerArb(orderAnswerArb(menu)),
        explain: explainAnswerArb(menu),
        translate: translateAnswerArb(menu),
        history: historyArb(menu),
      }),
    );
    await checkAsyncProperty(arb, async (input) => {
      const frozen = deepFreeze(structuredCloneSafe(input));
      const run = async () => {
        const llm = createScriptedLlm({ order: frozen.order, explain: frozen.explain, translate: frozen.translate });
        return {
          order: await orderFromText(llm, frozen.menu, '말', 'ko', { entries: frozen.history, storeKey: 'k1' }),
          explain: await explainFromText(llm, frozen.menu, '질문', 'ko'),
          translate: await translateMenu(llm, frozen.menu, 'en'),
          reorder: reorderLast(frozen.history, 'k1', frozen.menu),
          record: recordOrder(frozen.history, 'k1', [], 1),
        };
      };
      expect(await run()).toEqual(await run());
    });
  });
});

/** 복제할 수 없는 값(함수 등)이 섞여 있으면 원래 값을 쓴다. 얼리는 것은 그 값이다. */
function structuredCloneSafe<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}
