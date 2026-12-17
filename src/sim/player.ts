/**
 * 플레이어: 이동(PRE b) · 스킬(skill 단계) · 기본 공격(basic 단계).
 * 명세: IMPLEMENTATION_SPEC §2.4 ~ §2.7
 */
import type { DashSkillDef, SkillDef, TargetPulseSkillDef, WeaponDef } from '../types/gameData';
import {
  angleDegOf,
  circleIntersectsSector,
  clampCircleToRoom,
  dist,
  normalizeDeg,
  pointSegmentDistance,
} from './geometry';
import {
  countOf,
  emit,
  findLiveCombatant,
  gatherCombatants,
  pushEnemyDamage,
  requireWeapon,
  resourcesFrozen,
  SIM_EPS,
  type DashInternal,
  type PulseInternal,
  type SimState,
} from './internalTypes';
import { resolvePlayerProjectileHits, spawnPlayerShots } from './projectiles';
import type { Combatant, InputSnapshot, SwingState } from './simTypes';
import { aimAt, aimFromVector, facingDir, findTarget, type AimDir } from './targeting';
import { hasReached, msToTicksCeil } from './time';

// ---------------------------------------------------------------------------
// 이동 (§2.4)
// ---------------------------------------------------------------------------

/** 이번 틱 입력으로 이동 의도(moving / moveDir)를 갱신한다 (moveNormalized) */
export function updateMoveIntent(s: SimState, input: InputSnapshot): void {
  const p = s.player;
  let mx = Number.isFinite(input.moveX) ? input.moveX : 0;
  let my = Number.isFinite(input.moveY) ? input.moveY : 0;
  const len = Math.hypot(mx, my);
  if (len <= SIM_EPS) {
    p.moving = false;
    p.moveDirX = 0;
    p.moveDirY = 0;
    return;
  }
  if (s.rules.moveNormalized) {
    mx /= len;
    my /= len;
  }
  p.moving = true;
  p.moveDirX = mx;
  p.moveDirY = my;
}

/** PRE b: 위치 += dir × speed / tickHz → 클램프. 활성 스킬이 locksMovement 면 생략 */
export function movePlayer(s: SimState): void {
  const p = s.player;
  if (!p.alive || !p.moving) return;
  if (p.skill !== null && s.character.skill.locksMovement) return;
  const stepPx = p.speedPxS / s.hz;
  const c = clampCircleToRoom(p.x + p.moveDirX * stepPx, p.y + p.moveDirY * stepPx, p.radius, s.roomW, s.roomH);
  p.x = c.x;
  p.y = c.y;
  if (s.flags.facingOnMove) p.facingDeg = normalizeDeg(angleDegOf(p.moveDirX, p.moveDirY));
}

// ---------------------------------------------------------------------------
// 무기 선택 (dungeon.loot)
// ---------------------------------------------------------------------------

export interface WeaponChoice {
  weapon: WeaponDef;
  usedLoot: boolean;
  /** MP 부족으로 이번 공격만 기본 무기로 대체된 경우의 루팅 무기 (useStarterForThisAttack) */
  fallbackFrom: WeaponDef | null;
}

/** 루팅 무기가 있고 MP 가 충분하면 루팅 무기, 아니면 기본 무기 */
export function chooseAttackWeapon(s: SimState): WeaponChoice {
  const p = s.player;
  const starter = requireWeapon(s, p.starterWeaponId);
  if (p.lootWeaponId !== null) {
    const loot = s.defs.weapons.get(p.lootWeaponId);
    if (loot !== undefined) {
      if (p.mp >= loot.mpCost) return { weapon: loot, usedLoot: true, fallbackFrom: null };
      return { weapon: starter, usedLoot: false, fallbackFrom: loot };
    }
  }
  return { weapon: starter, usedLoot: false, fallbackFrom: null };
}

/** 다음 기본 공격 무기 id (할당 없는 버전 — 렌더러가 매 프레임 호출) */
export function nextAttackWeaponId(s: SimState): string {
  const p = s.player;
  if (p.lootWeaponId !== null) {
    const loot = s.defs.weapons.get(p.lootWeaponId);
    if (loot !== undefined && p.mp >= loot.mpCost) return loot.id;
  }
  return p.starterWeaponId;
}

// ---------------------------------------------------------------------------
// 스킬 (§2.7)
// ---------------------------------------------------------------------------

