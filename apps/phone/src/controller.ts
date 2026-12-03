import type { AddItem, HistoryStore, LlmClient, Pending, PastOrder } from '@phantom-hal/assistant';
import {
  answerPending,
  applyTexts,
  createPriceConverter,
  intentsOf,
  menuTexts,
  orderFromText,
  promptFor,
  recordOrder,
  resolvePending,
  translateMenu,
} from '@phantom-hal/assistant';
import type { MenuTexts } from '@phantom-hal/assistant';
import type { IntentAction, Menu, Mode, PaymentResultMessage, SessionMessage, SessionState } from '@phantom-hal/protocol';
import { createClient, createIntent, createJoin, receive } from '@phantom-hal/session-sync';
import type { ClientSession } from '@phantom-hal/session-sync';
import type { Clock, PhoneConnection, PhoneLink, RateTable } from './deps';

export interface PhoneDeps {
  link: PhoneLink;
  llm: LlmClient;
  history: HistoryStore;
  rates: RateTable;
  clock: Clock;
}

export interface ConnectParams {
  kioskId: string;
  qrCode?: string;
  /** 폰에서 고르는 모드. 쉬운 화면(`easy`)은 폰이 없는 모드라 없다. */
  mode: Exclude<Mode, 'easy'>;
  lang: 'ko' | 'en';
}

/** 폰에만 보이는 안내. 키오스크에는 가지 않는다. */
export type Notice = 'notUnderstood' | 'noHistory' | 'notOnMenu' | 'soldOut' | 'badQuantity' | 'busy' | 'ended' | null;

export type Phase = 'start' | 'connecting' | 'session' | 'busy' | 'ended';

export interface PhoneView {
  phase: Phase;
  state: SessionState | null;
  /** 화면에 그릴 메뉴(여행자면 번역된 것). id와 가격은 원래와 같다. */
  menu: Menu | null;
  paymentResult: PaymentResultMessage | null;
  convertPrice: ((amount: number) => string | null) | undefined;
  notice: Notice;
  /** "담을까요?"(어르신·시각장애 모드). 담을 항목들. */
  confirm: AddItem[] | null;
  /** 도우미가 일하는 중. */
  busy: boolean;
  params: ConnectParams | null;
}

/** 다시 붙기까지 기다리는 시간과, 답이 없는 intent 다음을 보내기까지 기다리는 시간(임시 값). */
const RECONNECT_MS = 1_000;
const OUTBOX_WAIT_MS = 1_500;

/**
 * 폰 앱의 흐름: relay 연결과 재연결, session-sync 클라이언트, AI 도우미, 이력. 화면은 `snapshot()`을 그린다.
 * 폰은 intent만 보내고 상태를 직접 바꾸지 않는다(설계서).
 */
export class PhoneController {
  private phase: Phase = 'start';
  private client: ClientSession = createClient();
  private connection: PhoneConnection | null = null;
  private params: ConnectParams | null = null;
  private stopped = false;
  private paymentResult: PaymentResultMessage | null = null;
  private notice: Notice = null;
  private confirm: AddItem[] | null = null;
  private busy = false;
  private pending: Pending[] = [];
  private ready: AddItem[] = [];
  private translated: MenuTexts | null = null;
  private translatedFor: string | null = null;
  private entries: PastOrder[] = [];
  private outbox: IntentAction[] = [];
  /** 폰이 도우미 물음을 보냈고 아직 지우지 않았다. */
  private promptSent = false;
  /** 보낸 물음이 상태에 실제로 보였다. 그 뒤 폰이 지우지 않았는데 물음이 사라지면 키오스크 화면에서 답한 것이다. */
  private promptSeen = false;
  /** 마지막으로 보낸 intent와 그 기준 버전. 지난 버전으로 버려졌으면(키오스크가 같은 버전의 state를 다시 보냄) 다시 보낸다. */
  private lastSent: { action: IntentAction; baseVersion: number } | null = null;
  private waiting: unknown = null;
  private listeners = new Set<() => void>();

  constructor(private readonly deps: PhoneDeps) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private cached: PhoneView | null = null;

  /** Same object until something changes (React useSyncExternalStore needs a stable snapshot). */
  snapshot(): PhoneView {
    if (this.cached !== null) return this.cached;
    const menu = this.client.menu;
    const lang = this.params?.lang ?? 'ko';
    const traveler = this.params?.mode === 'traveler';
    this.cached = {
      phase: this.phase,
      state: this.client.state,
      menu: menu === null ? null : this.translated === null ? menu : applyTexts(menu, this.translated),
      paymentResult: this.paymentResult,
      convertPrice: menu !== null && traveler ? this.converter(menu, lang) : undefined,
      notice: this.notice,
      confirm: this.confirm,
      busy: this.busy,
      params: this.params,
    };
    return this.cached;
  }

