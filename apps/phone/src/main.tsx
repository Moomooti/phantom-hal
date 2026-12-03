import { createRoot } from 'react-dom/client';
import '@phantom-hal/ui-shell/styles.css';
import { PhoneController } from './controller';
import { systemClock } from './deps';
import { localHistoryStore, memoryStorage } from './history';
import { chooseLlm } from './llm';
import rates from './rates.json';
import { App } from './ui/App';
import { webSocketLink } from './wsLink';

// QR 주소는 `?k=<kioskId>&q=<한 번 쓰는 코드>`, NFC 태그 주소는 `?k=<kioskId>`다.
const params = new URLSearchParams(location.search);
const kioskId = params.get('k');
const qrCode = params.get('q') ?? undefined;
// relay 주소: 폰 앱을 연 호스트(키오스크 QR에 담긴 노트북 LAN IP). 비어 있는 VITE_RELAY_URL은 무시한다.
const envRelay = (import.meta.env.VITE_RELAY_URL as string | undefined)?.trim();
const relayUrl = envRelay || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:8787`;

function storage() {
  try {
    return window.localStorage;
  } catch {
    return memoryStorage();
  }
}

const { llm } = await chooseLlm((url, init) => fetch(url, init));
const controller = new PhoneController({
  link: webSocketLink(relayUrl),
  llm,
  history: localHistoryStore(storage()),
  rates,
  clock: systemClock,
});

createRoot(document.getElementById('root')!).render(<App controller={controller} kioskId={kioskId} qrCode={qrCode} />);
