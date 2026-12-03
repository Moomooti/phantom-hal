import { parseSessionMessage } from '@phantom-hal/session-sync';
import type { PhoneLink } from './deps';

/** 브라우저 WebSocket으로 relay(`/phone?kiosk=<id>`)에 붙는다. 받은 글은 모양 검사를 지난 것만 넘긴다. */
export function webSocketLink(relayUrl: string): PhoneLink {
  return (kioskId, handlers) => {
    const socket = new WebSocket(`${relayUrl}/phone?kiosk=${encodeURIComponent(kioskId)}`);
    socket.addEventListener('open', () => handlers.onOpen());
    socket.addEventListener('message', (event) => {
      try {
        const message = parseSessionMessage(JSON.parse(String(event.data)) as unknown);
        if (message !== null) handlers.onMessage(message);
      } catch {
        // 모양이 틀린 글은 버린다.
      }
    });
    socket.addEventListener('close', () => handlers.onClose());
    return {
      send: (message) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
      },
      close: () => socket.close(),
    };
  };
}
