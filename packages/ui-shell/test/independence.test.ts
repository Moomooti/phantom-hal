import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 요구사항 1.1: ui-shell은 `@phantom-hal/protocol`, `react`, 같은 패키지 안의 파일만 import한다.
 * 다른 워크스페이스 패키지와 앱은 import하지 않는다.
 */

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(packageDir, 'src');

const ALLOWED_PACKAGES = ['@phantom-hal/protocol', 'react', 'react/jsx-runtime'];

/** 소스 문자열에서 import/export ... from, import(), require(), import 'x'의 경로를 모두 꺼낸다. */
function importSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]!);
}

/** 허용하는 경로인지: 허용한 패키지이거나 같은 폴더의 상대 경로('./x')다. */
function isAllowedSpecifier(specifier: string): boolean {
  if (ALLOWED_PACKAGES.includes(specifier)) return true;
  return specifier.startsWith('./') && !specifier.includes('..');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

function readPackageJson(): Record<string, Record<string, string> | undefined> {
  return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >;
}

describe('ui-shell은 protocol과 react만 import한다', () => {
  it('의존성은 @phantom-hal/protocol 하나이고 react는 피어 의존성이다', () => {
    const pkg = readPackageJson();
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['@phantom-hal/protocol']);
    expect(pkg.dependencies?.['@phantom-hal/protocol']).toBe('workspace:*');
    expect(Object.keys(pkg.peerDependencies ?? {})).toEqual(['react']);
    expect(Object.keys(pkg.optionalDependencies ?? {})).toEqual([]);
  });

  it('개발 의존성에 다른 워크스페이스 패키지가 없다', () => {
    const pkg = readPackageJson();
    for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
      expect(name.startsWith('@phantom-hal/'), `${name} 은 워크스페이스 패키지다`).toBe(false);
      expect(version.startsWith('workspace:'), `${name}: ${version}`).toBe(false);
    }
  });

  it('src의 모든 import는 허용한 패키지이거나 같은 폴더의 실제 파일이다', () => {
    const files = sourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const where = `${relative(packageDir, file)}: '${specifier}'`;
        expect(isAllowedSpecifier(specifier), `허용하지 않는 import ${where}`).toBe(true);
        if (!ALLOWED_PACKAGES.includes(specifier)) {
          const target = resolve(dirname(file), specifier);
          expect(existsSync(`${target}.ts`) || existsSync(`${target}.tsx`), `없는 파일을 import ${where}`).toBe(true);
        }
      }
    }
  });

  it('검사기가 다른 패키지 import를 실제로 잡아낸다', () => {
    const samples = [
      `import { x } from '@phantom-hal/session-sync';`,
      `import type { y } from "../../protocol/src/index";`,
      `export { z } from 'react-dom';`,
      `const m = await import('@phantom-hal/pct');`,
      `const r = require('node:fs');`,
      `import 'side-effect-package';`,
    ];
    for (const sample of samples) {
      const specifiers = importSpecifiers(sample);
      expect(specifiers, sample).toHaveLength(1);
      expect(isAllowedSpecifier(specifiers[0]!), sample).toBe(false);
    }
    for (const allowed of [
      `import type { A } from '@phantom-hal/protocol';`,
      `import { useState } from 'react';`,
      `export { b } from './view';`,
    ]) {
      expect(importSpecifiers(allowed).every(isAllowedSpecifier), allowed).toBe(true);
    }
  });
});
