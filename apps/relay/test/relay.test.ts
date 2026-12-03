import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { SessionMessage } from '@phantom-hal/protocol';
import { createRelay } from '../src/index';
import type { Relay, RelayLogEntry, ToKiosk } from '../src/index';

let relay: Relay | null = null;
const logs: RelayLogEntry[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await relay?.close();
  relay = null;
  logs.length = 0;
});

async function start(): Promise<number> {
  relay = await createRelay({ port: 0, host: '127.0.0.1', log: (entry) => logs.push(entry) });
  return relay.port;
}

/** 받은 글을 쌓아 두는 연결. */
interface Peer {
  socket: WebSocket;
  received: unknown[];
  closed: Promise<number>;
  next(count?: number): Promise<unknown[]>;
  send(value: unknown): void;
}

function connect(port: number, path: string): Promise<Peer> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  sockets.push(socket);
  const received: unknown[] = [];
  const waiters: (() => void)[] = [];
  socket.on('message', (data) => {
    received.push(JSON.parse(data.toString()) as unknown);
    for (const wake of waiters.splice(0)) wake();
  });
  const closed = new Promise<number>((resolve) => socket.on('close', (code) => resolve(code)));
  const peer: Peer = {
    socket,
    received,
    closed,
    async next(count = 1) {
      const deadline = Date.now() + 2_000;
      while (received.length < count && Date.now() < deadline) {
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 50);
        });
      }
      return received.slice(0, count);
    },
    send: (value) => socket.send(typeof value === 'string' ? value : JSON.stringify(value)),
  };
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(peer));
    socket.once('error', reject);
    socket.once('close', () => resolve(peer));
  });
}

const join: SessionMessage = { type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko' };
const intent: SessionMessage = { type: 'intent', baseVersion: 0, action: { kind: 'checkout' } };
const end: SessionMessage = { type: 'end', reason: 'busy' };
const welcomeLike = (): SessionMessage => ({
  type: 'welcome',
  storeName: 's',
  capabilities: ['dineIn'],
  menu: { store: { name: 's', currency: 'KRW', lang: 'ko' }, capabilities: ['dineIn'], categories: [], items: [] },
  state: {
    version: 0,
    screen: { categoryId: null, itemId: null },
    cart: [],
    orderType: 'dineIn',
    mode: 'senior',
    lang: 'ko',
    paymentStage: null,
    pairing: { status: 'confirmed' },
    idlePrompt: null,
    pricing: null,
    paymentMethod: null,
    cover: false,
    pricingError: false,
    assistantPrompt: null,
    menuVersion: 0,
  },
  reconnectToken: 't',
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe('중계 서버', () => {
  it('폰의 join을 연결 번호와 함께 키오스크에 전달하고, 키오스크의 welcome을 그 폰에 전달한다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const phone = await connect(port, '/phone?kiosk=k1');
    phone.send(join);
    const [frame] = (await kiosk.next()) as ToKiosk[];
    expect(frame).toEqual({ kind: 'fromPhone', conn: 'p1', message: join });
    kiosk.send({ kind: 'toPhone', conn: 'p1', message: welcomeLike() });
    expect(await phone.next()).toEqual([welcomeLike()]);
  });

  it('키오스크가 받아들이기 전(welcome 전)의 intent는 전달하지 않는다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const phone = await connect(port, '/phone?kiosk=k1');
    phone.send(intent);
    phone.send(join);
    await kiosk.next();
    await settle();
    expect(kiosk.received).toEqual([{ kind: 'fromPhone', conn: 'p1', message: join }]);
  });

  it('키오스크당 폰 하나: 두 번째 폰의 intent는 가지 않고, end(busy) 뒤 닫힌다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const first = await connect(port, '/phone?kiosk=k1');
    const second = await connect(port, '/phone?kiosk=k1');
    first.send(join);
    await kiosk.next();
    kiosk.send({ kind: 'toPhone', conn: 'p1', message: welcomeLike() });
    await first.next();
    second.send(join);
    await kiosk.next(2);
    second.send(intent);
    kiosk.send({ kind: 'toPhone', conn: 'p2', message: end });
    kiosk.send({ kind: 'closePhone', conn: 'p2' });
    expect(await second.next()).toEqual([end]);
    expect(await second.closed).toBe(1000);
    first.send(intent);
    await kiosk.next(4);
    const fromPhones = kiosk.received.filter((frame) => (frame as ToKiosk).kind === 'fromPhone');
    expect(kiosk.received).toContainEqual({ kind: 'phoneClosed', conn: 'p2' });
    expect(fromPhones.slice(1)).toEqual([
      { kind: 'fromPhone', conn: 'p2', message: join },
      { kind: 'fromPhone', conn: 'p1', message: intent },
    ]);
  });

  it('받아들이지 않은 폰에는 state를 보내지 않는다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const phone = await connect(port, '/phone?kiosk=k1');
    kiosk.send({ kind: 'toPhone', conn: 'p1', message: { type: 'state', state: welcomeLike().type === 'welcome' ? (welcomeLike() as Extract<SessionMessage, { type: 'welcome' }>).state : null } });
    await settle();
    expect(phone.received).toEqual([]);
  });

  it('모양이 틀리거나 허용하지 않는 종류는 버린다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const phone = await connect(port, '/phone?kiosk=k1');
    phone.send('not json');
    phone.send({ type: 'join', kioskId: 'k1', mode: 'senior', lang: 'ko', card: '1234-5678' });
    phone.send(welcomeLike()); // 폰은 welcome을 보낼 수 없다
    phone.send({ type: 'paymentResult', success: true, orderNumber: 'A-1' });
    await settle();
    expect(kiosk.received).toEqual([]);
  });

  it('폰이 끊기면 키오스크에 알리고, 키오스크가 끊기면 폰을 닫는다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const phone = await connect(port, '/phone?kiosk=k1');
    const other = await connect(port, '/phone?kiosk=k1');
    phone.socket.close();
    expect(await kiosk.next()).toEqual([{ kind: 'phoneClosed', conn: 'p1' }]);
    kiosk.socket.close();
    expect(await other.closed).toBe(4410);
  });

  it('키오스크가 없으면 폰을 닫고, 같은 id의 두 번째 키오스크는 거부한다', async () => {
    const port = await start();
    const lonely = await connect(port, '/phone?kiosk=none');
    expect(await lonely.closed).toBe(4404);
    await connect(port, '/kiosk?id=k1');
    const twin = await connect(port, '/kiosk?id=k1');
    expect(await twin.closed).toBe(4409);
  });

  it('로그에는 사건과 메시지 종류만 있고 내용(주문, 카드 정보)은 없다', async () => {
    const port = await start();
    const kiosk = await connect(port, '/kiosk?id=k1');
    const phone = await connect(port, '/phone?kiosk=k1');
    phone.send(join);
    await kiosk.next();
    kiosk.send({ kind: 'toPhone', conn: 'p1', message: welcomeLike() });
    await phone.next();
    phone.send({ type: 'intent', baseVersion: 0, action: { kind: 'addItem', itemId: 'secret-item', selections: {}, quantity: 1 } });
    await kiosk.next(2);
    expect(logs.length).toBeGreaterThan(0);
    for (const entry of logs) {
      expect(Object.keys(entry).every((key) => ['event', 'kioskId', 'type'].includes(key))).toBe(true);
    }
    expect(JSON.stringify(logs)).not.toContain('secret-item');
  });
});
