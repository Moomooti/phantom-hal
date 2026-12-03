import { createRoot } from 'react-dom/client';
import '@phantom-hal/ui-shell/styles.css';
import { cryptoRandom, systemClock } from './engine/deps';
import { KioskEngine } from './engine/engine';
import { webSocketRelayLink } from './engine/wsLink';
import { createStore, STORES } from './stores';
import type { StoreName } from './stores';
import { App } from './ui/App';

// 설정: 가게, 키오스크 id, relay 주소, 폰 앱 주소. 주소 뒤 `?store=burger`나 Vite 환경 변수(VITE_)로 바꾼다.
const params = new URLSearchParams(location.search);
const storeParam = (import.meta.env.VITE_STORE as string | undefined) ?? params.get('store') ?? 'cafe';
const store: StoreName = (STORES as readonly string[]).includes(storeParam) ? (storeParam as StoreName) : 'cafe';
const kioskId = (import.meta.env.VITE_KIOSK_ID as string | undefined) ?? params.get('id') ?? `${store}-1`;
const relayUrl = (import.meta.env.VITE_RELAY_URL as string | undefined) ?? `ws://${location.hostname}:8787`;
const phoneUrl = (import.meta.env.VITE_PHONE_URL as string | undefined) ?? `http://${location.hostname}:5174`;

// 포트 호스트: 가게마다 다른 것은 포트 하나뿐이다.
const setup = createStore(store);
const engine = new KioskEngine({ kioskId, port: setup.port, link: webSocketRelayLink(relayUrl, kioskId), clock: systemClock, random: cryptoRandom });
await engine.start();

createRoot(document.getElementById('root')!).render(
  <App engine={engine} demoControls={setup.demo} phoneUrl={phoneUrl} kioskId={kioskId} demo={params.get('demo') === '1'} />,
);