/** skill 단계: 엣지 입력 시전 시도 → 활성 스킬 1틱 진행 (이번 틱 시전분 포함) */
export function skillPhase(s: SimState): void {
  const p = s.player;
  if (!p.alive) return;
  const def = s.character.skill;
  if (s.input.skillPressed) tryCast(s, def);
  advanceSkill(s, def);
}

function tryCast(s: SimState, def: SkillDef): void {
  const p = s.player;
  let reason: 'cooldown' | 'insufficientMp' | 'noTarget' | null = null;
  if (s.tick < p.skillReadyTick) reason = 'cooldown';
  else if (p.mp < def.mpCost) reason = 'insufficientMp';
  else if (p.skill !== null) reason = 'cooldown';

  let castTarget: Combatant | null = null;
  if (reason === null && def.type === 'targetPulse') {
    // skillRange.targetPulse = targetSearchRadius → range 는 대상 탐색 반경
    castTarget = findTarget(s, p.x, p.y, def.range);
    if (castTarget === null && def.requiresTargetOnCast) reason = 'noTarget';
  }
  if (reason !== null) {
    emit(s, { type: 'skillRejected', skillId: def.id, reason });
    return;
  }

  if (!resourcesFrozen(s)) p.mp = Math.max(0, p.mp - def.mpCost); // 전투 밖에서는 자원 동결
  p.skillReadyTick = s.tick + msToTicksCeil(def.cooldown, s.hz); // skillCooldownOrigin: cast
  p.lastCastTick = s.tick;
  if (def.type === 'dash') castDash(s, def);
  else castPulse(s, def, castTarget);
}

/** 대시 방향: aimOrder 순서 (move → nearest → facing) */
function dashDirection(s: SimState, def: DashSkillDef): AimDir {
  const p = s.player;
  for (const src of def.aimOrder) {
    let d: AimDir | null = null;
    if (src === 'move') {
      if (p.moving) d = aimFromVector(p.moveDirX, p.moveDirY);
    } else if (src === 'nearest') {
      const t = findTarget(s, p.x, p.y, def.targetRangePx);
      if (t !== null) d = aimFromVector(t.x - p.x, t.y - p.y); // 영벡터면 건너뜀
    } else if (src === 'facing') {
      d = facingDir(s);
    }
    if (d !== null) return d;
  }
  return facingDir(s);
}

function castDash(s: SimState, def: DashSkillDef): void {
  const p = s.player;
  const dir = dashDirection(s, def);
  if (def.cancelActiveSwing) p.swing = null;
  p.invulnEndTick = Math.max(p.invulnEndTick, s.tick + msToTicksCeil(def.invulnerableFromCastMs, s.hz));
  p.facingDeg = dir.deg;
  const dash: DashInternal = {
    type: 'dash',
    skillId: def.id,
    startTick: s.tick,
    endTick: s.tick + Math.max(1, msToTicksCeil(def.duration, s.hz)),
    dirX: dir.x,
    dirY: dir.y,
    dirDeg: dir.deg,
    traveledPx: 0,
    // skillRange.dash = travelDistance → range 는 최대 이동 거리
    maxTravelPx: def.range,
    segFromX: p.x,
    segFromY: p.y,
    segToX: p.x,
    segToY: p.y,
    hitRadiusPx: def.hitRadiusPx,
    hitUids: [],
    finished: false,
    endReason: 'duration',
  };
  p.skill = dash;
  emit(s, {
    type: 'skillCast',
    skillId: def.id,
    characterId: p.characterId,
    skillType: 'dash',
    x: p.x,
    y: p.y,
    dirDeg: dir.deg,
  });
}

function castPulse(s: SimState, def: TargetPulseSkillDef, castTarget: Combatant | null): void {
  const p = s.player;
  const pulse: PulseInternal = {
    type: 'targetPulse',
    skillId: def.id,
    startTick: s.tick,
    endTick: s.tick + Math.max(1, msToTicksCeil(def.duration, s.hz)),
    nextPulseIndex: 0,
    pulses: [],
    castTargetUid: castTarget !== null ? castTarget.uid : -1,
  };
  p.skill = pulse;
  const dirDeg = castTarget !== null ? aimAt(s, p.x, p.y, castTarget).deg : normalizeDeg(p.facingDeg);
  emit(s, {
    type: 'skillCast',
    skillId: def.id,
    characterId: p.characterId,
    skillType: 'targetPulse',
    x: p.x,
    y: p.y,
    dirDeg,
  });
}

