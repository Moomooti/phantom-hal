import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Capability, Menu, MenuItem, OptionGroup } from '../src/index';
import { haruCafeMenu } from './fixtures/haru-cafe';

describe('표준 메뉴 타입', () => {
  it('Capability는 설계서의 4개 값만 가진다', () => {
    expectTypeOf<Capability>().toEqualTypeOf<
      'dineIn' | 'takeout' | 'payOnPhone' | 'payAtTerminal'
    >();
  });

  it('Menu의 최상위 필드는 store, capabilities, categories, items다', () => {
    expectTypeOf<keyof Menu>().toEqualTypeOf<
      'store' | 'capabilities' | 'categories' | 'items'
    >();
  });

  it('MenuItem의 필드는 설계서의 8개와 선택 필드 사진 주소(imageUrl)다', () => {
    expectTypeOf<MenuItem['imageUrl']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<keyof MenuItem>().toEqualTypeOf<
      | 'id'
      | 'i18n'
      | 'category'
      | 'name'
      | 'description'
      | 'imageUrl'
      | 'price'
      | 'allergens'
      | 'soldOut'
      | 'optionGroups'
    >();
  });

  it('OptionGroup의 필드는 id, name, min, max, options다', () => {
    expectTypeOf<keyof OptionGroup>().toEqualTypeOf<
      'id' | 'name' | 'min' | 'max' | 'options'
    >();
  });

  it('설계서 예시 메뉴(하루카페 1호점)가 Menu 타입에 맞는다', () => {
    // fixture는 `satisfies Menu`로 선언돼 있어 타입 검사(pnpm typecheck)가 맞는지 확인한다.
    const menu: Menu = haruCafeMenu;
    expect(menu.store).toEqual({ name: '하루카페 1호점', currency: 'KRW', lang: 'ko' });
    expect(menu.capabilities).toEqual(['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal']);
    expect(menu.categories).toEqual([{ id: 'coffee', name: '커피' }]);
    expect(menu.items).toHaveLength(1);

    const americano = menu.items[0];
    expect(americano?.id).toBe('americano');
    expect(americano?.price).toBe(4500);
    expect(americano?.optionGroups.map((g) => g.id)).toEqual(['temp', 'size']);
    expect(americano?.optionGroups[1]?.options[1]).toEqual({
      id: 'l',
      name: '큰 것',
      priceDelta: 500,
    });
  });
});
