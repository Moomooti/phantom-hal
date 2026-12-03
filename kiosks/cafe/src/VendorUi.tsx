import { useEffect, useMemo, useState } from 'react';
import type { Menu, MenuItem, OptionGroup } from '@phantom-hal/protocol';
import type { CafeChargeStatus, CafeLine, CafePos } from './pos';

/**
 * 하루카페의 원래 키오스크 화면(vendor UI). [설계서 보완] 설계서 "세션이 끝나면 원래 화면으로 돌아간다"의 그 "원래 화면"이다.
 * 표준 메뉴(같은 데이터)를 쓰지만 화면은 일부러 다르다: 세로형, 위에 프로모션 배너, 작은 글씨, 분류 탭이 많고,
 * 옵션은 단계마다 팝업이 겹쳐 뜬다. 폰 없이도 이 화면만으로 주문과 가상 결제가 끝까지 된다(POS를 직접 부른다).
 */
export interface VendorOrder {
  orderNo: string;
  itemCount: number;
  total: number;
}

export interface CafeVendorUiProps {
  pos: CafePos;
  /** 주문이 POS에 들어갔다(영수증 출력 등). */
  onOrderComplete?: (order: VendorOrder) => void;
  /** 장바구니에 담긴 것이 있는지(바뀔 때마다, 처음 그릴 때도). HAL로 바뀔 때 버릴 주문이 있었는지 아는 데 쓴다. */
  onCartChange?: (hasItems: boolean) => void;
}

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

/** 분류 탭(많다). 실제 분류는 커피·빵 둘뿐이라 나머지는 이 가게 화면의 묶음이다. */
const TABS: { id: string; label: string; pick: (item: MenuItem) => boolean }[] = [
  { id: 'all', label: '전체', pick: () => true },
  { id: 'best', label: '추천', pick: (item) => ['americano', 'latte'].includes(item.id) },
  { id: 'new', label: '신메뉴', pick: (item) => item.id === 'ciabatta' },
  { id: 'coffee', label: '커피', pick: (item) => item.category === 'coffee' },
  { id: 'noncoffee', label: '논커피', pick: () => false },
  { id: 'tea', label: '티', pick: () => false },
  { id: 'bakery', label: '베이커리', pick: (item) => item.category === 'bread' },
  { id: 'dessert', label: '디저트', pick: (item) => item.id === 'scone' },
  { id: 'md', label: 'MD상품', pick: () => false },
];

const BANNERS = [
  { title: '오늘의 원두 · 에티오피아 예가체프', sub: '아메리카노 큰 것 +500원' },
  { title: '아침 세트', sub: '커피 + 베이커리 함께 주문하세요' },
  { title: '하루카페 멤버십', sub: '스탬프 10개 모으면 음료 1잔' },
];

interface Draft {
  item: MenuItem;
  selections: Record<string, string[]>;
  quantity: number;
  /** 지금 보이는 단계(옵션 그룹 번호, 마지막은 수량). */
  step: number;
}

interface CartRow {
  line: CafeLine;
  name: string;
  options: string[];
}

type Phase =
  | { kind: 'order' }
  | { kind: 'pay' }
  | { kind: 'paying'; channel: 'card' | 'phone' }
  | { kind: 'done'; orderNo: string }
  | { kind: 'failed'; status: CafeChargeStatus | 'error' };

const FAIL_TEXT: Record<string, string> = {
  declined: '카드 승인이 거절되었습니다.',
  cancelled: '결제가 취소되었습니다.',
  timeout: '결제 시간이 지났습니다.',
  error: '결제 중 오류가 발생했습니다.',
};

