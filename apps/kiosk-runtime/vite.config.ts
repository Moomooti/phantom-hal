import { networkInterfaces } from 'node:os';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { pickLanAddress } from './src/hosts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // 키오스크를 localhost로 열어도 QR에는 폰이 닿는 LAN 주소가 들어가도록, 서버가 시작할 때 LAN IP를 골라 넣는다.
  // VITE_LAN_HOST로 직접 정할 수도 있다(가상 어댑터 때문에 잘못 고를 때).
  const lanHost = env.VITE_LAN_HOST?.trim() || pickLanAddress(networkInterfaces());
  return {
    plugins: [react()],
    define: { __LAN_HOST__: JSON.stringify(lanHost) },
    server: { port: 5173, host: true },
    preview: { port: 5173, host: true },
    build: { target: 'es2022' },
  };
});
