import { describe, expect, it } from 'vitest';
import type { IntentAction, Menu, PaymentResultMessage } from '@phantom-hal/protocol';
import { buildView, formatMoney, INITIAL_UI, reduceLocal } from '../src/index';
import type { Content, LocalUi, ShellView } from '../src/index';
import { ALL_CALLBACKS, cafeMenu, cartLines, cartPricing, shellInput } from './fixtures';
import { buttonsOf, deepFreeze, intentsOf, must } from './helpers';

/** 내용이 `kind`인지 확인하고 좁혀 돌려준다. */
function contentOf<K extends Content['kind']>(view: ShellView, kind: K): Extract<Content, { kind: K }> {
  expect(view.content.kind).toBe(kind);
  return view.content as Extract<Content, { kind: K }>;
}

const withCart = { cart: cartLines, paymentStage: null } as const;

/** 같은 입력에서 `ui`만 바꾼다. */
const withUi = (ui: Partial<LocalUi>) => ({ ui: { ...INITIAL_UI, ...ui } });

describe('틀', () => {
  it('위에 가게 이름, 아래에 항상 "담은 것 / 말로 주문 / 도와줘" 세 버튼이 이 순서로 있다', () => {
    for (const layout of ['kiosk', 'phone'] as const) {
      const view = buildView(shellInput({ layout }));
      expect(view.title).toBe('하루카페 1호점');
      expect(view.footer.map((button) => button.label)).toEqual(['담은 것', '말로 주문', '도와줘']);
    }
  });

  it('세 버튼은 콜백이 없으면 비활성이고, 있으면 활성이다', () => {
    const without = buildView(
      shellInput({ available: { confirmPairing: false, end: false, voiceOrder: false, help: false } }),
    );
    expect(without.footer.map((button) => button.disabled)).toEqual([false, true, true]); // 담은 것은 화면 안의 일이다
    const withAll = buildView(shellInput());
    expect(withAll.footer.map((button) => button.disabled)).toEqual([false, false, false]);
    expect(withAll.footer[1]!.command).toEqual({ type: 'callback', name: 'voiceOrder' });
    expect(withAll.footer[2]!.command).toEqual({ type: 'callback', name: 'help' });
    expect(withAll.footer[0]!.command).toEqual({ type: 'local', change: { kind: 'toggleCart' } });
  });

  it('끝내기 버튼은 콜백이 있을 때만 있고, 키오스크는 "처음으로", 폰은 "그만"이다', () => {
    expect(buildView(shellInput({ layout: 'kiosk' })).header?.label).toBe('처음으로');
    expect(buildView(shellInput({ layout: 'phone' })).header?.label).toBe('그만');
    const none = buildView(shellInput({ available: { ...ALL_CALLBACKS, end: false } }));
    expect(none.header).toBeNull();
  });

  it('키오스크와 폰은 배치만 다르다: 같은 틀에 같은 종류의 화면이다', () => {
    const kiosk = buildView(shellInput({ layout: 'kiosk' }));
    const phone = buildView(shellInput({ layout: 'phone' }));
    expect(phone.title).toBe(kiosk.title);
    expect(phone.footer.map((b) => b.label)).toEqual(kiosk.footer.map((b) => b.label));
    expect(phone.content.kind).toBe(kiosk.content.kind);
  });

  it('고정 문구는 호출한 쪽이 바꿔 넘길 수 있다(다른 언어)', () => {
    const view = buildView(
      shellInput({ labels: { cart: 'Cart', voiceOrder: 'Order by voice', help: 'Help' } }),
    );
    expect(view.footer.map((button) => button.label)).toEqual(['Cart', 'Order by voice', 'Help']);
  });
});

