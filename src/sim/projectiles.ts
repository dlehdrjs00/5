/**
 * 투사체: 생성·이동·플레이어 탄 적중 판정·제거.
 *  - 이동(PRE e): prev 저장 → 남은 사거리를 넘지 않게 이동 → 벽/사거리 종료는 endPending 표시만
 *  - 플레이어 탄 적중(basic 단계): segmentCircleFirstContact 스윕, 접촉 t 오름차순(동률 spawnIndex)
 *  - 제거(POST): endPending 또는 dead
 */
import { basicCharge } from './gauge';
import type { RangedWeaponDef } from '../types/gameData';
import { circleTouchesWall, dirFromDeg, dist, normalizeDeg, segmentCircleFirstContact } from './geometry';
import {
  allocUid,
  emit,
  gatherCombatants,
  pushEnemyDamage,
  SIM_EPS,
  type ProjectileInternal,
  type SimState,
} from './internalTypes';
import type { Combatant } from './simTypes';
import type { AimDir } from './targeting';

/** 방 밖으로 완전히 벗어난 탄을 정리하는 안전 여유(px) — 종료 규칙이 비활성화된 데이터 대비 */
const OUT_OF_ROOM_MARGIN_PX = 64;

export interface EnemyBulletSpec {
  sourceId: string;
  ownerUid: number;
  x: number;
  y: number;
  deg: number;
  speedPxS: number;
  rangePx: number;
  damage: number;
  erasable: boolean;
  attackKind: 'line' | 'fan' | 'radial';
  color: string;
}

/** 적/보스 탄 생성 (shotOrigin: bodyCenter) */
export function spawnEnemyBullet(s: SimState, spec: EnemyBulletSpec): ProjectileInternal {
  const d = dirFromDeg(spec.deg);
  const pr: ProjectileInternal = {
    uid: allocUid(s),
    owner: 'enemy',
    sourceId: spec.sourceId,
    ownerUid: spec.ownerUid,
    x: spec.x,
    y: spec.y,
    prevX: spec.x,
    prevY: spec.y,
    dirX: d.x,
    dirY: d.y,
    dirDeg: normalizeDeg(spec.deg),
    speedPxS: spec.speedPxS,
    radius: s.rules.attacks.projectileRadiusPx,
    traveledPx: 0,
    maxRangePx: spec.rangePx,
    damage: spec.damage,
    hitsPerContact: 1,
    maxTargets: 1,
    hitUids: [],
    impactRadiusPx: 0,
    impactReplacesDirect: false,
    attackKind: spec.attackKind,
    erasable: spec.erasable,
    color: spec.color,
    spawnTick: s.tick,
    endPending: false,
    dead: false,
  };
  s.projectiles.push(pr);
  return pr;
}

/**
 * 플레이어 원거리 무기 발사. shots[] 마다:
 *  방향 = 조준각 + angleDeg, 원점 = 몸 중심 + 조준 방향의 수직(−dirY, dirX) × lateralPx.
 *  막 생성된 탄은 prev = 현재 위치 (같은 basic 단계의 적중 판정에서 겹침만 검사된다).
 */
export function spawnPlayerShots(s: SimState, weapon: RangedWeaponDef, aim: AimDir): void {
  const p = s.player;
  const radius = s.rules.attacks.projectileRadiusPx;
  const charge = basicCharge(s, weapon.intervalMs);
  for (const shot of weapon.shots) {
    const deg = aim.deg + shot.angleDeg;
    const d = shot.angleDeg === 0 ? { x: aim.x, y: aim.y } : dirFromDeg(deg);
    const ox = p.x - aim.y * shot.lateralPx;
    const oy = p.y + aim.x * shot.lateralPx;
    s.projectiles.push({
      uid: allocUid(s),
      owner: 'player',
      charge,
      sourceId: weapon.id,
      ownerUid: 0,
      x: ox,
      y: oy,
      prevX: ox,
      prevY: oy,
      dirX: d.x,
      dirY: d.y,
      dirDeg: normalizeDeg(deg),
      speedPxS: weapon.projectileSpeed,
      radius,
      traveledPx: 0,
      maxRangePx: weapon.range,
      damage: weapon.damage,
      hitsPerContact: weapon.hitsPerContact,
      maxTargets: weapon.maxTargetsPerShot,
      hitUids: [],
      impactRadiusPx: weapon.impactRadiusPx,
      impactReplacesDirect: weapon.impactReplacesDirect,
      attackKind: 'projectile',
      erasable: false,
      color: weapon.color,
      spawnTick: s.tick,
      endPending: false,
      dead: false,
    });
  }
}

