import { createElement } from 'react';
import type { ComponentType } from 'react';
import type { Port } from '@phantom-hal/protocol';
import { CafePos, CafeVendorUi } from '@phantom-hal/kiosk-cafe';
import type { CafeChargeStatus } from '@phantom-hal/kiosk-cafe';
import { createCafePort } from '@phantom-hal/port-cafe';
import { createPort as createBurgerPort } from '@phantom-hal/port-burger';
import { PosMock as BurgerPos } from '@phantom-hal/port-burger/pos';
import type { MockChargeStatus } from '@phantom-hal/port-burger/pos';
import { BurgerVendorUi } from '@phantom-hal/kiosk-burger';

/** 데모 조절판이 쓰는 손잡이. 가게(POS)마다 할 수 있는 것이 다르다. */
export interface DemoControls {
  outcomes: string[];
  next(): string;
  setNext(outcome: string): void;
  toggles: { label: string; get(): boolean; set(on: boolean): void }[];
  actions: { label: string; run(): void }[];
}

/** 가상 카드 리더기(두 POS의 것이 같은 모양). 키오스크 몸체(?frame)가 켜고 누른다. */
export interface CardReaderHandle {
  enabled: boolean;
  readonly waiting: boolean;
  tap(): boolean;
  subscribe(listener: () => void): () => void;
}

/** 가게의 원래 화면(vendor UI)이 주문을 POS에 넣었을 때 알리는 것. */
export interface VendorOrderInfo {
  orderNo: string;
  itemCount: number;
  total: number;
}

export interface VendorUiProps {
  onOrderComplete?: (order: VendorOrderInfo) => void;
  onCartChange?: (hasItems: boolean) => void;
}

export interface StoreSetup {
  name: StoreName;
  port: Port;
  demo: DemoControls;
  /** [설계서 보완] 가게의 원래 화면. 세션이 없을 때 뜬다. POS를 직접 부른다(HAL 엔진을 거치지 않는다). */
  Vendor: ComponentType<VendorUiProps>;
  /** 원래 화면의 방향. [안] 키오스크 몸체는 세로로 서 있고, 화면 방향은 가게 화면을 따른다. */
  orientation: 'portrait' | 'landscape';
  /** 인스펙터의 포트 층 표시. */
  portName: string;
  cardReader: CardReaderHandle;
  /** POS에 마지막으로 들어간 주문번호(인스펙터의 POS 층). 없으면 `null`. */
  lastOrder(): string | null;
}

export const STORES = ['cafe', 'burger'] as const;
export type StoreName = (typeof STORES)[number];

/**
 * 포트 호스트가 불러올 가게. 가게마다 다른 것은 포트(와 데모 POS, 가게의 원래 화면)뿐이다(설계서).
 * - cafe: kiosks/cafe의 가상 POS + 원래 화면 + ports/cafe
 * - burger: ports/burger의 POS 흉내내기 + kiosks/burger의 원래 화면 + 훅 ①로 만든 ports/burger 어댑터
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
      Vendor: (props) => createElement(BurgerVendorUi, { pos, ...props }),
      orientation: 'landscape',
      portName: 'ports/burger',
      cardReader: pos.cardReader,
      // 포트와 원래 화면이 같은 번호 규칙(B-001…)을 쓴다.
      lastOrder: () => (pos.orders().length === 0 ? null : `B-${String(pos.orders().length).padStart(3, '0')}`),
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
    Vendor: (props) => createElement(CafeVendorUi, { pos, ...props }),
    orientation: 'portrait',
    portName: 'ports/cafe',
    cardReader: pos.cardReader,
    lastOrder: () => pos.orders().at(-1)?.orderNo ?? null,
  };
}
