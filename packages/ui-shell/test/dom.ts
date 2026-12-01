import { vi } from 'vitest';
import type { Mock } from 'vitest';
import type { IntentAction } from '@phantom-hal/protocol';
import type { ShellInput, UiShellProps } from '../src/index';

/** 감시할 콜백들. 그리는 도중에 불리지 않았는지 확인하는 데 쓴다. */
export interface Spies {
  onIntent: Mock<(action: IntentAction) => void>;
  onConfirmPairing: Mock<() => void>;
  onEnd: Mock<() => void>;
  onVoiceOrder: Mock<() => void>;
  onHelp: Mock<() => void>;
}

export function makeSpies(): Spies {
  return {
    onIntent: vi.fn<(action: IntentAction) => void>(),
    onConfirmPairing: vi.fn<() => void>(),
    onEnd: vi.fn<() => void>(),
    onVoiceOrder: vi.fn<() => void>(),
    onHelp: vi.fn<() => void>(),
  };
}

export function callCount(spies: Spies): number {
  return (
    spies.onIntent.mock.calls.length +
    spies.onConfirmPairing.mock.calls.length +
    spies.onEnd.mock.calls.length +
    spies.onVoiceOrder.mock.calls.length +
    spies.onHelp.mock.calls.length
  );
}

/** 뷰 모델 입력을 컴포넌트의 입력으로 바꾼다. 콜백은 입력의 `available`에 따라 있거나 없다. */
export function propsFromInput(input: ShellInput, spies: Spies): UiShellProps {
  return {
    layout: input.layout,
    state: input.state,
    menu: input.menu,
    onIntent: spies.onIntent,
    paymentResult: input.paymentResult,
    labels: input.labels,
    convertPrice: input.convertPrice,
    onConfirmPairing: input.available.confirmPairing ? spies.onConfirmPairing : undefined,
    onEnd: input.available.end ? spies.onEnd : undefined,
    onVoiceOrder: input.available.voiceOrder ? spies.onVoiceOrder : undefined,
    onHelp: input.available.help ? spies.onHelp : undefined,
  };
}
