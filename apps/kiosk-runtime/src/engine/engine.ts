import type {
  CartLine,
  IntentAction,
  JoinMessage,
  Menu,
  MenuChange,
  OrderType,
  PaymentFailureReason,
  PaymentResultMessage,
  Port,
  SessionMessage,
  SessionState,
} from '@phantom-hal/protocol';
import {
  addItemFromChoice,
  itemScreenForChoice,
  applyMenuChange,
  applyPaymentResult,
  applyPricing,
  confirmPairing,
  createClient,
  createIntent,
  endSession,
  openSession,
  phoneJoined,
  phoneLeft,
  pricingFailed,
  receive,
  receiveIntent,
  tick,
  updateMenu,
} from '@phantom-hal/session-sync';
import type { ClientSession, OwnerSession, SessionConfig, StepResult } from '@phantom-hal/session-sync';
import type { ToKiosk } from '@phantom-hal/relay/frames';
import type { Clock, RandomSource, RelayLink } from './deps';

export interface EngineConfig {
  session?: Partial<SessionConfig>;
  /** 금액 계산 제한 시간(임시 값 5초). */
  pricingTimeoutMs: number;
  /** 주문번호를 보여 주는 시간(임시 값 10초). */
  doneHoldMs: number;
  /** QR 코드를 바꾸는 주기(임시 값 60초). */
  qrRotateMs: number;
  /** `submitOrder`를 다시 부르는 횟수(임시 값 3번). */
  submitRetries: number;
  /** 시간 초과를 확인하는 주기. */
  tickMs: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  pricingTimeoutMs: 5_000,
  doneHoldMs: 10_000,
  qrRotateMs: 60_000,
  submitRetries: 3,
  tickMs: 1_000,
};

export interface EngineDeps {
  kioskId: string;
  port: Port;
  link: RelayLink;
  clock: Clock;
  random: RandomSource;
  config?: Partial<EngineConfig>;
}

/**
 * [설계서 보완] 키오스크 화면에 무엇이 떠 있나.
 * - `vendor`: 세션이 없다. 가게의 원래 화면(vendor UI)이 뜬다.
 * - `pairing`: NFC 연결 확인 대기. [안] 원래 화면 위에 확인 화면(4자리 버튼)만 겹친다. 아직 "빙의" 전이다.
 * - `hal`: 연결이 확인됐다(QR, NFC 확인 뒤, 쉬운 화면). 표준 HAL 화면이 뜬다.
 */
export type EngineScreen = 'vendor' | 'pairing' | 'hal';

/**
 * [설계서 보완] HAL 인스펙터가 보여 주는 사건 기록. 사건 종류, 버전, 금액, 결과 코드만 담는다.
 * 모드, 언어, 장바구니 내용, 재접속 토큰, 4자리 코드 같은 개인 설정·비밀은 담지 않는다.
 */
export type EngineLogEntry = { seq: number; at: number } & (
  | { event: 'join'; via: 'nfc' | 'qr' | 'kiosk' | 'reconnect'; rejected?: 'busy' | 'expired' }
  | { event: 'intent'; from: 'phone' | 'kiosk'; kind: IntentAction['kind']; discarded?: string }
  | { event: 'state'; version: number }
  | { event: 'priceCart'; total: number | null }
  | { event: 'paymentResult'; success: boolean; orderNumber?: string; reason?: PaymentFailureReason }
  | { event: 'end'; reason: 'completed' | 'cancelled' | 'timeout' | 'busy' | 'expired' }
);

type LogInput = EngineLogEntry extends infer E ? (E extends unknown ? Omit<E, 'seq' | 'at'> : never) : never;

/** 기록은 최근 것만 둔다. */
export const LOG_LIMIT = 60;

/** 화면이 그릴 것. 세션이 없으면 `state`가 `null`이고 가게의 원래 화면을 그린다. */
export interface EngineView {
  menu: Menu | null;
  /** 지금 키오스크 화면 QR의 한 번 쓰는 코드. */
  qrCode: string;
  state: SessionState | null;
  paymentResult: PaymentResultMessage | null;
  screen: EngineScreen;
  log: readonly EngineLogEntry[];
  /** [설계서 보완] relay와 붙어 있는지. 붙기 전(잠든 무료 서버를 깨우는 중)에는 `connecting`이다. */
  relay: 'connected' | 'connecting';
}

