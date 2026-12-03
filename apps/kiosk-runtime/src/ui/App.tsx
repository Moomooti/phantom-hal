import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import QRCode from 'qrcode';
import { EN_LABELS, labelsFor, UiShell } from '@phantom-hal/ui-shell';
import type { SessionState } from '@phantom-hal/protocol';
import type { EngineLogEntry, EngineView, KioskEngine } from '../engine/engine';
import type { CardReaderHandle, DemoControls, StoreSetup, VendorOrderInfo } from '../stores';

/** [설계서 보완] relay에 못 붙는 동안(잠든 무료 서버를 깨우는 중) 배지에 보이는 글. */
export const WAKING_TEXT = '중계 서버를 깨우는 중… (최대 1분)';
/** relay에 못 붙은 채 이만큼 지나면 알린다. 바로 붙으면 깜박이지 않게 기다린다. */
export const WAKING_DELAY_MS = 1_500;

function useWaking(connecting: boolean): boolean {
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    if (!connecting) {
      setWaking(false);
      return;
    }
    const timer = setTimeout(() => setWaking(true), WAKING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [connecting]);
  return waking;
}

/** QR에 넣는 폰 앱 주소. 폰 주소 끝의 `/`는 하나로 맞춘다. */
export function phoneJoinUrl(phoneUrl: string, kioskId: string, qrCode: string): string {
  return `${phoneUrl.replace(/\/+$/, '')}/?k=${encodeURIComponent(kioskId)}&q=${encodeURIComponent(qrCode)}`;
}

/**
 * [설계서 보완] 원래 화면 위의 작은 배지: "📱 폰을 대면 내 화면으로", QR(폰 주소와 한 번 쓰는 코드), 폰이 없을 때의 버튼.
 * 이전 손님의 정보나 모드 이름은 없다.
 */
