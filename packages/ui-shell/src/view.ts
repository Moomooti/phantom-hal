import type {
  CartLine,
  IntentAction,
  Menu,
  MenuItem,
  OptionGroup,
  OrderType,
  PayMethod,
  PaymentFailureReason,
  PaymentResultMessage,
  PricedCart,
  ScreenPosition,
  Selections,
  SessionState,
} from '@phantom-hal/protocol';
import { itemDescription, itemName, MAX_LINE_QUANTITY } from '@phantom-hal/protocol';
import { type Labels, resolveLabels } from './labels';
import { formatMoney } from './money';

/**
 * 뷰 모델: 상태와 메뉴를 받아 "무엇을 그리고, 누르면 무슨 일이 일어나는가"를 순수 데이터로 돌려준다.
 * React를 쓰지 않고, 입력을 바꾸지 않고, 콜백을 부르지 않는다. 같은 입력에는 같은 결과를 낸다.
 *
 * - 사용자의 동작은 `command`로 표현한다. 세션 상태를 바꾸는 동작은 모두 protocol의 `IntentAction`이다.
 * - 금액은 더하거나 곱하지 않는다. 메뉴의 가격과 포트가 계산한 `PricedCart`의 값을 그대로 보여 준다.
 * - 모드 이름은 결과에 담지 않는다. 모드는 배율(`scale`)과 목록형(`listStyle`)으로만 나타난다.
 */

export type Layout = 'kiosk' | 'phone';

/** 항목 화면에서 옵션을 고르는 중인 내용. 화면에만 있고 담을 때 `addItem`으로 한 번에 나간다. */
export interface Draft {
  itemId: string;
  selections: Selections;
  quantity: number;
}

/** 화면에만 있는 상태. 세션 상태에 없으므로 두 화면에서 맞춰지지 않는다. */
export interface LocalUi {
  showCart: boolean;
  page: number;
  draft: Draft | null;
}

export const INITIAL_UI: LocalUi = { showCart: false, page: 0, draft: null };

export type LocalChange =
  | { kind: 'toggleCart' }
  | { kind: 'setPage'; page: number }
  | { kind: 'toggleOption'; itemId: string; groupId: string; optionId: string; max: number }
  | { kind: 'setDraftQuantity'; itemId: string; quantity: number }
  | { kind: 'resetDraft' };

export type CallbackName = 'confirmPairing' | 'end' | 'voiceOrder' | 'help';

export type Command =
  | { type: 'intent'; action: IntentAction }
  | { type: 'callback'; name: CallbackName }
  | { type: 'local'; change: LocalChange }
  /** 폰에서 도우미 물음의 보기를 골랐다. 폰 앱(도우미)이 받아 처리한다. intent가 아니다. [설계서 보완] */
  | { type: 'choice'; id: string };

/** 도우미 물음(두 화면에 함께 보인다). 키오스크 화면의 보기는 보여 주기만 하고 누를 수 없다. [설계서 보완] */
export interface AssistantPanel {
  kind: 'ask' | 'choices';
  text: string;
  choices: { id: string; name: string; button: Button | null }[];
}

/** 금액 계산이 실패했을 때의 안내와 "다시 시도". [설계서 보완] */
export interface PricingErrorView {
  text: string;
  retry: Button;
}

export interface Button {
  /** 같은 화면 안에서 겹치지 않는 키. */
  id: string;
  label: string;
  /** 비활성이면 `null`이다. */
  command: Command | null;
  disabled: boolean;
}

/** 금액. `amount`는 번역이나 언어와 상관없는 숫자이고, `text`는 언어에 따라 달라지는 글이다. */
export interface Money {
  amount: number;
  text: string;
  /** 여행자 모드의 환산 병기 글. 호출한 쪽이 `convertPrice`로 만든다. */
  converted: string | null;
}

export interface CategoryTab {
  id: string;
  name: string;
  selected: boolean;
  button: Button;
}

