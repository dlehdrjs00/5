/**
 * 터치 표시 모드의 찻집·대화·결과 배치(src/ui/hubTouch.css) 회귀 검사.
 * vitest 는 node 환경이라 레이아웃을 그리지 못하므로 CSS 원문을 직접 읽는다.
 *
 * - 모든 규칙이 #app[data-input="touch"] 아래에만 걸린다 → 키보드·마우스 표시(data-input 이 없거나 "keys")는
 *   ui.css 그대로라 PC 화면이 바뀌지 않는다. 터치 규칙을 ui.css 에 섞지도 않는다(ui.css 는 다른 테스트가 원문을 센다).
 * - 손가락 대상의 최소 크기는 calc(45px / var(--ui-scale)) 를 바탕으로 한 한 변수(--ss-touch-min)로 맞춘다
 *   (#ui-layer 가 scale(var(--ui-scale)) 로 줄어들므로 설계 px 를 배율로 나눠야 화면 45 CSS px 가 된다).
 * - 키캡(키 묶음·서랍 키 범례·대화 키 안내·건너뛰기·결과 버튼의 키)은 감추기만 한다(DOM 은 그대로).
 * - 서랍을 연 동안 허브 알림은 왼쪽 열로 옮긴다(좁은 화면에서 서랍 윗줄이 가운데 알림 자리까지 올라오므로).
 * - 글자 크기·문구는 바꾸지 않는다.
 * 실제 크기(화면 45 CSS px 이상)·교차 면적·히트 테스트·탭 한 번 = click 한 번은 브라우저에서 따로 잰다.
 */
import { describe, expect, it } from 'vitest';

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}

// vitest 는 *.css 모듈을 빈 문자열로 바꾸므로 원문은 node:fs 로 직접 읽는다 (tests/scene.dungeonHudCss.test.ts 와 같은 방식).
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;
const touchCssRaw = fs.readFileSync(new URL('../src/ui/hubTouch.css', import.meta.url), 'utf8');
const uiCssRaw = fs.readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');
const hubViewSource = fs.readFileSync(new URL('../src/ui/HubView.ts', import.meta.url), 'utf8');

const TOUCH = '#app[data-input="touch"]';
const css = touchCssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

interface CssRule {
  selectors: string[];
  body: string;
}

/** 중첩 없는 규칙(선택자 { 선언 })만 모은다 */
const rules: CssRule[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: (m[1] ?? '').split(',').map((s) => s.trim().replace(/\s+/g, ' ')),
  body: m[2] ?? '',
}));

/** 선택자가 정확히 selector 인 규칙들의 선언부를 합친 것 */
function bodyOf(selector: string): string {
  return rules
    .filter((r) => r.selectors.includes(selector))
    .map((r) => r.body)
    .join(';');
}