function advanceSkill(s: SimState, def: SkillDef): void {
  const sk = s.player.skill;
  if (sk === null) return;
  if (sk.type === 'dash') {
    if (def.type === 'dash') advanceDash(s, sk, def);
  } else if (def.type === 'targetPulse') {
    advancePulse(s, sk, def);
  }
}

/** 대시 1틱: 이동 → 클램프 → 이번 틱 구간 스윕 판정 → 종료 판정 (stopAt: wallOrDuration) */
function advanceDash(s: SimState, d: DashInternal, def: DashSkillDef): void {
  if (d.finished) return;
  const p = s.player;
  const fromX = p.x;
  const fromY = p.y;
  const stepPx = Math.max(0, Math.min(def.speedPxS / s.hz, d.maxTravelPx - d.traveledPx));
  const c = clampCircleToRoom(fromX + d.dirX * stepPx, fromY + d.dirY * stepPx, p.radius, s.roomW, s.roomH);
  p.x = c.x;
  p.y = c.y;
  d.traveledPx += dist(fromX, fromY, c.x, c.y);
  d.segFromX = fromX;
  d.segFromY = fromY;
  d.segToX = c.x;
  d.segToY = c.y;

  for (const e of gatherCombatants(s)) {
    if (countOf(d.hitUids, e.uid) >= def.maxHitsPerEnemy) continue;
    if (pointSegmentDistance(e.x, e.y, fromX, fromY, c.x, c.y) <= d.hitRadiusPx + e.radius + SIM_EPS) {
      d.hitUids.push(e.uid);
      pushEnemyDamage(s, e.uid, def.damage, 'dash');
    }
  }

  if (c.clamped) {
    d.finished = true;
    d.endReason = 'wall';
  } else if (d.traveledPx >= d.maxTravelPx - SIM_EPS) {
    d.finished = true;
    d.endReason = 'range';
  } else if (s.tick + 1 >= d.endTick) {
    d.finished = true;
    d.endReason = 'duration';
  }
}

/** 펄스: elapsedMs(startTick) >= pulseTimesMs[i] 인 첫 틱에 발동 (0ms = 시전 틱) */
function advancePulse(s: SimState, pl: PulseInternal, def: TargetPulseSkillDef): void {
  const times = def.pulseTimesMs;
  while (pl.nextPulseIndex < times.length) {
    const at = times[pl.nextPulseIndex] ?? 0;
    if (!hasReached(s.tick, pl.startTick, at, s.hz)) break;
    const index = pl.nextPulseIndex;
    pl.nextPulseIndex += 1;
    firePulse(s, pl, def, index);
  }
}

function firePulse(s: SimState, pl: PulseInternal, def: TargetPulseSkillDef, index: number): void {
  const p = s.player;
  const target = def.retargetEachPulse
    ? findTarget(s, p.x, p.y, def.range)
    : findLiveCombatant(s, pl.castTargetUid);
  if (target === null) {
    // missingTarget: skipPulse
    emit(s, { type: 'pulseSkipped', skillId: def.id, index });
    return;
  }
  const cx = target.x;
  const cy = target.y;
  const hitUids: number[] = [];
  if (def.maxHitsPerEnemyPerPulse > 0) {
    for (const e of gatherCombatants(s)) {
      if (dist(e.x, e.y, cx, cy) <= def.areaRadiusPx + e.radius + SIM_EPS) {
        hitUids.push(e.uid);
        pushEnemyDamage(s, e.uid, def.damage, 'pulse');
      }
    }
  }
  pl.pulses.push({ index, tick: s.tick, x: cx, y: cy, radiusPx: def.areaRadiusPx, targetUid: target.uid, hitUids });
  emit(s, {
    type: 'pulse',
    skillId: def.id,
    index,
    x: cx,
    y: cy,
    radiusPx: def.areaRadiusPx,
    targetUid: target.uid,
    hitCount: hitUids.length,
  });
}

// ---------------------------------------------------------------------------
// 기본 공격 (§2.6)
// ---------------------------------------------------------------------------