/**
 * 키오스크 화면 엔진: 포트 호스트 + 상태의 주인(session-sync) + 흐름. 시간, 난수, 통신은 주입한다.
 * 화면(React)은 `snapshot()`을 그리고 조작을 이 엔진의 함수로 넘긴다.
 */
export class KioskEngine {
  private readonly config: EngineConfig;
  private menu: Menu | null = null;
  private owner: OwnerSession | null = null;
  private screen: ClientSession = createClient();
  private phoneConn: string | null = null;
  /** 지금 처리 중인 `join`을 보낸 연결(거부·만료 답을 보낼 곳). */
  private joiner: string | null = null;
  private qrCode: string;
  private paymentResult: PaymentResultMessage | null = null;
  private listeners = new Set<() => void>();
  private timers = new Set<unknown>();
  private tickHandle: unknown = null;
  private qrHandle: unknown = null;
  private doneHandle: unknown = null;
  private unsubscribeMenu: (() => void) | null = null;
  /** 세션 번호. 끝난 세션의 늦은 포트 결과를 버리는 데 쓴다. */
  private generation = 0;

  constructor(private readonly deps: EngineDeps) {
    this.config = { ...DEFAULT_ENGINE_CONFIG, ...deps.config };
    this.qrCode = deps.random.qrCode();
  }

  async start(): Promise<void> {
    this.menu = await this.deps.port.getMenu();
    this.screen = createClient({ menu: this.menu });
    this.unsubscribeMenu = this.deps.port.onMenuChange((changes) => this.onMenuChange(changes));
    this.deps.link.onFrame((frame) => this.onFrame(frame));
    if (this.deps.link.onStatus !== undefined) {
      this.relayConnected = false;
      this.deps.link.onStatus((connected) => {
        this.relayConnected = connected;
        this.emit();
      });
    }
    this.tickHandle = this.deps.clock.setInterval(() => this.apply(tick(this.owner, this.deps.clock.now())), this.config.tickMs);
    this.qrHandle = this.deps.clock.setInterval(() => {
      if (this.owner === null) this.rotateQr();
    }, this.config.qrRotateMs);
    this.emit();
  }

  stop(): void {
    this.unsubscribeMenu?.();
    this.deps.clock.clearInterval(this.tickHandle);
    this.deps.clock.clearInterval(this.qrHandle);
    for (const handle of this.timers) this.deps.clock.clearTimeout(handle);
    this.timers.clear();
  }

  private cached: EngineView | null = null;

  /** Same object until something changes (React useSyncExternalStore needs a stable snapshot). */
  snapshot(): EngineView {
    if (this.cached !== null) return this.cached;
    const owner = this.owner;
    this.cached = {
      menu: this.screen.menu ?? this.menu,
      qrCode: this.qrCode,
      state: owner === null ? null : this.screen.state,
      paymentResult: this.paymentResult,
      screen: owner === null ? 'vendor' : owner.state.pairing.status === 'pending' ? 'pairing' : 'hal',
      log: [...this.entries],
      relay: this.relayConnected ? 'connected' : 'connecting',
    };
    return this.cached;
  }

  private relayConnected = true;
  private entries: EngineLogEntry[] = [];
  private seq = 0;
  private lastLoggedVersion = -1;

  private log(entry: LogInput): void {
    this.seq += 1;
    this.entries.push({ seq: this.seq, at: this.deps.clock.now(), ...entry } as EngineLogEntry);
    if (this.entries.length > LOG_LIMIT) this.entries.splice(0, this.entries.length - LOG_LIMIT);
  }

  /** 받은 intent를 기록하고 반영한다. */
  private applyIntent(result: StepResult, from: 'phone' | 'kiosk', kind: IntentAction['kind']): void {
    this.log(result.discarded === undefined ? { event: 'intent', from, kind } : { event: 'intent', from, kind, discarded: result.discarded });
    this.apply(result);
  }

