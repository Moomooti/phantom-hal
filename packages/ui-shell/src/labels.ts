import type { PaymentFailureReason } from '@phantom-hal/protocol';

/**
 * 화면의 고정 문구. 호출한 쪽이 다른 언어로 바꿔 넘길 수 있다(`labels` 입력).
 * 메뉴의 이름과 설명은 여기에 없다. 메뉴는 호출한 쪽이 이미 바꿔서 넘긴다.
 *
 * 설계서에 있는 문구는 `cart`, `voiceOrder`, `help`, `pairingButton`, `payingTerminal` 다섯이다. 나머지는 설계서에 없는 임시 문구다.
 */
export interface Labels {
  // 틀의 아래 세 버튼 (설계서)
  cart: string;
  voiceOrder: string;
  help: string;
  // 세션 끝내기: 키오스크는 "처음으로", 폰은 "그만" (설계서)
  endKiosk: string;
  endPhone: string;
  // 메뉴
  allCategories: string;
  soldOut: string;
  prevPage: string;
  nextPage: string;
  back: string;
  required: string;
  quantity: string;
  add: string;
  allergens: string;
  // 장바구니
  emptyCart: string;
  total: string;
  amountChecking: string;
  remove: string;
  orderTypeTitle: string;
  dineIn: string;
  takeout: string;
  checkout: string;
  // 결제 확인 2단계
  confirmCartTitle: string;
  confirmCartYes: string;
  confirmAmountTitle: string;
  payTerminal: string;
  payPhone: string;
  reselect: string;
  // 화면 가리기 (폰)
  coverOn: string;
  coverOff: string;
  // 결제 중과 결과
  paying: string;
  payingTerminal: string;
  payingPhone: string;
  successTitle: string;
  orderNumber: string;
  orderNumberWaiting: string;
  failureTitle: string;
  retry: string;
  toMenu: string;
  failureReasons: Record<PaymentFailureReason, string>;
  // 연결 확인 대기
  pairingTitle: string;
  pairingButton: string;
  pairingPhoneHint: string;
  // 시간 초과 묻기
  idlePrompt: string;
  idleContinue: string;
  idleEnd: string;
}

export const DEFAULT_LABELS: Labels = {
  cart: '담은 것',
  voiceOrder: '말로 주문',
  help: '도와줘',
  endKiosk: '처음으로',
  endPhone: '그만',
  allCategories: '전체',
  soldOut: '품절',
  prevPage: '이전',
  nextPage: '다음',
  back: '돌아가기',
  required: '꼭 골라 주세요',
  quantity: '수량',
  add: '담기',
  allergens: '알레르기 정보',
  emptyCart: '담은 것이 없어요',
  total: '합계',
  amountChecking: '금액을 확인하는 중이에요',
  remove: '빼기',
  orderTypeTitle: '주문 방식',
  dineIn: '매장에서',
  takeout: '포장',
  checkout: '결제하기',
  confirmCartTitle: '담은 것이 맞나요?',
  confirmCartYes: '맞아요',
  confirmAmountTitle: '결제할 금액이에요',
  payTerminal: '카드로 결제할게요',
  payPhone: '폰으로 결제할게요',
  reselect: '다시 고를래요',
  coverOn: '화면 가리기',
  coverOff: '화면 보이기',
  paying: '결제 중이에요',
  payingTerminal: '화면 아래 카드 단말기에 카드를 대세요', // 설계서의 문구
  payingPhone: '폰의 간편결제 창에서 결제해 주세요',
  successTitle: '주문이 완료됐어요',
  orderNumber: '주문번호',
  orderNumberWaiting: '주문번호를 받는 중이에요',
  failureTitle: '결제하지 못했어요',
  retry: '다시 결제하기',
  toMenu: '메뉴로 가기',
  failureReasons: {
    declined: '카드가 승인되지 않았어요',
    cancelled: '결제를 취소했어요',
    timeout: '시간이 지나 결제하지 못했어요',
    error: '결제 중 문제가 생겼어요',
  },
  pairingTitle: '폰에 보이는 숫자를 확인하세요',
  pairingButton: '폰의 숫자와 같으면 누르세요',
  pairingPhoneHint: '키오스크 화면의 버튼을 눌러 주세요',
  idlePrompt: '계속 하시겠어요?',
  idleContinue: '계속할게요',
  idleEnd: '그만할래요',
};

/** 기본 문구 위에 호출한 쪽이 바꾼 문구를 덮어쓴다. */
export function resolveLabels(overrides: Partial<Labels> | undefined): Labels {
  if (overrides === undefined) return DEFAULT_LABELS;
  return {
    ...DEFAULT_LABELS,
    ...overrides,
    failureReasons: { ...DEFAULT_LABELS.failureReasons, ...overrides.failureReasons },
  };
}
