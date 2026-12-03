import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * 체험 페이지. GitHub Pages는 `https://<사용자>.github.io/<저장소>/`에 올리므로 빌드는 저장소 이름을 base로 쓴다.
 * 다른 이름으로 올리려면 `DEMO_BASE=/이름/`로 바꾼다.
 */
export default defineConfig(({ command }) => ({
  base: command === 'build' ? (process.env.DEMO_BASE ?? '/phantom-hal/') : '/',
  plugins: [react()],
  server: { port: 5175, host: true },
  preview: { port: 5175, host: true },
  build: { target: 'es2022' },
}));
