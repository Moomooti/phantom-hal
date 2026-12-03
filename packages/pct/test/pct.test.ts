import { describe, expect, it } from 'vitest';
import { formatReport, runPct } from '../src/index';
import { referenceTarget } from './reference';
import type { Flaws } from './reference';

describe('PCT 9개: 규칙을 지킨 기준 포트', () => {
  it('9개를 모두 300번씩 통과하고 "HAL Ready: 9/9"를 찍는다', async () => {
    const report = await runPct(referenceTarget());
    expect(report.results.filter((result) => !result.ok).map((result) => `${result.id}: ${result.error}`)).toEqual([]);
    expect(report.results.map((result) => result.runs)).toEqual(Array(9).fill(300));
    expect(formatReport(report)).toContain('HAL Ready: 9/9');
  }, 300_000);
});

describe('PCT가 실제로 잡는다: 규칙을 어긴 포트', () => {
  const cases: [string, Flaws, number][] = [
    ['같은 층에 같은 id', { duplicateId: true }, 1],
    ['POS에 수량을 1로 넣음', { dropQuantity: true }, 2],
    ['합계가 POS와 다름', { wrongTotal: true }, 3],
    ['품절을 알리지 않음', { silentMenuChange: true }, 4],
    ['결제 전에 POS에 주문을 넣음', { orderBeforePayment: true }, 5],
  ];
  for (const [label, flaws, rule] of cases) {
    it(`${label} → ${rule}번 실패`, async () => {
      const report = await runPct(referenceTarget(flaws), { numRuns: 50, only: [rule] });
      expect(report.results).toHaveLength(1);
      expect(report.results[0]!.ok).toBe(false);
      expect(formatReport(report)).toContain('HAL Ready: 0/9');
    }, 120_000);
  }

  it('포트 함수가 예외를 던지면 그 규칙이 실패로 보고된다(뼈대 포트)', async () => {
    const target = referenceTarget();
    const broken = {
      name: 'skeleton',
      async create() {
        const created = await target.create();
        return {
          ...created,
          port: {
            ...created.port,
            priceCart: async () => {
              throw new Error('not implemented');
            },
          },
        };
      },
    };
    const report = await runPct(broken, { numRuns: 20, only: [3] });
    expect(report.results[0]).toMatchObject({ ok: false });
    expect(report.results[0]!.error).toContain('not implemented');
  });
});
