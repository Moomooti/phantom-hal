/**
 * @phantom-hal/pct: 포트 적합성 검사(PCT) 9개. 어느 포트에나 돌릴 수 있다(포트 폴더의 `pct.ts`).
 * 9개를 모두 통과하면 "HAL Ready".
 */
export { formatReport, PCT_NUM_RUNS, runPct } from './run';
export type { RunOptions } from './run';
export { loadTarget } from './load';
export { PCT_RULES, PctViolation } from './rules';
export { Rig } from './rig';
export type { PctReport, PctRuleResult, PctTarget, PosOrderLine, PosProbe } from './types';
