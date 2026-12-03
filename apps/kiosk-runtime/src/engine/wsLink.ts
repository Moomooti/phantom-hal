import type { FromKiosk, ToKiosk } from '@phantom-hal/relay/frames';
import { parseToKiosk } from '@phantom-hal/relay/frames';
import type { RelayLink } from './deps';

export interface WsLinkOptions {
  WebSocketImpl?: typeof WebSocket;
  /** 잠든 무료 서버를 깨우는 요청(`/health`). 테스트는 가짜를 넘긴다. */
  wake?: (url: string) => void;
  /** 다시 붙기까지 기다리는 시간(임시 값 1초). */
  retryMs?: number;
  /** 깨우는 요청을 다시 보내기까지 기다리는 시간(임시 값 15초). */
  wakeEveryMs?: number;
}

/** `ws(s)://호스트[:포트]/경로` → `http(s)://호스트[:포트]/health`. */
export function healthUrlOf(relayUrl: string): string {
  const url = new URL(relayUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = '/health';
  url.search = '';
  return url.toString();
}

const defaultWake = (url: string) => {
  // 응답은 읽지 않는다(다른 Origin이어도 되도록 no-cors). 요청이 가면 호스팅이 서버를 깨운다.
  void globalThis.fetch?.(url, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
};

/**
 * relay에 키오스크로 붙는 WebSocket 링크. 끊기면 다시 붙는다. 보낼 틀은 열려 있을 때만 보낸다.
 * [설계서 보완] 붙었는지를 알리고(`onStatus`), 붙지 못하는 동안 `/health`를 불러 잠든 무료 서버(Render)를 깨운다.
 */
export function webSocketRelayLink(relayUrl: string, kioskId: string, options: WsLinkOptions | typeof WebSocket = {}): RelayLink & {
  close(): void;
} {
  const opts: WsLinkOptions = typeof options === 'function' ? { WebSocketImpl: options } : options;
  const WebSocketImpl = opts.WebSocketImpl ?? WebSocket;
  const wake = opts.wake ?? defaultWake;
  const retryMs = opts.retryMs ?? 1_000;
  const wakeEveryMs = opts.wakeEveryMs ?? 15_000;
  const healthUrl = healthUrlOf(relayUrl);
  let handler: ((frame: ToKiosk) => void) | null = null;
  const statusListeners: ((connected: boolean) => void)[] = [];
  let connected = false;
  let socket: WebSocket | null = null;
  let closed = false;
  let lastWake = -Infinity;

  const setConnected = (next: boolean) => {
    if (connected === next) return;
    connected = next;
    for (const listener of statusListeners) listener(next);
  };

  const open = () => {
    const current = new WebSocketImpl(`${relayUrl}/kiosk?id=${encodeURIComponent(kioskId)}`);
    socket = current;
    current.addEventListener('open', () => setConnected(true));
    current.addEventListener('message', (event) => {
      try {
        const frame = parseToKiosk(JSON.parse(String(event.data)) as unknown);
        if (frame !== null) handler?.(frame);
      } catch {
        // 모양이 틀린 글은 버린다.
      }
    });
    current.addEventListener('close', () => {
      setConnected(false);
      if (closed) return;
      if (Date.now() - lastWake >= wakeEveryMs) {
        lastWake = Date.now();
        wake(healthUrl);
      }
      setTimeout(open, retryMs);
    });
  };
  open();

  return {
    send(frame: FromKiosk) {
      if (socket !== null && socket.readyState === WebSocketImpl.OPEN) socket.send(JSON.stringify(frame));
    },
    onFrame(next) {
      handler = next;
    },
    onStatus(listener) {
      statusListeners.push(listener);
      listener(connected);
    },
    close() {
      closed = true;
      socket?.close();
    },
  };
}
