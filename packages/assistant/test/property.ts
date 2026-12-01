import * as fc from 'fast-check';
import { expect } from 'vitest';

/** 속성마다 무작위 입력을 넣는 횟수. 다른 패키지와 같다. */
export const NUM_RUNS = 300;

/**
 * 비동기 속성을 NUM_RUNS번 돌린다. `fc.pre`로 건너뛴 입력은 세지 않고,
 * 본문이 끝까지 실행된 횟수가 정확히 NUM_RUNS인지 확인한다.
 */
export async function checkAsyncProperty<T>(arbitrary: fc.Arbitrary<T>, body: (value: T) => Promise<void>): Promise<void> {
  let completed = 0;
  await fc.assert(
    fc.asyncProperty(arbitrary, async (value) => {
      await body(value);
      completed += 1;
    }),
    { numRuns: NUM_RUNS },
  );
  expect(completed).toBe(NUM_RUNS);
}

/** 동기 속성. */
export function checkProperty<T>(arbitrary: fc.Arbitrary<T>, body: (value: T) => void): void {
  let completed = 0;
  fc.assert(
    fc.property(arbitrary, (value) => {
      body(value);
      completed += 1;
    }),
    { numRuns: NUM_RUNS },
  );
  expect(completed).toBe(NUM_RUNS);
}

/** 값을 깊이 얼린다. 함수가 입력을 바꾸면 strict 모드에서 예외가 난다. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}
