import { describe, expect, it } from 'vitest';
import { formatReport, runPct } from '@phantom-hal/pct';
import { pctTarget } from '../pct';

describe(`${pctTarget.name} 포트: PCT 9개`, () => {
  it('HAL Ready: 9/9', async () => {
    const report = await runPct(pctTarget);
    expect(report.results.filter((result) => !result.ok).map((result) => `${result.id}: ${result.error}`)).toEqual([]);
    expect(formatReport(report)).toContain('HAL Ready: 9/9');
  }, 300_000);
});
