import * as fc from 'fast-check';
import { PCT_RULES } from './rules';
import type { PctReport, PctRuleResult, PctTarget } from './types';

/** 규칙마다 무작위 입력을 넣는 횟수. 다른 패키지와 같다. */
export const PCT_NUM_RUNS = 300;

export interface RunOptions {
  numRuns?: number;
  /** 돌릴 규칙 번호(없으면 9개 모두). */
  only?: number[];
  seed?: number;
}

function firstLines(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // fast-check의 긴 보고에서 첫 줄과 원인만 남긴다(원인은 `cause` 또는 "Got error" 줄).
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  const cause =
    error instanceof Error && error.cause instanceof Error
      ? error.cause.message
      : (lines.find((line) => /got error|error:/i.test(line)) ?? '');
  return [lines[0], cause].filter((line) => line !== undefined && line !== '').join(' | ').slice(0, 600);
}

/** 포트 하나에 PCT 9개를 돌린다. 규칙마다 본문이 끝까지 실행된 횟수를 센다. */
export async function runPct(target: PctTarget, options: RunOptions = {}): Promise<PctReport> {
  const numRuns = options.numRuns ?? PCT_NUM_RUNS;
  const results: PctRuleResult[] = [];
  for (const rule of PCT_RULES) {
    if (options.only !== undefined && !options.only.includes(rule.id)) continue;
    let runs = 0;
    try {
      await fc.assert(
        fc.asyncProperty(rule.arbitrary, async (value) => {
          await rule.check(target, value);
          runs += 1;
        }),
        { numRuns, ...(options.seed === undefined ? {} : { seed: options.seed }) },
      );
      results.push({ id: rule.id, title: rule.title, ok: runs === numRuns, runs, ...(runs === numRuns ? {} : { error: `본문이 ${runs}/${numRuns}번만 끝났다` }) });
    } catch (error) {
      results.push({ id: rule.id, title: rule.title, ok: false, runs, error: firstLines(error) });
    }
  }
  return { target: target.name, numRuns, results, passed: results.filter((result) => result.ok).length };
}

/** "HAL Ready: 9/9" 형태의 요약. */
export function formatReport(report: PctReport): string {
  const lines = [`PCT — ${report.target} (규칙마다 ${report.numRuns}번)`];
  for (const result of report.results) {
    lines.push(`  ${result.ok ? '✓' : '✗'} ${result.id}. ${result.title} (${result.runs}/${report.numRuns})`);
    if (!result.ok && result.error !== undefined) lines.push(`      ${result.error}`);
  }
  // 일부 규칙만 돌렸어도 분모는 언제나 9다(HAL Ready는 9개를 모두 통과해야 한다).
  lines.push(`HAL Ready: ${report.passed}/9`);
  return lines.join('\n');
}