describe('모드', () => {
  it('senior와 easy는 큰 글씨, traveler와 lowVision은 보통이다. 모드 이름은 결과에 없다', () => {
    const scales = (['senior', 'easy', 'traveler', 'lowVision'] as const).map(
      (mode) => buildView(shellInput({ layout: 'phone', state: { mode } })).scale,
    );
    expect(scales).toEqual(['large', 'large', 'normal', 'normal']);
    const json = JSON.stringify(buildView(shellInput({ state: { mode: 'traveler' } })));
    for (const name of ['senior', 'lowVision', 'traveler', 'easy']) expect(json).not.toContain(name);
  });

  it('lowVision 폰은 쪽 없는 목록형이다', () => {
    const many: Menu = {
      ...cafeMenu,
      items: Array.from({ length: 12 }, (_, index) => ({ ...cafeMenu.items[2]!, category: 'coffee', id: `i${index}`, name: `빵${index}` })),
    };
    const view = buildView(shellInput({ layout: 'phone', menu: many, state: { mode: 'lowVision' } }));
    expect(view.listStyle).toBe(true);
    const browse = contentOf(view, 'browse');
    expect(browse.pager).toBeNull();
    expect(browse.items).toHaveLength(12);
    // 다른 모드의 폰은 목록형이 아니다.
    expect(buildView(shellInput({ layout: 'phone', state: { mode: 'senior' } })).listStyle).toBe(false);
  });

  it('여행자: 원래 금액 옆에 호출한 쪽이 만든 환산 글을 병기하고, 금액 숫자는 바뀌지 않는다', () => {
    const view = buildView(
      shellInput({ state: { mode: 'traveler', lang: 'en' }, convertPrice: (amount) => `about $${(amount / 1400).toFixed(2)}` }),
    );
    const price = contentOf(view, 'browse').items[0]!.price;
    expect(price.amount).toBe(4500);
    expect(price.converted).toBe('about $3.21');
    // 환산 함수가 없으면 병기하지 않는다.
    expect(contentOf(buildView(shellInput()), 'browse').items[0]!.price.converted).toBeNull();
  });
});

describe('메뉴 화면', () => {
  it('분류 탭과 항목을 보여 주고, 누르면 navigate가 나간다. 처음에는 첫 분류가 골라져 그 분류만 보인다 [설계서 보완]', () => {
    const browse = contentOf(buildView(shellInput()), 'browse');
    expect(browse.categories.map((tab) => tab.id)).toEqual(['coffee', 'bread']);
    expect(browse.categories.map((tab) => tab.selected)).toEqual([true, false]);
    expect(browse.items.map((item) => item.id)).toEqual(['americano', 'latte']);
    expect(browse.categories[1]!.button.command).toEqual({
      type: 'intent',
      action: { kind: 'navigate', screen: { categoryId: 'bread', itemId: null } },
    });
    expect(browse.items[0]!.button.command).toEqual({
      type: 'intent',
      action: { kind: 'navigate', screen: { categoryId: 'coffee', itemId: 'americano' } },
    });
  });

  it('현재 분류의 항목만 보여 주고 그 탭이 선택돼 있다', () => {
    const browse = contentOf(buildView(shellInput({ state: { screen: { categoryId: 'coffee', itemId: null } } })), 'browse');
    expect(browse.items.map((item) => item.id)).toEqual(['americano', 'latte']);
    expect(browse.categories.map((tab) => tab.selected)).toEqual([true, false]);
  });

  it('품절 항목은 누를 수 없고 낭독기 이름에 품절이 들어 있다', () => {
    const sold = contentOf(buildView(shellInput({ state: { screen: { categoryId: 'bread', itemId: null } } })), 'browse').items.find((item) => item.id === 'sold')!;
    expect(sold.soldOut).toBe(true);
    expect(sold.button.disabled).toBe(true);
    expect(sold.button.command).toBeNull();
    expect(sold.accessibleName).toContain('품절');
  });

  it('항목 가격은 메뉴의 가격 그대로다', () => {
    const items = contentOf(buildView(shellInput()), 'browse').items;
    expect(items.map((item) => item.price.amount)).toEqual([4500, 5000]);
    expect(items[0]!.price.text).toBe(formatMoney(4500, 'KRW', 'ko'));
  });

  it('한 쪽에 키오스크 6개, 폰 4개를 보여 주고 쪽을 넘긴다', () => {
    const many: Menu = {
      ...cafeMenu,
      items: Array.from({ length: 10 }, (_, index) => ({ ...cafeMenu.items[2]!, category: 'coffee', id: `i${index}`, name: `빵${index}` })),
    };
    const kiosk = contentOf(buildView(shellInput({ layout: 'kiosk', menu: many })), 'browse');
    expect(kiosk.items).toHaveLength(6);
    expect(kiosk.pager).toMatchObject({ page: 0, pageCount: 2 });
    expect(kiosk.pager?.prev.disabled).toBe(true);
    expect(kiosk.pager?.next.command).toEqual({ type: 'local', change: { kind: 'setPage', page: 1 } });

    const second = contentOf(buildView(shellInput({ layout: 'kiosk', menu: many, ...withUi({ page: 1 }) })), 'browse');
    expect(second.items.map((item) => item.id)).toEqual(['i6', 'i7', 'i8', 'i9']);
    expect(second.pager?.next.disabled).toBe(true);

    const phone = contentOf(buildView(shellInput({ layout: 'phone', menu: many })), 'browse');
    expect(phone.items).toHaveLength(4);
    expect(phone.pager?.pageCount).toBe(3);
    // 키오스크 첫 쪽은 폰 첫 쪽을 포함한다(같은 순서).
    expect(kiosk.items.slice(0, 4).map((i) => i.id)).toEqual(phone.items.map((i) => i.id));
  });

  it('쪽 번호가 범위를 넘어도 마지막 쪽으로 맞춘다', () => {
    const view = buildView(shellInput(withUi({ page: 99 })));
    expect(contentOf(view, 'browse').pager?.page).toBe(0);
  });
});

