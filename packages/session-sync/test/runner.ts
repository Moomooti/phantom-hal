import type { IntentAction, MenuChange, SessionMessage, SessionState } from '@phantom-hal/protocol';
import { expect } from 'vitest';
import {
  applyMenuChange,
  applyPaymentResult,
  applyPricing,
  pricingFailed,
  confirmPairing,
  endSession,
  phoneJoined,
  phoneLeft,
  receiveIntent,
  tick,
} from '../src/index';
import type { Endpoint, OwnerSession, SessionEndReason, StepResult } from '../src/index';
import { pricingMatchesCart } from '../src/transitions';

/** 무작위 시나리오에서 주인에게 일어나는 일 하나. */
export type Step =
  | { t: 'intent'; from: Endpoint; base: 'current' | 'stale' | 'ahead'; action: IntentAction }
  | { t: 'tick'; advance: number }
  | { t: 'confirmPairing' }
  | { t: 'paymentResult'; success: boolean }
  | { t: 'phoneLeft' }
  | { t: 'phoneJoin'; token: 'right' | 'wrong' | 'none' }
  | { t: 'menuChange'; changes: MenuChange[] }
  | { t: 'pricing'; fresh: boolean; fail?: boolean }
  | { t: 'end'; reason: SessionEndReason };

export interface Trace {
  step: Step;
  now: number;
  before: OwnerSession | null;
  result: StepResult;
}