  /** QR·NFC 주소로 열린 뒤 모드와 언어를 고르면 relay에 붙어 `join`을 보낸다. */
  async connect(params: ConnectParams): Promise<void> {
    this.params = params;
    this.stopped = false;
    this.client = createClient();
    this.paymentResult = null;
    this.notice = null;
    this.phase = 'connecting';
    this.entries = await this.deps.history.load();
    this.open();
    this.emit();
  }

  /** "그만": 키오스크에 끝내기를 보내고 첫 화면으로. */
  stop(): void {
    this.connection?.send({ type: 'end', reason: 'cancelled' });
    this.finish('start');
  }

  /** 화면(ui-shell)이 내보낸 intent. */
  intent(action: IntentAction): void {
    this.queue(action);
  }

  /** "말로 주문": 음성 인식(또는 입력)으로 받은 글. */
  async voice(text: string): Promise<void> {
    const menu = this.client.menu;
    const params = this.params;
    if (menu === null || params === null || this.client.state === null || text.trim() === '') return;
    this.busy = true;
    this.notice = null;
    this.emit();
    try {
      if (this.pending.length > 0) {
        const first = this.pending[0]!;
        this.settle(await answerPending(this.deps.llm, menu, first, text, params.lang));
      } else {
        const reply = await orderFromText(this.deps.llm, menu, text, params.lang, {
          entries: this.entries,
          storeKey: params.kioskId,
        });
        if (reply.kind !== 'proposal') {
          this.notice = reply.kind;
        } else {
          this.ready.push(...intentsOf(menu, reply));
          this.pending.push(...reply.lines.filter((line): line is Pending => line.kind === 'ask' || line.kind === 'choose'));
          const rejected = reply.lines.find((line) => line.kind === 'rejected');
          if (rejected?.kind === 'rejected') this.notice = rejected.reason;
        }
      }
      this.advance();
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** 두 화면의 도우미 물음에서 폰으로 보기를 골랐다. */
  choose(id: string): void {
    const menu = this.client.menu;
    const first = this.pending[0];
    if (menu === null || first === undefined) return;
    this.settle(resolvePending(menu, first, [id]));
    this.advance();
    this.emit();
  }

  /** "담을까요?"에 예. */
  confirmYes(): void {
    for (const action of this.confirm ?? []) this.queue(action);
    this.confirm = null;
    this.emit();
  }

  /** "담을까요?"에 아니요. */
  confirmNo(): void {
    this.confirm = null;
    this.emit();
  }

  // ── 도우미 흐름 ──

  private settle(line: ReturnType<typeof resolvePending>): void {
    const menu = this.client.menu!;
    if (line.kind === 'ready') {
      this.pending.shift();
      this.ready.push(...intentsOf(menu, [line]));
    } else if (line.kind === 'rejected') {
      this.pending.shift();
      this.notice = line.reason;
    } else {
      this.pending[0] = line;
    }
  }

  /** 물음이 남았으면 두 화면에 보이고, 다 풀렸으면 물음을 지우고 담는다(어르신·시각장애는 먼저 묻는다). */
  private advance(): void {
    const menu = this.client.menu;
    const params = this.params;
    if (menu === null || params === null) return;
    const shown = this.client.state?.assistantPrompt ?? null;
    const first = this.pending[0];
    if (first !== undefined) {
      const prompt = promptFor(menu, first, params.lang);
      if (prompt === null) {
        this.pending.shift();
        this.advance();
        return;
      }
      this.promptSent = true;
      this.queue({ kind: 'setAssistantPrompt', prompt });
      return;
    }
    if (this.promptSent || shown !== null) this.queue({ kind: 'setAssistantPrompt', prompt: null });
    this.promptSent = false;
    this.promptSeen = false;
    if (this.ready.length === 0) return;
    const lines = this.ready.splice(0);
    if (params.mode === 'senior' || params.mode === 'lowVision') this.confirm = [...(this.confirm ?? []), ...lines];
    else for (const action of lines) this.queue(action);
  }

  // ── 보내기 ──

  /** intent를 하나씩 보낸다. 같은 버전 기준으로 여러 개를 보내면 뒤의 것이 지난 버전이 되기 때문이다. */
  private queue(action: IntentAction): void {
    this.outbox.push(action);
    if (this.waiting === null) this.sendNext();
  }

  private sendNext(): void {
    if (this.waiting !== null) {
      this.deps.clock.clearTimeout(this.waiting);
      this.waiting = null;
    }
    const action = this.outbox.shift();
    if (action === undefined || this.connection === null) {
      if (action !== undefined) this.outbox.unshift(action);
      return;
    }
    const message = createIntent(this.client, action);
    if (message === null) return;
    this.connection.send(message);
    this.lastSent = { action, baseVersion: message.baseVersion };
    // 답(state)이 오면 다음을 보낸다. 버려져 답이 없으면 잠시 뒤 보낸다.
    this.waiting = this.deps.clock.setTimeout(() => {
      this.waiting = null;
      this.sendNext();
    }, OUTBOX_WAIT_MS);
  }

  // ── 연결 ──

  private open(): void {
    const params = this.params!;
    this.connection = this.deps.link(params.kioskId, {
      onOpen: () => {
        const join = createJoin(this.client, { kioskId: params.kioskId, mode: params.mode, lang: params.lang, qrCode: params.qrCode });
        this.connection?.send(join);
      },
      onMessage: (message) => this.onMessage(message),
      onClose: () => {
        this.connection = null;
        if (this.stopped || this.client.ended) return;
        // 끊겼다: 잠시 뒤 다시 붙어 토큰으로 join한다.
        this.deps.clock.setTimeout(() => {
          if (!this.stopped && !this.client.ended) this.open();
        }, RECONNECT_MS);
      },
    });
  }

  private onMessage(message: SessionMessage): void {
    const before = this.client;
    this.client = receive(this.client, message);
    if (message.type === 'welcome') {
      this.phase = 'session';
      void this.translate();
    }
    if ((message.type === 'state' || message.type === 'welcome') && this.promptSent) {
      const prompt = this.client.state?.assistantPrompt ?? null;
      if (prompt !== null) this.promptSeen = true;
      else if (this.promptSeen) {
        // [설계서 보완] 키오스크 화면에서 보기를 골라 담았다(또는 항목 화면으로 갔다). 그 물음은 풀렸으니 다음으로 간다.
        this.promptSent = false;
        this.promptSeen = false;
        this.pending.shift();
        this.advance();
      }
    }
    if (message.type === 'state' || message.type === 'welcome') {
      // 중간 menuChanged를 놓쳤다면(상태의 메뉴 버전이 더 높다) 다시 join해 메뉴 전체를 받는다.
      const state = this.client.state;
      if (state !== null && this.client.menu !== null && state.menuVersion > this.client.menuVersion && this.params !== null) {
        this.connection?.send(createJoin(this.client, { kioskId: this.params.kioskId, mode: this.params.mode, lang: this.params.lang }));
      }
      // 키오스크는 지난 버전의 intent를 버리고 지금 state를 보낸 쪽에만 다시 보낸다. 이미 가진 버전의 state가 다시 오면
      // 마지막 intent가 버려진 것이므로 한 번 다시 보낸다.
      const duplicate =
        message.type === 'state' && before.state !== null && message.state.version <= before.state.version;
      if (duplicate && this.lastSent !== null && this.lastSent.baseVersion < message.state.version) {
        this.outbox.unshift(this.lastSent.action);
        this.lastSent = null;
        this.sendNext();
      } else if (this.outbox.length > 0 || this.waiting !== null) {
        this.sendNext();
      }
    }
    if (message.type === 'paymentResult') {
      this.paymentResult = message;
      if (message.success && before.state !== null) void this.remember(before.state);
    }
    if (message.type === 'end') {
      this.finish(message.reason === 'busy' ? 'busy' : message.reason === 'expired' ? 'start' : 'ended');
      this.notice = message.reason === 'busy' ? 'busy' : message.reason === 'expired' ? null : 'ended';
    }
    this.emit();
  }

  private finish(phase: Phase): void {
    this.stopped = true;
    this.connection?.close();
    this.connection = null;
    this.phase = phase;
    this.client = createClient();
    this.pending = [];
    this.ready = [];
    this.confirm = null;
    this.outbox = [];
    this.lastSent = null;
    this.promptSent = false;
    this.promptSeen = false;
    this.translated = null;
    this.translatedFor = null;
    if (this.waiting !== null) this.deps.clock.clearTimeout(this.waiting);
    this.waiting = null;
    this.emit();
  }

  /** 결제가 끝난 장바구니를 폰에만 남긴다(가게별 10개). */
  private async remember(state: SessionState): Promise<void> {
    if (this.params === null) return;
    this.entries = recordOrder(this.entries, this.params.kioskId, state.cart, this.deps.clock.now());
    await this.deps.history.save(this.entries);
  }

  /** 내 언어가 가게 언어와 다르면 메뉴 글을 한 번 번역해 둔다. 품절·가격은 원래 메뉴의 것을 쓴다. */
  private async translate(): Promise<void> {
    const menu = this.client.menu;
    const lang = this.params?.lang;
    if (menu === null || lang === undefined || lang === menu.store.lang || this.translatedFor === lang) return;
    this.translatedFor = lang;
    const translated = await translateMenu(this.deps.llm, menu, lang);
    this.translated = menuTexts(translated);
    this.emit();
  }

  private converter(menu: Menu, lang: string): ((amount: number) => string | null) | undefined {
    const to = this.deps.rates.langCurrency[lang];
    const rate = to === undefined ? undefined : this.deps.rates.rates[menu.store.currency]?.[to];
    if (to === undefined || rate === undefined || to === menu.store.currency) return undefined;
    return createPriceConverter(menu, { from: menu.store.currency, to, rate }, lang);
  }

  private emit(): void {
    this.cached = null;
    for (const listener of this.listeners) listener();
  }
}
