import type {
  IntentMessage,
  JoinMessage,
  Menu,
  MenuChange,
  Mode,
  OrderType,
  PricedCart,
  SessionMessage,
  SessionState,
} from '@phantom-hal/protocol';
import { applyAction, applyMenuChanges, pricingMatchesCart } from './transitions';
import {
  DEFAULT_SESSION_CONFIG,
  type DiscardReason,
  type Endpoint,
  type OwnerSession,
  type Outbound,
  type SessionConfig,
  type SessionEndReason,
  type StepResult,
} from './types';

/**
 * 키오스크 쪽 세션(상태의 주인) 처리.
 *
 * 모든 함수는 입력을 바꾸지 않고 새 세션과 보낼 메시지를 돌려준다. 소켓과 타이머는 쓰지 않는다.
 * 시간은 호출하는 쪽이 `now`(밀리초)로 넘긴다. 끝난 세션은 `null`이고, 넘기면 아무 일도 하지 않는다.
 */

/** 세션을 시작할 때 필요한 값. */
export type SessionInit = {
  mode: Mode;
  lang: string;
  /** 처음 주문 방식. 바꾸는 방법은 `setOrderType` intent다. */
  orderType: OrderType;
  /** 담기를 검사할 메뉴. 포트의 `getMenu` 결과다. */
  menu: Menu;
  config?: Partial<SessionConfig>;
} & (
  | {
      /** NFC로 연결: 키오스크 앞 사람이 화면 버튼을 눌러 4자리 코드를 확인해야 한다. */
      via: 'nfc';
      /** 숫자 4자리 문자열. 생성은 호출하는 쪽이 한다. */
      code: string;
      /** 재접속 토큰. 생성은 호출하는 쪽이 한다. */
      reconnectToken: string;
    }
  | {
      /** QR로 연결: 화면 QR이 매번 바뀌므로 확인 단계가 없다. */
      via: 'qr';
      reconnectToken: string;
    }
  | {
      /** 폰 없는 "쉬운 화면". 폰이 없으므로 연결 확인과 재접속 토큰도 없다. */
      via: 'kiosk';
    }
);

function stateMessage(state: SessionState): SessionMessage {
  return { type: 'state', state };
}

/** 폰이 연결돼 있으면 둘 다, 아니면 키오스크 화면에만 보낸다. */
function broadcast(session: OwnerSession, message: SessionMessage): Outbound[] {
  return [{ to: session.phone === 'connected' ? 'both' : 'kiosk', message }];
}

/** 상태를 바꾸면서 버전을 1 올린다. 시간 초과를 묻는 중 표시는 `idlePrompt`로 따로 정한다. */
function bump(state: SessionState): SessionState {
  return { ...state, version: state.version + 1 };
}

const ENDED: StepResult = { session: null, outbound: [], discarded: 'ended' };

/**
 * 세션을 시작한다. 폰의 첫 `join`을 받아들일 때(NFC, QR) 또는 "쉬운 화면" 버튼을 눌렀을 때 부른다.
 *
 * 보낼 메시지:
 * - NFC, QR: 폰에게 `welcome`(재접속 토큰 포함), 키오스크 화면에 `state`.
 * - 쉬운 화면: 키오스크 화면에 `state`.
 */
export function openSession(
  init: SessionInit,
  now: number,
): { session: OwnerSession; outbound: Outbound[] } {
  const state: SessionState = {
    version: 0,
    screen: { categoryId: null, itemId: null },
    cart: [],
    orderType: init.orderType,
    mode: init.mode,
    lang: init.lang,
    paymentStage: null,
    pairing: init.via === 'nfc' ? { status: 'pending', code: init.code } : { status: 'confirmed' },
    idlePrompt: null,
    pricing: null,
    paymentMethod: null,
    // 시각장애 모드는 키오스크 화면을 기본으로 가린다. 폰의 `setCover`로 바꿀 수 있다.
    cover: init.mode === 'lowVision',
    pricingError: false,
    assistantPrompt: null,
    menuVersion: 0,
  };
  const session: OwnerSession = {
    state,
    menu: init.menu,
    phone: init.via === 'kiosk' ? 'none' : 'connected',
    reconnectToken: init.via === 'kiosk' ? null : init.reconnectToken,
    nextLineNumber: 1,
    cartRevision: 0,
    lastActivityAt: now,
    config: { ...DEFAULT_SESSION_CONFIG, ...init.config },
  };
  const outbound: Outbound[] = [{ to: 'kiosk', message: stateMessage(state) }];
  if (init.via !== 'kiosk') {
    outbound.unshift({
      to: 'phone',
      message: {
        type: 'welcome',
        storeName: init.menu.store.name,
        capabilities: init.menu.capabilities,
        menu: init.menu,
        state,
        reconnectToken: init.reconnectToken,
      },
    });
  }
  return { session, outbound };
}

