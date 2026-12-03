import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PctTarget } from './types';

/**
 * 포트 폴더에서 검사 대상을 읽는다. 규칙: 폴더의 `pct.ts`가 `pctTarget`(또는 기본 내보내기)으로 `PctTarget`을 내보낸다.
 * `pct.ts`는 포트 어댑터(`src/index.ts`)와 POS 흉내내기를 묶는다.
 */
export async function loadTarget(folder: string, cwd = process.cwd()): Promise<PctTarget> {
  const file = join(resolve(cwd, folder), 'pct.ts');
  if (!existsSync(file)) throw new Error(`${folder}/pct.ts 가 없다(포트 폴더에는 검사 대상을 내보내는 pct.ts가 있어야 한다)`);
  const module = (await import(pathToFileURL(file).href)) as { pctTarget?: PctTarget; default?: PctTarget };
  const target = module.pctTarget ?? module.default;
  if (target === undefined || typeof target.create !== 'function') throw new Error(`${folder}/pct.ts 가 pctTarget을 내보내지 않는다`);
  return target;
}
