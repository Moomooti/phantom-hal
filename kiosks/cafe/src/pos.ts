import type { Menu } from '@phantom-hal/protocol';
import menuJson from '../menu.json';

/**
 * 데모용 가상 카페 POS. 이 가게는 메뉴를 JSON(표준 메뉴 형식, 영어 i18n 포함)으로 내보낸다(설계서: 카페(JSON)).
 * 주문·결제 API는 이 POS만의 모양이라 포트(`ports/cafe`)가 표준 포트 함수로 바꾼다.
 * 카드 정보와 개인정보는 만들지도 담지도 않는다. 해커톤 범위의 가상 결제다.
 */
export const CAFE_MENU = menuJson as Menu;

/** 이 POS의 주문 줄: 상품 코드, 고른 옵션(그룹 → 옵션), 개수. */
export interface CafeLine {
  sku: string;
  options: Record<string, string[]>;
  qty: number;
}

export interface CafeOrder {
  orderNo: string;
  lines: CafeLine[];
  takeout: boolean;
}

export type CafeChargeStatus = 'approved' | 'declined' | 'cancelled' | 'timeout' | 'error';

export type CafePosEvent = { type: 'stock'; sku: string; soldOut: boolean } | { type: 'price'; sku: string; price: number };

/** 데모·검사용 조절. */
export interface CafeDemo {
  /** 다음 결제의 결과. 한 번 쓰면 `approved`로 돌아간다. */
  nextCharge: CafeChargeStatus;
  /** 금액 계산 지연(밀리초). */
  quoteDelayMs: number;
  /** 금액 계산을 실패시킨다. */
  quoteFails: boolean;
  /** 다음 주문 넣기를 몇 번 실패시킬지. */
  orderFailures: number;
}

export interface CafePosOptions {
  /** 결제가 끝나기까지의 시간(밀리초). 0이면 바로 끝난다(검사용). */
  chargeDelayMs?: number;
  wait?: (ms: number) => Promise<void>;
}

/**
 * 가상 카드 리더기. 켜져 있으면 카드 결제가 `tap()`을 기다린다(60초가 지나면 시간 초과).
 * 카드 번호 같은 것은 없다. 누른 사실만 있다.
 */
export class CardReader {
  enabled = false;
  timeoutMs = 60_000;
  private resolve: ((tapped: boolean) => void) | null = null;
  private readonly listeners = new Set<() => void>();

  get waiting(): boolean {
    return this.resolve !== null;
  }

  waitForTap(wait: (ms: number) => Promise<void>): Promise<boolean> {
    this.resolve?.(false);
    return new Promise<boolean>((resolve) => {
      this.resolve = resolve;
      this.emit();
      void wait(this.timeoutMs).then(() => this.finish(resolve, false));
    });
  }

  /** 리더기를 눌렀다. 기다리는 결제가 없으면 아무 일도 없다. */
  tap(): boolean {
    const resolve = this.resolve;
    if (resolve === null) return false;
    this.finish(resolve, true);
    return true;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private finish(resolve: (tapped: boolean) => void, tapped: boolean): void {
    if (this.resolve !== resolve) return;
    this.resolve = null;
    resolve(tapped);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export class CafePos {
  private menu: Menu = structuredClone(CAFE_MENU);
  private readonly placed: CafeOrder[] = [];
  private readonly listeners = new Set<(event: CafePosEvent) => void>();
  private readonly chargeDelayMs: number;
  private readonly wait: (ms: number) => Promise<void>;
  readonly demo: CafeDemo = { nextCharge: 'approved', quoteDelayMs: 0, quoteFails: false, orderFailures: 0 };
  staffCalls = 0;

  constructor(options: CafePosOptions = {}) {
    this.chargeDelayMs = options.chargeDelayMs ?? 1_500;
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** 메뉴 내보내기(JSON). */
  async exportMenu(): Promise<Menu> {
    return structuredClone(this.menu);
  }

  /** 금액 계산(POS 기준): 가격 + 고른 옵션의 차액, × 개수. 할인은 없다. */
  async quote(lines: CafeLine[]): Promise<{ lines: { amount: number; discount: number }[]; total: number }> {
    if (this.demo.quoteDelayMs > 0) await this.wait(this.demo.quoteDelayMs);
    if (this.demo.quoteFails) throw new Error('quote unavailable');
    const priced = lines.map((line) => ({ amount: this.unitPrice(line) * line.qty, discount: 0 }));
    return { lines: priced, total: priced.reduce((sum, line) => sum + line.amount - line.discount, 0) };
  }

  /** POS 자체의 합계(검사용: 포트가 계산한 합계와 비교한다). */
  posTotal(lines: CafeLine[]): number {
    return lines.reduce((sum, line) => sum + this.unitPrice(line) * line.qty, 0);
  }

  /**
   * 결제(가상). 카드 단말기(`card`) 또는 폰 간편결제(`phone`).
   * 카드 리더기가 켜져 있으면(`cardReader.enabled`, 키오스크 몸체 화면) 카드 결제는 리더기를 누를 때까지 기다린다.
   */
  async charge(request: { channel: 'card' | 'phone'; total: number }): Promise<{ status: CafeChargeStatus }> {
    if (request.channel === 'card' && this.cardReader.enabled) {
      const tapped = await this.cardReader.waitForTap(this.wait);
      if (!tapped) return { status: 'timeout' };
    } else if (this.chargeDelayMs > 0) {
      await this.wait(this.chargeDelayMs);
    }
    const status = this.demo.nextCharge;
    this.demo.nextCharge = 'approved';
    return { status };
  }

  /** 가상 카드 리더기. 키오스크 몸체의 리더기를 누르면 `tap()`. */
  readonly cardReader = new CardReader();

  /** 주문 넣기. 결제가 끝난 주문만 넣어야 한다(포트의 책임). */
  async placeOrder(order: { lines: CafeLine[]; takeout: boolean }): Promise<{ orderNo: string }> {
    if (this.demo.orderFailures > 0) {
      this.demo.orderFailures -= 1;
      throw new Error('pos unavailable');
    }
    const orderNo = `C-${String(this.placed.length + 1).padStart(3, '0')}`;
    this.placed.push({ orderNo, lines: structuredClone(order.lines), takeout: order.takeout });
    return { orderNo };
  }

  /** 들어간 주문(검사·데모 확인용). */
  orders(): CafeOrder[] {
    return structuredClone(this.placed);
  }

  /** 품절·가격 변경을 알린다. */
  subscribe(listener: (event: CafePosEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  callStaff(): void {
    this.staffCalls += 1;
  }

  /** 데모·검사: POS에서 품절을 바꾼다. */
  setSoldOut(sku: string, soldOut: boolean): void {
    this.menu = { ...this.menu, items: this.menu.items.map((item) => (item.id === sku ? { ...item, soldOut } : item)) };
    for (const listener of this.listeners) listener({ type: 'stock', sku, soldOut });
  }

  /** 데모·검사: POS에서 가격을 바꾼다. */
  setPrice(sku: string, price: number): void {
    this.menu = { ...this.menu, items: this.menu.items.map((item) => (item.id === sku ? { ...item, price } : item)) };
    for (const listener of this.listeners) listener({ type: 'price', sku, price });
  }

  private unitPrice(line: CafeLine): number {
    const item = this.menu.items.find((candidate) => candidate.id === line.sku);
    if (item === undefined) return 0;
    let unit = item.price;
    for (const group of item.optionGroups) {
      for (const optionId of line.options[group.id] ?? []) unit += group.options.find((option) => option.id === optionId)?.priceDelta ?? 0;
    }
    return unit;
  }
}
