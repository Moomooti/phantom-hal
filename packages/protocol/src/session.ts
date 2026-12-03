/**
 * 세션 층: 폰 ↔ 중계 서버 ↔ 키오스크 화면 엔진 사이의 메시지와 세션 상태.
 *
 * 출처: design.md "표준 프로토콜 (HAL API)", "화면 동기화", "연결과 세션"과
 * `.kiro/specs/protocol`의 결정 기록. 이 파일은 타입만 정한다.
 * 버전 올리기, intent 버리기, 시간 초과 같은 동작은 session-sync와 kiosk-runtime이 구현한다.
 *
 * 메시지는 `join`, `welcome`, `intent`, `state`, `menuChanged`, `paymentResult`, `end` 7개뿐이다.
 * 연결 확인(NFC 4자리 코드)을 위한 메시지는 없다. 아래 `Pairing`을 본다.
 */

import type { Capability, Menu } from './menu';

/** 결제 수단. `phone`은 폰 간편결제, `terminal`은 키오스크 카드 단말기다. 포트 층의 `PaymentMethod`(`payOnPhone`, `payAtTerminal`)와 같은 뜻이다. */
export type PayMethod = 'phone' | 'terminal';

/** `priceCart`가 돌려주는 한 줄. 금액과 할인은 가게 기준으로 포트가 계산한다. */
export interface PricedLine {
  /** 입력 장바구니의 `CartLine.lineId`. */
  lineId: string;
  /** 줄 금액. */
  amount: number;
  /** 줄 할인. */
  discount: number;
}

/**
 * `priceCart`의 결과. 줄별 금액·할인과 합계.
 * 키오스크가 장바구니가 바뀔 때마다 포트로 계산해 세션 상태(`SessionState.pricing`)에 담아 양쪽에 보낸다.
 * 폰과 화면은 보여 주기만 하고 금액을 직접 계산하지 않는다.
 */
export interface PricedCart {
  lines: PricedLine[];
  /** 합계. 화면에 보이는 금액은 항상 이 값이다. */
  total: number;
}

/** 내 모드. `easy`는 폰 없는 사람이 키오스크의 "쉬운 화면" 버튼으로 쓰는 모드다. */
export type Mode = 'senior' | 'lowVision' | 'traveler' | 'easy';

/** 주문 방식(매장/포장). 표준 메뉴의 `Capability` 값과 이름이 같다. */
export type OrderType = Extract<Capability, 'dineIn' | 'takeout'>;

/**
 * 결제 단계. 결제를 시작하기 전(담는 중)에는 단계가 없다(`SessionState.paymentStage`가 `null`).
 *
 * 흐름: `checkout` → `confirmCart` → (`confirm` cart) → `confirmAmount` → (`confirm` amount)
 * → `paying` → `done` | `failed`.
 */
export type PaymentStage =
  | 'confirmCart' // 장바구니 확인
  | 'confirmAmount' // 금액 확인
  | 'paying' // 결제 중
  | 'done' // 완료
  | 'failed'; // 실패

/**
 * 연결 확인 상태.
 *
 * - NFC 연결: `welcome`의 상태가 `pending`과 4자리 코드를 담는다. 폰에 코드가 뜨고, 키오스크 화면에는
 *   "폰의 숫자와 같으면 누르세요" 버튼이 뜬다. 키오스크 앞 사람이 그 버튼을 누르면 키오스크가
 *   `confirmed`인 `state`를 양쪽에 보낸다. 버튼 입력은 키오스크 안에서 일어나므로 메시지가 없다.
 * - QR 연결: 화면 QR이 매번 바뀌므로 처음부터 `confirmed`다.
 * - `pending`인 동안 보낸 intent(폰과 키오스크 화면 모두)는 키오스크가 버린다.
 */
export type Pairing =
  | {
      status: 'pending';
      /** 숫자 4자리 문자열. 앞자리 0을 허용한다. 생성과 비교는 protocol이 하지 않는다. */
      code: string;
    }
  | { status: 'confirmed' };

/**
 * 시간 초과를 묻는 중이라는 표시. 키오스크가 상태에 담아 양쪽 화면이 같이 묻는다.
 * `deadlineAt`까지 답(intent)이 없으면 세션을 끝낸다(`end`의 `timeout`).
 */
export interface IdlePrompt {
  /** 마감 시각(밀리초). 시계는 키오스크 쪽이 정한다. */
  deadlineAt: number;
}

