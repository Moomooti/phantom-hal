import { describe, expect, it } from 'vitest';
import type { AssistantPrompt, IntentAction, JoinMessage, MenuItem, SessionMessage } from '../src/index';
import { ASSISTANT_PROMPT_CHOICES_MAX, ASSISTANT_PROMPT_TEXT_MAX, itemDescription, itemName, MAX_LINE_QUANTITY } from '../src/index';

const choices: AssistantPrompt = {
  kind: 'choices',
  text: '어느 빵이요?',
  choiceIds: ['bagel', 'ciabatta'],
  base: { itemId: null, groupId: null, selections: {}, quantity: 2 },
};

describe('도우미 물음, 금액 다시 시도, 메뉴 버전, QR 코드 (사용자 답, 설계서 보완)', () => {
  it('setAssistantPrompt는 물음(담을 내용 포함)이나 null을 담고, retryPricing은 내용이 없다', () => {
    const show: IntentAction = { kind: 'setAssistantPrompt', prompt: choices };
    const clear: IntentAction = { kind: 'setAssistantPrompt', prompt: null };
    const retry: IntentAction = { kind: 'retryPricing' };
    // @ts-expect-error 물음의 종류는 ask, choices뿐이다.
    const wrong: IntentAction = { kind: 'setAssistantPrompt', prompt: { ...choices, kind: 'confirm' } };
    // @ts-expect-error 담을 내용(base)이 없다.
    const noBase: IntentAction = { kind: 'setAssistantPrompt', prompt: { kind: 'ask', text: '?', choiceIds: [] } };
    expect([show, clear, retry, wrong, noBase]).toHaveLength(5);
  });

  it('menuChanged는 메뉴 버전을 꼭 담고, join의 qrCode는 선택이다', () => {
    // @ts-expect-error menuVersion이 없다.
    const missing: SessionMessage = { type: 'menuChanged', changes: [] };
    const qr: JoinMessage = { type: 'join', kioskId: 'k1', mode: 'traveler', lang: 'en', qrCode: 'abc' };
    expect([missing, qr]).toHaveLength(2);
  });

  it('상한은 임시 값이다: 줄당 수량 20, 물음 글 200자, 보기 10개', () => {
    expect(MAX_LINE_QUANTITY).toBe(20);
    expect(ASSISTANT_PROMPT_TEXT_MAX).toBe(200);
    expect(ASSISTANT_PROMPT_CHOICES_MAX).toBe(10);
  });
});

describe('항목의 언어별 이름 (i18n, 설계서 보완)', () => {
  const item: MenuItem = {
    id: 'americano',
    category: 'coffee',
    name: '아메리카노',
    description: '커피',
    price: 4500,
    allergens: [],
    soldOut: false,
    optionGroups: [],
    i18n: { en: { name: 'Americano' }, ja: { name: '', description: 'コーヒー' } },
  };

  it('그 언어의 값이 있으면 쓰고, 없거나 비었으면 가게 언어의 값을 쓴다', () => {
    expect(itemName(item, 'en')).toBe('Americano');
    expect(itemDescription(item, 'en')).toBe('커피');
    expect(itemName(item, 'ja')).toBe('아메리카노');
    expect(itemDescription(item, 'ja')).toBe('コーヒー');
    expect(itemName(item, 'ko')).toBe('아메리카노');
    expect(itemName({ ...item, i18n: undefined }, 'en')).toBe('아메리카노');
    expect(itemName(item, '__proto__')).toBe('아메리카노');
  });
});
