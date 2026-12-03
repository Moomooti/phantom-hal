import type {
  AssistantPrompt,
  CartLine,
  IntentAction,
  Menu,
  MenuChange,
  MenuItem,
  PayMethod,
  PricedCart,
  ScreenPosition,
  Selections,
  SessionState,
} from '@phantom-hal/protocol';
import { ASSISTANT_PROMPT_CHOICES_MAX, ASSISTANT_PROMPT_TEXT_MAX, MAX_LINE_QUANTITY } from '@phantom-hal/protocol';
import type { DiscardReason } from './types';

/**
 * 도우미 물음이 올바른지. 글은 1~200자, 보기는 1~10개이고 중복이 없다.
 * `choices`의 보기는 품절이 아닌 메뉴 항목 id, `ask`의 보기는 메뉴의 어느 항목·그룹에든 있는 옵션 id다
 * (옵션 id는 그룹 안에서만 유일하므로 그룹까지는 알 수 없다). [설계서 보완]
 */
export function assistantPromptValid(menu: Menu, prompt: AssistantPrompt): boolean {
  if (prompt.kind !== 'ask' && prompt.kind !== 'choices') return false;
  if (typeof prompt.text !== 'string' || prompt.text.trim() === '' || prompt.text.length > ASSISTANT_PROMPT_TEXT_MAX) {
    return false;
  }
  const ids = prompt.choiceIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > ASSISTANT_PROMPT_CHOICES_MAX) return false;
  if (ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) return false;
  const base = prompt.base;
  if (typeof base !== 'object' || base === null) return false;
  if (!isInteger(base.quantity) || base.quantity < 1 || base.quantity > MAX_LINE_QUANTITY) return false;
  if (typeof base.selections !== 'object' || base.selections === null) return false;
  const entries = Object.entries(base.selections);
  if (entries.some(([, optionIds]) => !Array.isArray(optionIds) || new Set(optionIds).size !== optionIds.length)) return false;
  if (prompt.kind === 'choices') {
    if (base.itemId !== null || base.groupId !== null) return false;
    const items = ids.map((id) => menu.items.find((item) => item.id === id && !item.soldOut));
    if (items.some((item) => item === undefined)) return false;
    // 선택은 후보 중 어느 항목에든 있는 그룹·옵션이어야 한다.
    return entries.every(([groupId, optionIds]) =>
      optionIds.every((optionId) =>
        items.some((item) =>
          item!.optionGroups.some((group) => group.id === groupId && group.options.some((option) => option.id === optionId)),
        ),
      ),
    );
  }
  // ask: 담으려는 항목과 묻는 그룹이 메뉴에 있고, 보기는 그 그룹의 옵션이며, 고른 옵션은 그 항목의 다른 그룹 것이다.
  if (base.itemId === null || base.groupId === null) return false;
  const item = findItem(menu, base.itemId);
  if (item === undefined || item.soldOut) return false;
  const asked = item.optionGroups.find((group) => group.id === base.groupId);
  if (asked === undefined || !ids.every((id) => asked.options.some((option) => option.id === id))) return false;
  return entries.every(([groupId, optionIds]) => {
    if (groupId === base.groupId) return false;
    const group = item.optionGroups.find((candidate) => candidate.id === groupId);
    return (
      group !== undefined &&
      optionIds.length <= group.max &&
      optionIds.every((optionId) => group.options.some((option) => option.id === optionId))
    );
  });
}

/**
 * [설계서 보완] 키오스크 화면에서 도우미 물음의 보기를 골랐을 때 담을 `addItem`. 새 intent는 없다.
 * - `choices`: 고른 항목 + 물음의 선택(그 항목에 있는 것만) + 수량.
 * - `ask`: 물음의 항목 + 물음의 선택 + 묻는 그룹에 고른 옵션 + 수량.
 * 그대로 담을 수 없으면(필수 옵션이 아직 모자람, 품절, 없는 보기) `null`이다. 호출한 쪽은 항목 화면으로 보낸다.
 */
