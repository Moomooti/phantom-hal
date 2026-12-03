import type {
  EndMessage,
  IntentAction,
  IntentMessage,
  JoinMessage,
  Menu,
  Mode,
  SessionMessage,
  SessionState,
} from '@phantom-hal/protocol';
import { updateMenu } from './transitions';

/**
 * 폰과 키오스크 화면이 가진 세션. 받은 가장 높은 버전의 상태를 들고 있을 뿐, 직접 바꾸지 않는다.
 *
 * `end`를 받으면 `ended`가 되어 이후 메시지를 모두 무시한다. 늦게 도착한 지난 세션의 `state`가
 * 되살아나지 않게 하기 위해서다. 새 세션은 `createClient()`로 새로 시작한다.
 */
export interface ClientSession {
  state: SessionState | null;
  /** `welcome`으로 받은 표준 메뉴. `menuChanged`로 품절·가격 변경을 반영한다. 키오스크 화면은 처음부터 넘겨 받는다. */
  menu: Menu | null;
  /** 가진 메뉴의 버전. `welcome`으로 받으면 그 상태의 `menuVersion`, `menuChanged`를 반영하면 그 메시지의 번호다. [설계서 보완] */
  menuVersion: number;
  /** `welcome`으로 받은 재접속 토큰. 폰만 가진다. */
  reconnectToken: string | null;
  ended: boolean;
  /**
   * 끝난 이유. 화면이 무엇을 보여 줄지 정하는 데 쓴다. 예를 들어 폰은 `expired`(이미 끝난 세션)를 받으면
   * 첫 화면으로 돌아간다. 끝나지 않았으면 `null`이다.
   */
  endReason: EndMessage['reason'] | null;
}

/** 키오스크 화면은 같은 기기의 포트에서 받은 메뉴를 처음부터 넘겨 줄 수 있다(`welcome`은 폰에게만 간다). */
export function createClient(init: { menu?: Menu | null; menuVersion?: number } = {}): ClientSession {
  return {
    state: null,
    menu: init.menu ?? null,
    menuVersion: init.menuVersion ?? 0,
    reconnectToken: null,
    ended: false,
    endReason: null,
  };
}

/** 더 높은 버전일 때만 새 상태로 바꾼다. 같거나 낮으면 그대로 둔다. */
function newerState(current: SessionState | null, incoming: SessionState): SessionState | null {
  return current === null || incoming.version > current.version ? incoming : current;
}

/**
 * 메시지를 받아 새 클라이언트를 돌려준다. 입력은 바꾸지 않는다.
 *
 * - `welcome`, `state`: 담긴 상태의 버전이 현재보다 높을 때만 받아들인다. 순서가 뒤바뀌거나 같은
 *   메시지가 두 번 와도 결과가 같다. `welcome`의 재접속 토큰은 항상 받아 둔다. `welcome`의 메뉴는 메뉴가 아직 없을 때,
 *   또는 그 상태가 지금 가진 상태보다 같거나 새로울 때만 받는다(낡은 `welcome`이 최신 메뉴를 덮지 않게 한다).
 * - `menuChanged`: 가진 메뉴에 품절·가격 변경을 반영한다. 메뉴가 없으면 무시한다.
 * - `end`: 상태를 비우고 이후 메시지를 무시한다.
 * - 그 밖의 메시지(`join`, `intent`, `paymentResult`)는 상태를 바꾸지 않는다.
 */
export function receive(client: ClientSession, message: SessionMessage): ClientSession {
  if (client.ended) return client;
  switch (message.type) {
    case 'welcome': {
      const state = newerState(client.state, message.state);
      // 메뉴가 아직 없으면 어떤 welcome이든 받는다(welcome이 유일한 출처다). 있으면 그 상태가 같거나 새로울 때만 바꾼다.
      const menu =
        client.menu === null || client.state === null || message.state.version >= client.state.version
          ? message.menu
          : client.menu;
      const menuVersion = menu === client.menu ? client.menuVersion : message.state.menuVersion;
      return { ...client, state, menu, menuVersion, reconnectToken: message.reconnectToken };
    }
    case 'state': {
      const state = newerState(client.state, message.state);
      return state === client.state ? client : { ...client, state };
    }
    case 'menuChanged':
      // 가진 메뉴보다 높은 버전일 때만 반영한다. 지난 버전(순서가 뒤바뀌었거나 중복)은 버린다. [설계서 보완]
      // 중간 번호를 놓쳤으면 그 변경은 빠진 채 남는다. 상태의 menuVersion이 더 높으면 폰이 다시 붙어 welcome으로 맞춘다.
      if (client.menu === null || message.menuVersion <= client.menuVersion) return client;
      return { ...client, menu: updateMenu(client.menu, message.changes), menuVersion: message.menuVersion };
    case 'end':
      return { state: null, menu: null, menuVersion: 0, reconnectToken: null, ended: true, endReason: message.reason };
    default:
      return client;
  }
}

/** intent를 만든다. `baseVersion`은 지금 가진 상태의 버전이다. 상태가 없으면 만들 수 없다. */
export function createIntent(client: ClientSession, action: IntentAction): IntentMessage | null {
  if (client.ended || client.state === null) return null;
  return { type: 'intent', baseVersion: client.state.version, action };
}

/**
 * `join`을 만든다. 처음 붙을 때는 `lastVersion`과 `reconnectToken`이 없다.
 * 이미 상태와 토큰을 받았다면(다시 붙을 때) 둘 다 담는다.
 */
export function createJoin(
  client: ClientSession,
  init: { kioskId: string; mode: Mode; lang: string; qrCode?: string },
): JoinMessage {
  const join: JoinMessage = { type: 'join', kioskId: init.kioskId, mode: init.mode, lang: init.lang };
  if (init.qrCode !== undefined) join.qrCode = init.qrCode;
  if (client.state !== null) join.lastVersion = client.state.version;
  if (client.reconnectToken !== null) join.reconnectToken = client.reconnectToken;
  return join;
}
