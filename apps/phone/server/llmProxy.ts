import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildPrompt } from '@phantom-hal/assistant';
import type { LlmTask } from '@phantom-hal/assistant';

/** 실제 LLM 설정. `.env`의 `LLM_API_KEY`, `LLM_MODEL`(사용자 결정). 키는 이 서버에만 있고 브라우저로 가지 않는다. */
export interface LlmEnv {
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

/** OpenAI 호환 Chat Completions 주소. [안] 회사가 정해지면 바꾼다. */
export const LLM_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const MAX_BODY_BYTES = 64 * 1024;
const TASK_KINDS = new Set(['order', 'explain', 'pick', 'translate']);

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        resolve(null);
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

/** 받은 본문이 LlmTask 모양인지 대강 본다. 내용은 assistant가 다시 믿지 않고 읽는다. */
function asTask(text: string): LlmTask | null {
  try {
    const value = JSON.parse(text) as { kind?: unknown };
    return typeof value === 'object' && value !== null && typeof value.kind === 'string' && TASK_KINDS.has(value.kind)
      ? (value as LlmTask)
      : null;
  } catch {
    return null;
  }
}

/**
 * `/api/llm/status`(키가 있는지)와 `/api/llm`(LlmTask → LLM 답 JSON)을 처리하는 미들웨어.
 * 키와 사용자의 말을 로그에 남기지 않는다. 키가 없으면 503을 돌려주고, 폰은 대체 LLM을 쓴다.
 */
export function llmMiddleware(env: LlmEnv, fetchFn: FetchLike = fetch as unknown as FetchLike) {
  const available = typeof env.LLM_API_KEY === 'string' && env.LLM_API_KEY !== '';
  const model = env.LLM_MODEL && env.LLM_MODEL !== '' ? env.LLM_MODEL : 'gpt-4o-mini';
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const path = (req.url ?? '').split('?')[0];
    if (path === '/api/llm/status' && req.method === 'GET') {
      send(res, 200, { available });
      return;
    }
    if (path !== '/api/llm') {
      next();
      return;
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method' });
    if (!available) return send(res, 503, { error: 'no key' });
    const body = await readBody(req);
    const task = body === null ? null : asTask(body);
    if (task === null) return send(res, 400, { error: 'bad task' });
    const prompt = buildPrompt(task);
    try {
      const response = await fetchFn(LLM_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LLM_API_KEY}` },
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
        }),
      });
      if (!response.ok) return send(res, 502, { error: 'llm failed' });
      const data = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string') return send(res, 502, { error: 'llm shape' });
      send(res, 200, JSON.parse(content) as unknown);
    } catch {
      send(res, 502, { error: 'llm failed' });
    }
  };
}
