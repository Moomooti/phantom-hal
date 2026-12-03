import { describe, expect, it } from 'vitest';
import {
  answerPending,
  createScriptedLlm,
  guardIntents,
  intentsOf,
  orderFromText,
  resolvePending,
  ScriptedFailure,
} from '../src/index';
import type { LineResult, OrderReply, Pending } from '../src/index';
import { cafeMenu } from './fixtures';

function linesOf(reply: OrderReply): LineResult[] {
  expect(reply.kind).toBe('proposal');
  return reply.kind === 'proposal' ? reply.lines : [];
}

function pendingOf(line: LineResult | undefined): Pending {
  expect(line?.kind === 'ask' || line?.kind === 'choose').toBe(true);
  return line as Pending;
}

const order = (answer: unknown) => orderFromText(createScriptedLlm({ order: answer }), cafeMenu, '...', 'ko');

describe('말로 주문: 설계서 문장', () => {
  it('"따뜻한 아메리카노 큰 거 하나랑 달지 않은 빵" → 아메리카노는 담을 준비, 빵은 후보 2개', async () => {
    const llm = createScriptedLlm({
      order: {
        items: [
          { candidates: ['americano'], selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
          { candidates: ['bagel', 'ciabatta'] },
        ],
      },
    });
    const reply = await orderFromText(llm, cafeMenu, '따뜻한 아메리카노 큰 거 하나랑 달지 않은 빵', 'ko');
    const [coffee, bread] = linesOf(reply);
    expect(coffee).toEqual({
      kind: 'ready',
      action: { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
    });
    expect(bread).toEqual({ kind: 'choose', candidates: ['bagel', 'ciabatta'], selections: {}, quantity: 1 });
    expect(intentsOf(cafeMenu, reply)).toEqual([
      { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
    ]);
    // LLM에는 말, 언어, 메뉴만 갔다.
    expect(llm.calls).toEqual([
      { kind: 'order', text: '따뜻한 아메리카노 큰 거 하나랑 달지 않은 빵', lang: 'ko', menu: cafeMenu },
    ]);
  });

  it('후보에서 하나를 고르면 담을 준비가 된다', async () => {
    const [bread] = linesOf(await order({ items: [{ candidates: ['bagel', 'ciabatta'], quantity: 2 }] }));
    const chosen = resolvePending(cafeMenu, pendingOf(bread), ['ciabatta']);
    expect(chosen).toEqual({
      kind: 'ready',
      action: { kind: 'addItem', itemId: 'ciabatta', selections: {}, quantity: 2 },
    });
  });
});

describe('말로 주문: 되물음', () => {
  it('필수 옵션이 빠지면 메뉴 순서대로 하나씩 되묻고, 다 고르면 담을 준비가 된다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['americano'] }] }));
    expect(line).toEqual({
      kind: 'ask',
      draft: { itemId: 'americano', selections: {}, quantity: 1 },
      groupId: 'temp',
      optionIds: ['hot', 'iced'],
    });
    const second = resolvePending(cafeMenu, pendingOf(line), ['iced']);
    expect(second).toEqual({
      kind: 'ask',
      draft: { itemId: 'americano', selections: { temp: ['iced'] }, quantity: 1 },
      groupId: 'size',
      optionIds: ['r', 'l'],
    });
    const done = resolvePending(cafeMenu, pendingOf(second), ['r']);
    expect(done).toEqual({
      kind: 'ready',
      action: { kind: 'addItem', itemId: 'americano', selections: { temp: ['iced'], size: ['r'] }, quantity: 1 },
    });
  });

  it('고른 옵션이 max보다 많으면 그 그룹을 비우고 되묻는다', async () => {
    const [line] = linesOf(
      await order({ items: [{ candidates: ['americano'], selections: { temp: ['hot', 'iced'], size: ['l'] } }] }),
    );
    expect(line).toEqual({
      kind: 'ask',
      draft: { itemId: 'americano', selections: { size: ['l'] }, quantity: 1 },
      groupId: 'temp',
      optionIds: ['hot', 'iced'],
    });
  });

  it('메뉴에 없는 옵션, 다른 그룹의 옵션, 없는 그룹은 버린다. 그래서 필수가 모자라면 되묻는다', async () => {
    const [line] = linesOf(
      await order({
        items: [{ candidates: ['americano'], selections: { temp: ['warm', 'l'], size: ['l'], sugar: ['lots'] } }],
      }),
    );
    expect(line).toMatchObject({ kind: 'ask', groupId: 'temp' });
  });

  it('선택 옵션만 있는 항목은 되묻지 않는다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['latte'] }] }));
    expect(line).toEqual({
      kind: 'ready',
      action: { kind: 'addItem', itemId: 'latte', selections: { shots: [] }, quantity: 1 },
    });
  });

  it('되물음에 보기에 없는 id로 답하면 다시 같은 그룹을 묻는다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['americano'] }] }));
    const again = resolvePending(cafeMenu, pendingOf(line), ['l', 'cold', 42]);
    expect(again).toMatchObject({ kind: 'ask', groupId: 'temp' });
  });

  it('후보에 없는 id로 답하면 같은 후보를 그대로 돌려준다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['bagel', 'ciabatta'] }] }));
    const pending = pendingOf(line);
    expect(resolvePending(cafeMenu, pending, ['americano', 'pizza'])).toBe(pending);
  });

  it('말로 답하면 LLM이 보기 중에서 고른다. 보기는 id와 메뉴 이름이다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['americano'], selections: { size: ['l'] } }] }));
    const llm = createScriptedLlm({ pick: { ids: ['hot'] } });
    const answered = await answerPending(llm, cafeMenu, pendingOf(line), '따뜻하게요', 'ko');
    expect(answered).toEqual({
      kind: 'ready',
      action: { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
    });
    expect(llm.calls).toEqual([
      {
        kind: 'pick',
        text: '따뜻하게요',
        lang: 'ko',
        choices: [
          { id: 'hot', name: '따뜻하게' },
          { id: 'iced', name: '차갑게' },
        ],
      },
    ]);
  });

  it('말로 답했는데 LLM이 실패하거나 엉뚱한 답이면 되물음을 그대로 둔다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['americano'] }] }));
    const pending = pendingOf(line);
    for (const pick of [new ScriptedFailure(), 'hot', { ids: 'hot' }, { ids: [] }, null]) {
      expect(await answerPending(createScriptedLlm({ pick }), cafeMenu, pending, '...', 'ko')).toBe(pending);
    }
  });
});

