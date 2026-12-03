import { useEffect, useState } from 'react';
import { createKeywordLlm } from '@phantom-hal/assistant';
import type { KioskEngine } from '@phantom-hal/kiosk-runtime/engine';
import type { StoreName, StoreSetup } from '@phantom-hal/kiosk-runtime/stores';
import { App as KioskApp } from '@phantom-hal/kiosk-runtime/app';
import { App as PhoneApp } from '@phantom-hal/phone/app';
import { PhoneController } from '@phantom-hal/phone/controller';
import { systemClock } from '@phantom-hal/phone/deps';
import { localHistoryStore, memoryStorage } from '@phantom-hal/phone/history';
import type { KeyValueStorage } from '@phantom-hal/phone/history';
import rates from '@phantom-hal/phone/rates';
import type { MemoryRelay } from './memoryRelay';

export type GuideLang = 'ko' | 'en';

/** 처음 온 사람을 위한 안내 세 줄. 말로 주문 예는 가게마다 다르다. */
export function guideLines(lang: GuideLang, store: StoreName): [string, string, string] {
  const example =
    store === 'burger'
      ? { ko: '클래식 버거 하나', en: 'one classic burger' }
      : { ko: '따뜻한 아메리카노 큰 거 하나', en: 'two bagels' };
  return lang === 'ko'
    ? [
        '① 위의 「📱 폰 대기」를 누르면 오른쪽 폰에 시작 화면이 떠요. 모드와 언어를 고르고 「시작」을 누르세요.',
        `② 키오스크가 내 화면으로 바뀌면 키오스크와 폰 어디를 눌러도 두 화면이 같이 움직여요. 「말로 주문」은 글로 써 보세요(예: ${example.ko}).`,
        '③ 카드 결제는 키오스크 아래 카드 리더기를 누르면 승인돼요. 폰 없이 키오스크 원래 화면에서 바로 주문해도 돼요.',
      ]
    : [
        '① Press "📱 Tap phone" above. The phone on the right shows a start screen: pick a mode and language, then "Start".',
        `② The kiosk turns into your screen. Tap either the kiosk or the phone and both move together. Type into "Voice order" (try: ${example.en}).`,
        '③ For card payment, press the card reader under the kiosk. You can also order on the store\'s original kiosk screen without a phone.',
      ];
}

/** 폰 화면 설계 크기(모바일). 창 높이에 맞춰 줄인다. */
export const PHONE_SIZE = { width: 390, height: 780 };
/** 위 막대(가게 선택·버튼·안내)의 높이. demo.css와 맞춘다. */
export const HEADER_HEIGHT = 170;
const PHONE_PANEL_WIDTH = 440;

function storage(): KeyValueStorage {
  try {
    return window.localStorage;
  } catch {
    return memoryStorage();
  }
}