describe('항목 화면과 담기', () => {
  const atAmericano = { screen: { categoryId: 'coffee', itemId: 'americano' } };
  const detail = (ui: LocalUi = INITIAL_UI, layout: 'kiosk' | 'phone' = 'kiosk') =>
    contentOf(buildView(shellInput({ layout, state: atAmericano, ui })), 'item').item;

  it('필수 옵션을 모두 고르기 전에는 담을 수 없다', () => {
    const item = detail();
    expect(item.name).toBe('아메리카노');
    expect(item.groups.map((group) => [group.id, group.satisfied])).toEqual([
      ['temp', false],
      ['size', false],
    ]);
    expect(item.add.disabled).toBe(true);
    expect(item.add.command).toBeNull();
  });

  it('옵션을 고르면 담기가 켜지고, 담으면 항목 id, 옵션 id들, 수량이 나간다', () => {
    let ui = reduceLocal(INITIAL_UI, { kind: 'toggleOption', itemId: 'americano', groupId: 'temp', optionId: 'hot', max: 1 });
    ui = reduceLocal(ui, { kind: 'toggleOption', itemId: 'americano', groupId: 'size', optionId: 'l', max: 1 });
    const item = detail(ui);
    expect(item.groups.map((group) => group.satisfied)).toEqual([true, true]);
    expect(item.add.command).toEqual({
      type: 'intent',
      action: { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
    });
  });

  it('최대 1개인 그룹은 다른 옵션을 고르면 바뀌고, 같은 옵션을 다시 누르면 해제된다', () => {
    let ui = reduceLocal(INITIAL_UI, { kind: 'toggleOption', itemId: 'americano', groupId: 'temp', optionId: 'hot', max: 1 });
    ui = reduceLocal(ui, { kind: 'toggleOption', itemId: 'americano', groupId: 'temp', optionId: 'iced', max: 1 });
    expect(ui.draft?.selections.temp).toEqual(['iced']);
    ui = reduceLocal(ui, { kind: 'toggleOption', itemId: 'americano', groupId: 'temp', optionId: 'iced', max: 1 });
    expect(ui.draft?.selections.temp).toEqual([]);
  });

  it('여러 개를 고를 수 있는 그룹은 최대 개수까지만 고른다. 선택 그룹은 비워 둬도 담을 수 있다', () => {
    const atLatte = { screen: { categoryId: 'coffee', itemId: 'latte' } };
    const latte = (ui: LocalUi) => contentOf(buildView(shellInput({ state: atLatte, ui })), 'item').item;
    expect(latte(INITIAL_UI).add.command).toEqual({
      type: 'intent',
      action: { kind: 'addItem', itemId: 'latte', selections: {}, quantity: 1 },
    });
    let ui = reduceLocal(INITIAL_UI, { kind: 'toggleOption', itemId: 'latte', groupId: 'shots', optionId: 's1', max: 2 });
    ui = reduceLocal(ui, { kind: 'toggleOption', itemId: 'latte', groupId: 'shots', optionId: 's2', max: 2 });
    expect(ui.draft?.selections.shots).toEqual(['s1', 's2']);
    // 3번째는 없지만 최대를 넘기는 시도는 무시된다.
    const over = reduceLocal(ui, { kind: 'toggleOption', itemId: 'latte', groupId: 'shots', optionId: 's3', max: 2 });
    expect(over.draft?.selections.shots).toEqual(['s1', 's2']);
  });

  it('수량은 1 이상이고, 고른 수량이 담기에 실린다', () => {
    let ui = reduceLocal(INITIAL_UI, { kind: 'toggleOption', itemId: 'americano', groupId: 'temp', optionId: 'hot', max: 1 });
    ui = reduceLocal(ui, { kind: 'toggleOption', itemId: 'americano', groupId: 'size', optionId: 'r', max: 1 });
    expect(detail(ui).quantityDown.disabled).toBe(true);
    ui = reduceLocal(ui, { kind: 'setDraftQuantity', itemId: 'americano', quantity: 3 });
    const item = detail(ui);
    expect(item.quantity).toBe(3);
    expect(item.quantityDown.disabled).toBe(false);
    expect(item.add.command).toMatchObject({ action: { quantity: 3 } });
    // 0 이하로는 내려가지 않는다.
    expect(reduceLocal(ui, { kind: 'setDraftQuantity', itemId: 'americano', quantity: 0 }).draft?.quantity).toBe(1);
  });

  it('다른 항목으로 가면 고르던 내용을 쓰지 않는다', () => {
    const ui = reduceLocal(INITIAL_UI, { kind: 'toggleOption', itemId: 'americano', groupId: 'temp', optionId: 'hot', max: 1 });
    const other = contentOf(buildView(shellInput({ state: { screen: { categoryId: 'coffee', itemId: 'latte' } }, ui })), 'item').item;
    expect(other.groups[0]!.options.every((option) => !option.selected)).toBe(true);
  });

  it('품절 항목은 담을 수 없다', () => {
    const item = contentOf(buildView(shellInput({ state: { screen: { categoryId: 'bread', itemId: 'sold' } } })), 'item').item;
    expect(item.add.disabled).toBe(true);
  });

  it('돌아가기는 그 항목의 분류로 navigate한다', () => {
    expect(detail().back.command).toEqual({
      type: 'intent',
      action: { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } },
    });
  });

  it('메뉴에 없는 항목 위치이면 메뉴 화면으로 그린다', () => {
    const view = buildView(shellInput({ state: { screen: { categoryId: 'coffee', itemId: 'nope' } } }));
    expect(view.content.kind).toBe('browse');
  });

  it('설명과 알레르기 정보를 그대로 보여 준다', () => {
    const item = contentOf(buildView(shellInput({ state: { screen: { categoryId: 'coffee', itemId: 'latte' } } })), 'item').item;
    expect(item.description).toBe('우유를 넣은 커피');
    expect(item.allergens).toEqual(['우유']);
  });
});

