import { useState } from 'react';
import type { ReactNode } from 'react';
import type { IntentAction, Menu, PaymentResultMessage, SessionState } from '@phantom-hal/protocol';
import type { Labels } from './labels';
import {
  buildView,
  INITIAL_UI,
  reduceLocal,
  type Button,
  type Command,
  type Content,
  type Layout,
  type LineView,
  type LocalUi,
  type Money,
  type PricingErrorView,
  type ShellView,
} from './view';

export interface UiShellProps {
  layout: Layout;
  state: SessionState;
  /** 호출한 쪽이 이미 내 언어로 바꾼 메뉴. id와 가격은 그대로다. 금액과 화면 가림은 `state`에 있다. */
  menu: Menu;
  /** 사용자의 동작은 이것으로만 나간다. 상태를 직접 바꾸지 않는다. */
  onIntent: (action: IntentAction) => void;
  /** `done`, `failed` 화면에 쓴다. */
  paymentResult?: PaymentResultMessage | null;
  labels?: Partial<Labels>;
  /** 여행자 모드: 원래 금액 옆에 병기할 환산 글. */
  convertPrice?: (amount: number) => string | null;
  onConfirmPairing?: () => void;
  onEnd?: () => void;
  onVoiceOrder?: () => void;
  onHelp?: () => void;
  /** 폰에서 도우미 물음의 보기를 골랐을 때. 폰 앱(도우미)이 받는다. 없으면 보기가 비활성이다. [설계서 보완] */
  onAssistantChoice?: (id: string) => void;
}

/**
 * 폰과 키오스크가 함께 쓰는 화면. 상태와 메뉴를 받아 그리기만 하고, 누르면 intent를 내보낸다.
 * 화면에만 있는 상태(장바구니 보기, 쪽, 옵션 고르는 중)만 안에서 들고 있다.
 */
export function UiShell(props: UiShellProps) {
  const [ui, setUi] = useState<LocalUi>(INITIAL_UI);

  const view = buildView({
    layout: props.layout,
    state: props.state,
    menu: props.menu,
    paymentResult: props.paymentResult ?? null,
    labels: props.labels,
    convertPrice: props.convertPrice,
    available: {
      confirmPairing: props.onConfirmPairing !== undefined,
      end: props.onEnd !== undefined,
      voiceOrder: props.onVoiceOrder !== undefined,
      help: props.onHelp !== undefined,
      assistantChoice: props.onAssistantChoice !== undefined,
    },
    ui,
  });

  const run = (command: Command | null): void => {
    if (command === null) return;
    switch (command.type) {
      case 'intent':
        props.onIntent(command.action);
        // 담았으면 고르던 내용을 지운다.
        if (command.action.kind === 'addItem') setUi((current) => reduceLocal(current, { kind: 'resetDraft' }));
        return;
      case 'callback':
        if (command.name === 'confirmPairing') props.onConfirmPairing?.();
        else if (command.name === 'end') props.onEnd?.();
        else if (command.name === 'voiceOrder') props.onVoiceOrder?.();
        else props.onHelp?.();
        return;
      case 'local':
        setUi((current) => reduceLocal(current, command.change));
        return;
      case 'choice':
        props.onAssistantChoice?.(command.id);
        return;
    }
  };

  return <ShellFrame view={view} run={run} />;
}

type Run = (command: Command | null) => void;

function className(view: ShellView): string {
  return [
    'ui-shell',
    `layout-${view.layout}`,
    `scale-${view.scale}`,
    view.listStyle ? 'is-list' : '',
    view.content.kind === 'covered' ? 'is-covered' : '',
  ]
    .filter((part) => part !== '')
    .join(' ');
}