/**
 * intent 하나를 받는다.
 *
 * 판정 순서:
 * 1. 폰이 연결돼 있지 않은데 폰에서 온 intent → 버린다(`notConnected`). 활동으로 치지 않는다.
 * 2. 연결 확인 대기 중 → 폰과 키오스크 화면 모두 버린다(`pairingPending`). 다시 보내 주지 않고, 활동으로 치지 않는다.
 * 3. `baseVersion`이 현재보다 낮다(`stale`)거나 높다(`versionAhead`) → 버리고, 보낸 쪽에만 최신 state를 보낸다.
 * 4. 결제 단계와 값 검사에 걸리면 버린다. 다시 보내 주지 않는다.
 * 5. 그 밖에는 반영한다. 버전이 정확히 1 오르고 새 state를 양쪽에 보낸다.
 *
 * intent가 오면 버려도 활동이다(시간 초과 타이머가 새로 시작한다). 예외는 `notConnected`와 `pairingPending`이다.
 * 시간 초과를 묻는 중이면 묻기를 끝내고, 이때는 버린 intent여도 버전이 오르고 state가 양쪽에 나간다.
 */
export function receiveIntent(
  session: OwnerSession | null,
  message: IntentMessage,
  from: Endpoint,
  now: number,
): StepResult {
  if (session === null) return ENDED;
  if (from === 'phone' && session.phone !== 'connected') {
    return { session, outbound: [], discarded: 'notConnected' };
  }

  const verdict = judge(session, message, from);

  // 확인 대기 중 버려진 intent는 활동이 아니다. 현장에 없는 사람이 intent를 계속 보내 세션을 붙들 수 없게 한다.
  // 묻는 중이어도 답으로 치지 않고, 시간 초과 타이머도 새로 시작하지 않는다.
  if (!verdict.ok && verdict.reason === 'pairingPending') {
    return { session, outbound: [], discarded: 'pairingPending' };
  }

  const active: OwnerSession = { ...session, lastActivityAt: now };

  if (verdict.ok) {
    const state: SessionState = { ...bump(verdict.state), idlePrompt: null };
    // 장바구니나 주문 방식이 바뀌었으면 금액이 지워졌다. 호출한 쪽이 포트로 다시 계산하도록 알린다.
    const touched =
      verdict.state.cart !== session.state.cart || verdict.state.orderType !== session.state.orderType;
    const next: OwnerSession = {
      ...active,
      state,
      nextLineNumber: verdict.nextLineNumber,
      cartRevision: touched ? session.cartRevision + 1 : session.cartRevision,
    };
    const result: StepResult = { session: next, outbound: broadcast(next, stateMessage(state)) };
    if (verdict.enteredPaying) result.enteredPaying = true;
    // 금액 다시 시도도 계산을 다시 부르게 한다. 장바구니는 그대로이므로 장바구니 번호는 같다.
    const retry = message.action.kind === 'retryPricing';
    if ((touched || retry) && state.cart.length > 0) result.pricingNeeded = { revision: next.cartRevision };
    return result;
  }

  if (session.state.idlePrompt !== null) {
    // 묻는 중에 온 intent는 버려도 답이다. 묻기를 끝내고 최신 state를 양쪽에 보낸다.
    const state: SessionState = { ...bump(session.state), idlePrompt: null };
    const next: OwnerSession = { ...active, state };
    return { session: next, outbound: broadcast(next, stateMessage(state)), discarded: verdict.reason };
  }

  const resend = verdict.reason === 'stale' || verdict.reason === 'versionAhead';
  return {
    session: active,
    outbound: resend ? [{ to: from, message: stateMessage(session.state) }] : [],
    discarded: verdict.reason,
  };
}

