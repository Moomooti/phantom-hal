import { createRoot } from 'react-dom/client';
import '@phantom-hal/ui-shell/styles.css';
import '@phantom-hal/kiosk-cafe/vendor.css';
import '@phantom-hal/kiosk-burger/vendor.css';
import './kiosk.css';
import { cryptoRandom, systemClock } from './engine/deps';
import { KioskEngine } from './engine/engine';
import { webSocketRelayLink } from './engine/wsLink';
import { resolveHosts } from './hosts';
import { createStore, STORES } from './stores';
import type { StoreName } from './stores';
import { App } from './ui/App';

// 설정: 가게, 키오스크 id, relay 주소, 폰 앱 주소. 주소 뒤 `?store=burger`나 Vite 환경 변수(VITE_)로 바꾼다.
const params = new URLSearchParams(location.search);
const storeParam = (import.meta.env.VITE_STORE as string | undefined) ?? params.get('store') ?? 'cafe';
const store: StoreName = (STORES as readonly string[]).includes(storeParam) ? (storeParam as StoreName) : 'cafe';
// [설계서 보완] 공개 relay(GitHub Pages 배포)에서는 여러 사람이 동시에 키오스크 페이지를 열므로 탭마다 다른 id를 쓴다(VITE_UNIQUE_KIOSK_ID=1).
const uniqueId = import.meta.env.VITE_UNIQUE_KIOSK_ID === '1' ? `${store}-${cryptoRandom.qrCode().slice(0, 6)}` : `${store}-1`;
const kioskId = (import.meta.env.VITE_KIOSK_ID as string | undefined) ?? params.get('id') ?? uniqueId;
// 주소: 키오스크는 페이지를 연 호스트로 relay에 붙고, QR에는 폰이 닿는 주소(localhost로 열었으면 LAN IP)를 넣는다.
const { kioskRelayUrl: relayUrl, phoneUrl } = resolveHosts({
  hostname: location.hostname,
  protocol: location.protocol,
  lanHost: __LAN_HOST__,
  relayUrl: import.meta.env.VITE_RELAY_URL as string | undefined,
  phoneUrl: import.meta.env.VITE_PHONE_URL as string | undefined,
});

// 포트 호스트: 가게마다 다른 것은 포트 하나뿐이다.
const setup = createStore(store);
// [설계서 보완] 키오스크 몸체(?frame=0이면 없음). 몸체가 있으면 카드 결제는 몸체의 카드 리더기를 눌러야 승인된다.
const frame = params.get('frame') !== '0';
setup.cardReader.enabled = frame;
const engine = new KioskEngine({ kioskId, port: setup.port, link: webSocketRelayLink(relayUrl, kioskId), clock: systemClock, random: cryptoRandom });
await engine.start();

createRoot(document.getElementById('root')!).render(
  <App
    engine={engine}
    store={setup}
    phoneUrl={phoneUrl}
    kioskId={kioskId}
    demo={params.get('demo') === '1'}
    inspector={params.get('inspector') === '1'}
    frame={frame}
  />,
);
