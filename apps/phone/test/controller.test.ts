import { describe, expect, it } from 'vitest';
import { createScriptedLlm } from '@phantom-hal/assistant';
import { HISTORY_KEY } from '../src/history';
import { setup } from './harness';

async function connected(mode: 'senior' | 'lowVision' | 'traveler' = 'traveler', lang: 'ko' | 'en' = 'ko') {
  const env = setup();
  await env.phone.connect({ kioskId: 'k1', qrCode: 'q', mode, lang });
  await env.clock.advance(0);
  return env;
}

describe('연결', () => {
  it('QR 주소의 코드와 고른 모드·언어로 join을 보내고 welcome을 받아 세션 화면이 된다', async () => {
    const { phone, kiosk } = await connected('senior');
    expect(kiosk.received[0]).toEqual({ type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko', qrCode: 'q' });
    expect(phone.snapshot().phase).toBe('session');
    expect(phone.snapshot().menu?.store.name).toBe('하루카페');
  });

  it('끊기면 1초 뒤 다시 붙어 토큰과 마지막 버전으로 join한다', async () => {
    const { phone, kiosk, clock } = await connected();
    kiosk.close?.();
    await clock.advance(1_000);
    expect(kiosk.received.at(-1)).toMatchObject({ type: 'join', reconnectToken: 'tok', lastVersion: 0 });
    expect(phone.snapshot().phase).toBe('session');
  });

  it('"그만"은 end(cancelled)를 보내고 첫 화면으로 간다. 다시 붙지 않는다', async () => {
    const { phone, kiosk, clock } = await connected();
    phone.stop();
    expect(kiosk.received.at(-1)).toEqual({ type: 'end', reason: 'cancelled' });
    expect(phone.snapshot()).toMatchObject({ phase: 'start', state: null });
    await clock.advance(5_000);
    expect(kiosk.received.filter((message) => message.type === 'join')).toHaveLength(1);
  });

  it('busy를 받으면 "다른 손님이 쓰는 중", expired면 첫 화면', async () => {
    const busy = await connected();
    busy.kiosk.deliver?.({ type: 'end', reason: 'busy' });
    expect(busy.phone.snapshot()).toMatchObject({ phase: 'busy', notice: 'busy' });
    const expired = await connected();
    expired.kiosk.deliver?.({ type: 'end', reason: 'expired' });
    expect(expired.phone.snapshot()).toMatchObject({ phase: 'start', notice: null });
  });
});

describe('말로 주문', () => {
  it('여행자 모드: 준비된 것은 바로 담는다', async () => {
    const { phone, kiosk, clock } = await connected('traveler');
    await phone.voice('베이글 두 개');
    await clock.advance(0);
    expect(kiosk.owner?.state.cart).toEqual([{ lineId: 'line-1', itemId: 'bagel', selections: {}, quantity: 2 }]);
  });

  it('어르신 모드: "담을까요?"를 폰에서 묻고, 예면 담고 아니요면 담지 않는다', async () => {
    const { phone, kiosk, clock } = await connected('senior');
    await phone.voice('베이글');
    expect(phone.snapshot().confirm).toEqual([{ kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 1 }]);
    expect(kiosk.owner?.state.cart).toEqual([]);
    phone.confirmYes();
    await clock.advance(0);
    expect(kiosk.owner?.state.cart).toHaveLength(1);
    await phone.voice('베이글');
    phone.confirmNo();
    await clock.advance(0);
    expect(kiosk.owner?.state.cart).toHaveLength(1);
  });

  it('모호하면 후보를 두 화면의 물음으로 보이고, 폰에서 고르면 담고 물음을 지운다', async () => {
    const { phone, kiosk, clock } = await connected('traveler');
    await phone.voice('빵');
    await clock.advance(0);
    expect(kiosk.owner?.state.assistantPrompt).toMatchObject({ kind: 'choices', text: '어느 것으로 할까요?', choiceIds: ['bagel', 'ciabatta'] });
    phone.choose('ciabatta');
    await clock.advance(2_000);
    expect(kiosk.owner?.state.assistantPrompt).toBeNull();
    expect(kiosk.owner?.state.cart.map((line) => line.itemId)).toEqual(['ciabatta']);
  });

  it('키오스크 화면에서 보기를 고르면 키오스크가 담고, 폰은 그 물음이 풀린 것으로 보고 다음으로 간다', async () => {
    const env = setup(
      createScriptedLlm({ order: { items: [{ candidates: ['bagel', 'ciabatta'], quantity: 2 }, { candidates: ['americano'] }] } }),
    );
    const { phone, kiosk, clock } = env;
    await phone.connect({ kioskId: 'k1', qrCode: 'q', mode: 'traveler', lang: 'ko' });
    await clock.advance(0);
    await phone.voice('빵 두 개랑 아메리카노');
    await clock.advance(2_000);
    // 첫 물음: 빵 후보. 키오스크 화면에서 베이글을 고른다.
    expect(kiosk.owner?.state.assistantPrompt).toMatchObject({ kind: 'choices', choiceIds: ['bagel', 'ciabatta'] });
    kiosk.kioskChoose('bagel');
    await clock.advance(2_000);
    // 다음 물음: 아메리카노 온도. 폰이 이어서 보인다.
    expect(kiosk.owner?.state.cart.map((line) => [line.itemId, line.quantity])).toEqual([['bagel', 2]]);
    expect(kiosk.owner?.state.assistantPrompt).toMatchObject({ kind: 'ask', choiceIds: ['hot', 'iced'] });
    kiosk.kioskChoose('iced');
    await clock.advance(2_000);
    expect(kiosk.owner?.state.cart.map((line) => line.itemId)).toEqual(['bagel', 'americano']);
    expect(kiosk.owner?.state.assistantPrompt).toBeNull();
  });

  it('필수 옵션이 빠지면 되묻고, 말로 답해도 된다', async () => {
    const { phone, kiosk, clock } = await connected('traveler');
    await phone.voice('아메리카노');
    await clock.advance(0);
    expect(kiosk.owner?.state.assistantPrompt).toMatchObject({ kind: 'ask', choiceIds: ['hot', 'iced'] });
    await phone.voice('차갑게요');
    await clock.advance(2_000);
    expect(kiosk.owner?.state.cart).toEqual([{ lineId: 'line-1', itemId: 'americano', selections: { temp: ['iced'] }, quantity: 1 }]);
    expect(kiosk.owner?.state.assistantPrompt).toBeNull();
  });

  it('알아듣지 못하면 폰에만 안내하고 키오스크에는 아무것도 보내지 않는다', async () => {
    const { phone, kiosk, clock } = await connected();
    const before = kiosk.received.length;
    await phone.voice('피자');
    await clock.advance(0);
    expect(phone.snapshot().notice).toBe('notUnderstood');
    expect(kiosk.received.length).toBe(before);
  });
});

describe('이력과 표시', () => {
  it('결제에 성공하면 장바구니를 폰 localStorage에 남기고, "저번과 같은 걸로"로 다시 담는다', async () => {
    const first = await connected('traveler');
    await first.phone.voice('베이글 두 개');
    await first.clock.advance(0);
    first.kiosk.pay(true);
    await first.clock.advance(0);
    const saved = JSON.parse(first.storage.data.get(HISTORY_KEY) ?? '[]') as unknown[];
    expect(saved).toEqual([{ storeKey: 'k1', at: 0, lines: [{ itemId: 'bagel', selections: {}, quantity: 2 }] }]);
    expect(JSON.stringify(saved)).not.toContain('line-1');

    // 같은 폰 저장소로 다음 세션
    const { PhoneController } = await import('../src/controller');
    const { localHistoryStore } = await import('../src/history');
    const next = setup();
    const phone = new PhoneController({
      link: next.kiosk.link,
      llm: (await import('@phantom-hal/assistant')).createKeywordLlm(),
      history: localHistoryStore(first.storage),
      rates: (await import('../src/rates.json')).default,
      clock: next.clock,
    });
    await phone.connect({ kioskId: 'k1', mode: 'traveler', lang: 'ko' });
    await next.clock.advance(0);
    await phone.voice('저번과 같은 걸로');
    await next.clock.advance(0);
    expect(next.kiosk.owner?.state.cart.map((line) => [line.itemId, line.quantity])).toEqual([['bagel', 2]]);
  });

  it('여행자 + en이면 가격 환산 병기 함수가 있고, 어르신 모드에는 없다', async () => {
    const traveler = await connected('traveler', 'en');
    expect(traveler.phone.snapshot().convertPrice?.(5000)).toBe('about $3.60');
    const senior = await connected('senior', 'ko');
    expect(senior.phone.snapshot().convertPrice).toBeUndefined();
  });

  it('여러 개를 담을 때 하나씩 보내 지난 버전으로 버려지지 않는다', async () => {
    const { phone, kiosk, clock } = await connected('traveler');
    await phone.voice('베이글 치아바타');
    await clock.advance(0);
    expect(kiosk.owner?.state.cart.map((line) => line.itemId)).toEqual(['bagel', 'ciabatta']);
  });
});