function judge(
  session: OwnerSession,
  message: IntentMessage,
  from: Endpoint,
):
  | { ok: true; state: SessionState; nextLineNumber: number; enteredPaying: boolean }
  | { ok: false; reason: DiscardReason } {
  const { state } = session;
  if (state.pairing.status === 'pending') return { ok: false, reason: 'pairingPending' };
  if (!Number.isInteger(message.baseVersion)) return { ok: false, reason: 'invalid' };
  if (message.baseVersion < state.version) return { ok: false, reason: 'stale' };
  if (message.baseVersion > state.version) return { ok: false, reason: 'versionAhead' };
  // 화면 가림은 폰에서 온 것만 받는다. 키오스크 화면에서는 바꿀 수 없다.
  if (message.action.kind === 'setCover' && from !== 'phone') return { ok: false, reason: 'notAllowed' };
  // 도우미 물음도 폰에서 온 것만 받는다(도우미는 폰에서 돈다). [설계서 보완]
  if (message.action.kind === 'setAssistantPrompt' && from !== 'phone') return { ok: false, reason: 'notAllowed' };
  const judged = applyAction(state, session.menu, session.nextLineNumber, message.action, session.phone === 'connected');
  // [설계서 보완] 키오스크 화면에서 도우미 물음의 보기를 골라 담거나(addItem) 항목 화면으로 가면(navigate) 물음을 지운다.
  // 폰은 물음이 지워진 것을 보고 그 물음이 풀렸다고 본다. 폰에서 온 것은 폰이 직접 지운다.
  const answersPrompt = from === 'kiosk' && (message.action.kind === 'addItem' || message.action.kind === 'navigate');
  if (judged.ok && answersPrompt && judged.state.assistantPrompt !== null) {
    return { ...judged, state: { ...judged.state, assistantPrompt: null } };
  }
  return judged;
}

/**
 * 키오스크 앞 사람이 화면의 "폰의 숫자와 같으면 누르세요" 버튼을 눌렀을 때 부른다.
 * 확인 대기일 때만 `confirmed`로 바꾸고 state를 양쪽에 보낸다. 활동으로 친다.
 * 새 메시지는 만들지 않는다.
 */
export function confirmPairing(session: OwnerSession | null, now: number): StepResult {
  if (session === null) return ENDED;
  if (session.state.pairing.status !== 'pending') {
    return { session, outbound: [], discarded: 'notPending' };
  }
  const state: SessionState = {
    ...bump(session.state),
    pairing: { status: 'confirmed' },
    idlePrompt: null,
  };
  const next: OwnerSession = { ...session, state, lastActivityAt: now };
  return { session: next, outbound: broadcast(next, stateMessage(state)) };
}

/**
 * 포트 `startPayment`의 결과를 반영한다. `paying`일 때만 `done`(성공) 또는 `failed`(실패)로 넘긴다.
 * `paying`이 아니면 아무것도 바꾸지 않는다. 그래서 성공 결과 없이는 `done`이 되지 않는다.
 * `submitOrder`와 `paymentResult` 메시지는 kiosk-runtime이 맡는다.
 */
export function applyPaymentResult(
  session: OwnerSession | null,
  success: boolean,
  now: number,
): StepResult {
  if (session === null) return ENDED;
  if (session.state.paymentStage !== 'paying') {
    return { session, outbound: [], discarded: 'stageMismatch' };
  }
  const state: SessionState = {
    ...bump(session.state),
    paymentStage: success ? 'done' : 'failed',
    idlePrompt: null,
  };
  const next: OwnerSession = { ...session, state, lastActivityAt: now };
  return { session: next, outbound: broadcast(next, stateMessage(state)) };
}

