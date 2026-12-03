/**
 * @phantom-hal/assistant: 폰에서 도는 AI 도우미. 표준 메뉴 안에서만 움직이고, 만드는 intent는 `addItem`뿐이다.
 * intent를 직접 보내지 않는다. 보내는 일은 `apps/phone`이 session-sync로 한다.
 */
export type { Choice, LlmClient, LlmTask, ScriptedAnswer, ScriptedLlm } from './llm';
export { createScriptedLlm, ScriptedFailure } from './llm';

export type { AddItem } from './guard';
export { guardIntents } from './guard';

export type { Draft, HistoryInput, LineResult, OrderReply, Pending, RejectReason } from './order';
export {
  answerPending,
  choicesOf,
  evaluateLine,
  intentsOf,
  MAX_CANDIDATES,
  orderFromText,
  resolvePending,
} from './order';
export type { RawLine } from './read';

export type { ExplainTopic, Explanation } from './explain';
export { explainFromText, explainItem, NOT_IN_STORE_INFO } from './explain';

export type { ItemTexts, MenuTexts } from './translate';
export { applyTexts, menuTexts, translateMenu } from './translate';

export type { ExchangeRate } from './price';
export { createPriceConverter, DEFAULT_PREFIX } from './price';

export type { HistoryStore, PastLine, PastOrder } from './history';
export { clearHistory, DEFAULT_HISTORY_LIMIT, recordOrder, reorderLast } from './history';

export { createKeywordLlm } from './keyword';
export type { LlmPrompt } from './prompt';
export { buildPrompt, promptFor } from './prompt';
