/**
 * 화면 좌표 조작부 배치(src/systems/touch/touchLayout.ts).
 * - 안전 틀 = 뷰포트에서 각 변 max(inset, 8). W ≥ 600 이면 스틱 패드 128(공격 64·작은 버튼 52), 미만이면 116(60·48).
 * - 대상 뷰포트(568×320 · 568×270 · 640×360 · 844×390 · 915×412 · 1180×820)와 비대칭 inset 에서:
 *   버튼끼리 교차 0, 버튼은 오른쪽 패드·안전 틀 안, 가운데 안내와 양 패드 간격 ≥ 8, 모든 버튼 ≥ 44px,
 *   안내 상자(최대 3줄 높이)가 패드·버튼과 겹치지 않음.
 * - 히트 테스트: 버튼 먼저, 다음 왼쪽 패드(스틱), 그 밖은 null.
 * - 비정상 입력(NaN·음수·누락)에서 예외 없이 유한한 값.
 */
import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/config/layout';
import raw from '../src/data/sunshower_mvp.json';
import type { Rules } from '../src/types/gameData';
import { stickIdleVisual } from '../src/systems/touch/stick';
import {
  TOUCH_LAYOUT,
  computeTouchLayout,
  hitTestZone,
  intersectionArea,
  type Insets,
  type Rect,
  type TouchLayout,
  type ViewportMetrics,
} from '../src/systems/touch/touchLayout';

const VIEWPORTS: ReadonlyArray<[number, number]> = [
  [568, 320],
  [568, 270],
  [640, 360],
  [844, 390],
  [915, 412],
  [1180, 820],
];

const ZERO: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const INSET_CASES: ReadonlyArray<[string, Insets]> = [
  ['inset 0', ZERO],
  ['왼쪽 노치 + 하단 바', { top: 0, right: 0, bottom: 21, left: 47 }],
  ['오른쪽 노치 + 하단 바', { top: 0, right: 47, bottom: 21, left: 0 }],
  ['양쪽 노치', { top: 0, right: 59, bottom: 21, left: 59 }],
  ['작은 inset(8 미만)', { top: 3, right: 5, bottom: 2, left: 7 }],
  ['세로 바 위쪽', { top: 24, right: 0, bottom: 0, left: 44 }],
];

const metrics = (width: number, height: number, insets: Insets = ZERO): ViewportMetrics => ({ width, height, insets });

function buttons(l: TouchLayout): Array<[string, Rect]> {
  return [
    ['attack', l.attack.hit],
    ['dodge', l.dodge.hit],
    ['skill', l.skill.hit],
    ['ultimate', l.ultimate.hit],
    ['interact', l.interact.hit],
  ];
}

function promptRect(l: TouchLayout): Rect {
  return { x: l.prompt.x, y: l.prompt.bottom - l.prompt.maxHeight, width: l.prompt.width, height: l.prompt.maxHeight };
}

function contains(outer: Rect, inner: Rect): boolean {
  const e = 1e-9;
  return (
    inner.x >= outer.x - e &&
    inner.y >= outer.y - e &&
    inner.x + inner.width <= outer.x + outer.width + e &&
    inner.y + inner.height <= outer.y + outer.height + e
  );
}

function allFinite(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  if (value !== null && typeof value === 'object') return Object.values(value).every(allFinite);
  return false;
}

