import type { Menu, SessionMessage } from '@phantom-hal/protocol';
import {
  addItemFromChoice,
  itemScreenForChoice,
  applyPaymentResult,
  applyPricing,
  openSession,
  phoneJoined,
  receiveIntent,
} from '@phantom-hal/session-sync';
import type { OwnerSession, StepResult } from '@phantom-hal/session-sync';
import { createKeywordLlm } from '@phantom-hal/assistant';
import type { LlmClient } from '@phantom-hal/assistant';
import { PhoneController } from '../src/controller';
import type { Clock, PhoneLink } from '../src/deps';
import { localHistoryStore, memoryStorage } from '../src/history';
import rates from '../src/rates.json';

export const testMenu: Menu = {
  store: { name: '하루카페', currency: 'KRW', lang: 'ko' },
  capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
  categories: [
    { id: 'coffee', name: '커피' },
    { id: 'bread', name: '빵' },
  ],
  items: [
    {
      id: 'americano',
      category: 'coffee',
      name: '아메리카노',
      description: '커피',
      price: 4500,
      allergens: [],
      soldOut: false,
      optionGroups: [
        { id: 'temp', name: '온도', min: 1, max: 1, options: [{ id: 'hot', name: '따뜻하게', priceDelta: 0 }, { id: 'iced', name: '차갑게', priceDelta: 0 }] },
      ],
    },
    { id: 'bagel', category: 'bread', name: '베이글', description: '', price: 3000, allergens: ['밀'], soldOut: false, optionGroups: [] },
    { id: 'ciabatta', category: 'bread', name: '치아바타', description: '', price: 3500, allergens: ['밀'], soldOut: false, optionGroups: [] },
  ],
};

export class FakeClock implements Clock {
  time = 0;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private next = 1;
  now = () => this.time;
  setTimeout = (fn: () => void, ms: number): unknown => {
    const id = this.next++;
    this.timers.push({ at: this.time + ms, fn, id });
    return id;
  };
  clearTimeout = (handle: unknown): void => {
    this.timers = this.timers.filter((timer) => timer.id !== handle);
  };
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      await flush();
      this.timers.sort((a, b) => a.at - b.at);
      const due = this.timers[0];
      if (due === undefined || due.at > end) break;
      this.timers.shift();
      this.time = due.at;
      due.fn();
    }
    this.time = end;
    await flush();
  }
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

/**
 * session-sync 주인을 그대로 쓰는 가짜 키오스크. 폰이 보낸 메시지를 받아 처리하고, 폰에 갈 메시지를 돌려준다.
 * 금액은 바로 계산해 넣는다.
 */
export class FakeKiosk {
  owner: OwnerSession | null = null;
  readonly received: SessionMessage[] = [];
  deliver: ((message: SessionMessage) => void) | null = null;
  close: (() => void) | null = null;
  connected = false;

  readonly link: PhoneLink = (_kioskId, handlers) => {
    this.connected = true;
    this.deliver = (message) => handlers.onMessage(message);
    this.close = () => {
      this.connected = false;
      handlers.onClose();
    };
    queueMicrotask(() => handlers.onOpen());
    return {
      send: (message) => {
        this.received.push(message);
        queueMicrotask(() => this.handle(message));
      },
      close: () => {
        this.connected = false;
      },
    };
  };

  private handle(message: SessionMessage): void {
    if (message.type === 'join') {
      if (this.owner === null) {
        const opened = openSession(
          { via: 'qr', mode: message.mode, lang: message.lang, orderType: 'dineIn', menu: testMenu, reconnectToken: 'tok' },
          0,
        );
        this.apply({ session: opened.session, outbound: opened.outbound });
      } else {
        this.apply(phoneJoined(this.owner, message, 0));
      }
    } else if (message.type === 'intent') {
      this.apply(receiveIntent(this.owner, message, 'phone', 0));
    }
  }

  apply(result: StepResult): void {
    this.owner = result.session;
    for (const out of result.outbound) {
      if (out.to !== 'kiosk' && this.connected) this.deliver?.(out.message);
    }
    if (result.pricingNeeded !== undefined && this.owner !== null) {
      const lines = this.owner.state.cart.map((line) => ({ lineId: line.lineId, amount: 1000 * line.quantity, discount: 0 }));
      this.apply(applyPricing(this.owner, { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) }, result.pricingNeeded.revision, 0));
    }
  }

  /** 키오스크 화면에서 도우미 물음의 보기를 골랐다(키오스크 엔진과 같은 규칙). */
  kioskChoose(id: string): void {
    const prompt = this.owner?.state.assistantPrompt;
    if (this.owner === null || prompt === null || prompt === undefined) return;
    const action = addItemFromChoice(testMenu, prompt, id);
    const screen = itemScreenForChoice(testMenu, prompt, id);
    const intent = action ?? (screen === null ? null : { kind: 'navigate' as const, screen });
    if (intent !== null) this.apply(receiveIntent(this.owner, { type: 'intent', baseVersion: this.owner.state.version, action: intent }, 'kiosk', 0));
  }

  /** 키오스크가 결제를 끝냈다. */
  pay(success: boolean): void {
    this.apply(applyPaymentResult(this.owner, success, 0));
    const message: SessionMessage = success
      ? { type: 'paymentResult', success: true, orderNumber: 'A-001' }
      : { type: 'paymentResult', success: false, reason: 'declined' };
    this.deliver?.(message);
  }
}

export function setup(llm: LlmClient = createKeywordLlm()) {
  const clock = new FakeClock();
  const kiosk = new FakeKiosk();
  const storage = memoryStorage();
  const phone = new PhoneController({ link: kiosk.link, llm, history: localHistoryStore(storage), rates, clock });
  return { clock, kiosk, storage, phone };
}