export interface ItemCard {
  id: string;
  name: string;
  price: Money;
  soldOut: boolean;
  /** 사진 주소. 없거나 안전하지 않은 주소이면 null이다. */
  imageUrl: string | null;
  /** 화면 낭독기가 읽는 이름: 이름, 가격, 품절 여부. */
  accessibleName: string;
  button: Button;
}

export interface Pager {
  page: number;
  pageCount: number;
  prev: Button;
  next: Button;
}

export interface OptionView {
  id: string;
  name: string;
  priceDelta: Money;
  selected: boolean;
  button: Button;
}

export interface GroupView {
  id: string;
  name: string;
  min: number;
  max: number;
  /** 고른 개수가 `min`~`max`를 지켰는지. */
  satisfied: boolean;
  options: OptionView[];
}

export interface ItemDetail {
  id: string;
  name: string;
  description: string;
  allergens: string[];
  /** [설계서 보완] 알레르기 앞의 이름표("알레르기:" / "Allergens:"). */
  allergensLabel: string;
  /** 사진 주소. 없거나 안전하지 않은 주소이면 null이다. */
  imageUrl: string | null;
  price: Money;
  soldOut: boolean;
  groups: GroupView[];
  quantity: number;
  quantityDown: Button;
  quantityUp: Button;
  add: Button;
  back: Button;
}

export interface LineView {
  lineId: string;
  itemId: string;
  name: string;
  /** 고른 옵션의 이름들. */
  optionNames: string[];
  quantity: number;
  /** 포트가 계산한 줄 금액. 아직 없으면 `null`. */
  amount: Money | null;
  /** 포트가 계산한 할인. 없으면 `null`. */
  discount: Money | null;
  /** 장바구니 화면에서만 있다. */
  minus: Button | null;
  plus: Button | null;
  remove: Button | null;
}

/** 금액 확인 화면의 결제 수단 버튼. 누르면 금액을 확인하고 그 수단으로 결제를 시작한다. */
export interface PayChoice {
  method: PayMethod;
  label: string;
  button: Button;
}

export interface OrderTypeChoice {
  value: OrderType;
  label: string;
  selected: boolean;
  button: Button;
}

export type Content =
  | { kind: 'covered' }
  | { kind: 'pairing'; title: string; code: string; button: Button | null; hint: string | null }
  | { kind: 'browse'; categories: CategoryTab[]; items: ItemCard[]; pager: Pager | null }
  | { kind: 'item'; item: ItemDetail }
  | {
      kind: 'cart';
      lines: LineView[];
      emptyText: string | null;
      total: Money | null;
      amountChecking: boolean;
      amountCheckingText: string;
      pricingError: PricingErrorView | null;
      orderTypeTitle: string;
      orderTypes: OrderTypeChoice[];
      checkout: Button;
    }
  | { kind: 'confirmCart'; title: string; lines: LineView[]; yes: Button; back: Button }
  | {
      kind: 'confirmAmount';
      title: string;
      lines: LineView[];
      total: Money | null;
      amountChecking: boolean;
      amountCheckingText: string;
      pricingError: PricingErrorView | null;
      /** 가게가 지원하는 결제 수단마다 하나. 금액이 없으면 모두 비활성이다. */
      pay: PayChoice[];
      back: Button;
    }
  | { kind: 'paying'; text: string }
  | { kind: 'done'; title: string; orderNumberLabel: string; orderNumber: string | null; waitingText: string }
  | {
      kind: 'failed';
      title: string;
      reason: PaymentFailureReason;
      message: string;
      retry: Button;
      toMenu: Button;
    };

export interface Overlay {
  text: string;
  keepGoing: Button;
  end: Button;
}

export interface ShellView {
  layout: Layout;
  /** 큰 글씨(`senior`, `easy`)인지 보통인지. 모드 이름은 담지 않는다. */
  scale: 'large' | 'normal';
  /** 폰의 `lowVision`: 쪽 없는 목록형. */
  listStyle: boolean;
  /** 가게 이름. 가림과 연결 확인 대기에서는 `null`이다. */
  title: string | null;
  /** 세션 끝내기 버튼("처음으로", "그만"). 끝낼 수 있을 때만 있다. */
  header: Button | null;
  /** 폰의 화면 가리기 버튼. 키오스크 화면에는 없다. 누르면 setCover intent를 내보낸다. */
  cover: Button | null;
  content: Content;
  /** "담은 것", "말로 주문", "도와줘". 가림과 연결 확인 대기에서는 비어 있다. */
  footer: Button[];
  /** 시간 초과를 묻는 중. */
  overlay: Overlay | null;
  /** 도우미 물음. 없으면 `null`. */
  assistant: AssistantPanel | null;
}