describe('기본 배치 규칙', () => {
  it('안전 틀은 각 변 max(inset, 8)', () => {
    const l = computeTouchLayout(metrics(844, 390, { top: 0, right: 3, bottom: 21, left: 47 }));
    expect(l.frame).toEqual({ x: 47, y: 8, width: 844 - 47 - 8, height: 390 - 8 - 21 });
    expect(l.W).toBe(l.frame.width);
  });

  it('W ≥ 600 이면 128·64·52, 미만이면 116·60·48', () => {
    const wide = computeTouchLayout(metrics(616, 360)); // W = 600
    expect(wide.compact).toBe(false);
    expect(wide.pad).toBe(TOUCH_LAYOUT.pad);
    expect(wide.attack.r * 2).toBe(64);
    expect(wide.skill.r * 2).toBe(52);
    expect(wide.interact.r * 2).toBe(52);
    const narrow = computeTouchLayout(metrics(615, 360)); // W = 599
    expect(narrow.compact).toBe(true);
    expect(narrow.pad).toBe(TOUCH_LAYOUT.padCompact);
    expect(narrow.attack.r * 2).toBe(60);
    expect(narrow.skill.r * 2).toBe(48);
    expect(narrow.interact.r * 2).toBe(48);
  });

  it('패드는 안전 틀 양 끝 아래, 공격은 오른쪽 아래 모서리, 상호작용은 회피의 왼쪽', () => {
    const l = computeTouchLayout(metrics(844, 390));
    const fr = l.frame.x + l.frame.width;
    const fb = l.frame.y + l.frame.height;
    expect(l.leftPad).toEqual({ x: 8, y: fb - 128, width: 128, height: 128 });
    expect(l.rightPad).toEqual({ x: fr - 182, y: fb - 148, width: 182, height: 148 });
    expect(l.attack.hit.x + l.attack.hit.width).toBe(fr);
    expect(l.attack.hit.y + l.attack.hit.height).toBe(fb);
    expect(l.dodge.hit.x - (l.interact.hit.x + l.interact.hit.width)).toBe(TOUCH_LAYOUT.buttonGap);
    expect(l.dodge.cy).toBe(l.interact.cy);
  });

  it('공격 중심의 부채꼴에서 회피·궁극기 자리·스킬을 45도 간격으로 배치한다', () => {
    for (const [w, h] of VIEWPORTS) {
      const { attack, dodge, ultimate, skill, compact } = computeTouchLayout(metrics(w, h));
      const radius = compact ? 82 : 90;
      expect(attack.hit.x - (dodge.cx + dodge.r)).toBe(compact ? 6 : 7);
      expect(dodge.cy).toBe(attack.cy);
      expect(skill.cx).toBe(attack.cx);
      expect(skill.cy).toBe(attack.cy - radius);
      const dx = attack.cx - ultimate.cx;
      const dy = attack.cy - ultimate.cy;
      expect(dx).toBe(dy);
      expect(dx).toBeGreaterThan(0);
      expect(Math.abs(Math.hypot(dx, dy) - radius)).toBeLessThan(0.6);
      expect([dodge.r, ultimate.r, skill.r]).toEqual(Array(3).fill(compact ? 24 : 26));
      expect(attack.r).toBeGreaterThan(skill.r);
    }
  });

  it('히트 영역은 원의 외접 정사각형', () => {
    const l = computeTouchLayout(metrics(640, 360));
    for (const b of [l.attack, l.dodge, l.ultimate, l.skill, l.interact]) {
      expect(b.hit).toEqual({ x: b.cx - b.r, y: b.cy - b.r, width: b.r * 2, height: b.r * 2 });
    }
  });

  it('가운데 안내는 양 패드에서 8px 비우고 최대 480px까지, 아래 변 = 안전 틀 아래 변, 최대 3줄(66px)', () => {
    for (const [w, h] of VIEWPORTS) {
      const l = computeTouchLayout(metrics(w, h));
      expect(l.prompt.width).toBe(Math.min(480, l.W - l.leftPad.width - l.rightPad.width - 16));
      if (l.W >= 480 + 2 * (l.rightPad.width + 8)) {
        expect(l.prompt.x + l.prompt.width / 2).toBeCloseTo(l.frame.x + l.W / 2, 9);
      }
      expect(l.prompt.bottom).toBe(l.frame.y + l.frame.height);
      expect(l.prompt.maxHeight).toBe(18 * 3 + 6 * 2);
    }
    // 568×320 은 W = 552, 왼쪽 116·오른쪽 168 → 252
    expect(computeTouchLayout(metrics(568, 320)).prompt.width).toBe(252);
    // 1180×820 은 480 으로 묶인다
    expect(computeTouchLayout(metrics(1180, 820)).prompt.width).toBe(480);
  });
});

