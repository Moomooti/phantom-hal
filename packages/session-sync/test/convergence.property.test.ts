import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { actionArb, menuChangesArb } from './arbitraries';
import { nfcInit, qrInit } from './fixtures';
import { checkProperty } from './property';
import { openWorld, settle, step } from './simulation';
import type { Event, World } from './simulation';

/**
 * PCT 9번: 키오스크와 폰에 무작위 순서로 동시에 입력해도, 끝나면 두 화면의 상태가 같다.
 * session-sync 쪽 속성이다. `packages/pct`는 같은 규칙을 실제 포트와 화면 엔진에 적용한다.
 */

const endpointArb = fc.constantFrom('phone' as const, 'kiosk' as const);
const pickArb = fc.nat();

/** 손실과 끊김이 없는 이벤트. 순서 뒤바뀜, 중복, 지연만 있다. */
const losslessEventArb: fc.Arbitrary<Event> = fc.oneof(
  { weight: 14, arbitrary: fc.record({ t: fc.constant('input' as const), who: endpointArb, action: actionArb }) },
  { weight: 8, arbitrary: fc.record({ t: fc.constant('deliverOwner' as const), pick: pickArb }) },
  { weight: 8, arbitrary: fc.record({ t: fc.constant('deliverPhone' as const), pick: pickArb }) },
  { weight: 8, arbitrary: fc.record({ t: fc.constant('deliverKiosk' as const), pick: pickArb }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant('dup' as const),
      queue: fc.constantFrom('owner' as const, 'phone' as const, 'kiosk' as const),
      pick: pickArb,
    }),
  },
  { weight: 1, arbitrary: fc.constant<Event>({ t: 'confirmPairing' }) },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('tick' as const),
      advance: fc.constantFrom(0, 1_000, 60_000, 179_999, 180_000, 200_000),
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('paymentResult' as const), success: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('menuChange' as const), changes: menuChangesArb }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant('pricing' as const), fresh: fc.constantFrom(true, true, true, false) }),
  },
);

/** 손실과 폰의 끊김·재연결이 더해진 이벤트. */
const lossyEventArb: fc.Arbitrary<Event> = fc.oneof(
  { weight: 12, arbitrary: losslessEventArb },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('drop' as const),
      queue: fc.constantFrom('owner' as const, 'phone' as const),
      pick: pickArb,
    }),
  },
  { weight: 1, arbitrary: fc.constant<Event>({ t: 'leave' }) },
  { weight: 2, arbitrary: fc.constant<Event>({ t: 'rejoin' }) },
);

/** 안내된 입력으로 장바구니와 결제 단계까지 가게 한 앞부분(그 사이 전달도 섞는다). */
const eventsArb = (event: fc.Arbitrary<Event>) => fc.array(event, { minLength: 1, maxLength: 80 });

const viaArb = fc.constantFrom('nfc' as const, 'qr' as const);
const initOf = (via: 'nfc' | 'qr') => (via === 'nfc' ? nfcInit() : qrInit());
const picksArb = fc.array(pickArb, { minLength: 1, maxLength: 200 });

/** 끝난 뒤 세 상태가 같은지 확인한다. */
function expectConverged(world: World): void {
  if (world.owner === null) {
    // 세션이 끝났다. 키오스크 화면도 폰도 끝났음을 안다(폰이 끊긴 사이에 끝났다면 다시 붙을 때 expired를 받는다).
    expect(world.kiosk.state).toBeNull();
    expect(world.kiosk.ended).toBe(true);
    expect(world.phone.state).toBeNull();
    expect(world.phone.ended, '폰이 끝났음을 모른다').toBe(true);
    return;
  }
  expect(world.phone.state, '폰 상태가 주인과 다르다').toEqual(world.owner.state);
  expect(world.kiosk.state, '키오스크 화면 상태가 주인과 다르다').toEqual(world.owner.state);
}

describe('PCT 9번(session-sync): 동시 입력과 재연결 뒤 두 화면의 상태가 같다', () => {
  it('S9-1. 지연, 순서 뒤바뀜, 중복이 있어도(손실 없음) 끝나면 폰, 키오스크 화면, 주인의 상태가 같다', () => {
    let inputsSent = 0;
    let accepted = 0;
    checkProperty(
      fc.record({ via: viaArb, events: eventsArb(losslessEventArb), picks: picksArb }),
      ({ via, events, picks }) => {
        const world = openWorld(initOf(via));
        for (const event of events) {
          step(world, event);
          if (event.t === 'input') inputsSent += 1;
        }
        settle(world, picks, { reconnect: false });
        expectConverged(world);
        if (world.owner !== null && world.owner.state.version > 0) accepted += 1;
      },
    );
    expect(inputsSent).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(0);
  });

  it('S9-2. 손실과 폰의 끊김이 있어도, 폰이 다시 붙어 전체 state를 받으면 끝나면 상태가 같다', () => {
    let reconnects = 0;
    checkProperty(
      fc.record({ via: viaArb, events: eventsArb(lossyEventArb), picks: picksArb }),
      ({ via, events, picks }) => {
        const world = openWorld(initOf(via));
        for (const event of events) {
          step(world, event);
          if (event.t === 'rejoin') reconnects += 1;
        }
        settle(world, picks, { reconnect: true });
        expectConverged(world);
      },
    );
    expect(reconnects).toBeGreaterThan(0);
  });

  it('S9-3. 키오스크 화면과 폰이 같은 버전에서 동시에 보낸 입력이 어떤 순서로 도착해도 장바구니가 같아진다', () => {
    checkProperty(
      fc.record({
        via: fc.constant('qr' as const),
        phoneActions: fc.array(actionArb, { minLength: 1, maxLength: 6 }),
        kioskActions: fc.array(actionArb, { minLength: 1, maxLength: 6 }),
        picks: picksArb,
      }),
      ({ via, phoneActions, kioskActions, picks }) => {
        const world = openWorld(initOf(via));
        // 두 화면이 모두 version 0을 보고 있을 때 각자 여러 번 입력한다.
        for (const action of phoneActions) step(world, { t: 'input', who: 'phone', action });
        for (const action of kioskActions) step(world, { t: 'input', who: 'kiosk', action });
        settle(world, picks, { reconnect: false });
        expectConverged(world);
      },
    );
  });
});
