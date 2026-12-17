/**
 * 자동 조준 (meta.rules.aim).
 *  - metric: edgeDistance = max(minPx, 중심거리 − 대상 반지름)
 *  - includeBoundary: edge <= range (아니면 <)
 *  - priority: 배열 순서대로 비교 (edgeDistance 오름차순 → spawnIndex 오름차순)
 *  - zeroDirectionFallback: facingOrPositiveX
 */
import { angleDegOf, dirFromDeg, edgeDistance, normalize, normalizeDeg } from './geometry';
import { SIM_EPS, type SimState } from './internalTypes';
import type { Combatant } from './simTypes';

/** 조준 결과 방향 */
export interface AimDir {
  x: number;
  y: number;
  deg: number;
}

/** aim.priority 순서대로 비교한다. 음수면 a 가 우선 */
function compareTargets(s: SimState, a: Combatant, aEdge: number, b: Combatant, bEdge: number): number {
  for (const key of s.rules.aim.priority) {
    if (key === 'edgeDistance') {
      const d = aEdge - bEdge;
      if (Math.abs(d) > SIM_EPS) return d;
    } else if (key === 'spawnIndex') {
      const d = a.spawnIndex - b.spawnIndex;
      if (d !== 0) return d;
    }
  }
  return 0;
}

function inRange(s: SimState, edge: number, rangePx: number): boolean {
  return s.rules.aim.includeBoundary ? edge <= rangePx + SIM_EPS : edge < rangePx - SIM_EPS;
}

/**
 * (fromX, fromY) 에서 rangePx 안의 가장 우선순위 높은 살아 있는 적/보스.
 * 할당 없이 선형 탐색한다.
 */
export function findTarget(s: SimState, fromX: number, fromY: number, rangePx: number): Combatant | null {
  const minPx = s.rules.aim.edgeDistance.minPx;
  let best: Combatant | null = null;
  let bestEdge = Number.POSITIVE_INFINITY;
  for (const e of s.enemies) {
    if (!e.alive) continue;
    const edge = edgeDistance(fromX, fromY, e.x, e.y, e.radius, minPx);
    if (!inRange(s, edge, rangePx)) continue;
    if (best === null || compareTargets(s, e, edge, best, bestEdge) < 0) {
      best = e;
      bestEdge = edge;
    }
  }
  const b = s.boss;
  if (b !== null && b.alive) {
    const edge = edgeDistance(fromX, fromY, b.x, b.y, b.radius, minPx);
    if (inRange(s, edge, rangePx) && (best === null || compareTargets(s, b, edge, best, bestEdge) < 0)) {
      best = b;
      bestEdge = edge;
    }
  }
  return best;
}

/** 플레이어 facing 방향 */
export function facingDir(s: SimState): AimDir {
  const deg = s.player.facingDeg;
  const v = dirFromDeg(deg);
  return { x: v.x, y: v.y, deg: normalizeDeg(deg) };
}

/** 정규화된 방향 벡터 → AimDir */
export function aimFromVector(x: number, y: number): AimDir | null {
  const n = normalize(x, y);
  if (n === null) return null;
  return { x: n.x, y: n.y, deg: normalizeDeg(angleDegOf(n.x, n.y)) };
}

/** 공격자 중심 → 대상 중심 방향. 영벡터면 zeroDirectionFallback(facingOrPositiveX) */
export function aimAt(s: SimState, fromX: number, fromY: number, target: Combatant): AimDir {
  return aimFromVector(target.x - fromX, target.y - fromY) ?? facingDir(s);
}
