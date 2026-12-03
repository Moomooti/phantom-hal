import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMenu, draftMapping, generatePort, parseCsv, readVendor } from '../src/index';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const burger = join(root, 'vendors', 'burger');
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'porter-'));
  temps.push(dir);
  return dir;
};

describe('CSV 읽기', () => {
  it('따옴표, 따옴표 안의 쉼표와 줄바꿈, 두 겹 따옴표, BOM, 빈 줄을 처리한다', () => {
    const { columns, rows } = parseCsv('\uFEFFA,B,C\r\n1,"x, y","say ""hi"""\n\n2,"line\nbreak",\n');
    expect(columns).toEqual(['A', 'B', 'C']);
    expect(rows).toEqual([
      { A: '1', B: 'x, y', C: 'say "hi"' },
      { A: '2', B: 'line\nbreak', C: '' },
    ]);
  });
});

describe('버거 POS 자료(vendors/burger)', () => {
  const data = readVendor(burger);
  const mapping = draftMapping(data);

  it('표의 역할과 열을 매핑 초안으로 맞춘다', () => {
    expect(mapping.tables).toEqual({ items: 'menu.csv', options: 'options.csv', store: 'store.csv' });
    expect(mapping.fields['items.id']).toEqual({ table: 'menu.csv', column: 'PRD_CD' });
    expect(mapping.fields['items.name']?.column).toBe('PRD_NM');
    expect(mapping.fields['items.price']?.column).toBe('SALE_PRC');
    expect(mapping.fields['options.groupId']).toEqual({ table: 'options.csv', column: 'OPT_GRP_CD' });
    expect(mapping.fields['options.priceDelta']?.column).toBe('ADD_PRC');
    expect(mapping.i18n.filter((entry) => entry.lang === 'en').map((entry) => entry.source.column).sort()).toEqual(
      ['CAT_NM_EN', 'OPT_GRP_NM_EN', 'OPT_NM_EN', 'PRD_DESC_EN', 'PRD_NM_EN'].sort(),
    );
    expect(mapping.missing).toEqual([]);
    expect(mapping.unmapped).toEqual([]);
  });

  it('표준 메뉴 초안을 만들고 PCT 1번 규칙을 통과한다', () => {
    const { menu, validation } = buildMenu(data, mapping);
    expect(validation.ok).toBe(true);
    expect(menu.store).toEqual({ name: '버거하우스 강남점', currency: 'KRW', lang: 'ko' });
    expect(menu.capabilities).toEqual(['dineIn', 'takeout', 'payAtTerminal', 'payOnPhone']);
    expect(menu.categories.map((category) => category.id)).toEqual(['BG', 'SD', 'DR']);
    const classic = menu.items.find((item) => item.id === 'B001')!;
    expect(classic).toMatchObject({ name: '클래식 버거', price: 6500, soldOut: false, allergens: ['밀', '우유', '대두', '소고기'] });
    expect(classic.i18n).toEqual({ en: { name: 'Classic Burger', description: 'Beef patty with cheddar cheese' } });
    expect(classic.optionGroups.map((group) => [group.id, group.min, group.max, group.options.length])).toEqual([
      ['SET', 1, 1, 2],
      ['TOP', 0, 2, 3],
    ]);
    expect(menu.items.find((item) => item.id === 'B003')?.soldOut).toBe(true);
    expect(menu.items.find((item) => item.id === 'S001')?.i18n).toEqual({ en: { name: 'French Fries' } });
  });

  it('뼈대 포트를 만들고 PCT를 돌린다: getMenu만 채운 뼈대라 9/9가 아니다. vendors/burger에는 아무것도 쓰지 않는다', async () => {
    const out = join(temp(), 'burger');
    const result = await generatePort(burger, { out, pct: { numRuns: 5 } });
    for (const file of ['mapping.json', 'menu.draft.json', 'src/posMock.ts', 'src/index.ts', 'pct.ts', 'package.json', 'README.md']) {
      expect(existsSync(join(out, file)), file).toBe(true);
    }
    expect(result.pct?.results.find((rule) => rule.id === 1)?.ok).toBe(true);
    expect(result.pct?.passed).toBeLessThan(9);
    expect(result.pct?.results.find((rule) => rule.id === 3)?.error).toContain('TODO(porter)');
    expect(readFileSync(join(out, 'README.md'), 'utf8')).toContain('PCT: HAL Ready');
    expect(readFileSync(join(out, 'src', 'index.ts'), 'utf8')).toContain("from '@phantom-hal/protocol'");
    // 임시 폴더에만 만들고 저장소의 ports/burger(훅 ①로 만들어 어댑터를 채운 포트)는 건드리지 않는다.
    const realAdapter = join(root, 'ports', 'burger', 'src', 'index.ts');
    if (existsSync(realAdapter)) expect(readFileSync(realAdapter, 'utf8')).not.toContain('TODO(porter)');
    // 이미 있으면 덮어쓰지 않는다.
    await expect(generatePort(burger, { out, skipPct: true })).rejects.toThrow('--force');
  }, 120_000);
});

describe('표준 메뉴 JSON 자료(카페)', () => {
  it('이미 표준 형식이면 그대로 쓴다(매핑이 필요 없다)', () => {
    const dir = temp();
    writeFileSync(join(dir, 'menu.json'), readFileSync(join(root, 'kiosks', 'cafe', 'menu.json')));
    const data = readVendor(dir);
    const mapping = draftMapping(data);
    expect(mapping.standardMenu).toBe('menu.json');
    const { menu, validation } = buildMenu(data, mapping);
    expect(validation.ok).toBe(true);
    expect(menu.items[0]?.i18n?.en?.name).toBe('Americano');
  });

  it('객체 배열 JSON도 표로 읽고, 필요한 열이 없으면 missing으로 알린다', () => {
    const dir = temp();
    writeFileSync(join(dir, 'items.json'), JSON.stringify({ products: [{ sku: 'a', name: 'A', price: 1000 }] }));
    const mapping = draftMapping(readVendor(dir));
    expect(mapping.fields['items.id']?.column).toBe('sku');
    expect(mapping.missing).toEqual(['items.category']);
  });
});
