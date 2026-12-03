import { createRelay } from './relay';

const port = Number(process.env.PORT ?? 8787);
const relay = await createRelay({
  port,
  // 사건과 메시지 종류만 남긴다. 내용은 남기지 않는다.
  log: (entry) => {
    if (entry.event !== 'forward') console.log(`[relay] ${entry.event} ${entry.kioskId}${entry.type ? ` ${entry.type}` : ''}`);
  },
});
console.log(`[relay] listening on ${relay.port}`);
