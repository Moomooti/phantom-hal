import type { Menu } from '@phantom-hal/protocol';

/** 환율: 1 `from` = `rate` `to`. 출처는 호출한 쪽이 정한다. */
export interface ExchangeRate {
  from: string;
  to: string;
  rate: number;
}

/** 병기 글의 앞말. 설계서 예시 "(about $3.60)"의 것이다. 호출한 쪽이 바꿀 수 있다. */
export const DEFAULT_PREFIX = 'about ';

function formatter(lang: string, currency: string): Intl.NumberFormat | null {
  for (const locale of [lang, 'en']) {
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency });
    } catch {
      // 잘못된 언어 이름이면 'en'으로, 잘못된 통화 코드이면 null로 대신한다.
    }
  }
  return null;
}

/**
 * ui-shell의 `convertPrice`로 넘길 함수를 만든다. 원래 금액(가게 통화)을 받아 병기 글을 돌려준다.
 * 표시용 글이며 intent에 쓰지 않는다. 원래 금액은 바꾸지 않는다.
 * 통화가 메뉴와 다르거나, `from`과 `to`가 같거나, `rate`가 양의 유한수가 아니면 언제나 `null`이다.
 */
export function createPriceConverter(
  menu: Menu,
  rate: ExchangeRate,
  lang: string,
  prefix: string = DEFAULT_PREFIX,
): (amount: number) => string | null {
  const usable =
    rate.from === menu.store.currency &&
    rate.from !== rate.to &&
    typeof rate.rate === 'number' &&
    Number.isFinite(rate.rate) &&
    rate.rate > 0;
  if (!usable) return () => null;
  const to = rate.to;
  const factor = rate.rate;
  const format = formatter(lang, to);
  return (amount: number): string | null => {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
    const converted = amount * factor;
    if (!Number.isFinite(converted)) return null;
    const body = format === null ? `${to} ${converted.toFixed(2)}` : format.format(converted);
    return `${prefix}${body}`;
  };
}
