import { afterEach, describe, expect, it } from 'vitest';
import { createKeywordLlm } from '@phantom-hal/assistant';
import type { SessionMessage } from '@phantom-hal/protocol';
import { cryptoRandom, systemClock } from '@phantom-hal/kiosk-runtime/deps';
import { KioskEngine } from '@phantom-hal/kiosk-runtime/engine';
import { createStore } from '@phantom-hal/kiosk-runtime/stores';
import type { StoreName } from '@phantom-hal/kiosk-runtime/stores';
import { PhoneController } from '@phantom-hal/phone/controller';
import { localHistoryStore, memoryStorage } from '@phantom-hal/phone/history';
import rates from '@phantom-hal/phone/rates';
import type { ToKiosk } from '@phantom-hal/relay/frames';
import { createMemoryRelay } from '../src/memoryRelay';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function waitFor(check: () => boolean, label: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 받은 것을 모으는 폰 쪽 손잡이. */
function phoneSpy() {
  const got: SessionMessage[] = [];
  const events: string[] = [];
  return {
    got,
    events,
    handlers: {
      onOpen: () => events.push('open'),
      onMessage: (message: SessionMessage) => got.push(message),
      onClose: () => events.push('close'),
    },
  };
}

const join = (extra: Record<string, unknown> = {}): SessionMessage =>
  ({ type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko', ...extra }) as SessionMessage;

describe('브라우저 안 relay: apps/relay와 같은 규칙', () => {
  it('폰의 join은 키오스크로 가고, 키오스크가 welcome을 보내기 전에는 intent·end가 가지 않는다', async () => {
    const relay = createMemoryRelay();
    const kiosk = relay.kioskLink('k1');
    const frames: ToKiosk[] = [];
    kiosk.onFrame((frame) => frames.push(frame));
    const spy = phoneSpy();
    const phone = relay.phoneLink('k1', spy.handlers);
    await flush();
    expect(spy.events).toEqual(['open']);
    phone.send({ type: 'intent', baseVersion: 0, action: { kind: 'checkout' } });
    phone.send(join());
    await flush();
    expect(frames).toEqual([{ kind: 'fromPhone', conn: 'p1', message: join() }]);
  });

  it('받아들이지 않은 폰에는 end만 가고, welcome을 받은 폰만 intent를 보낼 수 있다', async () => {
    const relay = createMemoryRelay();
    const kiosk = relay.kioskLink('k1');
    const frames: ToKiosk[] = [];
    kiosk.onFrame((frame) => frames.push(frame));
    const first = phoneSpy();
    const second = phoneSpy();
    const p1 = relay.phoneLink('k1', first.handlers);
    const p2 = relay.phoneLink('k1', second.handlers);
    await flush();
    kiosk.send({ kind: 'toPhone', conn: 'p2', message: { type: 'state', state: {} as never } });
    kiosk.send({ kind: 'toPhone', conn: 'p2', message: { type: 'end', reason: 'busy' } });
    await flush();
    expect(second.got).toEqual([{ type: 'end', reason: 'busy' }]);
    p2.send({ type: 'intent', baseVersion: 0, action: { kind: 'checkout' } });
    p1.send({ type: 'end', reason: 'cancelled' });
    await flush();
    expect(frames).toEqual([]);
  });

  it('키오스크가 폰을 닫으면 폰은 닫히고 키오스크는 phoneClosed를 받는다. 없는 키오스크에 붙으면 바로 닫힌다', async () => {
    const relay = createMemoryRelay();
    const kiosk = relay.kioskLink('k1');
    const frames: ToKiosk[] = [];
    kiosk.onFrame((frame) => frames.push(frame));
    const spy = phoneSpy();
    relay.phoneLink('k1', spy.handlers);
    await flush();
    kiosk.send({ kind: 'closePhone', conn: 'p1' });
    await flush();
    expect(spy.events).toEqual(['open', 'close']);
    expect(frames).toEqual([{ kind: 'phoneClosed', conn: 'p1' }]);
    const lost = phoneSpy();
    relay.phoneLink('nowhere', lost.handlers);
    await flush();
    expect(lost.events).toEqual(['close']);
    expect(() => relay.kioskLink('k1')).toThrow();
  });
});

async function world(name: StoreName) {
  const relay = createMemoryRelay();
  const setup = createStore(name);
  const engine = new KioskEngine({ kioskId: 'k1', port: setup.port, link: relay.kioskLink('k1'), clock: systemClock, random: cryptoRandom });
  await engine.start();
  cleanups.push(() => engine.stop());
  const phone = new PhoneController({
    link: relay.phoneLink,
    llm: createKeywordLlm(),
    history: localHistoryStore(memoryStorage()),
    rates,
    clock: systemClock,
  });
  cleanups.push(() => phone.stop());
  return { engine, phone, setup };
}

describe('체험 페이지의 연결: 키오스크 엔진 + 폰 컨트롤러 + 브라우저 안 relay (LLM 키 없음)', () => {
  it('카페: 폰 대기(QR 코드)로 붙으면 HAL 화면, 글로 쓴 말로 주문이 두 화면에 같이 담기고, 그만이면 원래 화면', async () => {
    const { engine, phone } = await world('cafe');
    await phone.connect({ kioskId: 'k1', qrCode: engine.snapshot().qrCode, mode: 'senior', lang: 'ko' });
    await waitFor(() => phone.snapshot().phase === 'session', 'session');
    expect(engine.snapshot().screen).toBe('hal');
    await phone.voice('따뜻한 아메리카노 큰 거 하나');
    // 어르신 모드는 폰에서 "담을까요?"를 묻는다.
    await waitFor(() => phone.snapshot().confirm !== null, 'confirm');
    phone.confirmYes();
    await waitFor(() => engine.snapshot().state?.cart.length === 1, 'cart');
    expect(engine.snapshot().state?.cart[0]).toMatchObject({ itemId: 'americano', selections: { temp: ['hot'], size: ['l'] } });
    await waitFor(() => phone.snapshot().state?.version === engine.snapshot().state?.version, 'same version');
    expect(phone.snapshot().state).toEqual(engine.snapshot().state);
    phone.stop();
    await waitFor(() => engine.snapshot().screen === 'vendor', 'vendor');
  });

  it('버거: 안내의 예 "클래식 버거 하나"(한국어)와 "one classic burger"(영어)가 담긴다', async () => {
    for (const [lang, text] of [
      ['ko', '클래식 버거 하나'],
      ['en', 'one classic burger'],
    ] as const) {
      const { engine, phone } = await world('burger');
      await phone.connect({ kioskId: 'k1', qrCode: engine.snapshot().qrCode, mode: 'senior', lang });
      await waitFor(() => phone.snapshot().phase === 'session', `${lang} session`);
      await phone.voice(text);
      // 필수 옵션(구성)이 빠졌으므로 되묻는다. 단품을 고른다.
      await waitFor(() => engine.snapshot().state?.assistantPrompt !== null || phone.snapshot().confirm !== null, `${lang} asked`);
      const prompt = engine.snapshot().state?.assistantPrompt;
      if (prompt !== null && prompt !== undefined) phone.choose(prompt.choiceIds[0]!);
      await waitFor(() => phone.snapshot().confirm !== null, `${lang} confirm`);
      phone.confirmYes();
      await waitFor(() => engine.snapshot().state?.cart.length === 1, `${lang} cart`);
      expect(engine.snapshot().state?.cart[0]?.itemId).toBe('B001');
      phone.stop();
      engine.stop();
    }
  });

  it('카페 안내의 영어 예 "two bagels"가 담긴다', async () => {
    const { engine, phone } = await world('cafe');
    await phone.connect({ kioskId: 'k1', qrCode: engine.snapshot().qrCode, mode: 'senior', lang: 'en' });
    await waitFor(() => phone.snapshot().phase === 'session', 'session');
    await phone.voice('two bagels');
    await waitFor(() => phone.snapshot().confirm !== null, 'confirm');
    phone.confirmYes();
    await waitFor(() => engine.snapshot().state?.cart.length === 1, 'cart');
    expect(engine.snapshot().state?.cart[0]).toMatchObject({ itemId: 'bagel', quantity: 2 });
  });
});
