import { afterEach, describe, expect, it } from 'vitest';
import { createKeywordLlm } from '@phantom-hal/assistant';
import { PhoneController } from '@phantom-hal/phone/controller';
import { localHistoryStore, memoryStorage } from '@phantom-hal/phone/history';
import rates from '@phantom-hal/phone/rates';
import { webSocketLink } from '@phantom-hal/phone/wsLink';
import { createRelay } from '@phantom-hal/relay';
import type { Relay } from '@phantom-hal/relay';
import { cryptoRandom, systemClock } from '../src/engine/deps';
import { KioskEngine } from '../src/engine/engine';
import { webSocketRelayLink } from '../src/engine/wsLink';
import { VirtualPort } from '../src/ports/virtual';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function waitFor(check: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 실제 relay(ws) + 키오스크 엔진 + 폰 컨트롤러를 Node에서 붙인다. */
async function world() {
  const relay: Relay = await createRelay({ port: 0, host: '127.0.0.1' });
  cleanups.push(() => relay.close());
  const url = `ws://127.0.0.1:${relay.port}`;
  const port = new VirtualPort({ paymentDelayMs: 50 });
  const link = webSocketRelayLink(url, 'k1');
  cleanups.push(() => link.close());
  const engine = new KioskEngine({ kioskId: 'k1', port, link, clock: systemClock, random: cryptoRandom, config: { doneHoldMs: 200 } });
  await engine.start();
  cleanups.push(() => engine.stop());
  await new Promise((resolve) => setTimeout(resolve, 100)); // 키오스크가 relay에 붙을 때까지
  const storage = memoryStorage();
  const phone = new PhoneController({
    link: webSocketLink(url),
    llm: createKeywordLlm(),
    history: localHistoryStore(storage),
    rates,
    clock: systemClock,
  });
  cleanups.push(() => phone.stop());
  return { engine, port, phone, storage, url };
}

describe('끝에서 끝: relay + 키오스크 + 폰', () => {
  it('QR로 붙어 말로 주문하고, 두 번 확인해 결제하면 두 화면에 주문번호가 뜨고, 끝나면 키오스크에 아무것도 남지 않는다', async () => {
    const { engine, port, phone, storage } = await world();
    await phone.connect({ kioskId: 'k1', qrCode: engine.snapshot().qrCode, mode: 'traveler', lang: 'ko' });
    await waitFor(() => phone.snapshot().phase === 'session', 'session');
    expect(engine.snapshot().state?.pairing.status).toBe('confirmed');

    await phone.voice('베이글 두 개');
    await waitFor(() => engine.snapshot().state?.pricing?.total === 6000, 'priced');
    await waitFor(() => phone.snapshot().state?.pricing?.total === 6000, 'phone priced');
    phone.intent({ kind: 'checkout' });
    await waitFor(() => phone.snapshot().state?.paymentStage === 'confirmCart', 'confirmCart');
    phone.intent({ kind: 'confirm', stage: 'cart' });
    await waitFor(() => phone.snapshot().state?.paymentStage === 'confirmAmount', 'confirmAmount');
    phone.intent({ kind: 'confirm', stage: 'amount', method: 'phone' });
    await waitFor(() => phone.snapshot().paymentResult !== null, 'paid');
    expect(phone.snapshot().paymentResult).toEqual({ type: 'paymentResult', success: true, orderNumber: 'A-001' });
    expect(engine.snapshot().paymentResult).toEqual(phone.snapshot().paymentResult);
    expect(port.orders).toHaveLength(1);
    // 두 화면의 상태가 같다.
    expect(phone.snapshot().state).toEqual(engine.snapshot().state);

    await waitFor(() => phone.snapshot().phase === 'ended', 'ended');
    expect(engine.snapshot().state).toBeNull();
    expect(engine.ownerSession()).toBeNull();
    // 이력은 폰에만.
    expect(storage.data.size).toBe(1);
  });

  it('NFC로 붙으면 키오스크 화면의 확인 버튼을 눌러야 폰의 입력이 반영된다', async () => {
    const { engine, phone } = await world();
    await phone.connect({ kioskId: 'k1', mode: 'senior', lang: 'ko' });
    await waitFor(() => phone.snapshot().phase === 'session', 'session');
    expect(phone.snapshot().state?.pairing).toMatchObject({ status: 'pending' });
    phone.intent({ kind: 'navigate', screen: { categoryId: 'bread', itemId: null } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(engine.snapshot().state?.screen.categoryId).toBeNull();
    engine.confirmPairing();
    await waitFor(() => phone.snapshot().state?.pairing.status === 'confirmed', 'confirmed');
    phone.intent({ kind: 'navigate', screen: { categoryId: 'bread', itemId: null } });
    await waitFor(() => engine.snapshot().state?.screen.categoryId === 'bread', 'navigated');
  });

  it('두 번째 폰은 거부되고, 첫 폰의 "그만"으로 끝난다', async () => {
    const { engine, phone, url } = await world();
    await phone.connect({ kioskId: 'k1', qrCode: engine.snapshot().qrCode, mode: 'traveler', lang: 'en' });
    await waitFor(() => phone.snapshot().phase === 'session', 'session');
    const second = new PhoneController({
      link: webSocketLink(url),
      llm: createKeywordLlm(),
      history: localHistoryStore(memoryStorage()),
      rates,
      clock: systemClock,
    });
    cleanups.push(() => second.stop());
    await second.connect({ kioskId: 'k1', mode: 'senior', lang: 'ko' });
    await waitFor(() => second.snapshot().phase === 'busy', 'busy');
    expect(phone.snapshot().phase).toBe('session');
    phone.stop();
    await waitFor(() => engine.snapshot().state === null, 'ended by phone');
  });
});