describe('장바구니', () => {
  const cart = (overrides: Parameters<typeof shellInput>[0] = {}) =>
    contentOf(buildView(shellInput({ state: withCart, pricing: cartPricing, ...withUi({ showCart: true }), ...overrides })), 'cart');

  it('줄마다 이름, 고른 옵션 이름, 수량을 보여 주고, 금액은 포트가 계산한 값이다', () => {
    const content = cart();
    expect(content.lines.map((line) => [line.name, line.optionNames, line.quantity])).toEqual([
      ['아메리카노', ['따뜻하게', '보통'], 1],
      ['베이글', [], 2],
    ]);
    expect(content.lines.map((line) => line.amount?.amount)).toEqual([4500, 6000]);
    expect(content.total?.amount).toBe(10500);
  });

  it('수량 조절과 빼기는 setQuantity intent다', () => {
    const [first] = cart().lines;
    expect(first!.minus!.command).toEqual({ type: 'intent', action: { kind: 'setQuantity', lineId: 'line-1', quantity: 0 } });
    expect(first!.plus!.command).toEqual({ type: 'intent', action: { kind: 'setQuantity', lineId: 'line-1', quantity: 2 } });
    expect(first!.remove!.command).toEqual({ type: 'intent', action: { kind: 'setQuantity', lineId: 'line-1', quantity: 0 } });
  });

  it('주문 방식은 가게가 지원하는 값 중에서 고르고 setOrderType intent다', () => {
    const content = cart();
    expect(content.orderTypes.map((choice) => [choice.value, choice.selected])).toEqual([
      ['dineIn', true],
      ['takeout', false],
    ]);
    expect(content.orderTypes[1]!.button.command).toEqual({
      type: 'intent',
      action: { kind: 'setOrderType', orderType: 'takeout' },
    });
    const onlyDineIn: Menu = { ...cafeMenu, capabilities: ['dineIn', 'payAtTerminal'] };
    expect(cart({ menu: onlyDineIn }).orderTypes.map((choice) => choice.value)).toEqual(['dineIn']);
  });

  it('결제하기는 checkout intent이고, 장바구니가 비면 비활성이다', () => {
    expect(cart().checkout.command).toEqual({ type: 'intent', action: { kind: 'checkout' } });
    const empty = cart({ state: { cart: [], paymentStage: null } as never, pricing: null });
    expect(empty.emptyText).toBe('담은 것이 없어요');
    expect(empty.checkout.disabled).toBe(true);
  });

  it('금액이 없거나 장바구니와 맞지 않으면 합계를 그리지 않고 "확인하는 중"이다', () => {
    const none = cart({ pricing: null });
    expect(none.total).toBeNull();
    expect(none.amountChecking).toBe(true);
    expect(none.lines.every((line) => line.amount === null)).toBe(true);

    const mismatch = cart({ pricing: { lines: [{ lineId: 'line-1', amount: 4500, discount: 0 }], total: 4500 } });
    expect(mismatch.total).toBeNull();
    expect(mismatch.amountChecking).toBe(true);
  });

  it('금액은 더하지 않는다: 메뉴 가격을 바꿔도 줄 금액과 합계는 포트의 값 그대로다', () => {
    const cheaper: Menu = { ...cafeMenu, items: cafeMenu.items.map((item) => ({ ...item, price: 1 })) };
    const content = cart({ menu: cheaper });
    expect(content.lines.map((line) => line.amount?.amount)).toEqual([4500, 6000]);
    expect(content.total?.amount).toBe(10500);
  });

  it('할인이 있으면 줄 할인 금액을 따로 보여 주고, 없으면(0) 보여 주지 않는다', () => {
    const pricing = {
      lines: [
        { lineId: 'line-1', amount: 4500, discount: 500 },
        { lineId: 'line-2', amount: 6000, discount: 0 },
      ],
      total: 10000,
    };
    const lines = cart({ pricing }).lines;
    expect(lines[0]!.discount?.amount).toBe(500);
    expect(lines[1]!.discount).toBeNull();
  });

  it('결제 단계에 들어가면 장바구니 보기를 켜 두어도 결제 화면이 우선이다', () => {
    const view = buildView(shellInput({ state: { ...withCart, paymentStage: 'confirmCart' }, ...withUi({ showCart: true }) }));
    expect(view.content.kind).toBe('confirmCart');
  });
});

