import { afterEach, describe, expect, it } from 'vitest';
import { healthUrlOf, webSocketRelayLink } from '../src/engine/wsLink';
import { KioskEngine } from '../src/engine/engine';
import { VirtualPort } from '../src/ports/virtual';
import { phoneJoinUrl } from '../src/ui/App';
import { FakeClock, sequenceRandom } from './harness';

/**
 * [설계서 보완] 키오스크의 relay 링크: 붙었는지 알리고, 못 붙는 동안 `/health`로 잠든 무료 서버를 깨우며 다시 붙는다.
 * 브라우저 WebSocket 대신 가짜를 쓴다.
 */
type Listener = (event: { data?: unknown }) => void;

class FakeSocket {
  static readonly OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  private listeners = new Map<string, Listener[]>();
  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.fire('close');
  }
  fire(type: string, event: { data?: unknown } = {}) {
    if (type === 'open') this.readyState = FakeSocket.OPEN;
    if (type === 'close') this.readyState = 3;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  FakeSocket.instances = [];
});

describe('relay 링크', () => {
  it('health 주소: wss → https, ws → http, 경로는 /health', () => {
    expect(healthUrlOf('wss://phantom-hal-relay.onrender.com')).toBe('https://phantom-hal-relay.onrender.com/health');
    expect(healthUrlOf('ws://192.168.0.5:8787')).toBe('http://192.168.0.5:8787/health');
  });

  it('붙기 전에는 끊김, 열리면 붙음을 알린다. 못 붙으면 /health로 깨우고(15초에 한 번) 다시 붙는다', async () => {
    const woke: string[] = [];
    const link = webSocketRelayLink('wss://relay.test', 'cafe-1', {
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
      wake: (url) => woke.push(url),
      retryMs: 5,
    });
    const statuses: boolean[] = [];
    link.onStatus!((connected) => statuses.push(connected));
    expect(statuses).toEqual([false]);
    expect(FakeSocket.instances[0]!.url).toBe('wss://relay.test/kiosk?id=cafe-1');
    // 잠든 서버: 연결이 바로 닫힌다.
    FakeSocket.instances[0]!.fire('close');
    await wait(20);
    FakeSocket.instances.at(-1)!.fire('close');
    await wait(20);
    expect(woke).toEqual(['https://relay.test/health']);
    expect(FakeSocket.instances.length).toBeGreaterThanOrEqual(3);
    // 깨어나 열린다.
    FakeSocket.instances.at(-1)!.fire('open');
    expect(statuses).toEqual([false, true]);
    link.send({ kind: 'closePhone', conn: 'p1' });
    expect(FakeSocket.instances.at(-1)!.sent).toEqual([JSON.stringify({ kind: 'closePhone', conn: 'p1' })]);
    link.close();
    expect(statuses).toEqual([false, true, false]);
  });

  it('엔진은 링크가 붙기 전까지 relay를 connecting으로, 붙으면 connected로 보인다. 상태를 알리지 않는 링크는 늘 connected', async () => {
    let report: (connected: boolean) => void = () => {};
    const clock = new FakeClock();
    const engine = new KioskEngine({
      kioskId: 'k1',
      port: new VirtualPort(),
      link: { send: () => {}, onFrame: () => {}, onStatus: (listener) => (report = listener) },
      clock,
      random: sequenceRandom(),
    });
    await engine.start();
    expect(engine.snapshot().relay).toBe('connecting');
    report(true);
    expect(engine.snapshot().relay).toBe('connected');
    report(false);
    expect(engine.snapshot().relay).toBe('connecting');
    const plain = new KioskEngine({ kioskId: 'k2', port: new VirtualPort(), link: { send: () => {}, onFrame: () => {} }, clock, random: sequenceRandom() });
    await plain.start();
    expect(plain.snapshot().relay).toBe('connected');
    engine.stop();
    plain.stop();
  });

  it('QR 주소는 Pages의 폰 페이지(https)에 키오스크 id와 한 번 쓰는 코드를 붙인다', () => {
    expect(phoneJoinUrl('https://moomooti.github.io/phantom-hal/phone', 'cafe-a1b2c3', 'f00d')).toBe(
      'https://moomooti.github.io/phantom-hal/phone/?k=cafe-a1b2c3&q=f00d',
    );
    expect(phoneJoinUrl('https://moomooti.github.io/phantom-hal/phone/', 'k 1', 'q&1')).toBe(
      'https://moomooti.github.io/phantom-hal/phone/?k=k%201&q=q%261',
    );
  });
});
