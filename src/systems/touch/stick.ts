/**
 * 플로팅 스틱 — 순수 계산(DOM·Phaser 없음, node 테스트가 그대로 싣는다).
 *
 * 규칙
 * - 손가락이 처음 닿은 자리가 원점이다(스틱 영역 안 어디든).
 * - 원점에서 거리 ≥ 8px 이면 이동을 시작하고 ≤ 5px 이면 멈춘다. 그 사이는 직전 상태를 그대로 둔다
 *   (경계에서 손가락이 떨려도 이동·정지가 깜빡이지 않게 하는 히스테리시스).
 * - 출력은 정지면 (0,0), 이동이면 길이 1 의 연속 방향 벡터다. 크기 단계·가속·감속·조준은 없다
 *   (시뮬레이션이 이동 벡터를 정규화하므로 크기는 어차피 버려진다).
 * - 표시: 바탕 반경 42, 손잡이 반경 14, 손잡이 이동 최대 28. 바탕 그림은 스틱 영역 안으로 보정할 수 있지만
 *   방향 계산은 언제나 실제 원점 기준이다 — 그림을 옮겨도 캐릭터가 가는 방향은 흔들리지 않는다.
 * - 좌표가 유한수가 아니면(NaN·무한대) 그 이동은 무시한다(직전 상태 유지). 시작 좌표가 비정상이면 0 으로 둔다.
 */
import { TOUCH_LAYOUT, type Rect } from './touchLayout';

export interface StickState {
  /** 원점(처음 닿은 자리, 화면 좌표 CSS px) */
  originX: number;
  originY: number;
  /** 손가락의 현재 자리 */
  x: number;
  y: number;
  /** 이동 중인가(히스테리시스 적용 결과) */
  moving: boolean;
}

export interface StickVisual {
  baseX: number;
  baseY: number;
  knobX: number;
  knobY: number;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** 손가락이 닿은 순간: 원점 = 현재 자리, 정지 */
export function stickStart(x: number, y: number): StickState {
  const sx = finiteOr(x, 0);
  const sy = finiteOr(y, 0);
  return { originX: sx, originY: sy, x: sx, y: sy, moving: false };
}

/** 원점에서 손가락까지의 거리 */
export function stickDistance(s: StickState): number {
  return Math.hypot(s.x - s.originX, s.y - s.originY);
}

/** 손가락 이동: 거리 ≥ 8 이면 이동, ≤ 5 면 정지, 그 사이는 직전 상태 유지 */
export function stickMove(s: StickState, x: number, y: number): StickState {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return s;
  const dist = Math.hypot(x - s.originX, y - s.originY);
  let moving = s.moving;
  if (dist >= TOUCH_LAYOUT.stickStartPx) moving = true;
  else if (dist <= TOUCH_LAYOUT.stickStopPx) moving = false;
  return { originX: s.originX, originY: s.originY, x, y, moving };
}

/** 이동 벡터: 정지면 (0,0), 이동이면 실제 원점 기준 단위 벡터 */
export function stickVector(s: StickState): { x: number; y: number } {
  if (!s.moving) return { x: 0, y: 0 };
  const dx = s.x - s.originX;
  const dy = s.y - s.originY;
  const len = Math.hypot(dx, dy);
  // moving 이면 거리가 5 보다 크므로 0 이 될 수 없지만, 비정상 상태에서도 NaN 을 내보내지 않는다
  if (!(len > 0) || !Number.isFinite(len)) return { x: 0, y: 0 };
  return { x: dx / len, y: dy / len };
}

/** 바탕 원이 영역 안에 들어가도록 중심을 보정한다(영역이 지름보다 좁거나 값이 비정상이면 영역 중심) */
function clampCenter(value: number, start: number, size: number, r: number): number {
  const lo = start + r;
  const hi = start + size - r;
  if (!(hi >= lo) || !Number.isFinite(value)) return start + size / 2;
  return Math.min(hi, Math.max(lo, value));
}

function safeZone(zone: Rect): Rect {
  return {
    x: finiteOr(zone.x, 0),
    y: finiteOr(zone.y, 0),
    width: Math.max(0, finiteOr(zone.width, 0)),
    height: Math.max(0, finiteOr(zone.height, 0)),
  };
}

/**
 * 그림 좌표: 바탕 중심은 원점을 영역 안으로 보정한 자리, 손잡이 = 바탕 + 방향 × min(거리, 28).
 * 방향·거리는 실제 원점 기준이라 바탕 그림이 옮겨져도 손잡이가 가리키는 방향은 이동 방향과 같다.
 */
export function stickVisual(s: StickState, zone: Rect): StickVisual {
  const z = safeZone(zone);
  const r = TOUCH_LAYOUT.stickBaseR;
  const baseX = clampCenter(s.originX, z.x, z.width, r);
  const baseY = clampCenter(s.originY, z.y, z.height, r);
  const dx = s.x - s.originX;
  const dy = s.y - s.originY;
  const dist = Math.hypot(dx, dy);
  if (!(dist > 0) || !Number.isFinite(dist)) return { baseX, baseY, knobX: baseX, knobY: baseY };
  const travel = Math.min(dist, TOUCH_LAYOUT.stickTravel);
  return { baseX, baseY, knobX: baseX + (dx / dist) * travel, knobY: baseY + (dy / dist) * travel };
}

/** 손가락이 없을 때 보여 줄 쉬는 자리(스틱 영역 가운데, 손잡이는 바탕 중심) */
export function stickIdleVisual(zone: Rect): StickVisual {
  const z = safeZone(zone);
  const r = TOUCH_LAYOUT.stickBaseR;
  const baseX = clampCenter(z.x + z.width / 2, z.x, z.width, r);
  const baseY = clampCenter(z.y + z.height / 2, z.y, z.height, r);
  return { baseX, baseY, knobX: baseX, knobY: baseY };
}
