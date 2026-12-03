// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IntentAction, PricedCart } from '@phantom-hal/protocol';
import { EN_LABELS, UiShell } from '../src/index';
import type { UiShellProps } from '../src/index';
import { baseState, cafeMenu, cartLines, cartPricing } from './fixtures';
import { click, mount } from './helpers';

const mounted: { unmount: () => void }[] = [];

afterEach(() => {
  for (const item of mounted.splice(0)) item.unmount();
});

/** 화면을 그리고 `onIntent`와 콜백을 감시한다. */
function render(
  props: Partial<UiShellProps> & {
    stateOverrides?: Parameters<typeof baseState>[0];
    /** 편의: 세션 상태의 금액. */
    pricing?: PricedCart | null;
    /** 편의: 세션 상태의 가림. */
    covered?: boolean;
  } = {},
) {
  const { stateOverrides, pricing, covered, ...rest } = props;
  const onIntent = vi.fn<(action: IntentAction) => void>();
  const callbacks = {
    onConfirmPairing: vi.fn(),
    onEnd: vi.fn(),
    onVoiceOrder: vi.fn(),
    onHelp: vi.fn(),
  };
  const result = mount(
    <UiShell
      layout="kiosk"
      state={baseState({
        ...stateOverrides,
        ...(pricing === undefined ? {} : { pricing }),
        ...(covered === undefined ? {} : { cover: covered }),
      })}
      menu={cafeMenu}
      onIntent={onIntent}
      {...callbacks}
      {...rest}
    />,
  );
  mounted.push(result);
  return { ...result, onIntent, ...callbacks };
}

/** 글자가 정확히 같은 버튼을 찾는다. */
function button(container: HTMLElement, text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === text || candidate.getAttribute('aria-label') === text,
  );
  if (found === undefined) throw new Error(`버튼 "${text}"을 찾을 수 없다`);
  return found;
}

describe('DOM 모양', () => {
  it('위에 가게 이름, 가운데 내용, 아래에 세 버튼이 있다', () => {
    const { container } = render();
    expect(container.querySelector('header h1')?.textContent).toBe('하루카페 1호점');
    expect(container.querySelector('main')).not.toBeNull();
    expect([...container.querySelectorAll('footer button')].map((b) => b.textContent)).toEqual([
      '담은 것',
      '말로 주문',
      '도와줘',
    ]);
  });

  it('배치 클래스만 다르고 세 버튼은 같다', () => {
    const kiosk = render({ layout: 'kiosk' });
    const kioskFooter = [...kiosk.container.querySelectorAll('footer button')].map((b) => b.textContent);
    expect(kiosk.container.querySelector('.layout-kiosk')).not.toBeNull();
    const phone = render({ layout: 'phone' });
    expect(phone.container.querySelector('.layout-phone')).not.toBeNull();
    expect([...phone.container.querySelectorAll('footer button')].map((b) => b.textContent)).toEqual(kioskFooter);
  });

  it('목록은 ul/li이고 항목과 금액에 기계가 읽는 data-id, data-amount가 있다', () => {
    const { container } = render({ stateOverrides: { screen: { categoryId: 'bread', itemId: null } } });
    const items = [...container.querySelectorAll('ul.items > li')];
    expect(items.map((li) => li.getAttribute('data-id'))).toEqual(['bagel', 'sold']);
    expect([...container.querySelectorAll('ul.items [data-amount]')].map((el) => el.getAttribute('data-amount'))).toEqual(['3000', '2000']);
  });

  it('누를 수 있는 것은 button이고, 비활성은 disabled다', () => {
    const { container } = render({ onVoiceOrder: undefined, onHelp: undefined, stateOverrides: { screen: { categoryId: 'bread', itemId: null } } });
    for (const label of ['말로 주문', '도와줘']) expect(button(container, label).disabled).toBe(true);
    expect(button(container, '담은 것').disabled).toBe(false);
    expect(button(container, '품절 빵').disabled).toBe(true);
  });

  it('그리는 도중에는 intent도 콜백도 부르지 않는다', () => {
    const { onIntent, onConfirmPairing, onEnd, onVoiceOrder, onHelp } = render({
      stateOverrides: { cart: cartLines, paymentStage: 'confirmAmount', idlePrompt: { deadlineAt: 5 } },
      pricing: cartPricing,
    });
    for (const spy of [onIntent, onConfirmPairing, onEnd, onVoiceOrder, onHelp]) expect(spy).not.toHaveBeenCalled();
  });

  it('안내가 바뀌는 곳은 aria-live가 있다', () => {
    for (const paymentStage of ['confirmCart', 'confirmAmount', 'paying', 'done', 'failed'] as const) {
      const { container } = render({ stateOverrides: { cart: cartLines, paymentStage }, pricing: cartPricing });
      expect(container.querySelector('[aria-live]'), paymentStage).not.toBeNull();
    }
  });

  it('여행자 환산 글은 원래 금액 옆에 병기된다', () => {
    const { container } = render({
      stateOverrides: { mode: 'traveler', lang: 'en' },
      convertPrice: (amount) => `about $${(amount / 1400).toFixed(2)}`,
    });
    const first = container.querySelector('ul.items > li .money')!;
    expect(first.getAttribute('data-amount')).toBe('4500');
    expect(first.textContent).toContain('(about $3.21)');
  });
});

