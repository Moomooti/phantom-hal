// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { cryptoRandom, systemClock } from '@phantom-hal/kiosk-runtime/deps';
import { KioskEngine } from '@phantom-hal/kiosk-runtime/engine';
import { createStore } from '@phantom-hal/kiosk-runtime/stores';
import type { StoreName } from '@phantom-hal/kiosk-runtime/stores';
import { Demo, guideLines } from '../src/Demo';
import { createMemoryRelay } from '../src/memoryRelay';

/** [설계서 보완] 체험 페이지: 키오스크 | 폰을 한 화면에, 폰 대기 버튼, 인스펙터, 안내 3줄. */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function settle(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function mountDemo(storeName: StoreName = 'cafe') {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const relay = createMemoryRelay();
  const store = createStore(storeName);
  store.cardReader.enabled = true;
  const engine = new KioskEngine({ kioskId: 'demo', port: store.port, link: relay.kioskLink('demo'), clock: systemClock, random: cryptoRandom });
  await engine.start();
  const changes: StoreName[] = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <Demo
        engine={engine}
        store={store}
        relay={relay}
        kioskId="demo"
        initialInspector={false}
        initialLang="ko"
        onStoreChange={(next) => changes.push(next)}
      />,
    ),
  );
  await settle();
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
    engine.stop();
  });
  const $ = (selector: string) => container.querySelector(selector);
  const press = async (selector: string, text?: string) => {
    const element = [...container.querySelectorAll<HTMLElement>(selector)].find((el) => text === undefined || el.textContent?.includes(text));
    if (element === undefined) throw new Error(`없음: ${selector} ${text ?? ''}`);
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  return { engine, container, $, press, changes };
}

describe('체험 페이지', () => {
  it('위에 가게 선택, 폰 대기, 인스펙터, 안내 3줄이 있고 키오스크(몸체)와 폰이 나란히 있다', async () => {
    const { $, container } = await mountDemo();
    expect($('.demo-bar select')).not.toBeNull();
    expect($('.demo-tap')?.textContent).toContain('폰 대기');
    expect(container.querySelectorAll('.demo-guide li')).toHaveLength(3);
    expect($('.demo-kiosk .kiosk-body [data-vendor="cafe"]')).not.toBeNull();
    expect($('.demo-phone .demo-phone-idle')).not.toBeNull();
    // 폰이 같은 화면에 있으므로 배지에 QR은 없다.
    expect($('.hal-badge-qr')).toBeNull();
    // [설계서 보완] 진짜 폰으로 해 보는 키오스크 페이지(같은 Pages의 kiosk/)로 가는 링크. 지금 가게를 넘긴다.
    const link = $('.demo-real') as HTMLAnchorElement | null;
    expect(link?.textContent).toContain('진짜 폰으로 해 보기 → 키오스크 페이지');
    expect(link?.getAttribute('href')).toBe('./kiosk/?store=cafe');
  });

  it('폰 대기 → 모드·언어 고르고 시작 → 두 화면이 HAL 화면, 폰을 누르면 키오스크도 같이 바뀐다', async () => {
    const { $, press, engine } = await mountDemo();
    await press('.demo-tap');
    expect($('.demo-phone .phone-start')).not.toBeNull();
    await press('.demo-phone .phone-start button', '시작');
    await settle(50);
    expect($('.demo-kiosk .hal-layer .ui-shell')).not.toBeNull();
    expect($('.demo-phone .ui-shell')).not.toBeNull();
    await press('.demo-phone .ui-shell button', '빵');
    await settle(50);
    expect(engine.snapshot().state?.screen.categoryId).toBe('bread');
    expect($('.demo-kiosk .ui-shell .tabs button.selected')?.textContent).toContain('빵');
  });

  it('말로 주문은 글 입력으로 받는다(LLM 키 없이 대체 LLM)', async () => {
    const { $, press, engine, container } = await mountDemo();
    await press('.demo-tap');
    await press('.demo-phone .phone-start button', '여행자');
    await press('.demo-phone .phone-start button', '시작');
    await settle(50);
    await press('.demo-phone .ui-shell footer button', '말로 주문');
    const input = $('.demo-phone .voice-input input') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '베이글 하나');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      container.querySelector('.demo-phone .voice-input')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await settle(100);
    expect(engine.snapshot().state?.cart.map((line) => line.itemId)).toEqual(['bagel']);
  });

  it('인스펙터 버튼으로 키오스크 옆 인스펙터를 열고 닫고, 가게 선택은 바꿀 가게를 알린다', async () => {
    const { $, press, changes, container } = await mountDemo();
    await press('.demo-controls button', '인스펙터');
    expect($('.hal-inspector')).not.toBeNull();
    await press('.demo-controls button', '인스펙터');
    expect($('.hal-inspector')).toBeNull();
    const select = container.querySelector('.demo-bar select') as HTMLSelectElement;
    act(() => {
      select.value = 'burger';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(changes).toEqual(['burger']);
  });

  it('안내는 한국어·영어 모두 3줄이고, 영어 버튼으로 바뀐다', async () => {
    for (const store of ['cafe', 'burger'] as const) {
      expect(guideLines('ko', store)).toHaveLength(3);
      expect(guideLines('en', store)).toHaveLength(3);
    }
    const { press, container } = await mountDemo();
    await press('.demo-lang');
    expect(container.querySelector('.demo-guide li')?.textContent).toContain('Tap phone');
  });
});
