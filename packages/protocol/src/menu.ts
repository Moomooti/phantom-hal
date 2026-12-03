/**
 * 표준 메뉴 형식. 화면 엔진과 폰이 받는 모양이며 모든 가게가 같다.
 * 출처: design.md "표준 메뉴와 포트"의 표준 메뉴 형식.
 */

/** 가게가 지원하는 기능. */
export type Capability = 'dineIn' | 'takeout' | 'payOnPhone' | 'payAtTerminal';

export interface MenuStore {
  name: string;
  currency: string;
  lang: string;
}

export interface MenuCategory {
  id: string;
  name: string;
}

export interface MenuOption {
  id: string;
  name: string;
  /** 옵션을 고르면 더해지는 금액. 음수도 허용한다. */
  priceDelta: number;
}

export interface OptionGroup {
  id: string;
  name: string;
  min: number;
  max: number;
  options: MenuOption[];
}

/** [설계서 보완] 한 언어의 항목 이름과 설명. 둘 다 선택이고, 없는 것은 가게 언어의 값을 쓴다. */
export interface MenuItemText {
  name?: string;
  description?: string;
}

/**
 * 세션 언어에 맞는 항목 이름. 그 언어의 `i18n` 이름이 비지 않았으면 그것, 아니면 가게 언어의 `name`.
 * [설계서 보완] 키오스크와 폰(ui-shell), 도우미가 함께 쓴다.
 */
export function itemName(item: MenuItem, lang: string): string {
  const text = item.i18n !== undefined && Object.hasOwn(item.i18n, lang) ? item.i18n[lang] : undefined;
  return typeof text?.name === 'string' && text.name.trim() !== '' ? text.name : item.name;
}

/** 세션 언어에 맞는 항목 설명. `itemName`과 같은 규칙이다. */
export function itemDescription(item: MenuItem, lang: string): string {
  const text = item.i18n !== undefined && Object.hasOwn(item.i18n, lang) ? item.i18n[lang] : undefined;
  return typeof text?.description === 'string' && text.description.trim() !== '' ? text.description : item.description;
}

export interface MenuItem {
  id: string;
  /** `categories[].id`를 가리킨다. */
  category: string;
  name: string;
  description: string;
  /** 사진 주소(선택). 없으면 사진 없이 그린다. 어르신 모드는 사진을 크게 보여 준다. */
  imageUrl?: string;
  /**
   * [설계서 보완] 언어별 이름과 설명(선택). 열쇠는 언어 이름(`en` 등)이다. 화면은 세션 언어의 값을 쓰고, 없으면
   * 가게 언어의 `name`, `description`을 쓴다. id와 가격은 언어와 상관없다(PCT 8번).
   */
  i18n?: Record<string, MenuItemText>;
  price: number;
  allergens: string[];
  soldOut: boolean;
  optionGroups: OptionGroup[];
}

export interface Menu {
  store: MenuStore;
  capabilities: Capability[];
  categories: MenuCategory[];
  items: MenuItem[];
}
