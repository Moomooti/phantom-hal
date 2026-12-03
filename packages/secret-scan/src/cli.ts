import { resolve } from 'node:path';
import { formatScan, scanRepository } from './files';

/** `pnpm scan:secrets`: 저장소와 로그를 검사한다. 찾으면 종료 코드 1. 훅 ④가 쓴다. */
const root = resolve(process.env.INIT_CWD ?? process.cwd());
const report = scanRepository(root);
console.log(formatScan(report));
process.exit(report.findings.length === 0 ? 0 : 1);