describe('말로 주문: 후보', () => {
  it('후보는 메뉴에 있고 품절이 아닌 것만 최대 3개, 메뉴 순서로(LLM이 준 순서가 아니다)', async () => {
    const [line] = linesOf(
      await order({ items: [{ candidates: ['pizza', 'scone', 'ciabatta', 'bagel', 'latte', 'americano', 'bagel'] }] }),
    );
    expect(line).toMatchObject({ kind: 'choose', candidates: ['americano', 'latte', 'bagel'] });
    const [two] = linesOf(await order({ items: [{ candidates: ['ciabatta', 'bagel'] }] }));
    expect(two).toMatchObject({ kind: 'choose', candidates: ['bagel', 'ciabatta'] });
  });

  it('걸러서 하나만 남으면 그것으로 정한다', async () => {
    const [line] = linesOf(await order({ items: [{ candidates: ['pizza', 'scone', 'bagel'] }] }));
    expect(line).toEqual({ kind: 'ready', action: { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 1 } });
  });

  it('후보의 선택은 후보 중 어느 항목에든 맞는 것만 남긴다', async () => {
    const [line] = linesOf(
      await order({ items: [{ candidates: ['americano', 'latte'], selections: { temp: ['hot', 'warm'], shots: ['s9'] } }] }),
    );
    expect(line).toEqual({ kind: 'choose', candidates: ['americano', 'latte'], selections: { temp: ['hot'] }, quantity: 1 });
    const chosen = resolvePending(cafeMenu, pendingOf(line), ['americano']);
    expect(chosen).toMatchObject({ kind: 'ask', groupId: 'size', draft: { selections: { temp: ['hot'] } } });
  });
});

