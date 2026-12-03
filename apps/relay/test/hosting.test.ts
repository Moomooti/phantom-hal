import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createRelay, parseAllowedOrigins } from '../src/index';
import type { Relay, RelayLogEntry } from '../src/index';

/** [설계서 보완] 호스팅(Render 무료 웹 서비스)용: PORT, /health, 허용 Origin, 연결 살피기. */
let relay: Relay | null = null;
const logs: RelayLogEntry[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await relay?.close();
  relay = null;
  logs.length = 0;
});

const ALLOWED = 'https://moomooti.github.io,localhost';

/** `allowed`가 `null`이면 허용 목록 없이(로컬 데모처럼) 띄운다. */
async function start(allowed: string | null = ALLOWED, heartbeatMs?: number): Promise<number> {
  relay = await createRelay({
    port: 0,
    host: '127.0.0.1',
    allowOrigin: parseAllowedOrigins(allowed ?? undefined),
    log: (entry) => logs.push(entry),
    ...(heartbeatMs === undefined ? {} : { heartbeatMs }),
  });
  return relay.port;
}

/** 열리면 `open`, 거부되면 HTTP 상태 코드. */
function tryOpen(port: number, path: string, origin?: string): Promise<'open' | number> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, origin === undefined ? {} : { origin });
  sockets.push(socket);
  return new Promise((resolve) => {
    socket.once('open', () => resolve('open'));
    socket.once('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
    socket.once('error', () => resolve(0));
  });
}

describe('허용 Origin 목록', () => {
  const check = parseAllowedOrigins(ALLOWED)!;
  it('GitHub Pages와 localhost(모든 포트, 127.0.0.1, [::1])만 받는다', () => {
    for (const origin of ['https://moomooti.github.io', 'https://MooMooti.github.io/', 'http://localhost:5173', 'https://localhost', 'http://127.0.0.1:5175', 'http://[::1]:5174']) {
      expect(check(origin), origin).toBe(true);
    }
    for (const origin of [undefined, '', 'null', 'http://moomooti.github.io', 'https://evil.github.io', 'https://moomooti.github.io.evil.com', 'http://localhost.evil.com', 'http://192.168.0.10:5174']) {
      expect(check(origin), String(origin)).toBe(false);
    }
  });
  it('목록이 비어 있으면 검사하지 않는다(로컬 데모)', () => {
    expect(parseAllowedOrigins(undefined)).toBeUndefined();
    expect(parseAllowedOrigins(' , ')).toBeUndefined();
  });
});

describe('호스팅에서 도는 relay', () => {
  it('/health는 200 ok, 다른 경로는 404다. 내용은 없다', async () => {
    const port = await start();
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(200);
    expect(await health.text()).toBe('ok');
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(404);
  });

  it('허용된 Origin의 WebSocket만 열리고, 다른 Origin과 Origin 없는 요청은 403으로 거부되며 로그에는 사건만 남는다', async () => {
    const port = await start();
    expect(await tryOpen(port, '/kiosk?id=k1', 'https://moomooti.github.io')).toBe('open');
    expect(await tryOpen(port, '/phone?kiosk=k1', 'http://localhost:5174')).toBe('open');
    expect(await tryOpen(port, '/kiosk?id=k2', 'https://evil.example')).toBe(403);
    expect(await tryOpen(port, '/kiosk?id=k3')).toBe(403);
    const rejected = logs.filter((entry) => entry.event === 'originRejected');
    expect(rejected).toHaveLength(2);
    // 로그에는 Origin도, 키오스크 id도 남기지 않는다.
    expect(JSON.stringify(rejected)).not.toContain('evil');
    expect(JSON.stringify(rejected)).not.toContain('k2');
  });

  it('허용 목록이 없으면(로컬 데모) Origin 없이도 열린다', async () => {
    const port = await start(null);
    expect(await tryOpen(port, '/kiosk?id=k1')).toBe('open');
  });

  it('ping에 답하지 않는 연결은 살피기가 닫는다', async () => {
    const port = await start(ALLOWED, 50);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/kiosk?id=k1`, { origin: 'http://localhost', autoPong: false });
    sockets.push(socket);
    await new Promise((resolve) => socket.once('open', resolve));
    const closed = await new Promise<boolean>((resolve) => {
      socket.once('close', () => resolve(true));
      setTimeout(() => resolve(false), 2_000);
    });
    expect(closed).toBe(true);
    for (let i = 0; i < 50 && !logs.some((entry) => entry.event === 'kioskClose'); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(logs.map((entry) => entry.event)).toContain('kioskClose');
  });
});
