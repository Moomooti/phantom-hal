import { describe, expect, it } from 'vitest';
import { isLoopback, phoneRelayUrl, pickLanAddress, resolveHosts } from '../src/hosts';

describe('LAN 주소 고르기', () => {
  it('가상 어댑터와 내부 주소를 피하고 192.168을 먼저 고른다', () => {
    expect(
      pickLanAddress({
        Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        'vEthernet (WSL)': [{ address: '172.20.48.1', family: 'IPv4', internal: false }],
        'Wi-Fi': [
          { address: 'fe80::1', family: 'IPv6', internal: false },
          { address: '192.168.0.12', family: 'IPv4', internal: false },
        ],
        Ethernet: [{ address: '169.254.3.4', family: 4, internal: false }],
      }),
    ).toBe('192.168.0.12');
    expect(pickLanAddress({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] })).toBeNull();
  });

  it('localhost, 127.x, ::1은 루프백이다', () => {
    for (const host of ['localhost', '127.0.0.1', '::1', '[::1]']) expect(isLoopback(host)).toBe(true);
    expect(isLoopback('192.168.0.12')).toBe(false);
  });
});

describe('주소 정하기', () => {
  it('키오스크를 localhost로 열면 relay는 localhost, QR의 폰 주소는 LAN IP', () => {
    expect(resolveHosts({ hostname: 'localhost', protocol: 'http:', lanHost: '192.168.0.12' })).toEqual({
      kioskRelayUrl: 'ws://localhost:8787',
      phoneUrl: 'http://192.168.0.12:5174',
    });
  });

  it('LAN 주소로 열면 그 호스트를 그대로 쓴다', () => {
    expect(resolveHosts({ hostname: '10.0.0.5', protocol: 'http:', lanHost: '192.168.0.12' })).toEqual({
      kioskRelayUrl: 'ws://10.0.0.5:8787',
      phoneUrl: 'http://10.0.0.5:5174',
    });
  });

  it('환경 변수가 비어 있지 않으면 이기고, 비어 있으면 무시한다. https면 wss', () => {
    expect(
      resolveHosts({ hostname: 'localhost', protocol: 'https:', lanHost: null, relayUrl: '', phoneUrl: ' https://kiosk.example ' }),
    ).toEqual({ kioskRelayUrl: 'wss://localhost:8787', phoneUrl: 'https://kiosk.example' });
    expect(phoneRelayUrl({ hostname: '192.168.0.12', protocol: 'http:', relayUrl: '' })).toBe('ws://192.168.0.12:8787');
  });
});
