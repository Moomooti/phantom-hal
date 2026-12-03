import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadTarget } from './load';
import { formatReport, runPct } from './run';

/**
 * `pnpm pct:all [--runs N]`: `ports/` 아래 `pct.ts`가 있는 포트마다 PCT 9개를 돌리고 요약한다.
 * 훅 ②(protocol이 바뀌면 모든 포트 재검사)가 쓴다. 하나라도 9/9가 아니면 종료 코드 1.
 */
const args = process.argv.slice(2);
const runsIndex = args.indexOf('--runs');
const numRuns = runsIndex >= 0 ? Number(args[runsIndex + 1]) : undefined;
const root = resolve(process.env.INIT_CWD ?? process.cwd());
const portsDir = join(root, 'ports');
const ports = existsSync(portsDir)
  ? readdirSync(portsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(portsDir, entry.name, 'pct.ts')))
      .map((entry) => entry.name)
      .sort()
  : [];

const summary: string[] = [];
let allReady = ports.length > 0;
for (const name of ports) {
  try {
    const report = await runPct(await loadTarget(join(portsDir, name), root), numRuns === undefined ? {} : { numRuns });
    console.log(formatReport(report));
    summary.push(`${name}: HAL Ready ${report.passed}/9`);
    if (report.passed !== 9) allReady = false;
  } catch (error) {
    summary.push(`${name}: 읽지 못함 (${error instanceof Error ? error.message : String(error)})`);
    allReady = false;
  }
}
console.log('\n== 모든 포트 ==');
console.log(summary.length === 0 ? '포트가 없다' : summary.join('\n'));
process.exit(allReady ? 0 : 1);
