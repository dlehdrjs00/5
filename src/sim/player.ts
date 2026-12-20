/**
 * 플레이어: 이동(PRE b) · 스킬(skill 단계) · 기본 공격(basic 단계).
 * 명세: IMPLEMENTATION_SPEC §2.4 ~ §2.7
 */
import { basicCharge, skillCharge } from './gauge';
import type { SkillDef, SlashSkillDef, TargetPulseSkillDef, WeaponDef } from '../types/gameData';
import {
  angleDegOf,
  angleDiffDeg,
  circleIntersectsSector,
  clampCircleToRoom,
  dist,
  normalizeDeg,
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
  type PulseInternal,
  type SlashInternal,
  type SwingInternal,
  type SimState,
} from './internalTypes';
import { resolvePlayerProjectileHits, spawnPlayerShots } from './projectiles';
import type { Combatant, InputSnapshot, SwingState } from './simTypes';
import { aimAt, aimFromVector, facingDir, findTarget, type AimDir } from './targeting';
import { hasReached, msToTicksCeil } from './time';
import { advanceUltimate, tryCastUltimate } from './ultimate';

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

/** 회피 입력은 스킬·평타보다 먼저 소비한다. 이미 발사한 탄/예약된 파문은 유지한다. */
function startDodge(s: SimState): void {
  const p = s.player;
  const rule = s.rules.dodge;
  const dir = aimFromVector(p.moveDirX, p.moveDirY) ?? facingDir(s);
  p.dodge = {
    startX: p.x,
    startY: p.y,
    startTick: s.tick,
    endTick: s.tick + Math.max(1, msToTicksCeil(rule.durationMs, s.hz)),
    dirX: dir.x,
    dirY: dir.y,
    dirDeg: dir.deg,
  };
  p.dodgeReadyTick = s.tick + msToTicksCeil(rule.cooldownMs, s.hz);
  p.invulnEndTick = Math.max(p.invulnEndTick, s.tick + msToTicksCeil(rule.invulnerableMs, s.hz));
  p.facingDeg = dir.deg;
  p.swing = null;
  if (p.skill?.type === 'slash') p.skill = null;
  emit(s, { type: 'dodgeStarted', x: p.x, y: p.y, dirDeg: dir.deg });
}

/** PRE b: 회피 → 궁극기 시전 → 일반 이동 순서로 한 동작만 처리한다. 참격 중에는 이동하지 않는다. */
export function movePlayer(s: SimState): void {
  const p = s.player;
  if (!p.alive) return;
  if (s.input.dodgePressed && p.dodge === null && s.tick >= p.dodgeReadyTick) startDodge(s);
  const d = p.dodge;
  if (d !== null) {
    // 올림한 틱 수로 전체 거리를 나눠 마지막 틱까지 정확히 이동, 벽에서는 막힌 축만 제한.
    const travel = s.rules.dodge.distancePx * (s.tick + 1 - d.startTick) / (d.endTick - d.startTick);
    const c = clampCircleToRoom(d.startX + d.dirX * travel, d.startY + d.dirY * travel, p.radius, s.roomW, s.roomH);
    p.x = c.x;
    p.y = c.y;
    return;
  }
  if (tryCastUltimate(s)) return;
  if (!p.moving) return;
  const def = s.character.skill;
  const startingSlash = s.input.skillPressed && def.type === 'slash' && castBlock(s, def) === null;
  if (def.locksMovement && (p.skill !== null || startingSlash)) return;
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
  if (s.input.skillPressed && p.dodge === null && p.ultimate?.startTick !== s.tick) tryCast(s, def);
  advanceUltimate(s);
  advanceSkill(s, def);
}

/** PRE 에서 제자리 참격이 실제 시전될지 확인할 때도 같은 조건을 쓴다. */
function castBlock(s: SimState, def: SkillDef): 'cooldown' | 'insufficientMp' | null {
  const p = s.player;
  if (s.tick < p.skillReadyTick) return 'cooldown';
  if (p.mp < def.mpCost) return 'insufficientMp';
  return p.skill !== null ? 'cooldown' : null;
}

function tryCast(s: SimState, def: SkillDef): void {
  const p = s.player;
  let reason: 'cooldown' | 'insufficientMp' | 'noTarget' | null = castBlock(s, def);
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
  if (def.type === 'slash') castSlash(s, def);
  else castPulse(s, def, castTarget);
}

