import type { ReactElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Button, Command, Content, ShellView } from '../src/index';

/** 객체를 깊게 얼린다. 얼린 객체를 바꾸려 하면 (strict mode에서) 예외가 난다. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** `null`이나 `undefined`면 테스트를 실패시킨다. */
export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('값이 있어야 한다');
  return value;
}

/** 화면의 모든 버튼을 보이는 순서대로 모은다. */
export function buttonsOf(view: ShellView): Button[] {
  const buttons: Button[] = [];
  if (view.cover !== null) buttons.push(view.cover);
  if (view.header !== null) buttons.push(view.header);
  buttons.push(...contentButtons(view.content));
  buttons.push(...view.footer);
  if (view.overlay !== null) buttons.push(view.overlay.keepGoing, view.overlay.end);
  return buttons;
}

function lineButtons(lines: { minus: Button | null; plus: Button | null; remove: Button | null }[]): Button[] {
  return lines.flatMap((line) => [line.minus, line.plus, line.remove].filter((b): b is Button => b !== null));
}

function contentButtons(content: Content): Button[] {
  switch (content.kind) {
    case 'covered':
    case 'paying':
    case 'done':
      return [];
    case 'pairing':
      return content.button === null ? [] : [content.button];
    case 'browse':
      return [
        ...content.categories.map((tab) => tab.button),
        ...content.items.map((item) => item.button),
        ...(content.pager === null ? [] : [content.pager.prev, content.pager.next]),
      ];
    case 'item':
      return [
        ...content.item.groups.flatMap((group) => group.options.map((option) => option.button)),
        content.item.quantityDown,
        content.item.quantityUp,
        content.item.add,
        content.item.back,
      ];
    case 'cart':
      return [...lineButtons(content.lines), ...content.orderTypes.map((choice) => choice.button), content.checkout];
    case 'confirmCart':
      return [...lineButtons(content.lines), content.yes, content.back];
    case 'confirmAmount':
      return [...lineButtons(content.lines), ...content.pay.map((choice) => choice.button), content.back];
    case 'failed':
      return [content.retry, content.toMenu];
  }
}

/** 화면이 그린 모든 id(분류, 항목, 옵션 그룹, 옵션, 줄)를 순서대로 모은다. */
export function idsOf(view: ShellView): string[] {
  const c = view.content;
  switch (c.kind) {
    case 'browse':
      return [...c.categories.map((tab) => tab.id), ...c.items.map((item) => item.id)];
    case 'item':
      return [
        c.item.id,
        ...c.item.groups.flatMap((group) => [group.id, ...group.options.map((option) => option.id)]),
      ];
    case 'cart':
    case 'confirmCart':
    case 'confirmAmount':
      return c.lines.flatMap((line) => [line.lineId, line.itemId]);
    default:
      return [];
  }
}

/** 화면이 그린 모든 금액 숫자를 순서대로 모은다. */
export function amountsOf(view: ShellView): number[] {
  const c = view.content;
  const lineAmounts = (lines: { amount: { amount: number } | null; discount: { amount: number } | null }[]): number[] =>
    lines.flatMap((line) => [line.amount, line.discount].filter((m) => m !== null).map((m) => m.amount));
  switch (c.kind) {
    case 'browse':
      return c.items.map((item) => item.price.amount);
    case 'item':
      return [c.item.price.amount, ...c.item.groups.flatMap((g) => g.options.map((o) => o.priceDelta.amount))];
    case 'cart':
    case 'confirmAmount':
      return [...lineAmounts(c.lines), ...(c.total === null ? [] : [c.total.amount])];
    case 'confirmCart':
      return lineAmounts(c.lines);
    default:
      return [];
  }
}

/** 버튼이 내보내는 intent들을 순서대로 모은다. */
export function intentsOf(view: ShellView): Extract<Command, { type: 'intent' }>['action'][] {
  return buttonsOf(view).flatMap((button) =>
    button.command !== null && button.command.type === 'intent' ? [button.command.action] : [],
  );
}

/** React 컴포넌트를 jsdom에 그린다. */
export function mount(element: ReactElement): { container: HTMLElement; unmount: () => void } {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

export function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}
