import type { LlmClient, LlmTask } from '@phantom-hal/assistant';
import { createKeywordLlm } from '@phantom-hal/assistant';

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

/** 폰 앱 서버의 `/api/llm`을 부르는 LLM. 키는 서버에만 있다. */
export function httpLlm(fetchFn: FetchLike, base = ''): LlmClient {
  return {
    async run(task: LlmTask): Promise<unknown> {
      const response = await fetchFn(`${base}/api/llm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(task),
      });
      if (!response.ok) throw new Error('llm unavailable');
      return response.json();
    },
  };
}

/** 앞의 LLM이 실패하면 그 호출만 대체 LLM으로 다시 한다. */
export function withFallback(primary: LlmClient, fallback: LlmClient): LlmClient {
  return {
    async run(task) {
      try {
        return await primary.run(task);
      } catch {
        return fallback.run(task);
      }
    },
  };
}

/**
 * 쓸 LLM을 고른다. 서버에 키가 있으면(`/api/llm/status`의 `available`) 실제 LLM, 아니면 대체 LLM(이름 맞추기).
 * 사용자 결정: 키가 없으면 가짜 LLM으로 대체해 데모가 멈추지 않게. [설계서 보완]
 */
export async function chooseLlm(fetchFn: FetchLike, base = ''): Promise<{ llm: LlmClient; real: boolean }> {
  const fallback = createKeywordLlm();
  try {
    const response = await fetchFn(`${base}/api/llm/status`);
    const status = response.ok ? ((await response.json()) as { available?: unknown }) : null;
    if (status?.available === true) return { llm: withFallback(httpLlm(fetchFn, base), fallback), real: true };
  } catch {
    // 서버가 없으면 대체 LLM.
  }
  return { llm: fallback, real: false };
}
