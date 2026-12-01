import type { Menu } from '../../src/index';

/**
 * 설계서 "표준 메뉴 형식" 예시. 항목 값은 설계서 그대로다.
 * 설계서 원문은 PDF에서 글자만 뽑은 것이라 일부 글자가 빠져 있다.
 * 가게 이름은 "하루카페 1호점", 옵션 이름은 "따뜻하게"로 복원했다.
 */
export const haruCafeMenu = {
  store: { name: '하루카페 1호점', currency: 'KRW', lang: 'ko' },
  capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
  categories: [{ id: 'coffee', name: '커피' }],
  items: [
    {
      id: 'americano',
      category: 'coffee',
      name: '아메리카노',
      description: '에스프레소에 물을 더한 커피',
      price: 4500,
      allergens: [],
      soldOut: false,
      optionGroups: [
        {
          id: 'temp',
          name: '온도',
          min: 1,
          max: 1,
          options: [
            { id: 'hot', name: '따뜻하게', priceDelta: 0 },
            { id: 'iced', name: '차갑게', priceDelta: 0 },
          ],
        },
        {
          id: 'size',
          name: '크기',
          min: 1,
          max: 1,
          options: [
            { id: 'r', name: '보통', priceDelta: 0 },
            { id: 'l', name: '큰 것', priceDelta: 500 },
          ],
        },
      ],
    },
  ],
} satisfies Menu;
