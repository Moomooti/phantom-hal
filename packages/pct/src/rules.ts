import * as fc from 'fast-check';
import type { IntentAction, Menu, SessionState } from '@phantom-hal/protocol';
import { validateMenu } from '@phantom-hal/protocol';
import { openSession, phoneJoined, phoneLeft } from '@phantom-hal/session-sync';
import { buildView, labelsFor } from '@phantom-hal/ui-shell';
import type { Layout, LocalUi } from '@phantom-hal/ui-shell';
import { addItemFor, availableItems, cartFor, cartSeedArb, lineSeedArb, normalizeSelections, payMethodFor } from './cart';
import type { LineSeed } from './cart';
import { Rig } from './rig';
import type { PctTarget, PosProbe } from './types';

/** 한 규칙: 실행마다 새 포트로 본문을 돌린다. 본문은 어기면 예외를 던진다. */
export interface PctRule<T> {
  id: number;
  title: string;
  arbitrary: fc.Arbitrary<T>;
  check(target: PctTarget, value: T): Promise<void>;
}

export class PctViolation extends Error {}

function must(condition: boolean, message: string): asserts condition {
  if (!condition) throw new PctViolation(message);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** 새 포트와 POS 흉내내기로 본문을 돌리고 정리한다. */
async function withTarget<R>(target: PctTarget, body: (port: Awaited<ReturnType<PctTarget['create']>>) => Promise<R>): Promise<R> {
  const created = await target.create();
  try {
    return await body(created);
  } finally {
    created.dispose?.();
  }
}

/** 장바구니를 담고 checkout → confirm(cart)까지 간다. 담긴 줄의 개수를 돌려준다. */
async function fill(rig: Rig, seeds: readonly LineSeed[], from: 'kiosk' | 'phone' = 'kiosk'): Promise<number> {
  let added = 0;
  for (const seed of seeds) {
    const action = addItemFor(rig.menu, seed);
    if (action !== null && (await rig.intent(from, action))) added += 1;
  }
  return added;
}

async function toConfirmAmount(rig: Rig): Promise<void> {
  await rig.intent('kiosk', { kind: 'checkout' });
  await rig.intent('kiosk', { kind: 'confirm', stage: 'cart' });
}

// ── 1 ──
const rule1: PctRule<{ toggles: { pick: number; soldOut: boolean }[] }> = {
  id: 1,
  title: '표준 메뉴가 형식에 맞는다',
  arbitrary: fc.record({ toggles: fc.array(fc.record({ pick: fc.nat(), soldOut: fc.boolean() }), { maxLength: 4 }) }),
  check: (target, { toggles }) =>
    withTarget(target, async ({ port, pos }) => {
      const first = await port.getMenu();
      must(first.items.length > 0, '메뉴에 항목이 없다');
      for (const toggle of toggles) await pos.setSoldOut(first.items[toggle.pick % first.items.length]!.id, toggle.soldOut);
      const menu = await port.getMenu();
      const result = validateMenu(menu);
      must(result.ok, `validateMenu 위반: ${result.ok ? '' : JSON.stringify(result.violations.slice(0, 3))}`);
    }),
};

// ── 2 ──
const rule2: PctRule<{ seeds: LineSeed[]; takeout: boolean; method: number }> = {
  id: 2,
  title: '화면에서 담은 장바구니와 POS에 들어간 주문이 항목·옵션·수량까지 같다',
  arbitrary: fc.record({ seeds: cartSeedArb, takeout: fc.boolean(), method: fc.nat() }),
  check: (target, { seeds, takeout, method }) =>
    withTarget(target, async ({ port, pos }) => {
      const rig = await Rig.open(port);
      try {
        // 화면(ui-shell)의 담기 버튼이 내보내는 intent로 담는다.
        for (const seed of seeds) {
          const action = addItemFor(rig.menu, seed);
          if (action === null) continue;
          const item = rig.menu.items.find((candidate) => candidate.id === action.itemId)!;
          await rig.intent('kiosk', { kind: 'navigate', screen: { categoryId: item.category, itemId: item.id } });
          const ui: LocalUi = { showCart: false, page: 0, draft: { itemId: item.id, selections: action.selections, quantity: action.quantity } };
          const view = buildView({
            layout: 'kiosk',
            state: rig.kiosk.state!,
            menu: rig.kiosk.menu!,
            paymentResult: null,
            available: { confirmPairing: false, end: false, voiceOrder: false, help: false },
            ui,
          });
          must(view.content.kind === 'item', `항목 화면이 아니다: ${view.content.kind}`);
          const command = view.content.item.add.command;
          must(command !== null && command.type === 'intent', `담기 버튼이 비활성이다: ${item.id}`);
          await rig.intent('kiosk', command.action);
        }
        if (takeout && rig.menu.capabilities.includes('takeout')) await rig.intent('kiosk', { kind: 'setOrderType', orderType: 'takeout' });
        const cart = structuredClone(rig.kiosk.state!.cart);
        must(cart.length > 0, '장바구니가 비었다');
        await pos.setNextPayment('success');
        await toConfirmAmount(rig);
        const before = (await pos.orders()).length;
        await rig.intent('kiosk', { kind: 'confirm', stage: 'amount', method: payMethodFor(rig.menu, true, method) });
        must(rig.paymentResults.at(-1)?.success === true, `결제가 성공하지 않았다: ${JSON.stringify(rig.paymentResults.at(-1))}`);
        const orders = await pos.orders();
        must(orders.length === before + 1, `POS 주문이 ${orders.length - before}개 늘었다`);
        const posLines = orders.at(-1)!.map((line) => ({ itemId: line.itemId, selections: normalizeSelections(line.selections), quantity: line.quantity }));
        const shown = cart.map((line) => ({ itemId: line.itemId, selections: normalizeSelections(line.selections), quantity: line.quantity }));
        must(same(posLines, shown), `POS 주문 ${JSON.stringify(posLines)} ≠ 화면 ${JSON.stringify(shown)}`);
      } finally {
        rig.close();
      }
    }),
};

// ── 3 ──
const rule3: PctRule<{ seeds: LineSeed[] }> = {
  id: 3,
  title: '포트가 계산한 합계와 POS 합계가 같다',
  arbitrary: fc.record({ seeds: cartSeedArb }),
  check: (target, { seeds }) =>
    withTarget(target, async ({ port, pos }) => {
      const menu = await port.getMenu();
      const cart = cartFor(menu, seeds);
      const priced = await port.priceCart(cart);
      must(same(priced.lines.map((line) => line.lineId), cart.map((line) => line.lineId)), '금액의 줄 번호가 장바구니와 다르다');
      const posTotal = await pos.posTotal(cart);
      must(priced.total === posTotal, `포트 합계 ${priced.total} ≠ POS 합계 ${posTotal}`);
    }),
};

// ── 4 ──
const rule4: PctRule<{ pick: number; seeds: LineSeed[] }> = {
  id: 4,
  title: 'POS에서 품절되면 menuChanged가 두 화면에 도착한다',
  arbitrary: fc.record({ pick: fc.nat(), seeds: fc.array(lineSeedArb, { maxLength: 3 }) }),
  check: (target, { pick, seeds }) =>
    withTarget(target, async ({ port, pos }) => {
      const rig = await Rig.open(port);
      try {
        await fill(rig, seeds);
        const items = availableItems(rig.menu);
        must(items.length > 0, '팔 수 있는 항목이 없다');
        const item = items[pick % items.length]!;
        await pos.setSoldOut(item.id, true);
        await rig.idle();
        for (const [screen, received] of [['키오스크', rig.kioskReceived], ['폰', rig.phoneReceived]] as const) {
          const arrived = received.some(
            (message) =>
              message.type === 'menuChanged' &&
              message.changes.some((change) => change.kind === 'soldOut' && change.itemId === item.id && change.soldOut),
          );
          must(arrived, `${screen} 화면에 ${item.id} 품절 menuChanged가 오지 않았다`);
        }
        must(rig.kiosk.menu?.items.find((candidate) => candidate.id === item.id)?.soldOut === true, '키오스크 화면의 메뉴가 품절이 아니다');
      } finally {
        rig.close();
      }
    }),
};

// ── 5 ──
type Cut = 'beforeCheckout' | 'confirmCart' | 'confirmAmount' | 'paymentFailed' | 'timeout';
const FAILURE_REASONS = ['declined', 'cancelled', 'timeout', 'error'] as const;
const rule5: PctRule<{ seeds: LineSeed[]; cut: Cut; reason: number }> = {
  id: 5,
  title: '결제 전 어느 단계에서 끊겨도 POS에 주문이 남지 않는다',
  arbitrary: fc.record({
    seeds: cartSeedArb,
    cut: fc.constantFrom<Cut>('beforeCheckout', 'confirmCart', 'confirmAmount', 'paymentFailed', 'timeout'),
    reason: fc.nat(),
  }),
  check: (target, { seeds, cut, reason }) =>
    withTarget(target, async ({ port, pos }) => {
      const before = (await pos.orders()).length;
      const rig = await Rig.open(port);
      try {
        await fill(rig, seeds);
        if (cut !== 'beforeCheckout') await rig.intent('kiosk', { kind: 'checkout' });
        if (cut === 'confirmAmount' || cut === 'paymentFailed' || cut === 'timeout') await rig.intent('kiosk', { kind: 'confirm', stage: 'cart' });
        if (cut === 'paymentFailed') {
          await pos.setNextPayment(FAILURE_REASONS[reason % FAILURE_REASONS.length]!);
          await rig.intent('kiosk', { kind: 'confirm', stage: 'amount', method: payMethodFor(rig.menu, true, reason) });
          must(rig.paymentResults.every((result) => !result.success), '실패해야 할 결제가 성공했다');
        }
        if (cut === 'timeout') {
          // 폰이 떠나고 아무도 답하지 않는다: 3분 뒤 묻고 30초 뒤 끝난다.
          await rig.tick(180_000);
          await rig.tick(31_000);
          must(rig.owner === null, '시간 초과로 끝나지 않았다');
        } else {
          await rig.end();
        }
        const after = (await pos.orders()).length;
        must(after === before, `결제 전에 끝났는데 POS 주문이 ${after - before}개 남았다`);
      } finally {
        rig.close();
      }
    }),
};

// ── 6 ──
type JoinOp = { kind: 'join'; token: 'right' | 'wrong' | 'none' } | { kind: 'leave' };
const rule6: PctRule<{ ops: JoinOp[] }> = {
  id: 6,
  title: '한 키오스크에는 한 번에 폰 하나만 연결된다',
  arbitrary: fc.record({
    ops: fc.array(
      fc.oneof(
        fc.constantFrom<JoinOp>({ kind: 'join', token: 'right' }, { kind: 'join', token: 'wrong' }, { kind: 'join', token: 'none' }),
        fc.constant<JoinOp>({ kind: 'leave' }),
      ),
      { maxLength: 10 },
    ),
  }),
  check: (target, { ops }) =>
    withTarget(target, async ({ port }) => {
      const menu = await port.getMenu();
      let session = openSession(
        { via: 'qr', mode: 'senior', lang: menu.store.lang, orderType: 'dineIn', menu, reconnectToken: 'first-phone' },
        0,
      ).session;
      for (const op of ops) {
        if (op.kind === 'leave') {
          session = phoneLeft(session, 0).session ?? session;
          continue;
        }
        const token = op.token === 'right' ? 'first-phone' : op.token === 'wrong' ? 'other-phone' : undefined;
        const result = phoneJoined(session, { type: 'join', kioskId: 'k', mode: 'senior', lang: 'ko', ...(token === undefined ? {} : { reconnectToken: token }) }, 0);
        if (op.token === 'right') {
          must(result.session?.phone === 'connected', '같은 폰의 재접속이 받아들여지지 않았다');
        } else {
          must(result.discarded === 'busy', '두 번째 폰이 거부되지 않았다');
          must(same(result.outbound, [{ to: 'joiner', message: { type: 'end', reason: 'busy' } }]), '거부 응답이 그 폰에게만 가지 않았다');
          must(result.session?.reconnectToken === 'first-phone' && result.session.phone === session.phone, '두 번째 폰이 자리를 가져갔다');
        }
        session = result.session ?? session;
      }
    }),
};

// ── 7 ──
const CART_CHANGES = new Set(['addItem', 'changeOption', 'setQuantity', 'setOrderType']);
type Step7 = { from: 'kiosk' | 'phone'; pick: number; seed: LineSeed; fail: boolean };
const rule7: PctRule<{ steps: Step7[] }> = {
  id: 7,
  title: '사용자 확인 없이는 결제가 시작되지 않는다',
  arbitrary: fc.record({
    steps: fc.array(
      fc.record({ from: fc.constantFrom<'kiosk' | 'phone'>('kiosk', 'phone'), pick: fc.nat(), seed: lineSeedArb, fail: fc.boolean() }),
      { maxLength: 14 },
    ),
  }),
  check: (target, { steps }) =>
    withTarget(target, async ({ port, pos }) => {
      const rig = await Rig.open(port);
      try {
        for (const step of steps) {
          const actions: (IntentAction | null)[] = [
            addItemFor(rig.menu, step.seed),
            { kind: 'checkout' },
            { kind: 'confirm', stage: 'cart' },
            { kind: 'confirm', stage: 'amount', method: payMethodFor(rig.menu, true, step.pick) },
            { kind: 'confirm', stage: 'amount', method: payMethodFor(rig.menu, true, step.pick) },
            { kind: 'navigate', screen: { categoryId: null, itemId: null } },
            { kind: 'setQuantity', lineId: 'line-1', quantity: step.pick % 3 },
          ];
          const action = actions[step.pick % actions.length] ?? null;
          if (action === null) continue;
          await pos.setNextPayment(step.fail ? 'declined' : 'success');
          await rig.intent(step.from, action);
          if (rig.owner === null) break;
        }
        // 결제를 시작할 때마다: 그 직전의 intent가 받아들여진 confirm(amount)이고, 그 앞에 받아들여진 confirm(cart)와
        // checkout이 있으며, confirm(cart) 뒤로 장바구니가 바뀌지 않았다.
        for (const call of rig.paymentCalls) {
          const trigger = rig.log[call.logIndex];
          must(
            trigger !== undefined && trigger.accepted && trigger.action.kind === 'confirm' && trigger.action.stage === 'amount',
            '사용자의 금액 확인 없이 결제가 시작됐다',
          );
          const history = rig.log.slice(0, call.logIndex);
          const confirmCart = history.map((entry) => entry.accepted && entry.action.kind === 'confirm' && entry.action.stage === 'cart').lastIndexOf(true);
          must(confirmCart >= 0, '장바구니 확인 없이 결제가 시작됐다');
          must(history.slice(0, confirmCart).some((entry) => entry.accepted && entry.action.kind === 'checkout'), 'checkout 없이 결제가 시작됐다');
          must(
            !history.slice(confirmCart + 1).some((entry) => entry.accepted && CART_CHANGES.has(entry.action.kind)),
            '확인한 뒤 바뀐 장바구니로 결제가 시작됐다',
          );
        }
        const paying = rig.log.filter((entry) => entry.accepted && entry.action.kind === 'confirm' && entry.action.stage === 'amount').length;
        must(paying === rig.paymentCalls.length, '받아들여진 금액 확인과 결제 시작의 횟수가 다르다');
      } finally {
        rig.close();
      }
    }),
};

// ── 8 ──
/** 언어에 따라 달라질 수 있는 글 열쇠. 이것을 지운 화면은 언어와 상관없이 같아야 한다. */
const TEXT_KEYS = new Set([
  'name', 'label', 'text', 'description', 'title', 'accessibleName', 'optionNames', 'allergens', 'emptyText',
  'amountCheckingText', 'orderTypeTitle', 'orderNumberLabel', 'allergensLabel', 'waitingText', 'message', 'converted', 'hint',
]);
function stripText(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripText);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !TEXT_KEYS.has(key)).map(([key, child]) => [key, stripText(child)]));
  }
  return value;
}
const rule8: PctRule<{ seeds: LineSeed[]; screen: number; stage: number; showCart: boolean; page: number }> = {
  id: 8,
  title: '언어를 바꿔도 id와 금액은 그대로다',
  arbitrary: fc.record({
    seeds: fc.array(lineSeedArb, { maxLength: 4 }),
    screen: fc.nat(),
    stage: fc.nat(),
    showCart: fc.boolean(),
    page: fc.nat(3),
  }),
  check: (target, { seeds, screen, stage, showCart, page }) =>
    withTarget(target, async ({ port }) => {
      const rig = await Rig.open(port);
      try {
        await fill(rig, seeds);
        const menu = rig.kiosk.menu!;
        const item = menu.items[screen % (menu.items.length + 1)];
        await rig.intent('kiosk', { kind: 'navigate', screen: { categoryId: item?.category ?? null, itemId: item?.id ?? null } });
        if (stage % 3 >= 1) await rig.intent('kiosk', { kind: 'checkout' });
        if (stage % 3 >= 2) await rig.intent('kiosk', { kind: 'confirm', stage: 'cart' });
        const state = rig.kiosk.state!;
        const view = (layout: Layout, lang: string) =>
          stripText(
            buildView({
              layout,
              state: { ...state, lang } satisfies SessionState,
              menu,
              paymentResult: null,
              labels: labelsFor(lang),
              convertPrice: lang === 'en' ? (amount) => `about $${(amount * 0.00072).toFixed(2)}` : undefined,
              available: { confirmPairing: true, end: true, voiceOrder: true, help: true },
              ui: { showCart, page, draft: null },
            }),
          );
        for (const layout of ['kiosk', 'phone'] as const) {
          must(same(view(layout, 'ko'), view(layout, 'en')), `${layout}: 언어를 바꾸자 id·금액·조작이 바뀌었다`);
        }
      } finally {
        rig.close();
      }
    }),
};

