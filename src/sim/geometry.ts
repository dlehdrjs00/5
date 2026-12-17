/**
 * 2D 기하 유틸리티 (axes: rightDown — x 오른쪽 +, y 아래쪽 +, 각도 0° = +X, 시계 방향 +).
 * 시뮬레이션 전용 순수 함수. 모든 경계 비교는 포함(<=)이다 (aim.includeBoundary, areaTest: circleOverlap).
 */
import type { Vec2 } from './simTypes';

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
const EPS = 1e-9;

/** 각도를 (-180, 180] 로 정규화 */
export function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return d;
}

/** 두 각도의 최소 부호 차이 (b - a), (-180, 180] */
export function angleDiffDeg(a: number, b: number): number {
  return normalizeDeg(b - a);
}

/** 벡터의 각도(deg). 영벡터면 NaN 대신 0 을 반환하지 말고 호출부에서 fallback 처리할 것 */
export function angleDegOf(x: number, y: number): number {
  return Math.atan2(y, x) * RAD2DEG;
}

/** 각도(deg) → 단위 벡터 */
export function dirFromDeg(deg: number): Vec2 {
  const r = deg * DEG2RAD;
  return { x: Math.cos(r), y: Math.sin(r) };
}

export function vecLength(x: number, y: number): number {
  return Math.hypot(x, y);
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

/** 정규화. 영벡터(길이 <= EPS)면 null */
export function normalize(x: number, y: number): Vec2 | null {
  const len = Math.hypot(x, y);
  if (len <= EPS) return null;
  return { x: x / len, y: y / len };
}

/**
 * edgeDistance 규칙: 공격자 중심 → 대상 중심 거리 − 대상 반지름, 최소 minPx.
 * (meta.rules.aim.edgeDistance: from attackerCenter, to targetCenter, subtract targetRadius, minPx 0)
 */
export function edgeDistance(
  fromX: number,
  fromY: number,
  targetX: number,
  targetY: number,
  targetRadius: number,
  minPx: number,
): number {
  return Math.max(minPx, dist(fromX, fromY, targetX, targetY) - targetRadius);
}

/** 원-원 겹침 (경계 포함) */
export function circlesOverlap(ax: number, ay: number, ar: number, bx: number, by: number, br: number): boolean {
  return dist(ax, ay, bx, by) <= ar + br + EPS;
}

/** 점 P 와 선분 AB 사이 최단 거리 */
export function pointSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= EPS) return dist(px, py, ax, ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return dist(px, py, ax + t * dx, ay + t * dy);
}

/**
 * 선분 A→B 를 따라 이동하는 점이 원(C, r)에 처음 닿는 매개변수 t ∈ [0, 1].
 * 시작점이 이미 원 안(경계 포함)이면 0, 닿지 않으면 null.
 * (스윕 판정: r 에 두 원의 반지름 합을 넣으면 "이동하는 원 vs 정지한 원" 첫 접촉)
 */
export function segmentCircleFirstContact(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number,
): number | null {
  const fx = ax - cx;
  const fy = ay - cy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= EPS) return 0;
  const dx = bx - ax;
  const dy = by - ay;
  const a = dx * dx + dy * dy;
  if (a <= EPS) return null;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t1 = (-b - s) / (2 * a);
  if (t1 >= -EPS && t1 <= 1 + EPS) return Math.max(0, Math.min(1, t1));
  return null;
}

/**
 * 원(C, cr) 과 부채꼴(원점 O, 반경 range, 중심 방향 dirDeg, 전체 호 arcDeg) 의 겹침 판정 (경계 포함).
 * areaTest: circleOverlap — 대상의 원이 부채꼴과 조금이라도 겹치면 적중.
 */
export function circleIntersectsSector(
  cx: number,
  cy: number,
  cr: number,
  ox: number,
  oy: number,
  range: number,
  dirDeg: number,
  arcDeg: number,
): boolean {
  const d = dist(ox, oy, cx, cy);
  if (d > range + cr + EPS) return false;
  if (arcDeg >= 360) return true;
  if (d <= cr + EPS) return true; // 원이 원점을 포함
  const half = arcDeg / 2;
  const a = angleDegOf(cx - ox, cy - oy);
  if (Math.abs(angleDiffDeg(dirDeg, a)) <= half + EPS) return true; // 중심이 호의 각도 범위 안
  // 중심이 각도 범위 밖이면 가장 가까운 점은 두 경계 선분 위에 있다
  const e1 = dirFromDeg(dirDeg - half);
  const e2 = dirFromDeg(dirDeg + half);
  if (pointSegmentDistance(cx, cy, ox, oy, ox + e1.x * range, oy + e1.y * range) <= cr + EPS) return true;
  if (pointSegmentDistance(cx, cy, ox, oy, ox + e2.x * range, oy + e2.y * range) <= cr + EPS) return true;
  return false;
}

export interface ClampResult {
  x: number;
  y: number;
  /** 벽에 막혀 위치가 보정되었는가 */
  clamped: boolean;
}

/** bounds: keepBodyInside — 반지름 r 인 몸체가 방 [0,w]×[0,h] 안에 머물도록 중심을 보정 */
export function clampCircleToRoom(x: number, y: number, r: number, w: number, h: number): ClampResult {
  const minX = r;
  const maxX = w - r;
  const minY = r;
  const maxY = h - r;
  const nx = Math.min(maxX, Math.max(minX, x));
  const ny = Math.min(maxY, Math.max(minY, y));
  return { x: nx, y: ny, clamped: Math.abs(nx - x) > EPS || Math.abs(ny - y) > EPS };
}

/** 원이 방의 벽(경계)에 닿았는가 (투사체의 'wall' 종료 판정) */
export function circleTouchesWall(x: number, y: number, r: number, w: number, h: number): boolean {
  return x - r <= 0 || x + r >= w || y - r <= 0 || y + r >= h;
}
