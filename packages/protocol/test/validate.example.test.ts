import { describe, expect, it } from 'vitest';
import { validateMenu } from '../src/index';
import type { Menu, MenuViolation } from '../src/index';
import { deepFreeze, freshHaruCafe } from './helpers';

/** 위반 목록을 꺼낸다. 통과했으면 테스트를 실패시킨다. */
function violationsOf(menu: Menu): MenuViolation[] {
  const result = validateMenu(menu);
  if (result.ok) throw new Error('위반이 있어야 하는데 통과했다');
  return result.violations;
}

describe('validateMenu: 통과하는 경우', () => {
  it('설계서 예시 메뉴(하루카페 1호점)가 통과한다', () => {
    expect(validateMenu(freshHaruCafe())).toEqual({ ok: true });
  });

  it('가격 0은 통과한다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.price = 0;
    expect(validateMenu(menu)).toEqual({ ok: true });
  });

  it('min = 0, min = max, max = 옵션 개수는 통과한다', () => {
    const menu = freshHaruCafe();
    const [temp, size] = menu.items[0]!.optionGroups;
    temp!.min = 0; // min = 0
    temp!.max = 1;
    size!.min = 2; // min = max = 옵션 개수
    size!.max = 2;
    expect(validateMenu(menu)).toEqual({ ok: true });
  });

  it('옵션이 없는 그룹은 min = max = 0일 때 통과한다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.optionGroups.push({ id: 'empty', name: '없음', min: 0, max: 0, options: [] });
    expect(validateMenu(menu)).toEqual({ ok: true });
  });

  it('priceDelta가 음수여도 통과한다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.optionGroups[1]!.options[0]!.priceDelta = -300;
    expect(validateMenu(menu)).toEqual({ ok: true });
  });

  it('층이 다르면 같은 id여도 통과한다', () => {
    const menu = freshHaruCafe();
    // 분류 id, 항목 id, 옵션 그룹 id, 옵션 id를 모두 같은 값으로 맞춘다.
    menu.categories[0]!.id = 'same';
    menu.items[0]!.category = 'same';
    menu.items[0]!.id = 'same';
    menu.items[0]!.optionGroups[0]!.id = 'same';
    menu.items[0]!.optionGroups[0]!.options[0]!.id = 'same';
    // 다른 항목이 같은 이름의 옵션 그룹과 옵션을 가져도 된다.
    const second = structuredClone(menu.items[0]!);
    second.id = 'second';
    menu.items.push(second);
    expect(validateMenu(menu)).toEqual({ ok: true });
  });

  it('두 옵션 그룹이 서로 다른 그룹 안에서 같은 옵션 id를 가져도 통과한다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.optionGroups[1]!.options[0]!.id = 'hot';
    expect(validateMenu(menu)).toEqual({ ok: true });
  });
});

describe('validateMenu: id 중복', () => {
  it('분류 id끼리 겹치면 나중 분류를 가리킨다', () => {
    const menu = freshHaruCafe();
    menu.categories.push({ id: 'coffee', name: '또 커피' });
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'duplicateId', path: 'categories[1].id' }),
    ]);
  });

  it('항목 id는 분류가 달라도 메뉴 전체에서 유일해야 한다', () => {
    const menu = freshHaruCafe();
    menu.categories.push({ id: 'bread', name: '빵' });
    const other = structuredClone(menu.items[0]!);
    other.category = 'bread'; // 다른 분류, 같은 항목 id
    menu.items.push(other);
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'duplicateId', path: 'items[1].id' }),
    ]);
  });

  it('한 항목 안에서 옵션 그룹 id가 겹치면 위반이다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.optionGroups[1]!.id = 'temp';
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'duplicateId', path: 'items[0].optionGroups[1].id' }),
    ]);
  });

  it('한 옵션 그룹 안에서 옵션 id가 겹치면 위반이다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.optionGroups[0]!.options[1]!.id = 'hot';
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({
        rule: 'duplicateId',
        path: 'items[0].optionGroups[0].options[1].id',
      }),
    ]);
  });
});

