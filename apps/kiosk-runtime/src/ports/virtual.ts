import type {
  CartLine,
  Menu,
  MenuChange,
  PaidOrder,
  PaymentFailureReason,
  PaymentOutcome,
  PaymentRequest,
  Port,
  PricedCart,
} from '@phantom-hal/protocol';
import { HARU_CAFE_MENU } from './haruCafe';

/** 다음 결제의 결과. 데모 조절판에서 바꾼다. */
export type DemoOutcome = 'success' | PaymentFailureReason;

export interface VirtualPortOptions {
  menu?: Menu;
  /** 결제가 끝나기까지의 시간(밀리초). 카드 단말기 대기와 폰 간편결제를 흉내 낸다. */
  paymentDelayMs?: number;
  /** 시간을 기다리는 함수. 테스트는 가짜 시계를 넘긴다. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * 가상 결제 포트. 포트 6개 함수를 흉내 내고, 결제·금액 계산·주문 넣기의 결과를 데모 조절로 바꿀 수 있다.
 * 카드 정보와 개인정보는 만들지도 담지도 않는다. 해커톤 범위(설계서: 가상 결제로 성공·실패를 재현).
 */
export class VirtualPort implements Port {
  private menu: Menu;
  private listeners = new Set<(changes: MenuChange[]) => void>();
  private orderCount = 0;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly paymentDelayMs: number;

  /** 데모 조절 */
  readonly demo = {
    nextOutcome: 'success' as DemoOutcome,
    /** 금액 계산 지연(밀리초). 키오스크의 제한 시간(5초)보다 길게 하면 실패 안내가 뜬다. */
    priceDelayMs: 0,
    /** 금액 계산을 실패시킨다. */
    priceFails: false,
    /** 다음 `submitOrder`를 몇 번 실패시킬지. */
    submitFailures: 0,
  };
  /** 직원 호출 횟수(데모·테스트 확인용). */
  staffCalls = 0;
  /** POS에 들어간 주문(데모·테스트 확인용). 항목·옵션·수량만 있다. */
  readonly orders: PaidOrder[] = [];

  constructor(options: VirtualPortOptions = {}) {
    this.menu = structuredClone(options.menu ?? HARU_CAFE_MENU);
    this.paymentDelayMs = options.paymentDelayMs ?? 1500;
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getMenu(): Promise<Menu> {
    return structuredClone(this.menu);
  }

  async priceCart(cart: CartLine[]): Promise<PricedCart> {
    if (this.demo.priceDelayMs > 0) await this.wait(this.demo.priceDelayMs);
    if (this.demo.priceFails) throw new Error('pricing unavailable');
    const lines = cart.map((line) => {
      const item = this.menu.items.find((candidate) => candidate.id === line.itemId);
      let unit = item?.price ?? 0;
      for (const group of item?.optionGroups ?? []) {
        for (const optionId of line.selections[group.id] ?? []) {
          unit += group.options.find((option) => option.id === optionId)?.priceDelta ?? 0;
        }
      }
      return { lineId: line.lineId, amount: unit * line.quantity, discount: 0 };
    });
    return { lines, total: lines.reduce((sum, line) => sum + line.amount - line.discount, 0) };
  }

  async submitOrder(order: PaidOrder): Promise<{ orderNumber: string }> {
    if (this.demo.submitFailures > 0) {
      this.demo.submitFailures -= 1;
      throw new Error('pos unavailable');
    }
    this.orders.push(structuredClone(order));
    this.orderCount += 1;
    return { orderNumber: `A-${String(this.orderCount).padStart(3, '0')}` };
  }

  async startPayment(request: PaymentRequest): Promise<PaymentOutcome> {
    await this.wait(this.paymentDelayMs);
    const outcome = this.demo.nextOutcome;
    this.demo.nextOutcome = 'success';
    // 승인 정보는 가상 값이다. 카드 번호 같은 것은 없다.
    return outcome === 'success' ? { ok: true, approval: { virtual: true, method: request.method } } : { ok: false, reason: outcome };
  }

  onMenuChange(listener: (changes: MenuChange[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async callStaff(): Promise<void> {
    this.staffCalls += 1;
  }

  /** 데모: POS에서 품절·가격이 바뀐 것처럼 알린다. */
  change(changes: MenuChange[]): void {
    this.menu = {
      ...this.menu,
      items: this.menu.items.map((item) => {
        let next = item;
        for (const change of changes) {
          if (change.itemId !== item.id) continue;
          next = change.kind === 'soldOut' ? { ...next, soldOut: change.soldOut } : { ...next, price: change.price };
        }
        return next;
      }),
    };
    for (const listener of this.listeners) listener(structuredClone(changes));
  }
}
