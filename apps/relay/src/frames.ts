import type { SessionMessage } from '@phantom-hal/protocol';
import { parseSessionMessage } from '@phantom-hal/session-sync';

/**
 * 키오스크와 relay 사이의 틀. 폰 연결마다 번호(`conn`)를 붙여 키오스크가 누구에게 답할지 알게 한다. [안]
 * 폰은 틀 없이 세션 메시지만 주고받는다.
 */
export type ToKiosk =
  | { kind: 'fromPhone'; conn: string; message: SessionMessage }
  | { kind: 'phoneClosed'; conn: string };

export type FromKiosk =
  | { kind: 'toPhone'; conn: string; message: SessionMessage }
  | { kind: 'closePhone'; conn: string };

/** 한 메시지의 최대 크기(임시 값). */
export const MAX_FRAME_BYTES = 64 * 1024;

/** 폰 → 키오스크로 전달하는 메시지 종류. */
export const FROM_PHONE: ReadonlySet<SessionMessage['type']> = new Set(['join', 'intent', 'end']);
/** 키오스크 → 폰으로 전달하는 메시지 종류. */
export const TO_PHONE: ReadonlySet<SessionMessage['type']> = new Set(['welcome', 'state', 'menuChanged', 'paymentResult', 'end']);

function parseJson(text: string): unknown {
  if (text.length > MAX_FRAME_BYTES) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** 폰이 보낸 글을 세션 메시지로. 모양이 틀리거나 폰이 보낼 수 없는 종류면 `null`. */
export function parsePhoneText(text: string): SessionMessage | null {
  const message = parseSessionMessage(parseJson(text));
  return message !== null && FROM_PHONE.has(message.type) ? message : null;
}

/** 키오스크가 보낸 글을 틀로. 모양이 틀리면 `null`. */
export function parseKioskText(text: string): FromKiosk | null {
  const value = parseJson(text);
  if (typeof value !== 'object' || value === null) return null;
  const frame = value as Record<string, unknown>;
  if (typeof frame.conn !== 'string') return null;
  if (frame.kind === 'closePhone' && Object.keys(frame).length === 2) return { kind: 'closePhone', conn: frame.conn };
  if (frame.kind === 'toPhone' && Object.keys(frame).length === 3) {
    const message = parseSessionMessage(frame.message);
    if (message === null || !TO_PHONE.has(message.type)) return null;
    return { kind: 'toPhone', conn: frame.conn, message };
  }
  return null;
}

/** 키오스크 쪽에서 relay가 보낸 틀을 읽는다(엔진이 쓴다). 모양이 틀리면 `null`. */
export function parseToKiosk(value: unknown): ToKiosk | null {
  if (typeof value !== 'object' || value === null) return null;
  const frame = value as Record<string, unknown>;
  if (typeof frame.conn !== 'string') return null;
  if (frame.kind === 'phoneClosed') return { kind: 'phoneClosed', conn: frame.conn };
  if (frame.kind === 'fromPhone') {
    const message = parseSessionMessage(frame.message);
    return message === null || !FROM_PHONE.has(message.type) ? null : { kind: 'fromPhone', conn: frame.conn, message };
  }
  return null;
}
