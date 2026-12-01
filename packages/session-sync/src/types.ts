import type { EndMessage, Menu, SessionMessage, SessionState } from '@phantom-hal/protocol';

/** 메시지를 주고받는 쪽. `kiosk`는 키오스크 화면이다. */
export type Endpoint = 'phone' | 'kiosk';

/**
 * 보낼 곳.
 * - `phone`, `kiosk`: 그 클라이언트 하나.
 * - `both`: 폰과 키오스크 화면 둘 다. 폰이 연결돼 있을 때만 쓴다. 폰이 끊겨 있으면 `kiosk`만 쓴다.
 * - `joiner`: 방금 `join`을 보낸 연결. 거부(`busy`)를 알릴 때 쓴다. 이미 붙어 있는 폰이 아니다.
 */
export type Target = Endpoint | 'both' | 'joiner';

/** 호출한 쪽이 보내야 하는 메시지. session-sync는 직접 보내지 않는다. */
export interface Outbound {
  to: Target;
  message: SessionMessage;
}

/** intent나 호출을 받아들이지 않은 이유. */
export type DiscardReason =
  | 'ended' // 이미 끝난 세션
  | 'notConnected' // 폰이 연결돼 있지 않은데 폰에서 온 intent
  | 'pairingPending' // 연결 확인 대기 중 intent
  | 'stale' // baseVersion이 지난 버전
  | 'versionAhead' // baseVersion이 현재 버전보다 큼
  | 'stageMismatch' // 지금 결제 단계에서 받을 수 없는 intent
  | 'paymentInProgress' // 결제 중에는 받지 않는 intent
  | 'invalid' // 값이 올바르지 않음
  | 'notPending' // 확인 대기가 아닌데 확인 버튼 호출
  | 'notAllowed' // 보낼 수 없는 쪽에서 온 intent (키오스크 화면에서 온 `setCover`)
  | 'busy'; // 이미 다른 폰을 상대하는 중이라 거부한 join

/** 시간 초과 설정. 둘 다 임시 값이다. */
export interface SessionConfig {
  /** 이만큼 활동이 없으면 먼저 묻는다. */
  idleTimeoutMs: number;
  /** 묻고 이만큼 기다려 답이 없으면 끊는다. */
  promptWaitMs: number;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  idleTimeoutMs: 180_000, // 3분
  promptWaitMs: 30_000, // 30초
};

/** 폰 연결 상태. `none`은 폰 없는 "쉬운 화면" 세션이다. */
export type PhoneLink = 'none' | 'connected' | 'disconnected';

/**
 * 키오스크 쪽 세션. 상태의 주인이다.
 * 이 객체는 키오스크 안에만 있다. 재접속 토큰은 `welcome`으로 폰에게만 나간다.
 */
export interface OwnerSession {
  state: SessionState;
  /** 품절·가격 변경을 반영한 메뉴. 담기를 검사하는 데 쓴다. */
  menu: Menu;
  phone: PhoneLink;
  /** 같은 폰의 재접속을 알아보는 토큰. 폰 없는 세션이면 `null`이다. */
  reconnectToken: string | null;
  /** 다음에 만들 장바구니 줄 번호. */
  nextLineNumber: number;
  /**
   * 금액에 영향을 주는 변경(장바구니, 주문 방식, 장바구니 항목의 가격)이 있을 때마다 1씩 오른다. 포트로 금액을 계산하는
   * 동안 장바구니가 또 바뀌었는지 가려내는 데 쓴다. 세션 상태에는 없다.
   */
  cartRevision: number;
  /** 마지막으로 intent를 받은 시각(밀리초). */
  lastActivityAt: number;
  config: SessionConfig;
}

/** 호출 한 번의 결과. */
export interface StepResult {
  /** 끝났으면 `null`이다. */
  session: OwnerSession | null;
  outbound: Outbound[];
  /** 받아들이지 않았으면 이유. */
  discarded?: DiscardReason;
  /** `true`면 결제 단계가 `paying`으로 넘어간 것이다. 호출한 쪽(kiosk-runtime)이 포트 `startPayment`를 부른다. */
  enteredPaying?: true;
  /**
   * 있으면 금액을 다시 계산해야 한다. 호출한 쪽(kiosk-runtime)이 포트 `priceCart`로 지금 장바구니(`state.cart`)를
   * 계산해 `applyPricing(session, pricing, revision, now)`로 넘긴다. 계산하는 동안 장바구니가 또 바뀌었으면 그 결과는
   * 버려진다.
   */
  pricingNeeded?: { revision: number };
}

/** `endSession`에 쓸 수 있는 사유. `busy`와 `expired`는 `join`에 대한 답에만 쓴다. */
export type SessionEndReason = Exclude<EndMessage['reason'], 'busy' | 'expired'>;
