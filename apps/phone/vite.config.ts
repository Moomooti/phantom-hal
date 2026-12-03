import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import { llmMiddleware } from './server/llmProxy';

/** 개발·미리보기 서버에 `/api/llm`을 붙인다. `.env`의 키는 이 서버(Node)에만 있다. */
function llmProxy(env: Record<string, string>): Plugin {
  const handler = llmMiddleware({ LLM_API_KEY: env.LLM_API_KEY, LLM_MODEL: env.LLM_MODEL });
  return {
    name: 'phantom-hal-llm-proxy',
    configureServer(server) {
      server.middlewares.use((req, res, next) => void handler(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => void handler(req, res, next));
    },
  };
}

export default defineConfig(({ mode }) => {
  // 접두사 없이 읽되(서버 안에서만 쓴다) 브라우저 코드로는 넘기지 않는다(envPrefix는 기본 VITE_).
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), llmProxy(env)],
    server: { port: 5174 },
    preview: { port: 5174 },
    build: { target: 'es2022' },
  };
});
