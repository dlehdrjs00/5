/**
 * 플로팅 스틱(src/systems/touch/stick.ts) 순수 계산.
 * - 원점 = 처음 닿은 자리. 거리 ≥ 8px 이면 이동 시작, ≤ 5px 이면 정지, 그 사이는 직전 상태 유지(히스테리시스).
 * - 출력: 정지 (0,0), 이동은 실제 원점 기준 길이 1 의 연속 방향 벡터(크기 단계·가속 없음).
 * - 표시 보정(바탕을 영역 안으로 옮김)은 방향 계산에 영향을 주지 않는다. 손잡이 이동은 최대 28.
 * - 비정상 좌표(NaN·무한대)는 그 이동을 무시하고 예외를 던지지 않는다.
 * - 조작부 그림용 변환(touchStickDisplay)은 왼쪽 패드 기준 표시 보정에 active 를 붙이고, 스틱 손가락이 없으면 null 이다.
 */
import { describe, expect, it } from 'vitest';
import {
  stickDistance,
  stickIdleVisual,
  stickMove,
  stickStart,
  stickVector,
  stickVisual,
  type StickState,
} from '../src/systems/touch/stick';
import { TOUCH_LAYOUT, computeTouchLayout, type Rect } from '../src/systems/touch/touchLayout';
import { touchStickDisplay } from '../src/ui/TouchControlsView';

const EPS = 1e-9;

function moveTo(s: StickState, dx: number, dy: number): StickState {
  return stickMove(s, s.originX + dx, s.originY + dy);
}

function length(v: { x: number; y: number }): number {
  return Math.hypot(v.x, v.y);
}

describe('스틱 이동 시작·정지 경계', () => {
  it('처음 닿은 자리가 원점이고 정지 상태다', () => {
    const s = stickStart(40, 300);
    expect(s).toEqual({ originX: 40, originY: 300, x: 40, y: 300, moving: false });
    expect(stickVector(s)).toEqual({ x: 0, y: 0 });
  });

  it('임계값은 배치 상수(8 / 5)와 같다', () => {
    expect(TOUCH_LAYOUT.stickStartPx).toBe(8);
    expect(TOUCH_LAYOUT.stickStopPx).toBe(5);
  });

  it('정지 상태에서 7.99px 은 정지, 정확히 8px 이면 이동을 시작한다', () => {
    const s = stickStart(100, 100);
    expect(moveTo(s, 7.99, 0).moving).toBe(false);
    expect(moveTo(s, 8, 0).moving).toBe(true);
    // 대각선 거리로 판정한다(축 하나가 아니라)
    expect(moveTo(s, 5.6, 5.6).moving).toBe(false); // 7.92
    expect(moveTo(s, 5.7, 5.7).moving).toBe(true); // 8.06
  });

  it('이동 중에는 5px 초과면 계속 이동, 정확히 5px 이하면 정지한다', () => {
    let s = moveTo(stickStart(100, 100), 20, 0);
    expect(s.moving).toBe(true);
    s = moveTo(s, 5.01, 0);
    expect(s.moving).toBe(true);
    s = moveTo(s, 5, 0);
    expect(s.moving).toBe(false);
  });

  it('5~8px 사이는 직전 상태를 그대로 둔다(히스테리시스)', () => {
    const still = stickStart(0, 0);
    for (const d of [5.5, 6, 7, 7.9]) expect(moveTo(still, d, 0).moving).toBe(false);
    const moving = moveTo(still, 10, 0);
    for (const d of [5.5, 6, 7, 7.9]) expect(moveTo(moving, 0, d).moving).toBe(true);
    // 경계 근처에서 떨려도 깜빡이지 않는다: 정지 → 7.5 → 6 → 7.9 는 내내 정지, 8 에서 이동 → 6 → 7 → 5.2 는 내내 이동
    let s = still;
    for (const d of [7.5, 6, 7.9]) {
      s = moveTo(s, d, 0);
      expect(s.moving).toBe(false);
    }
    s = moveTo(s, 8, 0);
    for (const d of [6, 7, 5.2]) {
      s = moveTo(s, d, 0);
      expect(s.moving).toBe(true);
    }
    s = moveTo(s, 4, 0);
    expect(s.moving).toBe(false);
  });

  it('원점은 움직여도 바뀌지 않는다', () => {
    let s = stickStart(30, 40);
    s = stickMove(s, 90, 10);
    s = stickMove(s, -20, 80);
    expect(s.originX).toBe(30);
    expect(s.originY).toBe(40);
    expect(stickDistance(s)).toBeCloseTo(Math.hypot(-50, 40), 9);
  });
});

