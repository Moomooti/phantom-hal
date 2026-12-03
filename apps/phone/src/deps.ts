import type { SessionMessage } from '@phantom-hal/protocol';

/** 시계. 테스트는 가짜 시계를 넘긴다. */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** relay와의 연결 하나. */
export interface PhoneConnection {
  send(message: SessionMessage): void;
  close(): void;
}

export interface PhoneLinkHandlers {
  onOpen(): void;
  onMessage(message: SessionMessage): void;
  onClose(): void;
}

/** relay에 붙는 방법. 브라우저는 WebSocket, 테스트는 가짜를 쓴다. */
export type PhoneLink = (kioskId: string, handlers: PhoneLinkHandlers) => PhoneConnection;

/**
 * 고정 환율 표(설정 파일 `rates.json`, 임시 값. 설계서: 환율은 예시). [설계서 보완]
 * `rates`: 가게 통화 → (표시 통화 → 1 가게 통화의 값). `langCurrency`: 언어 → 표시 통화.
 */
export interface RateTable {
  rates: Record<string, Record<string, number>>;
  langCurrency: Record<string, string>;
}
