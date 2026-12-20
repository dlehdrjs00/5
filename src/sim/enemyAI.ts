/**
 * 일반 적 AI (dungeon.enemyAI) — 상태: grace → move → windup → (charge) → recovery → move …
 * 명세: IMPLEMENTATION_SPEC §2.15
 *
 * 한 틱 안에서 상태 전이가 일어나면 같은 틱에 새 상태를 다시 평가한다
 * (예: recovery 종료 → 같은 틱에 move 로직 평가, windup 종료 → 같은 틱에 돌진 첫 이동).
 */
import type { EnemyDef } from '../types/gameData';
import { angleDegOf, clampCircleToRoom, dist, normalize, normalizeDeg, pointSegmentDistance } from './geometry';
import { emit, requireEnemyDef, SIM_EPS, type SimState } from './internalTypes';
import { spawnEnemyBullet } from './projectiles';
import type { Combatant, EnemyState } from './simTypes';
import { hasReached } from './time';
import { movementFactor } from './ultimate';

/** 한 틱 안에서 허용하는 최대 상태 전이 수 (0ms 지속 데이터에서의 무한 루프 방지) */
const MAX_TRANSITIONS_PER_TICK = 8;

// ---------------------------------------------------------------------------
// 적/보스 공용 공격 헬퍼
// ---------------------------------------------------------------------------

/**
 * 돌진 1틱: 고정 방향으로 이동(클램프) → 이번 틱 이동 구간 vs 플레이어 원 스윕.
 * 접촉 시 chargeHits < maxHits 이면 대기 피격 등록(+1) — "접촉 = 1회 시도" 규칙(등록 시점 소모).
 * 벽에 막혔으면 true.
 */
export function chargeMove(
  s: SimState,
  c: Combatant,
  speedPxS: number,
  hitRadiusPx: number,
  maxHits: number,
  damage: number,
): boolean {
  const fromX = c.x;
  const fromY = c.y;
  const stepPx = speedPxS * movementFactor(s, c) / s.hz;
  const r = clampCircleToRoom(fromX + c.lockedDirX * stepPx, fromY + c.lockedDirY * stepPx, c.radius, s.roomW, s.roomH);
  c.x = r.x;
  c.y = r.y;
  const p = s.player;
  if (c.chargeHits < maxHits && pointSegmentDistance(p.x, p.y, fromX, fromY, r.x, r.y) <= hitRadiusPx + p.radius + SIM_EPS) {
    c.chargeHits += 1;
    s.pendingPlayerHits.push({ ownerUid: c.uid, damage, sourceKind: 'charge' });
  }
  return r.clamped;
}

/** 지면 폭발: 중심거리 <= radius + playerR 이면 대기 피격 1회 등록 + groundBlast 이벤트 */
export function groundBlast(
  s: SimState,
  ownerUid: number,
  isBoss: boolean,
  x: number,
  y: number,
  radiusPx: number,
  damage: number,
  maxHits: number,
  color: string,
): void {
  const p = s.player;
  if (maxHits > 0 && dist(p.x, p.y, x, y) <= radiusPx + p.radius + SIM_EPS) {
    s.pendingPlayerHits.push({ ownerUid, damage, sourceKind: 'ground' });
  }
  emit(s, { type: 'groundBlast', ownerUid, isBoss, x, y, radiusPx, color });
}

// ---------------------------------------------------------------------------
// 상태 전이
// ---------------------------------------------------------------------------

function enterMove(s: SimState, e: EnemyState): void {
  e.ai = 'move';
  e.stateStartTick = s.tick;
  e.retreatStartTick = null;
}

function enterRecovery(s: SimState, e: EnemyState): void {
  e.ai = 'recovery';
  e.stateStartTick = s.tick;
}

