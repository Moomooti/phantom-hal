import type { HistoryStore, PastOrder } from '@phantom-hal/assistant';

/** 이력 저장소의 열쇠. 폰의 localStorage에만 둔다(설계서: 주문 이력은 내 폰에만). */
export const HISTORY_KEY = 'phantom-hal:history';

/** 읽기·쓰기만 쓰는 저장소 모양(브라우저 localStorage, 테스트는 메모리). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 저장소의 값을 믿지 않고 모양을 확인해 읽는다. 틀린 것은 버린다. */
function readEntries(text: string | null): PastOrder[] {
  if (text === null) return [];
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(
      (entry): entry is PastOrder =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as PastOrder).storeKey === 'string' &&
        typeof (entry as PastOrder).at === 'number' &&
        Array.isArray((entry as PastOrder).lines),
    );
  } catch {
    return [];
  }
}

/** localStorage 이력 저장소. 가게별 개수 제한은 assistant `recordOrder`(10개)가 한다. */
export function localHistoryStore(storage: KeyValueStorage): HistoryStore {
  return {
    load: async () => readEntries(storage.getItem(HISTORY_KEY)),
    save: async (entries) => storage.setItem(HISTORY_KEY, JSON.stringify(entries)),
  };
}

/** 메모리 저장소(테스트, localStorage가 없을 때). */
export function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}
