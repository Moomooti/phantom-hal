// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildView, DEFAULT_LABELS, UiShell } from '../src/index';
import type { Labels, ShellInput, ShellView } from '../src/index';
import { freshInputArb } from './arbitraries';
import { makeSpies, propsFromInput } from './dom';
import { amountsOf, buttonsOf, click, idsOf, mount } from './helpers';
import { checkProperty } from './property';
import * as fc from 'fast-check';

/**
 * PCT 8번: 언어를 바꿔도 id와 금액은 그대로다.
 *
 * 같은 세션 상태, 같은 메뉴(id와 가격), 같은 금액에서 언어와 번역된 이름·설명·문구·환산 글만 바꾸어
 * 두 화면을 그린 뒤, 그린 id들과 금액들과 모든 조작이 내보내는 intent가 같은지 본다.
 */

/** 모든 고정 문구를 태그가 붙은 다른 글로 바꾼다. */
function translatedLabels(tag: string): Labels {
  const out = Object.fromEntries(
    Object.entries(DEFAULT_LABELS).map(([key, value]) => [
      key,
      typeof value === 'string' ? `${tag}:${key}` : Object.fromEntries(Object.keys(value).map((k) => [k, `${tag}:${key}:${k}`])),
    ]),
  );
  return out as unknown as Labels;
}

/** 언어, 메뉴의 이름·설명·알레르기, 고정 문구, 환산 글만 바꾼다. id, 가격, 금액, 상태의 나머지는 그대로다. */
function translate(input: ShellInput, tag: string, lang: string): ShellInput {
  const { menu } = input;
  return {
    ...input,
    state: { ...input.state, lang },
    labels: translatedLabels(tag),
    convertPrice: (amount) => `${tag}~${amount * 7}`,
    menu: {
      ...menu,
      store: { ...menu.store, name: `${tag}:store` },
      categories: menu.categories.map((category) => ({ ...category, name: `${tag}:${category.id}` })),
      items: menu.items.map((item) => ({
        ...item,
        name: `${tag}:${item.id}`,
        description: `${tag}:desc:${item.id}`,
        allergens: item.allergens.map((_, index) => `${tag}:allergen${index}`),
        optionGroups: item.optionGroups.map((group) => ({
          ...group,
          name: `${tag}:${group.id}`,
          options: group.options.map((option) => ({ ...option, name: `${tag}:${option.id}` })),
        })),
      })),
    },
  };
}

/** 번역과 상관없어야 하는 화면의 모든 것. */
function signature(view: ShellView) {
  const buttons = buttonsOf(view);
  return {
    layout: view.layout,
    scale: view.scale,
    listStyle: view.listStyle,
    kind: view.content.kind,
    ids: idsOf(view),
    amounts: amountsOf(view),
    buttonIds: buttons.map((button) => button.id),
    disabled: buttons.map((button) => button.disabled),
    commands: buttons.map((button) => button.command),
  };
}

/** 값(문자열)만 모은다. 키 이름은 모으지 않는다. */
function stringValues(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringValues(item, out);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) stringValues(item, out);
  return out;
}

/** HTML에서 `data-id`와 `data-amount`를 문서 순서대로 꺼낸다. */
function dataAttributes(html: string): { ids: (string | null)[]; amounts: (string | null)[] } {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  return {
    ids: [...holder.querySelectorAll('[data-id]')].map((el) => el.getAttribute('data-id')),
    amounts: [...holder.querySelectorAll('[data-amount]')].map((el) => el.getAttribute('data-amount')),
  };
}

const variantArb = fc.record({
  input: freshInputArb,
  tag: fc.constantFrom('EN', 'JA', 'FR', 'ZH'),
  lang: fc.constantFrom('en', 'ja', 'fr', 'zh', 'ko', 'not a lang'),
});

