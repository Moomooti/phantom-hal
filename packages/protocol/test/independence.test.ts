import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 요구사항 1: protocol은 다른 패키지와 앱을 import하지 않고, 런타임 의존성이 없다.
 * 소스에서 import 하는 모든 경로를 모아, 같은 `src` 폴더 안의 파일('./...')만 허용한다.
 */

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(packageDir, 'src');

/** 소스 문자열에서 import/export ... from, import(), require(), import 'x'의 경로를 모두 꺼낸다. */
export function importSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]!);
}

/** 허용하는 경로인지: 같은 폴더의 상대 경로('./x')뿐이다. */
function isAllowedSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') && !specifier.includes('..');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('protocol은 다른 패키지를 import하지 않는다', () => {
  it('package.json에 런타임 의존성이 없다', () => {
    const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >;
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      expect(Object.keys(pkg[field] ?? {}), field).toEqual([]);
    }
  });

  it('package.json이 다른 워크스페이스 패키지에 기대지 않는다', () => {
    const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>;
    };
    for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
      expect(name.startsWith('@phantom-hal/'), `${name} 은 워크스페이스 패키지다`).toBe(false);
      expect(version.startsWith('workspace:'), `${name}: ${version}`).toBe(false);
    }
  });

  it('src의 모든 import는 같은 폴더의 상대 경로이고 실제 파일을 가리킨다', () => {
    const files = sourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const where = `${relative(packageDir, file)}: '${specifier}'`;
        expect(isAllowedSpecifier(specifier), `허용하지 않는 import ${where}`).toBe(true);
        const target = resolve(dirname(file), specifier);
        expect(existsSync(`${target}.ts`), `없는 파일을 import ${where}`).toBe(true);
      }
    }
  });

  it('검사기가 다른 패키지 import를 실제로 잡아낸다', () => {
    const samples = [
      `import { x } from '@phantom-hal/ui-shell';`,
      `import type { y } from "../../session-sync/src/index";`,
      `export { z } from 'react';`,
      `const m = await import('@phantom-hal/pct');`,
      `const r = require('node:fs');`,
      `import 'side-effect-package';`,
    ];
    for (const sample of samples) {
      const specifiers = importSpecifiers(sample);
      expect(specifiers, sample).toHaveLength(1);
      expect(isAllowedSpecifier(specifiers[0]!), sample).toBe(false);
    }
    expect(importSpecifiers(`export type { A } from './menu';`).every(isAllowedSpecifier)).toBe(true);
  });
});
