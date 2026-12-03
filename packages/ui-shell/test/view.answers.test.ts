import { describe, expect, it } from 'vitest';
import { MAX_LINE_QUANTITY } from '@phantom-hal/protocol';
import { buildView, EN_LABELS, INITIAL_UI, labelsFor } from '../src/index';
import type { ShellView } from '../src/index';
import { ALL_CALLBACKS, cafeMenu, cartLines, cartPricing, shellInput } from './fixtures';

const choicesPrompt = {
  kind: 'choices' as const,
  text: '어느 빵이요?',
  choiceIds: ['bagel', 'latte'],
  base: { itemId: null, groupId: null, selections: {}, quantity: 1 },
};
const askPrompt = {
  kind: 'ask' as const,
  text: '온도는요?',
  choiceIds: ['hot', 'iced'],
  base: { itemId: 'americano', groupId: 'temp', selections: {}, quantity: 1 },
};

describe('도우미 물음 (두 화면, 설계서 보완)', () => {
  it('두 화면 모두 물음 글과 보기 이름을 그린다. 이름은 메뉴에서 찾는다', () => {
    for (const layout of ['kiosk', 'phone'] as const) {
      const view = buildView(shellInput({ layout, state: { assistantPrompt: choicesPrompt } }));
      expect(view.assistant?.text).toBe('어느 빵이요?');
      expect(view.assistant?.choices.map((choice) => [choice.id, choice.name])).toEqual([
        ['bagel', '베이글'],
        ['latte', '라떼'],
      ]);
    }
    const ask = buildView(shellInput({ layout: 'phone', state: { assistantPrompt: askPrompt } }));
    expect(ask.assistant?.choices.map((choice) => choice.name)).toEqual(['따뜻하게', '차갑게']);
  });

  it('두 화면 모두 onAssistantChoice가 있을 때만 보기 버튼이 choice 명령을 낸다', () => {
    for (const layout of ['kiosk', 'phone'] as const) {
      const without = buildView(shellInput({ layout, state: { assistantPrompt: choicesPrompt } }));
      expect(without.assistant?.choices.every((choice) => choice.button?.disabled === true)).toBe(true);
      const withChoice = buildView(
        shellInput({ layout, state: { assistantPrompt: choicesPrompt }, available: { ...ALL_CALLBACKS, assistantChoice: true } }),
      );
      expect(withChoice.assistant?.choices.map((choice) => choice.button?.command)).toEqual([
        { type: 'choice', id: 'bagel' },
        { type: 'choice', id: 'latte' },
      ]);
    }
  });

  it('메뉴 이름은 세션 언어의 i18n 이름이고, 없으면 가게 언어. id와 금액은 그대로다(PCT 8)', () => {
    const menu = {
      ...cafeMenu,
      items: cafeMenu.items.map((item) => (item.id === 'bagel' ? { ...item, i18n: { en: { name: 'Bagel', description: 'Plain bagel' } } } : item)),
    };
    const browse = (lang: string) =>
      buildView(shellInput({ menu, state: { lang, screen: { categoryId: 'bread', itemId: null }, assistantPrompt: choicesPrompt } }));
    const en = browse('en');
    const ko = browse('ko');
    if (en.content.kind !== 'browse' || ko.content.kind !== 'browse') throw new Error('browse');
    expect(en.content.items.map((card) => card.name)).toEqual(['Bagel', '품절 빵']);
    expect(ko.content.items.map((card) => card.name)).toEqual(['베이글', '품절 빵']);
    expect(en.content.items.map((card) => [card.id, card.price.amount])).toEqual(ko.content.items.map((card) => [card.id, card.price.amount]));
    expect(en.assistant?.choices.map((choice) => choice.name)).toEqual(['Bagel', '라떼']);
    const detail = buildView(shellInput({ menu, state: { lang: 'en', screen: { categoryId: 'bread', itemId: 'bagel' } } }));
    expect(detail.content.kind === 'item' && [detail.content.item.name, detail.content.item.description]).toEqual(['Bagel', 'Plain bagel']);
  });

  it('물음이 없거나, 가림이거나, 연결 확인 대기이면 그리지 않는다', () => {
    expect(buildView(shellInput()).assistant).toBeNull();
    expect(buildView(shellInput({ state: { assistantPrompt: choicesPrompt, cover: true } })).assistant).toBeNull();
    expect(
      buildView(shellInput({ state: { assistantPrompt: choicesPrompt, pairing: { status: 'pending', code: '1234' } } })).assistant,
    ).toBeNull();
  });
});

