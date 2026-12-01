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

export interface MenuItem {
  id: string;
  /** `categories[].id`를 가리킨다. */
  category: string;
  name: string;
  description: string;
  /** 사진 주소(선택). 없으면 사진 없이 그린다. 어르신 모드는 사진을 크게 보여 준다. */
  imageUrl?: string;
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