/**
 * 폰이 붙으려 한다(`join`).
 * - 재접속 토큰이 이 세션의 토큰과 같으면 같은 폰의 재접속이다. 폰을 연결 상태로 되돌리고 전체 state를 보낸다.
 *   `lastVersion`이 무엇이든 전체 state를 다시 보낸다.
 * - 그 밖에는(토큰이 없거나 다르거나, 폰 없는 세션) 이미 다른 사람을 상대하는 중이므로 거부한다.
 *   `end`(`busy`)를 `join`을 보낸 쪽에만 보내고 세션은 그대로 둔다.
 * - 세션이 이미 끝났고(`null`) join에 토큰이 있으면 `end`(`expired`)를 `join`을 보낸 쪽에만 보낸다.
 * 처음 붙는 폰의 `join`은 이 함수가 아니라 `openSession`으로 처리한다.
 */
export function phoneJoined(session: OwnerSession | null, join: JoinMessage, _now: number): StepResult {
  if (session === null) {
    // 세션이 이미 끝났다. 재접속 토큰을 들고 온 폰은 끝난 세션을 이어 가려는 것이므로 만료를 알린다.
    // 토큰이 없는 join은 새 폰의 첫 접속이므로 호출하는 쪽이 `openSession`으로 새 세션을 연다.
    if (join.reconnectToken !== undefined) {
      return { session: null, outbound: [{ to: 'joiner', message: { type: 'end', reason: 'expired' } }], discarded: 'ended' };
    }
    return ENDED;
  }
  if (session.reconnectToken !== null && join.reconnectToken === session.reconnectToken) {
    const next: OwnerSession = { ...session, phone: 'connected' };
    // 다시 붙는 폰(앱을 다시 열었을 수도 있다)에게 메뉴와 전체 상태를 모두 준다.
    return {
      session: next,
      outbound: [
        {
          to: 'phone',
          message: {
            type: 'welcome',
            storeName: next.menu.store.name,
            capabilities: next.menu.capabilities,
            menu: next.menu,
            state: next.state,
            reconnectToken: session.reconnectToken,
          },
        },
      ],
    };
  }
  return {
    session,
    outbound: [{ to: 'joiner', message: { type: 'end', reason: 'busy' } }],
    discarded: 'busy',
  };
}

/**
 * 폰 연결이 끊겼다. 키오스크 화면은 계속 쓸 수 있다. 폰의 자리는 세션이 끝날 때까지 그 폰의 재접속 토큰으로 남는다.
 */
export function phoneLeft(session: OwnerSession | null, _now: number): StepResult {
  if (session === null) return ENDED;
  if (session.phone !== 'connected') return { session, outbound: [] };
  return { session: { ...session, phone: 'disconnected' }, outbound: [] };
}

/**
 * 메뉴의 품절·가격 변경(`onMenuChange`)을 반영한다. 활동으로 치지 않는다.
 * 보낼 메시지: `menuChanged`를 양쪽에, 장바구니나 결제 단계가 바뀌었으면 이어서 `state`를 양쪽에.
 */
export function applyMenuChange(
  session: OwnerSession | null,
  changes: MenuChange[],
  _now: number,
): StepResult {
  if (session === null) return ENDED;
  const applied = applyMenuChanges(session.state, session.menu, changes);
  // 메뉴 버전은 변경마다 1 오른다. 상태에도 담기므로 언제나 state가 바뀐다. [설계서 보완]
  const menuVersion = session.state.menuVersion + 1;
  const outbound: Outbound[] = broadcast(session, { type: 'menuChanged', menuVersion, changes });
  // 금액에 영향을 주었으면(장바구니 항목의 품절이나 가격 변경) 계산하는 중인 결과가 낡았음을 표시한다.
  const cartRevision = applied.affected ? session.cartRevision + 1 : session.cartRevision;
  const pricingNeeded =
    applied.affected && applied.state.cart.length > 0 ? { pricingNeeded: { revision: cartRevision } } : {};
  const state = bump({ ...applied.state, menuVersion });
  const next: OwnerSession = { ...session, menu: applied.menu, state, cartRevision };
  return { session: next, outbound: [...outbound, ...broadcast(next, stateMessage(state))], ...pricingNeeded };
}

/**
 * 금액 계산이 실패했거나 제한 시간을 넘겼다(kiosk-runtime이 판단해 부른다). [설계서 보완]
 * `revision`이 지금 장바구니 번호와 같고 금액이 아직 없을 때만 `pricingError`를 켜고 state를 양쪽에 보낸다.
 * 그 밖에는 낡은 알림이므로 버린다(`stale`). 이미 켜져 있으면 아무것도 하지 않는다. 활동으로 치지 않는다.
 */