export function addItemFromChoice(
  menu: Menu,
  prompt: AssistantPrompt,
  choiceId: string,
): Extract<IntentAction, { kind: 'addItem' }> | null {
  if (!prompt.choiceIds.includes(choiceId)) return null;
  const itemId = prompt.kind === 'choices' ? choiceId : prompt.base.itemId;
  const item = itemId === null ? undefined : findItem(menu, itemId);
  if (item === undefined || item.soldOut) return null;
  const selections: Selections = {};
  for (const group of item.optionGroups) {
    const known = new Set(group.options.map((option) => option.id));
    const chosen =
      prompt.kind === 'ask' && group.id === prompt.base.groupId ? [choiceId] : (prompt.base.selections[group.id] ?? []);
    const kept = chosen.filter((id) => known.has(id));
    if (kept.length > 0) selections[group.id] = [...kept];
  }
  const action = { kind: 'addItem' as const, itemId: item.id, selections, quantity: prompt.base.quantity };
  return selectionsValid(item, selections) && isInteger(action.quantity) && action.quantity >= 1 ? action : null;
}

/** [설계서 보완] 그대로 담을 수 없을 때 보낼 항목 화면의 위치. `choices`는 고른 항목, `ask`는 물음의 항목. */
export function itemScreenForChoice(menu: Menu, prompt: AssistantPrompt, choiceId: string): ScreenPosition | null {
  if (!prompt.choiceIds.includes(choiceId)) return null;
  const itemId = prompt.kind === 'choices' ? choiceId : prompt.base.itemId;
  const item = itemId === null ? undefined : findItem(menu, itemId);
  return item === undefined ? null : { categoryId: item.category, itemId: item.id };
}

/** intent 하나를 상태에 적용한 결과. 버전, 시간 초과 표시, 연결 확인은 여기서 다루지 않는다. */
export type Judgement =
  | { ok: true; state: SessionState; nextLineNumber: number; enteredPaying: boolean }
  | { ok: false; reason: DiscardReason };

/**
 * 결제 수단은 결제 중, 완료, 실패일 때만 값이 있다. 그 밖의 단계로 가면(재시도, 장바구니 변경, 화면 이동 등)
 * 고른 수단을 지운다.
 */
function normalize(state: SessionState): SessionState {
  const stage = state.paymentStage;
  const keeps = stage === 'paying' || stage === 'done' || stage === 'failed';
  return !keeps && state.paymentMethod !== null ? { ...state, paymentMethod: null } : state;
}

const accept = (state: SessionState, nextLineNumber: number, enteredPaying = false): Judgement => ({
  ok: true,
  state: normalize(state),
  nextLineNumber,
  enteredPaying,
});

const reject = (reason: DiscardReason): Judgement => ({ ok: false, reason });

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function findItem(menu: Menu, itemId: string): MenuItem | undefined {
  return menu.items.find((item) => item.id === itemId);
}

function cloneSelections(selections: Selections): Selections {
  return Object.fromEntries(Object.entries(selections).map(([key, ids]) => [key, [...ids]]));
}

/** 옵션 id 목록이 한 옵션 그룹의 규칙(없는 옵션 없음, 중복 없음, min~max개)을 지키는지. */
function optionIdsValid(group: MenuItem['optionGroups'][number], optionIds: unknown): boolean {
  if (!Array.isArray(optionIds)) return false;
  if (optionIds.some((id) => typeof id !== 'string')) return false;
  if (new Set(optionIds).size !== optionIds.length) return false;
  const known = new Set(group.options.map((option) => option.id));
  if (optionIds.some((id) => !known.has(id))) return false;
  return optionIds.length >= group.min && optionIds.length <= group.max;
}

/** 담기 선택이 항목의 옵션 그룹과 맞는지. 모든 그룹을 검사하고, 없는 그룹이 섞여 있으면 틀린 것이다. */
function selectionsValid(item: MenuItem, selections: Selections): boolean {
  if (selections === null || typeof selections !== 'object') return false;
  const groupIds = new Set(item.optionGroups.map((group) => group.id));
  if (Object.keys(selections).some((key) => !groupIds.has(key))) return false;
  return item.optionGroups.every((group) => optionIdsValid(group, selections[group.id] ?? []));
}

function screenValid(menu: Menu, screen: ScreenPosition): boolean {
  const categoryOk =
    screen.categoryId === null || menu.categories.some((category) => category.id === screen.categoryId);
  const itemOk = screen.itemId === null || menu.items.some((item) => item.id === screen.itemId);
  return categoryOk && itemOk;
}

