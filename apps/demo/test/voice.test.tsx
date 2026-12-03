// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createKeywordLlm } from '@phantom-hal/assistant';
import { cryptoRandom, systemClock } from '@phantom-hal/kiosk-runtime/deps';
import { KioskEngine } from '@phantom-hal/kiosk-runtime/engine';
import { createStore } from '@phantom-hal/kiosk-runtime/stores';
import { App as PhoneApp } from '@phantom-hal/phone/app';
import { PhoneController } from '@phantom-hal/phone/controller';
import { localHistoryStore, memoryStorage } from '@phantom-hal/phone/history';
import rates from '@phantom-hal/phone/rates';
import { createMemoryRelay } from '../src/memoryRelay';

/**
 * [설계서 보완] 폰 페이지(https)의 말로 주문: 보안 컨텍스트에서 브라우저 음성 인식을 쓰고, 없거나 실패하면 글 입력으로 받는다.
 * 폰 앱 화면을 브라우저 안 relay로 실제 키오스크 엔진에 붙여 확인한다.
 */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  const w = window as unknown as Record<string, unknown>;
  delete w.SpeechRecognition;
  delete w.webkitSpeechRecognition;
});

async function settle(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** 가짜 음성 인식: `say`면 그 말을, `fail`이면 오류(권한 없음 등)를 낸다. */
function installRecognition(behavior: { say: string } | 'fail') {
  class FakeRecognition {
    lang = '';
    onresult: ((event: { results: { 0: { 0: { transcript: string } } } }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    start() {
      setTimeout(() => {
        if (behavior === 'fail') this.onerror?.({ error: 'not-allowed' });
        else this.onresult?.({ results: { 0: { 0: { transcript: behavior.say } } } });
      }, 0);
    }
  }
  (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = FakeRecognition;
}

function setSecure(secure: boolean) {
  Object.defineProperty(window, 'isSecureContext', { value: secure, configurable: true });
}

async function mountPhone() {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const relay = createMemoryRelay();
  const store = createStore('cafe');
  const engine = new KioskEngine({ kioskId: 'k1', port: store.port, link: relay.kioskLink('k1'), clock: systemClock, random: cryptoRandom });
  await engine.start();
  const controller = new PhoneController({
    link: relay.phoneLink,
    llm: createKeywordLlm(),
    history: localHistoryStore(memoryStorage()),
    rates,
    clock: systemClock,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<PhoneApp controller={controller} kioskId="k1" qrCode={engine.snapshot().qrCode} />));
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
    engine.stop();
  });
  const press = async (selector: string, text: string) => {
    const element = [...container.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.includes(text));
    if (element === undefined) throw new Error(`없음: ${selector} ${text}`);
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  // 여행자 모드: "담을까요?" 없이 바로 담긴다.
  await press('.phone-start button', '여행자');
  await press('.phone-start button', '시작');
  await settle(50);
  return { engine, container, press };
}

describe('폰 페이지의 말로 주문', () => {
  it('https에서 음성 인식이 되면 말한 것이 키오스크 장바구니에 담긴다', async () => {
    setSecure(true);
    installRecognition({ say: '베이글 하나' });
    const { engine, container, press } = await mountPhone();
    await press('.ui-shell footer button', '말로 주문');
    await settle(100);
    expect(container.querySelector('.voice-input')).toBeNull();
    expect(engine.snapshot().state?.cart.map((line) => line.itemId)).toEqual(['bagel']);
  });

  it('음성 인식이 실패하면(권한 없음 등) 글 입력 칸이 뜬다', async () => {
    setSecure(true);
    installRecognition('fail');
    const { container, press } = await mountPhone();
    await press('.ui-shell footer button', '말로 주문');
    await settle(50);
    expect(container.querySelector('.voice-input input')).not.toBeNull();
  });

  it('음성 인식이 없거나 https가 아니면 바로 글 입력 칸이 뜬다', async () => {
    setSecure(false);
    installRecognition({ say: '베이글 하나' });
    const insecure = await mountPhone();
    await insecure.press('.ui-shell footer button', '말로 주문');
    expect(insecure.container.querySelector('.voice-input input')).not.toBeNull();
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();

    setSecure(true);
    delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    const none = await mountPhone();
    await none.press('.ui-shell footer button', '말로 주문');
    expect(none.container.querySelector('.voice-input input')).not.toBeNull();
  });
});
