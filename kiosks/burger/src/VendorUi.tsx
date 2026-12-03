import { useEffect, useMemo, useState } from 'react';
import type { Menu, MenuItem } from '@phantom-hal/protocol';
import type { MockChargeStatus, MockLine, PosMock } from '@phantom-hal/port-burger/pos';

/**
 * 버거하우스의 원래 키오스크 화면(vendor UI). [설계서 보완] 세션이 끝나면 돌아가는 "원래 화면"이다.
 * 포트가 아니라 데모 가상 키오스크(`kiosks/burger`)의 부품이다. 포트(`ports/burger`)는 어댑터와 POS 흉내내기만 두고 protocol만 쓴다.
 * 표준 메뉴(같은 데이터)를 쓰지만 화면은 일부러 다르다: 가로형, 빨강·노랑, 왼쪽 분류 막대, 오른쪽 주문 목록,
 * 담으면 세트 업셀 팝업이 연달아 뜬다(세트로? → 음료? → 사이드?). 폰 없이도 이 화면만으로 주문과 가상 결제가 끝까지 된다.
 */
export interface BurgerVendorOrder {
  orderNo: string;
  itemCount: number;
  total: number;
}

export interface BurgerVendorUiProps {
  pos: PosMock;
  onOrderComplete?: (order: BurgerVendorOrder) => void;
  /** 장바구니에 담긴 것이 있는지(바뀔 때마다, 처음 그릴 때도). HAL로 바뀔 때 버릴 주문이 있었는지 아는 데 쓴다. */
  onCartChange?: (hasItems: boolean) => void;
}

const won = (amount: number) => `₩${amount.toLocaleString('ko-KR')}`;

interface Row {
  line: MockLine;
  name: string;
}

type Upsell = { kind: 'set'; index: number } | { kind: 'drink' } | { kind: 'side' };

type Phase =
  | { kind: 'order' }
  | { kind: 'pay' }
  | { kind: 'paying'; channel: 'card' | 'phone' }
  | { kind: 'done'; orderNo: string }
  | { kind: 'failed'; status: MockChargeStatus };

const FAIL_TEXT: Record<MockChargeStatus, string> = {
  approved: '',
  declined: '카드가 승인되지 않았어요',
  cancelled: '결제를 취소했어요',
  timeout: '결제 시간이 초과됐어요',
  error: '결제 오류가 났어요',
};

/** 필수 그룹은 첫 보기로 채운다(업셀로 바로 담는 음료·사이드용). */
function defaults(item: MenuItem): Record<string, string[]> {
  return Object.fromEntries(item.optionGroups.filter((g) => g.min > 0 && g.options[0] !== undefined).map((g) => [g.id, [g.options[0]!.id]]));
}

/** 옵션 이름을 붙인 줄 이름. */
function rowName(item: MenuItem, options: Record<string, string[]>): string {
  const names = item.optionGroups.flatMap((g) => (options[g.id] ?? []).map((id) => g.options.find((o) => o.id === id)?.name ?? id));
  return names.length === 0 ? item.name : `${item.name} (${names.join(', ')})`;
}

