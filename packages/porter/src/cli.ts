import { formatReport } from '@phantom-hal/pct';
import { generatePort } from './generate';

/**
 * `pnpm porter <자료 폴더> [--out ports/<이름>] [--force] [--no-pct] [--runs N]`
 * 자료 읽기 → 매핑 초안 → POS 흉내내기 → 어댑터 뼈대 → PCT. 어댑터를 채우는 AI는 다음 단계의 Kiro 훅이 맡는다.
 */
const args = process.argv.slice(2);
const value = (flag: string) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const vendor = args.find((arg, index) => !arg.startsWith('--') && !['--out', '--runs'].includes(args[index - 1] ?? ''));
if (vendor === undefined) {
  console.error('사용법: pnpm porter <자료 폴더> [--out ports/<이름>] [--force] [--no-pct] [--runs N]');
  process.exit(2);
}
const cwd = process.env.INIT_CWD ?? process.cwd();
process.chdir(cwd);
try {
  const runs = value('--runs');
  const result = await generatePort(vendor, {
    out: value('--out'),
    force: args.includes('--force'),
    skipPct: args.includes('--no-pct'),
    pct: runs === undefined ? undefined : { numRuns: Number(runs) },
  });
  console.log(`porter: ${result.out}`);
  for (const line of result.summary) console.log(`  - ${line}`);
  if (result.pct !== null) console.log(formatReport(result.pct));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