describe('대상 뷰포트 × inset 에서의 불변식', () => {
  for (const [w, h] of VIEWPORTS) {
    for (const [name, insets] of INSET_CASES) {
      it(`${w}×${h} ${name}`, () => {
        const l = computeTouchLayout(metrics(w, h, insets));
        const list = buttons(l);
        // 활성 3개와 가상 4번째 슬롯, 상황별 상호작용까지 모두 함께 있을 때도 교차 0
        for (let i = 0; i < list.length; i += 1) {
          for (let j = i + 1; j < list.length; j += 1) {
            expect(intersectionArea(list[i]![1], list[j]![1]), `${list[i]![0]}∩${list[j]![0]}`).toBe(0);
          }
        }
        for (const [label, rect] of list) {
          // 예약 슬롯을 눌러도 다른 동작으로 전달되지 않는다.
          expect(hitTestZone(l, rect.x + rect.width / 2, rect.y + rect.height / 2)).toBe(
            label === 'ultimate' ? null : label,
          );
          // 오른쪽 패드·안전 틀·뷰포트 안
          expect(contains(l.rightPad, rect), `${label} ⊂ 오른쪽 패드`).toBe(true);
          expect(contains(l.frame, rect), `${label} ⊂ 안전 틀`).toBe(true);
          // 44px 이상
          expect(rect.width).toBeGreaterThanOrEqual(44);
          expect(rect.height).toBeGreaterThanOrEqual(44);
          // 왼쪽 패드(스틱)와 겹치지 않음
          expect(intersectionArea(rect, l.leftPad), `${label}∩스틱`).toBe(0);
        }
        expect(contains(l.frame, l.leftPad)).toBe(true);
        expect(l.leftPad.width).toBeGreaterThanOrEqual(44);
        // 안내와 양 패드 간격 ≥ 8
        expect(l.prompt.x - (l.leftPad.x + l.leftPad.width)).toBeGreaterThanOrEqual(8 - 1e-9);
        expect(l.rightPad.x - (l.prompt.x + l.prompt.width)).toBeGreaterThanOrEqual(8 - 1e-9);
        // 안내 상자(3줄 높이까지)는 패드·버튼과 교차 0, 안전 틀 안
        const pr = promptRect(l);
        expect(intersectionArea(pr, l.leftPad)).toBe(0);
        expect(intersectionArea(pr, l.rightPad)).toBe(0);
        for (const [, rect] of list) expect(intersectionArea(pr, rect)).toBe(0);
        expect(contains(l.frame, pr)).toBe(true);
        expect(l.prompt.width).toBeGreaterThanOrEqual(150);
      });
    }
  }
});

describe('터치 컷인 얼굴과 조작부 여백', () => {
  // 캔버스 FIT + 터치 고정 페이드의 120×96 얼굴 창. 실제 CSS 배율과 문구는 Chromium에서도 대조한다.
  const design = computeLayout(raw.meta.rules as unknown as Rules);
  for (const [width, height] of VIEWPORTS) {
    it(`${width}×${height}에서 대기 스틱, 상호작용, 전투 3버튼과 예약 슬롯 모두 90px 이상`, () => {
      for (const insets of [ZERO, { ...ZERO, left: 44, bottom: 21 }, { ...ZERO, right: 44, bottom: 21 },
        { ...ZERO, left: 59, right: 59, bottom: 21 }]) {
        const l = computeTouchLayout(metrics(width, height, insets));
        const w = width - insets.left - insets.right;
        const h = height - insets.top - insets.bottom;
        const scale = Math.min(w / design.width, h / design.height);
        const { world } = design;
        const x = insets.left + (w - scale * design.width) / 2;
        const y = insets.top + (h - scale * design.height) / 2;
        const padding = Math.min(world.width * 0.4, Math.max(world.width * 0.3, 215 / scale - world.x));
        const anchor = width <= 740 || height <= 335 ? 0.26 : 0.58;
        const left = x + (world.x + padding) * scale;
        const top = y + (world.y + anchor * world.height - 48) * scale;
        const { baseX, baseY } = stickIdleVisual(l.leftPad);
        const r = TOUCH_LAYOUT.stickBaseR;
        const stick = { x: baseX - r, y: baseY - r, width: r * 2, height: r * 2 };
        for (const b of [stick, ...buttons(l).map(([, box]) => box)]) {
          const gap = Math.max(left - b.x - b.width, b.x - left - 120 * scale,
            top - b.y - b.height, b.y - top - 96 * scale);
          expect(gap).toBeGreaterThanOrEqual(90);
        }
      }
    });
  }
});

