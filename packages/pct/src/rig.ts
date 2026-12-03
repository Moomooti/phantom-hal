import type {
  CartLine,
  IntentAction,
  IntentMessage,
  Menu,
  Mode,
  OrderType,
  PaymentResultMessage,
  Port,
  SessionMessage,
  SessionState,
} from '@phantom-hal/protocol';
import {
  applyMenuChange,
  applyPaymentResult,
  applyPricing,
  createClient,
  createIntent,
  endSession,
  openSession,
  pricingFailed,
  receive,
  receiveIntent,
  tick,
} from '@phantom-hal/session-sync';
import type { ClientSession, Endpoint, OwnerSession, StepResult } from '@phantom-hal/session-sync';

export interface LogEntry {
  from: Endpoint;
  action: IntentAction;
  accepted: boolean;
  before: SessionState;
}

/**
 * 검사용 화면 엔진: 포트 하나에 session-sync 주인과 두 화면(키오스크, 폰)의 클라이언트를 붙인다.
 * kiosk-runtime과 같은 규칙으로 포트를 부른다(금액은 `pricingNeeded`에, 결제는 `enteredPaying`에, 성공일 때만 `submitOrder`).
 * `immediate`가 거짓이면 메시지를 바로 전하지 않고 큐에 쌓는다(PCT 9번의 네트워크 모형).
 */
export class Rig {
  owner: OwnerSession | null = null;
  kiosk: ClientSession;
  phone: ClientSession = createClient();
  menu: Menu;
  now = 0;
  readonly log: LogEntry[] = [];
  readonly kioskReceived: SessionMessage[] = [];
  readonly phoneReceived: SessionMessage[] = [];
  readonly paymentResults: PaymentResultMessage[] = [];
  /** 포트 `startPayment`를 부른 때: 부르게 한 intent의 기록 번호와 그때의 장바구니. */
  readonly paymentCalls: { logIndex: number; lines: CartLine[] }[] = [];
  /** 큐(immediate가 거짓일 때). */
  readonly toOwner: { from: Endpoint; message: IntentMessage }[] = [];
  readonly toKiosk: SessionMessage[] = [];
  readonly toPhone: SessionMessage[] = [];
  private unsubscribe: (() => void) | null = null;
  private settling: Promise<void> = Promise.resolve();

  private constructor(
    readonly port: Port,
    menu: Menu,
    readonly immediate: boolean,
  ) {
    this.menu = menu;
    this.kiosk = createClient({ menu });
  }

  static async open(
    port: Port,
    options: { mode?: Mode; lang?: string; immediate?: boolean; via?: 'qr' | 'kiosk' } = {},
  ): Promise<Rig> {
    const menu = await port.getMenu();
    const rig = new Rig(port, menu, options.immediate ?? true);
    rig.unsubscribe = port.onMenuChange((changes) => {
      rig.settling = rig.settling.then(() => rig.apply(applyMenuChange(rig.owner, changes, rig.now)));
    });
    const orderType: OrderType = menu.capabilities.includes('dineIn') || !menu.capabilities.includes('takeout') ? 'dineIn' : 'takeout';
    const base = { mode: options.mode ?? 'traveler', lang: options.lang ?? menu.store.lang, orderType, menu };
    const opened =
      options.via === 'kiosk'
        ? openSession({ ...base, via: 'kiosk' }, rig.now)
        : openSession({ ...base, via: 'qr', reconnectToken: 'pct-token' }, rig.now);
    await rig.apply({ session: opened.session, outbound: opened.outbound });
    return rig;
  }

  close(): void {
    this.unsubscribe?.();
  }

  /** 메뉴 변경 처리 등 남은 일을 기다린다. */
  async idle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await this.settling;
    }
  }

  client(from: Endpoint): ClientSession {
    return from === 'kiosk' ? this.kiosk : this.phone;
  }

  /** 한 화면에서 한 일. 그 화면이 가진 버전으로 intent를 만든다. */
  async intent(from: Endpoint, action: IntentAction): Promise<boolean> {
    const message = createIntent(this.client(from), action);
    if (message === null) return false;
    if (!this.immediate) {
      this.toOwner.push({ from, message });
      return true;
    }
    return this.deliverIntent(from, message);
  }

  /** 주인이 intent 하나를 받는다. */
  async deliverIntent(from: Endpoint, message: IntentMessage): Promise<boolean> {
    if (this.owner === null) return false;
    const before = this.owner.state;
    const result = receiveIntent(this.owner, message, from, this.now);
    this.log.push({ from, action: message.action, accepted: result.discarded === undefined, before });
    await this.apply(result);
    return result.discarded === undefined;
  }

  async tick(ms: number): Promise<void> {
    this.now += ms;
    await this.apply(tick(this.owner, this.now));
  }

  async end(): Promise<void> {
    await this.apply(endSession(this.owner, 'cancelled'));
  }

  /** 큐의 메시지 하나를 전한다. */
  deliverTo(target: 'kiosk' | 'phone', index: number): void {
    const queue = target === 'kiosk' ? this.toKiosk : this.toPhone;
    const [message] = queue.splice(index, 1);
    if (message !== undefined) this.receiveAt(target, message);
  }

  private receiveAt(target: 'kiosk' | 'phone', message: SessionMessage): void {
    if (target === 'kiosk') {
      this.kioskReceived.push(message);
      this.kiosk = receive(this.kiosk, message);
    } else {
      this.phoneReceived.push(message);
      this.phone = receive(this.phone, message);
    }
  }

  private route(to: string, message: SessionMessage): void {
    const targets: ('kiosk' | 'phone')[] = to === 'both' ? ['kiosk', 'phone'] : to === 'kiosk' || to === 'phone' ? [to] : [];
    for (const target of targets) {
      if (this.immediate) this.receiveAt(target, message);
      else (target === 'kiosk' ? this.toKiosk : this.toPhone).push(message);
    }
  }

  async apply(result: StepResult): Promise<void> {
    this.owner = result.session;
    for (const out of result.outbound) this.route(out.to, out.message);
    if (result.pricingNeeded !== undefined && this.owner !== null) await this.price(result.pricingNeeded.revision);
    if (result.enteredPaying === true && this.owner !== null) await this.pay();
  }

  private async price(revision: number): Promise<void> {
    const cart = structuredClone(this.owner!.state.cart);
    try {
      const pricing = await this.port.priceCart(cart);
      await this.apply(applyPricing(this.owner, pricing, revision, this.now));
    } catch {
      await this.apply(pricingFailed(this.owner, revision, this.now));
    }
  }

  private async pay(): Promise<void> {
    const state = this.owner!.state;
    const lines = structuredClone(state.cart);
    this.paymentCalls.push({ logIndex: this.log.length - 1, lines });
    let message: PaymentResultMessage;
    try {
      const outcome = await this.port.startPayment({
        method: state.paymentMethod === 'phone' ? 'payOnPhone' : 'payAtTerminal',
        lines,
        orderType: state.orderType,
      });
      if (outcome.ok) {
        const { orderNumber } = await this.port.submitOrder({ lines, orderType: state.orderType });
        message = { type: 'paymentResult', success: true, orderNumber };
      } else {
        message = { type: 'paymentResult', success: false, reason: outcome.reason };
      }
    } catch {
      message = { type: 'paymentResult', success: false, reason: 'error' };
    }
    await this.apply(applyPaymentResult(this.owner, message.success, this.now));
    this.paymentResults.push(message);
    this.route('both', message);
  }
}
