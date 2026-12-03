import type { Menu } from '@phantom-hal/protocol';

/** 데모 메뉴: 설계서의 하루카페 1호점 예시(아메리카노)를 넓혔다. 가격과 항목은 예시다. */
export const HARU_CAFE_MENU: Menu = {
  store: { name: '하루카페 1호점', currency: 'KRW', lang: 'ko' },
  capabilities: ['dineIn', 'takeout', 'payOnPhone', 'payAtTerminal'],
  categories: [
    { id: 'coffee', name: '커피' },
    { id: 'bread', name: '빵' },
  ],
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
    {
      id: 'latte',
      category: 'coffee',
      name: '라떼',
      description: '우유를 넣은 커피',
      price: 5000,
      allergens: ['우유'],
      soldOut: false,
      optionGroups: [
        {
          id: 'shots',
          name: '샷 추가',
          min: 0,
          max: 2,
          options: [
            { id: 's1', name: '1샷', priceDelta: 500 },
            { id: 's2', name: '2샷', priceDelta: 1000 },
          ],
        },
      ],
    },
    { id: 'bagel', category: 'bread', name: '베이글', description: '담백한 빵', price: 3000, allergens: ['밀'], soldOut: false, optionGroups: [] },
    { id: 'ciabatta', category: 'bread', name: '치아바타', description: '이탈리아 빵', price: 3500, allergens: ['밀'], soldOut: false, optionGroups: [] },
    { id: 'scone', category: 'bread', name: '스콘', description: '버터 향이 나는 빵', price: 3200, allergens: ['밀', '우유', '달걀'], soldOut: false, optionGroups: [] },
  ],
};
