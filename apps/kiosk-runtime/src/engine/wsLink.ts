import type { FromKiosk, ToKiosk } from '@phantom-hal/relay/frames';
import { parseToKiosk } from '@phantom-hal/relay/frames';
import type { RelayLink } from './deps';

/** relay에 키오스크로 붙는 WebSocket 링크. 끊기면 1초 뒤 다시 붙는다(임시 값). 보낼 틀은 열려 있을 때만 보낸다. */
export function webSocketRelayLink(relayUrl: string, kioskId: string, WebSocketImpl: typeof WebSocket = WebSocket): RelayLink & {
  close(): void;
} {
  let handler: ((frame: ToKiosk) => void) | null = null;
  let socket: WebSocket | null = null;
  let closed = false;

  const open = () => {
    const current = new WebSocketImpl(`${relayUrl}/kiosk?id=${encodeURIComponent(kioskId)}`);
    socket = current;
    current.addEventListener('message', (event) => {
      try {
        const frame = parseToKiosk(JSON.parse(String(event.data)) as unknown);
        if (frame !== null) handler?.(frame);
      } catch {
        // 모양이 틀린 글은 버린다.
      }
    });
    current.addEventListener('close', () => {
      if (!closed) setTimeout(open, 1_000);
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
    close() {
      closed = true;
      socket?.close();
    },
  };
}
