// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { JoinMessage } from '@phantom-hal/protocol';
import { KioskEngine } from '../src/engine/engine';
import { createStore } from '../src/stores';
import type { StoreName } from '../src/stores';
import { App, WAKING_DELAY_MS, WAKING_TEXT } from '../src/ui/App';
import { FakeClock, FakeLink, flush, sequenceRandom } from './harness';

/**
 * [설계서 보완] 키오스크 앱 화면: 원래 화면(vendor UI) ↔ 표준 HAL 화면 전환, 폰 배지, 인스펙터, 몸체의 카드 리더기와 영수증.
 */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function settle(): Promise<void> {
  await act(async () => {
    await flush();
  });
}

async function mountApp(options: { store?: StoreName; frame?: boolean; inspector?: boolean } = {}) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const clock = new FakeClock();
  const link = new FakeLink();
  const store = createStore(options.store ?? 'cafe');
  store.cardReader.enabled = options.frame ?? false;
  const engine = new KioskEngine({ kioskId: 'k1', port: store.port, link, clock, random: sequenceRandom() });
  await engine.start();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <App
        engine={engine}
        store={store}
        phoneUrl="http://phone.test"
        kioskId="k1"
        demo={false}
        inspector={options.inspector ?? false}
        frame={options.frame ?? false}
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
  const click = async (selector: string) => {
    const element = $(selector);
    if (element === null) throw new Error(`없음: ${selector}`);
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  const clickText = async (selector: string, text: string) => {
    const element = [...container.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.includes(text));
    if (element === undefined) throw new Error(`없음: ${selector} ${text}`);
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  /** 카페 원래 화면에서 베이글 하나를 담는다. */
  const addBagelOnVendor = async () => {
    await click('[data-item="bagel"]');
    await clickText('.vc-modal.top .vc-next', '장바구니 담기');
    expect(container.querySelectorAll('.vc-chip')).toHaveLength(1);
  };
  const run = async (fn: () => void) => {
    act(fn);
    await settle();
  };
  return { clock, link, store, engine, container, $, click, clickText, addBagelOnVendor, run };
}

const join = (extra: Partial<JoinMessage> = {}): JoinMessage => ({ type: 'join', kioskId: 'k1', mode: 'lowVision', lang: 'en', ...extra });

describe('원래 화면과 빙의 전환', () => {
  it('세션이 없으면 가게의 원래 화면과 폰 배지가 뜨고, HAL 화면은 없다', async () => {
    const { $ } = await mountApp();
    expect($('[data-vendor="cafe"]')).not.toBeNull();
    expect($('.hal-badge')?.textContent).toContain('폰을 대면 내 화면으로');
    expect($('.ui-shell')).toBeNull();
    expect($('.kiosk-screen')?.getAttribute('data-screen')).toBe('vendor');
  });

  it('버거 가게는 버거 가게의 원래 화면(가로형)이 뜬다', async () => {
    const { $ } = await mountApp({ store: 'burger' });
    expect($('[data-vendor="burger"]')).not.toBeNull();
    expect($('.kiosk-screen.orient-landscape')).not.toBeNull();
  });

  it('배지의 쉬운 화면 버튼을 누르면 HAL 화면으로 바뀌고, "처음으로"로 끝나면 원래 화면으로 돌아온다', async () => {
    const { $, click, run, engine } = await mountApp();
    await click('.hal-badge-easy');
    expect($('.hal-layer .ui-shell')).not.toBeNull();
    expect($('[data-vendor]')).toBeNull();
    expect($('.hal-badge')).toBeNull();
    await run(() => engine.endFromKiosk());
    expect($('[data-vendor="cafe"]')).not.toBeNull();
    expect($('.hal-badge')).not.toBeNull();
    expect($('.ui-shell')).toBeNull();
  });

  it('QR 연결은 바로 HAL 화면, 폰의 "그만"으로 원래 화면', async () => {
    const { $, run, engine, link } = await mountApp();
    await run(() => link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode })));
    expect($('.hal-layer .ui-shell')).not.toBeNull();
    expect($('[data-vendor]')).toBeNull();
    await run(() => link.fromPhone('p1', { type: 'end', reason: 'cancelled' }));
    expect($('[data-vendor="cafe"]')).not.toBeNull();
    expect($('.ui-shell')).toBeNull();
  });

  it('NFC 연결은 확인 전에는 원래 화면 위에 확인 화면만 겹치고, 앞사람이 누르면 HAL 화면이 된다', async () => {
    const { $, run, engine, link } = await mountApp();
    await run(() => link.fromPhone('p1', join()));
    expect($('[data-vendor="cafe"]')).not.toBeNull();
    expect($('.pairing-layer .screen-pairing')).not.toBeNull();
    expect($('.hal-badge')).toBeNull();
    await run(() => engine.confirmPairing());
    expect($('.pairing-layer')).toBeNull();
    expect($('.hal-layer .ui-shell')).not.toBeNull();
    expect($('[data-vendor]')).toBeNull();
  });

  it('시간 초과로 끝나도 원래 화면으로 돌아온다', async () => {
    const { $, run, engine, link, clock } = await mountApp();
    await run(() => link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode })));
    await act(async () => {
      await clock.advance(180_000 + 30_000 + 2_000);
    });
    await settle();
    expect($('[data-vendor="cafe"]')).not.toBeNull();
    expect($('.ui-shell')).toBeNull();
  });
});