export interface ShellInput {
  layout: Layout;
  state: SessionState;
  menu: Menu;
  paymentResult: PaymentResultMessage | null;
  labels?: Partial<Labels>;
  convertPrice?: (amount: number) => string | null;
  /** 어떤 콜백을 쓸 수 있는지. 없으면 그 버튼은 비활성이다. */
  available: { confirmPairing: boolean; end: boolean; voiceOrder: boolean; help: boolean; assistantChoice?: boolean };
  ui: LocalUi;
}

/** 한 쪽에 보이는 메뉴 개수. 설계서의 어르신 모드 예시(키오스크 6개, 폰 4개)를 모든 모드에 쓴다. */
export const PAGE_SIZE: Record<Layout, number> = { kiosk: 6, phone: 4 };

/** 포트가 계산한 금액이 지금 장바구니와 맞는지: 줄 번호의 집합이 같다. */
export function pricingMatches(cart: readonly CartLine[], pricing: PricedCart | null): pricing is PricedCart {
  if (pricing === null) return false;
  const cartIds = new Set(cart.map((line) => line.lineId));
  const pricedIds = new Set(pricing.lines.map((line) => line.lineId));
  return (
    cartIds.size === cart.length &&
    pricedIds.size === pricing.lines.length &&
    cartIds.size === pricedIds.size &&
    [...cartIds].every((id) => pricedIds.has(id))
  );
}

/** 사진 주소가 안전한 모양일 때만 쓴다: http(s) 주소, 같은 사이트의 경로, 이미지 데이터 주소. */
function safeImageUrl(url: string | undefined): string | null {
  if (url === undefined) return null;
  return /^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(url) ? url : null;
}

function copySelections(selections: Selections): Selections {
  return Object.fromEntries(Object.entries(selections).map(([key, ids]) => [key, [...ids]]));
}

function draftFor(ui: LocalUi, itemId: string): Draft {
  return ui.draft !== null && ui.draft.itemId === itemId
    ? ui.draft
    : { itemId, selections: {}, quantity: 1 };
}

/** 화면에만 있는 상태를 바꾼다. 새 값을 돌려주고 입력은 바꾸지 않는다. */
export function reduceLocal(ui: LocalUi, change: LocalChange): LocalUi {
  switch (change.kind) {
    case 'toggleCart':
      return { ...ui, showCart: !ui.showCart };
    case 'setPage':
      return { ...ui, page: Math.max(0, Math.trunc(change.page)) };
    case 'toggleOption': {
      const draft = draftFor(ui, change.itemId);
      const chosen = draft.selections[change.groupId] ?? [];
      let next: string[];
      if (chosen.includes(change.optionId)) next = chosen.filter((id) => id !== change.optionId);
      else if (change.max === 1) next = [change.optionId];
      else if (chosen.length < change.max) next = [...chosen, change.optionId];
      else next = chosen;
      return {
        ...ui,
        draft: { ...draft, selections: { ...copySelections(draft.selections), [change.groupId]: [...next] } },
      };
    }
    case 'setDraftQuantity': {
      const draft = draftFor(ui, change.itemId);
      return { ...ui, draft: { ...draft, selections: copySelections(draft.selections), quantity: Math.max(1, Math.trunc(change.quantity)) } };
    }
    case 'resetDraft':
      return { ...ui, draft: null };
  }
}

/** 고른 옵션 중 비어 있지 않은 그룹만 담은 선택. */
function compactSelections(selections: Selections, item: MenuItem): Selections {
  const out: Selections = {};
  for (const group of item.optionGroups) {
    const ids = selections[group.id] ?? [];
    if (ids.length > 0) out[group.id] = [...ids];
  }
  return out;
}

