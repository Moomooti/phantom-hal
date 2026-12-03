import { describe, expect, it } from 'vitest';
import { formatReport, runPct } from '@phantom-hal/pct';
import { pctTarget } from '../pct';

describe('카페 포트: PCT 9개', () => {
  it('HAL Ready: 9/9', async () => {
    const report = await runPct(pctTarget);
    const text = formatReport(report);
    expect(report.results.filter((result) => !result.ok).map((result) => `${result.id}: ${result.error}`)).toEqual([]);
    expect(text).toContain('HAL Ready: 9/9');
  }, 300_000);
});