describe('스틱 방향 벡터', () => {
  it('이동 중이면 길이 1 의 연속 방향(임의 각도)이다', () => {
    const s0 = stickStart(200, 200);
    for (let deg = 0; deg < 360; deg += 7.5) {
      const rad = (deg * Math.PI) / 180;
      // 정확히 8 은 축 방향 시험에서 본다(대각선은 부동소수 반올림으로 7.999… 이 될 수 있다)
      for (const dist of [8.001, 12.5, 40, 300]) {
        const s = moveTo(s0, Math.cos(rad) * dist, Math.sin(rad) * dist);
        expect(s.moving).toBe(true);
        const v = stickVector(s);
        expect(Math.abs(length(v) - 1)).toBeLessThan(EPS);
        expect(Math.abs(v.x - Math.cos(rad))).toBeLessThan(1e-9);
        expect(Math.abs(v.y - Math.sin(rad))).toBeLessThan(1e-9);
      }
    }
  });

  it('크기 단계가 없다: 거리가 달라도 같은 방향이면 같은 벡터', () => {
    const s0 = stickStart(0, 0);
    const near = stickVector(moveTo(s0, 6, 8)); // 10
    const far = stickVector(moveTo(s0, 60, 80)); // 100
    expect(near.x).toBeCloseTo(far.x, 12);
    expect(near.y).toBeCloseTo(far.y, 12);
    expect(near).toEqual({ x: 0.6, y: 0.8 });
  });

  it('히스테리시스 구간에서 이동 중이면 그 방향의 단위 벡터, 정지면 (0,0)', () => {
    const moving = moveTo(moveTo(stickStart(0, 0), 10, 0), 0, -6);
    expect(stickVector(moving)).toEqual({ x: 0, y: -1 });
    const still = moveTo(stickStart(0, 0), 0, -6);
    expect(stickVector(still)).toEqual({ x: 0, y: 0 });
  });
});

describe('비정상 좌표', () => {
  it('NaN·무한대 이동은 무시하고 직전 상태를 돌려준다', () => {
    const s = moveTo(stickStart(10, 10), 30, 0);
    for (const [x, y] of [
      [Number.NaN, 10],
      [10, Number.NaN],
      [Number.POSITIVE_INFINITY, 0],
      [0, Number.NEGATIVE_INFINITY],
    ] as const) {
      const next = stickMove(s, x, y);
      expect(next).toBe(s);
      expect(stickVector(next)).toEqual({ x: 1, y: 0 });
    }
  });

  it('비정상 시작 좌표는 0 으로 두고 예외를 던지지 않는다', () => {
    const s = stickStart(Number.NaN, Number.POSITIVE_INFINITY);
    expect(s).toEqual({ originX: 0, originY: 0, x: 0, y: 0, moving: false });
    expect(stickVector(stickMove(s, 20, 0))).toEqual({ x: 1, y: 0 });
  });

  it('손상된 상태(원점 NaN)에서도 벡터·그림이 NaN 을 내보내지 않는다', () => {
    const broken: StickState = { originX: Number.NaN, originY: 0, x: 10, y: 0, moving: true };
    expect(stickVector(broken)).toEqual({ x: 0, y: 0 });
    const zone: Rect = { x: 0, y: 0, width: 128, height: 128 };
    const v = stickVisual(broken, zone);
    for (const value of Object.values(v)) expect(Number.isFinite(value)).toBe(true);
  });
});

