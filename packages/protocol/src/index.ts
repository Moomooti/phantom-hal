// 표준 메뉴
export type {
  Capability,
  Menu,
  MenuCategory,
  MenuItem,
  MenuOption,
  MenuItemText,
  MenuStore,
  OptionGroup,
} from './menu';

// 표준 메뉴 검증 (PCT 1번)
export { validateMenu } from './validate';
export { itemDescription, itemName } from './menu';
export type { MenuValidation, MenuViolation, MenuViolationRule } from './validate';

// 세션 층: 메시지 7개와 세션 상태
export { ASSISTANT_PROMPT_CHOICES_MAX, ASSISTANT_PROMPT_TEXT_MAX, MAX_LINE_QUANTITY } from './session';
export type {
  AssistantPrompt,
  AssistantPromptBase,
  CartLine,
  EndMessage,
  IntentAction,
  IntentMessage,
  JoinMessage,
  MenuChange,
  MenuChangedMessage,
  IdlePrompt,
  Mode,
  OrderType,
  Pairing,
  PaymentFailureReason,
  PaymentResultMessage,
  PaymentStage,
  PayMethod,
  PricedCart,
  PricedLine,
  ScreenPosition,
  Selections,
  SessionMessage,
  SessionState,
  StateMessage,
  WelcomeMessage,
} from './session';

// 포트 층: 함수 6개
export type {
  PaidOrder,
  PaymentMethod,
  PaymentOutcome,
  PaymentRequest,
  Port,
} from './port';