describe('금액 계산 실패 (설계서 보완)', () => {
  const failed = { cart: cartLines, pricing: null, pricingError: true } as const;
  function errorOf(view: ShellView) {
    return view.content.kind === 'cart' || view.content.kind === 'confirmAmount' ? view.content.pricingError : undefined;
  }

  it('장바구니와 금액 확인 화면에 실패 안내와 retryPricing 버튼을 그리고 "확인하는 중"은 그리지 않는다', () => {
    const cart = buildView(shellInput({ state: failed, ui: { ...INITIAL_UI, showCart: true } }));
    expect(errorOf(cart)?.retry.command).toEqual({ type: 'intent', action: { kind: 'retryPricing' } });
    expect(cart.content.kind === 'cart' && cart.content.amountChecking).toBe(false);
    const amount = buildView(shellInput({ state: { ...failed, paymentStage: 'confirmAmount' } }));
    expect(errorOf(amount)?.text).toBe('금액을 계산하지 못했어요');
    if (amount.content.kind === 'confirmAmount') {
      expect(amount.content.pay.every((choice) => choice.button.disabled)).toBe(true);
    }
  });

  it('금액이 담겼거나 실패가 아니면 안내가 없다', () => {
    const priced = buildView(shellInput({ state: { cart: cartLines, pricing: cartPricing, pricingError: true }, ui: { ...INITIAL_UI, showCart: true } }));
    expect(errorOf(priced)).toBeNull();
    const checking = buildView(shellInput({ state: { cart: cartLines }, ui: { ...INITIAL_UI, showCart: true } }));
    expect(errorOf(checking)).toBeNull();
  });
});

describe('줄당 수량 상한 20 (임시 값)', () => {
  it('장바구니 줄의 +와 항목 화면의 +는 20에서 비활성이다', () => {
    const atMax = [{ ...cartLines[1]!, quantity: MAX_LINE_QUANTITY }];
    const cart = buildView(shellInput({ state: { cart: atMax }, ui: { ...INITIAL_UI, showCart: true } }));
    expect(cart.content.kind === 'cart' && cart.content.lines[0]!.plus?.disabled).toBe(true);
    const item = buildView(
      shellInput({
        state: { screen: { categoryId: 'bread', itemId: 'bagel' } },
        ui: { ...INITIAL_UI, draft: { itemId: 'bagel', selections: {}, quantity: MAX_LINE_QUANTITY } },
      }),
    );
    expect(item.content.kind === 'item' && item.content.item.quantityUp.disabled).toBe(true);
  });
});

describe('영어 문구 (ko, en 필수)', () => {
  it('labelsFor는 en이면 영어, 그 밖에는 한국어이고, 영어 문구는 모든 열쇠를 채운다', () => {
    expect(labelsFor('en').cart).toBe('My order');
    expect(labelsFor('en-US')).toBe(EN_LABELS);
    expect(labelsFor('ko').cart).toBe('담은 것');
    for (const [key, value] of Object.entries(EN_LABELS)) {
      if (typeof value === 'string') expect(value.trim(), key).not.toBe('');
    }
    const view = buildView(shellInput({ labels: EN_LABELS }));
    expect(view.footer.map((button) => button.label)).toEqual(['My order', 'Order by voice', 'Help']);
  });
});
