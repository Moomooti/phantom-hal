import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { IntentAction, SessionMessage } from '@phantom-hal/protocol';
import { createClient, createIntent, createJoin, receive } from '@phantom-hal/session-sync';
import type { ClientSession } from '@phantom-hal/session-sync';
import { startEngine } from './harness';

const NUM_RUNS = 300;

const actions: IntentAction[] = [
  { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['r'] }, quantity: 1 },
  { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 2 },
  { kind: 'setQuantity', lineId: 'line-1', quantity: 0 },
  { kind: 'setQuantity', lineId: 'line-1', quantity: 3 },
  { kind: 'checkout' },
  { kind: 'confirm', stage: 'cart' },
  { kind: 'confirm', stage: 'amount', method: 'terminal' },
  { kind: 'confirm', stage: 'amount', method: 'phone' },
  { kind: 'navigate', screen: { categoryId: 'bread', itemId: null } },
  { kind: 'retryPricing' },
  { kind: 'setCover', on: true },
];

type Op =
  | { t: 'phone'; action: IntentAction }
  | { t: 'kiosk'; action: IntentAction }
  | { t: 'time'; ms: number }
  | { t: 'drop' }
  | { t: 'rejoin' }
  | { t: 'confirmPairing' }
  | { t: 'soldOut'; on: boolean }
  | { t: 'outcome'; ok: boolean }
  | { t: 'slowPricing'; on: boolean }
  | { t: 'end' };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...actions).map((action): Op => ({ t: 'phone', action })) },
  { weight: 4, arbitrary: fc.constantFrom(...actions).map((action): Op => ({ t: 'kiosk', action })) },
  { weight: 3, arbitrary: fc.constantFrom(0, 300, 1_000, 6_000, 60_000).map((ms): Op => ({ t: 'time', ms })) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'drop' }) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'rejoin' }) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'confirmPairing' }) },
  { weight: 1, arbitrary: fc.boolean().map((on): Op => ({ t: 'soldOut', on })) },
  { weight: 1, arbitrary: fc.boolean().map((ok): Op => ({ t: 'outcome', ok })) },
  { weight: 1, arbitrary: fc.boolean().map((on): Op => ({ t: 'slowPricing', on })) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'end' }) },
);

describe('키오스크 엔진: 속성 기반 테스트', () => {
  it('무작위 조작(폰·키오스크 입력, 끊김, 시간, 결제, 품절) 뒤에도 폰과 키오스크 화면의 상태가 같고, 끝나면 아무것도 남지 않는다', async () => {
    let completed = 0;
    let ended = 0;
    await fc.assert(
      fc.asyncProperty(fc.boolean(), fc.array(opArb, { maxLength: 25 }), async (viaQr, ops) => {
        const env = await startEngine();
        let phone: ClientSession = createClient();
        let conn = 1;
        let connected = true;
        let delivered = 0;
        const connName = () => `p${conn}`;
        const pump = () => {
          const messages: SessionMessage[] = env.link.toPhone(connName());
          for (const message of messages.slice(delivered)) phone = receive(phone, message);
          delivered = messages.length;
          if (env.link.closed(connName())) connected = false;
        };
        env.link.fromPhone(connName(), createJoin(phone, { kioskId: 'k1', mode: 'traveler', lang: 'en', qrCode: viaQr ? env.engine.snapshot().qrCode : undefined }));
        pump();
        for (const op of ops) {
          switch (op.t) {
            case 'phone': {
              const message = connected ? createIntent(phone, op.action) : null;
              if (message !== null) env.link.fromPhone(connName(), message);
              break;
            }
            case 'kiosk':
              env.engine.kioskIntent(op.action);
              break;
            case 'time':
              await env.clock.advance(op.ms);
              break;
            case 'drop':
              if (connected) env.link.phoneClosed(connName());
              connected = false;
              break;
            case 'rejoin':
              if (!connected && !phone.ended) {
                conn += 1;
                delivered = 0;
                connected = true;
                env.link.fromPhone(connName(), createJoin(phone, { kioskId: 'k1', mode: 'traveler', lang: 'en' }));
              }
              break;
            case 'confirmPairing':
              env.engine.confirmPairing();
              break;
            case 'soldOut':
              env.port.change([{ kind: 'soldOut', itemId: 'bagel', soldOut: op.on }]);
              break;
            case 'outcome':
              env.port.demo.nextOutcome = op.ok ? 'success' : 'declined';
              break;
            case 'slowPricing':
              env.port.demo.priceDelayMs = op.on ? 8_000 : 0;
              break;
            case 'end':
              env.engine.endFromKiosk();
              break;
          }
          if (connected) pump();
        }
        // 마무리: 남은 일(금액, 결제)을 끝내고, 끊긴 폰은 다시 붙는다.
        await env.clock.advance(10_000);
        if (!connected && !phone.ended) {
          conn += 1;
          delivered = 0;
          connected = true;
          env.link.fromPhone(connName(), createJoin(phone, { kioskId: 'k1', mode: 'traveler', lang: 'en' }));
        }
        pump();
        const view = env.engine.snapshot();
        if (env.engine.ownerSession() === null) {
          ended += 1;
          // 끝났으면 키오스크에 지난 세션의 상태, 결제 결과가 없고, 폰도 끝났음을 안다(다시 붙었으면 expired).
          expect(view.state).toBeNull();
          expect(view.paymentResult).toBeNull();
          if (phone.state !== null || !phone.ended) {
            // 한 번도 끝을 받지 못한 폰은 다시 붙어 expired를 받는다.
            conn += 1;
            delivered = 0;
            env.link.fromPhone(connName(), createJoin(phone, { kioskId: 'k1', mode: 'traveler', lang: 'en' }));
            pump();
          }
          expect(phone.ended).toBe(true);
          expect(phone.state).toBeNull();
        } else {
          expect(phone.state).toEqual(view.state);
        }
        env.engine.stop();
        completed += 1;
      }),
      { numRuns: NUM_RUNS },
    );
    expect(completed).toBe(NUM_RUNS);
    expect(ended).toBeGreaterThan(10);
  }, 120_000);
});
