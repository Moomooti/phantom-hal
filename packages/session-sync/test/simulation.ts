import type { IntentAction, IntentMessage, MenuChange, SessionMessage } from '@phantom-hal/protocol';
import {
  applyMenuChange,
  applyPaymentResult,
  applyPricing,
  pricingFailed,
  confirmPairing,
  createClient,
  createIntent,
  createJoin,
  openSession,
  phoneJoined,
  phoneLeft,
  receive,
  receiveIntent,
  tick,
} from '../src/index';
import type { ClientSession, Endpoint, Outbound, OwnerSession, SessionInit, StepResult } from '../src/index';

/**
 * PCT 9번을 위한 네트워크 모형.
 *
 * 주인(키오스크) 하나와 클라이언트 둘(폰, 키오스크 화면), 그리고 큐 세 개로 이뤄진다.
 *   - toOwner: 폰과 키오스크 화면이 주인에게 보낸 intent
 *   - toPhone, toKiosk: 주인이 폰과 키오스크 화면에 보낸 메시지
 * 큐에서는 아무 위치의 메시지나 꺼낼 수 있고(순서 뒤바뀜), 복사할 수 있고(중복), 지울 수 있다(손실).
 *
 * 손실은 폰 쪽 통신에서 `state`·`menuChanged`·폰의 intent에만 일어난다. 키오스크 화면은 같은 기기 안의 통신이라
 * 손실이 없고, `welcome`과 `end`는 지우지 않는다. 손실은 폰이 다시 붙을 때 전체 state를 받아서 메운다.
 * 폰이 끊긴 사이 세션이 끝났다면, 다시 붙을 때 `end`(`expired`)를 받아 끝났음을 안다.
 */

export interface ToOwner {
  from: Endpoint;
  message: IntentMessage;
}

export interface World {
  owner: OwnerSession | null;
  phone: ClientSession;
  kiosk: ClientSession;
  /** 폰이 지금 연결돼 있다고 믿는지(폰이 보내기를 멈추는 기준). */
  phoneOnline: boolean;
  toOwner: ToOwner[];
  toPhone: SessionMessage[];
  toKiosk: SessionMessage[];
  now: number;
}

export type Event =
  | { t: 'input'; who: Endpoint; action: IntentAction }
  | { t: 'deliverOwner'; pick: number }
  | { t: 'deliverPhone'; pick: number }
  | { t: 'deliverKiosk'; pick: number }
  | { t: 'dup'; queue: 'owner' | 'phone' | 'kiosk'; pick: number }
  | { t: 'drop'; queue: 'owner' | 'phone'; pick: number }
  | { t: 'leave' }
  | { t: 'rejoin' }
  | { t: 'confirmPairing' }
  | { t: 'tick'; advance: number }
  | { t: 'paymentResult'; success: boolean }
  | { t: 'menuChange'; changes: MenuChange[] }
  | { t: 'pricing'; fresh: boolean; fail?: boolean };

function enqueue(world: World, outbound: Outbound[]): void {
  for (const { to, message } of outbound) {
    if (to === 'phone' || to === 'both' || to === 'joiner') world.toPhone.push(message);
    if (to === 'kiosk' || to === 'both') world.toKiosk.push(message);
  }
}

/** 주인에게 일어난 일의 결과를 세계에 반영한다. */
function apply(world: World, result: StepResult): void {
  world.owner = result.session;
  enqueue(world, result.outbound);
}

function take<T>(queue: T[], pick: number): T | undefined {
  if (queue.length === 0) return undefined;
  const [item] = queue.splice(pick % queue.length, 1);
  return item;
}

/** 세계를 만들고, 처음 나가는 메시지(폰에게 welcome, 키오스크 화면에 state)를 바로 전달한다. */
export function openWorld(init: SessionInit): World {
  const { session, outbound } = openSession(init, 0);
  const world: World = {
    owner: session,
    phone: createClient(),
    kiosk: createClient({ menu: init.menu }),
    phoneOnline: true,
    toOwner: [],
    toPhone: [],
    toKiosk: [],
    now: 0,
  };
  enqueue(world, outbound);
  for (const message of world.toPhone.splice(0)) world.phone = receive(world.phone, message);
  for (const message of world.toKiosk.splice(0)) world.kiosk = receive(world.kiosk, message);
  return world;
}

