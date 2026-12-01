import { describe, expect, it } from 'vitest';
import type { Menu } from '@phantom-hal/protocol';
import { buildView } from '../src/index';
import type { ShellView } from '../src/index';
import { cafeMenu, cartLines, cartPricing, shellInput } from './fixtures';

const amountStage = { cart: cartLines, paymentStage: 'confirmAmount' } as const;

function payOf(view: ShellView) {
  expect(view.content.kind).toBe('confirmAmount');
  return view.content.kind === 'confirmAmount' ? view.content.pay : [];
}

function withImage(url: string | undefined): Menu {
  return { ...cafeMenu, items: cafeMenu.items.map((item) => (item.id === 'americano' ? { ...item, imageUrl: url } : item)) };
}

describe('결제 수단 버튼', () => {
  it('두 수단을 지원하면 카드 단말기가 먼저, 폰이 다음이고 intent에 method가 담긴다', () => {
    const pay = payOf(buildView(shellInput({ state: amountStage, pricing: cartPricing })));
    expect(pay.map((p) => p.method)).toEqual(['terminal', 'phone']);
    expect(pay.map((p) => p.button.command)).toEqual([
      { type: 'intent', action: { kind: 'confirm', stage: 'amount', method: 'terminal' } },
      { type: 'intent', action: { kind: 'confirm', stage: 'amount', method: 'phone' } },
    ]);
    expect(pay.every((p) => !p.button.disabled)).toBe(true);
  });

  it('금액이 아직 없으면 모든 결제 버튼이 비활성이다', () => {
    const pay = payOf(buildView(shellInput({ state: amountStage, pricing: null })));
    expect(pay.length).toBe(2);
    expect(pay.every((p) => p.button.disabled)).toBe(true);
  });

  it('가게가 지원하지 않는 수단은 버튼이 없다', () => {
    const only = (capability: 'payOnPhone' | 'payAtTerminal'): Menu => ({
      ...cafeMenu,
      capabilities: ['dineIn', 'takeout', capability],
    });
    const terminalOnly = payOf(buildView(shellInput({ menu: only('payAtTerminal'), state: amountStage, pricing: cartPricing })));
    expect(terminalOnly.map((p) => p.method)).toEqual(['terminal']);
    const phoneOnly = payOf(buildView(shellInput({ menu: only('payOnPhone'), state: amountStage, pricing: cartPricing })));
    expect(phoneOnly.map((p) => p.method)).toEqual(['phone']);
  });

  it('쉬운 모드에서는 폰 결제 버튼이 없다', () => {
    const pay = payOf(buildView(shellInput({ state: { ...amountStage, mode: 'easy' }, pricing: cartPricing })));
    expect(pay.map((p) => p.method)).toEqual(['terminal']);
  });
});

describe('결제 중 문구', () => {
  const textOf = (method: 'phone' | 'terminal' | null): string => {
    const view = buildView(shellInput({ state: { cart: cartLines, paymentStage: 'paying', paymentMethod: method } }));
    expect(view.content.kind).toBe('paying');
    return view.content.kind === 'paying' ? view.content.text : '';
  };

  it('카드 단말기는 설계서 문구, 폰은 다른 문구, 수단이 없으면 기본 문구다', () => {
    expect(textOf('terminal')).toBe('화면 아래 카드 단말기에 카드를 대세요');
    const phone = textOf('phone');
    const none = textOf(null);
    expect(phone).not.toBe(textOf('terminal'));
    expect(none).not.toBe(textOf('terminal'));
    expect(none).not.toBe(phone);
  });
});

describe('화면 가리기 버튼', () => {
  it('폰에는 있고 키오스크 화면에는 없다', () => {
    expect(buildView(shellInput({ layout: 'phone' })).cover).not.toBeNull();
    expect(buildView(shellInput({ layout: 'kiosk' })).cover).toBeNull();
  });

  it('가리지 않은 상태에서는 setCover on:true, 가린 상태에서는 on:false를 내보내고 문구가 다르다', () => {
    const off = buildView(shellInput({ layout: 'phone', state: { cover: false } })).cover!;
    const on = buildView(shellInput({ layout: 'phone', state: { cover: true } })).cover!;
    expect(off.command).toEqual({ type: 'intent', action: { kind: 'setCover', on: true } });
    expect(on.command).toEqual({ type: 'intent', action: { kind: 'setCover', on: false } });
    expect(off.label).not.toBe(on.label);
  });

  it('키오스크 화면은 cover가 true일 때만 가려진다', () => {
    expect(buildView(shellInput({ state: { cover: true } })).content.kind).toBe('covered');
    expect(buildView(shellInput({ state: { cover: false } })).content.kind).not.toBe('covered');
  });

  it('시각장애 모드는 처음부터 가린 상태다', () => {
    expect(buildView(shellInput({ state: { mode: 'lowVision' } })).content.kind).toBe('covered');
    expect(buildView(shellInput({ state: { mode: 'senior' } })).content.kind).not.toBe('covered');
  });
});

describe('메뉴 사진', () => {
  const cards = (menu: Menu) => {
    const view = buildView(shellInput({ menu, state: { screen: { categoryId: 'coffee', itemId: null } } }));
    expect(view.content.kind).toBe('browse');
    return view.content.kind === 'browse' ? view.content.items : [];
  };
  const detail = (menu: Menu) => {
    const view = buildView(shellInput({ menu, state: { screen: { categoryId: 'coffee', itemId: 'americano' } } }));
    expect(view.content.kind).toBe('item');
    return view.content.kind === 'item' ? view.content.item : null;
  };

  it('안전한 주소는 카드와 상세에 그대로 간다', () => {
    for (const url of ['https://x.test/a.png', 'http://x.test/a.png', '/img/a.png', 'data:image/png;base64,AAAA']) {
      const menu = withImage(url);
      expect(cards(menu).find((c) => c.id === 'americano')!.imageUrl).toBe(url);
      expect(detail(menu)!.imageUrl).toBe(url);
    }
  });

  it('사진이 없거나 안전하지 않은 주소는 null이다', () => {
    for (const url of [undefined, '', 'javascript:alert(1)', '//evil.test/a.png', 'data:text/html,hi', 'file:///c:/a.png', 'ftp://x/a.png']) {
      const menu = withImage(url);
      expect(cards(menu).find((c) => c.id === 'americano')!.imageUrl, String(url)).toBeNull();
      expect(detail(menu)!.imageUrl, String(url)).toBeNull();
    }
  });
});