function ShellFrame({ view, run }: { view: ShellView; run: Run }) {
  // 가림: 글자도 id도 금액도 없다.
  if (view.content.kind === 'covered') {
    return <div className={className(view)} data-layout={view.layout} aria-hidden="true" />;
  }

  // 연결 확인 대기: 코드만 그린다.
  if (view.content.kind === 'pairing') {
    const { title, code, button, hint } = view.content;
    return (
      <div className={className(view)} data-layout={view.layout}>
        <main aria-live="polite" className="screen-pairing">
          <h1>{title}</h1>
          <output className="pairing-code">{code}</output>
          {button !== null && <Btn button={button} run={run} className="primary" />}
          {hint !== null && <p>{hint}</p>}
        </main>
      </div>
    );
  }

  return (
    <div className={className(view)} data-layout={view.layout}>
      <header>
        <h1>{view.title}</h1>
        {view.cover !== null && <Btn button={view.cover} run={run} />}
        {view.header !== null && <Btn button={view.header} run={run} />}
      </header>
      {/* 화면 종류(browse, item, cart, confirmCart, …)를 클래스로 달아 스타일이 화면마다 모양을 정한다. */}
      <main className={`screen-${view.content.kind}`}>
        <ContentView content={view.content} run={run} />
      </main>
      <footer>
        {view.footer.map((button) => (
          <Btn key={button.id} button={button} run={run} />
        ))}
      </footer>
      {view.assistant !== null && (
        <aside className="assistant" aria-live="polite" data-kind={view.assistant.kind}>
          <p>{view.assistant.text}</p>
          <ul>
            {view.assistant.choices.map((choice) => (
              <li key={choice.id} data-choice-id={choice.id}>
                {choice.button === null ? <span>{choice.name}</span> : <Btn button={choice.button} run={run} />}
              </li>
            ))}
          </ul>
        </aside>
      )}
      {view.overlay !== null && (
        <div className="overlay" role="dialog" aria-live="assertive" aria-label={view.overlay.text}>
          <p>{view.overlay.text}</p>
          <Btn button={view.overlay.keepGoing} run={run} className="primary" />
          <Btn button={view.overlay.end} run={run} />
        </div>
      )}
    </div>
  );
}

function Btn({
  button,
  run,
  className,
  dataId,
  label,
}: {
  button: Button;
  run: Run;
  className?: string;
  dataId?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={className}
      disabled={button.disabled}
      data-id={dataId}
      aria-label={label}
      onClick={() => run(button.command)}
    >
      {button.label}
    </button>
  );
}

function PricingError({ view, run }: { view: PricingErrorView | null; run: Run }): ReactNode {
  if (view === null) return null;
  return (
    <div className="pricing-error" role="alert">
      <p>{view.text}</p>
      <Btn button={view.retry} run={run} />
    </div>
  );
}

function MoneyText({ money }: { money: Money }) {
  return (
    <span className="money" data-amount={money.amount}>
      {money.text}
      {money.converted !== null && <span className="converted"> ({money.converted})</span>}
    </span>
  );
}

function Lines({ lines }: { lines: LineView[] }): ReactNode {
  return (
    <ul className="lines">
      {lines.map((line) => (
        <li key={line.lineId} data-id={line.lineId} data-item-id={line.itemId}>
          <span className="line-name">{line.name}</span>
          {line.optionNames.length > 0 && <span className="line-options"> ({line.optionNames.join(', ')})</span>}
          <span className="line-quantity" data-quantity={line.quantity}> × {line.quantity}</span>
          {line.amount !== null && <MoneyText money={line.amount} />}
          {line.discount !== null && <span className="discount"><MoneyText money={line.discount} /></span>}
        </li>
      ))}
    </ul>
  );
}

