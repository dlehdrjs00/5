/**
 * 보스 AI (boss) — grace → [패턴: windup → active → recovery] 순환 (repeatCycle).
 * 명세: IMPLEMENTATION_SPEC §2.16
 *
 * - 패턴 시작 시점(phaseCheck: patternStart)에만 국면을 검사하고,
 *   진행 중인 패턴은 시작 시점의 국면 파라미터로 끝까지 수행한다(finishCurrentThenUpgradeOnce).
 * - pearl_rain(radial): 첫 볼리 = active 시작 틱(volleyTimeOrigin: firstVolley), 마지막 볼리 틱에 recovery.
 * - current_rush(charge): windup 시작 시 방향 고정, 벽 정지.
 * - sky_bloom(ground): 폭발마다 windup 시작 시 플레이어 위치 고정(eachWindupStart), gap 0 이면 같은 틱에 다음 windup.
 */
import type {
  BossPatternDef,
  ChargePatternDef,
  GroundPatternDef,
  RadialPatternDef,
  RadialPatternPhase,
} from '../types/gameData';
import { angleDegOf, normalize, normalizeDeg } from './geometry';
import { emit, requireBossPattern, type SimState } from './internalTypes';
import { chargeMove, groundBlast } from './enemyAI';
import { spawnEnemyBullet } from './projectiles';
import type { BossState } from './simTypes';
import { hasReached } from './time';

/** 한 틱 안에서 허용하는 최대 상태 전이 수 */
const MAX_TRANSITIONS_PER_TICK = 12;

/** 패턴의 국면별 파라미터 선택 */
export function phaseParams<T>(pattern: { phase1: T; phase2: T }, phase: 1 | 2): T {
  return phase === 2 ? pattern.phase2 : pattern.phase1;
}

/** 현재 플레이어 방향/위치를 고정 (lockAt: windupStart / eachWindupStart) */
function lockOnPlayer(s: SimState, b: BossState): void {
  const p = s.player;
  const dir = normalize(p.x - b.x, p.y - b.y) ?? { x: 1, y: 0 };
  b.lockedDirX = dir.x;
  b.lockedDirY = dir.y;
  b.lockedDirDeg = normalizeDeg(angleDegOf(dir.x, dir.y));
  b.lockedX = p.x;
  b.lockedY = p.y;
  b.facingDeg = b.lockedDirDeg;
}

function startPattern(s: SimState, b: BossState, cycleIndex: number): void {
  const boss = s.data.boss;
  const id = boss.cycle[cycleIndex % boss.cycle.length] ?? boss.cycle[0] ?? '';
  const pattern = requireBossPattern(s, id);
  // phaseCheck: patternStart — 1회만 2페이즈로 전환
  if (b.phase === 1 && b.hp <= boss.phase2AtOrBelowHp) {
    b.phase = 2;
    emit(s, { type: 'bossPhaseChanged', phase: 2 });
  }
  b.cycleIndex = cycleIndex % boss.cycle.length;
  b.patternId = pattern.id;
  b.patternKind = pattern.kind;
  b.patternPhase = b.phase;
  b.stage = 'windup';
  b.stageStartTick = s.tick;
  b.volleysFired = 0;
  b.blastIndex = 0;
  b.chargeHits = 0;
  lockOnPlayer(s, b);
  emit(s, { type: 'bossPattern', patternId: pattern.id, phase: b.patternPhase });
  emit(s, { type: 'enemyWindup', uid: b.uid, defId: b.defId, isBoss: true, attackKind: pattern.kind });
}

function enterRecovery(s: SimState, b: BossState): void {
  b.stage = 'recovery';
  b.stageStartTick = s.tick;
}

function emitAttack(s: SimState, b: BossState, attackKind: string, dirDeg: number): void {
  emit(s, { type: 'enemyAttack', uid: b.uid, defId: b.defId, isBoss: true, attackKind, x: b.x, y: b.y, dirDeg });
}

// ---------------------------------------------------------------------------
// pearl_rain (radial)
// ---------------------------------------------------------------------------

/** 볼리 v 의 k 번째 탄 각도: baseDeg + offsetsDeg[v] + k·360/n */
export function radialShotDeg(pattern: RadialPatternDef, ph: RadialPatternPhase, volley: number, k: number): number {
  const n = Math.max(1, ph.shotsPerVolley);
  return pattern.baseDeg + (ph.offsetsDeg[volley] ?? 0) + (k * 360) / n;
}

function fireVolley(s: SimState, b: BossState, pattern: RadialPatternDef, ph: RadialPatternPhase, volley: number): void {
  for (let k = 0; k < ph.shotsPerVolley; k++) {
    spawnEnemyBullet(s, {
      sourceId: pattern.id,
      ownerUid: b.uid,
      x: b.x,
      y: b.y,
      deg: radialShotDeg(pattern, ph, volley, k),
      speedPxS: ph.speedPxS,
      rangePx: pattern.rangePx,
      damage: pattern.damage,
      erasable: pattern.erasable,
      attackKind: 'radial',
      color: pattern.vfxColor,
    });
  }
  emitAttack(s, b, 'radial', normalizeDeg(radialShotDeg(pattern, ph, volley, 0)));
}

function radialWindup(s: SimState, b: BossState, pattern: RadialPatternDef): boolean {
  const ph = phaseParams(pattern, b.patternPhase);
  if (!hasReached(s.tick, b.stageStartTick, ph.windupMs, s.hz)) return false;
  b.stage = 'active';
  b.stageStartTick = s.tick;
  b.volleysFired = 0;
  return true;
}

