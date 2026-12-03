/**
 * 허용 Origin. 브라우저는 WebSocket을 열 때 페이지의 Origin을 보낸다. 다른 사이트의 페이지가 이 relay에 붙지 못하게 한다.
 * `ALLOWED_ORIGINS`는 쉼표로 나눈 목록이다.
 * - `https://moomooti.github.io`처럼 정확한 Origin(경로 없이). 대소문자와 끝의 `/`는 무시한다.
 * - `localhost`: http·https의 localhost, 127.0.0.1, [::1]과 모든 포트.
 * 목록이 비어 있으면 `undefined`(모두 허용, 같은 와이파이로 띄우는 로컬 데모). 목록이 있으면 Origin이 없는 요청은 거부한다.
 */
export type OriginCheck = (origin: string | undefined) => boolean;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function normalize(origin: string): string {
  return origin.trim().toLowerCase().replace(/\/+$/, '');
}

function isLocal(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && LOCAL_HOSTS.has(url.hostname) && url.pathname === '/';
  } catch {
    return false;
  }
}

export function parseAllowedOrigins(value: string | undefined): OriginCheck | undefined {
  const entries = (value ?? '')
    .split(',')
    .map(normalize)
    .filter((entry) => entry !== '');
  if (entries.length === 0) return undefined;
  const exact = new Set(entries.filter((entry) => entry !== 'localhost'));
  const local = entries.includes('localhost');
  return (origin) => {
    if (origin === undefined || origin === '' || origin === 'null') return false;
    const normalized = normalize(origin);
    return exact.has(normalized) || (local && isLocal(normalized));
  };
}