describe('[설계서 보완] 마무리 단계', () => {
  it('처음 메뉴 화면은 첫 분류 탭이 골라져 있고 그 분류의 항목만 보인다', () => {
    const { container } = render();
    expect(button(container, '커피').className).toContain('selected');
    expect(button(container, '빵').className).not.toContain('selected');
    expect([...container.querySelectorAll('ul.items > li')].map((li) => li.getAttribute('data-id'))).toEqual(['americano', 'latte']);
  });
  it('항목 화면의 알레르기에 이름표가 붙는다(한국어 "알레르기:", 영어 "Allergens:")', () => {
    const ko = render({ stateOverrides: { screen: { categoryId: 'coffee', itemId: 'latte' } } });
    expect(ko.container.querySelector('.allergens')?.textContent).toBe('알레르기: 우유');
    const en = render({ stateOverrides: { screen: { categoryId: 'coffee', itemId: 'latte' }, lang: 'en' }, labels: EN_LABELS });
    expect(en.container.querySelector('.allergens .allergens-label')?.textContent).toBe('Allergens:');
  });
});
describe('누르면 intent가 나간다', () => {
  it('분류 탭과 항목', () => {
    const { container, onIntent } = render();
    click(button(container, '빵'));
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'navigate', screen: { categoryId: 'bread', itemId: null } });
    click(button(container, '아메리카노'));
    expect(onIntent).toHaveBeenLastCalledWith({
      kind: 'navigate',
      screen: { categoryId: 'coffee', itemId: 'americano' },
    });
    expect(onIntent).toHaveBeenCalledTimes(2);
  });

  it('품절 항목을 눌러도 아무 일도 없다', () => {
    const { container, onIntent } = render({ stateOverrides: { screen: { categoryId: 'bread', itemId: null } } });
    click(button(container, '품절 빵'));
    expect(onIntent).not.toHaveBeenCalled();
  });

  it('항목 화면에서 옵션을 고르고 담으면 addItem이 나가고 고르던 내용이 지워진다', () => {
    const { container, onIntent } = render({ stateOverrides: { screen: { categoryId: 'coffee', itemId: 'americano' } } });
    expect(button(container, '담기').disabled).toBe(true);
    click(button(container, '따뜻하게'));
    click(button(container, '큰 것'));
    expect(button(container, '담기').disabled).toBe(false);
    click(button(container, '+'));
    click(button(container, '담기'));
    expect(onIntent).toHaveBeenCalledTimes(1);
    expect(onIntent).toHaveBeenCalledWith({
      kind: 'addItem',
      itemId: 'americano',
      selections: { temp: ['hot'], size: ['l'] },
      quantity: 2,
    });
    // 담은 뒤에는 고르던 내용이 지워져 다시 비활성이다.
    expect(button(container, '담기').disabled).toBe(true);
  });

  it('"담은 것"은 장바구니 보기를 켜고 끈다(화면 안의 일이라 intent가 나가지 않는다)', () => {
    const { container, onIntent } = render({ stateOverrides: { cart: cartLines }, pricing: cartPricing });
    click(button(container, '담은 것'));
    expect(container.querySelectorAll('ul.lines > li')).toHaveLength(2);
    expect(container.textContent).toContain('아메리카노');
    expect(onIntent).not.toHaveBeenCalled();
    click(button(container, '담은 것'));
    expect(container.querySelector('ul.items')).not.toBeNull();
  });

  it('장바구니에서 수량, 빼기, 주문 방식, 결제하기', () => {
    const { container, onIntent } = render({ stateOverrides: { cart: cartLines }, pricing: cartPricing });
    click(button(container, '담은 것'));
    const lineOne = container.querySelector('li[data-id="line-1"]')!;
    click(lineOne.querySelectorAll('button')[1]!); // +
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'setQuantity', lineId: 'line-1', quantity: 2 });
    click(lineOne.querySelectorAll('button')[2]!); // 빼기
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'setQuantity', lineId: 'line-1', quantity: 0 });
    click(button(container, '포장'));
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'setOrderType', orderType: 'takeout' });
    click(button(container, '결제하기'));
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'checkout' });
    expect(container.querySelector('.total [data-amount]')?.getAttribute('data-amount')).toBe('10500');
  });

  it('결제 확인 2단계: 맞아요 → confirm(cart), 결제 수단 버튼 → confirm(amount)과 수단', () => {
    const first = render({ stateOverrides: { cart: cartLines, paymentStage: 'confirmCart' } });
    click(button(first.container, '맞아요'));
    expect(first.onIntent).toHaveBeenCalledWith({ kind: 'confirm', stage: 'cart' });

    const second = render({ stateOverrides: { cart: cartLines, paymentStage: 'confirmAmount' }, pricing: cartPricing });
    expect(second.container.querySelector('.total [data-amount]')?.getAttribute('data-amount')).toBe('10500');
    click(button(second.container, '카드로 결제할게요'));
    expect(second.onIntent).toHaveBeenLastCalledWith({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    click(button(second.container, '폰으로 결제할게요'));
    expect(second.onIntent).toHaveBeenLastCalledWith({ kind: 'confirm', stage: 'amount', method: 'phone' });
  });

  it('금액이 없으면 결제 수단 버튼을 눌러도 아무 일도 없다', () => {
    const { container, onIntent } = render({ stateOverrides: { cart: cartLines, paymentStage: 'confirmAmount' }, pricing: null });
    expect(button(container, '카드로 결제할게요').disabled).toBe(true);
    expect(button(container, '폰으로 결제할게요').disabled).toBe(true);
    click(button(container, '카드로 결제할게요'));
    expect(onIntent).not.toHaveBeenCalled();
    expect(container.querySelector('.checking')?.textContent).toBe('금액을 확인하는 중이에요');
  });

  it('결제 실패: 다시 결제하기 → checkout, 메뉴로 가기 → navigate', () => {
    const { container, onIntent } = render({
      stateOverrides: { cart: cartLines, paymentStage: 'failed' },
      paymentResult: { type: 'paymentResult', success: false, reason: 'timeout' },
    });
    expect(container.textContent).toContain('시간이 지나 결제하지 못했어요');
    click(button(container, '다시 결제하기'));
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'checkout' });
    click(button(container, '메뉴로 가기'));
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'navigate', screen: { categoryId: null, itemId: null } });
  });

  it('결제 완료: 주문번호를 크게 보여 준다', () => {
    const { container } = render({
      stateOverrides: { cart: cartLines, paymentStage: 'done' },
      paymentResult: { type: 'paymentResult', success: true, orderNumber: 'A-17' },
    });
    expect(container.querySelector('.order-number strong')?.textContent).toBe('A-17');
  });
});

