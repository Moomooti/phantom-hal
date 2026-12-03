import { parseAllowedOrigins } from './origins';
import { createRelay } from './relay';

// 호스팅(Render 등)은 PORT를 준다. 없으면 로컬 데모의 8787.
const port = Number(process.env.PORT ?? 8787);
// [설계서 보완] 허용 Origin(쉼표 목록, `localhost`는 모든 로컬 포트). 비어 있으면 모두 받는다(같은 와이파이 로컬 데모).
const allowOrigin = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
const relay = await createRelay({
  port,
  host: process.env.HOST ?? '0.0.0.0',
  allowOrigin,
  // 사건과 메시지 종류만 남긴다. 내용은 남기지 않는다.
  log: (entry) => {
    if (entry.event !== 'forward') console.log(`[relay] ${entry.event} ${entry.kioskId}${entry.type ? ` ${entry.type}` : ''}`);
  },
});
console.log(`[relay] listening on ${relay.port} (origins: ${allowOrigin === undefined ? 'any' : 'restricted'})`);

// 호스팅이 끌 때(SIGTERM) 연결을 닫고 나간다. 저장할 것은 없다.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void relay.close().then(() => process.exit(0)));
}
