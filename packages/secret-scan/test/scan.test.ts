import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatScan, luhn, scanRepository, scanText } from '../src/index';

// 이 파일의 예시 값은 일부러 넣은 가짜다. 줄마다 허용 표시를 단다.
const card = ['4111', '1111', '1111', '1111'].join(' '); // 루한을 지키는 시험용 번호
const fakeKey = ['sk', 'proj', 'A'.repeat(30)].join('-');

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('패턴', () => {
  it('루한 검사를 지키는 카드번호만 잡는다(주문번호, 금액, 버전 숫자는 아니다)', () => {
    expect(luhn('4111111111111111')).toBe(true); // secret-scan:allow
    expect(luhn('4111111111111112')).toBe(false);
    expect(scanText('a.ts', `card: ${card}`).map((f) => f.kind)).toEqual(['cardNumber']);
    expect(scanText('a.ts', 'total 1234567890123 won 4111111111111112 1.2.3456789012345')).toEqual([]);
    expect(scanText('a.ts', 'id 0000000000000000')).toEqual([]);
  });

  it('전화번호, 주민등록번호, API 키, 개인 키를 잡고 값은 가린다', () => {
    const phone = ['010', '1234', '5678'].join('-');
    const resident = ['900101', '1234567'].join('-');
    const pem = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
    const findings = scanText('b.ts', [`tel ${phone}`, `rrn ${resident}`, `key ${fakeKey}`, `LLM_API_KEY=${'z'.repeat(24)}`, pem].join('\n'));
    expect(findings.map((f) => [f.line, f.kind])).toEqual([
      [1, 'phoneNumber'],
      [2, 'residentNumber'],
      [3, 'apiKey'],
      [4, 'apiKey'],
      [5, 'privateKey'],
    ]);
    expect(JSON.stringify(findings)).not.toContain(fakeKey);
    expect(JSON.stringify(findings)).not.toContain(phone);
  });

  it('빈 값, 자리표시, 환경 변수 읽기, 허용 표시가 있는 줄은 넘어간다', () => {
    expect(scanText('.env.example', 'LLM_API_KEY=\nLLM_MODEL=\nAPI_KEY=your-api-key-here-please')).toEqual([]);
    expect(scanText('a.ts', 'const key = process.env.LLM_API_KEY_SECRET_VALUE_LONG;')).toEqual([]);
    expect(scanText('a.ts', 'join.reconnectToken = client.reconnectToken; token: message.reconnectToken')).toEqual([]);
    expect(scanText('a.ts', `const apiKey = '${'q'.repeat(20)}';`).map((f) => f.kind)).toEqual(['apiKey']);
    expect(scanText('a.ts', `${fakeKey} // secret-scan:allow`)).toEqual([]);
  });
});

describe('저장소 검사', () => {
  it('저장소 파일과 로그를 검사하고, node_modules는 건너뛴다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scan-'));
    temps.push(dir);
    writeFileSync(join(dir, 'ok.ts'), 'export const a = 1;\n');
    mkdirSync(join(dir, 'logs'));
    writeFileSync(join(dir, 'logs', 'relay.log'), `paid with ${card}\n`);
    mkdirSync(join(dir, 'node_modules'));
    writeFileSync(join(dir, 'node_modules', 'x.js'), `${fakeKey}\n`);
    const report = scanRepository(dir);
    expect(report.findings.map((f) => [f.file, f.kind])).toEqual([['logs/relay.log', 'cardNumber']]);
    expect(formatScan(report)).toContain('1건 확인 필요');
  });
});