/** 그 선택자 규칙들에서 마지막으로 선언된 속성 값 (없으면 null) */
function lastValue(selector: string, property: string): string | null {
  let value: string | null = null;
  const re = new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+)`, 'g');
  for (const m of bodyOf(selector).matchAll(re)) value = (m[1] ?? '').trim();
  return value;
}

describe('hubTouch.css — 터치 표시 모드에서만 걸린다', () => {
  it('규칙이 있고, 모든 선택자가 #app[data-input="touch"] 로 시작한다 (@media 같은 감싼 규칙도 없다)', () => {
    expect(rules.length).toBeGreaterThan(10);
    expect(css).not.toMatch(/@media|@supports|@layer|@container/);
    for (const rule of rules) {
      for (const selector of rule.selectors) expect(selector.startsWith(`${TOUCH} `), selector).toBe(true);
    }
  });

  it('ui.css 에는 data-input 선택자를 넣지 않는다 (PC 화면과 ui.css 원문 테스트를 건드리지 않는다)', () => {
    expect(uiCssRaw).not.toMatch(/data-input/);
  });

  it('HubView 가 이 파일을 불러온다', () => {
    expect(hubViewSource).toMatch(/^import '\.\/hubTouch\.css';$/m);
  });

  it('!important 를 쓰지 않는다 — hidden 속성(ui.css 의 display: none !important)이 계속 이긴다', () => {
    expect(css).not.toMatch(/!important/);
  });

  it('글자 크기·글꼴·문구는 바꾸지 않는다 (자리와 크기만 바꾼다)', () => {
    expect(css).not.toMatch(/(?:^|[;{\s])(?:font|font-size|font-family|font-weight|line-height|letter-spacing|content)\s*:/);
  });
});

describe('hubTouch.css — 손가락 대상은 화면 45 CSS px 이상', () => {
  it('최소 크기 변수는 #ui-layer 에서 calc(45px / var(--ui-scale…)) 로 정한다 (배율 변수가 정의된 요소에서 계산)', () => {
    const min = lastValue(`${TOUCH} #ui-layer`, '--ss-touch-min');
    expect(min).not.toBeNull();
    expect(min).toMatch(/^calc\(45px \/ var\(--ui-scale(?:, 1)?\)/);
    // 나란히 놓인 대상 사이 띄움도 화면 px 기준
    expect(lastValue(`${TOUCH} #ui-layer`, '--ss-touch-gap')).toMatch(/^calc\(8px \/ var\(--ui-scale(?:, 1)?\)/);
  });

  it('캐릭터 선택·출격·강화 상점·닫기·구매·저장 초기화·결과 확인의 너비·높이가 최소 크기 변수를 따른다', () => {
    const usesMin = (value: string | null): boolean => value !== null && value.includes('var(--ss-touch-min)');
    const cases: Array<[string, string[]]> = [
      ['.ss-hub__select', ['min-width', 'height']],
      ['.ss-hub__shop-close', ['min-width', 'height']],
      ['.ss-hub__reset', ['min-width', 'height']],
      ['.ss-hub__buy', ['min-width', 'height']],
      ['.ss-result__btn', ['min-width', 'min-height']],
    ];
    for (const [selector, props] of cases) {
      for (const prop of props) expect(usesMin(lastValue(`${TOUCH} ${selector}`, prop)), `${selector} ${prop}`).toBe(true);
    }
    // [출격]·[강화 상점]은 한 규칙에서 높이를 맞춘다 (너비는 원래 212·184 로 이미 넉넉하다)
    const actions = rules.find((r) => r.selectors.includes(`${TOUCH} .ss-hub__depart-btn`));
    expect(actions?.selectors).toContain(`${TOUCH} .ss-hub__shop-toggle`);
    expect(usesMin(/height\s*:\s*([^;]+)/.exec(actions?.body ?? '')?.[1] ?? null)).toBe(true);
  });

  it('[건너뛰기]는 최소 크기 이상의 폭으로 대화 상자 밖(오른쪽)에 선다 — 대화 상자는 그만큼 좁아진다', () => {
    expect(lastValue(`${TOUCH} .ss-hub__dialogue`, '--ss-touch-skip-w')).toMatch(/var\(--ss-touch-min\)/);
    const skip = `${TOUCH} .ss-hub__dialogue .ss-dialogue__skip`;
    expect(lastValue(skip, 'width')).toBe('var(--ss-touch-skip-w)');
    expect(lastValue(skip, 'min-height')).toBe('var(--ss-touch-min)');
    expect(lastValue(skip, 'right')).toBe('calc(-1 * (var(--ss-touch-skip-w) + var(--ss-touch-gap)))');
    const panel = `${TOUCH} .ss-hub__dialogue .ss-dialogue__panel:has(> .ss-dialogue__skip:not([hidden]))`;
    expect(lastValue(panel, 'right')).toBe('calc(var(--ss-touch-skip-w) + var(--ss-touch-gap))');
  });

  it('출격 안내는 아래 끝을 고정한 채 버튼 줄만큼 자라고, 서랍은 그 위로 올라간다', () => {
    expect(lastValue(`${TOUCH} #ui-layer`, '--ss-touch-brief-h')).toBe('max(184px, calc(132px + var(--ss-touch-min)))');
    expect(lastValue(`${TOUCH} .ss-hub__brief`, 'height')).toBe('var(--ss-touch-brief-h)');
    expect(lastValue(`${TOUCH} .ss-hub__brief`, 'bottom')).toBe('16px');
    expect(lastValue(`${TOUCH} .ss-hub__shop`, 'bottom')).toMatch(/var\(--ss-touch-brief-h\)/);
  });
});

describe('hubTouch.css — 좁은 화면의 강화 상점 서랍', () => {
  it('강화 항목은 가로로 나란히 놓고, 넘칠 때만 목록이 세로로 스크롤한다 (목록에 data-touch-scroll)', () => {
    const list = `${TOUCH} .ss-hub__upgrades`;
    expect(lastValue(list, 'grid-auto-flow')).toBe('column');
    expect(lastValue(list, 'overflow-y')).toBe('auto');
    expect(hubViewSource).toMatch(/className: 'ss-hub__upgrades', dataset: \{ touchScroll: '' \}/);
  });

  it('설명의 2줄 말줄임을 풀어 좁은 칸에서도 글이 잘리지 않는다', () => {
    const desc = `${TOUCH} .ss-hub__upgrade-desc`;
    expect(lastValue(desc, '-webkit-line-clamp')).toBe('none');
    expect(lastValue(desc, 'overflow')).toBe('visible');
  });

  it('서랍을 연 동안 허브 알림은 왼쪽 열(x 24~408)로 옮겨 서랍 윗줄을 덮지 않고, 긴 알림은 말줄임 대신 줄을 바꾼다', () => {
    const open = `${TOUCH} .ss-screen[data-screen="hub"]:has(.ss-hub.is-shop-open)`;
    expect(lastValue(`${open} .ss-toasts`, 'left')).toBe('24px');
    expect(lastValue(`${open} .ss-toasts`, 'width')).toBe('384px');
    expect(lastValue(`${open} .ss-toasts`, 'margin-left')).toBe('0');
    expect(lastValue(`${open} .ss-toast__text`, 'white-space')).toBe('normal');
    expect(lastValue(`${open} .ss-toast__text`, 'word-break')).toBe('keep-all');
  });
});

describe('hubTouch.css — 키캡 감추기', () => {
  it('찻집의 키캡·키 묶음·서랍 키 범례·대화 키 안내·건너뛰기와 결과 버튼의 키를 display: none 으로 감춘다', () => {
    const hidden = rules.filter((r) => /display\s*:\s*none/.test(r.body)).flatMap((r) => r.selectors);
    for (const target of [
      '.ss-screen[data-screen="hub"] .ss-key',
      '.ss-hub__keycaps',
      '.ss-hub__keys',
      '.ss-hub__talk-key',
      '.ss-dialogue__skip .ss-key',
      '.ss-result__btn .ss-key',
    ]) {
      expect(hidden, target).toContain(`${TOUCH} ${target}`);
    }
  });
});
