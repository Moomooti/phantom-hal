import type { Menu } from '@phantom-hal/protocol';

/**
 * 설계서의 하루카페 예시를 넓힌 테스트 메뉴. 필수 옵션이 둘인 항목(아메리카노), 선택 옵션만 있는 항목(라떼),
 * "달지 않은 빵"의 후보가 될 빵 두 개(베이글, 치아바타), 품절 빵, 설명이 빈 항목이 있다.
 */
export const cafeMenu: Menu = {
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
      imageUrl: '/img/americano.png',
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
    {
      id: 'bagel',
      category: 'bread',
      name: '베이글',
      description: '',
      price: 3000,
      allergens: ['밀'],
      soldOut: false,
      optionGroups: [],
    },
    {
      id: 'ciabatta',
      category: 'bread',
      name: '치아바타',
      description: '담백한 이탈리아 빵',
      price: 3500,
      allergens: ['밀'],
      soldOut: false,
      optionGroups: [],
    },
    {
      id: 'scone',
      category: 'bread',
      name: '스콘',
      description: '버터 향이 나는 빵',
      price: 3200,
      allergens: ['밀', '우유', '달걀'],
      soldOut: true,
      optionGroups: [],
    },
  ],
};
