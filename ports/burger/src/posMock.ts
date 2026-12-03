import type { Menu } from '@phantom-hal/protocol';
import menuDraft from '../menu.draft.json';

/**
 * POS 흉내내기(porter가 만듦). 자료(매핑 초안의 메뉴)로 POS처럼 동작한다. PCT는 이것에 대고 돈다.
 * API 문서가 있으면 그 모양으로 바꾼다(다음 단계의 AI 훅).
 */
export interface MockLine {
  code: string;
  options: Record<string, string[]>;
  qty: number;
}

export type MockChargeStatus = 'approved' | 'declined' | 'cancelled' | 'timeout' | 'error';

/**
 * 가상 카드 리더기(데모 키오스크 몸체용). 켜져 있으면 카드 결제가 `tap()`을 기다린다(60초가 지나면 시간 초과).
 * 카드 번호 같은 것은 없다. 누른 사실만 있다.
 */
export class MockCardReader {
  enabled = false;
  timeoutMs = 60_000;
  private resolve: ((tapped: boolean) => void) | null = null;
  private readonly listeners = new Set<() => void>();

  get waiting(): boolean {
    return this.resolve !== null;
  }

  waitForTap(): Promise<boolean> {
    this.resolve?.(false);
    return new Promise<boolean>((resolve) => {
      this.resolve = resolve;
      this.emit();
      setTimeout(() => this.finish(resolve, false), this.timeoutMs);
    });
  }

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

export class PosMock {
  private menu: Menu = structuredClone(menuDraft as Menu);
  private readonly placed: MockLine[][] = [];
  private readonly listeners = new Set<(code: string, soldOut: boolean) => void>();
  nextCharge: MockChargeStatus = 'approved';
  readonly cardReader = new MockCardReader();

  products(): Menu {
    return structuredClone(this.menu);
  }

  unitPrice(line: MockLine): number {
    const item = this.menu.items.find((candidate) => candidate.id === line.code);
    let unit = item?.price ?? 0;
    for (const group of item?.optionGroups ?? []) {
      for (const id of line.options[group.id] ?? []) unit += group.options.find((option) => option.id === id)?.priceDelta ?? 0;
    }
    return unit;
  }

  total(lines: MockLine[]): number {
    return lines.reduce((sum, line) => sum + this.unitPrice(line) * line.qty, 0);
  }

  /** 결제(가상). 카드 리더기가 켜져 있으면 카드 결제는 리더기를 누를 때까지 기다린다. */
  async charge(channel: 'card' | 'phone' = 'card'): Promise<MockChargeStatus> {
    if (channel === 'card' && this.cardReader.enabled && !(await this.cardReader.waitForTap())) return 'timeout';
    const status = this.nextCharge;
    this.nextCharge = 'approved';
    return status;
  }

  place(lines: MockLine[]): string {
    this.placed.push(structuredClone(lines));
    return String(this.placed.length);
  }

  orders(): MockLine[][] {
    return structuredClone(this.placed);
  }

  onStock(listener: (code: string, soldOut: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setSoldOut(code: string, soldOut: boolean): void {
    this.menu = { ...this.menu, items: this.menu.items.map((item) => (item.id === code ? { ...item, soldOut } : item)) };
    for (const listener of this.listeners) listener(code, soldOut);
  }
}
