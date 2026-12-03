/**
 * 주소 정하기. 키오스크를 노트북의 `localhost`로 열어도 QR에는 같은 와이파이의 폰이 들어올 수 있는 LAN 주소가 들어가야 한다.
 * - 브라우저는 자기 LAN IP를 알 수 없으므로, Vite 서버가 시작할 때 고른 LAN IP를 `__LAN_HOST__`로 넣어 준다.
 * - 페이지를 LAN 주소로 열었으면 그 호스트를 그대로 쓴다.
 * - 환경 변수(VITE_RELAY_URL, VITE_PHONE_URL)가 비어 있지 않으면 그것이 이긴다.
 */

export interface NetInterface {
  address: string;
  family: string | number;
  internal: boolean;
}

/** 가상 어댑터(WSL, Hyper-V, VirtualBox, VMware, Docker 등)는 폰이 닿지 않는 주소라 뒤로 미룬다. */
const VIRTUAL = /(vethernet|virtual|vmware|vbox|wsl|docker|hyper-v|loopback|bluetooth|tailscale|zerotier|utun|br-|veth)/i;

function privateRank(address: string): number {
  if (address.startsWith('192.168.')) return 0;
  if (address.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
  if (address.startsWith('169.254.')) return 9; // 자동 할당(연결 안 됨)
  return 3;
}

/** 이 컴퓨터의 LAN IPv4 하나를 고른다. 없으면 `null`. (Node의 `os.networkInterfaces()` 결과를 받는다.) */
export function pickLanAddress(interfaces: Record<string, NetInterface[] | undefined>): string | null {
  const candidates = Object.entries(interfaces).flatMap(([name, list]) =>
    (list ?? [])
      .filter((entry) => (entry.family === 'IPv4' || entry.family === 4) && !entry.internal)
      .map((entry) => ({ address: entry.address, score: (VIRTUAL.test(name) ? 10 : 0) + privateRank(entry.address) })),
  );
  candidates.sort((a, b) => a.score - b.score);
  return candidates[0]?.address ?? null;
}

export function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || hostname.startsWith('127.');
}

export interface Hosts {
  /** 키오스크 자신이 relay에 붙는 주소. */
  kioskRelayUrl: string;
  /** QR에 넣는 폰 앱 주소. 폰이 닿을 수 있어야 한다. */
  phoneUrl: string;
}

/**
 * - 키오스크의 relay 주소: 페이지를 연 호스트(`localhost`여도 같은 기기라 닿는다).
 * - QR의 폰 주소: 페이지를 연 호스트. 그것이 `localhost`면 Vite가 넣어 준 LAN IP.
 */
export function resolveHosts(input: {
  hostname: string;
  protocol: string;
  lanHost: string | null;
  relayUrl?: string;
  phoneUrl?: string;
  relayPort?: number;
  phonePort?: number;
}): Hosts {
  const shared = isLoopback(input.hostname) && input.lanHost !== null && input.lanHost !== '' ? input.lanHost : input.hostname;
  const wsScheme = input.protocol === 'https:' ? 'wss' : 'ws';
  const httpScheme = input.protocol === 'https:' ? 'https' : 'http';
  return {
    kioskRelayUrl: nonEmpty(input.relayUrl) ?? `${wsScheme}://${input.hostname}:${input.relayPort ?? 8787}`,
    phoneUrl: nonEmpty(input.phoneUrl) ?? `${httpScheme}://${shared}:${input.phonePort ?? 5174}`,
  };
}

/** 폰이 relay에 붙는 주소: 폰 앱을 연 호스트(QR의 LAN 주소). */
export function phoneRelayUrl(input: { hostname: string; protocol: string; relayUrl?: string; relayPort?: number }): string {
  return nonEmpty(input.relayUrl) ?? `${input.protocol === 'https:' ? 'wss' : 'ws'}://${input.hostname}:${input.relayPort ?? 8787}`;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}
