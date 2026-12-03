import type { FromKiosk, ToKiosk } from '@phantom-hal/relay/frames';

/** 시계와 타이머. 브라우저와 Node의 것을 쓰고, 테스트는 가짜 시계를 넘긴다. */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

/** 세션을 열 때의 값(4자리 코드, 재접속 토큰, QR 코드). 안전한 난수를 쓴다. */
export interface RandomSource {
  code4(): string;
  token(): string;
  qrCode(): string;
}

function randomBytes(count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const cryptoRandom: RandomSource = {
  code4: () => {
    // 0000~9999를 고르게 뽑는다(거부 표본).
    for (;;) {
      const [a, b] = randomBytes(2);
      const value = (a! << 8) | b!;
      if (value < 60_000) return String(value % 10_000).padStart(4, '0');
    }
  },
  token: () => hex(randomBytes(16)),
  qrCode: () => hex(randomBytes(8)),
};

/** relay와 틀을 주고받는 길. */
export interface RelayLink {
  send(frame: FromKiosk): void;
  onFrame(handler: (frame: ToKiosk) => void): void;
  /** [설계서 보완] relay와 붙었는지 알린다(붙으면 `true`). 없으면 늘 붙어 있는 것으로 본다(테스트, 체험 페이지의 브라우저 안 relay). */
  onStatus?(listener: (connected: boolean) => void): void;
}