export function BurgerVendorUi({ pos, onOrderComplete, onCartChange }: BurgerVendorUiProps) {
  const [menu, setMenu] = useState<Menu>(() => pos.products());
  const [category, setCategory] = useState<string>(() => pos.products().categories[0]?.id ?? '');
  const [sheet, setSheet] = useState<{ item: MenuItem; options: Record<string, string[]> } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [upsell, setUpsell] = useState<Upsell | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'order' });

  useEffect(() => pos.onStock(() => setMenu(pos.products())), [pos]);

  const hasItems = rows.length > 0;
  useEffect(() => onCartChange?.(hasItems), [hasItems, onCartChange]);

  useEffect(() => {
    if (phase.kind !== 'done') return;
    const timer = setTimeout(() => setPhase({ kind: 'order' }), 8_000);
    return () => clearTimeout(timer);
  }, [phase]);

  // 금액은 POS가 계산한다.
  const total = useMemo(() => pos.total(rows.map((row) => row.line)), [pos, rows, menu]);
  const byId = (id: string) => menu.items.find((item) => item.id === id);
  const drinks = menu.items.filter((item) => item.category === 'DR' && !item.soldOut);
  const sides = menu.items.filter((item) => item.category === 'SD' && !item.soldOut);

  const pushRow = (item: MenuItem, options: Record<string, string[]>): number => {
    const next = [...rows, { line: { code: item.id, options, qty: 1 }, name: rowName(item, options) }];
    setRows(next);
    return next.length - 1;
  };

  const open = (item: MenuItem) => {
    if (item.soldOut) return;
    if (item.optionGroups.length === 0) {
      pushRow(item, {});
      return;
    }
    setSheet({ item, options: defaults(item) });
  };

  const toggle = (groupId: string, optionId: string) => {
    if (sheet === null) return;
    const group = sheet.item.optionGroups.find((g) => g.id === groupId)!;
    const current = sheet.options[groupId] ?? [];
    const next =
      group.max === 1 ? [optionId] : current.includes(optionId) ? current.filter((id) => id !== optionId) : current.length < group.max ? [...current, optionId] : current;
    setSheet({ ...sheet, options: { ...sheet.options, [groupId]: next } });
  };

  const addFromSheet = () => {
    if (sheet === null) return;
    const options = Object.fromEntries(Object.entries(sheet.options).filter(([, ids]) => ids.length > 0));
    const index = pushRow(sheet.item, options);
    const isBurger = sheet.item.category === 'BG';
    setSheet(null);
    // 업셀: 단품 버거면 "세트로?"부터, 세트면 음료부터.
    if (isBurger) setUpsell(options.SET?.[0] === 'COMBO' ? { kind: 'drink' } : { kind: 'set', index });
  };

  const toCombo = (index: number) => {
    setRows((current) =>
      current.map((row, i) => {
        if (i !== index) return row;
        const item = byId(row.line.code);
        const options = { ...row.line.options, SET: ['COMBO'] };
        return { line: { ...row.line, options }, name: item === undefined ? row.name : rowName(item, options) };
      }),
    );
    setUpsell({ kind: 'drink' });
  };

  const addExtra = (item: MenuItem, then: Upsell | null) => {
    pushRow(item, defaults(item));
    setUpsell(then);
  };

  const pay = async (channel: 'card' | 'phone') => {
    setPhase({ kind: 'paying', channel });
    try {
      const status = await pos.charge(channel);
      if (status !== 'approved') {
        setPhase({ kind: 'failed', status });
        return;
      }
      // 결제가 승인된 뒤에만 주문을 넣는다.
      const orderNo = `B-${pos.place(rows.map((row) => row.line)).padStart(3, '0')}`;
      const itemCount = rows.reduce((sum, row) => sum + row.line.qty, 0);
      onOrderComplete?.({ orderNo, itemCount, total });
      setRows([]);
      setPhase({ kind: 'done', orderNo });
    } catch {
      setPhase({ kind: 'failed', status: 'error' });
    }
  };

  const setQty = (index: number, qty: number) =>
    setRows((current) => (qty <= 0 ? current.filter((_, i) => i !== index) : current.map((row, i) => (i === index ? { ...row, line: { ...row.line, qty } } : row))));

  return (
    <div className="vendor-burger" data-vendor="burger">
      <aside className="vb-rail" aria-label="카테고리">
        <div className="vb-logo">
          BURGER
          <br />
          HOUSE
        </div>
        {menu.categories.map((c) => (
          <button key={c.id} type="button" className={c.id === category ? 'on' : undefined} onClick={() => setCategory(c.id)}>
            {c.name}
          </button>
        ))}
      </aside>
      <main className="vb-main">
        <header className="vb-head">
          <strong>{menu.store.name}</strong>
          <span>세트 업그레이드 +2,500원!</span>
        </header>
        <div className="vb-grid">
          {menu.items
            .filter((item) => item.category === category)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className={item.soldOut ? 'vb-item sold' : 'vb-item'}
                disabled={item.soldOut}
                data-item={item.id}
                onClick={() => open(item)}
              >
                <span className="vb-name">{item.name}</span>
                {item.description !== '' && <span className="vb-desc">{item.description}</span>}
                <span className="vb-price">{item.soldOut ? 'SOLD OUT' : won(item.price)}</span>
              </button>
            ))}
        </div>
      </main>
      <section className="vb-order" aria-label="주문 내역">
        <h2>주문 내역</h2>
        <ol>
          {rows.map((row, index) => (
            <li key={index}>
              <span>{row.name}</span>
              <span className="vb-qty">
                <button type="button" aria-label={`${row.name} 빼기`} onClick={() => setQty(index, row.line.qty - 1)}>
                  −
                </button>
                {row.line.qty}
                <button type="button" aria-label={`${row.name} 더하기`} disabled={row.line.qty >= 20} onClick={() => setQty(index, row.line.qty + 1)}>
                  +
                </button>
              </span>
            </li>
          ))}
        </ol>
        <div className="vb-total">
          합계 <strong data-total={total}>{won(total)}</strong>
        </div>
        <button type="button" className="vb-pay" disabled={rows.length === 0} onClick={() => setPhase({ kind: 'pay' })}>
          주문하기
        </button>
      </section>

      {sheet !== null && (
        <div className="vb-dim">
          <div className="vb-pop" role="dialog" aria-label={sheet.item.name}>
            <h3>{sheet.item.name}</h3>
            {sheet.item.optionGroups.map((group) => (
              <fieldset key={group.id}>
                <legend>
                  {group.name}
                  {group.min > 0 ? ' *' : ''}
                </legend>
                {group.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={(sheet.options[group.id] ?? []).includes(option.id) ? 'on' : undefined}
                    onClick={() => toggle(group.id, option.id)}
                  >
                    {option.name}
                    {option.priceDelta !== 0 && ` +${won(option.priceDelta)}`}
                  </button>
                ))}
              </fieldset>
            ))}
            <div className="vb-actions">
              <button type="button" onClick={() => setSheet(null)}>
                취소
              </button>
              <button
                type="button"
                className="vb-yes"
                disabled={sheet.item.optionGroups.some((g) => (sheet.options[g.id] ?? []).length < g.min)}
                onClick={addFromSheet}
              >
                담기
              </button>
            </div>
          </div>
        </div>
      )}

      {upsell !== null && (
        <div className="vb-dim">
          <div className="vb-pop vb-upsell" role="dialog" aria-label="추천">
            {upsell.kind === 'set' && (
              <>
                <h3>세트로 바꿀까요?</h3>
                <p>감자튀김과 음료가 함께! +{won(2_500)}</p>
                <div className="vb-actions">
                  <button type="button" onClick={() => setUpsell({ kind: 'drink' })}>
                    단품으로 할게요
                  </button>
                  <button type="button" className="vb-yes" onClick={() => toCombo(upsell.index)}>
                    세트로 변경
                  </button>
                </div>
              </>
            )}
            {upsell.kind === 'drink' && (
              <>
                <h3>음료도 함께 하시겠어요?</h3>
                <div className="vb-picks">
                  {drinks.map((item) => (
                    <button key={item.id} type="button" data-item={item.id} onClick={() => addExtra(item, { kind: 'side' })}>
                      {item.name} {won(item.price)}
                    </button>
                  ))}
                </div>
                <button type="button" className="vb-skip" onClick={() => setUpsell({ kind: 'side' })}>
                  괜찮아요
                </button>
              </>
            )}
            {upsell.kind === 'side' && (
              <>
                <h3>사이드 메뉴는 어떠세요?</h3>
                <div className="vb-picks">
                  {sides.map((item) => (
                    <button key={item.id} type="button" data-item={item.id} onClick={() => addExtra(item, null)}>
                      {item.name} {won(item.price)}
                    </button>
                  ))}
                </div>
                <button type="button" className="vb-skip" onClick={() => setUpsell(null)}>
                  괜찮아요
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {phase.kind !== 'order' && (
        <div className="vb-dim">
          <div className="vb-pop" role="dialog" aria-live="polite" aria-label="결제">
            {phase.kind === 'pay' && (
              <>
                <h3>결제 방법</h3>
                <p>
                  결제 금액 <strong>{won(total)}</strong>
                </p>
                <div className="vb-actions">
                  <button type="button" className="vb-yes" onClick={() => void pay('card')}>
                    카드 결제
                  </button>
                  <button type="button" className="vb-yes" onClick={() => void pay('phone')}>
                    모바일 결제
                  </button>
                </div>
                <button type="button" className="vb-skip" onClick={() => setPhase({ kind: 'order' })}>
                  돌아가기
                </button>
              </>
            )}
            {phase.kind === 'paying' && <h3>{phase.channel === 'card' ? '카드를 꽂거나 대 주세요' : '모바일 결제 중...'}</h3>}
            {phase.kind === 'failed' && (
              <>
                <h3>{FAIL_TEXT[phase.status]}</h3>
                <div className="vb-actions">
                  <button type="button" onClick={() => setPhase({ kind: 'order' })}>
                    주문 내역
                  </button>
                  <button type="button" className="vb-yes" onClick={() => setPhase({ kind: 'pay' })}>
                    다시 결제
                  </button>
                </div>
              </>
            )}
            {phase.kind === 'done' && (
              <>
                <h3>주문 완료!</h3>
                <strong className="vb-no" data-order-no={phase.orderNo}>
                  {phase.orderNo}
                </strong>
                <button type="button" className="vb-yes" onClick={() => setPhase({ kind: 'order' })}>
                  처음으로
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