export function CafeVendorUi({ pos, onOrderComplete, onCartChange }: CafeVendorUiProps) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [tab, setTab] = useState('all');
  const [banner, setBanner] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cart, setCart] = useState<CartRow[]>([]);
  const [total, setTotal] = useState(0);
  const [takeout, setTakeout] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'order' });

  // 메뉴는 POS에서 받고, 품절·가격이 바뀌면 다시 받는다.
  useEffect(() => {
    let live = true;
    const load = () => void pos.exportMenu().then((next) => live && setMenu(next));
    load();
    const unsubscribe = pos.subscribe(load);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [pos]);

  useEffect(() => {
    const timer = setInterval(() => setBanner((n) => (n + 1) % BANNERS.length), 5_000);
    return () => clearInterval(timer);
  }, []);

  const hasItems = cart.length > 0;
  useEffect(() => onCartChange?.(hasItems), [hasItems, onCartChange]);

  // 금액은 POS가 계산한다.
  useEffect(() => {
    let live = true;
    if (cart.length === 0) setTotal(0);
    else void pos.quote(cart.map((row) => row.line)).then((quoted) => live && setTotal(quoted.total), () => live && setTotal(0));
    return () => {
      live = false;
    };
  }, [cart, pos]);

  // 주문번호 화면은 잠시 뒤 처음으로 돌아간다.
  useEffect(() => {
    if (phase.kind !== 'done') return;
    const timer = setTimeout(() => setPhase({ kind: 'order' }), 8_000);
    return () => clearTimeout(timer);
  }, [phase]);

  const items = useMemo(() => (menu?.items ?? []).filter((item) => (TABS.find((t) => t.id === tab) ?? TABS[0]!).pick(item)), [menu, tab]);

  if (menu === null) return <div className="vendor-cafe" data-vendor="cafe" />;

  const open = (item: MenuItem) => {
    if (item.soldOut) return;
    setDraft({ item, selections: {}, quantity: 1, step: 0 });
  };
  const groups = draft?.item.optionGroups ?? [];
  const stepCount = groups.length + 1; // 옵션 그룹들 + 수량

  const choose = (group: OptionGroup, optionId: string) => {
    if (draft === null) return;
    const current = draft.selections[group.id] ?? [];
    const next =
      group.max === 1
        ? [optionId]
        : current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : current.length < group.max
            ? [...current, optionId]
            : current;
    const selections = { ...draft.selections, [group.id]: next };
    // 하나만 고르는 그룹은 고르면 바로 다음 팝업이 겹쳐 뜬다.
    setDraft({ ...draft, selections, step: group.max === 1 ? Math.min(draft.step + 1, stepCount - 1) : draft.step });
  };

  const add = () => {
    if (draft === null) return;
    const options = draft.item.optionGroups.flatMap((group) =>
      (draft.selections[group.id] ?? []).map((id) => group.options.find((option) => option.id === id)?.name ?? id),
    );
    const selections = Object.fromEntries(Object.entries(draft.selections).filter(([, ids]) => ids.length > 0));
    setCart([...cart, { line: { sku: draft.item.id, options: selections, qty: draft.quantity }, name: draft.item.name, options }]);
    setDraft(null);
  };

  const pay = async (channel: 'card' | 'phone') => {
    setPhase({ kind: 'paying', channel });
    try {
      const { status } = await pos.charge({ channel, total });
      if (status !== 'approved') {
        setPhase({ kind: 'failed', status });
        return;
      }
      // 결제가 승인된 뒤에만 주문을 넣는다.
      const { orderNo } = await pos.placeOrder({ lines: cart.map((row) => row.line), takeout });
      const itemCount = cart.reduce((sum, row) => sum + row.line.qty, 0);
      onOrderComplete?.({ orderNo, itemCount, total });
      setCart([]);
      setPhase({ kind: 'done', orderNo });
    } catch {
      setPhase({ kind: 'failed', status: 'error' });
    }
  };

  const count = cart.reduce((sum, row) => sum + row.line.qty, 0);
  const shown = BANNERS[banner]!;

  return (
    <div className="vendor-cafe" data-vendor="cafe">
      <header className="vc-top">
        <span className="vc-logo">HARU CAFE</span>
        <span className="vc-store">{menu.store.name}</span>
      </header>
      <section className="vc-banner" aria-label="프로모션">
        <strong>{shown.title}</strong>
        <span>{shown.sub}</span>
        <span className="vc-dots" aria-hidden="true">
          {BANNERS.map((b, i) => (
            <i key={b.title} className={i === banner ? 'on' : undefined} />
          ))}
        </span>
      </section>
      <nav className="vc-tabs" aria-label="분류">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={t.id === tab ? 'on' : undefined} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <main className="vc-grid">
        {items.length === 0 && <p className="vc-empty">준비 중인 메뉴입니다.</p>}
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.soldOut ? 'vc-item sold' : 'vc-item'}
            disabled={item.soldOut}
            data-item={item.id}
            onClick={() => open(item)}
          >
            <span className="vc-thumb" aria-hidden="true">{item.name.slice(0, 1)}</span>
            <span className="vc-name">{item.name}</span>
            <span className="vc-price">{item.soldOut ? '품절' : won(item.price)}</span>
          </button>
        ))}
      </main>
      <footer className="vc-cart">
        <div className="vc-cart-list">
          {cart.length === 0 ? (
            <span className="vc-muted">메뉴를 선택해 주세요.</span>
          ) : (
            cart.map((row, index) => (
              <span key={index} className="vc-chip">
                {row.name}
                {row.options.length > 0 && `(${row.options.join('/')})`} ×{row.line.qty}
                <button type="button" aria-label={`${row.name} 삭제`} onClick={() => setCart(cart.filter((_, i) => i !== index))}>
                  ✕
                </button>
              </span>
            ))
          )}
        </div>
        <div className="vc-cart-sum">
          <span>
            총 {count}개 <strong>{won(total)}</strong>
          </span>
          <button type="button" className="vc-pay" disabled={cart.length === 0} onClick={() => setPhase({ kind: 'pay' })}>
            결제하기
          </button>
        </div>
      </footer>

      {/* 옵션 팝업: 단계마다 하나씩 겹쳐 뜬다 */}
      {draft !== null &&
        Array.from({ length: draft.step + 1 }, (_, step) => {
          const group = groups[step];
          const top = step === draft.step;
          return (
            <div key={step} className={top ? 'vc-modal top' : 'vc-modal under'} style={{ ['--depth' as string]: step }} role="dialog" aria-label={group?.name ?? '수량'}>
              <div className="vc-modal-head">
                <strong>{draft.item.name}</strong>
                <span>
                  {step + 1}/{stepCount} {group === undefined ? '수량 선택' : `${group.name}${group.min > 0 ? ' (필수)' : ' (선택)'}`}
                </span>
                <button type="button" aria-label="닫기" onClick={() => setDraft(null)}>
                  ✕
                </button>
              </div>
              {group !== undefined ? (
                <>
                  <div className="vc-options">
                    {group.options.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={(draft.selections[group.id] ?? []).includes(option.id) ? 'on' : undefined}
                        disabled={!top}
                        onClick={() => choose(group, option.id)}
                      >
                        {option.name}
                        {option.priceDelta !== 0 && <small> +{won(option.priceDelta)}</small>}
                      </button>
                    ))}
                  </div>
                  {top && group.max !== 1 && (
                    <button
                      type="button"
                      className="vc-next"
                      disabled={(draft.selections[group.id] ?? []).length < group.min}
                      onClick={() => setDraft({ ...draft, step: draft.step + 1 })}
                    >
                      {(draft.selections[group.id] ?? []).length === 0 ? '선택 안 함' : '다음'}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="vc-qty">
                    <button type="button" disabled={draft.quantity <= 1} onClick={() => setDraft({ ...draft, quantity: draft.quantity - 1 })}>
                      −
                    </button>
                    <span>{draft.quantity}</span>
                    <button type="button" disabled={draft.quantity >= 20} onClick={() => setDraft({ ...draft, quantity: draft.quantity + 1 })}>
                      +
                    </button>
                  </div>
                  <button type="button" className="vc-next" onClick={add}>
                    장바구니 담기
                  </button>
                </>
              )}
              {top && step > 0 && (
                <button type="button" className="vc-back" onClick={() => setDraft({ ...draft, step: draft.step - 1 })}>
                  이전 단계
                </button>
              )}
            </div>
          );
        })}

      {phase.kind === 'pay' && (
        <div className="vc-modal top" role="dialog" aria-label="결제">
          <div className="vc-modal-head">
            <strong>결제 수단 선택</strong>
            <span>{won(total)}</span>
          </div>
          <div className="vc-options">
            <button type="button" className={!takeout ? 'on' : undefined} onClick={() => setTakeout(false)}>
              매장
            </button>
            <button type="button" className={takeout ? 'on' : undefined} onClick={() => setTakeout(true)}>
              포장
            </button>
          </div>
          <div className="vc-options">
            <button type="button" onClick={() => void pay('card')}>
              💳 신용카드
            </button>
            <button type="button" onClick={() => void pay('phone')}>
              📱 간편결제
            </button>
          </div>
          <button type="button" className="vc-back" onClick={() => setPhase({ kind: 'order' })}>
            취소
          </button>
        </div>
      )}
      {phase.kind === 'paying' && (
        <div className="vc-modal top" role="dialog" aria-live="polite">
          <strong>{phase.channel === 'card' ? '카드를 리더기에 대 주세요' : '간편결제 진행 중입니다'}</strong>
        </div>
      )}
      {phase.kind === 'failed' && (
        <div className="vc-modal top" role="alertdialog">
          <strong>{FAIL_TEXT[phase.status] ?? FAIL_TEXT.error}</strong>
          <button type="button" className="vc-next" onClick={() => setPhase({ kind: 'pay' })}>
            다시 결제
          </button>
          <button type="button" className="vc-back" onClick={() => setPhase({ kind: 'order' })}>
            주문으로
          </button>
        </div>
      )}
      {phase.kind === 'done' && (
        <div className="vc-modal top vc-done" role="dialog" aria-live="polite">
          <span>주문이 완료되었습니다</span>
          <strong data-order-no={phase.orderNo}>{phase.orderNo}</strong>
          <button type="button" className="vc-next" onClick={() => setPhase({ kind: 'order' })}>
            처음으로
          </button>
        </div>
      )}
    </div>
  );
}
