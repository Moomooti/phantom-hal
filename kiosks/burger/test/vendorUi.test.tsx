// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PosMock } from '@phantom-hal/port-burger/pos';
import { BurgerVendorUi } from '../src/index';

/** [설계서 보완] 버거하우스의 원래 화면: 가로형, 담으면 세트 업셀 팝업이 연달아 뜨고, 폰 없이 주문·가상 결제가 끝까지 된다. */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

async function mount(pos: PosMock) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onOrderComplete = vi.fn();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<BurgerVendorUi pos={pos} onOrderComplete={onOrderComplete} />));
  await settle();
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const press = async (selector: string, text?: string) => {
    const element = [...container.querySelectorAll<HTMLElement>(selector)].find((el) => text === undefined || el.textContent?.includes(text));
    if (element === undefined) throw new Error(`없음: ${selector} ${text ?? ''}`);
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  const title = () => container.querySelector('.vb-pop h3')?.textContent ?? null;
  return { container, press, title, onOrderComplete };
}

describe('버거하우스 원래 화면', () => {
  it('왼쪽 분류 막대, 가운데 메뉴, 오른쪽 주문 내역의 가로형이다', async () => {
    const { container } = await mount(new PosMock());
    expect(container.querySelector('.vendor-burger[data-vendor="burger"]')).not.toBeNull();
    expect(container.querySelectorAll('.vb-rail button')).toHaveLength(3);
    expect(container.querySelector('.vb-order')).not.toBeNull();
    // 품절 상품(새우 버거)은 누를 수 없다.
    expect(container.querySelector<HTMLButtonElement>('[data-item="B003"]')?.disabled).toBe(true);
  });

  it('단품 버거를 담으면 세트 → 음료 → 사이드 업셀이 이어지고, 카드로 결제하면 POS에 주문이 들어간다', async () => {
    const pos = new PosMock();
    const { container, press, title, onOrderComplete } = await mount(pos);
    await press('[data-item="B001"]');
    await press('.vb-pop .vb-yes', '담기');
    expect(title()).toBe('세트로 바꿀까요?');
    await press('.vb-upsell .vb-yes', '세트로 변경');
    expect(title()).toBe('음료도 함께 하시겠어요?');
    await press('.vb-upsell [data-item="D001"]');
    expect(title()).toBe('사이드 메뉴는 어떠세요?');
    await press('.vb-upsell [data-item="S001"]');
    expect(container.querySelector('.vb-upsell')).toBeNull();
    const total = 6500 + 2500 + 2000 + 2500;
    expect(container.querySelector('[data-total]')?.getAttribute('data-total')).toBe(String(total));
    await press('.vb-pay');
    await press('.vb-pop .vb-yes', '카드 결제');
    expect(container.querySelector('[data-order-no]')?.getAttribute('data-order-no')).toBe('B-001');
    expect(pos.orders()).toEqual([
      [
        { code: 'B001', options: { SET: ['COMBO'] }, qty: 1 },
        { code: 'D001', options: { ICE: ['ICE'] }, qty: 1 },
        { code: 'S001', options: { SIZE: ['R'] }, qty: 1 },
      ],
    ]);
    expect(onOrderComplete).toHaveBeenCalledWith({ orderNo: 'B-001', itemCount: 3, total });
  });

  it('업셀을 모두 거절하면 버거만 담긴다. 세트로 담으면 "세트로?"는 건너뛴다', async () => {
    const pos = new PosMock();
    const { container, press, title } = await mount(pos);
    await press('[data-item="B002"]');
    await press('.vb-pop .vb-yes', '담기');
    await press('.vb-upsell button', '단품으로');
    await press('.vb-upsell .vb-skip');
    await press('.vb-upsell .vb-skip');
    expect(container.querySelectorAll('.vb-order li')).toHaveLength(1);
    await press('[data-item="B001"]');
    await press('.vb-pop fieldset button', '세트');
    await press('.vb-pop .vb-yes', '담기');
    expect(title()).toBe('음료도 함께 하시겠어요?');
  });

  it('결제가 거절되면 POS에 주문이 남지 않는다', async () => {
    const pos = new PosMock();
    pos.nextCharge = 'declined';
    const { container, press } = await mount(pos);
    await press('.vb-rail button', '음료');
    await press('[data-item="D003"]');
    await press('.vb-pay');
    await press('.vb-pop .vb-yes', '모바일 결제');
    expect(container.textContent).toContain('승인되지 않았어요');
    expect(pos.orders()).toEqual([]);
  });
});
