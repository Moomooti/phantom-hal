import type { IntentAction, SessionMessage, SessionState } from '@phantom-hal/protocol';

/**
 * 네트워크로 받은 값이 세션 층 메시지 7개 중 하나의 "모양"을 갖췄는지 검사한다.
 * 중계 서버가 쓴다(상태 없이 모양만 보고 전달한다). 키오스크도 받자마자 같은 검사를 한 뒤
 * 값이 올바른지(없는 항목, 틀린 수량 등)는 `receiveIntent`가 마지막으로 검증한다.
 *
 * - 정해진 필드만 허용한다. 모르는 필드가 있으면 거부한다(화면에 뜰 수 있는 개인정보가 섞이지 않게).
 * - 모양이 맞으면 받은 값을 그대로 돌려주고, 아니면 `null`이다. 예외를 던지지 않는다.
 */
export function parseSessionMessage(value: unknown): SessionMessage | null {
  return isSessionMessage(value) ? value : null;
}

type Dict = Record<string, unknown>;

const MODES = ['senior', 'lowVision', 'traveler', 'easy'];
const CAPABILITIES = ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'];
const ORDER_TYPES = ['dineIn', 'takeout'];
const STAGES = ['confirmCart', 'confirmAmount', 'paying', 'done', 'failed'];
const PAY_METHODS = ['phone', 'terminal'];
const FAILURE_REASONS = ['declined', 'cancelled', 'timeout', 'error'];
const END_REASONS = ['completed', 'cancelled', 'timeout', 'busy', 'expired'];

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 객체의 키가 모두 허용 목록 안에 있고, 필수 키가 모두 있는지. */
function keysOk(value: Dict, required: string[], optional: string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return (
    Object.keys(value).every((key) => allowed.has(key)) && required.every((key) => key in value)
  );
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isOneOf = (list: string[]) => (value: unknown): boolean => isString(value) && list.includes(value);
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString);
const isNullOrString = (value: unknown): boolean => value === null || isString(value);

function isScreen(value: unknown): boolean {
  return (
    isDict(value) &&
    keysOk(value, ['categoryId', 'itemId']) &&
    isNullOrString(value.categoryId) &&
    isNullOrString(value.itemId)
  );
}

function isSelections(value: unknown): boolean {
  return isDict(value) && Object.values(value).every(isStringArray);
}

function isCartLine(value: unknown): boolean {
  return (
    isDict(value) &&
    keysOk(value, ['lineId', 'itemId', 'selections', 'quantity']) &&
    isString(value.lineId) &&
    isString(value.itemId) &&
    isSelections(value.selections) &&
    isNum(value.quantity)
  );
}

function isPairing(value: unknown): boolean {
  if (!isDict(value)) return false;
  if (value.status === 'confirmed') return keysOk(value, ['status']);
  return (
    value.status === 'pending' &&
    keysOk(value, ['status', 'code']) &&
    isString(value.code) &&
    /^\d{4}$/.test(value.code)
  );
}

function isIdlePrompt(value: unknown): boolean {
  return value === null || (isDict(value) && keysOk(value, ['deadlineAt']) && isNum(value.deadlineAt));
}

function isPricing(value: unknown): boolean {
  return (
    value === null ||
    (isDict(value) &&
      keysOk(value, ['lines', 'total']) &&
      isNum(value.total) &&
      Array.isArray(value.lines) &&
      value.lines.every(
        (line) =>
          isDict(line) &&
          keysOk(line, ['lineId', 'amount', 'discount']) &&
          isString(line.lineId) &&
          isNum(line.amount) &&
          isNum(line.discount),
      ))
  );
}

function isAssistantPrompt(value: unknown): boolean {
  return (
    isDict(value) &&
    keysOk(value, ['kind', 'text', 'choiceIds', 'base']) &&
    (value.kind === 'ask' || value.kind === 'choices') &&
    isString(value.text) &&
    isStringArray(value.choiceIds) &&
    isDict(value.base) &&
    keysOk(value.base, ['itemId', 'groupId', 'selections', 'quantity']) &&
    (value.base.itemId === null || isString(value.base.itemId)) &&
    (value.base.groupId === null || isString(value.base.groupId)) &&
    isSelections(value.base.selections) &&
    isInt(value.base.quantity)
  );
}