describe('결제 확인 2단계', () => {
  const at = (paymentStage: 'confirmCart' | 'confirmAmount' | 'paying' | 'done' | 'failed', extra = {}) =>
    buildView(shellInput({ state: { cart: cartLines, paymentStage, screen: { categoryId: 'coffee', itemId: null } }, ...extra }));

  it('confirmCart: 담은 것을 보여 주고 "맞아요"는 confirm(cart), "다시 고를래요"는 현재 위치로 navigate한다', () => {
    const view = at('confirmCart');
    const content = contentOf(view, 'confirmCart');
    expect(content.lines.map((line) => line.name)).toEqual(['아메리카노', '베이글']);
    expect(content.lines.every((line) => line.minus === null && line.plus === null && line.remove === null)).toBe(true);
    expect(content.yes.command).toEqual({ type: 'intent', action: { kind: 'confirm', stage: 'cart' } });
    expect(content.back.command).toEqual({
      type: 'intent',
      action: { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } },
    });
    // 결제 확인 중에는 "담은 것" 버튼을 쓸 수 없다.
    expect(view.footer[0]!.disabled).toBe(true);
  });

  it('confirmAmount: 합계를 보여 주고, 결제 수단마다 금액 확인(confirm amount)과 수단을 내보내는 버튼이 있다', () => {
    const content = contentOf(at('confirmAmount', { pricing: cartPricing }), 'confirmAmount');
    expect(content.total?.amount).toBe(10500);
    expect(content.pay.map((choice) => choice.method)).toEqual(['terminal', 'phone']);
    expect(content.pay[0]!.button.command).toEqual({
      type: 'intent',
      action: { kind: 'confirm', stage: 'amount', method: 'terminal' },
    });
    expect(content.pay[1]!.button.command).toEqual({
      type: 'intent',
      action: { kind: 'confirm', stage: 'amount', method: 'phone' },
    });
    expect(content.pay.every((choice) => !choice.button.disabled)).toBe(true);
  });

  it('금액이 없거나 장바구니와 맞지 않으면 결제 수단 버튼이 모두 비활성이다(금액을 보지 않고 확인하게 하지 않는다)', () => {
    for (const pricing of [null, { lines: [], total: 0 }, { lines: [{ lineId: 'line-9', amount: 1, discount: 0 }], total: 1 }]) {
      const content = contentOf(at('confirmAmount', { pricing }), 'confirmAmount');
      expect(content.total).toBeNull();
      expect(content.pay.length).toBeGreaterThan(0);
      expect(content.pay.every((choice) => choice.button.disabled && choice.button.command === null)).toBe(true);
      expect(content.amountChecking).toBe(true);
    }
  });

  it('paying: 안내만 있고 누를 수 있는 intent가 없다', () => {
    const view = at('paying');
    expect(contentOf(view, 'paying').text).toBe('결제 중이에요');
    expect(intentsOf(view)).toEqual([]);
  });

  it('done: 결제 결과 메시지의 주문번호를 보여 준다. 아직 안 왔으면 받는 중이다', () => {
    const result: PaymentResultMessage = { type: 'paymentResult', success: true, orderNumber: 'A-17' };
    expect(contentOf(at('done', { paymentResult: result }), 'done').orderNumber).toBe('A-17');
    expect(contentOf(at('done'), 'done').orderNumber).toBeNull();
    expect(intentsOf(at('done'))).toEqual([]);
  });

  it('failed: 이유 코드에 맞는 안내를 보여 주고 "다시 결제하기"는 checkout, "메뉴로 가기"는 navigate다', () => {
    const result: PaymentResultMessage = { type: 'paymentResult', success: false, reason: 'declined' };
    const content = contentOf(at('failed', { paymentResult: result }), 'failed');
    expect(content.reason).toBe('declined');
    expect(content.message).toBe('카드가 승인되지 않았어요');
    expect(content.retry.command).toEqual({ type: 'intent', action: { kind: 'checkout' } });
    expect(content.toMenu.command).toMatchObject({ action: { kind: 'navigate' } });
  });

  it('failed인데 결과 메시지가 아직 없으면 일반 오류 안내를 보여 준다', () => {
    expect(contentOf(at('failed'), 'failed').reason).toBe('error');
  });

  it('결제 단계마다 내보내는 intent 종류가 정해져 있다', () => {
    const kinds = (view: ShellView): string[] =>
      [...new Set(intentsOf(view).map((action: IntentAction) => (action.kind === 'confirm' ? `confirm:${action.stage}` : action.kind)))].sort();
    expect(kinds(at('confirmCart'))).toEqual(['confirm:cart', 'navigate']);
    expect(kinds(at('confirmAmount', { pricing: cartPricing }))).toEqual(['confirm:amount', 'navigate']);
    expect(kinds(at('paying'))).toEqual([]);
    expect(kinds(at('done'))).toEqual([]);
    expect(kinds(at('failed'))).toEqual(['checkout', 'navigate']);
  });
});