// ── 9 ──
type NetOp =
  | { t: 'input'; from: 'kiosk' | 'phone'; pick: number; seed: LineSeed }
  | { t: 'deliverOwner'; index: number }
  | { t: 'deliver'; to: 'kiosk' | 'phone'; index: number }
  | { t: 'duplicate'; to: 'kiosk' | 'phone'; index: number };
const netOpArb: fc.Arbitrary<NetOp> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ t: fc.constant('input' as const), from: fc.constantFrom<'kiosk' | 'phone'>('kiosk', 'phone'), pick: fc.nat(), seed: lineSeedArb }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('deliverOwner' as const), index: fc.nat() }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('deliver' as const), to: fc.constantFrom<'kiosk' | 'phone'>('kiosk', 'phone'), index: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('duplicate' as const), to: fc.constantFrom<'kiosk' | 'phone'>('kiosk', 'phone'), index: fc.nat() }) },
);
const rule9: PctRule<{ ops: NetOp[] }> = {
  id: 9,
  title: '키오스크와 폰에 무작위 순서로 동시에 입력해도, 끝나면 두 화면의 상태가 같다',
  arbitrary: fc.record({ ops: fc.array(netOpArb, { maxLength: 30 }) }),
  check: (target, { ops }) =>
    withTarget(target, async ({ port, pos }) => {
      await pos.setNextPayment('success');
      const rig = await Rig.open(port, { immediate: false });
      try {
        // 처음 메시지(welcome, state)를 전한다.
        while (rig.toKiosk.length > 0) rig.deliverTo('kiosk', 0);
        while (rig.toPhone.length > 0) rig.deliverTo('phone', 0);
        const inputFor = (op: Extract<NetOp, { t: 'input' }>): IntentAction | null => {
          const list: (IntentAction | null)[] = [
            addItemFor(rig.menu, op.seed),
            { kind: 'navigate', screen: { categoryId: rig.menu.categories[op.pick % rig.menu.categories.length]?.id ?? null, itemId: null } },
            { kind: 'setQuantity', lineId: `line-${1 + (op.pick % 3)}`, quantity: op.pick % 3 },
            { kind: 'checkout' },
            { kind: 'confirm', stage: 'cart' },
            { kind: 'confirm', stage: 'amount', method: payMethodFor(rig.menu, true, op.pick) },
          ];
          return list[op.pick % list.length] ?? null;
        };
        for (const op of ops) {
          if (op.t === 'input') {
            const action = inputFor(op);
            if (action !== null) await rig.intent(op.from, action);
          } else if (op.t === 'deliverOwner') {
            const [next] = rig.toOwner.splice(op.index % Math.max(rig.toOwner.length, 1), 1);
            if (next !== undefined) await rig.deliverIntent(next.from, next.message);
          } else {
            const queue = op.to === 'kiosk' ? rig.toKiosk : rig.toPhone;
            if (queue.length === 0) continue;
            const index = op.index % queue.length;
            if (op.t === 'duplicate') queue.push(queue[index]!);
            else rig.deliverTo(op.to, index);
          }
        }
        // 마무리: 남은 메시지를 모두 전한다(전하는 동안 생긴 것까지).
        for (let guard = 0; guard < 1_000 && (rig.toOwner.length + rig.toKiosk.length + rig.toPhone.length) > 0; guard += 1) {
          const next = rig.toOwner.shift();
          if (next !== undefined) await rig.deliverIntent(next.from, next.message);
          while (rig.toKiosk.length > 0) rig.deliverTo('kiosk', 0);
          while (rig.toPhone.length > 0) rig.deliverTo('phone', 0);
        }
        must(rig.owner !== null, '세션이 끝났다');
        must(same(rig.kiosk.state, rig.owner.state), '키오스크 화면의 상태가 주인과 다르다');
        must(same(rig.phone.state, rig.owner.state), '폰의 상태가 주인과 다르다');
      } finally {
        rig.close();
      }
    }),
};

export const PCT_RULES: PctRule<never>[] = [rule1, rule2, rule3, rule4, rule5, rule6, rule7, rule8, rule9] as unknown as PctRule<never>[];

export type { Menu, PosProbe };
