import * as fc from 'fast-check';
import { expect } from 'vitest';

/** 속성마다 무작위 입력을 넣는 횟수. protocol, session-sync와 같다. */
export const NUM_RUNS = 300;

/**
 * 속성을 NUM_RUNS번 돌린다. `fc.pre`로 건너뛴 입력은 세지 않고,
 * 본문이 끝까지 실행된 횟수가 정확히 NUM_RUNS인지 확인한다.
 */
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
