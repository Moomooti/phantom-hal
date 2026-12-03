import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { IntentAction, JoinMessage, Mode, SessionMessage } from '@phantom-hal/protocol';
import { DEFAULT_SESSION_CONFIG } from '@phantom-hal/session-sync';
import { startEngine } from './harness';

/**
 * [설계서 보완] 빙의 전환: 세션이 없으면 가게의 원래 화면(vendor), 연결이 확인되면 표준 HAL 화면(hal),
 * 세션이 끝나면(주문 완료·그만·처음으로·시간 초과) 원래 화면으로 돌아간다. NFC 확인 대기 중에는 `pairing`이다.
 */
const americano: IntentAction = { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 };
const join = (extra: Partial<JoinMessage> = {}): JoinMessage => ({ type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko', ...extra });
const intent = (baseVersion: number, action: IntentAction): SessionMessage => ({ type: 'intent', baseVersion, action });

describe('빙의 전환: 키오스크 화면 모드', () => {
  it('세션이 없으면 원래 화면이다', async () => {
    const { engine } = await startEngine();
    expect(engine.snapshot().screen).toBe('vendor');
  });

  it('QR 연결은 바로 표준 HAL 화면이 된다', async () => {
    const { engine, link } = await startEngine();
    link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode }));
    expect(engine.snapshot().screen).toBe('hal');
  });

  it('NFC 연결은 확인 대기(pairing) 동안 원래 화면 위에 확인 화면만 뜨고, 앞사람이 누르면 HAL 화면이 된다', async () => {
    const { engine, link } = await startEngine();
    link.fromPhone('p1', join());
    expect(engine.snapshot().screen).toBe('pairing');
    // 확인 전 폰의 intent는 버려지고 화면도 바뀌지 않는다.
    link.fromPhone('p1', intent(0, americano));
    expect(engine.snapshot().screen).toBe('pairing');
    engine.confirmPairing();
    expect(engine.snapshot().screen).toBe('hal');
  });

  it('쉬운 화면 버튼은 바로 HAL 화면이다', async () => {
    const { engine } = await startEngine();
    engine.startEasy();
    expect(engine.snapshot().screen).toBe('hal');
  });

  it('키오스크 "처음으로"로 끝나면 원래 화면으로 돌아간다', async () => {
    const { engine } = await startEngine();
    engine.startEasy();
    engine.endFromKiosk();
    expect(engine.snapshot().screen).toBe('vendor');
    expect(engine.snapshot().state).toBeNull();
  });

  it('폰의 "그만"으로 끝나면 원래 화면으로 돌아간다', async () => {
    const { engine, link } = await startEngine();
    link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode }));
    link.fromPhone('p1', { type: 'end', reason: 'cancelled' });
    expect(engine.snapshot().screen).toBe('vendor');
  });

  it('NFC 확인 대기 중 시간 초과로 끝나도 원래 화면으로 돌아간다', async () => {
    const { engine, link, clock } = await startEngine();
    link.fromPhone('p1', join());
    await clock.advance(DEFAULT_SESSION_CONFIG.idleTimeoutMs + DEFAULT_SESSION_CONFIG.promptWaitMs + 2_000);
    expect(engine.snapshot().screen).toBe('vendor');
  });

  it('주문이 끝나면(주문번호를 보여 준 뒤) 원래 화면으로 돌아간다', async () => {
    const { engine, clock } = await startEngine();
    engine.startEasy();
    engine.kioskIntent(americano);
    await clock.advance(0);
    engine.kioskIntent({ kind: 'checkout' });
    engine.kioskIntent({ kind: 'confirm', stage: 'cart' });
    engine.kioskIntent({ kind: 'confirm', stage: 'amount', method: 'terminal' });
    await clock.advance(1_000);
    expect(engine.snapshot().paymentResult?.success).toBe(true);
    expect(engine.snapshot().screen).toBe('hal');
    await clock.advance(10_000);
    expect(engine.snapshot().screen).toBe('vendor');
  });
});

