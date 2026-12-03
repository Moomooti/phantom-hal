import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import type { ToKiosk } from './frames';
import { MAX_FRAME_BYTES, parseKioskText, parsePhoneText } from './frames';
import type { OriginCheck } from './origins';

/**
 * 로그 한 줄. 메시지 내용(장바구니, 주문, 카드 정보)은 담지 않는다. 사건, 키오스크 id, 메시지 종류뿐이다.
 */
export interface RelayLogEntry {
  event: 'kioskOpen' | 'kioskClose' | 'kioskRejected' | 'phoneOpen' | 'phoneClose' | 'phoneRejected' | 'forward' | 'drop' | 'originRejected';
  kioskId: string;
  type?: string;
}

export interface RelayOptions {
  port: number;
  host?: string;
  log?: (entry: RelayLogEntry) => void;
  /** [설계서 보완] 허용 Origin 검사(`parseAllowedOrigins`). 없으면 모두 받는다(로컬 데모). 거부하면 403으로 닫는다. */
  allowOrigin?: OriginCheck;
  /** [설계서 보완] 연결 살피기 주기. 호스팅의 프록시가 조용한 연결을 끊지 않게 ping을 보내고, 답이 없는 연결은 닫는다. 기본 30초(임시). */
  heartbeatMs?: number;
}

export interface Relay {
  port: number;
  close(): Promise<void>;
}

interface KioskRoom {
  socket: WebSocket;
  phones: Map<string, WebSocket>;
  /** 키오스크가 `welcome`을 보낸 폰. 키오스크당 하나다. */
  active: string | null;
  nextConn: number;
}

/**
 * 중계 서버. 짝을 맺고 메시지를 전달할 뿐이다. 상태(세션)를 들지 않고, 아무것도 저장하지 않는다.
 * - 키오스크: `/kiosk?id=<kioskId>`. 같은 id가 이미 있으면 거부한다.
 * - 폰: `/phone?kiosk=<kioskId>`. 그 키오스크가 없으면 닫는다.
 * - 폰 → 키오스크: `join`은 언제나, `intent`·`end`는 키오스크가 받아들인 폰(`active`)일 때만.
 * - 키오스크 → 폰: `welcome`, `state`, `menuChanged`, `paymentResult`, `end`만.
 */
export function createRelay(options: RelayOptions): Promise<Relay> {
  const log = options.log ?? (() => {});
  const rooms = new Map<string, KioskRoom>();
  const http = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://relay').pathname;
    // [설계서 보완] 헬스체크(호스팅이 살아 있는지 보고, 잠든 무료 서버를 깨우는 데도 쓴다). 내용은 없다.
    if (path === '/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : 'ok');
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('not found');
  });
  const server = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  http.on('upgrade', (request, socket, head) => {
    if (options.allowOrigin !== undefined && !options.allowOrigin(request.headers.origin)) {
      log({ event: 'originRejected', kioskId: '-' });
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    server.handleUpgrade(request, socket, head, (client) => server.emit('connection', client, request));
  });
  // 살피기: 지난 ping에 답(pong)이 없던 연결은 닫는다.
  const alive = new WeakMap<WebSocket, boolean>();
  const heartbeat = setInterval(() => {
    for (const client of server.clients) {
      if (alive.get(client) === false) {
        client.terminate();
        continue;
      }
      alive.set(client, false);
      client.ping();
    }
  }, options.heartbeatMs ?? 30_000);
  heartbeat.unref();

  const sendToKiosk = (room: KioskRoom, frame: ToKiosk): void => {
    if (room.socket.readyState === WebSocket.OPEN) room.socket.send(JSON.stringify(frame));
  };

  function onKiosk(socket: WebSocket, kioskId: string): void {
    if (rooms.has(kioskId)) {
      log({ event: 'kioskRejected', kioskId });
      socket.close(4409, 'kiosk already connected');
      return;
    }
    const room: KioskRoom = { socket, phones: new Map(), active: null, nextConn: 1 };
    rooms.set(kioskId, room);
    log({ event: 'kioskOpen', kioskId });
    socket.on('message', (data) => {
      const frame = parseKioskText(data.toString());
      if (frame === null) {
        log({ event: 'drop', kioskId });
        return;
      }
      const phone = room.phones.get(frame.conn);
      if (frame.kind === 'closePhone') {
        if (room.active === frame.conn) room.active = null;
        phone?.close(1000, 'closed by kiosk');
        return;
      }
      if (phone === undefined || phone.readyState !== WebSocket.OPEN) return;
      if (frame.message.type === 'welcome') room.active = frame.conn;
      if (frame.message.type === 'end' && room.active === frame.conn) room.active = null;
      // 받아들이지 않은 폰에는 `end`(거부, 만료)만 보낸다.
      if (room.active !== frame.conn && frame.message.type !== 'end') {
        log({ event: 'drop', kioskId, type: frame.message.type });
        return;
      }
      phone.send(JSON.stringify(frame.message));
      log({ event: 'forward', kioskId, type: frame.message.type });
    });
    socket.on('close', () => {
      if (rooms.get(kioskId) === room) rooms.delete(kioskId);
      for (const phone of room.phones.values()) phone.close(4410, 'kiosk left');
      log({ event: 'kioskClose', kioskId });
    });
  }

  function onPhone(socket: WebSocket, kioskId: string): void {
    const room = rooms.get(kioskId);
    if (room === undefined) {
      log({ event: 'phoneRejected', kioskId });
      socket.close(4404, 'no kiosk');
      return;
    }
    const conn = `p${room.nextConn++}`;
    room.phones.set(conn, socket);
    log({ event: 'phoneOpen', kioskId });
    socket.on('message', (data) => {
      const message = parsePhoneText(data.toString());
      const allowed = message !== null && (message.type === 'join' || room.active === conn);
      if (!allowed) {
        log({ event: 'drop', kioskId, type: message?.type });
        return;
      }
      sendToKiosk(room, { kind: 'fromPhone', conn, message });
      log({ event: 'forward', kioskId, type: message.type });
    });
    socket.on('close', () => {
      room.phones.delete(conn);
      if (room.active === conn) room.active = null;
      sendToKiosk(room, { kind: 'phoneClosed', conn });
      log({ event: 'phoneClose', kioskId });
    });
  }

  server.on('connection', (socket: WebSocket, request: IncomingMessage) => {
    alive.set(socket, true);
    socket.on('pong', () => alive.set(socket, true));
    const url = new URL(request.url ?? '/', 'http://relay');
    if (url.pathname === '/kiosk') {
      const id = url.searchParams.get('id');
      if (id === null || id === '') socket.close(4400, 'missing id');
      else onKiosk(socket, id);
    } else if (url.pathname === '/phone') {
      const id = url.searchParams.get('kiosk');
      if (id === null || id === '') socket.close(4400, 'missing kiosk');
      else onPhone(socket, id);
    } else {
      socket.close(4400, 'unknown path');
    }
  });

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, options.host, () => {
      const address = http.address() as AddressInfo;
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(heartbeat);
            for (const client of server.clients) client.terminate();
            server.close(() => {
              http.closeAllConnections();
              http.close(() => done());
            });
          }),
      });
    });
  });
}
