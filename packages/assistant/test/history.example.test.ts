import { describe, expect, it } from 'vitest';
import type { CartLine, Menu } from '@phantom-hal/protocol';
import { clearHistory, createScriptedLlm, intentsOf, orderFromText, recordOrder, reorderLast } from '../src/index';
import type { PastOrder } from '../src/index';
import { cafeMenu } from './fixtures';

const cart: CartLine[] = [
  { lineId: 'line-1', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
  { lineId: 'line-2', itemId: 'bagel', selections: {}, quantity: 2 },
];

describe('기억: 기록', () => {
  it('줄에서 itemId, selections, quantity만 담는다', () => {
    const history = recordOrder([], 'kiosk-1', cart, 1000);
    expect(history).toEqual([
      {
        storeKey: 'kiosk-1',
        at: 1000,
        lines: [
          { itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
          { itemId: 'bagel', selections: {}, quantity: 2 },
        ],
      },
    ]);
  });

  it('새 주문은 맨 앞이고, 같은 가게는 limit개만 남기고, 다른 가게는 그대로다', () => {
    let history: PastOrder[] = recordOrder([], 'other', cart, 1);
    for (let at = 2; at <= 6; at += 1) history = recordOrder(history, 'kiosk-1', cart, at, 3);
    expect(history.map((entry) => [entry.storeKey, entry.at])).toEqual([
      ['kiosk-1', 6],
      ['kiosk-1', 5],
      ['kiosk-1', 4],
      ['other', 1],
    ]);
  });

  it('빈 주문은 더하지 않는다', () => {
    expect(recordOrder([], 'kiosk-1', [], 1)).toEqual([]);
  });

  it('기록한 이력을 고쳐도 넘긴 장바구니는 그대로다', () => {
    const history = recordOrder([], 'kiosk-1', cart, 1);
    history[0]!.lines[0]!.selections.temp!.push('iced');
    expect(cart[0]!.selections.temp).toEqual(['hot']);
  });

  it('지우기: 가게를 주면 그 가게만, 아니면 모두', () => {
    const history = recordOrder(recordOrder([], 'a', cart, 1), 'b', cart, 2);
    expect(clearHistory(history, 'a').map((entry) => entry.storeKey)).toEqual(['b']);
    expect(clearHistory(history)).toEqual([]);
  });
});

describe('기억: "저번과 같은 걸로"', () => {
  const history = recordOrder([], 'kiosk-1', cart, 1);

  it('그 가게의 가장 최근 주문을 지금 메뉴로 다시 담는다', () => {
    expect(intentsOf(cafeMenu, reorderLast(history, 'kiosk-1', cafeMenu))).toEqual([
      { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
      { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 2 },
    ]);
  });

  it('이력이 없는 가게는 noHistory', () => {
    expect(reorderLast(history, 'kiosk-2', cafeMenu)).toEqual({ kind: 'noHistory' });
  });

  it('지금 품절이거나 사라졌거나 옵션이 바뀐 항목은 같은 규칙으로 판단한다', () => {
    const changed: Menu = {
      ...cafeMenu,
      items: cafeMenu.items
        .filter((item) => item.id !== 'bagel')
        .map((item) =>
          item.id === 'americano'
            ? { ...item, optionGroups: item.optionGroups.map((g) => (g.id === 'size' ? { ...g, options: [g.options[0]!] } : g)) }
            : item,
        ),
    };
    const reply = reorderLast(history, 'kiosk-1', changed);
    expect(reply).toEqual({
      kind: 'proposal',
      lines: [
        {
          kind: 'ask',
          draft: { itemId: 'americano', selections: { temp: ['hot'] }, quantity: 1 },
          groupId: 'size',
          optionIds: ['r'],
        },
        { kind: 'rejected', reason: 'notOnMenu', itemId: null },
      ],
    });
  });

  it('말로 "저번과 같은 걸로"라고 하면 이력을 쓴다. 이력은 LLM에 넘기지 않는다', async () => {
    const llm = createScriptedLlm({ order: { reorder: true } });
    const reply = await orderFromText(llm, cafeMenu, '저번과 같은 걸로', 'ko', { entries: history, storeKey: 'kiosk-1' });
    expect(intentsOf(cafeMenu, reply)).toHaveLength(2);
    expect(JSON.stringify(llm.calls)).not.toContain('kiosk-1');
    expect(Object.keys(llm.calls[0]!)).toEqual(['kind', 'text', 'lang', 'menu']);
  });
});