describe('validateMenu: 가격', () => {
  it('음수 가격은 위반이고 항목 위치를 가리킨다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.price = -1;
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'negativePrice', path: 'items[0].price' }),
    ]);
  });

  it('0보다 아주 조금 작은 가격도 위반이다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.price = -0.01;
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'negativePrice', path: 'items[0].price' }),
    ]);
  });
});

describe('validateMenu: 분류 참조', () => {
  it('없는 분류를 가리키는 항목은 위반이다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.category = 'nope';
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'unknownCategory', path: 'items[0].category' }),
    ]);
  });

  it('분류가 하나도 없으면 모든 항목이 위반이다', () => {
    const menu = freshHaruCafe();
    menu.categories = [];
    expect(violationsOf(menu)).toEqual([
      expect.objectContaining({ rule: 'unknownCategory', path: 'items[0].category' }),
    ]);
  });
});

describe('validateMenu: 옵션 그룹 min/max', () => {
  const path = 'items[0].optionGroups[0]';

  function withRange(min: number, max: number): Menu {
    const menu = freshHaruCafe();
    const group = menu.items[0]!.optionGroups[0]!; // 옵션 2개
    group.min = min;
    group.max = max;
    return menu;
  }

  it.each([
    { name: 'min이 max보다 크다', min: 2, max: 1, reason: 'min exceeds max' },
    { name: 'min이 음수다', min: -1, max: 1, reason: 'min must be >= 0' },
    { name: 'max가 옵션 개수보다 크다', min: 1, max: 3, reason: 'max exceeds option count' },
    { name: 'min이 정수가 아니다', min: 0.5, max: 1, reason: 'min must be an integer' },
    { name: 'max가 정수가 아니다', min: 1, max: 1.5, reason: 'max must be an integer' },
    { name: 'min이 NaN이다', min: Number.NaN, max: 1, reason: 'min must be an integer' },
  ])('$name: 위반이다', ({ min, max, reason }) => {
    const [violation, ...rest] = violationsOf(withRange(min, max));
    expect(rest).toEqual([]);
    expect(violation).toEqual(
      expect.objectContaining({ rule: 'invalidOptionRange', path }),
    );
    expect(violation!.message).toContain(reason);
  });
});

describe('validateMenu: 위반 보고', () => {
  it('위반마다 규칙 이름, 위치, 설명이 들어 있다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.price = -5;
    const [violation] = violationsOf(menu);
    expect(violation).toEqual({
      rule: 'negativePrice',
      path: 'items[0].price',
      message: expect.stringContaining('-5'),
    });
  });

  it('위반이 여러 개이면 모두 보고하고, 메뉴를 훑는 순서를 따른다', () => {
    const menu = freshHaruCafe();
    menu.categories.push({ id: 'coffee', name: '또 커피' }); // categories[1].id 중복
    menu.items[0]!.price = -1; // items[0].price
    menu.items[0]!.category = 'nope'; // items[0].category
    menu.items[0]!.optionGroups[0]!.max = 5; // items[0].optionGroups[0] 범위
    menu.items[0]!.optionGroups[1]!.options[1]!.id = 'r'; // 옵션 id 중복

    expect(violationsOf(menu).map((v) => `${v.rule}@${v.path}`)).toEqual([
      'duplicateId@categories[1].id',
      'negativePrice@items[0].price',
      'unknownCategory@items[0].category',
      'invalidOptionRange@items[0].optionGroups[0]',
      'duplicateId@items[0].optionGroups[1].options[1].id',
    ]);
  });

  it('얼린 입력도 바꾸지 않고, 같은 입력에 같은 결과를 낸다', () => {
    const menu = freshHaruCafe();
    menu.items[0]!.price = -1;
    const snapshot = structuredClone(menu);
    deepFreeze(menu);
    const first = validateMenu(menu);
    const second = validateMenu(menu);
    expect(first).toEqual(second);
    expect(menu).toEqual(snapshot);
  });
});