function rejoin(world: World): void {
  // 세션이 이미 끝났어도 폰은 다시 붙으려 한다. 이때 주인(null)이 end(expired)로 답한다.
  const join = createJoin(world.phone, { kioskId: 'k', mode: 'senior', lang: 'ko' });
  apply(world, phoneJoined(world.owner, join, world.now));
  world.phoneOnline = true;
}

export function step(world: World, event: Event): void {
  world.now += 1 + (event.t === 'tick' ? event.advance : 0);
  switch (event.t) {
    case 'input': {
      if (event.who === 'phone' && !world.phoneOnline) return;
      const client = event.who === 'phone' ? world.phone : world.kiosk;
      const message = createIntent(client, event.action);
      if (message !== null) world.toOwner.push({ from: event.who, message });
      return;
    }
    case 'deliverOwner': {
      const item = take(world.toOwner, event.pick);
      if (item !== undefined) apply(world, receiveIntent(world.owner, item.message, item.from, world.now));
      return;
    }
    case 'deliverPhone': {
      const message = take(world.toPhone, event.pick);
      if (message !== undefined) world.phone = receive(world.phone, message);
      return;
    }
    case 'deliverKiosk': {
      const message = take(world.toKiosk, event.pick);
      if (message !== undefined) world.kiosk = receive(world.kiosk, message);
      return;
    }
    case 'dup': {
      const queue = event.queue === 'owner' ? world.toOwner : event.queue === 'phone' ? world.toPhone : world.toKiosk;
      if (queue.length > 0) (queue as unknown[]).push(structuredClone(queue[event.pick % queue.length]));
      return;
    }
    case 'drop': {
      if (event.queue === 'owner') {
        const index = world.toOwner.length === 0 ? -1 : event.pick % world.toOwner.length;
        if (index >= 0 && world.toOwner[index]!.from === 'phone') world.toOwner.splice(index, 1);
      } else {
        const index = world.toPhone.length === 0 ? -1 : event.pick % world.toPhone.length;
        const type = index >= 0 ? world.toPhone[index]!.type : null;
        if (type === 'state' || type === 'menuChanged') world.toPhone.splice(index, 1);
      }
      return;
    }
    case 'leave': {
      if (!world.phoneOnline) return;
      world.phoneOnline = false;
      apply(world, phoneLeft(world.owner, world.now));
      return;
    }
    case 'rejoin': {
      if (!world.phoneOnline) rejoin(world);
      return;
    }
    case 'confirmPairing':
      apply(world, confirmPairing(world.owner, world.now));
      return;
    case 'tick':
      apply(world, tick(world.owner, world.now));
      return;
    case 'paymentResult':
      apply(world, applyPaymentResult(world.owner, event.success, world.now));
      return;
    case 'menuChange':
      apply(world, applyMenuChange(world.owner, event.changes, world.now));
      return;
    case 'pricing': {
      // 키오스크가 포트로 지금 장바구니를 계산해 넘긴다. fresh가 거짓이면 낡은 revision의 결과다.
      const cart = world.owner?.state.cart ?? [];
      const lines = cart.map((line) => ({ lineId: line.lineId, amount: 1000 * line.quantity, discount: 0 }));
      const pricing = { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
      const revision = (world.owner?.cartRevision ?? 0) - (event.fresh ? 0 : 1);
      if (event.fail === true) apply(world, pricingFailed(world.owner, revision, world.now));
      else apply(world, applyPricing(world.owner, pricing, revision, world.now));
      return;
    }
  }
}

/**
 * 마무리: (손실이 있을 때는) 폰이 다시 붙어 전체 state를 받고, 남은 메시지를 모두 전달한다.
 * 전달 순서는 `picks`로 정하므로 큐와 위치가 뒤섞인다.
 */
export function settle(world: World, picks: number[], options: { reconnect: boolean }): void {
  if (options.reconnect) rejoin(world);
  let i = 0;
  const next = (): number => picks[i++ % picks.length]!;
  while (world.toOwner.length + world.toPhone.length + world.toKiosk.length > 0) {
    const live: ('owner' | 'phone' | 'kiosk')[] = [];
    if (world.toOwner.length > 0) live.push('owner');
    if (world.toPhone.length > 0) live.push('phone');
    if (world.toKiosk.length > 0) live.push('kiosk');
    const queue = live[next() % live.length]!;
    const pick = next();
    step(world, { t: queue === 'owner' ? 'deliverOwner' : queue === 'phone' ? 'deliverPhone' : 'deliverKiosk', pick });
  }
}