function isSessionState(value: unknown): value is SessionState {
  return (
    isDict(value) &&
    keysOk(value, [
      'version',
      'screen',
      'cart',
      'orderType',
      'mode',
      'lang',
      'paymentStage',
      'pairing',
      'idlePrompt',
      'pricing',
      'paymentMethod',
      'cover',
      'pricingError',
      'assistantPrompt',
      'menuVersion',
    ]) &&
    isInt(value.version) &&
    isScreen(value.screen) &&
    Array.isArray(value.cart) &&
    value.cart.every(isCartLine) &&
    isOneOf(ORDER_TYPES)(value.orderType) &&
    isOneOf(MODES)(value.mode) &&
    isString(value.lang) &&
    (value.paymentStage === null || isOneOf(STAGES)(value.paymentStage)) &&
    isPairing(value.pairing) &&
    isIdlePrompt(value.idlePrompt) &&
    isPricing(value.pricing) &&
    (value.paymentMethod === null || isOneOf(PAY_METHODS)(value.paymentMethod)) &&
    typeof value.cover === 'boolean' &&
    typeof value.pricingError === 'boolean' &&
    (value.assistantPrompt === null || isAssistantPrompt(value.assistantPrompt)) &&
    isInt(value.menuVersion) &&
    value.menuVersion >= 0
  );
}

function isOptionGroup(value: unknown): boolean {
  return (
    isDict(value) &&
    keysOk(value, ['id', 'name', 'min', 'max', 'options']) &&
    isString(value.id) &&
    isString(value.name) &&
    isNum(value.min) &&
    isNum(value.max) &&
    Array.isArray(value.options) &&
    value.options.every(
      (option) =>
        isDict(option) &&
        keysOk(option, ['id', 'name', 'priceDelta']) &&
        isString(option.id) &&
        isString(option.name) &&
        isNum(option.priceDelta),
    )
  );
}

/** [설계서 보완] 언어별 이름·설명: 언어 → `{ name?, description? }`(문자열). */
function isItemI18n(value: unknown): boolean {
  return (
    isDict(value) &&
    Object.values(value).every(
      (text) =>
        isDict(text) &&
        keysOk(text, [], ['name', 'description']) &&
        (text.name === undefined || isString(text.name)) &&
        (text.description === undefined || isString(text.description)),
    )
  );
}

function isMenuItem(value: unknown): boolean {
  return (
    isDict(value) &&
    keysOk(
      value,
      ['id', 'category', 'name', 'description', 'price', 'allergens', 'soldOut', 'optionGroups'],
      ['imageUrl', 'i18n'],
    ) &&
    (value.i18n === undefined || isItemI18n(value.i18n)) &&
    isString(value.id) &&
    isString(value.category) &&
    isString(value.name) &&
    isString(value.description) &&
    (value.imageUrl === undefined || isString(value.imageUrl)) &&
    isNum(value.price) &&
    isStringArray(value.allergens) &&
    typeof value.soldOut === 'boolean' &&
    Array.isArray(value.optionGroups) &&
    value.optionGroups.every(isOptionGroup)
  );
}

/** 표준 메뉴의 모양. 값이 규칙(id 중복, 가격 0 이상 등)을 지키는지는 protocol의 `validateMenu`가 본다. */
function isMenu(value: unknown): boolean {
  return (
    isDict(value) &&
    keysOk(value, ['store', 'capabilities', 'categories', 'items']) &&
    isDict(value.store) &&
    keysOk(value.store, ['name', 'currency', 'lang']) &&
    isString(value.store.name) &&
    isString(value.store.currency) &&
    isString(value.store.lang) &&
    Array.isArray(value.capabilities) &&
    value.capabilities.every(isOneOf(CAPABILITIES)) &&
    Array.isArray(value.categories) &&
    value.categories.every(
      (category) =>
        isDict(category) && keysOk(category, ['id', 'name']) && isString(category.id) && isString(category.name),
    ) &&
    Array.isArray(value.items) &&
    value.items.every(isMenuItem)
  );
}

