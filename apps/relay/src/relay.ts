import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import type { ToKiosk } from './frames';
import { MAX_FRAME_BYTES, parseKioskText, parsePhoneText } from './frames';

/**
 * 로그 한 줄. 메시지 내용(장바구니, 주문, 카드 정보)은 담지 않는다. 사건, 키오스크 id, 메시지 종류뿐이다.
 */
export interface RelayLogEntry {
  event: 'kioskOpen' | 'kioskClose' | 'kioskRejected' | 'phoneOpen' | 'phoneClose' | 'phoneRejected' | 'forward' | 'drop';
  kioskId: string;
  type?: string;
}

export interface RelayOptions {
  port: number;
  host?: string;
  log?: (entry: RelayLogEntry) => void;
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
  const server = new WebSocketServer({ port: options.port, host: options.host, maxPayload: MAX_FRAME_BYTES });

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
    server.once('error', reject);
    server.once('listening', () => {
      const address = server.address() as AddressInfo;
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            for (const client of server.clients) client.terminate();
            server.close(() => done());
          }),
      });
    });
  });
}
