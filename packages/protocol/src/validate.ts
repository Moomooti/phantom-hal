import type { Menu } from './menu';

/**
 * 표준 메뉴 검증 (PCT 1번).
 * 규칙 4개: id 중복, 항목 가격 0 미만, 없는 분류 참조, 옵션 그룹 min/max 범위.
 * `unknownCategory`와 `invalidOptionRange`의 정수·범위 조건은 설계서 원문을 넘는 사용자 결정이다.
 */
export type MenuViolationRule =
  | 'duplicateId'
  | 'negativePrice'
  | 'unknownCategory'
  | 'invalidOptionRange';

export interface MenuViolation {
  rule: MenuViolationRule;
  /** 위반 위치. 예: `items[2].optionGroups[0]`, `items[1].price` */
  path: string;
  message: string;
}

export type MenuValidation =
  | { ok: true }
  | { ok: false; violations: MenuViolation[] };

/**
 * 표준 메뉴가 형식에 맞는지 검사한다.
 *
 * - 순수 함수다. 입력을 바꾸지 않고 예외를 던지지 않는다.
 * - 위반을 모두 모아 돌려준다. 첫 위반에서 멈추지 않는다.
 * - id는 같은 층 안에서만 유일하면 된다. 분류 id는 분류끼리, 항목 id는 메뉴 전체,
 *   옵션 그룹 id는 한 항목 안, 옵션 id는 한 옵션 그룹 안이다. 층이 다르면 겹쳐도 된다.
 * - `priceDelta`는 검사하지 않는다. 음수도 통과한다.
 */
export function validateMenu(menu: Menu): MenuValidation {
  const violations: MenuViolation[] = [];

  const categoryIds = new Set<string>();
  menu.categories.forEach((category, index) => {
    checkUnique(categoryIds, category.id, `categories[${index}].id`, 'category', violations);
  });

  const itemIds = new Set<string>();
  menu.items.forEach((item, itemIndex) => {
    const itemPath = `items[${itemIndex}]`;

    checkUnique(itemIds, item.id, `${itemPath}.id`, 'item', violations);

    if (item.price < 0) {
      violations.push({
        rule: 'negativePrice',
        path: `${itemPath}.price`,
        message: `price must be >= 0 (got ${item.price})`,
      });
    }

    if (!categoryIds.has(item.category)) {
      violations.push({
        rule: 'unknownCategory',
        path: `${itemPath}.category`,
        message: `category "${item.category}" does not match any category id`,
      });
    }

    const groupIds = new Set<string>();
    item.optionGroups.forEach((group, groupIndex) => {
      const groupPath = `${itemPath}.optionGroups[${groupIndex}]`;

      checkUnique(groupIds, group.id, `${groupPath}.id`, 'option group', violations);

      const reasons = optionRangeReasons(group.min, group.max, group.options.length);
      if (reasons.length > 0) {
        violations.push({
          rule: 'invalidOptionRange',
          path: groupPath,
          message: reasons.join('; '),
        });
      }

      const optionIds = new Set<string>();
      group.options.forEach((option, optionIndex) => {
        checkUnique(
          optionIds,
          option.id,
          `${groupPath}.options[${optionIndex}].id`,
          'option',
          violations,
        );
      });
    });
  });

  return violations.length === 0 ? { ok: true } : { ok: false, violations };
}

function checkUnique(
  seen: Set<string>,
  id: string,
  path: string,
  layer: string,
  violations: MenuViolation[],
): void {
  if (seen.has(id)) {
    violations.push({
      rule: 'duplicateId',
      path,
      message: `duplicate ${layer} id "${id}"`,
    });
    return;
  }
  seen.add(id);
}

/** 0 ≤ min ≤ max ≤ 옵션 개수이고 min, max가 정수인지 본다. 어긴 조건을 모두 돌려준다. */
function optionRangeReasons(min: number, max: number, optionCount: number): string[] {
  const reasons: string[] = [];
  if (!Number.isInteger(min)) reasons.push('min must be an integer');
  else if (min < 0) reasons.push('min must be >= 0');
  if (!Number.isInteger(max)) reasons.push('max must be an integer');
  if (Number.isInteger(min) && Number.isInteger(max)) {
    if (min > max) reasons.push('min exceeds max');
    if (max > optionCount) reasons.push('max exceeds option count');
  }
  return reasons;
}