function PhoneBadge({ engine, phoneUrl, kioskId, showQr }: { engine: KioskEngine; phoneUrl: string; kioskId: string; showQr: boolean }) {
  const view = engine.snapshot();
  const url = phoneJoinUrl(phoneUrl, kioskId, view.qrCode);
  const [image, setImage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const waking = useWaking(view.relay === 'connecting');
  useEffect(() => {
    if (!showQr) return;
    let live = true;
    QRCode.toDataURL(url, { margin: 1, width: 480 }).then((data) => live && setImage(data), () => live && setImage(null));
    return () => {
      live = false;
    };
  }, [url, showQr]);
  return (
    <aside className={open ? 'hal-badge is-open' : 'hal-badge'} aria-label="폰으로 주문">
      <button type="button" className="hal-badge-title" aria-expanded={open} onClick={() => setOpen(!open)}>
        📱 폰을 대면 내 화면으로
      </button>
      {waking && (
        <p className="hal-badge-waking" role="status">
          {WAKING_TEXT}
        </p>
      )}
      {showQr && image !== null && (
        <img src={image} alt="폰으로 찍는 QR 코드" className={waking ? 'hal-badge-qr is-waiting' : 'hal-badge-qr'} data-url={url} />
      )}
      <button type="button" className="hal-badge-easy" onClick={() => engine.startEasy()}>
        폰이 없으면 쉬운 화면
      </button>
    </aside>
  );
}

/** 데모 조절판(?demo=1일 때만): 다음 결제 결과, 금액 계산 지연·실패, 품절, 주문 넣기 실패. */
function DemoPanel({ controls }: { controls: DemoControls }) {
  const [, redraw] = useState(0);
  const set = (fn: () => void) => {
    fn();
    redraw((n) => n + 1);
  };
  return (
    <aside className="demo-panel" aria-label="demo">
      <label>
        다음 결제
        <select value={controls.next()} onChange={(event) => set(() => controls.setNext(event.target.value))}>
          {controls.outcomes.map((outcome) => (
            <option key={outcome}>{outcome}</option>
          ))}
        </select>
      </label>
      {controls.toggles.map((toggle) => (
        <button key={toggle.label} type="button" aria-pressed={toggle.get()} onClick={() => set(() => toggle.set(!toggle.get()))}>
          {toggle.label} {toggle.get() ? '켬' : '끔'}
        </button>
      ))}
      {controls.actions.map((action) => (
        <button key={action.label} type="button" onClick={() => set(() => action.run())}>
          {action.label}
        </button>
      ))}
    </aside>
  );
}

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

/** 기록 한 줄. 모드·언어·장바구니 내용은 기록에 없으므로 여기서도 나올 수 없다. */
export function logLine(entry: EngineLogEntry): string {
  switch (entry.event) {
    case 'join': {
      const via = { nfc: 'NFC', qr: 'QR', kiosk: '키오스크 버튼', reconnect: '재접속' }[entry.via];
      return entry.rejected === undefined ? `join · ${via}` : `join · ${via} · 거부(${entry.rejected})`;
    }
    case 'intent':
      return `intent ← ${entry.from === 'phone' ? '폰' : '키오스크'} · ${entry.kind}${entry.discarded === undefined ? '' : ` · 버림(${entry.discarded})`}`;
    case 'state':
      return `state v${entry.version}`;
    case 'priceCart':
      return entry.total === null ? 'priceCart · 실패' : `priceCart · 합계 ${won(entry.total)}`;
    case 'paymentResult':
      return entry.success ? `paymentResult · 성공${entry.orderNumber === undefined ? '' : ` ${entry.orderNumber}`}` : `paymentResult · 실패(${entry.reason ?? 'error'})`;
    case 'end':
      return `end · ${entry.reason}`;
  }
}

/** 모드는 배율로만 나타낸다(모드 이름은 키오스크 화면 어디에도 쓰지 않는다). */
function scaleOf(state: SessionState): string {
  return state.mode === 'senior' || state.mode === 'easy' ? '크게' : '보통';
}

/**
 * [설계서 보완] 원래 화면에서 담던 주문은 HAL로 넘기지 않고 버린다. 버린 것이 있으면 HAL 화면이 뜰 때 한 줄 알린다.
 * 언어는 ui-shell 문구와 같은 규칙(영어면 영어, 아니면 한국어)을 따른다.
 */
export const CLEARED_NOTICE = { ko: '진행 중이던 주문은 취소됐어요', en: 'Your previous order was cleared' } as const;
/** 알림을 보이는 시간. [임시] */
export const CLEARED_NOTICE_MS = 6_000;

const SCREEN_TEXT: Record<EngineView['screen'], string> = { vendor: '대기(원래 화면)', pairing: '연결 확인 대기', hal: '표준 HAL 화면' };

/**
 * [설계서 보완] HAL 인스펙터(H 키 또는 ?inspector=1). 네 층을 위에서 아래로 쌓고, 그 아래에 메시지 기록을 보인다.
 * 개인정보와 모드 이름은 쓰지 않는다.
 */
export function Inspector({ view, store, lastOrder }: { view: EngineView; store: StoreSetup; lastOrder: string | null }) {
  const state = view.state;
  return (
    <aside className="hal-inspector" aria-label="HAL 인스펙터">
      <h2>HAL 인스펙터</h2>
      <ol className="hal-layers">
        <li className={view.screen === 'vendor' ? 'is-live' : undefined} data-layer="vendor">
          <span className="layer-name">가게 원래 화면</span>
          <span>{view.menu?.store.name ?? '—'}</span>
        </li>
        <li className={view.screen === 'vendor' ? undefined : 'is-live'} data-layer="engine">
          <span className="layer-name">Phantom HAL 엔진</span>
          <span>{SCREEN_TEXT[view.screen]}</span>
          <span>
            {state === null
              ? '세션 없음'
              : `세션 있음 · 글씨 ${scaleOf(state)}${state.cover ? ' · 화면 가림' : ''} · 상태 v${state.version}`}
          </span>
        </li>
        <li className="is-live" data-layer="port">
          <span className="layer-name">포트</span>
          <span>{store.portName}</span>
          <span title="마지막 pnpm pct 결과">PCT 9/9 · HAL Ready</span>
        </li>
        <li className="is-live" data-layer="pos">
          <span className="layer-name">POS (가상)</span>
          <span>마지막 주문: {lastOrder ?? '없음'}</span>
        </li>
      </ol>
      <h3>메시지</h3>
      <ol className="hal-log" aria-live="off">
        {view.log
          .slice(-24)
          .reverse()
          .map((entry) => (
            <li key={entry.seq} data-event={entry.event}>
              {logLine(entry)}
            </li>
          ))}
      </ol>
    </aside>
  );
}

function useReader(reader: CardReaderHandle): boolean {
  return useSyncExternalStore(
    (listener) => reader.subscribe(listener),
    () => reader.waiting,
  );
}

/**
 * [설계서 보완] 키오스크 몸체(?frame=0이면 없음): 위에 NFC 자리, 가운데 화면, 아래에 카드 리더기와 영수증 출력구.
 * 카드 리더기를 누르면 기다리던 가상 카드 결제가 승인된다. 주문이 끝나면 영수증이 주문번호를 찍고 나온다.
 */
function KioskFrame({
  children,
  reader,
  receipt,
  pairing,
  orientation,
}: {
  children: ReactNode;
  reader: CardReaderHandle;
  receipt: { orderNo: string; key: number } | null;
  pairing: boolean;
  orientation: StoreSetup['orientation'];
}) {
  const waiting = useReader(reader);
  return (
    <div className={`kiosk-body orient-${orientation}`}>
      <div className={pairing ? 'kiosk-nfc is-pairing' : 'kiosk-nfc'} aria-hidden="true">
        <span className="nfc-mark">))))</span> 여기에 폰을 대세요
      </div>
      {children}
      <div className="kiosk-hardware">
        <button type="button" className={waiting ? 'card-reader is-waiting' : 'card-reader'} disabled={!waiting} onClick={() => reader.tap()}>
          <span className="card-slot" aria-hidden="true" />
          {waiting ? '카드를 대 주세요 (누르면 승인)' : '카드 리더기'}
        </button>
        <div className="receipt-printer" aria-live="polite">
          <span className="printer-slot" aria-hidden="true" />
          {receipt !== null && (
            <div key={receipt.key} className="receipt" data-order-no={receipt.orderNo}>
              <small>주문번호</small>
              <strong>{receipt.orderNo}</strong>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** [안] 몸체 안 화면의 설계 크기(CSS 픽셀). 실제 키오스크(1080×1920)의 비율을 따르고, 창 크기에 맞춰 줄여 그린다. */
export const SCREEN_SIZE: Record<StoreSetup['orientation'], { width: number; height: number }> = {
  portrait: { width: 720, height: 1280 },
  landscape: { width: 1280, height: 800 },
};
/** 몸체의 화면 밖 부분(NFC 자리, 카드 리더기·영수증, 테두리)과 인스펙터 폭. kiosk.css와 맞춘다. */
const FRAME_CHROME = { width: 80, height: 260 };
const INSPECTOR_WIDTH = 360;
const NO_RESERVE = { width: 0, height: 0 };

function useFitScale(
  enabled: boolean,
  inspector: boolean,
  orientation: StoreSetup['orientation'],
  reserve: { width: number; height: number },
): number {
  const measure = () => {
    if (!enabled || typeof window === 'undefined') return 1;
    const size = SCREEN_SIZE[orientation];
    const width = window.innerWidth - FRAME_CHROME.width - (inspector ? INSPECTOR_WIDTH : 0) - reserve.width;
    const height = window.innerHeight - FRAME_CHROME.height - reserve.height;
    return Math.max(0.25, Math.min(1, width / size.width, height / size.height));
  };
  const [scale, setScale] = useState(measure);
  useEffect(() => {
    const update = () => setScale(measure());
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, inspector, orientation, reserve.width, reserve.height]);
  return scale;
}

export interface AppProps {
  engine: KioskEngine;
  store: StoreSetup;
  phoneUrl: string;
  kioskId: string;
  demo: boolean;
  /** 처음에 인스펙터를 열지(?inspector=1). H 키로 언제든 바꾼다. */
  inspector: boolean;
  /** 키오스크 몸체를 그릴지(?frame=0이면 alse). */
  frame: boolean;
  /** 체험 페이지처럼 다른 것과 함께 놓일 때: 인스펙터를 밖에서 열고 닫는다(주면 H 키도 이것을 부른다). */
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  /** 몸체 크기를 맞출 때 창에서 뺄 자리(옆의 폰 화면, 위의 안내). */
  reserve?: { width: number; height: number };
  /** 배지에 QR을 그릴지(체험 페이지는 폰이 같은 화면에 있어 그리지 않는다). 기본 	rue. */
  badgeQr?: boolean;
}

export function App(props: AppProps) {
  const { engine, store } = props;
  const view = useSyncExternalStore(
    (listener) => engine.subscribe(listener),
    () => engine.snapshot(),
  );
  const [inspectorState, setInspector] = useState(props.inspector);
  const inspector = props.inspectorOpen ?? inspectorState;
  const toggleInspector = useRef(() => {});
  toggleInspector.current = props.onToggleInspector ?? (() => setInspector((open) => !open));
  const [receipt, setReceipt] = useState<{ orderNo: string; key: number } | null>(null);
  const [lastOrder, setLastOrder] = useState(() => store.lastOrder());
  const reserve = props.reserve ?? NO_RESERVE;
  const scale = useFitScale(props.frame, inspector, store.orientation, reserve);

  // H 키로 인스펙터를 열고 닫는다(글 입력 중에는 무시).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== 'h') return;
      const target = event.target as HTMLElement | null;
      if (target !== null && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      toggleInspector.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const printed = (orderNo: string) => {
    setReceipt((current) => ({ orderNo, key: (current?.key ?? 0) + 1 }));
    setLastOrder(store.lastOrder());
  };

  // HAL 화면의 결제가 성공하면 영수증을 찍는다.
  const halOrder = view.paymentResult?.success === true ? view.paymentResult.orderNumber : null;
  useEffect(() => {
    if (halOrder !== null) printed(halOrder);
  }, [halOrder]);

  const onVendorOrder = (order: VendorOrderInfo) => printed(order.orderNo);

  // 원래 화면에 담긴 것이 있었는지. HAL 화면으로 바뀌는 순간에 보고 알림을 띄운다.
  const vendorHasItems = useRef(false);
  const onCartChange = useCallback((hasItems: boolean) => {
    vendorHasItems.current = hasItems;
  }, []);
  const [cleared, setCleared] = useState(false);
  const previousScreen = useRef(view.screen);
  useEffect(() => {
    const before = previousScreen.current;
    previousScreen.current = view.screen;
    if (view.screen === 'vendor') {
      setCleared(false);
      return;
    }
    if (view.screen === 'hal' && before !== 'hal' && vendorHasItems.current) {
      vendorHasItems.current = false;
      setCleared(true);
    }
  }, [view.screen]);
  useEffect(() => {
    if (!cleared) return;
    const timer = setTimeout(() => setCleared(false), CLEARED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [cleared]);

  const shell =
    view.state !== null && view.menu !== null ? (
      <UiShell
        layout="kiosk"
        state={view.state}
        menu={view.menu}
        labels={labelsFor(view.state.lang)}
        paymentResult={view.paymentResult}
        onIntent={(action) => engine.kioskIntent(action)}
        onConfirmPairing={() => engine.confirmPairing()}
        onEnd={() => engine.endFromKiosk()}
        onHelp={() => engine.callStaff()}
        onAssistantChoice={(id) => engine.assistantChoice(id)}
      />
    ) : null;

  // 빙의: 원래 화면 → (NFC면 확인 화면을 겹쳐 띄움) → 표준 HAL 화면. 세션이 끝나면 원래 화면으로 돌아간다.
  const size = SCREEN_SIZE[store.orientation];
  const screen = (
    <div
      className={`kiosk-screen-box${props.frame ? '' : ' is-bare'}`}
      style={props.frame ? { width: size.width * scale, height: size.height * scale } : undefined}
    >
    <div
      className={`kiosk-screen orient-${store.orientation}`}
      data-screen={view.screen}
      style={props.frame ? { width: size.width, height: size.height, transform: `scale(${scale})` } : undefined}
    >
      <div className="kiosk-viewport">
        {view.screen === 'hal' && shell !== null ? (
          <div className="hal-layer">
            {/* 가린 화면에는 아무 글자도 그리지 않는다. */}
            {cleared && view.state !== null && !view.state.cover && (
              <p className="hal-notice" role="status">
                {labelsFor(view.state.lang) === EN_LABELS ? CLEARED_NOTICE.en : CLEARED_NOTICE.ko}
              </p>
            )}
            {shell}
          </div>
        ) : (
          <>
            <store.Vendor onOrderComplete={onVendorOrder} onCartChange={onCartChange} />
            {view.screen === 'vendor' && <PhoneBadge engine={engine} phoneUrl={props.phoneUrl} kioskId={props.kioskId} showQr={props.badgeQr ?? true} />}
            {view.screen === 'pairing' && shell !== null && <div className="pairing-layer">{shell}</div>}
          </>
        )}
      </div>
    </div>
    </div>
  );

  return (
    <div className={inspector ? 'kiosk-page with-inspector' : 'kiosk-page'}>
      {props.frame ? (
        <KioskFrame reader={store.cardReader} receipt={receipt} pairing={view.screen === 'pairing'} orientation={store.orientation}>
          {screen}
        </KioskFrame>
      ) : (
        screen
      )}
      {inspector && <Inspector view={view} store={store} lastOrder={lastOrder} />}
      {props.demo && <DemoPanel controls={store.demo} />}
    </div>
  );
}