describe('콜백', () => {
  it('"말로 주문", "도와줘", "처음으로"', () => {
    const { container, onVoiceOrder, onHelp, onEnd, onIntent } = render();
    click(button(container, '말로 주문'));
    click(button(container, '도와줘'));
    click(button(container, '처음으로'));
    expect(onVoiceOrder).toHaveBeenCalledTimes(1);
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onIntent).not.toHaveBeenCalled();
  });

  it('폰의 끝내기 버튼은 "그만"이다', () => {
    const { container, onEnd } = render({ layout: 'phone' });
    click(button(container, '그만'));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('연결 확인: 키오스크의 버튼은 콜백이고 intent가 아니다', () => {
    const { container, onConfirmPairing, onIntent } = render({
      stateOverrides: { pairing: { status: 'pending', code: '0042' } },
    });
    expect(container.querySelector('output')?.textContent).toBe('0042');
    expect(container.querySelector('footer')).toBeNull();
    click(button(container, '폰의 숫자와 같으면 누르세요'));
    expect(onConfirmPairing).toHaveBeenCalledTimes(1);
    expect(onIntent).not.toHaveBeenCalled();
  });

  it('연결 확인: 폰에는 코드와 안내만 있고 버튼이 없다', () => {
    const { container } = render({ layout: 'phone', stateOverrides: { pairing: { status: 'pending', code: '0042' } } });
    expect(container.querySelector('output')?.textContent).toBe('0042');
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('시간 초과 묻기: 계속할게요 → navigate intent, 그만할래요 → end 콜백', () => {
    const { container, onIntent, onEnd } = render({
      stateOverrides: { screen: { categoryId: 'bread', itemId: null }, idlePrompt: { deadlineAt: 9 } },
    });
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('계속 하시겠어요?');
    click(button(container, '계속할게요'));
    expect(onIntent).toHaveBeenLastCalledWith({ kind: 'navigate', screen: { categoryId: 'bread', itemId: null } });
    click(button(container, '그만할래요'));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe('가림과 키오스크 화면 안전', () => {
  it('lowVision 키오스크는 아무것도 그리지 않는다: 글자도 id도 금액도 없다', () => {
    const { container } = render({
      stateOverrides: { mode: 'lowVision', cart: cartLines },
      pricing: cartPricing,
    });
    expect(container.textContent).toBe('');
    expect(container.querySelectorAll('[data-id]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-amount]')).toHaveLength(0);
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelector('.is-covered')).not.toBeNull();
  });

  it('키오스크의 DOM 어디에도 모드 이름이 없다', () => {
    for (const mode of ['senior', 'traveler', 'easy'] as const) {
      const { container } = render({ stateOverrides: { mode }, covered: false });
      const html = container.innerHTML;
      for (const name of ['senior', 'lowVision', 'traveler', 'easy', '어르신', '시각장애', '여행자', '쉬운 화면']) {
        expect(html, `${mode} 화면에 "${name}"`).not.toContain(name);
      }
    }
  });

  it('폰의 가리기 버튼을 누르면 setCover intent를 내보낸다', () => {
    const { container, onIntent } = render({ layout: 'phone', stateOverrides: { cover: false } });
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === '화면 가리기');
    expect(button).toBeDefined();
    click(button!);
    expect(onIntent).toHaveBeenCalledWith({ kind: 'setCover', on: true });
  });

  it('키오스크 화면에는 가리기 버튼이 없다', () => {
    const { container } = render({ layout: 'kiosk' });
    expect([...container.querySelectorAll('button')].some((b) => (b.textContent ?? '').includes('가리기'))).toBe(false);
  });

  it('메뉴 사진은 img로 그려지고, 안전하지 않은 주소는 img가 없다', () => {
    const withUrl = (url: string) => ({
      ...cafeMenu,
      items: cafeMenu.items.map((item) => (item.id === 'americano' ? { ...item, imageUrl: url } : item)),
    });
    const safe = render({ menu: withUrl('https://x.test/a.png'), stateOverrides: { screen: { categoryId: 'coffee', itemId: null } } });
    expect(safe.container.querySelector('img.photo')?.getAttribute('src')).toBe('https://x.test/a.png');
    const unsafe = render({ menu: withUrl('javascript:alert(1)'), stateOverrides: { screen: { categoryId: 'coffee', itemId: null } } });
    expect(unsafe.container.querySelector('img')).toBeNull();
  });
});
