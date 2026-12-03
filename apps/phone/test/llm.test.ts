import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { chooseLlm, httpLlm, withFallback } from '../src/llm';
import { LLM_ENDPOINT, llmMiddleware } from '../server/llmProxy';

function request(method: string, url: string, body = ''): IncomingMessage {
  const stream = Readable.from(body === '' ? [] : [Buffer.from(body)]) as unknown as IncomingMessage;
  stream.method = method;
  stream.url = url;
  return stream;
}

function response() {
  const out = { status: 0, body: '' as string, headers: {} as Record<string, string> };
  const res = {
    set statusCode(value: number) {
      out.status = value;
    },
    setHeader: (key: string, value: string) => void (out.headers[key] = value),
    end: (text: string) => void (out.body = text),
  } as unknown as ServerResponse;
  return { res, out };
}

describe('LLM 서버 미들웨어', () => {
  it('키가 없으면 status는 available: false, 호출은 503', async () => {
    const handler = llmMiddleware({});
    const status = response();
    await handler(request('GET', '/api/llm/status'), status.res, () => {});
    expect(JSON.parse(status.out.body)).toEqual({ available: false });
    const call = response();
    await handler(request('POST', '/api/llm', JSON.stringify({ kind: 'order', text: 'x', lang: 'ko', menu: {} })), call.res, () => {});
    expect(call.out.status).toBe(503);
  });

  it('키가 있으면 LLM_MODEL과 키로 Chat Completions를 부르고 답의 JSON만 돌려준다. 키는 응답에 없다', async () => {
    const calls: { url: string; init: { headers: Record<string, string>; body: string } }[] = [];
    const fake = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"items":[{"candidates":["bagel"]}]}' } }] }) };
    };
    const handler = llmMiddleware({ LLM_API_KEY: 'sk-secret', LLM_MODEL: 'model-x' }, fake);
    const { res, out } = response();
    const task = { kind: 'pick', text: '첫 번째', lang: 'ko', choices: [{ id: 'a', name: 'A' }] };
    await handler(request('POST', '/api/llm', JSON.stringify(task)), res, () => {});
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body)).toEqual({ items: [{ candidates: ['bagel'] }] });
    expect(out.body).not.toContain('sk-secret');
    expect(calls[0]?.url).toBe(LLM_ENDPOINT);
    expect(calls[0]?.init.headers.authorization).toBe('Bearer sk-secret');
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({ model: 'model-x', response_format: { type: 'json_object' } });
  });

  it('틀린 본문은 400, LLM 실패는 502, 다른 경로는 다음으로 넘긴다', async () => {
    const handler = llmMiddleware({ LLM_API_KEY: 'k' }, async () => ({ ok: false, json: async () => ({}) }));
    const bad = response();
    await handler(request('POST', '/api/llm', '{"kind":"checkout"}'), bad.res, () => {});
    expect(bad.out.status).toBe(400);
    const failed = response();
    await handler(request('POST', '/api/llm', '{"kind":"explain","text":"x","lang":"ko","menu":{"store":{},"categories":[],"items":[]}}'), failed.res, () => {});
    expect(failed.out.status).toBe(502);
    let passed = false;
    await handler(request('GET', '/index.html'), response().res, () => (passed = true));
    expect(passed).toBe(true);
  });
});

describe('폰의 LLM 고르기', () => {
  it('서버에 키가 없거나 서버가 없으면 대체 LLM을 쓴다', async () => {
    const none = await chooseLlm(async () => ({ ok: true, json: async () => ({ available: false }) }));
    expect(none.real).toBe(false);
    const down = await chooseLlm(async () => {
      throw new Error('offline');
    });
    expect(down.real).toBe(false);
    const up = await chooseLlm(async () => ({ ok: true, json: async () => ({ available: true }) }));
    expect(up.real).toBe(true);
  });

  it('실제 LLM 호출이 실패하면 그 호출만 대체 LLM으로 한다', async () => {
    const failing = httpLlm(async () => ({ ok: false, json: async () => ({}) }));
    const llm = withFallback(failing, { run: async () => ({ ids: ['x'] }) });
    expect(await llm.run({ kind: 'pick', text: '', lang: 'ko', choices: [] })).toEqual({ ids: ['x'] });
  });
});
