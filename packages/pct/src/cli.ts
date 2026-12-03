import { loadTarget } from './load';
import { formatReport, runPct } from './run';

/**
 * `pnpm pct <포트 폴더> [--runs N]`. 포트 폴더의 `pct.ts`를 읽어 PCT 9개를 돌리고 요약을 찍는다.
 * 9/9이면 종료 코드 0, 아니면 1.
 */
const args = process.argv.slice(2);
const folder = args.find((arg) => !arg.startsWith('--'));
const runsIndex = args.indexOf('--runs');
const numRuns = runsIndex >= 0 ? Number(args[runsIndex + 1]) : undefined;
if (folder === undefined) {
  console.error('사용법: pnpm pct <포트 폴더> [--runs N]   예: pnpm pct ports/cafe');
  process.exit(2);
}
try {
  const target = await loadTarget(folder, process.env.INIT_CWD ?? process.cwd());
  const report = await runPct(target, numRuns === undefined || Number.isNaN(numRuns) ? {} : { numRuns });
  console.log(formatReport(report));
  process.exit(report.passed === 9 ? 0 : 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.log('HAL Ready: 0/9');
  process.exit(1);
}
