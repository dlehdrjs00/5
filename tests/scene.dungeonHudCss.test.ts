/**
 * 던전 HUD 스타일 회귀 검사 (vitest 는 node 환경이라 레이아웃을 그리지 못하므로 ui.css 규칙을 직접 읽는다).
 *
 * - 보스 HP 바는 월드 영역(--world-*) 기준 좌표로 놓이지 않는다 — 상단 바 진행 영역 안에 있어 위쪽 벽 근처의
 *   적 탄·보스·플레이어를 가리지 않는다. 토스트도 보스 바 때문에 자리를 옮기지 않는다.
 * - HUD 초상화(192×256 → 96×128 축소)만 부드러운 축소, 확대·1배 표시(허브·결과·컷인)는 pixelated.
 * 실제 배치(바 사각형이 월드 뷰포트와 겹치지 않음, 1px 선 보존)는 브라우저에서 따로 측정한다.
 */
import { describe, expect, it } from 'vitest';

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}

// vitest 는 *.css 모듈을 (?raw 를 붙여도) 빈 문자열로 바꾸므로 원문은 node:fs 로 직접 읽는다.
// @types/node 없이 타입 검사를 통과하도록 지정자를 상수로 두고 동적 import 한다 (테스트는 node 환경).
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;
const uiCss = fs.readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');

const css = uiCss.replace(/\/\*[\s\S]*?\*\//g, '');

interface CssRule {
  selectors: string[];
  body: string;
}

/** 중첩 없는 규칙(선택자 { 선언 })만 모은다 (@keyframes 의 from/to 등도 같이 잡히지만 선택자가 달라 섞이지 않는다) */
const rules: CssRule[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: (m[1] ?? '').split(',').map((s) => s.trim().replace(/\s+/g, ' ')),
  body: m[2] ?? '',
}));

/** 선택자 목록에 selector 가 정확히 들어 있는 규칙들의 선언부 */
function bodiesOf(selector: string): string[] {
  return rules.filter((r) => r.selectors.includes(selector)).map((r) => r.body);
}

/** 그 선택자 규칙들에서 마지막으로 선언된 속성 값 (없으면 null) */
function lastValue(selector: string, property: string): string | null {
  let value: string | null = null;
  const re = new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+)`, 'g');
  for (const body of bodiesOf(selector)) {
    for (const m of body.matchAll(re)) value = (m[1] ?? '').trim();
  }
  return value;
}

describe('보스 HP 바 위치 (월드 영역을 덮지 않는다)', () => {
  it('.ss-boss 는 월드 영역 변수(--world-*)로 좌표를 잡지 않고 절대 배치하지 않는다', () => {
    const bodies = bodiesOf('.ss-boss');
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) expect(body).not.toMatch(/--world-/);
    expect(lastValue('.ss-boss', 'position')).not.toBe('absolute');
  });

  it('보스 바가 떠 있을 때 토스트 자리를 옮기는 규칙이 없다', () => {
    const moved = rules.filter((r) => r.selectors.some((s) => s.includes('.ss-boss') && s.includes('.ss-toasts')));
    expect(moved).toEqual([]);
  });
});

describe('LD 포트레이트 축소·확대 렌더링', () => {
  it('HUD 초상화(0.5배 축소)만 부드럽게 축소한다', () => {
    expect(lastValue('.ss-hud__portrait .ss-portrait__img', 'image-rendering')).toBe('auto');
  });

  it('공용 포트레이트(허브 2배·결과 1배)와 컷인(1배)은 pixelated 를 유지한다', () => {
    expect(lastValue('.ss-portrait__img', 'image-rendering')).toBe('pixelated');
    expect(lastValue('.ss-cutin__img', 'image-rendering')).toBe('pixelated');
  });
});
