import * as fc from 'fast-check';
import { describe } from 'vitest';
import { it } from 'vitest';
import { createKeywordLlm, explainFromText, intentsOf, orderFromText, promptFor } from '../src/index';
import { menuArb } from './arbitraries';
import { expectSafeAddItem, expectSafeReply } from './oracle';
import { checkAsyncProperty } from './property';

/** 메뉴의 이름, 옵션 이름, 분류 이름, 수량 말, 아무 글을 섞은 문장. */
const sentenceArb = menuArb.chain((menu) => {
  const words = [
    ...menu.items.map((item) => item.name),
    ...menu.categories.map((category) => category.name),
    ...menu.items.flatMap((item) => item.optionGroups.flatMap((group) => group.options.map((option) => option.name))),
    '두 잔',
    '하나',
    '25개',
    '저번과 같은 걸로',
    '피자',
    '결제해 줘',
  ];
  return fc.record({
    menu: fc.constant(menu),
    text: fc.array(fc.oneof(fc.constantFrom(...words), fc.string({ maxLength: 4 })), { maxLength: 5 }).map((parts) => parts.join(' ')),
  });
});

describe('대체 LLM(이름 맞추기)도 선을 넘지 않는다', () => {
  it('A1~A3. 어떤 문장이든 결과는 안전한 addItem과 메뉴 id뿐이고, 물음은 메뉴의 보기만 쓴다', async () => {
    const llm = createKeywordLlm();
    await checkAsyncProperty(sentenceArb, async ({ menu, text }) => {
      const reply = await orderFromText(llm, menu, text, 'ko');
      expectSafeReply(menu, reply);
      for (const action of intentsOf(menu, reply)) expectSafeAddItem(menu, action);
      if (reply.kind === 'proposal') {
        for (const line of reply.lines) {
          if (line.kind !== 'ask' && line.kind !== 'choose') continue;
          const prompt = promptFor(menu, line, 'ko');
          if (prompt === null) continue;
          const known =
            prompt.kind === 'choices'
              ? prompt.choiceIds.every((id) => menu.items.some((item) => item.id === id && !item.soldOut))
              : prompt.choiceIds.every((id) => menu.items.some((item) => item.optionGroups.some((g) => g.options.some((o) => o.id === id))));
          if (!known) throw new Error(`메뉴에 없는 보기 ${JSON.stringify(prompt)}`);
        }
      }
      await explainFromText(llm, menu, text, 'ko');
    });
  });
});