/** 단계 하나를 실행한다. 시간은 호출하는 쪽이 정한다. */
export function execute(session: OwnerSession | null, step: Step, now: number): StepResult {
  switch (step.t) {
    case 'intent': {
      const version = session?.state.version ?? 0;
      const baseVersion = step.base === 'current' ? version : step.base === 'stale' ? version - 1 : version + 1;
      return receiveIntent(session, { type: 'intent', baseVersion, action: step.action }, step.from, now);
    }
    case 'tick':
      return tick(session, now);
    case 'confirmPairing':
      return confirmPairing(session, now);
    case 'paymentResult':
      return applyPaymentResult(session, step.success, now);
    case 'phoneLeft':
      return phoneLeft(session, now);
    case 'phoneJoin': {
      const token =
        step.token === 'right' ? (session?.reconnectToken ?? 'none') : step.token === 'wrong' ? 'wrong-token' : undefined;
      return phoneJoined(session, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', reconnectToken: token }, now);
    }
    case 'menuChange':
      return applyMenuChange(session, step.changes, now);
    case 'pricing': {
      // 키오스크가 포트로 지금 장바구니를 계산해 넘긴다. `fresh`가 거짓이면 낡은 revision의 결과다.
      const lines = (session?.state.cart ?? []).map((line) => ({
        lineId: line.lineId,
        amount: 1000 * line.quantity,
        discount: 0,
      }));
      const pricing = { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
      const revision = (session?.cartRevision ?? 0) - (step.fresh ? 0 : 1);
      // `fail`이면 계산이 실패했거나 제한 시간을 넘겼다는 알림이다.
      if (step.fail === true) return pricingFailed(session, revision, now);
      return applyPricing(session, pricing, revision, now);
    }
    case 'end':
      return endSession(session, step.reason);
  }
}

/** 단계를 차례로 실행하고 기록을 돌려준다. 시간은 단계마다 1ms 흐르고, `tick`은 `advance`만큼 더 흐른다. */
export function run(initial: OwnerSession, steps: Step[], start = 0): Trace[] {
  const traces: Trace[] = [];
  let session: OwnerSession | null = initial;
  let now = start;
  for (const step of steps) {
    now += 1 + (step.t === 'tick' ? step.advance : 0);
    const result = execute(session, step, now);
    traces.push({ step, now, before: session, result });
    session = result.session;
  }
  return traces;
}

type Stage = SessionState['paymentStage'];

const CART_CHANGES = new Set(['addItem', 'changeOption', 'setQuantity', 'setOrderType']);

/** 결제 단계가 `prev`에서 `next`로 바뀌는 것이 허용된 길인지. */
export function allowedEdge(prev: Stage, next: Stage, step: Step): boolean {
  if (prev === next) return true;
  if (prev === null && next === 'confirmCart') {
    return step.t === 'intent' && step.action.kind === 'checkout';
  }
  if (prev === 'confirmCart' && next === 'confirmAmount') {
    return step.t === 'intent' && step.action.kind === 'confirm' && step.action.stage === 'cart';
  }
  if (prev === 'confirmAmount' && next === 'paying') {
    return step.t === 'intent' && step.action.kind === 'confirm' && step.action.stage === 'amount';
  }
  if (prev === 'confirmAmount' && next === 'confirmCart') {
    return (step.t === 'intent' && CART_CHANGES.has(step.action.kind)) || step.t === 'menuChange';
  }
  if ((prev === 'confirmCart' || prev === 'confirmAmount') && next === null) {
    return (
      (step.t === 'intent' && (step.action.kind === 'navigate' || step.action.kind === 'setQuantity')) ||
      step.t === 'menuChange'
    );
  }
  if (prev === 'failed' && next === null) {
    return step.t === 'intent' && step.action.kind === 'navigate';
  }
  if (prev === 'failed' && next === 'confirmAmount') {
    return step.t === 'intent' && step.action.kind === 'checkout'; // 재시도
  }
  if (prev === 'paying' && next === 'done') return step.t === 'paymentResult' && step.success;
  if (prev === 'paying' && next === 'failed') return step.t === 'paymentResult' && !step.success;
  return false;
}

/** 끝난 세션(`null`)이 어떤 호출도 받지 않는다. 끝난 뒤에는 `null`로 남는다. */
export function checkEnded(traces: Trace[]): void {
  for (const { step, before, result } of traces) {
    if (before === null) {
      // 끝난 세션에 재접속 토큰을 들고 온 join에만 end(expired)로 답한다. 나머지는 아무 일도 없다.
      const expired = step.t === 'phoneJoin' && step.token !== 'none';
      expect(result).toEqual({
        session: null,
        outbound: expired ? [{ to: 'joiner', message: { type: 'end', reason: 'expired' } }] : [],
        discarded: 'ended',
      });
    }
  }
}

/** `version`: 줄지 않고, 한 번에 많아야 1 오르고, 버린 호출은 (묻기를 끝내는 경우 말고는) 상태를 바꾸지 않는다. */
export function checkVersion(traces: Trace[]): void {
  for (const { step, before, result } of traces) {
    const after = result.session;
    if (before === null || after === null) continue;
    const delta = after.state.version - before.state.version;
    expect(delta === 0 || delta === 1, `버전이 ${delta} 올랐다`).toBe(true);
    if (result.discarded !== undefined) {
      // 끊긴 폰에서 온 intent(notConnected)는 활동이 아니므로 묻기를 끝내지 않는다.
      // 확인 대기 중 버린 intent(pairingPending)도 활동이 아니다.
      const clearsPrompt =
        step.t === 'intent' &&
        result.discarded !== 'notConnected' &&
        result.discarded !== 'pairingPending' &&
        before.state.idlePrompt !== null;
      if (clearsPrompt) {
        expect(after.state).toEqual({ ...before.state, version: before.state.version + 1, idlePrompt: null });
      } else {
        expect(after.state).toEqual(before.state);
      }
    } else {
      expect(Number.isInteger(after.state.version)).toBe(true);
      // 버전이 그대로면 상태도 그대로다. 버전을 빼고 봤을 때 상태가 달라졌으면 버전이 올랐다.
      if (delta === 0) expect(after.state).toEqual(before.state);
      const sameIgnoringVersion =
        JSON.stringify({ ...after.state, version: 0 }) === JSON.stringify({ ...before.state, version: 0 });
      if (!sameIgnoringVersion) expect(delta, `상태가 바뀌었는데 버전이 그대로: ${JSON.stringify(step)}`).toBe(1);
      // 반영한 intent, 확인 버튼, 결제 결과는 항상 버전을 올린다.
      if (step.t === 'intent' || step.t === 'confirmPairing' || step.t === 'paymentResult') {
        expect(delta, `반영했는데 버전이 안 올랐다: ${JSON.stringify(step)}`).toBe(1);
      }
    }
  }
}

/** 결제 단계: 허용된 길로만 바뀌고, `paying`은 `enteredPaying`과 같이 가고, 확인 단계에는 장바구니가 비어 있지 않다. */
export function checkPayment(traces: Trace[]): void {
  for (const { step, before, result } of traces) {
    const after = result.session;
    if (after !== null) {
      const stage = after.state.paymentStage;
      if (stage === 'confirmCart' || stage === 'confirmAmount') expect(after.state.cart.length).toBeGreaterThan(0);
      if (stage === 'paying') expect(after.state.idlePrompt).toBeNull();
    }
    if (before === null || after === null) continue;
    const prev = before.state.paymentStage;
    const next = after.state.paymentStage;
    expect(allowedEdge(prev, next, step), `결제 단계 ${prev} → ${next}: ${JSON.stringify(step)}`).toBe(true);

    if (prev === 'paying' && next === 'paying') {
      // 결제 중에는 장바구니, 주문 방식, 화면이 바뀌지 않는다.
      expect(after.state.cart).toEqual(before.state.cart);
      expect(after.state.orderType).toBe(before.state.orderType);
      expect(after.state.screen).toEqual(before.state.screen);
    }
    const entered = prev !== 'paying' && next === 'paying';
    expect(result.enteredPaying === true, `enteredPaying: ${JSON.stringify(step)}`).toBe(entered);
    if (result.discarded !== undefined) expect(next, '버렸는데 결제 단계가 바뀌었다').toBe(prev);
  }
}

/** 연결 확인: 한 번 확인되면 다시 대기가 되지 않고, 대기 중에는 아무것도 반영되지 않았다. */
export function checkPairing(traces: Trace[]): void {
  for (const { before, result } of traces) {
    const after = result.session;
    // 확인 대기 중 버린 intent는 활동이 아니므로 세션 전체(마지막 활동 시각 포함)가 그대로다.
    if (result.discarded === 'pairingPending') expect(after).toBe(before);
    if (after !== null && after.state.pairing.status === 'pending') {
      // 확인 대기 중에는 intent를 모두 버리므로 장바구니, 결제 단계, 화면이 처음 그대로다.
      const { cart, paymentStage, screen } = after.state;
      expect(cart).toEqual([]);
      expect(paymentStage).toBeNull();
      expect(screen).toEqual({ categoryId: null, itemId: null });
    }
    if (before !== null && after !== null && before.state.pairing.status === 'confirmed') {
      expect(after.state.pairing.status).toBe('confirmed');
    }
  }
}

/** 보내는 메시지: state는 새 상태와 같고, 폰이 연결돼 있지 않으면 폰 쪽으로 보내지 않는다. */
export function checkOutbound(traces: Trace[]): void {
  for (const { step, before, result } of traces) {
    const after = result.session;
    for (const { to, message } of result.outbound) {
      if (message.type === 'state') {
        expect(after, '끝난 세션이 state를 보냈다').not.toBeNull();
        expect(message.state).toEqual(after?.state);
      }
      if (to === 'joiner') {
        // 살아 있는 세션에서는 busy, 끝난 세션에서는 expired
        expect(message).toEqual({ type: 'end', reason: before === null ? 'expired' : 'busy' });
        expect(step.t).toBe('phoneJoin');
      }
      const toPhone = to === 'phone' || to === 'both';
      if (toPhone && before !== null && step.t !== 'phoneJoin') {
        expect(before.phone, `폰이 끊겼는데 폰에게 보냈다: ${JSON.stringify(step)}`).toBe('connected');
      }
    }
    // 끝났다면 end 하나만 나갔다.
    if (before !== null && after === null) {
      const types = result.outbound.map((out) => out.message.type);
      expect(types).toEqual(['end']);
    }
  }
}

/**
 * 금액, 결제 수단, 화면 가림.
 * - 금액(`pricing`)은 있으면 항상 지금 장바구니의 줄 번호와 같다. 값은 `pricing` 단계에서만 담기고, 그 밖에는 지워지기만 한다.
 * - 결제 중에는 금액이 있다(금액 없이는 금액 확인을 받지 않는다).
 * - 결제 수단은 결제 중, 완료, 실패일 때만 있다.
 * - 가림(`cover`)은 폰에서 온 `setCover`로만 바뀐다.
 * - `pricingNeeded`는 장바구니가 비어 있지 않고 금액이 없을 때만 나오고, `revision`이 세션의 것과 같다.
 */
export function checkPricing(traces: Trace[]): void {
  for (const { step, before, result } of traces) {
    const after = result.session;
    if (after === null) continue;
    const { pricing, cart, paymentStage, paymentMethod } = after.state;
    if (pricing !== null) expect(pricingMatchesCart(cart, pricing), '금액이 장바구니와 다르다').toBe(true);
    if (paymentStage === 'paying') expect(pricing).not.toBeNull();
    if (paymentMethod !== null) expect(['paying', 'done', 'failed']).toContain(paymentStage);
    if (before !== null) {
      if (before.state.pricing !== after.state.pricing && after.state.pricing !== null) {
        expect(step.t, '금액이 계산 말고 다른 곳에서 담겼다').toBe('pricing');
      }
      if (before.state.cover !== after.state.cover) {
        expect(step.t === 'intent' && step.from === 'phone' && step.action.kind === 'setCover').toBe(true);
      }
      if (before.cartRevision !== after.cartRevision) {
        expect(after.cartRevision).toBe(before.cartRevision + 1);
      }
    }
    if (result.pricingNeeded !== undefined) {
      expect(pricing).toBeNull();
      expect(cart.length).toBeGreaterThan(0);
      expect(result.pricingNeeded.revision).toBe(after.cartRevision);
    }
  }
}

/** 시나리오 전체에 대한 불변식을 모두 확인한다. */
export function checkAll(traces: Trace[]): void {
  checkEnded(traces);
  checkVersion(traces);
  checkPayment(traces);
  checkPairing(traces);
  checkOutbound(traces);
  checkPricing(traces);
}

export function stateMessagesTo(traces: Trace[], target: 'phone' | 'kiosk'): SessionMessage[] {
  return traces.flatMap(({ result }) =>
    result.outbound
      .filter((out) => out.to === target || out.to === 'both')
      .map((out) => out.message),
  );
}
