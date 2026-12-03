import type { SessionMessage } from '@phantom-hal/protocol';
import { parseSessionMessage } from '@phantom-hal/session-sync';
import { parseKioskText, parsePhoneText } from '@phantom-hal/relay/frames';
import type { FromKiosk, ToKiosk } from '@phantom-hal/relay/frames';
import type { RelayLink } from '@phantom-hal/kiosk-runtime/deps';
import type { PhoneConnection, PhoneLink, PhoneLinkHandlers } from '@phantom-hal/phone/deps';

/**
 * [설계서 보완] 체험 페이지용 브라우저 안 relay. 같은 페이지의 키오스크 엔진과 폰 컨트롤러를 잇는다.
 * apps/relay와 같은 규칙을 지킨다:
 * - 메시지는 글(JSON)로 바꿨다가 relay와 같은 검사(`parsePhoneText`, `parseKioskText`)를 지난 것만 넘긴다.
 * - 폰 → 키오스크: `join`은 언제나, `intent`·`end`는 키오스크가 `welcome`을 보낸 폰(`active`)일 때만.
 * - 키오스크 → 폰: 받아들이지 않은 폰에는 `end`(거부, 만료)만.
 * - 아무것도 저장하지 않는다. 전달은 다음 차례(microtask)에 해서 네트워크처럼 순서대로, 되부름 없이 간다.
 */
interface PhoneSlot {
  handlers: PhoneLinkHandlers;
}

interface Room {
  handler: ((frame: ToKiosk) => void) | null;
  phones: Map<string, PhoneSlot>;
  active: string | null;
  nextConn: number;
}

export interface MemoryRelay {
  /** 키오스크 엔진이 쓰는 링크. 같은 id로 두 번 부르면 예외. */
  kioskLink(kioskId: string): RelayLink;
  /** 폰 컨트롤러가 쓰는 링크. */
  phoneLink: PhoneLink;
}

export function createMemoryRelay(schedule: (fn: () => void) => void = queueMicrotask): MemoryRelay {
  const rooms = new Map<string, Room>();

  const toKiosk = (room: Room, frame: ToKiosk) => schedule(() => room.handler?.(frame));

  const closePhone = (room: Room, conn: string) => {
    const slot = room.phones.get(conn);
    if (slot === undefined) return;
    room.phones.delete(conn);
    if (room.active === conn) room.active = null;
    toKiosk(room, { kind: 'phoneClosed', conn });
    schedule(() => slot.handlers.onClose());
  };

  return {
    kioskLink(kioskId) {
      if (rooms.has(kioskId)) throw new Error(`kiosk already connected: ${kioskId}`);
      const room: Room = { handler: null, phones: new Map(), active: null, nextConn: 1 };
      rooms.set(kioskId, room);
      return {
        send(frame: FromKiosk) {
          const parsed = parseKioskText(JSON.stringify(frame));
          if (parsed === null) return;
          if (parsed.kind === 'closePhone') {
            closePhone(room, parsed.conn);
            return;
          }
          const slot = room.phones.get(parsed.conn);
          if (slot === undefined) return;
          const message = parsed.message;
          if (message.type === 'welcome') room.active = parsed.conn;
          if (message.type === 'end' && room.active === parsed.conn) room.active = null;
          if (room.active !== parsed.conn && message.type !== 'end') return;
          const copy = parseSessionMessage(JSON.parse(JSON.stringify(message)) as unknown);
          if (copy !== null) schedule(() => slot.handlers.onMessage(copy));
        },
        onFrame(handler) {
          room.handler = handler;
        },
      };
    },

    phoneLink(kioskId, handlers): PhoneConnection {
      const room = rooms.get(kioskId);
      if (room === undefined) {
        schedule(() => handlers.onClose());
        return { send: () => {}, close: () => {} };
      }
      const conn = `p${room.nextConn++}`;
      room.phones.set(conn, { handlers });
      schedule(() => {
        if (room.phones.has(conn)) handlers.onOpen();
      });
      return {
        send(message: SessionMessage) {
          if (!room.phones.has(conn)) return;
          const parsed = parsePhoneText(JSON.stringify(message));
          if (parsed === null || (parsed.type !== 'join' && room.active !== conn)) return;
          toKiosk(room, { kind: 'fromPhone', conn, message: parsed });
        },
        close() {
          closePhone(room, conn);
        },
      };
    },
  };
}