describe('[설계서 보완] 원래 화면에서 담던 주문은 버리고 한 줄 알린다', () => {
  it('담은 것이 있으면 HAL 화면이 뜰 때 "진행 중이던 주문은 취소됐어요"가 보이고, 끝나고 돌아온 원래 화면은 비어 있다', async () => {
    const { $, run, engine, link, container, addBagelOnVendor } = await mountApp();
    await addBagelOnVendor();
    await run(() => link.fromPhone('p1', join({ mode: 'senior', lang: 'ko', qrCode: engine.snapshot().qrCode })));
    expect($('.hal-layer .hal-notice')?.textContent).toBe('진행 중이던 주문은 취소됐어요');
    // 원래 화면의 장바구니는 HAL로 넘어가지 않는다.
    expect(engine.snapshot().state?.cart).toEqual([]);
    await run(() => engine.endFromKiosk());
    expect($('.hal-notice')).toBeNull();
    expect(container.querySelectorAll('.vc-chip')).toHaveLength(0);
    // 다음 손님: 담은 것이 없으면 안내도 없다.
    await run(() => engine.startEasy());
    expect($('.hal-notice')).toBeNull();
  });

  it('영어 세션이면 영어로, NFC면 확인 화면 뒤 HAL 화면이 뜰 때 보인다', async () => {
    const { $, run, engine, link, addBagelOnVendor } = await mountApp();
    await addBagelOnVendor();
    await run(() => link.fromPhone('p1', join({ mode: 'traveler', lang: 'en' })));
    expect($('.hal-notice')).toBeNull();
    await run(() => engine.confirmPairing());
    expect($('.hal-notice')?.textContent).toBe('Your previous order was cleared');
  });

  it('담은 것이 없으면 안내가 없다', async () => {
    const { $, click } = await mountApp();
    await click('.hal-badge-easy');
    expect($('.hal-layer .ui-shell')).not.toBeNull();
    expect($('.hal-notice')).toBeNull();
  });

  it('가린 화면(폰이 가림을 켠 세션)에는 안내 글도 그리지 않는다', async () => {
    const { $, run, engine, link, addBagelOnVendor } = await mountApp();
    await addBagelOnVendor();
    await run(() => link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode })));
    expect(engine.snapshot().state?.cover).toBe(true);
    expect($('.hal-notice')).toBeNull();
  });
});

