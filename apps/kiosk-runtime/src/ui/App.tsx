import { useEffect, useState, useSyncExternalStore } from 'react';
import QRCode from 'qrcode';
import { labelsFor, UiShell } from '@phantom-hal/ui-shell';
import type { KioskEngine } from '../engine/engine';
import type { DemoControls } from '../stores';

/** 시작 화면: 가게 이름, QR(폰 주소와 한 번 쓰는 코드), "쉬운 화면". 이전 손님의 정보나 모드 이름은 없다. */
function StartScreen({ engine, phoneUrl, kioskId }: { engine: KioskEngine; phoneUrl: string; kioskId: string }) {
  const view = engine.snapshot();
  const url = `${phoneUrl}/?k=${encodeURIComponent(kioskId)}&q=${encodeURIComponent(view.qrCode)}`;
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(url, { margin: 1, width: 320 }).then((data) => live && setImage(data), () => live && setImage(null));
    return () => {
      live = false;
    };
  }, [url]);
  return (
    <main className="kiosk-start">
      <h1>{view.menu?.store.name}</h1>
      <p>폰을 대거나 QR을 찍으면 내 폰으로 주문할 수 있어요.</p>
      {image !== null && <img src={image} alt="QR" width={320} height={320} />}
      <button type="button" className="primary" onClick={() => engine.startEasy()}>
        쉬운 화면
      </button>
    </main>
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

export function App(props: { engine: KioskEngine; demoControls: DemoControls; phoneUrl: string; kioskId: string; demo: boolean }) {
  const { engine } = props;
  const view = useSyncExternalStore(
    (listener) => engine.subscribe(listener),
    () => engine.snapshot(),
  );
  const body =
    view.state === null || view.menu === null ? (
      <StartScreen engine={engine} phoneUrl={props.phoneUrl} kioskId={props.kioskId} />
    ) : (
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
    );
  return (
    <>
      {body}
      {props.demo && <DemoPanel controls={props.demoControls} />}
    </>
  );
}