/** 지금 보는 화면. */
export interface ScreenPosition {
  categoryId: string | null;
  itemId: string | null;
}

/** 옵션 그룹 id → 고른 옵션 id들. */
export type Selections = Record<string, string[]>;

/**
 * 장바구니 한 줄.
 * `quantity`와 `lineId` 값이 올바른지(음수, 정수 여부, 없는 줄)는 protocol이 검증하지 않는다.
 * session-sync가 처리한다.
 */
export interface CartLine {
  /** 줄을 가리키는 값. 수량 바꾸기와 옵션 바꾸기가 이 값을 쓴다. */
  lineId: string;
  itemId: string;
  selections: Selections;
  quantity: number;
}

/**
 * 세션 상태. 상태의 주인은 키오스크 하나다.
 * 설계서가 꼽은 6가지(지금 보는 화면, 장바구니, 주문 방식, 내 모드와 언어, 결제 단계, 상태 버전 번호)에
 * 연결 확인 상태(`pairing`), 시간 초과를 묻는 중 표시(`idlePrompt`), 포트가 계산한 금액(`pricing`), 고른 결제 수단
 * (`paymentMethod`), 화면 가림(`cover`)을 더했다.
 */
export interface SessionState {
  /** 상태 버전 번호. 키오스크가 상태를 반영할 때마다 1씩 올린다. */
  version: number;
  screen: ScreenPosition;
  cart: CartLine[];
  orderType: OrderType;
  mode: Mode;
  lang: string;
  /** 결제를 시작하기 전에는 `null`이다. */
  paymentStage: PaymentStage | null;
  pairing: Pairing;
  /** 시간 초과를 묻는 중이면 마감 시각을 담고, 아니면 `null`이다. */
  idlePrompt: IdlePrompt | null;
  /**
   * 포트가 계산한 금액. 장바구니가 바뀌면 `null`로 돌아가고, 키오스크가 다시 계산해 담는다.
   * 줄 번호가 지금 장바구니와 같을 때만 값이 있다.
   */
  pricing: PricedCart | null;
  /** 금액 확인 때 고른 결제 수단. 결제 중, 완료, 실패일 때만 값이 있다. */
  paymentMethod: PayMethod | null;
  /** 키오스크 화면을 가릴지. 시각장애 모드는 처음부터 가린다. 폰의 `setCover`로 바꾼다. 연결 확인이 끝난 뒤에만 적용한다. */
  cover: boolean;
  /**
   * 금액 계산이 실패했거나 제한 시간(키오스크가 정함)을 넘겼는지. 참이면 두 화면이 실패 안내와 "다시 시도"를 보인다.
   * 다시 계산을 시작하면(`retryPricing`, 장바구니 변경) 거짓으로 돌아간다. [설계서 보완]
   */
  pricingError: boolean;
  /** AI 도우미의 되물음·후보. 두 화면에 함께 보인다. 폰의 `setAssistantPrompt`로만 바뀐다. [설계서 보완] */
  assistantPrompt: AssistantPrompt | null;
  /** 메뉴 버전. 키오스크가 품절·가격 변경을 반영할 때마다 1 올린다. `menuChanged`도 같은 번호를 담는다. [설계서 보완] */
  menuVersion: number;
}

/** 장바구니 한 줄의 수량 상한(임시 값). [설계서 보완] */
export const MAX_LINE_QUANTITY = 20;
/** 도우미 물음 글의 최대 길이(임시 값). [설계서 보완] */
export const ASSISTANT_PROMPT_TEXT_MAX = 200;
/** 도우미 물음 보기의 최대 개수(임시 값). [설계서 보완] */
export const ASSISTANT_PROMPT_CHOICES_MAX = 10;

/**
 * AI 도우미가 두 화면에 보이는 물음. [설계서 보완] (설계서: "모호하면 후보 2~3개를 두 화면에 보여 줍니다")
 * - `ask`: 필수 옵션 되물음. `choiceIds`는 옵션 id들이다.
 * - `choices`: 모호할 때의 후보. `choiceIds`는 항목 id들이다.
 * 키오스크는 `choiceIds`가 메뉴에 있는 id인지 검사한다. `text`는 화면에 보일 물음 글이다.
 */
