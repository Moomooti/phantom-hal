import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  answerPending,
  createScriptedLlm,
  guardIntents,
  intentsOf,
  orderFromText,
  reorderLast,
  resolvePending,
} from '../src/index';
import type { LineResult } from '../src/index';
import { anyAnswerArb, historyArb, idPool, menuArb, orderAnswerArb, pickAnswerArb } from './arbitraries';
import { expectNoForeignText, expectSafeAddItem, expectSafeLine, expectSafeReply } from './oracle';
import { checkAsyncProperty, checkProperty } from './property';

/** 메뉴와 그 메뉴에 맞춘 order 답. */
const menuWithAnswer = menuArb.chain((menu) => fc.record({ menu: fc.constant(menu), answer: anyAnswerArb(orderAnswerArb(menu)) }));

describe('말로 주문 검사: LLM이 무엇을 돌려주든 선을 넘지 않는다', () => {
  it('A1. intent는 모두 정해진 필드의 addItem이고, 품절이 아닌 메뉴 항목·규칙을 지킨 선택·1 이상의 정수 수량이다', async () => {
    let produced = 0;
    await checkAsyncProperty(menuWithAnswer, async ({ menu, answer }) => {
      const reply = await orderFromText(createScriptedLlm({ order: answer }), menu, '말', 'ko');
      const intents = intentsOf(menu, reply);
      for (const action of intents) expectSafeAddItem(menu, action);
      produced += intents.length;
    });
    // 무작위 답이 실제로 담기까지 닿는지(검사가 비어 있지 않은지) 확인한다.
    expect(produced).toBeGreaterThan(30);
  });

  it('A2, A3. 결과의 모든 id는 메뉴에 있고, 후보는 2~3개이며, 결제·금액 낱말과 LLM이 준 글이 없다', async () => {
    const seen = new Set<string>();
    await checkAsyncProperty(menuWithAnswer, async ({ menu, answer }) => {
      const reply = await orderFromText(createScriptedLlm({ order: answer }), menu, '말', 'ko');
      expectSafeReply(menu, reply);
      seen.add(reply.kind);
      if (reply.kind === 'proposal') for (const line of reply.lines) seen.add(line.kind);
    });
    // 모든 종류의 결과에 실제로 닿는다.
    for (const kind of ['proposal', 'notUnderstood', 'noHistory', 'ready', 'ask', 'choose', 'rejected']) {
      expect(seen.has(kind), kind).toBe(true);
    }
  });

  it('A4. 되물음과 후보에 무작위 id로 여러 번 답해도, 말로 답해도 A1~A3이 성립한다', async () => {
    let resolved = 0;
    const arb = menuArb.chain((menu) =>
      fc.record({
        menu: fc.constant(menu),
        answer: orderAnswerArb(menu),
        picks: fc.array(fc.array(fc.constantFrom(...idPool(menu)), { maxLength: 3 }), { minLength: 1, maxLength: 4 }),
        spoken: fc.array(pickAnswerArb(menu), { minLength: 1, maxLength: 3 }),
      }),
    );
    await checkAsyncProperty(arb, async ({ menu, answer, picks, spoken }) => {
      const reply = await orderFromText(createScriptedLlm({ order: answer }), menu, '말', 'ko');
      if (reply.kind !== 'proposal') return;
      for (const start of reply.lines) {
        let line: LineResult = start;
        for (const ids of picks) {
          if (line.kind !== 'ask' && line.kind !== 'choose') break;
          line = resolvePending(menu, line, ids);
          expectSafeLine(menu, line);
          expectNoForeignText(menu, line);
          resolved += 1;
        }
        for (const pick of spoken) {
          if (line.kind !== 'ask' && line.kind !== 'choose') break;
          line = await answerPending(createScriptedLlm({ pick }), menu, line, '대답', 'ko');
          expectSafeLine(menu, line);
          expectNoForeignText(menu, line);
        }
        for (const action of intentsOf(menu, [line])) expectSafeAddItem(menu, action);
      }
    });
    expect(resolved).toBeGreaterThan(30);
  });

  it('A4. 이력(지어낸 id와 틀린 수량이 섞임)으로 다시 주문해도 A1~A3이 성립한다', () => {
    const arb = menuArb.chain((menu) => fc.record({ menu: fc.constant(menu), history: historyArb(menu) }));
    checkProperty(arb, ({ menu, history }) => {
      const reply = reorderLast(history, 'k1', menu);
      expectSafeReply(menu, reply);
      for (const action of intentsOf(menu, reply)) expectSafeAddItem(menu, action);
    });
  });

  it('A1. 안전 거름은 어떤 값이 와도 정해진 필드의 addItem만 남긴다', () => {
    const arb = menuArb.chain((menu) =>
      fc.record({
        menu: fc.constant(menu),
        actions: fc.array(
          fc.oneof(
            fc.anything(),
            fc.record({
              kind: fc.constantFrom('addItem', 'checkout', 'confirm', 'setQuantity'),
              itemId: fc.constantFrom(...idPool(menu)),
              selections: fc.dictionary(fc.constantFrom(...idPool(menu)), fc.array(fc.constantFrom(...idPool(menu)), { maxLength: 2 }), { maxKeys: 3 }),
              quantity: fc.oneof(fc.integer({ min: -2, max: 4 }), fc.double()),
              price: fc.integer(),
            }, { requiredKeys: ['kind', 'itemId', 'selections', 'quantity'] }),
          ),
          { maxLength: 6 },
        ),
      }),
    );
    checkProperty(arb, ({ menu, actions }) => {
      const kept = guardIntents(menu, actions);
      for (const action of kept) expectSafeAddItem(menu, action);
      // 남은 것은 모두 원래 addItem이었던 것에서 나왔다(순서대로). 다른 intent를 담기로 바꾸지 않는다.
      const sources = actions.filter(
        (action): action is { kind: string; itemId: string } =>
          typeof action === 'object' && action !== null && (action as { kind?: unknown }).kind === 'addItem',
      );
      let cursor = 0;
      for (const action of kept) {
        while (cursor < sources.length && sources[cursor]!.itemId !== action.itemId) cursor += 1;
        expect(cursor < sources.length, `addItem이 아니었던 것에서 나온 ${action.itemId}`).toBe(true);
        cursor += 1;
      }
    });
  });
});