/** windup 시작 (lockAt: windupStart): 조준 방향·지면 위치 고정, 선딜 동안 정지 */
function startWindup(s: SimState, e: EnemyState, def: EnemyDef): void {
  const p = s.player;
  e.ai = 'windup';
  e.stateStartTick = s.tick;
  e.retreatStartTick = null;
  const dir = normalize(p.x - e.x, p.y - e.y) ?? { x: 1, y: 0 }; // zeroDirectionFallback: positiveX
  e.lockedDirX = dir.x;
  e.lockedDirY = dir.y;
  e.lockedDirDeg = normalizeDeg(angleDegOf(dir.x, dir.y));
  e.lockedX = p.x;
  e.lockedY = p.y;
  e.facingDeg = e.lockedDirDeg;
  e.chargeHits = 0;
  emit(s, { type: 'enemyWindup', uid: e.uid, defId: e.defId, isBoss: false, attackKind: def.attack.kind });
}

/** move: 거리 밴드 유지 (접근 / 밴드 진입 시 windup / 너무 가까우면 후퇴) */
function moveLogic(s: SimState, e: EnemyState, def: EnemyDef): boolean {
  const p = s.player;
  const ai = s.data.dungeon.enemyAI;
  const dx = p.x - e.x;
  const dy = p.y - e.y;
  const d = Math.hypot(dx, dy); // distance: center
  const toward = normalize(dx, dy) ?? { x: 1, y: 0 };
  e.facingDeg = normalizeDeg(angleDegOf(toward.x, toward.y));

  if (d >= def.minPx - SIM_EPS && d <= def.maxPx + SIM_EPS) {
    startWindup(s, e, def);
    return true;
  }
  if (def.movePxS <= 0 || !ai.moveUntilInBand) {
    startWindup(s, e, def);
    return true;
  }
  const stepPx = def.movePxS * movementFactor(s, e) / s.hz;

  if (d > def.maxPx) {
    // 밴드보다 멀다 → 플레이어 쪽으로 접근
    e.retreatStartTick = null;
    const c = clampCircleToRoom(e.x + toward.x * stepPx, e.y + toward.y * stepPx, e.radius, s.roomW, s.roomH);
    e.x = c.x;
    e.y = c.y;
    return false;
  }

  // 너무 가깝다 → ifTooClose: retreatIfPossibleElseWindup
  if (e.retreatStartTick === null) e.retreatStartTick = s.tick;
  if (hasReached(s.tick, e.retreatStartTick, ai.maxRetreatMs, s.hz)) {
    startWindup(s, e, def);
    return true;
  }
  const c = clampCircleToRoom(e.x - toward.x * stepPx, e.y - toward.y * stepPx, e.radius, s.roomW, s.roomH);
  if (dist(c.x, c.y, p.x, p.y) <= d + SIM_EPS) {
    // 벽 등으로 거리가 늘지 않음 → 즉시 windup
    startWindup(s, e, def);
    return true;
  }
  e.x = c.x;
  e.y = c.y;
  return false;
}

/**
 * 정지 규칙이 꺼진 경우(freezeOnWindup / freezeOnRecovery = false)의 밴드 유지 이동.
 * 상태 전이 없이 접근/후퇴 이동만 한다 (고정된 조준 방향은 바꾸지 않는다).
 */
function bandDrift(s: SimState, e: EnemyState, def: EnemyDef): void {
  if (def.movePxS <= 0) return;
  const p = s.player;
  const dx = p.x - e.x;
  const dy = p.y - e.y;
  const d = Math.hypot(dx, dy);
  let sign = 0;
  if (d > def.maxPx + SIM_EPS) sign = 1;
  else if (d < def.minPx - SIM_EPS) sign = -1;
  if (sign === 0) return;
  const toward = normalize(dx, dy) ?? { x: 1, y: 0 };
  const stepPx = (def.movePxS * movementFactor(s, e) / s.hz) * sign;
  const c = clampCircleToRoom(e.x + toward.x * stepPx, e.y + toward.y * stepPx, e.radius, s.roomW, s.roomH);
  e.x = c.x;
  e.y = c.y;
}