export interface AssistantPrompt {
  kind: 'ask' | 'choices';
  text: string;
  choiceIds: string[];
  /**
   * [설계서 보완] 보기를 키오스크 화면에서 골랐을 때 담을 내용. 키오스크는 이것과 고른 보기로 `addItem`을 만든다.
   * - `ask`: 담으려는 항목(`itemId`)과 묻는 그룹(`groupId`), 그때까지 고른 옵션, 수량.
   * - `choices`: `itemId`와 `groupId`는 `null`이고, 고른 항목에 맞는 옵션과 수량만 쓴다.
   */
  base: AssistantPromptBase;
}

/** [설계서 보완] 도우미 물음의 담을 내용. */
export interface AssistantPromptBase {
  itemId: string | null;
  groupId: string | null;
  selections: Selections;
  quantity: number;
}

/** 품절·가격 변경. 포트의 `onMenuChange`도 같은 타입을 쓴다. */
export type MenuChange =
  | { kind: 'soldOut'; itemId: string; soldOut: boolean }
  | { kind: 'price'; itemId: string; price: number };

/**
 * 사용자가 한 일. 폰과 키오스크 모두 이것을 `intent`에 실어 키오스크로 보낸다. AI 도우미의 행동도 같다.
 *
 * 규칙(키오스크가 지킨다. 구현은 session-sync와 kiosk-runtime):
 * - `confirm`은 `stage`가 현재 결제 단계와 맞을 때만 다음 단계로 넘긴다. `cart`는 `confirmCart`,
 *   `amount`는 `confirmAmount`와 맞는 것이다. 맞지 않으면 그 intent를 버린다. 금액 확인(`amount`)은 결제 수단
 *   (`method`)을 함께 보내고, 금액(`pricing`)이 아직 없으면 버린다.
 * - `setCover`는 키오스크 화면 가림을 켜고 끈다. 폰에서 온 것만 받는다.
 * - `setAssistantPrompt`는 도우미 물음을 보이거나 지운다. 폰에서 온 것만 받고, 보기 id가 메뉴에 없으면 버린다.
 * - `retryPricing`은 금액 계산을 다시 시작한다. 금액이 없고 장바구니가 비어 있지 않을 때만 받는다.
 * - `checkout`은 결제 단계를 `null`에서 `confirmCart`로 올린다. 포트 함수 `startPayment`와 헷갈리지
 *   않도록 이름을 다르게 했다.
 * - `setQuantity`의 수량이 0이면 해당 줄을 장바구니에서 뺀다.
 * - `setOrderType`은 주문 방식(매장/포장)을 바꾼다.
 * - 연결 확인이 `pending`인 동안 보낸 intent는 버린다.
 */
export type IntentAction =
  | { kind: 'navigate'; screen: ScreenPosition } // 화면 이동
  | { kind: 'addItem'; itemId: string; selections: Selections; quantity: number } // 항목 담기
  | { kind: 'changeOption'; lineId: string; groupId: string; optionIds: string[] } // 옵션 바꾸기
  | { kind: 'setQuantity'; lineId: string; quantity: number } // 수량 바꾸기
  | { kind: 'setOrderType'; orderType: OrderType } // 주문 방식 바꾸기
  | { kind: 'confirm'; stage: 'cart' } // 장바구니 확인
  | { kind: 'confirm'; stage: 'amount'; method: PayMethod } // 금액 확인과 결제 수단 선택
  | { kind: 'setCover'; on: boolean } // 키오스크 화면 가리기. 폰에서 온 것만 받는다
  | { kind: 'setAssistantPrompt'; prompt: AssistantPrompt | null } // [설계서 보완] 도우미 물음 보이기·지우기. 폰에서 온 것만 받는다
  | { kind: 'retryPricing' } // [설계서 보완] 금액 계산 다시 시도
  | { kind: 'checkout' }; // 결제 시작

/**
 * 폰 → 키오스크. 키오스크 id와 내 모드·언어 설정.
 *
 * 다시 붙을 때(재연결)는 마지막으로 본 상태 버전(`lastVersion`)과 `welcome`으로 받은 재접속 토큰
 * (`reconnectToken`)을 함께 보낸다. 토큰이 맞으면 같은 폰의 재접속이다. 처음 붙을 때는 둘 다 없다.
 * 키오스크는 `lastVersion`과 상관없이 전체 상태를 다시 보낸다.
 */