/** 이 결제 수단을 쓸 수 있는지: 가게가 지원하고(메뉴의 `capabilities`), 폰 결제는 폰이 연결돼 있어야 한다. */
function payMethodUsable(method: PayMethod, menu: Menu, phoneConnected: boolean): boolean {
  if (method === 'phone') return menu.capabilities.includes('payOnPhone') && phoneConnected;
  if (method === 'terminal') return menu.capabilities.includes('payAtTerminal');
  return false;
}

/** 포트가 계산한 금액이 장바구니와 맞는지: 줄 번호의 집합이 같다. */
export function pricingMatchesCart(cart: readonly CartLine[], pricing: PricedCart): boolean {
  const cartIds = new Set(cart.map((line) => line.lineId));
  const pricedIds = new Set(pricing.lines.map((line) => line.lineId));
  return (
    cartIds.size === cart.length &&
    pricedIds.size === pricing.lines.length &&
    cartIds.size === pricedIds.size &&
    [...cartIds].every((id) => pricedIds.has(id))
  );
}

/**
 * 장바구니나 주문 방식이 바뀐 뒤의 상태. 금액(`pricing`)은 지금 장바구니의 것이 아니게 되므로 지운다(키오스크가
 * 포트로 다시 계산해 담는다). 이미 확인한 장바구니가 바뀌면 확인이 무효이므로 `confirmCart`로 돌아간다.
 * 확인 단계(`confirmCart`, `confirmAmount`)에서 장바구니가 비면 결제 전 단계(`null`)로 돌아간다.
 * 그래서 확인 단계에는 항상 비어 있지 않은 장바구니가 있다.
 */
export function afterCartChange(state: SessionState): SessionState {
  // 다시 계산을 시작하므로 금액과 계산 실패 표시를 지운다.
  const cleared =
    state.pricing === null && !state.pricingError ? state : { ...state, pricing: null, pricingError: false };
  const stage = cleared.paymentStage;
  if (stage === 'confirmCart' || stage === 'confirmAmount') {
    const nextStage = cleared.cart.length === 0 ? null : 'confirmCart';
    return nextStage === stage ? cleared : { ...cleared, paymentStage: nextStage };
  }
  return cleared;
}

/**
 * intent 하나를 상태에 적용한다. 받아들이지 않으면 이유를 돌려주고 상태를 바꾸지 않는다.
 *
 * `phoneConnected`는 폰이 지금 연결돼 있는지다. 폰 결제(`phone`)를 고를 수 있는지 정하는 데 쓴다.
 * `setCover`가 폰에서 왔는지는 호출한 쪽(`receiveIntent`)이 먼저 확인한다.
 *
 * 결제 단계별로 받는 intent가 다르다.
 * - `null`(결제 전): 모든 intent를 받는다. `confirm`은 단계가 맞지 않아 버린다.
 * - `confirmCart`, `confirmAmount`: 장바구니를 바꾸면 `confirmCart`로 돌아가고, `navigate`는 결제 전 단계로
 *   돌아간다. `confirm`은 단계가 맞을 때만 다음 단계로 넘긴다. 금액 확인은 금액(`pricing`)이 있고 결제 수단을 쓸 수 있을
 *   때만 받는다. `checkout`은 버린다.
 * - `paying`: 장바구니를 바꾸는 intent와 `navigate`를 버린다(`paymentInProgress`).
 * - `failed`: `navigate`(결제 전 단계로 돌아간다)와 `checkout`(재시도: `confirmAmount`로 돌아가 금액을 다시
 *   확인한다. 장바구니가 비어 있으면 버린다)만 받는다. 나머지는 버린다(결정 G).
 * - `done`: 모두 버린다.
 * - `setCover`는 어느 단계에서든 받는다(화면 가림 설정이다).
 */
