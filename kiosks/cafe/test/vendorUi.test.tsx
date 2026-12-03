// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CafePos, CafeVendorUi } from '../src/index';

/** [설계서 보완] 하루카페의 원래 화면: 폰 없이 이 화면만으로 주문과 가상 결제가 끝까지 된다. */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

async function mount(pos: CafePos, onOrderComplete = vi.fn()) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<CafeVendorUi pos={pos} onOrderComplete={onOrderComplete} />));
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
  return { container, press, onOrderComplete };
}

const instantPos = () => new CafePos({ chargeDelayMs: 0, wait: async () => {} });

describe('하루카페 원래 화면', () => {
  it('세로형, 프로모션 배너, 분류 탭 9개', async () => {
    const { container } = await mount(instantPos());
    expect(container.querySelector('.vendor-cafe[data-vendor="cafe"]')).not.toBeNull();
    expect(container.querySelector('.vc-banner')).not.toBeNull();
    expect(container.querySelectorAll('.vc-tabs button')).toHaveLength(9);
  });

  it('옵션 팝업이 단계마다 겹쳐 뜨고, 담아서 카드로 결제하면 POS에 주문이 들어간다', async () => {
    const pos = instantPos();
    const { container, press, onOrderComplete } = await mount(pos);
    await press('[data-item="americano"]');
    expect(container.querySelectorAll('.vc-modal')).toHaveLength(1);
    await press('.vc-modal.top .vc-options button', '따뜻');
    // 하나만 고르는 그룹은 고르면 다음 팝업이 위에 겹친다.
    expect(container.querySelectorAll('.vc-modal')).toHaveLength(2);
    expect(container.querySelectorAll('.vc-modal.under')).toHaveLength(1);
    await press('.vc-modal.top .vc-options button', '+500');
    expect(container.querySelectorAll('.vc-modal')).toHaveLength(3);
    await press('.vc-modal.top .vc-next', '장바구니 담기');
    expect(container.querySelector('.vc-modal')).toBeNull();
    expect(container.querySelector('.vc-cart-sum strong')?.textContent).toBe('5,000원');
    await press('.vc-pay');
    await press('.vc-modal.top .vc-options button', '신용카드');
    expect(container.querySelector('[data-order-no]')?.getAttribute('data-order-no')).toBe('C-001');
    expect(pos.orders()).toEqual([
      { orderNo: 'C-001', lines: [{ sku: 'americano', options: { temp: ['hot'], size: ['l'] }, qty: 1 }], takeout: false },
    ]);
    expect(onOrderComplete).toHaveBeenCalledWith({ orderNo: 'C-001', itemCount: 1, total: 5000 });
  });

  it('결제가 거절되면 POS에 주문이 남지 않는다', async () => {
    const pos = instantPos();
    pos.demo.nextCharge = 'declined';
    const { container, press } = await mount(pos);
    await press('[data-item="bagel"]');
    await press('.vc-modal.top .vc-next', '장바구니 담기');
    await press('.vc-pay');
    await press('.vc-modal.top .vc-options button', '간편결제');
    expect(container.textContent).toContain('승인이 거절');
    expect(pos.orders()).toEqual([]);
  });

  it('카드 리더기가 켜져 있으면 리더기를 눌러야 결제된다', async () => {
    // 리더기의 60초 제한 시간은 이 테스트 안에서 오지 않는다.
    const pos = new CafePos({ chargeDelayMs: 0, wait: () => new Promise<void>(() => {}) });
    pos.cardReader.enabled = true;
    const { press } = await mount(pos);
    await press('[data-item="bagel"]');
    await press('.vc-modal.top .vc-next', '장바구니 담기');
    await press('.vc-pay');
    await press('.vc-modal.top .vc-options button', '신용카드');
    expect(pos.cardReader.waiting).toBe(true);
    expect(pos.orders()).toEqual([]);
    act(() => {
      pos.cardReader.tap();
    });
    await settle();
    expect(pos.orders()).toHaveLength(1);
  });

  it('POS에서 품절되면 원래 화면에서도 고를 수 없다', async () => {
    const pos = instantPos();
    const { container } = await mount(pos);
    act(() => pos.setSoldOut('latte', true));
    await settle();
    expect(container.querySelector<HTMLButtonElement>('[data-item="latte"]')?.disabled).toBe(true);
  });
});
