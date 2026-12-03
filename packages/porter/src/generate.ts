import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { loadTarget, runPct } from '@phantom-hal/pct';
import type { PctReport, RunOptions } from '@phantom-hal/pct';
import { buildMenu } from './build';
import type { MenuDraft } from './build';
import { draftMapping } from './mapping';
import type { MappingDraft } from './mapping';
import { readVendor } from './read';
import { ADAPTER_SKELETON, packageJson, PCT_TEST, pctTarget, POS_MOCK, readme, TSCONFIG } from './templates';

export interface PortOptions {
  /** 만들 곳. 기본은 `ports/<자료 폴더 이름>`. */
  out?: string;
  /** 이미 있는 포트 폴더를 덮어쓴다. 기본은 거부(사람이 고친 포트를 지우지 않게). */
  force?: boolean;
  /** 마지막의 PCT를 건너뛴다. */
  skipPct?: boolean;
  pct?: RunOptions;
}

export interface PortResult {
  name: string;
  out: string;
  mapping: MappingDraft;
  draft: MenuDraft;
  files: string[];
  summary: string[];
  pct: PctReport | null;
}

/**
 * porter: 자료 읽기 → 매핑 초안 → 표준 메뉴 초안 → POS 흉내내기 → 어댑터 뼈대 → PCT.
 * 어댑터를 실제 POS API로 채우는 일(AI)은 다음 단계의 Kiro 훅이 한다.
 */
export async function generatePort(vendorDir: string, options: PortOptions = {}): Promise<PortResult> {
  const source = resolve(vendorDir);
  const name = basename(source).toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const out = resolve(options.out ?? join('ports', name));
  if (existsSync(join(out, 'src', 'index.ts')) && options.force !== true) {
    throw new Error(`${out} 에 이미 포트가 있다. 덮어쓰려면 --force`);
  }
  const data = readVendor(source);
  const mapping = draftMapping(data);
  const draft = buildMenu(data, mapping);

  const summary: string[] = [
    `자료: ${data.tables.map((table) => `${table.file}(${table.rows.length}줄)`).join(', ') || '표 없음'}${mapping.standardMenu === null ? '' : `, 표준 메뉴 ${mapping.standardMenu}`}`,
    `표의 역할: 항목 ${mapping.tables.items ?? '-'}, 옵션 ${mapping.tables.options ?? '-'}, 가게 ${mapping.tables.store ?? '-'}`,
    `맞춘 필드 ${Object.keys(mapping.fields).length}개, 언어 열 ${mapping.i18n.length}개, 맞추지 못한 열 ${mapping.unmapped.length}개`,
    `메뉴 초안: 분류 ${draft.menu.categories.length}, 항목 ${draft.menu.items.length}, 옵션 그룹 ${draft.menu.items.reduce((sum, item) => sum + item.optionGroups.length, 0)}`,
    draft.validation.ok ? '표준 메뉴 검증(PCT 1번 규칙): 통과' : `표준 메뉴 검증: 위반 ${draft.validation.violations.length}개`,
  ];
  if (mapping.missing.length > 0) summary.push(`꼭 필요한데 찾지 못한 필드: ${mapping.missing.join(', ')}`);
  const dropped = mapping.i18n.filter((entry) => entry.field !== 'items.name' && entry.field !== 'items.description');
  if (dropped.length > 0) {
    summary.push(`표준 메뉴에 자리가 없어 쓰지 않은 언어 열: ${dropped.map((entry) => `${entry.source.table}:${entry.source.column}`).join(', ')}`);
  }
  summary.push(...draft.defaults.map((line) => `기본값: ${line}`));
  for (const skipped of data.skipped) summary.push(`읽지 않음: ${skipped.file} (${skipped.reason})`);

  mkdirSync(join(out, 'src'), { recursive: true });
  mkdirSync(join(out, 'test'), { recursive: true });
  const files: [string, string][] = [
    ['mapping.json', `${JSON.stringify(mapping, null, 2)}\n`],
    ['menu.draft.json', `${JSON.stringify(draft.menu, null, 2)}\n`],
    ['src/posMock.ts', POS_MOCK],
    ['src/index.ts', ADAPTER_SKELETON],
    ['pct.ts', pctTarget(name)],
    ['test/pct.test.ts', PCT_TEST],
    ['package.json', packageJson(name)],
    ['tsconfig.json', TSCONFIG],
  ];
  for (const [file, text] of files) writeFileSync(join(out, file), text, 'utf8');

  let pct: PctReport | null = null;
  if (options.skipPct !== true) {
    pct = await runPct(await loadTarget(out, '/'), options.pct);
    summary.push(`PCT: HAL Ready ${pct.passed}/9`);
  }
  writeFileSync(join(out, 'README.md'), readme(name, vendorDir, summary), 'utf8');
  return { name, out, mapping, draft, files: [...files.map(([file]) => file), 'README.md'], summary, pct };
}