describe('HAL 인스펙터 기록', () => {
  it('join, intent 종류, state 버전, priceCart 합계, paymentResult, end를 순서대로 남긴다', async () => {
    const { engine, link, clock } = await startEngine();
    link.fromPhone('p1', join({ qrCode: engine.snapshot().qrCode }));
    link.fromPhone('p1', intent(engine.snapshot().state!.version, americano));
    await clock.advance(0);
    const v = () => engine.snapshot().state!.version;
    link.fromPhone('p1', intent(v(), { kind: 'checkout' }));
    link.fromPhone('p1', intent(v(), { kind: 'confirm', stage: 'cart' }));
    link.fromPhone('p1', intent(v(), { kind: 'confirm', stage: 'amount', method: 'terminal' }));
    await clock.advance(1_000);
    const log = engine.snapshot().log;
    const events = log.map((entry) => entry.event);
    expect(events[0]).toBe('join');
    expect(log[0]).toMatchObject({ via: 'qr' });
    expect(log).toContainEqual(expect.objectContaining({ event: 'intent', from: 'phone', kind: 'addItem' }));
    expect(log).toContainEqual(expect.objectContaining({ event: 'priceCart', total: expect.any(Number) }));
    expect(log.at(-2)).toMatchObject({ event: 'paymentResult', success: true, orderNumber: expect.any(String) });
    expect(log.at(-1)).toMatchObject({ event: 'state' });
    // 상태 버전은 오르기만 하고 같은 버전을 두 번 쓰지 않는다.
    const versions = log.flatMap((entry) => (entry.event === 'state' ? [entry.version] : []));
    expect(versions).toEqual([...new Set(versions)].sort((a, b) => a - b));
    await clock.advance(10_000);
    expect(engine.snapshot().log.at(-1)).toMatchObject({ event: 'end', reason: 'completed' });
    // 세션이 끝나면 기록의 주문번호(결제 결과)는 지운다.
    expect(engine.snapshot().log.find((entry) => entry.event === 'paymentResult')).not.toHaveProperty('orderNumber');
  });

  it('속성: 어떤 모드·언어·연결 방식으로 무엇을 해도 기록에 모드 이름, 언어, 4자리 코드, 재접속 토큰, 상품 id가 없다', async () => {
    const modes: Mode[] = ['senior', 'lowVision', 'traveler'];
    const actions: IntentAction[] = [
      americano,
      { kind: 'navigate', screen: { categoryId: 'coffee', itemId: null } },
      { kind: 'setCover', on: true },
      { kind: 'setOrderType', orderType: 'takeout' },
      { kind: 'checkout' },
      { kind: 'confirm', stage: 'cart' },
    ];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...modes),
        fc.constantFrom('ko', 'en', 'ja'),
        fc.boolean(),
        fc.array(fc.nat({ max: actions.length - 1 }), { maxLength: 8 }),
        async (mode, lang, viaQr, picks) => {
          const { engine, link, clock } = await startEngine();
          link.fromPhone('p1', join({ mode, lang, ...(viaQr ? { qrCode: engine.snapshot().qrCode } : {}) }));
          engine.confirmPairing();
          for (const pick of picks) {
            link.fromPhone('p1', intent(engine.snapshot().state!.version, actions[pick]!));
            await clock.advance(0);
          }
          engine.endFromKiosk();
          // 쉬운 화면(폰 없음)도 한 번 연다.
          engine.startEasy();
          engine.endFromKiosk();
          const text = JSON.stringify(engine.snapshot().log);
          for (const word of ['senior', 'lowVision', 'traveler', 'easy', 'mode', 'lang', '0042', 'token-', 'americano', 'coffee']) {
            expect(text).not.toContain(word);
          }
          expect(text).not.toMatch(new RegExp(`"${lang}"`));
          engine.stop();
        },
      ),
      { numRuns: 300 },
    );
  });
});
