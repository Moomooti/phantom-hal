import { describe, expect, it } from 'vitest';

import {
  buildPrompt,
  createKeywordLlm,
  explainFromText,
  intentsOf,
  orderFromText,
  promptFor,
  answerPending,
} from '../src/index';
import type { LineResult, Pending } from '../src/index';
import { cafeMenu } from './fixtures';

const keyword = createKeywordLlm();

function linesOf(reply: Awaited<ReturnType<typeof orderFromText>>): LineResult[] {
  return reply.kind === 'proposal' ? reply.lines : [];
}

describe('줄당 수량 상한 20 (임시 값)', () => {
  it('20까지는 담고 21부터는 badQuantity', async () => {
    const llm = (quantity: number) => ({ run: async () => ({ items: [{ candidates: ['bagel'], quantity }] }) });
    expect(intentsOf(cafeMenu, await orderFromText(llm(20), cafeMenu, '', 'ko'))).toHaveLength(1);
    expect(linesOf(await orderFromText(llm(21), cafeMenu, '', 'ko'))).toEqual([
      { kind: 'rejected', reason: 'badQuantity', itemId: 'bagel' },
    ]);
  });
});

describe('데모 대사 (키 없이)', () => {
  it('"따뜻한 아메리카노 큰 거 하나"는 온도·크기까지 맞게 바로 담긴다', async () => {
    const reply = await orderFromText(keyword, cafeMenu, '따뜻한 아메리카노 큰 거 하나', 'ko');
    expect(reply).toEqual({
      kind: 'proposal',
      lines: [
        {
          kind: 'ready',
          action: { kind: 'addItem', itemId: 'americano', selections: { temp: ['hot'], size: ['l'] }, quantity: 1 },
        },
      ],
    });
  });

  it('여행자의 영어 이름(i18n)도 알아듣는다', async () => {
    const menu = {
      ...cafeMenu,
      items: cafeMenu.items.map((item) => (item.id === 'bagel' ? { ...item, i18n: { en: { name: 'Bagel' } } } : item)),
    };
    expect(intentsOf(menu, await orderFromText(keyword, menu, 'two bagel please', 'en'))).toEqual([
      { kind: 'addItem', itemId: 'bagel', selections: {}, quantity: 2 },
    ]);
  });
});

describe('키가 없을 때의 대체 LLM(이름 맞추기)', () => {
  it('항목 이름, 옵션 이름, 수량을 알아듣는다', async () => {
    const reply = await orderFromText(keyword, cafeMenu, '아메리카노 차갑게 큰 것 두 잔', 'ko');
    expect(intentsOf(cafeMenu, reply)).toEqual([
      { kind: 'addItem', itemId: 'americano', selections: { temp: ['iced'], size: ['l'] }, quantity: 2 },
    ]);
  });

  it('분류 이름만 있으면 그 분류의 팔 수 있는 항목이 후보가 된다', async () => {
    const [line] = linesOf(await orderFromText(keyword, cafeMenu, '빵 하나 주세요', 'ko'));
    expect(line).toMatchObject({ kind: 'choose', candidates: ['bagel', 'ciabatta'] });
  });

  it('메뉴에 없는 말은 알아듣지 못함, "저번"은 이력', async () => {
    expect(await orderFromText(keyword, cafeMenu, '피자 주세요', 'ko')).toEqual({ kind: 'notUnderstood' });
    expect(await orderFromText(keyword, cafeMenu, '저번과 같은 걸로', 'ko')).toEqual({ kind: 'noHistory' });
  });

  it('메뉴 설명과 보기 고르기도 이름으로 한다', async () => {
    expect(await explainFromText(keyword, cafeMenu, '라떼 알레르기 있어요?', 'ko')).toEqual({
      kind: 'allergens',
      itemId: 'latte',
      allergens: ['우유'],
    });
    const [line] = linesOf(await orderFromText(keyword, cafeMenu, '빵', 'ko'));
    const answered = await answerPending(keyword, cafeMenu, line as Pending, '치아바타요', 'ko');
    expect(answered).toMatchObject({ kind: 'ready', action: { itemId: 'ciabatta' } });
    const first = await answerPending(keyword, cafeMenu, line as Pending, '첫 번째', 'ko');
    expect(first).toMatchObject({ kind: 'ready', action: { itemId: 'bagel' } });
  });
});

describe('실제 LLM에 보낼 글', () => {
  it('JSON 한 개만 답하라고 하고, 메뉴의 id·이름·옵션만 넘기며 가격은 넘기지 않는다', () => {
    const prompt = buildPrompt({ kind: 'order', text: '아메리카노', lang: 'ko', menu: cafeMenu });
    expect(prompt.system).toContain('one JSON object');
    expect(prompt.system).toContain('never start payment');
    const user = JSON.parse(prompt.user) as { words: string; menu: { items: Record<string, unknown>[] } };
    expect(user.words).toBe('아메리카노');
    expect(user.menu.items[0]).not.toHaveProperty('price');
    expect(prompt.user).not.toContain('4500');
    for (const kind of ['explain', 'pick', 'translate'] as const) {
      const task =
        kind === 'pick'
          ? { kind, text: 'x', lang: 'ko', choices: [{ id: 'a', name: 'A' }] }
          : kind === 'translate'
            ? { kind, lang: 'en', texts: { categories: {}, items: {} } }
            : { kind, text: 'x', lang: 'ko', menu: cafeMenu };
      expect(buildPrompt(task).system.length).toBeGreaterThan(0);
    }
  });
});

describe('두 화면에 보일 물음', () => {
  it('되물음은 옵션 id, 후보는 항목 id를 보기로 쓰고 키오스크의 검사를 통과한다', async () => {
    const [ask] = linesOf(await orderFromText(keyword, cafeMenu, '아메리카노 큰 거 두 잔', 'ko'));
    const askPrompt = promptFor(cafeMenu, ask as Pending, 'ko');
    expect(askPrompt).toEqual({
      kind: 'ask',
      text: '온도을(를) 골라 주세요',
      choiceIds: ['hot', 'iced'],
      // 키오스크 화면에서 골라도 담을 수 있게, 먼저 말한 크기와 수량을 함께 담는다.
      base: { itemId: 'americano', groupId: 'temp', selections: { size: ['l'] }, quantity: 2 },
    });
    const [choose] = linesOf(await orderFromText(keyword, cafeMenu, '빵 두 개', 'en'));
    const choosePrompt = promptFor(cafeMenu, choose as Pending, 'en');
    expect(choosePrompt).toEqual({
      kind: 'choices',
      text: 'Which one would you like?',
      choiceIds: ['bagel', 'ciabatta'],
      base: { itemId: null, groupId: null, selections: {}, quantity: 2 },
    });
    // 키오스크(session-sync)의 검사와 같은 조건: 보기가 메뉴의 옵션 id, 품절이 아닌 항목 id다.
    const optionIds = cafeMenu.items.flatMap((item) => item.optionGroups.flatMap((group) => group.options.map((o) => o.id)));
    expect(askPrompt!.choiceIds.every((id) => optionIds.includes(id))).toBe(true);
    expect(choosePrompt!.choiceIds.every((id) => cafeMenu.items.some((item) => item.id === id && !item.soldOut))).toBe(true);
  });
});
