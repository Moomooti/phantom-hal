import { createRoot } from 'react-dom/client';
import '@phantom-hal/ui-shell/styles.css';
import '@phantom-hal/kiosk-cafe/vendor.css';
import '@phantom-hal/kiosk-burger/vendor.css';
import '@phantom-hal/kiosk-runtime/kiosk.css';
import './demo.css';
import { cryptoRandom, systemClock } from '@phantom-hal/kiosk-runtime/deps';
import { KioskEngine } from '@phantom-hal/kiosk-runtime/engine';
import { createStore, STORES } from '@phantom-hal/kiosk-runtime/stores';
import type { StoreName } from '@phantom-hal/kiosk-runtime/stores';
import { Demo } from './Demo';
import { createMemoryRelay } from './memoryRelay';

// 주소 뒤: ?store=burger, ?inspector=1, ?lang=en
const params = new URLSearchParams(location.search);
const storeParam = params.get('store') ?? 'cafe';
const store: StoreName = (STORES as readonly string[]).includes(storeParam) ? (storeParam as StoreName) : 'cafe';
const kioskId = `${store}-demo`;

const setup = createStore(store);
// 키오스크 몸체가 있으므로 카드 결제는 몸체의 카드 리더기를 눌러야 승인된다.
setup.cardReader.enabled = true;
const relay = createMemoryRelay();
const engine = new KioskEngine({
  kioskId,
  port: setup.port,
  link: relay.kioskLink(kioskId),
  clock: systemClock,
  random: cryptoRandom,
  // [안] "폰 대기"가 그때의 QR 코드를 쓰므로, 체험 중 모드를 고르는 동안 QR이 바뀌지 않게 길게 둔다.
  config: { qrRotateMs: 30 * 60_000 },
});
await engine.start();

const onStoreChange = (next: StoreName) => {
  params.set('store', next);
  location.search = params.toString();
};

createRoot(document.getElementById('root')!).render(
  <Demo
    engine={engine}
    store={setup}
    relay={relay}
    kioskId={kioskId}
    initialInspector={params.get('inspector') === '1'}
    initialLang={params.get('lang') === 'en' ? 'en' : 'ko'}
    onStoreChange={onStoreChange}
  />,
);