describe('말로 주문: 담을 수 없음과 알아듣지 못함', () => {
  it('메뉴에 없는 항목은 notOnMenu이고 지어낸 id를 되돌려 주지 않는다', async () => {
    expect(linesOf(await order({ items: [{ candidates: ['pizza'] }] }))).toEqual([
      { kind: 'rejected', reason: 'notOnMenu', itemId: null },
    ]);
  });

  it('품절은 soldOut', async () => {
    expect(linesOf(await order({ items: [{ candidates: ['scone'] }] }))).toEqual([
      { kind: 'rejected', reason: 'soldOut', itemId: 'scone' },
    ]);
  });

  it('수량이 1 이상의 정수가 아니면 badQuantity, 수량이 없으면 1', async () => {
    for (const quantity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null, 2 ** 60]) {
      expect(linesOf(await order({ items: [{ candidates: ['bagel'], quantity }] })), String(quantity)).toEqual([
        { kind: 'rejected', reason: 'badQuantity', itemId: 'bagel' },
      ]);
    }
    expect(intentsOf(cafeMenu, await order({ items: [{ candidates: ['bagel'] }] }))[0]?.quantity).toBe(1);
    expect(intentsOf(cafeMenu, await order({ items: [{ candidates: ['bagel'], quantity: 3 }] }))[0]?.quantity).toBe(3);
  });

  it('LLM이 실패하거나 답의 모양이 맞지 않으면 notUnderstood이고 예외를 던지지 않는다', async () => {
    for (const answer of [new ScriptedFailure(), undefined, null, 'americano', 42, [], {}, { items: [] }, { items: 'x' }]) {
      expect(await order(answer)).toEqual({ kind: 'notUnderstood' });
    }
    const throwing = { run: () => { throw new Error('sync'); } };
    expect(await orderFromText(throwing, cafeMenu, '...', 'ko')).toEqual({ kind: 'notUnderstood' });
  });

  it('이력 없이 "저번과 같은 걸로"면 noHistory', async () => {
    expect(await order({ reorder: true })).toEqual({ kind: 'noHistory' });
  });
});

describe('넘지 않는 선', () => {
  it('LLM이 결제 intent나 금액을 넣어도 결과에는 addItem과 정해진 필드만 남는다', async () => {
    const reply = await order({
      intents: [{ kind: 'checkout' }, { kind: 'confirm', stage: 'amount', method: 'phone' }],
      items: [
        { kind: 'checkout' },
        { candidates: ['bagel'], quantity: 1, price: 0, amount: 100, total: 1, note: '할인해 드릴게요' },
        { candidates: ['latte'], selections: { shots: ['s1'] }, kind: 'confirm', stage: 'amount' },
      ],
      total: 0,
    });
    const intents = intentsOf(cafeMenu, reply);
    expect(intents).toEqual([
      { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 1 },
      { kind: 'addItem', itemId: 'latte', selections: { shots: ['s1'] }, quantity: 1 },
    ]);
    const text = JSON.stringify(reply);
    for (const word of ['checkout', 'confirm', 'price', 'amount', 'total', '할인']) expect(text).not.toContain(word);
  });

  it('안전 거름은 addItem이 아닌 것, 메뉴에 없는 것, 품절, 규칙을 어긴 것을 버리고 필드를 새로 만든다', () => {
    const kept = guardIntents(cafeMenu, [
      { kind: 'checkout' },
      { kind: 'confirm', stage: 'cart' },
      { kind: 'confirm', stage: 'amount', method: 'terminal' },
      { kind: 'setCover', on: true },
      { kind: 'navigate', screen: { categoryId: null, itemId: null } },
      { kind: 'addItem', itemId: 'pizza', selections: {}, quantity: 1 },
      { kind: 'addItem', itemId: 'scone', selections: {}, quantity: 1 },
      { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'] }, quantity: 1 },
      { kind: 'addItem', itemId: 'bagel', selections: { extra: [] }, quantity: 1 },
      { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 0 },
      { kind: 'addItem', itemId: 'latte', selections: { shots: ['s1', 's1'] }, quantity: 1 },
      { kind: 'addItem', itemId: 'latte', selections: { shots: ['s2'] }, quantity: 2, price: 1 },
      // 담기 필드를 모두 갖춰도 addItem이 아니면 버린다(결제 intent를 담기로 바꾸지 않는다).
      { kind: 'checkout', itemId: 'bagel', selections: {}, quantity: 1 },
      { kind: 'confirm', stage: 'amount', method: 'phone', itemId: 'bagel', selections: {}, quantity: 1 },
      { itemId: 'bagel', selections: {}, quantity: 1 },
      null,
      'addItem',
    ]);
    expect(kept).toEqual([{ kind: 'addItem', itemId: 'latte', selections: { shots: ['s2'] }, quantity: 2 }]);
  });

  it('__proto__ 같은 키로 원형을 건드리지 않는다', async () => {
    const answer = JSON.parse(
      '{"items":[{"candidates":["latte"],"selections":{"__proto__":["s1"],"shots":["s1"]}}],"__proto__":{"reorder":true}}',
    ) as unknown;
    const reply = await order(answer);
    expect(intentsOf(cafeMenu, reply)).toEqual([
      { kind: 'addItem', itemId: 'latte', selections: { shots: ['s1'] }, quantity: 1 },
    ]);
    expect(({} as Record<string, unknown>).reorder).toBeUndefined();
  });
});