function groupSatisfied(group: OptionGroup, chosen: readonly string[]): boolean {
  return chosen.length >= group.min && chosen.length <= group.max;
}

/** 화면을 만든다. */
export function buildView(input: ShellInput): ShellView {
  const { layout, state, menu, paymentResult, ui, available } = input;
  // 금액은 키오스크가 포트로 계산해 세션 상태에 담아 보낸다. 화면은 보여 주기만 한다.
  const pricing = state.pricing;
  const labels = resolveLabels(input.labels);
  const currency = menu.store.currency;
  const lang = state.lang;

  const money = (amount: number): Money => ({
    amount,
    text: formatMoney(amount, currency, lang),
    converted: input.convertPrice === undefined ? null : input.convertPrice(amount),
  });

  const intentButton = (id: string, label: string, action: IntentAction, disabled = false): Button => ({
    id,
    label,
    command: disabled ? null : { type: 'intent', action },
    disabled,
  });
  const localButton = (id: string, label: string, change: LocalChange, disabled = false): Button => ({
    id,
    label,
    command: disabled ? null : { type: 'local', change },
    disabled,
  });
  const callbackButton = (id: string, label: string, name: CallbackName, usable: boolean): Button => ({
    id,
    label,
    command: usable ? { type: 'callback', name } : null,
    disabled: !usable,
  });

  const scale: ShellView['scale'] = state.mode === 'senior' || state.mode === 'easy' ? 'large' : 'normal';
  const listStyle = layout === 'phone' && state.mode === 'lowVision';
  const base = { layout, scale, listStyle };

  // 1. 연결 확인 대기: 코드만 그린다. 가림에서도 그린다(키오스크 앞 사람이 눌러야 하므로).
  if (state.pairing.status === 'pending') {
    return {
      ...base,
      title: null,
      header: null,
      cover: null,
      footer: [],
      overlay: null,
      assistant: null,
      content: {
        kind: 'pairing',
        title: labels.pairingTitle,
        code: state.pairing.code,
        button:
          layout === 'kiosk'
            ? callbackButton('pairing:confirm', labels.pairingButton, 'confirmPairing', available.confirmPairing)
            : null,
        hint: layout === 'phone' ? labels.pairingPhoneHint : null,
      },
    };
  }

  // 2. 가림: 아무것도 그리지 않는다.
  // 가림은 세션 상태(`cover`)가 정한다. 시각장애 모드는 처음부터 가리고, 폰의 `setCover`로 바꾼다.
  const covered = layout === 'kiosk' && state.cover;
  if (covered) {
    return {
      ...base,
      title: null,
      header: null,
      cover: null,
      footer: [],
      overlay: null,
      assistant: null,
      content: { kind: 'covered' },
    };
  }

  const stage = state.paymentStage;
  const navigateHere: IntentAction = {
    kind: 'navigate',
    screen: { categoryId: state.screen.categoryId, itemId: state.screen.itemId } satisfies ScreenPosition,
  };

  const findItem = (id: string): MenuItem | undefined => menu.items.find((item) => item.id === id);
  const pricingOk = pricingMatches(state.cart, pricing);
  const total = pricingOk ? money(pricing.total) : null;

  const lineView = (line: CartLine, withControls: boolean): LineView => {
    const item = findItem(line.itemId);
    const optionNames: string[] = [];
    for (const group of item?.optionGroups ?? []) {
      for (const optionId of line.selections[group.id] ?? []) {
        const option = group.options.find((candidate) => candidate.id === optionId);
        if (option !== undefined) optionNames.push(option.name);
      }
    }
    const priced = pricingOk ? pricing.lines.find((candidate) => candidate.lineId === line.lineId) : undefined;
    const set = (quantity: number): IntentAction => ({ kind: 'setQuantity', lineId: line.lineId, quantity });
    return {
      lineId: line.lineId,
      itemId: line.itemId,
      name: item === undefined ? line.itemId : itemName(item, state.lang),
      optionNames,
      quantity: line.quantity,
      amount: priced === undefined ? null : money(priced.amount),
      discount: priced === undefined || priced.discount === 0 ? null : money(priced.discount),
      minus: withControls ? intentButton(`line:${line.lineId}:minus`, '−', set(line.quantity - 1), line.quantity < 1) : null,
      plus: withControls
        ? intentButton(`line:${line.lineId}:plus`, '+', set(line.quantity + 1), line.quantity >= MAX_LINE_QUANTITY)
        : null,
      remove: withControls ? intentButton(`line:${line.lineId}:remove`, labels.remove, set(0)) : null,
    };
  };

  // 금액 계산 실패: 안내와 "다시 시도"(retryPricing). 장바구니가 있고 금액이 없을 때만. [설계서 보완]
  const pricingErrorView: PricingErrorView | null =
    state.pricingError && state.pricing === null && state.cart.length > 0
      ? { text: labels.pricingFailed, retry: intentButton('pricing:retry', labels.retryPricing, { kind: 'retryPricing' }) }
      : null;

  // 3. 결제 단계
  let content: Content;
  if (stage === 'confirmCart') {
    content = {
      kind: 'confirmCart',
      title: labels.confirmCartTitle,
      lines: state.cart.map((line) => lineView(line, false)),
      yes: intentButton('confirm:cart', labels.confirmCartYes, { kind: 'confirm', stage: 'cart' }),
      back: intentButton('confirm:back', labels.reselect, navigateHere),
    };
  } else if (stage === 'confirmAmount') {
    content = {
      kind: 'confirmAmount',
      title: labels.confirmAmountTitle,
      lines: state.cart.map((line) => lineView(line, false)),
      total,
      amountChecking: total === null && !state.pricingError,
      amountCheckingText: labels.amountChecking,
      pricingError: pricingErrorView,
      // 금액을 보지 않고 확인하게 하지 않는다. 가게가 지원하는 결제 수단마다 버튼을 둔다.
      // 폰이 없는 모드(`easy`)에는 폰 결제가 없다.
      pay: (['terminal', 'phone'] as const)
        .filter((method) =>
          method === 'terminal'
            ? menu.capabilities.includes('payAtTerminal')
            : menu.capabilities.includes('payOnPhone') && state.mode !== 'easy',
        )
        .map((method) => ({
          method,
          label: method === 'terminal' ? labels.payTerminal : labels.payPhone,
          button: intentButton(
            `confirm:amount:${method}`,
            method === 'terminal' ? labels.payTerminal : labels.payPhone,
            { kind: 'confirm', stage: 'amount', method },
            total === null,
          ),
        })),
      back: intentButton('confirm:back', labels.reselect, navigateHere),
    };
  } else if (stage === 'paying') {
    // 고른 결제 수단에 맞는 안내를 그린다(설계서: 카드 단말기는 "화면 아래 카드 단말기에 카드를 대세요").
    const text =
      state.paymentMethod === 'terminal'
        ? labels.payingTerminal
        : state.paymentMethod === 'phone'
          ? labels.payingPhone
          : labels.paying;
    content = { kind: 'paying', text };
  } else if (stage === 'done') {
    content = {
      kind: 'done',
      title: labels.successTitle,
      orderNumberLabel: labels.orderNumber,
      orderNumber: paymentResult !== null && paymentResult.success ? paymentResult.orderNumber : null,
      waitingText: labels.orderNumberWaiting,
    };
  } else if (stage === 'failed') {
    const reason: PaymentFailureReason =
      paymentResult !== null && !paymentResult.success ? paymentResult.reason : 'error';
    content = {
      kind: 'failed',
      title: labels.failureTitle,
      reason,
      message: labels.failureReasons[reason],
      retry: intentButton('failed:retry', labels.retry, { kind: 'checkout' }, state.cart.length === 0),
      toMenu: intentButton('failed:menu', labels.toMenu, navigateHere),
    };
  } else if (ui.showCart) {
    // 4. 결제 전: 장바구니
    const orderTypes: OrderTypeChoice[] = (['dineIn', 'takeout'] as const)
      .filter((value) => menu.capabilities.includes(value))
      .map((value) => ({
        value,
        label: value === 'dineIn' ? labels.dineIn : labels.takeout,
        selected: state.orderType === value,
        button: intentButton(`orderType:${value}`, value === 'dineIn' ? labels.dineIn : labels.takeout, {
          kind: 'setOrderType',
          orderType: value,
        }),
      }));
    content = {
      kind: 'cart',
      lines: state.cart.map((line) => lineView(line, true)),
      emptyText: state.cart.length === 0 ? labels.emptyCart : null,
      total,
      amountChecking: state.cart.length > 0 && total === null && !state.pricingError,
      amountCheckingText: labels.amountChecking,
      pricingError: pricingErrorView,
      orderTypeTitle: labels.orderTypeTitle,
      orderTypes,
      checkout: intentButton('cart:checkout', labels.checkout, { kind: 'checkout' }, state.cart.length === 0),
    };
  } else {
    const item = state.screen.itemId === null ? undefined : findItem(state.screen.itemId);
    if (item !== undefined) {
      // 5. 항목 화면
      const draft = draftFor(ui, item.id);
      const groups: GroupView[] = item.optionGroups.map((group) => {
        const chosen = draft.selections[group.id] ?? [];
        return {
          id: group.id,
          name: group.name,
          min: group.min,
          max: group.max,
          satisfied: groupSatisfied(group, chosen),
          options: group.options.map((option) => ({
            id: option.id,
            name: option.name,
            priceDelta: money(option.priceDelta),
            selected: chosen.includes(option.id),
            button: localButton(`option:${group.id}:${option.id}`, option.name, {
              kind: 'toggleOption',
              itemId: item.id,
              groupId: group.id,
              optionId: option.id,
              max: group.max,
            }),
          })),
        };
      });
      const canAdd = !item.soldOut && groups.every((group) => group.satisfied);
      content = {
        kind: 'item',
        item: {
          id: item.id,
          name: itemName(item, state.lang),
          description: itemDescription(item, state.lang),
          allergens: [...item.allergens],
          allergensLabel: labels.allergens,
          imageUrl: safeImageUrl(item.imageUrl),
          price: money(item.price),
          soldOut: item.soldOut,
          groups,
          quantity: draft.quantity,
          quantityDown: localButton(
            'draft:minus',
            '−',
            { kind: 'setDraftQuantity', itemId: item.id, quantity: draft.quantity - 1 },
            draft.quantity <= 1,
          ),
          quantityUp: localButton(
            'draft:plus',
            '+',
            { kind: 'setDraftQuantity', itemId: item.id, quantity: draft.quantity + 1 },
            draft.quantity >= MAX_LINE_QUANTITY,
          ),
          add: intentButton(
            'item:add',
            labels.add,
            {
              kind: 'addItem',
              itemId: item.id,
              selections: compactSelections(draft.selections, item),
              quantity: draft.quantity,
            },
            !canAdd,
          ),
          back: intentButton('item:back', labels.back, {
            kind: 'navigate',
            screen: { categoryId: item.category, itemId: null },
          }),
        },
      };
    } else {
      // 6. 메뉴 화면
      // [설계서 보완] 분류를 아직 고르지 않았으면 첫 번째 분류가 골라진 것으로 보고 그 분류만 보인다.
      const categoryId = state.screen.categoryId ?? menu.categories[0]?.id ?? null;
      const inCategory = menu.items.filter((candidate) => categoryId === null || candidate.category === categoryId);
      const size = PAGE_SIZE[layout];
      const pageCount = listStyle ? 1 : Math.max(1, Math.ceil(inCategory.length / size));
      const page = Math.min(Math.max(0, ui.page), pageCount - 1);
      const shown = listStyle ? inCategory : inCategory.slice(page * size, page * size + size);
      content = {
        kind: 'browse',
        categories: menu.categories.map((category) => ({
          id: category.id,
          name: category.name,
          selected: category.id === categoryId,
          button: intentButton(`tab:${category.id}`, category.name, {
            kind: 'navigate',
            screen: { categoryId: category.id, itemId: null },
          }),
        })),
        items: shown.map((candidate) => {
          const price = money(candidate.price);
          return {
            id: candidate.id,
            name: itemName(candidate, state.lang),
            price,
            soldOut: candidate.soldOut,
            imageUrl: safeImageUrl(candidate.imageUrl),
            accessibleName: [itemName(candidate, state.lang), price.text, candidate.soldOut ? labels.soldOut : null]
              .filter((part): part is string => part !== null)
              .join(', '),
            button: intentButton(
              `item:${candidate.id}`,
              itemName(candidate, state.lang),
              { kind: 'navigate', screen: { categoryId: candidate.category, itemId: candidate.id } },
              candidate.soldOut,
            ),
          };
        }),
        pager: listStyle
          ? null
          : {
              page,
              pageCount,
              prev: localButton('page:prev', labels.prevPage, { kind: 'setPage', page: page - 1 }, page <= 0),
              next: localButton('page:next', labels.nextPage, { kind: 'setPage', page: page + 1 }, page >= pageCount - 1),
            },
      };
    }
  }

  const inPayment = stage === 'confirmCart' || stage === 'confirmAmount' || stage === 'paying';
  const footer: Button[] = [
    localButton('footer:cart', labels.cart, { kind: 'toggleCart' }, inPayment),
    callbackButton('footer:voice', labels.voiceOrder, 'voiceOrder', available.voiceOrder),
    callbackButton('footer:help', labels.help, 'help', available.help),
  ];

  const overlay: Overlay | null =
    state.idlePrompt === null
      ? null
      : {
          text: labels.idlePrompt,
          // 어느 intent든 오면 답이라는 세션의 규칙에 따라, 현재 위치로 다시 이동하는 intent를 답으로 쓴다.
          keepGoing: intentButton('idle:keep', labels.idleContinue, navigateHere),
          end: callbackButton('idle:end', labels.idleEnd, 'end', available.end),
        };

  // 도우미 물음: 보기 이름은 메뉴에서 찾는다(번역된 메뉴면 번역된 이름). 폰에서만 누를 수 있다.
  const prompt = state.assistantPrompt;
  const assistant: AssistantPanel | null =
    prompt === null
      ? null
      : {
          kind: prompt.kind,
          text: prompt.text,
          choices: prompt.choiceIds.map((id) => {
            // 후보는 항목 이름(세션 언어), 되물음은 물음의 항목·그룹에 있는 옵션 이름.
            const askedGroup =
              prompt.kind === 'ask'
                ? findItem(prompt.base.itemId ?? '')?.optionGroups.find((group) => group.id === prompt.base.groupId)
                : undefined;
            const found = prompt.kind === 'choices' ? findItem(id) : undefined;
            const name =
              prompt.kind === 'choices'
                ? found === undefined
                  ? undefined
                  : itemName(found, state.lang)
                : askedGroup?.options.find((option) => option.id === id)?.name;
            // [설계서 보완] 두 화면 모두 보기를 누를 수 있다(호출한 쪽이 onAssistantChoice를 줄 때). 키오스크는 addItem으로 담는다.
            const usable = available.assistantChoice === true;
            return {
              id,
              name: name ?? id,
              button: { id: `assistant:${id}`, label: name ?? id, command: usable ? { type: 'choice', id } : null, disabled: !usable },
            };
          }),
        };

  return {
    ...base,
    assistant,
    title: menu.store.name,
    header: available.end
      ? callbackButton('header:end', layout === 'kiosk' ? labels.endKiosk : labels.endPhone, 'end', true)
      : null,
    // 키오스크 화면을 가리거나 다시 보이게 하는 버튼은 폰에만 있다(키오스크 화면에서는 바꿀 수 없다).
    cover:
      layout === 'phone'
        ? intentButton('header:cover', state.cover ? labels.coverOff : labels.coverOn, {
            kind: 'setCover',
            on: !state.cover,
          })
        : null,
    content,
    footer,
    overlay,
  };
}