describe('히트 테스트', () => {
  const l = computeTouchLayout(metrics(844, 390));

  it('버튼 중심은 그 버튼, 왼쪽 패드는 스틱, 그 밖은 null', () => {
    expect(hitTestZone(l, l.attack.cx, l.attack.cy)).toBe('attack');
    expect(hitTestZone(l, l.skill.cx, l.skill.cy)).toBe('skill');
    expect(hitTestZone(l, l.interact.cx, l.interact.cy)).toBe('interact');
    expect(hitTestZone(l, l.leftPad.x + 5, l.leftPad.y + 5)).toBe('stick');
    expect(hitTestZone(l, 422, 195)).toBeNull(); // 화면 한가운데(캔버스 공격 자리였던 곳)
    expect(hitTestZone(l, l.rightPad.x + 2, l.rightPad.y + 2)).toBeNull(); // 오른쪽 패드의 버튼 밖 빈 곳
  });

  it('히트 영역 경계: 왼쪽·위 포함, 오른쪽·아래 제외', () => {
    const a = l.attack.hit;
    expect(hitTestZone(l, a.x, a.y)).toBe('attack');
    expect(hitTestZone(l, a.x + a.width - 0.01, a.y + a.height - 0.01)).toBe('attack');
    expect(hitTestZone(l, a.x + a.width, a.y)).toBeNull();
    const s = l.skill.hit;
    expect(hitTestZone(l, s.x + 1, s.y + s.height + 1)).toBeNull(); // 스킬과 공격 사이 틈
  });

  it('비정상 좌표는 null', () => {
    expect(hitTestZone(l, Number.NaN, 300)).toBeNull();
    expect(hitTestZone(l, 10, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('스틱 영역 전체가 스틱(플로팅 — 영역 어디서든 시작)', () => {
    for (let x = l.leftPad.x; x < l.leftPad.x + l.leftPad.width; x += 16) {
      for (let y = l.leftPad.y; y < l.leftPad.y + l.leftPad.height; y += 16) {
        expect(hitTestZone(l, x, y)).toBe('stick');
      }
    }
  });
});

describe('교차 면적', () => {
  it('겹치면 넓이, 닿기만 하거나 떨어지면 0', () => {
    expect(intersectionArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 })).toBe(25);
    expect(intersectionArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 })).toBe(0);
    expect(intersectionArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 30, y: 30, width: 1, height: 1 })).toBe(0);
  });
});

describe('비정상 입력', () => {
  const broken: unknown[] = [
    { width: Number.NaN, height: 390, insets: ZERO },
    { width: -100, height: -5, insets: ZERO },
    { width: 844, height: 390, insets: { top: Number.NaN, right: -10, bottom: Number.POSITIVE_INFINITY, left: 47 } },
    { width: 844, height: 390 },
    { width: 0, height: 0, insets: ZERO },
    { width: 100, height: 60, insets: ZERO },
    {},
    null,
    undefined,
  ];

  it('예외 없이 유한한 값과 0 이상인 안내 너비', () => {
    for (const m of broken) {
      const l = computeTouchLayout(m as ViewportMetrics);
      expect(allFinite(l)).toBe(true);
      expect(l.prompt.width).toBeGreaterThanOrEqual(0);
      expect(l.frame.width).toBeGreaterThanOrEqual(0);
      expect(l.frame.height).toBeGreaterThanOrEqual(0);
      expect(() => hitTestZone(l, 10, 10)).not.toThrow();
    }
  });

  it('비정상 inset 은 0 으로 보고 최소 여백 8 을 쓴다', () => {
    const l = computeTouchLayout({ width: 844, height: 390, insets: { top: Number.NaN, right: -10, bottom: Number.POSITIVE_INFINITY, left: 47 } });
    expect(l.frame).toEqual({ x: 47, y: 8, width: 844 - 47 - 8, height: 390 - 16 });
  });
});
