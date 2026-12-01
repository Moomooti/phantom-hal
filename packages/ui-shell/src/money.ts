/**
 * 금액을 사람이 읽는 글로 만든다. 글은 언어(`lang`)에 따라 달라지지만 금액 숫자는 바뀌지 않는다.
 * 언어 이름이나 통화 코드가 잘못되어도 예외를 던지지 않고 "통화 코드 숫자"로 대신한다.
 */
export function formatMoney(amount: number, currency: string, lang: string): string {
  try {
    return new Intl.NumberFormat(lang, { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}