describe('연결 확인 대기', () => {
  const pending = { pairing: { status: 'pending', code: '0042' } } as const;

  it('키오스크: 코드와 "폰의 숫자와 같으면 누르세요" 버튼만 그린다. 버튼은 콜백이고 intent가 아니다', () => {
    const view = buildView(shellInput({ layout: 'kiosk', state: pending }));
    const content = contentOf(view, 'pairing');
    expect(content.code).toBe('0042');
    expect(content.button?.label).toBe('폰의 숫자와 같으면 누르세요');
    expect(content.button?.command).toEqual({ type: 'callback', name: 'confirmPairing' });
    expect(view.title).toBeNull();
    expect(view.footer).toEqual([]);
    expect(view.header).toBeNull();
    expect(intentsOf(view)).toEqual([]);
  });

  it('폰: 코드와 안내만 그리고 버튼은 없다', () => {
    const content = contentOf(buildView(shellInput({ layout: 'phone', state: pending })), 'pairing');
    expect(content.code).toBe('0042');
    expect(content.button).toBeNull();
    expect(content.hint).toBe('키오스크 화면의 버튼을 눌러 주세요');
  });

  it('가린 키오스크(lowVision)도 확인 대기 화면은 그린다', () => {
    const view = buildView(shellInput({ layout: 'kiosk', state: { ...pending, mode: 'lowVision' } }));
    expect(view.content.kind).toBe('pairing');
  });

  it('확인 대기 중에는 메뉴, 장바구니, 결제 화면 대신 코드만 그린다', () => {
    const view = buildView(
      shellInput({ state: { ...pending, cart: cartLines, paymentStage: 'confirmAmount' }, pricing: cartPricing }),
    );
    expect(view.content.kind).toBe('pairing');
    expect(JSON.stringify(view)).not.toContain('아메리카노');
  });

  it('확인 버튼이 없는 환경이면 버튼을 비활성으로 그린다', () => {
    const view = buildView(shellInput({ state: pending, available: { ...ALL_CALLBACKS, confirmPairing: false } }));
    expect(contentOf(view, 'pairing').button?.disabled).toBe(true);
  });
});