function ContentView({ content, run }: { content: Content; run: Run }): ReactNode {
  switch (content.kind) {
    case 'covered':
    case 'pairing':
      return null; // ShellFrame이 먼저 다룬다

    case 'browse':
      return (
        <section>
          <nav aria-label="categories">
            <ul className="tabs">
              {content.categories.map((tab) => (
                <li key={tab.id}>
                  <Btn button={tab.button} run={run} dataId={tab.id} className={tab.selected ? 'selected' : undefined} />
                </li>
              ))}
            </ul>
          </nav>
          <ul className="items">
            {content.items.map((item) => (
              <li key={item.id} data-id={item.id} className={item.soldOut ? 'card is-sold-out' : 'card'}>
                {item.imageUrl !== null && <img className="photo" src={item.imageUrl} alt="" loading="lazy" />}
                <Btn button={item.button} run={run} label={item.accessibleName} />
                <MoneyText money={item.price} />
                {item.soldOut && <span className="sold-out"> ✕</span>}
              </li>
            ))}
          </ul>
          {content.pager !== null && (
            <div className="pager">
              <Btn button={content.pager.prev} run={run} />
              <span>
                {content.pager.page + 1} / {content.pager.pageCount}
              </span>
              <Btn button={content.pager.next} run={run} />
            </div>
          )}
        </section>
      );

    case 'item': {
      const { item } = content;
      return (
        <section data-id={item.id}>
          {item.imageUrl !== null && <img className="photo" src={item.imageUrl} alt="" />}
          <h2>{item.name}</h2>
          <p>{item.description}</p>
          {item.allergens.length > 0 && <p className="allergens"><span className="allergens-label">{item.allergensLabel}</span> {item.allergens.join(', ')}</p>}
          <MoneyText money={item.price} />
          {item.groups.map((group) => (
            <fieldset key={group.id} data-id={group.id} data-satisfied={group.satisfied}>
              <legend>{group.name}</legend>
              <ul>
                {group.options.map((option) => (
                  <li key={option.id} data-id={option.id}>
                    <Btn
                      button={option.button}
                      run={run}
                      className={option.selected ? 'selected' : undefined}
                      label={option.name}
                    />
                    <span aria-hidden="true">{option.selected ? '●' : '○'}</span>
                    <MoneyText money={option.priceDelta} />
                  </li>
                ))}
              </ul>
            </fieldset>
          ))}
          <div className="quantity">
            <Btn button={item.quantityDown} run={run} />
            <span data-quantity={item.quantity}>{item.quantity}</span>
            <Btn button={item.quantityUp} run={run} />
          </div>
          <Btn button={item.add} run={run} className="primary" />
          <Btn button={item.back} run={run} />
        </section>
      );
    }

    case 'cart':
      return (
        <section aria-live="polite">
          {content.emptyText !== null && <p>{content.emptyText}</p>}
          <ul className="lines">
            {content.lines.map((line) => (
              <li key={line.lineId} data-id={line.lineId} data-item-id={line.itemId}>
                <span className="line-name">{line.name}</span>
                {line.optionNames.length > 0 && <span className="line-options"> ({line.optionNames.join(', ')})</span>}
                {line.minus !== null && <Btn button={line.minus} run={run} label="−" />}
                <span className="line-quantity" data-quantity={line.quantity}>{line.quantity}</span>
                {line.plus !== null && <Btn button={line.plus} run={run} label="+" />}
                {line.amount !== null && <MoneyText money={line.amount} />}
                {line.discount !== null && <span className="discount"><MoneyText money={line.discount} /></span>}
                {line.remove !== null && <Btn button={line.remove} run={run} className="quiet" />}
              </li>
            ))}
          </ul>
          {content.total !== null && (
            <p className="total">
              <MoneyText money={content.total} />
            </p>
          )}
          {content.amountChecking && <p className="checking">{content.amountCheckingText}</p>}
          <PricingError view={content.pricingError} run={run} />
          <fieldset>
            <legend>{content.orderTypeTitle}</legend>
            {content.orderTypes.map((choice) => (
              <Btn
                key={choice.value}
                button={choice.button}
                run={run}
                className={choice.selected ? 'selected' : undefined}
              />
            ))}
          </fieldset>
          <Btn button={content.checkout} run={run} className="primary" />
        </section>
      );

    case 'confirmCart':
      return (
        <section aria-live="polite">
          <h2>{content.title}</h2>
          <Lines lines={content.lines} />
          <Btn button={content.yes} run={run} className="primary" />
          <Btn button={content.back} run={run} />
        </section>
      );

    case 'confirmAmount':
      return (
        <section aria-live="polite">
          <h2>{content.title}</h2>
          <Lines lines={content.lines} />
          {content.total !== null && (
            <p className="total">
              <MoneyText money={content.total} />
            </p>
          )}
          {content.amountChecking && <p className="checking">{content.amountCheckingText}</p>}
          <PricingError view={content.pricingError} run={run} />
          {content.pay.map((choice) => (
            <Btn key={choice.method} button={choice.button} run={run} className="primary" dataId={undefined} />
          ))}
          <Btn button={content.back} run={run} />
        </section>
      );

    case 'paying':
      return (
        <section aria-live="polite">
          <p>{content.text}</p>
        </section>
      );

    case 'done':
      return (
        <section aria-live="polite">
          <h2>{content.title}</h2>
          {content.orderNumber !== null ? (
            <p className="order-number">
              <span>{content.orderNumberLabel}</span> <strong>{content.orderNumber}</strong>
            </p>
          ) : (
            <p>{content.waitingText}</p>
          )}
        </section>
      );

    case 'failed':
      return (
        <section aria-live="assertive" data-reason={content.reason}>
          <h2>{content.title}</h2>
          <p>{content.message}</p>
          <Btn button={content.retry} run={run} className="primary" />
          <Btn button={content.toMenu} run={run} />
        </section>
      );
  }
}
