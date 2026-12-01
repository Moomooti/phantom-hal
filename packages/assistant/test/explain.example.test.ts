import { describe, expect, it } from 'vitest';
import { createScriptedLlm, explainFromText, explainItem, NOT_IN_STORE_INFO, ScriptedFailure } from '../src/index';
import { cafeMenu } from './fixtures';

const ask = (answer: unknown) => explainFromText(createScriptedLlm({ explain: answer }), cafeMenu, '...', 'ko');

describe('메뉴 설명', () => {
  it('"가게 정보에 없어요"는 설계서 문구다', () => {
    expect(NOT_IN_STORE_INFO).toBe('가게 정보에 없어요');
  });

  it('설명은 메뉴의 description 그대로다. LLM이 쓴 글은 쓰지 않는다', async () => {
    expect(await ask({ itemId: 'latte', topic: 'description', text: '아주 달콤해요' })).toEqual({
      kind: 'description',
      itemId: 'latte',
      text: '우유를 넣은 커피',
    });
  });

  it('알레르기는 메뉴의 allergens 그대로다', async () => {
    expect(await ask({ itemId: 'latte', topic: 'allergens' })).toEqual({
      kind: 'allergens',
      itemId: 'latte',
      allergens: ['우유'],
    });
  });

  it('설명이 비었거나 알레르기 목록이 비었으면 가게 정보에 없음이다(빈 목록을 "없음"으로 말하지 않는다)', async () => {
    expect(await ask({ itemId: 'bagel', topic: 'description' })).toEqual({ kind: 'notInStoreInfo' });
    expect(await ask({ itemId: 'americano', topic: 'allergens' })).toEqual({ kind: 'notInStoreInfo' });
  });

  it('메뉴에 없는 항목, 설명·알레르기 밖의 질문, 알아듣지 못함은 가게 정보에 없음이다', async () => {
    for (const answer of [
      { itemId: 'pizza', topic: 'description' },
      { itemId: 'latte', topic: 'calories' },
      { itemId: 'latte' },
      { topic: 'allergens' },
      'latte',
      null,
      new ScriptedFailure(),
    ]) {
      expect(await ask(answer)).toEqual({ kind: 'notInStoreInfo' });
    }
  });

  it('품절 항목도 설명할 수 있다(담을 수 없을 뿐이다)', () => {
    expect(explainItem(cafeMenu, 'scone', 'allergens')).toEqual({
      kind: 'allergens',
      itemId: 'scone',
      allergens: ['밀', '우유', '달걀'],
    });
  });

  it('돌려준 알레르기 목록을 고쳐도 메뉴는 그대로다', () => {
    const answer = explainItem(cafeMenu, 'latte', 'allergens');
    if (answer.kind === 'allergens') answer.allergens.push('땅콩');
    expect(cafeMenu.items.find((item) => item.id === 'latte')?.allergens).toEqual(['우유']);
  });
});