describe('가림 (키오스크 화면 안전)', () => {
  it('lowVision 키오스크는 기본으로 가리고, 아무것도 그리지 않는다', () => {
    const view = buildView(
      shellInput({ layout: 'kiosk', state: { ...withCart, mode: 'lowVision' }, pricing: cartPricing }),
    );
    expect(view.content).toEqual({ kind: 'covered' });
    expect(view.title).toBeNull();
    expect(view.header).toBeNull();
    expect(view.footer).toEqual([]);
    expect(view.overlay).toBeNull();
    expect(buttonsOf(view)).toEqual([]);
    const json = JSON.stringify(view);
    for (const secret of ['하루카페', '아메리카노', '4500', 'line-1']) expect(json).not.toContain(secret);
  });

  it('호출한 쪽이 covered를 정하면 그 값을 따른다', () => {
    expect(buildView(shellInput({ state: { mode: 'lowVision' }, covered: false })).content.kind).toBe('browse');
    expect(buildView(shellInput({ state: { mode: 'senior' }, covered: true })).content.kind).toBe('covered');
  });

  it('폰은 가리지 않는다', () => {
    const view = buildView(shellInput({ layout: 'phone', state: { mode: 'lowVision' }, covered: true }));
    expect(view.content.kind).toBe('browse');
  });

  it('가린 키오스크는 시간 초과 묻기도 그리지 않는다', () => {
    const view = buildView(shellInput({ state: { mode: 'lowVision', idlePrompt: { deadlineAt: 1 } } }));
    expect(view.overlay).toBeNull();
  });
});