/** 선딜 종료 → 공격 실행 */
function executeAttack(s: SimState, e: EnemyState, def: EnemyDef): void {
  const atk = def.attack;
  emit(s, {
    type: 'enemyAttack',
    uid: e.uid,
    defId: e.defId,
    isBoss: false,
    attackKind: atk.kind,
    x: e.x,
    y: e.y,
    dirDeg: e.lockedDirDeg,
  });
  switch (atk.kind) {
    case 'charge':
      e.ai = 'charge';
      e.stateStartTick = s.tick;
      e.chargeHits = 0;
      return;
    case 'line':
    case 'fan':
      for (const a of atk.anglesDeg) {
        spawnEnemyBullet(s, {
          sourceId: e.defId,
          ownerUid: e.uid,
          x: e.x,
          y: e.y,
          deg: e.lockedDirDeg + a,
          speedPxS: atk.speedPxS,
          rangePx: atk.rangePx,
          damage: atk.damage,
          erasable: atk.erasable,
          attackKind: atk.kind,
          color: def.color,
        });
      }
      enterRecovery(s, e);
      return;
    case 'ground':
      groundBlast(s, e.uid, false, e.lockedX, e.lockedY, atk.radiusPx, atk.damage, atk.maxHits, def.color);
      enterRecovery(s, e);
      return;
  }
}

/** 돌진 중: [start, start+duration) 동안 이동, 벽에 막히면 즉시 recovery (wallStop) */
function chargeStep(s: SimState, e: EnemyState, def: EnemyDef): boolean {
  const atk = def.attack;
  if (atk.kind !== 'charge') {
    enterRecovery(s, e);
    return true;
  }
  if (hasReached(s.tick, e.stateStartTick, atk.durationMs, s.hz)) {
    enterRecovery(s, e);
    emit(s, { type: 'chargeEnded', uid: e.uid, isBoss: false, reason: 'duration' });
    return true;
  }
  const hitWall = chargeMove(s, e, atk.speedPxS, atk.hitRadiusPx, atk.maxHits, atk.damage);
  if (hitWall) {
    enterRecovery(s, e);
    emit(s, { type: 'chargeEnded', uid: e.uid, isBoss: false, reason: 'wall' });
    return true;
  }
  return false;
}

/** 상태 1회 평가. 같은 틱에 다시 평가해야 하는 전이가 일어나면 true */
function stepEnemyState(s: SimState, e: EnemyState, def: EnemyDef): boolean {
  switch (e.ai) {
    case 'grace':
      if (!hasReached(s.tick, e.stateStartTick, s.data.dungeon.entryGraceMs, s.hz)) return false;
      enterMove(s, e);
      return true;
    case 'move':
      return moveLogic(s, e, def);
    case 'windup':
      if (!hasReached(s.tick, e.stateStartTick, def.windupMs, s.hz)) {
        if (!s.data.dungeon.enemyAI.freezeOnWindup) bandDrift(s, e, def);
        return false;
      }
      executeAttack(s, e, def);
      return true;
    case 'charge':
      return chargeStep(s, e, def);
    case 'recovery':
      if (!hasReached(s.tick, e.stateStartTick, def.recoveryMs, s.hz)) {
        if (!s.data.dungeon.enemyAI.freezeOnRecovery) bandDrift(s, e, def);
        return false;
      }
      enterMove(s, e);
      return true;
  }
}

/**
 * 몸체 접촉 피해: rules.attacks.contactDamage > 0 이고 enemyAI.noContactDamage 가 false 일 때만
 * 몸이 겹친 적마다 대기 피격을 등록한다 (현재 데이터는 0 / true → 접촉 피해 없음).
 */
function registerContactHits(s: SimState): void {
  const amount = s.rules.attacks.contactDamage;
  if (amount <= 0 || s.data.dungeon.enemyAI.noContactDamage) return;
  const p = s.player;
  for (const e of s.enemies) {
    if (!e.alive || e.hp <= 0) continue;
    if (dist(p.x, p.y, e.x, e.y) <= p.radius + e.radius + SIM_EPS) {
      s.pendingPlayerHits.push({ ownerUid: e.uid, damage: amount, sourceKind: 'contact' });
    }
  }
}

/** PRE c: 일반 적 AI (spawnIndex 순). HP 0 대기 중(디버그 처치 예약)인 개체는 행동하지 않는다 */
export function updateEnemies(s: SimState): void {
  for (const e of s.enemies) {
    if (!e.alive || e.hp <= 0) continue;
    const def = requireEnemyDef(s, e.defId);
    for (let i = 0; i < MAX_TRANSITIONS_PER_TICK; i++) {
      if (!stepEnemyState(s, e, def)) break;
    }
  }
  registerContactHits(s);
}
