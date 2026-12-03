import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SessionMessage, SessionState } from '@phantom-hal/protocol';
import { createClient, createIntent, createJoin, receive } from '../src/index';
import type { ClientSession } from '../src/index';
import { openQr, testMenu } from './fixtures';
import { deepFreeze } from './helpers';

/** 속성마다 무작위 입력을 넣는 횟수. */
const NUM_RUNS = 300;

const baseState = openQr().state;
const stateAt = (version: number): SessionState => ({ ...baseState, version });
const stateMessage = (version: number): SessionMessage => ({ type: 'state', state: stateAt(version) });
const welcomeMessage = (version: number, token = 'tok'): SessionMessage => ({
  type: 'welcome',
  storeName: 's',
  capabilities: [],
  menu: testMenu,
  state: stateAt(version),
  reconnectToken: token,
});

describe('클라이언트', () => {
  it('처음에는 상태도 토큰도 없다', () => {
    expect(createClient()).toEqual({
      state: null,
      menu: null,
      menuVersion: 0,
      reconnectToken: null,
      ended: false,
      endReason: null,
    });
  });

  it('welcome을 받으면 상태와 재접속 토큰을 가진다', () => {
    const client = receive(createClient(), welcomeMessage(0, 'tok-9'));
    expect(client.state?.version).toBe(0);
    expect(client.reconnectToken).toBe('tok-9');
  });

  it('더 높은 버전의 state만 받아들이고, 같거나 낮은 버전은 무시한다', () => {
    let client = receive(createClient(), stateMessage(3));
    expect(client.state?.version).toBe(3);
    client = receive(client, stateMessage(2)); // 낮음
    expect(client.state?.version).toBe(3);
    const same = receive(client, stateMessage(3)); // 같음
    expect(same).toBe(client);
    client = receive(client, stateMessage(5));
    expect(client.state?.version).toBe(5);
  });

  it('낮은 버전의 welcome이 와도 상태는 그대로이고 토큰은 받아 둔다', () => {
    let client = receive(createClient(), stateMessage(4));
    client = receive(client, welcomeMessage(1, 'late-token'));
    expect(client.state?.version).toBe(4);
    expect(client.reconnectToken).toBe('late-token');
  });

  it('end를 받으면 상태와 토큰을 비우고, 이후 메시지를 모두 무시한다', () => {
    let client = receive(createClient(), welcomeMessage(2));
    client = receive(client, { type: 'end', reason: 'cancelled' });
    expect(client).toEqual({
      state: null,
      menu: null,
      menuVersion: 0,
      reconnectToken: null,
      ended: true,
      endReason: 'cancelled',
    });
    // 늦게 도착한 지난 세션의 state가 되살아나지 않는다.
    expect(receive(client, stateMessage(9))).toBe(client);
    expect(receive(client, welcomeMessage(9))).toBe(client);
    expect(createIntent(client, { kind: 'checkout' })).toBeNull();
  });

  it('끝난 세션의 토큰으로 다시 붙다가 end(expired)를 받으면, 끝난 이유를 알 수 있다(폰은 첫 화면으로 돌아간다)', () => {
    const phone = receive(createClient(), welcomeMessage(3, 'old-token'));
    const expired = receive(phone, { type: 'end', reason: 'expired' });
    expect(expired.ended).toBe(true);
    expect(expired.state).toBeNull();
    expect(expired.reconnectToken).toBeNull();
    expect(expired.endReason).toBe('expired');
    // 거부(busy)와 구분된다.
    expect(receive(phone, { type: 'end', reason: 'busy' }).endReason).toBe('busy');
  });

  it('state와 welcome과 end 말고는 상태를 바꾸지 않는다', () => {
    const client = receive(createClient(), stateMessage(1));
    const others: SessionMessage[] = [
      { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko' },
      { type: 'intent', baseVersion: 1, action: { kind: 'checkout' } },
      { type: 'menuChanged', menuVersion: 1, changes: [{ kind: 'soldOut', itemId: 'a', soldOut: true }] },
      { type: 'paymentResult', success: true, orderNumber: 'A-1' },
    ];
    for (const message of others) expect(receive(client, message)).toBe(client);
  });

  it('intent의 baseVersion은 가진 상태의 버전이다. 상태가 없으면 만들 수 없다', () => {
    expect(createIntent(createClient(), { kind: 'checkout' })).toBeNull();
    const client = receive(createClient(), stateMessage(7));
    expect(createIntent(client, { kind: 'confirm', stage: 'cart' })).toEqual({
      type: 'intent',
      baseVersion: 7,
      action: { kind: 'confirm', stage: 'cart' },
    });
  });

  it('처음 붙는 join에는 lastVersion과 토큰이 없고, 다시 붙을 때는 둘 다 담는다', () => {
    const init = { kioskId: 'kiosk-1', mode: 'lowVision' as const, lang: 'en' };
    expect(createJoin(createClient(), init)).toEqual({
      type: 'join',
      kioskId: 'kiosk-1',
      mode: 'lowVision',
      lang: 'en',
    });
    const connected = receive(createClient(), welcomeMessage(6, 'tok-1'));
    expect(createJoin(connected, init)).toEqual({
      type: 'join',
      kioskId: 'kiosk-1',
      mode: 'lowVision',
      lang: 'en',
      lastVersion: 6,
      reconnectToken: 'tok-1',
    });
  });

  it('얼린 입력도 바꾸지 않는다', () => {
    const client = deepFreeze(receive(createClient(), stateMessage(1)));
    const message = deepFreeze(stateMessage(2));
    expect(() => receive(client, message)).not.toThrow();
    expect(client.state?.version).toBe(1);
  });
});

describe('클라이언트: 속성 기반 테스트', () => {
  /** 본문이 끝까지 실행된 횟수를 세어 NUM_RUNS인지 확인한다. */
  function checkProperty<T>(arbitrary: fc.Arbitrary<T>, body: (value: T) => void): void {
    let completed = 0;
    fc.assert(
      fc.property(arbitrary, (value) => {
        body(value);
        completed += 1;
      }),
      { numRuns: NUM_RUNS },
    );
    expect(completed).toBe(NUM_RUNS);
  }

  it('S10. 어떤 순서·중복으로 받아도 버전이 거꾸로 가지 않고, 가장 높은 버전의 상태로 끝난다', () => {
    checkProperty(
      fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 1, maxLength: 40 }),
      (versions) => {
        let client: ClientSession = createClient();
        let highest = -1;
        for (const version of versions) {
          const before = client.state?.version ?? -1;
          client = receive(client, stateMessage(version));
          highest = Math.max(highest, version);
          expect(client.state?.version ?? -1).toBeGreaterThanOrEqual(before);
        }
        expect(client.state?.version).toBe(highest);
      },
    );
  });

  it('S10. 같은 메시지를 모아 다른 순서로 받아도 결과가 같다', () => {
    checkProperty(
      fc.record({
        versions: fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 1, maxLength: 30 }),
        seed: fc.infiniteStream(fc.nat()),
      }),
      ({ versions, seed }) => {
        const fold = (order: number[]): ClientSession =>
          order.reduce((client, version) => receive(client, stateMessage(version)), createClient());
        const sorted = [...versions].sort((a, b) => a - b);
        const reversed = [...sorted].reverse();
        // 무작위로 섞은 순서와 중복 한 번씩 더하기
        const picks = seed[Symbol.iterator]();
        const shuffled = [...versions];
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = picks.next().value! % (i + 1);
          [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
        }
        const duplicated = [...shuffled, ...shuffled];

        const expected = fold(sorted);
        expect(fold(reversed)).toEqual(expected);
        expect(fold(shuffled)).toEqual(expected);
        expect(fold(duplicated)).toEqual(expected);
      },
    );
  });
});