export function applyAction(
  state: SessionState,
  menu: Menu,
  nextLineNumber: number,
  action: IntentAction,
  phoneConnected: boolean,
): Judgement {
  if (action.kind === 'setCover') return accept({ ...state, cover: action.on }, nextLineNumber);

  const stage = state.paymentStage;

  // 도우미 물음은 결제 전 단계에서만 보인다. 지우기(null)는 어느 단계에서든 받는다. 폰에서 왔는지는 receiveIntent가 본다.
  if (action.kind === 'setAssistantPrompt') {
    if (action.prompt === null) return accept({ ...state, assistantPrompt: null }, nextLineNumber);
    if (stage !== null) return reject('stageMismatch');
    if (!assistantPromptValid(menu, action.prompt)) return reject('invalid');
    return accept(
      {
        ...state,
        assistantPrompt: {
          kind: action.prompt.kind,
          text: action.prompt.text,
          choiceIds: [...action.prompt.choiceIds],
          base: {
            itemId: action.prompt.base.itemId,
            groupId: action.prompt.base.groupId,
            selections: cloneSelections(action.prompt.base.selections),
            quantity: action.prompt.base.quantity,
          },
        },
      },
      nextLineNumber,
    );
  }

  // 금액 계산 다시 시도: 계산이 실패했고 금액이 없으며 장바구니가 비어 있지 않을 때만. 결제 중·끝난 뒤에는 받지 않는다.
  if (action.kind === 'retryPricing') {
    if (stage === 'paying' || stage === 'done') return reject('stageMismatch');
    if (!state.pricingError || state.pricing !== null || state.cart.length === 0) return reject('invalid');
    return accept({ ...state, pricingError: false }, nextLineNumber);
  }
  const changesCart =
    action.kind === 'addItem' ||
    action.kind === 'changeOption' ||
    action.kind === 'setQuantity' ||
    action.kind === 'setOrderType';

  if (stage === 'done') return reject('stageMismatch');
  if (stage === 'paying' && (changesCart || action.kind === 'navigate')) return reject('paymentInProgress');
  if (stage === 'failed' && action.kind !== 'navigate' && action.kind !== 'checkout') {
    return reject('stageMismatch');
  }

  switch (action.kind) {
    case 'navigate': {
      if (!screenValid(menu, action.screen)) return reject('invalid');
      const leavesPayment = stage === 'confirmCart' || stage === 'confirmAmount' || stage === 'failed';
      return accept(
        {
          ...state,
          screen: { categoryId: action.screen.categoryId, itemId: action.screen.itemId },
          paymentStage: leavesPayment ? null : stage,
        },
        nextLineNumber,
      );
    }

    case 'addItem': {
      const item = findItem(menu, action.itemId);
      if (item === undefined || item.soldOut) return reject('invalid');
      if (!isInteger(action.quantity) || action.quantity < 1 || action.quantity > MAX_LINE_QUANTITY) {
        return reject('invalid');
      }
      if (!selectionsValid(item, action.selections)) return reject('invalid');
      const line: CartLine = {
        lineId: `line-${nextLineNumber}`,
        itemId: item.id,
        selections: cloneSelections(action.selections),
        quantity: action.quantity,
      };
      return accept(afterCartChange({ ...state, cart: [...state.cart, line] }), nextLineNumber + 1);
    }

    case 'changeOption': {
      const line = state.cart.find((candidate) => candidate.lineId === action.lineId);
      if (line === undefined) return reject('invalid');
      const item = findItem(menu, line.itemId);
      const group = item?.optionGroups.find((candidate) => candidate.id === action.groupId);
      if (group === undefined || !optionIdsValid(group, action.optionIds)) return reject('invalid');
      const changed: CartLine = {
        ...line,
        selections: { ...cloneSelections(line.selections), [group.id]: [...action.optionIds] },
      };
      const cart = state.cart.map((candidate) => (candidate === line ? changed : candidate));
      return accept(afterCartChange({ ...state, cart }), nextLineNumber);
    }

    case 'setQuantity': {
      const line = state.cart.find((candidate) => candidate.lineId === action.lineId);
      if (line === undefined) return reject('invalid');
      if (!isInteger(action.quantity) || action.quantity < 0 || action.quantity > MAX_LINE_QUANTITY) {
        return reject('invalid');
      }
      const cart =
        action.quantity === 0
          ? state.cart.filter((candidate) => candidate !== line)
          : state.cart.map((candidate) =>
              candidate === line ? { ...line, quantity: action.quantity } : candidate,
            );
      return accept(afterCartChange({ ...state, cart }), nextLineNumber);
    }

    case 'setOrderType': {
      if (!menu.capabilities.includes(action.orderType)) return reject('invalid');
      return accept(afterCartChange({ ...state, orderType: action.orderType }), nextLineNumber);
    }

    case 'confirm': {
      if (action.stage === 'cart') {
        return stage === 'confirmCart'
          ? accept({ ...state, paymentStage: 'confirmAmount' }, nextLineNumber)
          : reject('stageMismatch');
      }
      if (stage !== 'confirmAmount') return reject('stageMismatch');
      // 금액을 보지 않고 확인하게 하지 않는다. 쓸 수 없는 결제 수단도 받지 않는다.
      if (state.pricing === null || !payMethodUsable(action.method, menu, phoneConnected)) return reject('invalid');
      return accept({ ...state, paymentStage: 'paying', paymentMethod: action.method }, nextLineNumber, true);
    }

    case 'checkout': {
      // 결제에 실패한 뒤의 `checkout`은 재시도다. 장바구니 확인은 유지하고 금액 확인으로 돌아가 다시 확인한다.
      if (stage === 'failed') {
        if (state.cart.length === 0) return reject('invalid');
        return accept({ ...state, paymentStage: 'confirmAmount' }, nextLineNumber);
      }
      if (stage !== null) return reject('stageMismatch');
      if (state.cart.length === 0) return reject('invalid');
      // 결제 단계로 넘어가면 도우미 물음은 지운다(결제 전 단계에서만 보인다).
      return accept({ ...state, paymentStage: 'confirmCart', assistantPrompt: null }, nextLineNumber);
    }
  }
}