function isIntentAction(value: unknown): value is IntentAction {
  if (!isDict(value)) return false;
  switch (value.kind) {
    case 'navigate':
      return keysOk(value, ['kind', 'screen']) && isScreen(value.screen);
    case 'addItem':
      return (
        keysOk(value, ['kind', 'itemId', 'selections', 'quantity']) &&
        isString(value.itemId) &&
        isSelections(value.selections) &&
        isNum(value.quantity)
      );
    case 'changeOption':
      return (
        keysOk(value, ['kind', 'lineId', 'groupId', 'optionIds']) &&
        isString(value.lineId) &&
        isString(value.groupId) &&
        isStringArray(value.optionIds)
      );
    case 'setQuantity':
      return keysOk(value, ['kind', 'lineId', 'quantity']) && isString(value.lineId) && isNum(value.quantity);
    case 'setOrderType':
      return keysOk(value, ['kind', 'orderType']) && isOneOf(ORDER_TYPES)(value.orderType);
    case 'setCover':
      return keysOk(value, ['kind', 'on']) && typeof value.on === 'boolean';
    case 'confirm':
      if (value.stage === 'cart') return keysOk(value, ['kind', 'stage']);
      return (
        value.stage === 'amount' &&
        keysOk(value, ['kind', 'stage', 'method']) &&
        isOneOf(PAY_METHODS)(value.method)
      );
    case 'setAssistantPrompt':
      return keysOk(value, ['kind', 'prompt']) && (value.prompt === null || isAssistantPrompt(value.prompt));
    case 'retryPricing':
    case 'checkout':
      return keysOk(value, ['kind']);
    default:
      return false;
  }
}

function isMenuChange(value: unknown): boolean {
  if (!isDict(value)) return false;
  if (value.kind === 'soldOut') {
    return keysOk(value, ['kind', 'itemId', 'soldOut']) && isString(value.itemId) && typeof value.soldOut === 'boolean';
  }
  if (value.kind === 'price') {
    return keysOk(value, ['kind', 'itemId', 'price']) && isString(value.itemId) && isNum(value.price);
  }
  return false;
}

function isSessionMessage(value: unknown): value is SessionMessage {
  if (!isDict(value)) return false;
  switch (value.type) {
    case 'join':
      return (
        keysOk(value, ['type', 'kioskId', 'mode', 'lang'], ['lastVersion', 'reconnectToken', 'qrCode']) &&
        isString(value.kioskId) &&
        isOneOf(MODES)(value.mode) &&
        isString(value.lang) &&
        (value.lastVersion === undefined || isInt(value.lastVersion)) &&
        (value.reconnectToken === undefined || isString(value.reconnectToken)) &&
        (value.qrCode === undefined || isString(value.qrCode))
      );
    case 'welcome':
      return (
        keysOk(value, ['type', 'storeName', 'capabilities', 'menu', 'state', 'reconnectToken']) &&
        isString(value.storeName) &&
        Array.isArray(value.capabilities) &&
        value.capabilities.every(isOneOf(CAPABILITIES)) &&
        isMenu(value.menu) &&
        isSessionState(value.state) &&
        isString(value.reconnectToken)
      );
    case 'intent':
      return keysOk(value, ['type', 'baseVersion', 'action']) && isInt(value.baseVersion) && isIntentAction(value.action);
    case 'state':
      return keysOk(value, ['type', 'state']) && isSessionState(value.state);
    case 'menuChanged':
      return (
        keysOk(value, ['type', 'menuVersion', 'changes']) &&
        isInt(value.menuVersion) &&
        Array.isArray(value.changes) &&
        value.changes.every(isMenuChange)
      );
    case 'paymentResult':
      if (value.success === true) {
        return keysOk(value, ['type', 'success', 'orderNumber']) && isString(value.orderNumber);
      }
      return (
        value.success === false &&
        keysOk(value, ['type', 'success', 'reason']) &&
        isOneOf(FAILURE_REASONS)(value.reason)
      );
    case 'end':
      return keysOk(value, ['type', 'reason']) && isOneOf(END_REASONS)(value.reason);
    default:
      return false;
  }
}
