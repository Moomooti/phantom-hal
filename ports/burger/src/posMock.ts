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

export class PosMock {
  private menu: Menu = structuredClone(menuDraft as Menu);
  private readonly placed: MockLine[][] = [];
  private readonly listeners = new Set<(code: string, soldOut: boolean) => void>();
  nextCharge: MockChargeStatus = 'approved';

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

  charge(): MockChargeStatus {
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