export function pricingFailed(session: OwnerSession | null, revision: number, _now: number): StepResult {
  if (session === null) return ENDED;
  if (revision !== session.cartRevision || session.state.pricing !== null) {
    return { session, outbound: [], discarded: 'stale' };
  }
  if (session.state.pricingError) return { session, outbound: [] };
  const state: SessionState = { ...bump(session.state), pricingError: true };
  const next: OwnerSession = { ...session, state };
  return { session: next, outbound: broadcast(next, stateMessage(state)) };
}

/**
 * 포트 `priceCart`가 계산한 금액을 세션 상태에 담는다. 호출한 쪽은 `pricingNeeded`로 받은 `revision`을 함께 넘긴다.
 * - 계산하는 동안 장바구니가 또 바뀌었으면(`revision`이 다르면) 낡은 결과이므로 버린다(`stale`).
 * - 줄 번호가 지금 장바구니와 맞지 않으면 버린다(`invalid`).
 * - 이미 같은 금액이 담겨 있으면 아무것도 바꾸지 않는다.
 * 반영하면 `version`을 1 올리고 state를 양쪽에 보낸다. 활동으로 치지 않는다. 금액은 포트가 계산한 값 그대로 담는다.
 */
export function applyPricing(
  session: OwnerSession | null,
  pricing: PricedCart,
  revision: number,
  _now: number,
): StepResult {
  if (session === null) return ENDED;
  if (revision !== session.cartRevision) return { session, outbound: [], discarded: 'stale' };
  if (!pricingMatchesCart(session.state.cart, pricing)) return { session, outbound: [], discarded: 'invalid' };
  if (JSON.stringify(session.state.pricing) === JSON.stringify(pricing)) return { session, outbound: [] };
  // 제한 시간을 넘겨 실패로 표시한 뒤에 늦게 온 결과도 같은 장바구니의 것이면 받아들이고 실패 표시를 끈다.
  const state: SessionState = { ...bump(session.state), pricing: structuredClone(pricing), pricingError: false };
  const next: OwnerSession = { ...session, state };
  return { session: next, outbound: broadcast(next, stateMessage(state)) };
}

/**
 * 시간이 흘렀다. 호출하는 쪽이 주기적으로 부른다.
 * - 결제 중(`paying`)에는 아무것도 하지 않는다. 결제가 끝나기 전에 끊지 않는다.
 * - 묻는 중이고 마감 시각이 지났으면 `end`(`timeout`)를 보내고 세션을 끝낸다.
 * - 묻는 중이 아니고 `idleTimeoutMs` 동안 활동이 없었으면 먼저 묻는다(`idlePrompt`에 마감 시각을 담은 state를 보낸다).
 */
export function tick(session: OwnerSession | null, now: number): StepResult {
  if (session === null) return ENDED;
  if (session.state.paymentStage === 'paying') return { session, outbound: [] };

  const prompt = session.state.idlePrompt;
  if (prompt !== null) {
    return now >= prompt.deadlineAt ? endSession(session, 'timeout') : { session, outbound: [] };
  }
  if (now - session.lastActivityAt >= session.config.idleTimeoutMs) {
    const state: SessionState = {
      ...bump(session.state),
      idlePrompt: { deadlineAt: now + session.config.promptWaitMs },
    };
    const next: OwnerSession = { ...session, state };
    return { session: next, outbound: broadcast(next, stateMessage(state)) };
  }
  return { session, outbound: [] };
}

/**
 * 세션을 끝낸다. `end`를 양쪽에 보내고 세션을 버린다(`null`). 버린 뒤에는 모드, 언어, 장바구니를 읽을 수 없다.
 * 키오스크 "처음으로"와 폰 "그만"은 `cancelled`, 주문 완료는 `completed`, 시간 초과는 `timeout`이다.
 */
export function endSession(session: OwnerSession | null, reason: SessionEndReason): StepResult {
  if (session === null) return ENDED;
  return { session: null, outbound: broadcast(session, { type: 'end', reason }) };
}
