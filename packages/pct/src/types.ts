import type { CartLine, PaymentFailureReason, Port, Selections } from '@phantom-hal/protocol';

/** POS에 들어간 주문 한 줄(POS 흉내내기에서 읽은 것). */
export interface PosOrderLine {
  itemId: string;
  selections: Selections;
  quantity: number;
}

/**
 * POS 흉내내기를 들여다보고 조절하는 손잡이. 포트 폴더의 `pct.ts`가 만든다.
 * PCT는 포트의 말만 믿지 않고 POS 쪽에서 직접 확인한다(설계서: 검사는 POS 흉내내기에 대고 돈다).
 */
export interface PosProbe {
  /** POS에 들어간 주문들(넣은 순서). */
  orders(): Promise<PosOrderLine[][]>;
  /** POS가 직접 계산한 합계. */
  posTotal(lines: CartLine[]): Promise<number>;
  /** POS에서 품절을 바꾼다. 포트의 `onMenuChange`가 알려야 한다. */
  setSoldOut(itemId: string, soldOut: boolean): Promise<void>;
  /** 다음 결제의 결과. */
  setNextPayment(outcome: 'success' | PaymentFailureReason): Promise<void>;
}

/** 검사할 포트. 실행마다 `create`로 새 포트와 새 POS 흉내내기를 만든다. */
export interface PctTarget {
  name: string;
  create(): Promise<{ port: Port; pos: PosProbe; dispose?: () => void }>;
}

export interface PctRuleResult {
  id: number;
  title: string;
  ok: boolean;
  /** 본문이 끝까지 실행된 횟수. */
  runs: number;
  error?: string;
}

export interface PctReport {
  target: string;
  numRuns: number;
  results: PctRuleResult[];
  passed: number;
}