/** 기본 근접 조준과 같은 우선순위: 범위 내 적 → 이동 입력 → 마지막 시선. */
function castSlash(s: SimState, def: SlashSkillDef): void {
  const p = s.player;
  const target = findTarget(s, p.x, p.y, def.range);
  const dir = target === null ? meleeFallbackDir(s) : aimAt(s, p.x, p.y, target);
  if (def.cancelActiveSwing) p.swing = null;
  p.facingDeg = dir.deg;
  p.skill = {
    type: 'slash',
    charge: skillCharge(s),
    skillId: def.id,
    startTick: s.tick,
    endTick: s.tick + Math.max(1, msToTicksCeil(def.duration, s.hz)),
    x: p.x,
    y: p.y,
    dirDeg: dir.deg,
    rangePx: def.range,
    arcDeg: def.arcDeg,
    hitUids: [],
  };
  emit(s, {
    type: 'skillCast',
    skillId: def.id,
    characterId: p.characterId,
    skillType: 'slash',
    x: p.x,
    y: p.y,
    dirDeg: dir.deg,
  });
}

function castPulse(s: SimState, def: TargetPulseSkillDef, castTarget: Combatant | null): void {
  const p = s.player;
  const pulse: PulseInternal = {
    type: 'targetPulse',
    charge: skillCharge(s),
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
  if (sk.type === 'slash') {
    if (def.type === 'slash') advanceSlash(s, sk, def);
  } else if (def.type === 'targetPulse') {
    advancePulse(s, sk, def);
  }
}

/** 고정 부채꼴 안으로 늦게 들어온 적도 맞지만 동일 대상은 한 번만 적중한다. */
function advanceSlash(s: SimState, slash: SlashInternal, def: SlashSkillDef): void {
  for (const e of gatherCombatants(s)) {
    if (countOf(slash.hitUids, e.uid) >= def.maxHitsPerEnemy) continue;
    if (!circleIntersectsSector(e.x, e.y, e.radius, slash.x, slash.y, slash.rangePx, slash.dirDeg, slash.arcDeg)) continue;
    slash.hitUids.push(e.uid);
    pushEnemyDamage(s, e.uid, def.damage, 'slash', slash.charge);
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
        pushEnemyDamage(s, e.uid, def.damage, 'pulse', pl.charge);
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
  if (p.alive && p.dodge === null && p.ultimate?.startTick !== s.tick) {
    if (p.swing !== null) {
      if (s.rules.attacks.swingFollowsPosition) {
        p.swing.x = p.x;
        p.swing.y = p.y;
      }
      // 명시적인 최초 접촉 보정 외에 swingTurns=true 일 때만 현재 facing 을 따라 돈다.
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
      charge: basicCharge(s, w.intervalMs),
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
function applySwingHits(s: SimState, sw: SwingInternal): void {
  const w = s.defs.weapons.get(sw.weaponId);
  if (w?.kind !== 'sector') return;
  const maxContacts = w.maxContactsPerEnemyPerSwing;
  const foes = gatherCombatants(s);
  if (w.aimAssistDeg && sw.hitUids.length === 0 && sw.startTick < s.tick) {
    adjustFirstContact(s, sw, foes, w.aimAssistDeg);
  }
  for (const e of foes) {
    if (countOf(sw.hitUids, e.uid) >= maxContacts) continue;
    if (!circleIntersectsSector(e.x, e.y, e.radius, sw.x, sw.y, sw.rangePx, sw.dirDeg, sw.arcDeg)) continue;
    sw.hitUids.push(e.uid);
    for (let h = 0; h < sw.hitsPerContact; h++) pushEnemyDamage(s, e.uid, sw.damage, 'swing', sw.charge);
  }
}

/**
 * 시작 후 사거리 안으로 진입한 적이 원래 부채꼴에 아슬아슬하게 빗나갈 때만 보정한다.
 * 원래 맞을 적이 있으면 방향 유지. 보정이 적중하는 틱에만 방향을 갱신하므로 누적되지 않는다.
 */
function adjustFirstContact(s: SimState, sw: SwingState, foes: readonly Combatant[], limitDeg: number): void {
  const target = findTarget(s, sw.x, sw.y, sw.rangePx);
  if (target === null) return;
  for (const e of foes) {
    if (circleIntersectsSector(e.x, e.y, e.radius, sw.x, sw.y, sw.rangePx, sw.dirDeg, sw.arcDeg)) return;
  }
  const delta = angleDiffDeg(sw.dirDeg, aimAt(s, sw.x, sw.y, target).deg);
  if (Math.abs(delta) >= 90) return;
  const corrected = normalizeDeg(sw.dirDeg + Math.sign(delta) * Math.min(Math.abs(delta), limitDeg));
  if (circleIntersectsSector(target.x, target.y, target.radius, sw.x, sw.y, sw.rangePx, corrected, sw.arcDeg)) {
    sw.dirDeg = corrected;
  }
}