function radialActive(s: SimState, b: BossState, pattern: RadialPatternDef): boolean {
  const ph = phaseParams(pattern, b.patternPhase);
  const times = ph.volleyTimesMs;
  while (b.volleysFired < times.length && hasReached(s.tick, b.stageStartTick, times[b.volleysFired] ?? 0, s.hz)) {
    fireVolley(s, b, pattern, ph, b.volleysFired);
    b.volleysFired += 1;
  }
  if (b.volleysFired >= times.length) {
    enterRecovery(s, b); // recoveryAfter: lastVolley
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// current_rush (charge)
// ---------------------------------------------------------------------------

function chargeWindup(s: SimState, b: BossState, pattern: ChargePatternDef): boolean {
  const ph = phaseParams(pattern, b.patternPhase);
  if (!hasReached(s.tick, b.stageStartTick, ph.windupMs, s.hz)) return false;
  b.stage = 'active';
  b.stageStartTick = s.tick;
  b.chargeHits = 0;
  emitAttack(s, b, 'charge', b.lockedDirDeg);
  return true;
}

function chargeActive(s: SimState, b: BossState, pattern: ChargePatternDef): boolean {
  const ph = phaseParams(pattern, b.patternPhase);
  if (hasReached(s.tick, b.stageStartTick, ph.durationMs, s.hz)) {
    enterRecovery(s, b);
    emit(s, { type: 'chargeEnded', uid: b.uid, isBoss: true, reason: 'duration' });
    return true;
  }
  const hitWall = chargeMove(s, b, ph.speedPxS, pattern.hitRadiusPx, pattern.maxHits, pattern.damage);
  if (hitWall) {
    enterRecovery(s, b);
    emit(s, { type: 'chargeEnded', uid: b.uid, isBoss: true, reason: 'wall' });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// sky_bloom (ground)
// ---------------------------------------------------------------------------

/** 다음 폭발의 windup 시작 (eachWindupStart: 새 위치 고정) */
function nextBlastWindup(s: SimState, b: BossState, pattern: GroundPatternDef): void {
  b.stage = 'windup';
  b.stageStartTick = s.tick;
  lockOnPlayer(s, b);
  emit(s, { type: 'enemyWindup', uid: b.uid, defId: b.defId, isBoss: true, attackKind: pattern.kind });
}

function groundWindup(s: SimState, b: BossState, pattern: GroundPatternDef): boolean {
  const ph = phaseParams(pattern, b.patternPhase);
  if (!hasReached(s.tick, b.stageStartTick, ph.windupPerBlastMs, s.hz)) return false;
  emitAttack(s, b, 'ground', b.lockedDirDeg);
  groundBlast(s, b.uid, true, b.lockedX, b.lockedY, ph.radiusPx, pattern.damage, pattern.maxHitsPerBlast, pattern.vfxColor);
  b.blastIndex += 1;
  if (b.blastIndex >= ph.blasts) {
    enterRecovery(s, b);
  } else if (pattern.gapAfterBlastMs <= 0) {
    nextBlastWindup(s, b, pattern);
  } else {
    // 폭발 사이 간격은 active 단계로 대기
    b.stage = 'active';
    b.stageStartTick = s.tick;
  }
  return true;
}

function groundGap(s: SimState, b: BossState, pattern: GroundPatternDef): boolean {
  if (!hasReached(s.tick, b.stageStartTick, pattern.gapAfterBlastMs, s.hz)) return false;
  nextBlastWindup(s, b, pattern);
  return true;
}

// ---------------------------------------------------------------------------
// 디스패치
// ---------------------------------------------------------------------------

function recoveryMsOf(pattern: BossPatternDef, phase: 1 | 2): number {
  switch (pattern.kind) {
    case 'radial':
      return phaseParams(pattern, phase).recoveryMs;
    case 'charge':
      return phaseParams(pattern, phase).recoveryMs;
    case 'ground':
      return phaseParams(pattern, phase).recoveryMs;
  }
}

function stepBossState(s: SimState, b: BossState): boolean {
  const boss = s.data.boss;
  if (boss.cycle.length === 0) return false;
  if (b.stage === 'grace') {
    if (!hasReached(s.tick, b.stageStartTick, s.data.dungeon.entryGraceMs, s.hz)) return false;
    startPattern(s, b, b.cycleIndex);
    return true;
  }
  if (b.patternId === null) {
    startPattern(s, b, b.cycleIndex);
    return true;
  }
  const pattern = requireBossPattern(s, b.patternId);
  if (b.stage === 'recovery') {
    if (!hasReached(s.tick, b.stageStartTick, recoveryMsOf(pattern, b.patternPhase), s.hz)) return false;
    const next = b.cycleIndex + 1;
    if (next >= boss.cycle.length) {
      if (!boss.repeatCycle) return false; // 순환하지 않으면 마지막 후딜 상태로 대기
      startPattern(s, b, 0);
    } else {
      startPattern(s, b, next);
    }
    return true;
  }
  const windup = b.stage === 'windup';
  switch (pattern.kind) {
    case 'radial':
      return windup ? radialWindup(s, b, pattern) : radialActive(s, b, pattern);
    case 'charge':
      return windup ? chargeWindup(s, b, pattern) : chargeActive(s, b, pattern);
    case 'ground':
      return windup ? groundWindup(s, b, pattern) : groundGap(s, b, pattern);
  }
}

/** PRE d: 보스 AI. HP 0 대기 중(즉시 정리 예정)이면 행동하지 않는다 */
export function updateBoss(s: SimState): void {
  const b = s.boss;
  if (b === null || !b.alive || b.hp <= 0) return;
  for (let i = 0; i < MAX_TRANSITIONS_PER_TICK; i++) {
    if (!stepBossState(s, b)) break;
  }
}
