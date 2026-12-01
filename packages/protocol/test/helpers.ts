import type { Menu } from '../src/index';
import { haruCafeMenu } from './fixtures/haru-cafe';

/** 설계서 예시 메뉴의 복사본. 테스트에서 마음대로 바꿔도 된다. */
export function freshHaruCafe(): Menu {
  return structuredClone(haruCafeMenu);
}

/** 객체를 깊게 얼린다. 얼린 객체를 바꾸려 하면 (strict mode에서) 예외가 난다. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