function usePhoneScale(): number {
  const measure = () => Math.max(0.4, Math.min(1, (window.innerHeight - HEADER_HEIGHT - 40) / PHONE_SIZE.height));
  const [scale, setScale] = useState(measure);
  useEffect(() => {
    const update = () => setScale(measure());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return scale;
}

export interface DemoProps {
  engine: KioskEngine;
  store: StoreSetup;
  relay: MemoryRelay;
  kioskId: string;
  initialInspector: boolean;
  initialLang: GuideLang;
  /** 가게를 바꾼다(주소의 `?store=`를 바꿔 다시 연다). */
  onStoreChange: (store: StoreName) => void;
  /** [설계서 보완] 진짜 폰으로 해 보는 키오스크 페이지(같은 Pages의 `kiosk/`). */
  kioskPageUrl?: string;
}

/**
 * [설계서 보완] 체험 페이지: 한 화면 왼쪽에 키오스크(몸체 포함), 오른쪽에 폰. relay 대신 브라우저 안 연결로 같은 protocol 메시지를 주고받는다.
 * "폰 대기"는 키오스크 화면 QR을 찍는 것과 같다(지금 QR의 한 번 쓰는 코드로 폰 앱을 연다). LLM 키 없이 대체 LLM으로 돈다.
 */
export function Demo({ engine, store, relay, kioskId, initialInspector, initialLang, onStoreChange, kioskPageUrl = './kiosk/' }: DemoProps) {
  const [inspector, setInspector] = useState(initialInspector);
  const [lang, setLang] = useState<GuideLang>(initialLang);
  const [phone, setPhone] = useState<{ key: number; controller: PhoneController; qrCode: string } | null>(null);
  const scale = usePhoneScale();

  const tapPhone = () => {
    const controller = new PhoneController({
      link: relay.phoneLink,
      llm: createKeywordLlm(),
      history: localHistoryStore(storage()),
      rates,
      clock: systemClock,
    });
    setPhone((current) => ({ key: (current?.key ?? 0) + 1, controller, qrCode: engine.snapshot().qrCode }));
  };

  const lines = guideLines(lang, store.name);
  const t = lang === 'ko';
  return (
    <div className="demo">
      <header className="demo-bar">
        <div className="demo-controls">
          <strong className="demo-title">👻 Phantom HAL {t ? '체험' : 'demo'}</strong>
          <label>
            {t ? '가게' : 'Store'}{' '}
            <select value={store.name} onChange={(event) => onStoreChange(event.target.value as StoreName)}>
              <option value="cafe">{t ? '카페' : 'Cafe'}</option>
              <option value="burger">{t ? '버거' : 'Burger'}</option>
            </select>
          </label>
          <button type="button" className="demo-tap" onClick={tapPhone}>
            📱 {t ? '폰 대기' : 'Tap phone'}
          </button>
          <button type="button" aria-pressed={inspector} onClick={() => setInspector((open) => !open)}>
            {t ? '인스펙터' : 'Inspector'} {inspector ? 'ON' : 'OFF'}
          </button>
          <a className="demo-real" href={`${kioskPageUrl}?store=${store.name}`}>
            {t ? '진짜 폰으로 해 보기 → 키오스크 페이지' : 'Try with a real phone → kiosk page'}
          </a>
          <button type="button" className="demo-lang" onClick={() => setLang(t ? 'en' : 'ko')}>
            {t ? 'English' : '한국어'}
          </button>
        </div>
        <ol className="demo-guide">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </header>
      <main className="demo-main">
        <section className="demo-kiosk" aria-label={t ? '키오스크' : 'Kiosk'}>
          <KioskApp
            engine={engine}
            store={store}
            phoneUrl=""
            kioskId={kioskId}
            demo={false}
            inspector={initialInspector}
            inspectorOpen={inspector}
            onToggleInspector={() => setInspector((open) => !open)}
            frame
            reserve={{ width: PHONE_PANEL_WIDTH, height: HEADER_HEIGHT }}
            badgeQr={false}
          />
        </section>
        <section className="demo-phone" aria-label={t ? '폰' : 'Phone'}>
          <div className="demo-phone-box" style={{ width: PHONE_SIZE.width * scale, height: PHONE_SIZE.height * scale }}>
            <div
              className="demo-phone-screen"
              style={{ width: PHONE_SIZE.width, height: PHONE_SIZE.height, transform: `scale(${scale})` }}
            >
              <div className="demo-phone-viewport">
                {phone === null ? (
                  <div className="demo-phone-idle">
                    <p>{t ? '폰이 아직 키오스크에 닿지 않았어요.' : 'The phone is not at the kiosk yet.'}</p>
                    <button type="button" className="primary" onClick={tapPhone}>
                      📱 {t ? '폰 대기' : 'Tap phone'}
                    </button>
                  </div>
                ) : (
                  <PhoneApp key={phone.key} controller={phone.controller} kioskId={kioskId} qrCode={phone.qrCode} textOnly />
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