/** PRE e: 모든 투사체 이동 (prev 저장 → 이동 → 벽/사거리 종료는 endPending 표시만) */
export function moveProjectiles(s: SimState): void {
  const endAtWall = s.flags.projectileEndsAtWall;
  const endAtRange = s.flags.projectileEndsAtRange;
  for (const pr of s.projectiles) {
    pr.prevX = pr.x;
    pr.prevY = pr.y;
    if (pr.dead || pr.endPending) continue;
    const stepPx = pr.speedPxS / s.hz;
    const mv = endAtRange ? Math.max(0, Math.min(stepPx, pr.maxRangePx - pr.traveledPx)) : stepPx;
    pr.x += pr.dirX * mv;
    pr.y += pr.dirY * mv;
    pr.traveledPx += mv;
    if (endAtRange && pr.traveledPx >= pr.maxRangePx - SIM_EPS) pr.endPending = true;
    if (endAtWall && circleTouchesWall(pr.x, pr.y, pr.radius, s.roomW, s.roomH)) pr.endPending = true;
    if (
      pr.x < -OUT_OF_ROOM_MARGIN_PX ||
      pr.y < -OUT_OF_ROOM_MARGIN_PX ||
      pr.x > s.roomW + OUT_OF_ROOM_MARGIN_PX ||
      pr.y > s.roomH + OUT_OF_ROOM_MARGIN_PX
    ) {
      pr.endPending = true;
    }
  }
}

interface HitCandidate {
  t: number;
  c: Combatant;
}

function compareCandidates(a: HitCandidate, b: HitCandidate): number {
  const dt = a.t - b.t;
  if (Math.abs(dt) > SIM_EPS) return dt;
  return a.c.spawnIndex - b.c.spawnIndex;
}

/** 한 대상과의 접촉 처리 (직격 또는 폭발) */
function applyContact(
  s: SimState,
  pr: ProjectileInternal,
  target: Combatant,
  t: number,
  combatants: readonly Combatant[],
): void {
  if (pr.impactRadiusPx > 0) {
    const ix = pr.prevX + t * (pr.x - pr.prevX);
    const iy = pr.prevY + t * (pr.y - pr.prevY);
    for (const e of combatants) {
      if (!e.alive) continue;
      if (e === target) {
        // impactReplacesDirect: 직격 대상도 폭발 피해만 1회
        if (pr.impactReplacesDirect) pushEnemyDamage(s, e.uid, pr.damage, 'impact', pr.charge);
        continue;
      }
      if (dist(e.x, e.y, ix, iy) <= pr.impactRadiusPx + e.radius + SIM_EPS) {
        pushEnemyDamage(s, e.uid, pr.damage, 'impact', pr.charge);
      }
    }
    if (!pr.impactReplacesDirect) {
      for (let h = 0; h < pr.hitsPerContact; h++) pushEnemyDamage(s, target.uid, pr.damage, 'projectile', pr.charge);
    }
    emit(s, { type: 'impact', weaponId: pr.sourceId, x: ix, y: iy, radiusPx: pr.impactRadiusPx, color: pr.color });
  } else {
    for (let h = 0; h < pr.hitsPerContact; h++) pushEnemyDamage(s, target.uid, pr.damage, 'projectile', pr.charge);
  }
  pr.hitUids.push(target.uid);
}

/** basic 단계: 플레이어 탄 적중 판정 (이번 틱 이동 구간 스윕) */
export function resolvePlayerProjectileHits(s: SimState): void {
  const combatants = gatherCombatants(s);
  if (combatants.length === 0) return;
  const capEnds = s.flags.projectileEndsAtTargetCap;
  for (const pr of s.projectiles) {
    if (pr.owner !== 'player' || pr.dead) continue;
    let cands: HitCandidate[] | null = null;
    for (const c of combatants) {
      if (pr.hitUids.includes(c.uid)) continue;
      const t = segmentCircleFirstContact(pr.prevX, pr.prevY, pr.x, pr.y, c.x, c.y, c.radius + pr.radius);
      if (t === null) continue;
      if (cands === null) cands = [];
      cands.push({ t, c });
    }
    if (cands === null) continue;
    if (cands.length > 1) cands.sort(compareCandidates);
    for (const cand of cands) {
      applyContact(s, pr, cand.c, cand.t, combatants);
      if (capEnds && pr.hitUids.length >= pr.maxTargets) {
        // targetCap: 서로 다른 적 maxTargets 명에 닿으면 종료
        pr.dead = true;
        break;
      }
    }
  }
}

/** POST: 종료된 투사체 제거 (제자리 압축, 할당 없음) */
export function compactProjectiles(s: SimState): void {
  const arr = s.projectiles;
  let w = 0;
  for (let i = 0; i < arr.length; i++) {
    const pr = arr[i];
    if (pr === undefined || pr.dead || pr.endPending) continue;
    arr[w] = pr;
    w += 1;
  }
  arr.length = w;
}