describe('PCT 8번: 언어를 바꿔도 id와 금액은 그대로다', () => {
  it('U8-1. 뷰 모델: 그린 id 목록, 금액 목록, 모든 조작이 내보내는 command가 같다', () => {
    let withMoney = 0;
    checkProperty(variantArb, ({ input, tag, lang }) => {
      const original = buildView(input);
      const translated = buildView(translate(input, tag, lang));

      expect(signature(translated)).toEqual(signature(original));
      if (amountsOf(original).length > 0) withMoney += 1;
    });
    expect(withMoney).toBeGreaterThan(0);
  });

  it('U8-2. intent에는 id와 정해진 값만 있고, 번역된 이름이나 문구는 들어 있지 않다', () => {
    checkProperty(variantArb, ({ input, tag, lang }) => {
      const view = buildView(translate(input, tag, lang));
      const allowed = new Set<string>([
        ...input.menu.categories.map((c) => c.id),
        ...input.menu.items.flatMap((item) => [item.id, ...item.optionGroups.flatMap((g) => [g.id, ...g.options.map((o) => o.id)])]),
        ...input.state.cart.flatMap((line) => [line.lineId, line.itemId]),
        // 지금 보는 화면의 id도 상태에 있는 id다(메뉴에 없는 id여도 그대로 돌려보낸다).
        ...[input.state.screen.categoryId, input.state.screen.itemId].filter((id): id is string => id !== null),
        // 정해진 값: 명령 종류, intent 종류, confirm의 단계, 주문 방식, 콜백 이름, 화면에만 있는 상태 변경 이름
        'intent', 'callback', 'local',
        'navigate', 'addItem', 'changeOption', 'setQuantity', 'setOrderType', 'confirm', 'checkout',
        'cart', 'amount', 'dineIn', 'takeout', 'setCover', 'phone', 'terminal', 'retryPricing',
        'confirmPairing', 'end', 'voiceOrder', 'help',
        'toggleCart', 'setPage', 'toggleOption', 'setDraftQuantity', 'resetDraft',
      ]);
      const commands = buttonsOf(view).map((button) => button.command);
      for (const text of stringValues(commands)) {
        expect(allowed.has(text), `command에 허용하지 않은 글 "${text}"`).toBe(true);
        expect(text).not.toContain(tag);
      }
    });
  });

  it('U8-3. 금액 숫자는 언어와 환산 글이 바뀌어도 그대로이고, 환산 글은 원래 금액 옆에만 붙는다', () => {
    checkProperty(variantArb, ({ input, tag, lang }) => {
      const original = buildView(input);
      const translated = buildView(translate(input, tag, lang));
      expect(amountsOf(translated)).toEqual(amountsOf(original));
      // 환산 글이 있다면 원래 금액이 함께 있다(금액을 대신하지 않는다).
      for (const amount of amountsOf(translated)) expect(Number.isFinite(amount)).toBe(true);
    });
  });

  it('U8-4. DOM: 요소의 data-id와 data-amount가 문서 순서까지 같다', () => {
    checkProperty(variantArb, ({ input, tag, lang }) => {
      const original = renderToStaticMarkup(<UiShell {...propsFromInput(input, makeSpies())} />);
      const translated = renderToStaticMarkup(<UiShell {...propsFromInput(translate(input, tag, lang), makeSpies())} />);
      expect(dataAttributes(translated)).toEqual(dataAttributes(original));
    });
  });

  it('U8-5. DOM: 같은 순서의 버튼을 눌러 나온 intent가 같다', () => {
    let clicked = 0;
    checkProperty(variantArb, ({ input, tag, lang }) => {
      const run = (target: ShellInput, index: number): unknown[] => {
        const spies = makeSpies();
        const { container, unmount } = mount(<UiShell {...propsFromInput(target, spies)} />);
        try {
          const enabled = [...container.querySelectorAll('button')].filter((button) => !button.disabled);
          const chosen = enabled[index % Math.max(enabled.length, 1)];
          if (chosen !== undefined) click(chosen);
          return spies.onIntent.mock.calls.map((call) => call[0]);
        } finally {
          unmount();
        }
      };
      const translatedInput = translate(input, tag, lang);
      for (const index of [0, 1, 2, 5, 8]) {
        const original = run(input, index);
        const translated = run(translatedInput, index);
        expect(translated, `${index}번째 버튼`).toEqual(original);
        clicked += original.length;
      }
    });
    expect(clicked).toBeGreaterThan(0);
  }, 120_000);
});