/** basic 단계: 활성 swing 갱신 → 새 공격 시작 → swing 적중 → 플레이어 탄 적중 */
export function basicPhase(s: SimState): void {
  const p = s.player;
  if (p.alive) {
    if (p.swing !== null) {
      if (s.rules.attacks.swingFollowsPosition) {
        p.swing.x = p.x;
        p.swing.y = p.y;
      }
      // swingTurns = false → 방향은 시작 시 고정. true 면 현재 facing 을 따라 돈다
      if (s.rules.attacks.swingTurns) p.swing.dirDeg = normalizeDeg(p.facingDeg);
    }
    const wantAttack = s.rules.aim.holdToRepeat
      ? s.input.attackHeld || s.input.attackPressed
      : s.input.attackPressed;
    const locked = p.skill !== null && s.character.skill.locksBasic;
    if (wantAttack && !locked && s.tick >= p.attackReadyTick) startAttack(s);
    if (p.swing !== null) applySwingHits(s, p.swing);
  }
  resolvePlayerProjectileHits(s);
}

/** 근접 대상이 없을 때 방향: noMeleeTarget 순서 (move → facing) */
function meleeFallbackDir(s: SimState): AimDir {
  const p = s.player;
  for (const src of s.rules.aim.noMeleeTarget) {
    if (src === 'move') {
      if (p.moving) {
        const d = aimFromVector(p.moveDirX, p.moveDirY);
        if (d !== null) return d;
      }
    } else if (src === 'facing') {
      return facingDir(s);
    }
  }
  return facingDir(s);
}

function startAttack(s: SimState): void {
  const p = s.player;
  const choice = chooseAttackWeapon(s);
  const w = choice.weapon;
  const target = findTarget(s, p.x, p.y, w.range); // retarget: onAttackStart
  let aim: AimDir;
  if (w.kind === 'sector') {
    aim = target !== null ? aimAt(s, p.x, p.y, target) : meleeFallbackDir(s);
  } else {
    if (target === null) return; // noRangedTarget: noFire — MP·쿨타임 소모 없음
    aim = aimAt(s, p.x, p.y, target);
  }

  // mpCostPerAttack: 공격마다 MP 소모. 단 freezeResourcesOutsideCombat 이면 전투 밖(시작·보물·정리된 방)에서는
  // 자원이 동결되어 소모하지 않는다 (무기 선택 규칙 — MP 부족 시 기본 무기 — 은 그대로 적용)
  if (s.data.dungeon.loot.mpCostPerAttack && !resourcesFrozen(s)) p.mp = Math.max(0, p.mp - w.mpCost);
  p.attackReadyTick = s.tick + msToTicksCeil(w.intervalMs, s.hz); // intervalOrigin: attackStart
  p.lastAttackTick = s.tick;
  if (s.flags.facingOnAttack) p.facingDeg = aim.deg;

  if (choice.fallbackFrom !== null) {
    emit(s, { type: 'starterFallback', lootWeaponId: choice.fallbackFrom.id, mp: p.mp, cost: choice.fallbackFrom.mpCost });
  }
  emit(s, {
    type: 'basicAttack',
    weaponId: w.id,
    usedLoot: choice.usedLoot,
    category: w.category,
    dirDeg: aim.deg,
    x: p.x,
    y: p.y,
    targetUid: target !== null ? target.uid : null,
  });

  if (w.kind === 'sector') {
    p.swing = {
      weaponId: w.id,
      startTick: s.tick,
      endTick: s.tick + Math.max(1, msToTicksCeil(w.activeMs, s.hz)),
      dirDeg: aim.deg,
      arcDeg: w.arcDeg,
      rangePx: w.range,
      x: p.x,
      y: p.y,
      color: w.color,
      canClearBullets: w.canClearBullets,
      hitsPerContact: w.hitsPerContact,
      damage: w.damage,
      hitUids: [],
    };
  } else {
    spawnPlayerShots(s, w, aim);
  }
}

/** 활성 휘두르기 판정: 적당 maxContactsPerEnemyPerSwing 회 접촉, 접촉마다 hitsPerContact × damage */
function applySwingHits(s: SimState, sw: SwingState): void {
  const w = s.defs.weapons.get(sw.weaponId);
  const maxContacts = w !== undefined && w.kind === 'sector' ? w.maxContactsPerEnemyPerSwing : 1;
  for (const e of gatherCombatants(s)) {
    if (countOf(sw.hitUids, e.uid) >= maxContacts) continue;
    if (!circleIntersectsSector(e.x, e.y, e.radius, sw.x, sw.y, sw.rangePx, sw.dirDeg, sw.arcDeg)) continue;
    sw.hitUids.push(e.uid);
    for (let h = 0; h < sw.hitsPerContact; h++) pushEnemyDamage(s, e.uid, sw.damage, 'swing');
  }
}
