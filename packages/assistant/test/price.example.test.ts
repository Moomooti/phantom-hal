import { describe, expect, it } from 'vitest';
import { createPriceConverter } from '../src/index';
import { cafeMenu } from './fixtures';

const usd = { from: 'KRW', to: 'USD', rate: 0.00072 };

describe('환산 병기', () => {
  it('설계서 예시: ₩5,000 → "about $3.60"', () => {
    expect(createPriceConverter(cafeMenu, usd, 'en')(5000)).toBe('about $3.60');
  });

  it('앞말은 바꿀 수 있다', () => {
    expect(createPriceConverter(cafeMenu, usd, 'en', '≈ ')(5000)).toBe('≈ $3.60');
  });

  it('통화가 메뉴와 다르거나, 같은 통화이거나, 환율이 양의 유한수가 아니면 null', () => {
    for (const rate of [
      { from: 'USD', to: 'EUR', rate: 0.9 },
      { from: 'KRW', to: 'KRW', rate: 1 },
      { from: 'KRW', to: 'USD', rate: 0 },
      { from: 'KRW', to: 'USD', rate: -1 },
      { from: 'KRW', to: 'USD', rate: Number.NaN },
      { from: 'KRW', to: 'USD', rate: Number.POSITIVE_INFINITY },
    ]) {
      expect(createPriceConverter(cafeMenu, rate, 'en')(5000), JSON.stringify(rate)).toBeNull();
    }
  });

  it('금액이 유한수가 아니면 null', () => {
    const convert = createPriceConverter(cafeMenu, usd, 'en');
    expect(convert(Number.NaN)).toBeNull();
    expect(convert(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('잘못된 언어 이름이면 en으로, 잘못된 통화 코드이면 코드와 숫자로 대신한다', () => {
    expect(createPriceConverter(cafeMenu, usd, 'not a lang')(5000)).toBe('about $3.60');
    expect(createPriceConverter(cafeMenu, { from: 'KRW', to: 'dollars', rate: 0.00072 }, 'en')(5000)).toBe(
      'about dollars 3.60',
    );
  });
});