/** 메뉴의 품절·가격 변경을 메뉴에 반영한 새 메뉴. */
export function updateMenu(menu: Menu, changes: readonly MenuChange[]): Menu {
  return {
    ...menu,
    items: menu.items.map((item) => {
      let next = item;
      for (const change of changes) {
        if (change.itemId !== item.id) continue;
        next =
          change.kind === 'soldOut'
            ? { ...next, soldOut: change.soldOut }
            : { ...next, price: change.price };
      }
      return next;
    }),
  };
}

/**
 * 메뉴의 품절·가격 변경을 메뉴와 상태에 반영한다.
 * - 품절이 되면 장바구니에서 그 항목의 줄을 뺀다.
 * - 장바구니에 있는 항목의 가격이 바뀌면 금액은 포트가 다시 계산한다. 그래서 금액(`pricing`)을 지운다.
 * - 이미 확인한 장바구니가 바뀌었으면(줄을 뺐거나 가격이 바뀐 항목이 있으면) `confirmCart`로 돌아간다.
 * - 결제 중(`paying`)이거나 끝난(`done`) 뒤에는 장바구니, 금액, 결제 단계를 건드리지 않는다.
 * `affected`는 장바구니의 금액에 영향을 주었는지(다시 계산해야 하는지)다.
 */
export function applyMenuChanges(
  state: SessionState,
  menu: Menu,
  changes: MenuChange[],
): { state: SessionState; menu: Menu; affected: boolean } {
  const nextMenu = updateMenu(menu, changes);

  const stage = state.paymentStage;
  if (stage === 'paying' || stage === 'done') return { state, menu: nextMenu, affected: false };

  const soldOutIds = new Set(
    changes.flatMap((change) => (change.kind === 'soldOut' && change.soldOut ? [change.itemId] : [])),
  );
  const cart =
    soldOutIds.size === 0 ? state.cart : state.cart.filter((line) => !soldOutIds.has(line.itemId));
  const removed = cart.length !== state.cart.length;
  const priceChanged = changes.some(
    (change) => change.kind === 'price' && cart.some((line) => line.itemId === change.itemId),
  );

  if (!removed && !priceChanged) return { state, menu: nextMenu, affected: false };

  const base: SessionState = { ...state, cart: removed ? cart : state.cart, pricing: null, pricingError: false };
  if (stage === 'confirmCart' || stage === 'confirmAmount') {
    // 확인한 내용이 바뀌었으니 장바구니 확인부터 다시 한다. 장바구니가 비면 결제 전으로 돌아간다.
    const next: SessionState = { ...base, paymentStage: cart.length === 0 ? null : 'confirmCart' };
    return { state: normalize(next), menu: nextMenu, affected: true };
  }
  return { state: normalize(base), menu: nextMenu, affected: true };
}
