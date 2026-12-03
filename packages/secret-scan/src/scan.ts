/**
 * 카드번호·전화번호·API 키 같은 민감한 값의 패턴을 찾는다(훅 ④, safety.md "카드·개인정보가 로그나 저장소에 들어가지 않게").
 * 찾은 값은 가려서(앞뒤 몇 글자만) 보고한다. 보고에도 원래 값을 남기지 않는다.
 * 줄에 `secret-scan:allow`가 있으면 그 줄은 건너뛴다(검사기 자신의 시험용 예시 등).
 */
export type FindingKind = 'cardNumber' | 'phoneNumber' | 'apiKey' | 'privateKey' | 'residentNumber';

export interface Finding {
  file: string;
  line: number;
  kind: FindingKind;
  /** 가린 값. */
  masked: string;
}

export const ALLOW_MARK = 'secret-scan:allow';

/** 루한(Luhn) 검사: 카드번호처럼 보이는 숫자 중 실제 카드번호 규칙을 지키는 것만 고른다. */
export function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

export function mask(value: string): string {
  if (value.length <= 8) return `${value.slice(0, 2)}…`;
  return `${value.slice(0, 4)}…${value.slice(-2)} (${value.length}자)`;
}

interface Rule {
  kind: FindingKind;
  pattern: RegExp;
  accept?: (match: string) => boolean;
}

const RULES: Rule[] = [
  // 13~19자리 카드번호(공백·하이픈으로 4자리씩 나눈 것 포함). 루한 검사를 지키는 것만.
  {
    kind: 'cardNumber',
    pattern: /(?<![\d.])(?:\d[ -]?){12,18}\d(?![\d.])/g,
    accept: (match) => {
      const digits = match.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && !/^(\d)\1+$/.test(digits) && luhn(digits);
    },
  },
  // 한국 휴대전화번호(010-1234-5678, 01012345678, +82 10-1234-5678). secret-scan:allow
  { kind: 'phoneNumber', pattern: /(?<!\d)(?:\+82[ -]?1[016789]|01[016789])[ -]?\d{3,4}[ -]?\d{4}(?!\d)/g },
  // 주민등록번호 모양(6자리-7자리, 뒤 첫 자리 1~4).
  { kind: 'residentNumber', pattern: /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-[1-4]\d{6}(?!\d)/g },
  // 잘 알려진 API 키 모양.
  { kind: 'apiKey', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'apiKey', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'apiKey', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { kind: 'apiKey', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'apiKey', pattern: /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g },
  // 이름이 키·비밀인 환경 변수에 긴 값을 넣은 것(예: LLM_API_KEY=abcd…). 빈 값과 자리표시는 괜찮다.
  {
    kind: 'apiKey',
    pattern: /\b[A-Z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD)[A-Z0-9_]*\s*[:=]\s*['"]?[A-Za-z0-9_\-/+]{16,}/g,
    accept: (match) => !/(your|example|placeholder|xxxx)/i.test(match),
  },
  // 코드에서 키·비밀 이름의 변수에 따옴표 문자열을 바로 넣은 것(예: apiKey: "…"). 코드 식(message.token)은 아니다.
  {
    kind: 'apiKey',
    pattern: /\b\w*(?:api_?key|secret|token|password)\w*\s*[:=]\s*['"][A-Za-z0-9_\-/+]{16,}['"]/gi,
    accept: (match) => !/(your|example|placeholder|xxxx)/i.test(match),
  },
  { kind: 'privateKey', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

/** 글 하나를 검사한다. */
export function scanText(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  text.split(/\r?\n/).forEach((content, index) => {
    if (content.includes(ALLOW_MARK)) return;
    for (const rule of RULES) {
      for (const match of content.matchAll(rule.pattern)) {
        const value = match[0];
        if (rule.accept !== undefined && !rule.accept(value)) continue;
        findings.push({ file, line: index + 1, kind: rule.kind, masked: mask(value.trim()) });
      }
    }
  });
  return findings;
}
