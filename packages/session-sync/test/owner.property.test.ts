import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { IntentAction } from '@phantom-hal/protocol';
import { confirmPairing, endSession, receiveIntent, tick } from '../src/index';
import type { OwnerSession } from '../src/index';
import {
  calmStepsArb,
  intentStepArb,
  openVia,
  payFlowPrefix,
  stepsArb,
  validAddArb,
  viaArb,
} from './arbitraries';
import { addAmericano, intentOf, must, nfcInit, qrInit, welcomeFor } from './fixtures';
import { deepFreeze } from './helpers';
import { checkProperty } from './property';
import {
  checkAll,
  checkEnded,
  checkOutbound,
  checkPairing,
  checkPayment,
  checkPricing,
  checkVersion,
  execute,
  run,
} from './runner';
import type { Step, Trace } from './runner';
import { openSession } from '../src/index';

const stateMessage = (session: OwnerSession) => ({ type: 'state' as const, state: session.state });
const lastSession = (traces: Trace[]): OwnerSession | null => traces[traces.length - 1]?.result.session ?? null;

describe('주인: 속성 기반 테스트', () => {
  it('S1. version은 줄지 않고, 반영하면 정확히 1 오르고, 버리면 그대로다(묻기를 끝낼 때만 예외)', () => {
    let accepted = 0;
    let discarded = 0;
    checkProperty(fc.record({ via: viaArb, steps: stepsArb }), ({ via, steps }) => {
      const traces = run(openVia(via), steps);
      checkVersion(traces);
      for (const { result, before } of traces) {
        if (before === null) continue;
        if (result.discarded === undefined) accepted += 1;
        else discarded += 1;
      }
    });
    expect(accepted).toBeGreaterThan(0);
    expect(discarded).toBeGreaterThan(0);
  });

  it('S2. 지난 버전 기준 intent는 폐기되고, 상태가 안 바뀌며, 보낸 쪽에만 최신 state가 간다', () => {
    checkProperty(
      fc.record({
        steps: calmStepsArb,
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
        staleBy: fc.integer({ min: 1, max: 5 }),
      }),
      ({ steps, from, staleBy }) => {
        const session = lastSession(run(openVia('qr'), steps)) ?? openVia('qr');
        fc.pre(from === 'kiosk' || session.phone === 'connected');
        const result = receiveIntent(
          session,
          intentOf(session, addAmericano, session.state.version - staleBy),
          from,
          1_000_000,
        );
        expect(result.discarded).toBe('stale');
        expect(must(result.session).state).toEqual(session.state);
        expect(result.outbound).toEqual([{ to: from, message: stateMessage(session) }]);
      },
    );
  });

  it('S3. 두 화면이 같은 버전 기준으로 같은 담기를 동시에 보내면 한 번만 담긴다', () => {
    checkProperty(
      fc.record({
        steps: calmStepsArb,
        action: validAddArb,
        phoneFirst: fc.boolean(),
      }),
      ({ steps, action, phoneFirst }) => {
        const session = lastSession(run(openVia('qr'), steps)) ?? openVia('qr');
        fc.pre(session.phone === 'connected');
        const base = session.state.version;
        const [first, second] = phoneFirst ? (['phone', 'kiosk'] as const) : (['kiosk', 'phone'] as const);

        const one = receiveIntent(session, { type: 'intent', baseVersion: base, action }, first, 1_000_000);
        fc.pre(one.discarded === undefined); // 첫 담기가 반영된 경우만 본다(결제 중이거나 품절이면 건너뜀)
        const afterOne = must(one.session);
        expect(afterOne.state.cart).toHaveLength(session.state.cart.length + 1);

        const two = receiveIntent(afterOne, { type: 'intent', baseVersion: base, action }, second, 1_000_001);
        expect(two.discarded).toBe('stale');
        expect(must(two.session).state.cart).toHaveLength(session.state.cart.length + 1);
        expect(must(two.session).state.version).toBe(afterOne.state.version);
      },
    );
  });

  it('S4. 단계가 맞지 않는 confirm은 상태를 바꾸지 않는다', () => {
    checkProperty(
      fc.record({
        steps: calmStepsArb,
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
        stage: fc.constantFrom('cart' as const, 'amount' as const),
      }),
      ({ steps, from, stage }) => {
        const session = lastSession(run(openVia('qr'), steps)) ?? openVia('qr');
        fc.pre(from === 'kiosk' || session.phone === 'connected');
        const current = session.state.paymentStage;
        fc.pre(stage === 'cart' ? current !== 'confirmCart' : current !== 'confirmAmount');

        const result = receiveIntent(session, intentOf(session, stage === 'cart' ? { kind: 'confirm', stage: 'cart' } : { kind: 'confirm', stage: 'amount', method: 'terminal' }), from, 1_000_000);
        expect(result.discarded).toBe('stageMismatch');
        expect(must(result.session).state).toEqual(session.state);
        expect(result.outbound).toEqual([]);
      },
    );
  });

  it('S5. paying은 checkout → confirm(cart) → confirm(amount)를 거쳐서만 되고, done은 paying에서 성공 결과를 받아야만 된다', () => {
    let entered = 0;
    let done = 0;
    let failed = 0;
    let retried = 0;

    // 무작위 시나리오
    checkProperty(fc.record({ via: viaArb, steps: stepsArb }), ({ via, steps }) => {
      checkPayment(run(openVia(via), steps));
    });

    // 안내된 앞부분(결제 단계까지 감) 뒤에 무작위 단계를 붙인다.
    checkProperty(
      fc.record({
        via: viaArb,
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
        add: validAddArb,
        tail: stepsArb,
      }),
      ({ via, from, add, tail }) => {
        const sender = via === 'kiosk' ? 'kiosk' : from; // 쉬운 화면에는 폰이 없다
        const prefix = payFlowPrefix(via, sender, add);
        const traces = run(openVia(via), [...prefix, ...tail]);

        // 앞부분은 모두 반영되어 마지막에 paying에 들어간다.
        const last = traces[prefix.length - 1]!;
        expect(last.result.discarded).toBeUndefined();
        expect(last.result.enteredPaying).toBe(true);
        expect(must(last.result.session).state.paymentStage).toBe('paying');

        checkPayment(traces);
        for (const { before, result } of traces) {
          if (before?.state.paymentStage !== 'paying') continue;
          if (result.session?.state.paymentStage === 'done') done += 1;
          if (result.session?.state.paymentStage === 'failed') failed += 1;
        }
        for (const { before, result } of traces) {
          // 실패 뒤 checkout은 재시도다: confirmAmount로 돌아가고 장바구니는 그대로다.
          if (before?.state.paymentStage === 'failed' && result.session?.state.paymentStage === 'confirmAmount') {
            retried += 1;
            expect(result.session.state.cart).toEqual(before.state.cart);
          }
        }
        entered += traces.filter((trace) => trace.result.enteredPaying === true).length;
      },
    );
    expect(entered).toBeGreaterThan(0);
    expect(done).toBeGreaterThan(0);
    expect(failed).toBeGreaterThan(0);
    expect(retried).toBeGreaterThan(0);
  });

  it('S6. 확인 대기 중에는 폰과 키오스크 화면 어느 쪽의 intent든 상태를 바꾸지 않고, 확인된 뒤에는 반영된다', () => {
    checkProperty(
      fc.record({
        intents: fc.array(intentStepArb, { minLength: 1, maxLength: 20 }),
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
        screen: fc.constantFrom('coffee', 'bread'),
      }),
      ({ intents, from, screen }) => {
        const initial = openVia('nfc');
        const traces = run(initial, intents);
        checkPairing(traces);
        for (const { result } of traces) {
          expect(result.discarded).toBe('pairingPending');
          expect(result.outbound).toEqual([]);
          expect(must(result.session).state).toEqual(initial.state);
        }

        const confirmed = must(confirmPairing(must(lastSession(traces)), 500_000).session);
        const action: IntentAction = { kind: 'navigate', screen: { categoryId: screen, itemId: null } };
        const next = receiveIntent(confirmed, intentOf(confirmed, action), from, 500_001);
        expect(next.discarded).toBeUndefined();
        expect(must(next.session).state.screen.categoryId).toBe(screen);
      },
    );
  });

  it('S7·S8. 폰은 토큰이 맞을 때만 다시 붙고(전체 state 수신), 그 밖의 join은 거부된다. 끊긴 동안에도 키오스크 화면은 쓸 수 있다', () => {
    let reconnects = 0;
    let rejects = 0;
    checkProperty(fc.record({ via: viaArb, steps: calmStepsArb }), ({ via, steps }) => {
      const traces = run(openVia(via), steps);
      checkOutbound(traces);
      for (const { step, before, result } of traces) {
        if (before === null) continue;
        if (step.t === 'phoneJoin') {
          const sameToken = step.token === 'right' && before.reconnectToken !== null;
          if (sameToken) {
            reconnects += 1;
            expect(must(result.session).phone).toBe('connected');
            expect(must(result.session).state).toEqual(before.state);
            expect(result.outbound).toEqual([{ to: 'phone', message: welcomeFor(must(result.session)) }]);
          } else {
            rejects += 1;
            expect(result.discarded).toBe('busy');
            expect(result.session).toEqual(before);
            expect(result.outbound).toEqual([{ to: 'joiner', message: { type: 'end', reason: 'busy' } }]);
          }
        }
        if (step.t === 'intent' && step.from === 'phone' && before.phone !== 'connected') {
          expect(result.discarded).toBe('notConnected');
        }
      }
    });
    expect(reconnects).toBeGreaterThan(0);
    expect(rejects).toBeGreaterThan(0);
  });

  it('S11. 활동 없이 제한 시간이 지나면 묻고, 답이 없으면 end(timeout)을 보낸다', () => {
    checkProperty(
      fc.record({
        idle: fc.integer({ min: 1, max: 600_000 }),
        wait: fc.integer({ min: 1, max: 120_000 }),
        late1: fc.integer({ min: 0, max: 5_000 }),
        late2: fc.integer({ min: 0, max: 5_000 }),
      }),
      ({ idle, wait, late1, late2 }) => {
        const session = openSession(qrInit({ config: { idleTimeoutMs: idle, promptWaitMs: wait } }), 0).session;

        // 제한 시간 전에는 아무 일도 없다.
        const early = tick(session, idle - 1);
        expect(early.session).toBe(session);
        expect(early.outbound).toEqual([]);

        // 제한 시간이 지나면 묻는다. 마감 시각은 묻은 시각 + 기다리는 시간이다.
        const askedAt = idle + late1;
        const asked = tick(session, askedAt);
        const asking = must(asked.session);
        expect(asking.state.idlePrompt).toEqual({ deadlineAt: askedAt + wait });
        expect(asking.state.version).toBe(1);
        expect(asked.outbound).toEqual([{ to: 'both', message: stateMessage(asking) }]);

        // 마감 전에는 다시 묻거나 끊지 않는다.
        const waiting = tick(asking, askedAt + wait - 1);
        expect(waiting.session).toBe(asking);
        expect(waiting.outbound).toEqual([]);

        // 마감이 지나면 end(timeout)을 보내고 세션을 버린다.
        const ended = tick(asking, askedAt + wait + late2);
        expect(ended.session).toBeNull();
        expect(ended.outbound).toEqual([{ to: 'both', message: { type: 'end', reason: 'timeout' } }]);
      },
    );

    // 묻는 중에 온 intent는 (반영되든 버려지든) 답이다. 묻기가 끝나고 타이머가 새로 시작한다.
    checkProperty(
      fc.record({
        idle: fc.integer({ min: 2, max: 600_000 }),
        wait: fc.integer({ min: 2, max: 120_000 }),
        answerAfter: fc.nat(),
        accepted: fc.boolean(),
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
      }),
      ({ idle, wait, answerAfter, accepted, from }) => {
        const session = openSession(qrInit({ config: { idleTimeoutMs: idle, promptWaitMs: wait } }), 0).session;
        const asking = must(tick(session, idle).session);
        const answerAt = idle + (answerAfter % wait); // 마감(idle + wait) 전
        const action: IntentAction = accepted ? addAmericano : { kind: 'checkout' }; // 빈 장바구니의 checkout은 버려진다

        const result = receiveIntent(asking, intentOf(asking, action), from, answerAt);
        expect(result.discarded === undefined).toBe(accepted);
        const answered = must(result.session);
        expect(answered.state.idlePrompt).toBeNull();
        expect(answered.state.version).toBe(asking.state.version + 1);
        expect(result.outbound).toEqual([{ to: 'both', message: stateMessage(answered) }]);

        // 마감 시각이 지나도 끊기지 않고, 마지막 활동에서 idle이 지나야 다시 묻는다.
        expect(tick(answered, idle + wait + 1).session).not.toBeNull();
        expect(tick(answered, answerAt + idle - 1).outbound).toEqual([]);
        expect(must(tick(answered, answerAt + idle).session).state.idlePrompt).toEqual({
          deadlineAt: answerAt + idle + wait,
        });
      },
    );

    // 제한 시간보다 짧은 간격으로 활동이 이어지면 계속 묻지 않는다. 시간은 마지막 활동부터 센다.
    checkProperty(
      fc.record({
        idle: fc.integer({ min: 2, max: 100_000 }),
        gaps: fc.array(fc.nat(), { minLength: 1, maxLength: 10 }),
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
      }),
      ({ idle, gaps, from }) => {
        let session = openSession(qrInit({ config: { idleTimeoutMs: idle } }), 0).session;
        let now = 0;
        for (const gap of gaps) {
          now += 1 + (gap % (idle - 1)); // 1 ~ idle-1
          expect(tick(session, now).outbound).toEqual([]); // 아직 묻지 않는다
          const action: IntentAction = { kind: 'navigate', screen: { categoryId: null, itemId: null } };
          session = must(receiveIntent(session, intentOf(session, action), from, now).session);
        }
        expect(tick(session, now + idle - 1).outbound).toEqual([]);
        expect(must(tick(session, now + idle).session).state.idlePrompt).not.toBeNull();
      },
    );

    // 확인 대기 중에 버려진 intent는 활동이 아니다. 아무리 보내도 처음 연 시각부터 센다.
    checkProperty(
      fc.record({
        idle: fc.integer({ min: 2, max: 100_000 }),
        wait: fc.integer({ min: 1, max: 60_000 }),
        times: fc.array(fc.nat(), { minLength: 1, maxLength: 10 }),
        senders: fc.array(fc.constantFrom('phone' as const, 'kiosk' as const), { minLength: 10, maxLength: 10 }),
        action: validAddArb,
      }),
      ({ idle, wait, times, senders, action }) => {
        const opened = openSession(nfcInit({ config: { idleTimeoutMs: idle, promptWaitMs: wait } }), 0).session;
        let session = opened;
        times.forEach((time, index) => {
          const result = receiveIntent(session, intentOf(session, action), senders[index]!, time % idle);
          expect(result.discarded).toBe('pairingPending');
          expect(result.session).toBe(session);
          session = must(result.session);
        });
        expect(session).toBe(opened);
        const asked = must(tick(session, idle).session);
        expect(asked.state.idlePrompt).toEqual({ deadlineAt: idle + wait });
        // 묻는 중에 또 보내도 답이 아니다. 마감이 지나면 끊긴다.
        const again = receiveIntent(asked, intentOf(asked, action), 'phone', idle + 1);
        expect(again.session).toBe(asked);
        expect(tick(asked, idle + wait).session).toBeNull();
      },
    );
  });

  it('S12. 끝난 세션은 모드·언어·장바구니를 남기지 않고, 이후 어떤 호출도 받지 않는다', () => {
    checkProperty(
      fc.record({
        via: viaArb,
        before: stepsArb,
        reason: fc.constantFrom('completed' as const, 'cancelled' as const, 'timeout' as const),
        after: stepsArb,
      }),
      ({ via, before, reason, after }) => {
        const first = run(openVia(via), before);
        const live = lastSession(first);
        fc.pre(live !== null);
        const ending = endSession(live, reason);
        expect(ending.session).toBeNull();
        expect(ending.outbound.map((out) => out.message)).toEqual([{ type: 'end', reason }]);

        // 끝난 뒤의 모든 단계는 아무 일도 하지 않는다.
        const rest: Step[] = after;
        const traces: Trace[] = [];
        let now = 10_000_000;
        for (const step of rest) {
          now += 1 + (step.t === 'tick' ? step.advance : 0);
          traces.push({ step, now, before: null, result: execute(null, step, now) });
        }
        checkEnded(traces);
      },
    );
  });

  it('S15. 금액은 포트가 계산해 담을 때만 생기고 장바구니와 항상 맞으며, 금액 없이는 결제 중이 되지 않고, 가림은 폰의 setCover로만 바뀐다', () => {
    let pricingApplied = 0;
    let stalePricing = 0;
    let pricedPaying = 0;
    let coverChanged = 0;
    let coverRefused = 0;
    const methods = new Set<string>();
    checkProperty(
      fc.record({
        via: viaArb,
        from: fc.constantFrom('phone' as const, 'kiosk' as const),
        add: validAddArb,
        method: fc.constantFrom('phone' as const, 'terminal' as const),
        tail: stepsArb,
      }),
      ({ via, from, add, method, tail }) => {
        const sender = via === 'kiosk' ? 'kiosk' : from;
        const prefix = payFlowPrefix(via, sender, add).map((step): Step =>
          step.t === 'intent' && step.action.kind === 'confirm' && step.action.stage === 'amount'
            ? { ...step, action: { kind: 'confirm', stage: 'amount', method } }
            : step,
        );
        const traces = run(openVia(via), [...prefix, ...tail]);
        checkPricing(traces);
        checkPayment(traces);
        for (const { step, before, result } of traces) {
          if (step.t === 'pricing' && result.discarded === undefined && result.outbound.length > 0) pricingApplied += 1;
          if (step.t === 'pricing' && result.discarded === 'stale') stalePricing += 1;
          if (result.enteredPaying === true) {
            pricedPaying += 1;
            expect(result.session?.state.pricing).not.toBeNull();
            const chosen = result.session?.state.paymentMethod;
            expect(chosen).not.toBeNull();
            methods.add(String(chosen));
          }
          if (step.t === 'intent' && step.action.kind === 'setCover') {
            if (result.discarded === undefined) coverChanged += 1;
            if (result.discarded === 'notAllowed') {
              coverRefused += 1;
              expect(step.from).toBe('kiosk');
              expect(result.session?.state.cover).toBe(before?.state.cover);
            }
          }
        }
      },
    );
    expect(pricingApplied).toBeGreaterThan(0);
    expect(stalePricing).toBeGreaterThan(0);
    expect(pricedPaying).toBeGreaterThan(0);
    expect(coverChanged).toBeGreaterThan(0);
    expect(coverRefused).toBeGreaterThan(0);
    expect([...methods].sort()).toContain('terminal');
  });

  it('S13. 모든 함수는 입력을 바꾸지 않고, 같은 입력에 같은 결과를 낸다', () => {
    checkProperty(fc.record({ via: viaArb, steps: stepsArb }), ({ via, steps }) => {
      const expected = run(openVia(via), steps);

      // 얼린 세션으로 같은 단계를 실행한다. 바꾸려 하면 예외가 난다.
      let session: OwnerSession | null = deepFreeze(openVia(via));
      let now = 0;
      steps.forEach((step, index) => {
        now += 1 + (step.t === 'tick' ? step.advance : 0);
        const frozenStep = deepFreeze(structuredClone(step));
        const result = execute(session, frozenStep, now);
        expect(result).toEqual(expected[index]!.result);
        session = result.session === null ? null : deepFreeze(result.session);
      });
      checkAll(expected);
    });
  });
});