describe('[설계서 보완] relay에 못 붙는 동안 배지가 알린다', () => {
  it('붙기 전 1.5초가 지나면 "중계 서버를 깨우는 중… (최대 1분)", 붙으면 사라진다', async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let report: (connected: boolean) => void = () => {};
    const store = createStore('cafe');
    const engine = new KioskEngine({
      kioskId: 'k1',
      port: store.port,
      link: { send: () => {}, onFrame: () => {}, onStatus: (listener) => (report = listener) },
      clock: new FakeClock(),
      random: sequenceRandom(),
    });
    await engine.start();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(
        <App engine={engine} store={store} phoneUrl="https://pages.test/phone/" kioskId="k1" demo={false} inspector={false} frame={false} />,
      ),
    );
    cleanups.push(() => {
      act(() => root.unmount());
      container.remove();
      engine.stop();
    });
    await settle();
    expect(container.querySelector('.hal-badge-waking')).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, WAKING_DELAY_MS + 100));
    });
    expect(container.querySelector('.hal-badge-waking')?.textContent).toBe(WAKING_TEXT);
    expect(WAKING_TEXT).toBe('중계 서버를 깨우는 중… (최대 1분)');
    await act(async () => {
      report(true);
      await flush();
    });
    expect(container.querySelector('.hal-badge-waking')).toBeNull();
  });
});

describe('키오스크 몸체와 인스펙터', () => {
  it('몸체의 카드 리더기를 눌러 HAL 결제를 승인하면 영수증에 주문번호가 찍히고, 주문이 끝나면 원래 화면으로 돌아온다', async () => {
    const { $, click, run, engine, clock } = await mountApp({ frame: true });
    expect($('.kiosk-body .kiosk-nfc')?.textContent).toContain('여기에 폰을 대세요');
    await click('.hal-badge-easy');
    await run(() => engine.kioskIntent({ kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 }));
    await run(() => engine.kioskIntent({ kind: 'checkout' }));
    await run(() => engine.kioskIntent({ kind: 'confirm', stage: 'cart' }));
    await run(() => engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' }));
    expect($('.card-reader.is-waiting')).not.toBeNull();
    await click('.card-reader');
    expect($('.receipt')?.getAttribute('data-order-no')).toBe('C-001');
    await act(async () => {
      await clock.advance(10_000);
    });
    await settle();
    expect($('[data-vendor="cafe"]')).not.toBeNull();
    // 영수증은 몸체에 남는다(종이는 이미 나왔다).
    expect($('.receipt')?.getAttribute('data-order-no')).toBe('C-001');
  });

  it('?frame=0이면 몸체가 없다', async () => {
    const { $ } = await mountApp({ frame: false });
    expect($('.kiosk-body')).toBeNull();
    expect($('.kiosk-screen-box.is-bare')).not.toBeNull();
  });

  it('인스펙터는 H 키로 열고 닫고, 네 층과 기록을 보이며 모드 이름·언어는 보이지 않는다', async () => {
    const { $, run, engine, link } = await mountApp();
    expect($('.hal-inspector')).toBeNull();
    await run(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' })));
    expect($('.hal-inspector')).not.toBeNull();
    const layers = [...document.querySelectorAll('.hal-layers > li')].map((li) => li.getAttribute('data-layer'));
    expect(layers).toEqual(['vendor', 'engine', 'port', 'pos']);
    await run(() => link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode })));
    const text = $('.hal-inspector')?.textContent ?? '';
    expect(text).toContain('join · QR');
    expect(text).toContain('PCT 9/9');
    expect(text).toMatch(/상태 v\d+/);
    for (const word of ['lowVision', 'senior', 'traveler', 'easy', '시각장애', '어르신', '여행자', 'lang']) {
      expect(text.includes(word), word).toBe(false);
    }
    await run(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'H' })));
    expect($('.hal-inspector')).toBeNull();
  });

  it('?inspector=1이면 처음부터 열려 있다', async () => {
    const { $ } = await mountApp({ inspector: true });
    expect($('.hal-inspector')).not.toBeNull();
  });
});
