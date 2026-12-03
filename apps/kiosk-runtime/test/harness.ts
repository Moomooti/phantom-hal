import type { SessionMessage } from '@phantom-hal/protocol';
import type { FromKiosk, ToKiosk } from '@phantom-hal/relay/frames';
import type { Clock, RandomSource, RelayLink } from '../src/engine/deps';
import { KioskEngine } from '../src/engine/engine';
import type { EngineConfig } from '../src/engine/engine';
import { VirtualPort } from '../src/ports/virtual';

/** 가짜 시계: `advance`로 시간을 흘리고, 그 사이의 타이머를 순서대로 부른다. */
export class FakeClock implements Clock {
  private time = 0;
  private nextId = 1;
  private timers = new Map<number, { at: number; fn: () => void; every: number | null }>();

  now(): number {
    return this.time;
  }
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { at: this.time + ms, fn, every: null });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  setInterval(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { at: this.time + ms, fn, every: ms });
    return id;
  }
  clearInterval(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  /** 시간을 `ms`만큼 흘린다. 타이머 사이사이에 약속(Promise)을 모두 풀어 준다. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      await flush();
      const due = [...this.timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      const [id, timer] = due;
      this.time = Math.max(this.time, timer.at);
      if (timer.every === null) this.timers.delete(id);
      else timer.at += timer.every;
      timer.fn();
    }
    this.time = end;
    await flush();
  }
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

/** 정해진 값을 차례로 내는 난수. */
export function sequenceRandom(): RandomSource {
  let n = 0;
  return {
    code4: () => '0042',
    token: () => `token-${++n}`,
    qrCode: () => `qr-${++n}`,
  };
}

/** 가짜 relay 링크: 키오스크가 보낸 틀을 쌓고, 폰에서 온 틀을 넘겨 준다. */
export class FakeLink implements RelayLink {
  readonly sent: FromKiosk[] = [];
  private handler: ((frame: ToKiosk) => void) | null = null;
  send(frame: FromKiosk): void {
    this.sent.push(frame);
  }
  onFrame(handler: (frame: ToKiosk) => void): void {
    this.handler = handler;
  }
  fromPhone(conn: string, message: SessionMessage): void {
    this.handler?.({ kind: 'fromPhone', conn, message });
  }
  phoneClosed(conn: string): void {
    this.handler?.({ kind: 'phoneClosed', conn });
  }
  /** 이 연결로 보낸 세션 메시지들. */
  toPhone(conn: string): SessionMessage[] {
    return this.sent.flatMap((frame) => (frame.kind === 'toPhone' && frame.conn === conn ? [frame.message] : []));
  }
  closed(conn: string): boolean {
    return this.sent.some((frame) => frame.kind === 'closePhone' && frame.conn === conn);
  }
}

export async function startEngine(config: Partial<EngineConfig> = {}) {
  const clock = new FakeClock();
  const link = new FakeLink();
  const port = new VirtualPort({ wait: (ms) => new Promise((resolve) => clock.setTimeout(resolve, ms)), paymentDelayMs: 1_000 });
  const engine = new KioskEngine({ kioskId: 'k1', port, link, clock, random: sequenceRandom(), config });
  await engine.start();
  return { clock, link, port, engine };
}
