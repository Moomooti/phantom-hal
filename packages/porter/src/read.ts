import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

/** 자료 파일 하나를 표로 읽은 것. */
export interface Table {
  file: string;
  columns: string[];
  rows: Record<string, string>[];
}

/** 읽은 자료: 표들과, 이미 표준 메뉴 형식인 JSON(있으면). */
export interface VendorData {
  dir: string;
  tables: Table[];
  /** 표준 메뉴 형식(store, categories, items)을 갖춘 JSON 파일. 그대로 쓴다. */
  standardMenus: { file: string; value: unknown }[];
  /** 읽지 못한 파일과 이유. */
  skipped: { file: string; reason: string }[];
}

/** CSV(RFC 4180에 가깝게): 따옴표 안의 쉼표·줄바꿈·두 겹 따옴표를 처리한다. 첫 줄은 열 이름이다. */
export function parseCsv(text: string): { columns: string[]; rows: Record<string, string>[] } {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  const nonEmpty = records.filter((row) => row.some((cell) => cell.trim() !== ''));
  const [header, ...body] = nonEmpty;
  const columns = (header ?? []).map((name) => name.trim());
  const rows = body.map((cells) => Object.fromEntries(columns.map((name, index) => [name, (cells[index] ?? '').trim()])));
  return { columns, rows };
}

function isStandardMenu(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.store === 'object' && Array.isArray(record.categories) && Array.isArray(record.items);
}

/** JSON의 객체 배열(또는 `items` 같은 배열 하나를 가진 객체)을 표로. 값은 글로 바꾼다. */
function jsonTable(file: string, value: unknown): Table | null {
  const array = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null
      ? Object.values(value as Record<string, unknown>).find((child) => Array.isArray(child))
      : undefined;
  if (!Array.isArray(array) || !array.every((row) => typeof row === 'object' && row !== null && !Array.isArray(row))) return null;
  const columns = [...new Set(array.flatMap((row) => Object.keys(row as object)))];
  const rows = array.map((row) =>
    Object.fromEntries(
      columns.map((name) => {
        const cell = (row as Record<string, unknown>)[name];
        return [name, cell === undefined || cell === null ? '' : Array.isArray(cell) ? cell.join('|') : String(cell)];
      }),
    ),
  );
  return { file, columns, rows };
}

/** 자료 폴더를 읽는다. CSV와 JSON만 읽고, 그 밖의 파일은 건너뛴다(README 등). */
export function readVendor(dir: string): VendorData {
  const data: VendorData = { dir, tables: [], standardMenus: [], skipped: [] };
  for (const file of readdirSync(dir).sort()) {
    const path = join(dir, file);
    const ext = extname(file).toLowerCase();
    try {
      if (ext === '.csv') {
        data.tables.push({ file, ...parseCsv(readFileSync(path, 'utf8')) });
      } else if (ext === '.json') {
        const value = JSON.parse(readFileSync(path, 'utf8')) as unknown;
        if (isStandardMenu(value)) data.standardMenus.push({ file, value });
        else {
          const table = jsonTable(file, value);
          if (table === null) data.skipped.push({ file, reason: '표로 읽을 수 없는 JSON' });
          else data.tables.push(table);
        }
      } else if (ext !== '.md' && ext !== '.txt') {
        data.skipped.push({ file, reason: '읽지 않는 형식' });
      }
    } catch (error) {
      data.skipped.push({ file, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return data;
}
