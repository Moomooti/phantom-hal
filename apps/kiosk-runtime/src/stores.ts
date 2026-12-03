import type { Port } from '@phantom-hal/protocol';
import { CafePos } from '@phantom-hal/kiosk-cafe';
import type { CafeChargeStatus } from '@phantom-hal/kiosk-cafe';
import { createCafePort } from '@phantom-hal/port-cafe';
import { createPort as createBurgerPort } from '@phantom-hal/port-burger';
import { PosMock as BurgerPos } from '@phantom-hal/port-burger/pos';
import type { MockChargeStatus } from '@phantom-hal/port-burger/pos';

/** 데모 조절판이 쓰는 손잡이. 가게(POS)마다 할 수 있는 것이 다르다. */
export interface DemoControls {
  outcomes: string[];
  next(): string;
  setNext(outcome: string): void;
  toggles: { label: string; get(): boolean; set(on: boolean): void }[];
  actions: { label: string; run(): void }[];
}

export interface StoreSetup {
  name: string;
  port: Port;
  demo: DemoControls;
}

export const STORES = ['cafe', 'burger'] as const;
export type StoreName = (typeof STORES)[number];

/**
 * 포트 호스트가 불러올 가게. 가게마다 다른 것은 포트(와 데모 POS)뿐이다(설계서).
 * - cafe: kiosks/cafe의 가상 POS + ports/cafe
 * - burger: ports/burger의 POS 흉내내기 + 훅 ①로 만든 ports/burger 어댑터
 */
export function createStore(name: StoreName): StoreSetup {
  if (name === 'burger') {
    const pos = new BurgerPos();
    const soldOut = (code: string) => pos.products().items.find((item) => item.id === code)?.soldOut === true;
    return {
      name,
      port: createBurgerPort(pos),
      demo: {
        outcomes: ['approved', 'declined', 'cancelled', 'timeout', 'error'],
        next: () => pos.nextCharge,
        setNext: (outcome) => {
          pos.nextCharge = outcome as MockChargeStatus;
        },
        toggles: [{ label: '클래식 버거 품절', get: () => soldOut('B001'), set: (on) => pos.setSoldOut('B001', on) }],
        actions: [],
      },
    };
  }
  const pos = new CafePos();
  let americanoSoldOut = false;
  return {
    name,
    port: createCafePort(pos),
    demo: {
      outcomes: ['approved', 'declined', 'cancelled', 'timeout', 'error'],
      next: () => pos.demo.nextCharge,
      setNext: (outcome) => {
        pos.demo.nextCharge = outcome as CafeChargeStatus;
      },
      toggles: [
        { label: '금액 지연 8초', get: () => pos.demo.quoteDelayMs > 0, set: (on) => (pos.demo.quoteDelayMs = on ? 8_000 : 0) },
        { label: '금액 계산 실패', get: () => pos.demo.quoteFails, set: (on) => (pos.demo.quoteFails = on) },
        {
          label: '아메리카노 품절',
          get: () => americanoSoldOut,
          set: (on) => {
            americanoSoldOut = on;
            pos.setSoldOut('americano', on);
          },
        },
      ],
      actions: [{ label: '주문 넣기 3번 실패', run: () => (pos.demo.orderFailures = 3) }],
    },
  };
}