  /** 테스트와 데모 확인용: 주인 세션(없으면 `null`). */
  ownerSession(): OwnerSession | null {
    return this.owner;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ── 키오스크 화면의 조작 ──

  /** 키오스크 화면에서 한 일. 키오스크 화면 클라이언트의 intent로 주인에게 간다. */
  kioskIntent(action: IntentAction): void {
    const message = createIntent(this.screen, action);
    if (message === null || this.owner === null) return;
    this.applyIntent(receiveIntent(this.owner, message, 'kiosk', this.deps.clock.now()), 'kiosk', action.kind);
  }

  /**
   * [설계서 보완] 키오스크 화면에서 도우미 물음의 보기를 골랐다. 새 intent 없이 키오스크 화면의 `addItem`으로 담는다.
   * 필수 옵션이 아직 모자라 그대로 담을 수 없으면 그 항목 화면으로 간다(`navigate`). 어느 쪽이든 물음은 지워진다.
   */
  assistantChoice(choiceId: string): void {
    const prompt = this.screen.state?.assistantPrompt ?? null;
    const menu = this.screen.menu ?? this.menu;
    if (prompt === null || menu === null) return;
    const action = addItemFromChoice(menu, prompt, choiceId);
    if (action !== null) {
      this.kioskIntent(action);
      return;
    }
    const screen = itemScreenForChoice(menu, prompt, choiceId);
    if (screen !== null) this.kioskIntent({ kind: 'navigate', screen });
  }

  /** "폰의 숫자와 같으면 누르세요". */
  confirmPairing(): void {
    this.apply(confirmPairing(this.owner, this.deps.clock.now()));
  }

  /** "쉬운 화면": 폰 없이 키오스크 버튼으로 연다. 모드는 `easy`(어르신 모드와 같은 화면). */
  startEasy(): void {
    if (this.owner !== null || this.menu === null) return;
    this.log({ event: 'join', via: 'kiosk' });
    this.open({ via: 'kiosk', mode: 'easy', lang: this.menu.store.lang });
  }

  /** "처음으로". 결제 중에는 받지 않는다(결제가 끝나기 전에 끊지 않는다). */
  endFromKiosk(): void {
    if (this.owner === null || this.owner.state.paymentStage === 'paying') return;
    this.apply(endSession(this.owner, 'cancelled'));
  }

  /** "도와줘": 직원 호출. */
  callStaff(): void {
    void this.deps.port.callStaff().catch(() => {});
  }

  // ── relay에서 온 것 ──

  private onFrame(frame: ToKiosk): void {
    const now = this.deps.clock.now();
    if (frame.kind === 'phoneClosed') {
      if (frame.conn === this.phoneConn) {
        this.phoneConn = null;
        this.apply(phoneLeft(this.owner, now));
      }
      return;
    }
    const message = frame.message;
    if (message.type === 'join') {
      this.onJoin(frame.conn, message);
      return;
    }
    if (frame.conn !== this.phoneConn) return;
    if (message.type === 'intent') {
      this.applyIntent(receiveIntent(this.owner, message, 'phone', now), 'phone', message.action.kind);
    } else if (message.type === 'end') {
      // 폰의 "그만". 결제 중에는 받지 않는다.
      if (this.owner !== null && this.owner.state.paymentStage !== 'paying') this.apply(endSession(this.owner, 'cancelled'));
    }
  }

  private onJoin(conn: string, join: JoinMessage): void {
    const now = this.deps.clock.now();
    this.joiner = conn;
    try {
      if (this.owner === null) {
        if (join.reconnectToken !== undefined) {
          // 끝난 세션의 토큰: expired로 답하고 닫는다.
          this.log({ event: 'join', via: 'reconnect', rejected: 'expired' });
          this.apply(phoneJoined(null, join, now));
          this.deps.link.send({ kind: 'closePhone', conn });
          return;
        }
        if (this.menu === null) return;
        const viaQr = join.qrCode !== undefined && join.qrCode === this.qrCode;
        this.log({ event: 'join', via: viaQr ? 'qr' : 'nfc' });
        this.phoneConn = conn;
        this.open(
          viaQr
            ? { via: 'qr', mode: join.mode, lang: join.lang, reconnectToken: this.deps.random.token() }
            : { via: 'nfc', mode: join.mode, lang: join.lang, reconnectToken: this.deps.random.token(), code: this.deps.random.code4() },
        );
        return;
      }
      const result = phoneJoined(this.owner, join, now);
      const via = join.reconnectToken !== undefined ? 'reconnect' : join.qrCode !== undefined ? 'qr' : 'nfc';
      if (result.discarded === 'busy') {
        this.log({ event: 'join', via, rejected: 'busy' });
        this.apply(result);
        this.deps.link.send({ kind: 'closePhone', conn });
        return;
      }
      // 같은 폰의 재접속: 이 연결이 이제 폰이다.
      this.log({ event: 'join', via: 'reconnect' });
      this.phoneConn = conn;
      this.apply(result);
    } finally {
      this.joiner = null;
    }
  }

  // ── 세션 ──

  private open(
    init:
      | { via: 'kiosk'; mode: SessionState['mode']; lang: string }
      | { via: 'qr'; mode: SessionState['mode']; lang: string; reconnectToken: string }
      | { via: 'nfc'; mode: SessionState['mode']; lang: string; reconnectToken: string; code: string },
  ): void {
    const menu = this.menu!;
    this.generation += 1;
    this.screen = createClient({ menu });
    this.paymentResult = null;
    this.lastLoggedVersion = -1;
    // QR은 한 번 쓰면 바꾼다.
    this.rotateQr();
    const { session, outbound } = openSession(
      { ...init, orderType: defaultOrderType(menu), menu, config: this.config.session },
      this.deps.clock.now(),
    );
    this.apply({ session, outbound });
  }

  private apply(result: StepResult): void {
    const hadSession = this.owner !== null;
    this.owner = result.session;
    let endLogged = false;
    for (const out of result.outbound) {
      const message = out.message;
      if ((message.type === 'state' || message.type === 'welcome') && message.state.version !== this.lastLoggedVersion) {
        this.lastLoggedVersion = message.state.version;
        this.log({ event: 'state', version: message.state.version });
      } else if (message.type === 'end' && out.to !== 'joiner' && !endLogged) {
        endLogged = true;
        this.log({ event: 'end', reason: message.reason });
      }
      this.route(out.to, out.message);
    }
    if (result.pricingNeeded !== undefined && this.owner !== null) this.price(result.pricingNeeded.revision);
    if (result.enteredPaying === true && this.owner !== null) void this.pay();
    if (hadSession && this.owner === null) this.cleanUp();
    this.emit();
  }

  private route(to: string, message: SessionMessage): void {
    if (to === 'kiosk' || to === 'both') this.screen = receive(this.screen, message);
    if ((to === 'phone' || to === 'both') && this.phoneConn !== null) {
      this.deps.link.send({ kind: 'toPhone', conn: this.phoneConn, message });
    }
    if (to === 'joiner' && this.joiner !== null) this.deps.link.send({ kind: 'toPhone', conn: this.joiner, message });
  }

  /** 세션이 끝났다: 모드, 언어, 장바구니, 결제 결과, 폰 연결 번호를 버리고 시작 화면으로. */
  private cleanUp(): void {
    if (this.phoneConn !== null) this.deps.link.send({ kind: 'closePhone', conn: this.phoneConn });
    this.phoneConn = null;
    this.paymentResult = null;
    this.screen = createClient({ menu: this.menu });
    if (this.doneHandle !== null) this.deps.clock.clearTimeout(this.doneHandle);
    this.doneHandle = null;
    this.generation += 1;
    // [안] 기록은 세션 뒤에도 남기되(인스펙터), 결제 결과의 주문번호는 지운다. 결제 결과를 버린다는 규칙을 기록에도 지킨다.
    this.entries = this.entries.map((entry) => {
      if (entry.event !== 'paymentResult' || entry.orderNumber === undefined) return entry;
      const { orderNumber: _dropped, ...rest } = entry;
      return rest;
    });
    this.rotateQr();
  }

  private rotateQr(): void {
    this.qrCode = this.deps.random.qrCode();
    this.emit();
  }

  // ── 포트 ──

  private later(fn: () => void, ms: number): unknown {
    const handle = this.deps.clock.setTimeout(() => {
      this.timers.delete(handle);
      fn();
    }, ms);
    this.timers.add(handle);
    return handle;
  }

  /** 금액 계산. 제한 시간이 먼저 오면 실패로 알린다. 결과는 언제 오든 넘긴다(낡으면 session-sync가 버린다). */
  private price(revision: number): void {
    const generation = this.generation;
    const cart: CartLine[] = structuredClone(this.owner!.state.cart);
    let settled = false;
    const timer = this.later(() => {
      if (settled || generation !== this.generation) return;
      this.log({ event: 'priceCart', total: null });
      this.apply(pricingFailed(this.owner, revision, this.deps.clock.now()));
    }, this.config.pricingTimeoutMs);
    this.deps.port.priceCart(cart).then(
      (pricing) => {
        settled = true;
        this.deps.clock.clearTimeout(timer);
        this.timers.delete(timer);
        if (generation !== this.generation) return;
        this.log({ event: 'priceCart', total: pricing.total });
        this.apply(applyPricing(this.owner, pricing, revision, this.deps.clock.now()));
      },
      () => {
        settled = true;
        this.deps.clock.clearTimeout(timer);
        this.timers.delete(timer);
        if (generation !== this.generation) return;
        this.log({ event: 'priceCart', total: null });
        this.apply(pricingFailed(this.owner, revision, this.deps.clock.now()));
      },
    );
  }

  /** 결제: startPayment → (성공) submitOrder → 결과 반영 → paymentResult를 두 화면에. */
  private async pay(): Promise<void> {
    const generation = this.generation;
    const state = this.owner!.state;
    const method = state.paymentMethod === 'phone' ? 'payOnPhone' : 'payAtTerminal';
    const lines = structuredClone(state.cart);
    const orderType = state.orderType;
    let result: PaymentResultMessage;
    try {
      const outcome = await this.deps.port.startPayment({ method, lines, orderType });
      if (outcome.ok) {
        const orderNumber = await this.submitWithRetry({ lines, orderType });
        result =
          orderNumber === null
            ? { type: 'paymentResult', success: false, reason: 'error' }
            : { type: 'paymentResult', success: true, orderNumber };
        if (orderNumber === null) void this.deps.port.callStaff().catch(() => {});
      } else {
        result = { type: 'paymentResult', success: false, reason: outcome.reason };
      }
    } catch {
      result = { type: 'paymentResult', success: false, reason: 'error' satisfies PaymentFailureReason };
    }
    if (generation !== this.generation || this.owner === null) return;
    this.log(
      result.success
        ? { event: 'paymentResult', success: true, orderNumber: result.orderNumber }
        : { event: 'paymentResult', success: false, reason: result.reason },
    );
    this.apply(applyPaymentResult(this.owner, result.success, this.deps.clock.now()));
    this.paymentResult = result;
    this.route('both', result);
    if (result.success) {
      this.doneHandle = this.later(() => {
        if (generation === this.generation) this.apply(endSession(this.owner, 'completed'));
      }, this.config.doneHoldMs);
    }
    this.emit();
  }

  private async submitWithRetry(order: { lines: CartLine[]; orderType: OrderType }): Promise<string | null> {
    for (let attempt = 0; attempt < this.config.submitRetries; attempt += 1) {
      try {
        return (await this.deps.port.submitOrder(order)).orderNumber;
      } catch {
        // 다시 부른다.
      }
    }
    return null;
  }

  private onMenuChange(changes: MenuChange[]): void {
    if (this.menu !== null) this.menu = updateMenu(this.menu, changes);
    if (this.owner !== null) this.apply(applyMenuChange(this.owner, changes, this.deps.clock.now()));
    else {
      this.screen = createClient({ menu: this.menu });
      this.emit();
    }
  }

  private emit(): void {
    this.cached = null;
    for (const listener of this.listeners) listener();
  }
}

/** 처음 주문 방식: 매장, 가게가 지원하지 않으면 포장. */
function defaultOrderType(menu: Menu): OrderType {
  return menu.capabilities.includes('dineIn') || !menu.capabilities.includes('takeout') ? 'dineIn' : 'takeout';
}