describe('시간 초과 묻기', () => {
  it('묻는 중이면 "계속 하시겠어요?"를 덮어 그리고, 계속은 현재 위치로 navigate, 그만은 end 콜백이다', () => {
    for (const layout of ['kiosk', 'phone'] as const) {
      const view = buildView(
        shellInput({ layout, state: { screen: { categoryId: 'bread', itemId: null }, idlePrompt: { deadlineAt: 99 } } }),
      );
      expect(view.overlay?.text).toBe('계속 하시겠어요?');
      expect(view.overlay?.keepGoing.command).toEqual({
        type: 'intent',
        action: { kind: 'navigate', screen: { categoryId: 'bread', itemId: null } },
      });
      expect(view.overlay?.end.command).toEqual({ type: 'callback', name: 'end' });
    }
  });

  it('묻고 있지 않으면 덮지 않는다', () => {
    expect(buildView(shellInput()).overlay).toBeNull();
  });

  it('연결 확인 대기에서는 묻기를 그리지 않는다(확인 버튼이 답이다)', () => {
    const view = buildView(shellInput({ state: { pairing: { status: 'pending', code: '1234' }, idlePrompt: { deadlineAt: 1 } } }));
    expect(view.overlay).toBeNull();
  });
});

describe('금액 글', () => {
  it('언어에 따라 글은 달라져도 금액 숫자는 같다', () => {
    const ko = contentOf(buildView(shellInput({ state: { lang: 'ko' } })), 'browse').items[0]!.price;
    const en = contentOf(buildView(shellInput({ state: { lang: 'en' } })), 'browse').items[0]!.price;
    expect(ko.amount).toBe(en.amount);
    expect(ko.text).toBe(formatMoney(4500, 'KRW', 'ko'));
    expect(en.text).toBe(formatMoney(4500, 'KRW', 'en'));
  });

  it('잘못된 언어 이름이나 통화 코드에도 예외를 던지지 않는다', () => {
    expect(formatMoney(4500, 'KRW', 'not a lang!!')).toContain('4500');
    expect(formatMoney(4500, 'ZZZZZZ', 'ko')).toContain('4500');
    expect(() => buildView(shellInput({ state: { lang: '###' } }))).not.toThrow();
  });
});

describe('순수함', () => {
  it('얼린 입력으로도 예외 없이 같은 화면을 만든다', () => {
    const input = shellInput({ state: { ...withCart, paymentStage: 'confirmAmount' }, pricing: cartPricing });
    const expected = buildView(input);
    const frozen = deepFreeze(structuredClone(input));
    expect(buildView(frozen)).toEqual(expected);
  });

  it('입력을 바꾸지 않는다', () => {
    const input = shellInput({ state: withCart, pricing: cartPricing, ...withUi({ showCart: true }) });
    const snapshot = structuredClone(input);
    buildView(input);
    expect(input).toEqual(snapshot);
  });

  it('reduceLocal은 새 값을 돌려주고 입력을 바꾸지 않는다', () => {
    const ui = deepFreeze({ ...INITIAL_UI });
    expect(reduceLocal(ui, { kind: 'toggleCart' }).showCart).toBe(true);
    expect(ui.showCart).toBe(false);
    expect(reduceLocal(ui, { kind: 'setPage', page: -3 }).page).toBe(0);
    expect(must(reduceLocal({ ...INITIAL_UI, draft: { itemId: 'a', selections: {}, quantity: 4 } }, { kind: 'resetDraft' })).draft).toBeNull();
  });
});
