import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { labelsFor, UiShell } from '@phantom-hal/ui-shell';
import type { PhoneController, ConnectParams, Notice } from '../controller';

const NOTICES: Record<'ko' | 'en', Record<Exclude<Notice, null>, string>> = {
  ko: {
    notUnderstood: '잘 알아듣지 못했어요. 다시 말씀해 주세요.',
    noHistory: '이 가게의 지난 주문이 없어요.',
    notOnMenu: '메뉴에 없어요.',
    soldOut: '품절이에요.',
    badQuantity: '수량은 1~20개로 말씀해 주세요.',
    busy: '다른 손님이 쓰는 중이에요. 잠시 뒤 다시 대 주세요.',
    ended: '주문이 끝났어요.',
  },
  en: {
    notUnderstood: "Sorry, I didn't catch that. Please say it again.",
    noHistory: 'No previous order at this store.',
    notOnMenu: "That's not on the menu.",
    soldOut: "That's sold out.",
    badQuantity: 'Please say a quantity from 1 to 20.',
    busy: 'Another customer is using this kiosk. Please try again soon.',
    ended: 'Your order has ended.',
  },
};

const MODES: { mode: ConnectParams['mode']; ko: string; en: string }[] = [
  { mode: 'senior', ko: '어르신', en: 'Senior' },
  { mode: 'lowVision', ko: '시각장애', en: 'Low vision' },
  { mode: 'traveler', ko: '여행자', en: 'Traveler' },
];

type Recognition = {
  lang: string;
  onresult: ((event: { results: { 0: { 0: { transcript: string } } } }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  start(): void;
};

/** https 또는 localhost. 브라우저는 그 밖에서 마이크를 주지 않는다. */
function secureContext(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === true;
}

/** 브라우저 음성 인식. 없으면 `null`(글 입력으로 대신한다). */
function speechRecognition(): (new () => Recognition) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * `textOnly`: 음성 인식을 쓰지 않고 "말로 주문"을 늘 글 입력으로 받는다(체험 페이지). [설계서 보완]
 */
export function App({
  controller,
  kioskId,
  qrCode,
  textOnly = false,
}: {
  controller: PhoneController;
  kioskId: string | null;
  qrCode?: string;
  textOnly?: boolean;
}) {
  const view = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.snapshot(),
  );
  const [mode, setMode] = useState<ConnectParams['mode']>('senior');
  const [lang, setLang] = useState<'ko' | 'en'>('ko');
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const labels = useMemo(() => labelsFor(view.params?.lang ?? lang), [view.params?.lang, lang]);
  const noticeLang = view.params?.lang ?? lang;
  useEffect(() => () => controller.stop(), [controller]);

  if (kioskId === null) return <main className="phone-start"><p>키오스크의 QR을 찍거나 NFC를 대 주세요.</p></main>;

  if (view.phase === 'start' || view.phase === 'busy' || view.phase === 'ended') {
    // 모드와 언어는 폰에만 보인다(키오스크에는 join의 값으로만 간다).
    return (
      <main className="phone-start">
        {view.notice !== null && <p role="status">{NOTICES[noticeLang][view.notice]}</p>}
        <h1>{lang === 'ko' ? '어떻게 도와드릴까요?' : 'How can we help?'}</h1>
        <div role="group" aria-label="mode">
          {MODES.map((choice) => (
            <button key={choice.mode} type="button" aria-pressed={mode === choice.mode} onClick={() => setMode(choice.mode)}>
              {lang === 'ko' ? choice.ko : choice.en}
            </button>
          ))}
        </div>
        <div role="group" aria-label="language">
          <button type="button" aria-pressed={lang === 'ko'} onClick={() => setLang('ko')}>한국어</button>
          <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
        </div>
        <button type="button" className="primary" onClick={() => void controller.connect({ kioskId, qrCode, mode, lang })}>
          {lang === 'ko' ? '시작' : 'Start'}
        </button>
      </main>
    );
  }

  if (view.state === null || view.menu === null) return <main className="phone-start"><p aria-live="polite">…</p></main>;

  const listen = () => {
    // [설계서 보완] 음성 인식은 https(보안 컨텍스트)에서만 켠다. 없거나, 권한이 없거나, 실패하면 글 입력으로 받는다.
    const Ctor = textOnly || !secureContext() ? null : speechRecognition();
    if (Ctor === null) {
      setTyping(true);
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.lang = noticeLang === 'ko' ? 'ko-KR' : 'en-US';
      recognition.onresult = (event) => void controller.voice(event.results[0][0].transcript);
      recognition.onerror = () => setTyping(true);
      recognition.start();
    } catch {
      setTyping(true);
    }
  };

  const nameOf = (itemId: string) => view.menu?.items.find((item) => item.id === itemId)?.name ?? itemId;

  return (
    <>
      <UiShell
        layout="phone"
        state={view.state}
        menu={view.menu}
        labels={labels}
        convertPrice={view.convertPrice}
        paymentResult={view.paymentResult}
        onIntent={(action) => controller.intent(action)}
        onEnd={() => controller.stop()}
        onVoiceOrder={listen}
        onAssistantChoice={(id) => controller.choose(id)}
      />
      {view.notice !== null && <p className="notice" role="status">{NOTICES[noticeLang][view.notice]}</p>}
      {view.busy && <p className="notice" aria-live="polite">…</p>}
      {typing && (
        <form
          className="voice-input"
          onSubmit={(event) => {
            event.preventDefault();
            void controller.voice(text);
            setText('');
            setTyping(false);
          }}
        >
          <input value={text} onChange={(event) => setText(event.target.value)} aria-label={labels.voiceOrder} autoFocus />
          <button type="submit">{labels.voiceOrder}</button>
        </form>
      )}
      {view.confirm !== null && (
        <div className="overlay" role="dialog" aria-live="assertive">
          {/* "담을까요?"는 어르신·시각장애 모드에서 폰에만 묻는다. 금액은 화면이 메뉴 가격으로 보여 주고 도우미가 정하지 않는다. */}
          <p>
            {view.confirm.map((action) => `${nameOf(action.itemId)} ${action.quantity}`).join(', ')}
            {noticeLang === 'ko' ? ' 담을까요?' : ' — add to your order?'}
          </p>
          <button type="button" className="primary" onClick={() => controller.confirmYes()}>
            {noticeLang === 'ko' ? '네' : 'Yes'}
          </button>
          <button type="button" onClick={() => controller.confirmNo()}>
            {noticeLang === 'ko' ? '아니요' : 'No'}
          </button>
        </div>
      )}
    </>
  );
}