describe('표시 보정', () => {
  const zone: Rect = { x: 8, y: 200, width: 128, height: 128 };
  const R = TOUCH_LAYOUT.stickBaseR;

  it('영역 가운데에서는 바탕이 원점에 놓이고 손잡이는 손가락을 따라간다(최대 28)', () => {
    const s = stickMove(stickStart(72, 264), 82, 264);
    expect(stickVisual(s, zone)).toEqual({ baseX: 72, baseY: 264, knobX: 82, knobY: 264 });
    const far = stickMove(stickStart(72, 264), 72, 164);
    expect(stickVisual(far, zone)).toEqual({ baseX: 72, baseY: 264, knobX: 72, knobY: 264 - TOUCH_LAYOUT.stickTravel });
  });

  it('가장자리에서 바탕은 영역 안으로 옮겨지지만 방향(이동 벡터·손잡이 방향)은 실제 원점 기준 그대로다', () => {
    // 영역 왼쪽 아래 모서리 근처에 닿음 → 바탕은 (zone.x + R, zone.bottom - R) 로 보정
    const s0 = stickStart(10, 326);
    const cases: Array<[number, number]> = [
      [30, 0],
      [0, -30],
      [21, -21],
      [-15, 9],
      [3, 40],
    ];
    for (const [dx, dy] of cases) {
      const s = moveTo(s0, dx, dy);
      const v = stickVisual(s, zone);
      expect(v.baseX).toBe(zone.x + R);
      expect(v.baseY).toBe(zone.y + zone.height - R);
      const dir = stickVector(s);
      const len = Math.hypot(dx, dy);
      // 이동 벡터는 원점 기준(보정과 무관)
      expect(dir.x).toBeCloseTo(dx / len, 12);
      expect(dir.y).toBeCloseTo(dy / len, 12);
      // 손잡이는 바탕에서 같은 방향으로 min(거리, 28)
      const kx = v.knobX - v.baseX;
      const ky = v.knobY - v.baseY;
      expect(Math.hypot(kx, ky)).toBeCloseTo(Math.min(len, TOUCH_LAYOUT.stickTravel), 9);
      expect(kx / Math.hypot(kx, ky)).toBeCloseTo(dx / len, 9);
      expect(ky / Math.hypot(kx, ky)).toBeCloseTo(dy / len, 9);
    }
  });

  it('영역이 바탕 지름보다 좁으면 바탕은 영역 중심에 놓인다', () => {
    const narrow: Rect = { x: 0, y: 0, width: 60, height: 200 };
    const v = stickVisual(stickStart(5, 5), narrow);
    expect(v.baseX).toBe(30);
    expect(v.baseY).toBe(R);
  });

  it('비정상 영역(NaN·음수 크기)에서도 예외 없이 유한한 값', () => {
    for (const z of [
      { x: Number.NaN, y: 0, width: 100, height: 100 },
      { x: 0, y: 0, width: -10, height: Number.POSITIVE_INFINITY },
    ]) {
      const v = stickVisual(moveTo(stickStart(5, 5), 20, 0), z);
      for (const value of Object.values(v)) expect(Number.isFinite(value)).toBe(true);
      for (const value of Object.values(stickIdleVisual(z))) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('쉬는 자리는 영역 가운데이고 손잡이는 바탕 중심', () => {
    expect(stickIdleVisual(zone)).toEqual({ baseX: 72, baseY: 264, knobX: 72, knobY: 264 });
  });
});

describe('조작부 그림용 스틱 상태(touchStickDisplay)', () => {
  const layout = computeTouchLayout({ width: 844, height: 390, insets: { top: 0, right: 0, bottom: 0, left: 0 } });

  it('스틱 손가락이 없으면 null(그림은 쉬는 자리를 쓴다)', () => {
    expect(touchStickDisplay(null, layout)).toBeNull();
  });

  it('스틱 손가락이 있으면 왼쪽 패드 기준 표시 보정 + active', () => {
    const s = moveTo(stickStart(20, 370), 40, -30);
    const d = touchStickDisplay(s, layout);
    expect(d).toEqual({ ...stickVisual(s, layout.leftPad), active: true });
    // 손잡이 방향은 실제 원점 기준 이동 방향과 같다
    expect(d).not.toBeNull();
    const dir = stickVector(s);
    const kx = d!.knobX - d!.baseX;
    const ky = d!.knobY - d!.baseY;
    expect(Math.abs(kx / Math.hypot(kx, ky) - dir.x)).toBeLessThan(1e-9);
    expect(Math.abs(ky / Math.hypot(kx, ky) - dir.y)).toBeLessThan(1e-9);
  });
});
