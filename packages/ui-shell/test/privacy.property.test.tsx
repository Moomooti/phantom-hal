// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildView, UiShell } from '../src/index';
import { freshInputArb, MODE_NAMES } from './arbitraries';
import { callCount, makeSpies, propsFromInput } from './dom';
import { checkProperty } from './property';

/** 그려진 HTML에서 보이는 글자와 속성 값을 모두 포함한 문자열(대소문자 구분 없이 비교한다). */
const lower = (html: string): string => html.toLowerCase();

describe('키오스크 화면 안전: 속성 기반 테스트', () => {
  it('U2. 어떤 입력에서도 화면의 글, 접근성 이름, 속성 어디에도 모드 이름이 없다(키오스크와 폰 모두)', () => {
    checkProperty(freshInputArb, (input) => {
      const spies = makeSpies();
      const html = lower(renderToStaticMarkup(<UiShell {...propsFromInput(input, spies)} />));
      for (const name of MODE_NAMES) {
        expect(html, `${input.layout} 화면에 "${name}"`).not.toContain(name.toLowerCase());
      }
      // 뷰 모델에도 모드 이름이 없다.
      const json = lower(JSON.stringify(buildView(input)));
      for (const name of MODE_NAMES) expect(json).not.toContain(name.toLowerCase());
    });
  });

  it('U2. 가린 키오스크는 글자도 id도 금액도 버튼도 그리지 않는다', () => {
    let covered = 0;
    checkProperty(freshInputArb, (input) => {
      const spies = makeSpies();
      const html = renderToStaticMarkup(<UiShell {...propsFromInput({ ...input, layout: 'kiosk' }, spies)} />);
      const isCovered = input.state.cover && input.state.pairing.status !== 'pending';
      if (!isCovered) return;
      covered += 1;
      expect(html).toMatch(/^<div class="[^"]*is-covered[^"]*" data-layout="kiosk" aria-hidden="true"><\/div>$/);
      expect(html).not.toContain('data-id');
      expect(html).not.toContain('data-amount');
      expect(html).not.toContain('<button');
      expect(html, '글자가 없어야 한다').not.toMatch(/>[^<]+</);
    });
    expect(covered).toBeGreaterThan(0);
  });

  it('U6. 연결 확인 대기: 코드와 확인 버튼(키오스크)만 그리고, 메뉴나 장바구니나 가게 이름을 그리지 않는다', () => {
    let pending = 0;
    checkProperty(freshInputArb, (input) => {
      if (input.state.pairing.status !== 'pending') return;
      pending += 1;
      const spies = makeSpies();
      const html = renderToStaticMarkup(<UiShell {...propsFromInput(input, spies)} />);
      expect(html).toContain(`<output class="pairing-code">${input.state.pairing.status === 'pending' ? input.state.pairing.code : ''}</output>`);
      expect(html).not.toContain('data-id');
      expect(html).not.toContain('data-amount');
      expect(html).not.toContain('<footer');
      expect(html).not.toContain('<header');
      expect(html.includes('<button')).toBe(input.layout === 'kiosk');
    });
    expect(pending).toBeGreaterThan(0);
  });

  it('U3. 그리는 도중에는 intent도 콜백도 부르지 않는다', () => {
    checkProperty(freshInputArb, (input) => {
      const spies = makeSpies();
      renderToStaticMarkup(<UiShell {...propsFromInput(input, spies)} />);
      expect(callCount(spies)).toBe(0);
    });
  });
});
