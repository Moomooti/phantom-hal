/**
 * ports/<이름>/에 만드는 파일의 틀. 만든 포트는 protocol만 import한다(구조 규칙). pct는 타입으로만 쓴다.
 * 어댑터(`src/index.ts`)는 뼈대다. 실제 POS API로 채우는 일은 다음 단계의 Kiro 훅(AI)이 한다.
 */

export function packageJson(name: string): string {
  return `${JSON.stringify(
    {
      name: `@phantom-hal/port-${name}`,
      version: '0.0.0',
      private: true,
      type: 'module',
      exports: { '.': './src/index.ts', './pos': './src/posMock.ts' },
      scripts: { pct: `pnpm --dir ../.. pct ports/${name}`, test: 'vitest run --passWithNoTests', typecheck: 'tsc --noEmit' },
      dependencies: { '@phantom-hal/protocol': 'workspace:*' },
      devDependencies: { '@phantom-hal/pct': 'workspace:*', '@types/node': '^22.20.7', typescript: '^7.0.2', vitest: '^5.1.2' },
    },
    null,
    2,
  )}\n`;
}

export const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      lib: ['ES2022', 'DOM'],
      // 검사(pct)가 화면 부품(ui-shell, .tsx)을 함께 불러오므로 jsx 설정이 필요하다.
      jsx: 'react-jsx',
      types: ['node'],
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      isolatedModules: true,
      verbatimModuleSyntax: true,
      resolveJsonModule: true,
    },
    include: ['src', 'test', 'pct.ts'],
  },
  null,
  2,
)}\n`;

/** POS 흉내내기: 매핑으로 만든 메뉴 초안을 들고 POS처럼 동작한다(금액 계산, 주문, 가상 결제, 품절 알림). */
export const POS_MOCK = `import type { Menu } from '@phantom-hal/protocol';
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
`;

/** 어댑터 뼈대: getMenu만 채우고(매핑 초안의 메뉴), 나머지는 TODO로 던진다. */
export const ADAPTER_SKELETON = `import type { CartLine, MenuChange, PaidOrder, PaymentOutcome, PaymentRequest, Port, PricedCart } from '@phantom-hal/protocol';
import type { PosMock } from './posMock';

/**
 * 포트 어댑터 뼈대(porter가 만듦). 포트 층 함수 6개를 이 POS의 API로 구현한다.
 * getMenu는 매핑 초안으로 채웠다. 나머지는 다음 단계의 Kiro 훅(AI)이 채우고, PCT 9개를 통과해야 한다.
 * 금액은 POS가 계산한다(포트가 지어내지 않는다). 결제가 성공한 뒤에만 주문을 넣는다(PCT 5번).
 */
export function createPort(pos: PosMock): Port {
  const todo = (name: string): never => {
    throw new Error(\`TODO(porter): \${name} 를 이 POS의 API로 구현한다\`);
  };
  return {
    getMenu: async () => pos.products(),
    priceCart: async (_cart: CartLine[]): Promise<PricedCart> => todo('priceCart'),
    submitOrder: async (_order: PaidOrder): Promise<{ orderNumber: string }> => todo('submitOrder'),
    startPayment: async (_request: PaymentRequest): Promise<PaymentOutcome> => todo('startPayment'),
    onMenuChange: (_listener: (changes: MenuChange[]) => void): (() => void) => todo('onMenuChange'),
    callStaff: async (): Promise<void> => todo('callStaff'),
  };
}
`;

/** PCT 대상: 뼈대 어댑터 + POS 흉내내기. */
export function pctTarget(name: string): string {
  return `import type { PctTarget } from '@phantom-hal/pct';
import { createPort } from './src/index';
import { PosMock } from './src/posMock';

/** PCT 대상(porter가 만듦). \`pnpm pct ports/${name}\`가 이 파일을 읽는다. */
export const pctTarget: PctTarget = {
  name: '${name}',
  async create() {
    const pos = new PosMock();
    const toMock = (lines: { itemId: string; selections: Record<string, string[]>; quantity: number }[]) =>
      lines.map((line) => ({ code: line.itemId, options: line.selections, qty: line.quantity }));
    return {
      port: createPort(pos),
      pos: {
        orders: async () =>
          pos.orders().map((order) => order.map((line) => ({ itemId: line.code, selections: line.options, quantity: line.qty }))),
        posTotal: async (lines) => pos.total(toMock(lines)),
        setSoldOut: async (itemId, soldOut) => pos.setSoldOut(itemId, soldOut),
        setNextPayment: async (outcome) => {
          pos.nextCharge = outcome === 'success' ? 'approved' : outcome;
        },
      },
    };
  },
};
`;
}

/** 포트의 PCT 테스트: `pnpm test`에서도 9/9를 확인한다. */
export const PCT_TEST = `import { describe, expect, it } from 'vitest';
import { formatReport, runPct } from '@phantom-hal/pct';
import { pctTarget } from '../pct';

describe(\`\${pctTarget.name} 포트: PCT 9개\`, () => {
  it('HAL Ready: 9/9', async () => {
    const report = await runPct(pctTarget);
    expect(report.results.filter((result) => !result.ok).map((result) => \`\${result.id}: \${result.error}\`)).toEqual([]);
    expect(formatReport(report)).toContain('HAL Ready: 9/9');
  }, 300_000);
});
`;

export function readme(name: string, source: string, summary: string[]): string {
  return [
    `# 포트: ${name} (초안)`,
    '',
    `porter가 \`${source}\`의 자료로 만든 초안이다. 사람 승인 없이 배포하지 않는다(설계서: 사람이 승인하는 포트).`,
    '',
    '| 파일 | 내용 |',
    '|---|---|',
    '| `mapping.json` | 매핑 초안: 제조사 열 → 표준 메뉴 필드. 맞추지 못한 열(`unmapped`)과 빠진 필드(`missing`)를 확인한다. |',
    '| `menu.draft.json` | 매핑으로 만든 표준 메뉴 초안 |',
    '| `src/posMock.ts` | POS 흉내내기. PCT가 이것에 대고 돈다. |',
    '| `src/index.ts` | 어댑터 뼈대. getMenu만 채웠고 나머지는 TODO(다음 단계의 Kiro 훅) |',
    '| `pct.ts` | PCT 대상 |',
    '',
    '## porter 요약',
    ...summary.map((line) => `- ${line}`),
    '',
    `다시 검사: \`pnpm pct ports/${name}\``,
    '',
  ].join('\n');
}
