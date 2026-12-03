import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { scanText } from './scan';
import type { Finding } from './scan';

/** 검사하지 않는 것: 의존성, 빌드 결과, 잠금 파일, 바이너리. */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.vite', 'coverage']);
const SKIP_FILES = new Set(['pnpm-lock.yaml']);
const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.woff', '.woff2']);
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * 검사할 파일: 저장소(git이 추적하거나 무시하지 않는 파일)와 로그(무시된 것 포함, `*.log`, `logs/`).
 * `.env`는 무시돼 있어도 검사한다(키가 들어가는 곳이라 확인해 보고만 하고, 무시돼 있음을 함께 알린다).
 */
export function listFiles(root: string): { repo: string[]; logs: string[]; ignoredEnv: string[] } {
  let repo: string[];
  try {
    repo = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter((line) => line !== '');
  } catch {
    repo = walk(root, root);
  }
  const all = walk(root, root);
  const logs = all.filter((file) => file.endsWith('.log') || file.split(/[\\/]/).includes('logs'));
  const ignoredEnv = all.filter((file) => /(^|[\\/])\.env(\.[^\\/]*)?$/.test(file) && !file.endsWith('.example') && !repo.includes(file));
  return { repo: repo.filter((file) => !SKIP_FILES.has(file.split(/[\\/]/).pop() ?? '')), logs, ignoredEnv };
}

function walk(root: string, dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...walk(root, join(dir, entry.name)));
    } else {
      out.push(relative(root, join(dir, entry.name)).replace(/\\/g, '/'));
    }
  }
  return out;
}

export interface ScanReport {
  scanned: number;
  findings: Finding[];
  /** git이 무시하는 .env 파일(값은 검사해 보고하되, 저장소에 들어가지 않음을 알린다). */
  ignoredEnv: string[];
}

export function scanRepository(root: string): ScanReport {
  const { repo, logs, ignoredEnv } = listFiles(root);
  const files = [...new Set([...repo, ...logs, ...ignoredEnv])];
  const findings: Finding[] = [];
  let scanned = 0;
  for (const file of files) {
    if (BINARY.has(extname(file).toLowerCase())) continue;
    const path = join(root, file);
    try {
      if (statSync(path).size > MAX_BYTES) continue;
      findings.push(...scanText(file, readFileSync(path, 'utf8')));
      scanned += 1;
    } catch {
      // 지워졌거나 읽을 수 없는 파일은 건너뛴다.
    }
  }
  return { scanned, findings, ignoredEnv };
}

export function formatScan(report: ScanReport): string {
  const lines = [`민감 정보 검사: 파일 ${report.scanned}개`];
  if (report.findings.length === 0) lines.push('  찾은 것 없음 (카드번호, 전화번호, 주민등록번호, API 키, 개인 키)');
  for (const finding of report.findings) lines.push(`  ✗ ${finding.file}:${finding.line} ${finding.kind} ${finding.masked}`);
  if (report.ignoredEnv.length > 0) lines.push(`  참고: git이 무시하는 .env 파일 ${report.ignoredEnv.join(', ')} (저장소에 들어가지 않음)`);
  lines.push(report.findings.length === 0 ? '결과: 통과' : `결과: ${report.findings.length}건 확인 필요`);
  return lines.join('\n');
}