export interface JoinMessage {
  type: 'join';
  kioskId: string;
  mode: Mode;
  lang: string;
  lastVersion?: number;
  reconnectToken?: string;
  /**
   * [설계서 보완] 키오스크 화면 QR에 담긴 한 번 쓰는 코드. 맞으면 QR 연결(현장에 있음)로 보고 연결 확인을 건너뛴다.
   * 없거나 맞지 않으면 NFC 연결로 보고 4자리 숫자 확인을 한다. 화면 QR은 매번 바뀐다(설계서).
   */
  qrCode?: string;
}

/**
 * 키오스크 → 폰. 가게 이름, 지원 기능, 현재 세션 상태 전체.
 * NFC 연결이면 `state.pairing`이 확인 대기와 4자리 코드를 담고, QR 연결이면 확인됨이다.
 * `reconnectToken`은 폰이 끊겼다 다시 붙을 때 같은 폰임을 보여 주는 토큰이다. 이 폰에게만 준다.
 * `menu`는 표준 메뉴 전체다(설계서: 화면 엔진과 폰이 받는 모양). 폰은 이것으로 메뉴를 그리고 이후 `menuChanged`로
 * 품절·가격 변경을 반영한다. `storeName`과 `capabilities`는 `menu`의 같은 이름 필드와 같은 값이다.
 */
export interface WelcomeMessage {
  type: 'welcome';
  storeName: string;
  capabilities: Capability[];
  menu: Menu;
  state: SessionState;
  reconnectToken: string;
}

/**
 * 양쪽 → 키오스크. 사용자가 한 일.
 * `baseVersion`은 이 intent를 보낼 때 사용자가 보던 `SessionState.version`이다.
 * 키오스크의 현재 버전과 다르면(지난 버전 기준이면) 키오스크가 intent를 버리고 최신 `state`를 다시 보낸다.
 */
export interface IntentMessage {
  type: 'intent';
  baseVersion: number;
  action: IntentAction;
}

/** 키오스크 → 양쪽. 반영된 새 상태(버전 번호 포함). 연결 확인이 끝났다는 것도 이것으로 알린다. */
export interface StateMessage {
  type: 'state';
  state: SessionState;
}

/** 키오스크 → 양쪽. 품절·가격 변경. */
export interface MenuChangedMessage {
  type: 'menuChanged';
  /** [설계서 보완] 이 변경을 반영한 뒤의 메뉴 버전(`SessionState.menuVersion`). 받은 쪽은 가진 것보다 높을 때만 반영한다. */
  menuVersion: number;
  changes: MenuChange[];
}

/**
 * 결제 실패 이유 코드. 이 4가지뿐이다.
 * PG나 결제 모듈의 원문 메시지는 담지 않는다. 메시지에 카드·개인정보가 섞여 키오스크 화면에 뜨는 것을
 * 막기 위해서다(safety.md).
 */
export type PaymentFailureReason =
  | 'declined' // 승인 거절
  | 'cancelled' // 사용자 취소
  | 'timeout' // 시간 초과
  | 'error'; // 그 밖의 오류

/**
 * 키오스크 → 양쪽. 성공이면 주문번호를 담고, 실패이면 주문번호 없이 이유 코드를 담는다.
 */
export type PaymentResultMessage =
  | { type: 'paymentResult'; success: true; orderNumber: string }
  | { type: 'paymentResult'; success: false; reason: PaymentFailureReason };

/**
 * 양쪽. 세션을 끝낸다. 결제 전이면 주문을 남기지 않는다.
 * 끝나는 경로: 완료, 취소(키오스크 "처음으로", 폰 "그만"), 시간 초과(3분 무동작이면 먼저 묻고
 * 답이 없으면 끊음. 3분은 임시 값). 연결 확인 대기 중에도 같다.
 * `busy`는 이미 다른 폰을 상대하는 중이라 두 번째 폰을 거부한다는 뜻이며, 거부당한 폰에게만 보낸다.
 * `expired`는 이미 끝난 세션의 재접속 토큰으로 다시 붙으려는 폰에게만 보내는 답이다. 폰은 이것을 받으면
 * 첫 화면으로 돌아간다.
 */
export interface EndMessage {
  type: 'end';
  reason: 'completed' | 'cancelled' | 'timeout' | 'busy' | 'expired';
}

/** 세션 층 메시지 7개의 합집합. `type`으로 구분한다. */
export type SessionMessage =
  | JoinMessage
  | WelcomeMessage
  | IntentMessage
  | StateMessage
  | MenuChangedMessage
  | PaymentResultMessage
  | EndMessage;
