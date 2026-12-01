import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildView, pricingMatches } from '../src/index';
import type { Content, LineView, Money, ShellInput, ShellView } from '../src/index';
import { freshInputArb, inputArb } from './arbitraries';
import { buttonsOf, deepFreeze, intentsOf } from './helpers';
import { checkProperty } from './property';

const DEFAULT_FOOTER = ['담은 것', '말로 주문', '도와줘'];

const isPlain = (view: ShellView): boolean => view.content.kind !== 'covered' && view.content.kind !== 'pairing';

/** 장바구니 줄과 합계의 금액을 모은다. */
function moneyOf(content: Content): { lines: LineView[]; total: Money | null } | null {
  if (content.kind === 'cart' || content.kind === 'confirmAmount') return { lines: content.lines, total: content.total };
  if (content.kind === 'confirmCart') return { lines: content.lines, total: null };
  return null;
}

/** 입력 하나가 가림인지, 연결 확인 대기인지. */
const isPending = (input: ShellInput): boolean => input.state.pairing.status === 'pending';
const isCovered = (input: ShellInput): boolean => input.layout === 'kiosk' && input.state.cover;

describe('뷰 모델: 속성 기반 테스트', () => {
  it('U1. 가림과 연결 확인 대기가 아니면 틀(가게 이름, 세 버튼)이 같고, 키오스크와 폰은 같은 종류의 화면을 같은 순서로 그린다', () => {
    let compared = 0;
    checkProperty(freshInputArb, (input) => {
      // 같은 입력의 키오스크가 가려져 있으면 비교할 수 없으므로 가림을 끈다.
      const kiosk = buildView({ ...input, layout: 'kiosk', state: { ...input.state, cover: false } });
      const phone = buildView({ ...input, layout: 'phone' });
      for (const view of [kiosk, phone]) {
        if (!isPlain(view)) continue;
        expect(view.title).toBe(input.menu.store.name);
        expect(view.footer.map((button) => button.label)).toEqual(DEFAULT_FOOTER);
      }
      // 키오스크 화면을 가리지 않으면 두 레이아웃이 같은 종류의 화면이다.
      expect(phone.content.kind).toBe(kiosk.content.kind);
      expect(phone.footer.map((b) => [b.label, b.disabled])).toEqual(kiosk.footer.map((b) => [b.label, b.disabled]));
      expect(phone.overlay === null).toBe(kiosk.overlay === null);

      if (kiosk.content.kind === 'browse' && phone.content.kind === 'browse') {
        compared += 1;
        const kioskIds = kiosk.content.items.map((item) => item.id);
        const phoneIds = phone.content.items.map((item) => item.id);
        // 첫 쪽의 항목은 같은 순서다. 키오스크는 폰보다 많이 보여 준다(폰의 목록형은 전부 보여 준다).
        if (phone.listStyle) expect(phoneIds.slice(0, kioskIds.length)).toEqual(kioskIds);
        else expect(kioskIds.slice(0, phoneIds.length)).toEqual(phoneIds);
        expect(kioskIds.length).toBeLessThanOrEqual(6);
        if (!phone.listStyle) expect(phoneIds.length).toBeLessThanOrEqual(4);
        expect(kiosk.content.categories.map((c) => c.id)).toEqual(phone.content.categories.map((c) => c.id));
      }
    });
    expect(compared).toBeGreaterThan(0);
  });

  it('U1. 모드는 배율과 목록형으로만 나타난다: senior·easy는 큰 글씨, 폰 lowVision은 목록형', () => {
    checkProperty(freshInputArb, (input) => {
      const view = buildView(input);
      expect(view.scale).toBe(input.state.mode === 'senior' || input.state.mode === 'easy' ? 'large' : 'normal');
      expect(view.listStyle).toBe(input.layout === 'phone' && input.state.mode === 'lowVision');
    });
  });

  it('U2. 가림: 키오스크에서 covered(없으면 lowVision)이면 확인 대기가 아닌 한 아무것도 그리지 않는다. 폰은 가리지 않는다', () => {
    let covered = 0;
    checkProperty(inputArb, (input) => {
      const view = buildView(input);
      if (isPending(input)) {
        expect(view.content.kind).toBe('pairing');
      } else if (isCovered(input)) {
        covered += 1;
        expect(view.content).toEqual({ kind: 'covered' });
        expect(view.title).toBeNull();
        expect(view.header).toBeNull();
        expect(view.footer).toEqual([]);
        expect(view.overlay).toBeNull();
        expect(buttonsOf(view)).toEqual([]);
      } else {
        expect(view.content.kind).not.toBe('covered');
      }
    });
    expect(covered).toBeGreaterThan(0);
  });

  it('U3. 입력을 바꾸지 않고, 얼린 입력으로도 예외 없이 같은 화면을 만든다', () => {
    checkProperty(inputArb, (input) => {
      const snapshot = structuredClone(input);
      const expected = buildView(input);
      expect(input).toEqual(snapshot);
      expect(buildView(input)).toEqual(expected); // 같은 입력에 같은 결과
      expect(buildView(deepFreeze(structuredClone(input)))).toEqual(expected);
    });
  });

  it('U4. 금액은 포트가 계산한 값에서만 온다: 맞으면 그 값 그대로, 맞지 않거나 없으면 없다. 메뉴 가격이 바뀌어도 줄 금액과 합계는 그대로다', () => {
    let matched = 0;
    let withTotal = 0;
    checkProperty(
      fc.record({ input: inputArb, prices: fc.array(fc.integer({ min: 0, max: 9_999 }), { minLength: 1, maxLength: 9 }) }),
      ({ input, prices }) => {
        const view = buildView(input);
        const money = moneyOf(view.content);
        if (money === null) return;
        const pricing = input.state.pricing;
        const ok = pricingMatches(input.state.cart, pricing);
        if (ok) matched += 1;

        for (const line of money.lines) {
          const priced = ok ? pricing!.lines.find((candidate) => candidate.lineId === line.lineId) : undefined;
          expect(line.amount?.amount, `줄 ${line.lineId} 금액`).toBe(priced?.amount);
        }
        if (view.content.kind === 'cart' || view.content.kind === 'confirmAmount') {
          expect(money.total?.amount).toBe(ok ? pricing!.total : undefined);
          if (money.total !== null) withTotal += 1;
        }
        if (view.content.kind === 'confirmAmount') {
          // 금액을 보지 않고 확인하게 하지 않는다: 금액이 없거나 맞지 않으면 결제 수단 버튼이 모두 비활성이다.
          for (const choice of view.content.pay) {
            expect(choice.button.disabled).toBe(!ok);
            expect(choice.button.command === null).toBe(!ok);
          }
        }

        // 메뉴 가격만 바꿔도 줄 금액과 합계는 그대로다. 화면이 금액을 더하거나 곱하지 않는다.
        const repriced: ShellInput = {
          ...input,
          menu: { ...input.menu, items: input.menu.items.map((item, i) => ({ ...item, price: prices[i % prices.length]! })) },
        };
        const money2 = moneyOf(buildView(repriced).content);
        expect(money2?.lines.map((line) => [line.amount?.amount, line.discount?.amount])).toEqual(
          money.lines.map((line) => [line.amount?.amount, line.discount?.amount]),
        );
        expect(money2?.total?.amount).toBe(money.total?.amount);
      },
    );
    expect(matched).toBeGreaterThan(0);
    expect(withTotal).toBeGreaterThan(0);
  });

  it('U5. 결제 단계마다 내보내는 intent 종류가 정해져 있고, 단계를 건너뛰는 intent는 없다', () => {
    const stageCounts = new Map<string, number>();
    checkProperty(inputArb, (input) => {
      const view = buildView(input);
      const kinds = intentsOf(view).map((action) => (action.kind === 'confirm' ? `confirm:${action.stage}` : action.kind));
      const unique = new Set(kinds);
      if (!isPlain(view)) {
        expect(kinds).toEqual([]); // 가림과 연결 확인 대기에는 intent를 내보내는 조작이 없다
        return;
      }
      const stage = input.state.paymentStage;
      stageCounts.set(String(stage), (stageCounts.get(String(stage)) ?? 0) + 1);
      const allowed: Record<string, string[]> = {
        null: ['navigate', 'addItem', 'setQuantity', 'setOrderType', 'checkout', 'setCover'],
        confirmCart: ['confirm:cart', 'navigate', 'setCover'],
        confirmAmount: ['confirm:amount', 'navigate', 'setCover'],
        paying: ['navigate', 'setCover'], // 묻는 중의 "계속할게요"와 화면 가리기뿐이다
        done: ['navigate', 'setCover'],
        failed: ['checkout', 'navigate', 'setCover'],
      };
      for (const kind of unique) expect(allowed[String(stage)], `${stage}에서 ${kind}`).toContain(kind);
      // 결제 중과 완료에는 묻기("계속할게요")가 없으면 intent가 없다.
      if ((stage === 'paying' || stage === 'done') && view.overlay === null) {
        expect(kinds.filter((kind) => kind !== 'setCover')).toEqual([]);
      }
      // confirm은 단계에 딱 맞을 때만 나간다.
      if (unique.has('confirm:amount')) expect(stage).toBe('confirmAmount');
      if (unique.has('confirm:cart')) expect(stage).toBe('confirmCart');
    });
    for (const stage of ['null', 'confirmCart', 'confirmAmount', 'paying', 'done', 'failed']) {
      expect(stageCounts.get(stage) ?? 0, `${stage} 단계가 시험에 나왔는지`).toBeGreaterThan(0);
    }
  });

  it('U6. 연결 확인 대기에는 코드만 그린다. 키오스크는 확인 콜백 버튼 하나, 폰은 버튼이 없다. intent를 내보내는 조작이 없다', () => {
    let pending = 0;
    checkProperty(inputArb, (input) => {
      if (!isPending(input)) return;
      pending += 1;
      const view = buildView(input);
      expect(view.content.kind).toBe('pairing');
      expect(view.title).toBeNull();
      expect(view.header).toBeNull();
      expect(view.footer).toEqual([]);
      expect(view.overlay).toBeNull();
      expect(intentsOf(view)).toEqual([]);
      const content = view.content as Extract<Content, { kind: 'pairing' }>;
      if (input.state.pairing.status === 'pending') expect(content.code).toBe(input.state.pairing.code);
      if (input.layout === 'kiosk') {
        expect(content.button?.command === null).toBe(!input.available.confirmPairing);
        if (content.button?.command !== null) {
          expect(content.button?.command).toEqual({ type: 'callback', name: 'confirmPairing' });
        }
      } else {
        expect(content.button).toBeNull();
      }
      // 주문 정보는 없다.
      const json = JSON.stringify(view);
      expect(json).not.toContain(input.menu.store.name === '' ? '\u0000' : `"${input.menu.store.name}"`);
    });
    expect(pending).toBeGreaterThan(0);
  });

  it('U7. 묻는 중이면(가림과 확인 대기가 아닐 때) 묻기가 보이고, "계속할게요"는 현재 위치 navigate, "그만할래요"는 end 콜백이다', () => {
    let shown = 0;
    checkProperty(inputArb, (input) => {
      const view = buildView(input);
      const asking = input.state.idlePrompt !== null && isPlain(view);
      expect(view.overlay !== null).toBe(asking);
      if (view.overlay === null) return;
      shown += 1;
      expect(view.overlay.keepGoing.command).toEqual({
        type: 'intent',
        action: {
          kind: 'navigate',
          screen: { categoryId: input.state.screen.categoryId, itemId: input.state.screen.itemId },
        },
      });
      expect(view.overlay.end.command === null).toBe(!input.available.end);
      if (view.overlay.end.command !== null) expect(view.overlay.end.command).toEqual({ type: 'callback', name: 'end' });
    });
    expect(shown).toBeGreaterThan(0);
  });
});
