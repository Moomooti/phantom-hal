import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 요구사항 1: assistant는 `@phantom-hal/protocol`과 같은 패키지 안의 파일만 import한다.
 * 다른 패키지와 앱, 그 밖의 런타임 의존성은 없다.
 */

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(packageDir, 'src');

const ALLOWED_PACKAGE = '@phantom-hal/protocol';

/** 소스 문자열에서 import/export ... from, import(), require(), import 'x'의 경로를 모두 꺼낸다. */
function importSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]!);
}

/** 허용하는 경로인지: protocol 패키지, 또는 같은 폴더의 상대 경로('./x')뿐이다. */
function isAllowedSpecifier(specifier: string): boolean {
  if (specifier === ALLOWED_PACKAGE) return true;
  return specifier.startsWith('./') && !specifier.includes('..');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

function readPackageJson(): Record<string, Record<string, string> | undefined> {
  return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >;
}

describe('assistant는 protocol만 import한다', () => {
  it('런타임 의존성이 @phantom-hal/protocol 하나뿐이다', () => {
    const pkg = readPackageJson();
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([ALLOWED_PACKAGE]);
    expect(pkg.dependencies?.[ALLOWED_PACKAGE]).toBe('workspace:*');
    expect(Object.keys(pkg.peerDependencies ?? {})).toEqual([]);
    expect(Object.keys(pkg.optionalDependencies ?? {})).toEqual([]);
  });

  it('개발 의존성에 다른 워크스페이스 패키지가 없다', () => {
    const pkg = readPackageJson();
    for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
      expect(name.startsWith('@phantom-hal/'), `${name} 은 워크스페이스 패키지다`).toBe(false);
      expect(version.startsWith('workspace:'), `${name}: ${version}`).toBe(false);
    }
  });

  it('src의 모든 import는 protocol이거나 같은 폴더의 실제 파일이다', () => {
    const files = sourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const where = `${relative(packageDir, file)}: '${specifier}'`;
        expect(isAllowedSpecifier(specifier), `허용하지 않는 import ${where}`).toBe(true);
        if (specifier !== ALLOWED_PACKAGE) {
          const target = resolve(dirname(file), specifier);
          expect(existsSync(`${target}.ts`), `없는 파일을 import ${where}`).toBe(true);
        }
      }
    }
  });

  it('검사기가 다른 패키지 import를 실제로 잡아낸다', () => {
    const samples = [
      `import { x } from '@phantom-hal/ui-shell';`,
      `import type { y } from "../../protocol/src/index";`,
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
    expect(importSpecifiers(`import type { A } from '@phantom-hal/protocol';`).every(isAllowedSpecifier)).toBe(true);
    expect(importSpecifiers(`export { b } from './owner';`).every(isAllowedSpecifier)).toBe(true);
  });
});

describe('assistant는 LLM 키와 설정을 읽지 않는다', () => {
  it('src에 process.env, import.meta.env, 파일·네트워크 접근이 없다', () => {
    for (const file of sourceFiles(srcDir)) {
      const source = readFileSync(file, 'utf8');
      const where = relative(packageDir, file);
      expect(source.includes('process.env'), `${where}: process.env`).toBe(false);
      expect(source.includes('import.meta.env'), `${where}: import.meta.env`).toBe(false);
      expect(/\bfetch\s*\(/.test(source), `${where}: fetch`).toBe(false);
      expect(/\blocalStorage\b/.test(source), `${where}: localStorage`).toBe(false);
    }
  });
});