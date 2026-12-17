/**
 * 전투 판정 단계: eraseProjectiles · damageEnemies · damagePlayer · recoverIfAlive.
 * 명세: IMPLEMENTATION_SPEC §2.8, §2.9, §2.11, §2.12
 */
import { circleIntersectsSector, pointSegmentDistance, segmentCircleFirstContact } from './geometry';
import { emit, findLiveCombatant, SIM_EPS, type SimState } from './internalTypes';
import type { Combatant } from './simTypes';
import { hasReached, msToTicksCeil } from './time';

// ---------------------------------------------------------------------------
// eraseProjectiles (§2.8)
// ---------------------------------------------------------------------------

/**
 * 탄 제거: 적 탄 중 erasable && attackKind ∈ canClearAttackKinds 를
 * canClearBullets 휘두르기(부채꼴 겹침) 또는 대시(이번 틱 구간 스윕)가 반사 없이 즉시 제거.
 */
export function eraseProjectilesPhase(s: SimState): void {
  const p = s.player;
  const swing = p.swing !== null && p.swing.canClearBullets ? p.swing : null;
  const skillDef = s.character.skill;
  const dash = p.skill !== null && p.skill.type === 'dash' && skillDef.canClearBullets ? p.skill : null;
  if (swing === null && dash === null) return;
  const kinds = s.rules.attacks.canClearAttackKinds;
  for (const pr of s.projectiles) {
    if (pr.dead || pr.owner !== 'enemy' || !pr.erasable) continue;
    const kind = pr.attackKind;
    if (kind === 'projectile' || !kinds.includes(kind)) continue;
    let by: 'swing' | 'dash' | null = null;
    let color = '';
    if (
      swing !== null &&
      circleIntersectsSector(pr.x, pr.y, pr.radius, swing.x, swing.y, swing.rangePx, swing.dirDeg, swing.arcDeg)
    ) {
      by = 'swing';
      color = swing.color;
    } else if (
      dash !== null &&
      pointSegmentDistance(pr.x, pr.y, dash.segFromX, dash.segFromY, dash.segToX, dash.segToY) <=
        dash.hitRadiusPx + pr.radius + SIM_EPS
    ) {
      by = 'dash';
      color = skillDef.vfxColor;
    }
    if (by === null) continue;
    // clearMode: destroyWithoutReflection
    pr.dead = true;
    emit(s, { type: 'bulletErased', x: pr.x, y: pr.y, by, color });
  }
}

// ---------------------------------------------------------------------------
// damageEnemies (§2.9)
// ---------------------------------------------------------------------------

function killCombatant(s: SimState, c: Combatant): void {
  c.alive = false;
  c.hp = 0;
  emit(s, { type: 'enemyKilled', uid: c.uid, defId: c.defId, isBoss: c.isBoss, x: c.x, y: c.y });
  s.shardsEarned += s.data.hub.economy.reward.perKill;
}

/** 대기 피해를 삽입 순서대로 적용(critEnabled = false). 사망 개체는 목록에서 제거 */
export function damageEnemiesPhase(s: SimState): void {
  const pending = s.pendingEnemyDamage;
  for (let i = 0; i < pending.length; i++) {
    const d = pending[i];
    if (d === undefined) continue;
    const c = findLiveCombatant(s, d.targetUid);
    if (c === null || c.hp <= 0) continue; // 이미 죽었거나 처치 예약(HP 0) 상태
    c.hp = Math.max(0, c.hp - d.amount);
    c.lastHitTick = s.tick;
    emit(s, {
      type: 'enemyDamaged',
      uid: c.uid,
      defId: c.defId,
      isBoss: c.isBoss,
      amount: d.amount,
      hpAfter: c.hp,
      x: c.x,
      y: c.y,
      source: d.source,
    });
    if (c.hp <= 0) killCombatant(s, c);
  }
  pending.length = 0;

  // 디버그 처치(killAllEnemies) 등으로 HP 0 이 된 개체도 이 단계에서 사망 처리
  for (const e of s.enemies) if (e.alive && e.hp <= 0) killCombatant(s, e);
  const b = s.boss;
  if (b !== null && b.alive && b.hp <= 0) killCombatant(s, b); // onHpZero: clearImmediately

  let w = 0;
  for (let i = 0; i < s.enemies.length; i++) {
    const e = s.enemies[i];
    if (e === undefined || !e.alive) continue;
    s.enemies[w] = e;
    w += 1;
  }
  s.enemies.length = w;
  if (s.boss !== null && !s.boss.alive) s.boss = null;
}

// ---------------------------------------------------------------------------
// damagePlayer (§2.11)
// ---------------------------------------------------------------------------

/** 수락된 피격 1건 적용: shieldFirst → overflowToHp, 피격 무적, 방어막 시계 리셋 */
function applyPlayerHit(s: SimState, amount: number, sourceKind: string): void {
  const p = s.player;
  const rules = s.rules.damage;
  const dmg = Math.max(0, amount);
  let shieldLost = 0;
  let hpLost = 0;
  if (rules.shieldFirst && p.shield > 0) {
    shieldLost = Math.min(p.shield, dmg);
    p.shield -= shieldLost;
    const rest = dmg - shieldLost;
    if (rest > 0 && rules.overflowToHp) {
      hpLost = Math.min(p.hp, rest);
      p.hp -= hpLost;
    }
  } else {
    hpLost = Math.min(p.hp, dmg);
    p.hp -= hpLost;
  }
  p.invulnEndTick = Math.max(p.invulnEndTick, s.tick + msToTicksCeil(rules.hitInvulnerableMs, s.hz));
  if (rules.resetShieldDelayOn === 'acceptedHit') {
    p.shieldClockStartTick = s.tick;
    p.shieldRegenCount = 0;
  }
  emit(s, {
    type: 'playerDamaged',
    amount: dmg,
    shieldLost,
    hpLost,
    shieldAfter: p.shield,
    hpAfter: p.hp,
    sourceKind,
  });
  if (p.hp <= 0) killPlayer(s);
}

/** 플레이어 사망 → outcome = returnOutcomeByEvent.playerHpZero */
export function killPlayer(s: SimState): void {
  const p = s.player;
  p.hp = 0;
  p.alive = false;
  emit(s, { type: 'playerDied' });
  const outcome = s.data.hub.dialoguePolicy.returnOutcomeByEvent.playerHpZero;
  s.outcome = outcome;
  emit(s, { type: 'runEnded', outcome });
}

/**
 * 피격 후보 수집(적 탄 스윕 + 돌진/지면 대기 피격) → 무적이면 전부 무시 → 아니면 최고 피해 1건만 적용.
 * 닿은 적 탄은 무적이어도 소모된다(consumeEnemyShotOnTouch).
 */
export function damagePlayerPhase(s: SimState): void {
  const p = s.player;
  const pending = s.pendingPlayerHits;
  if (s.clearedThisTick || s.room.phase !== 'combat' || !p.alive) {
    pending.length = 0;
    return;
  }
  const rules = s.rules.damage;
  let found = false;
  let bestDamage = Number.NEGATIVE_INFINITY;
  let bestKind = '';

  for (const pr of s.projectiles) {
    if (pr.owner !== 'enemy' || pr.dead) continue;
    const t = segmentCircleFirstContact(pr.prevX, pr.prevY, pr.x, pr.y, p.x, p.y, p.radius + pr.radius);
    if (t === null) continue;
    if (rules.consumeEnemyShotOnTouch) pr.dead = true;
    found = true;
    if (pr.damage > bestDamage) {
      bestDamage = pr.damage;
      bestKind = pr.attackKind;
    }
  }
  for (const h of pending) {
    // 같은 틱에 damageEnemies 로 죽은 적의 대기 피격은 버린다
    if (findLiveCombatant(s, h.ownerUid) === null) continue;
    found = true;
    if (h.damage > bestDamage) {
      bestDamage = h.damage;
      bestKind = h.sourceKind;
    }
  }
  pending.length = 0;

  if (!found || s.godMode) return;
  if (s.tick < p.invulnEndTick && rules.ignoreHitDuringInvulnerability) {
    emit(s, { type: 'playerHitIgnored', reason: 'invulnerable' });
    return;
  }
  // simultaneousEnemyHits: highestDamageOnly
  applyPlayerHit(s, bestDamage, bestKind);
}

// ---------------------------------------------------------------------------
// recoverIfAlive (§2.12)
// ---------------------------------------------------------------------------

/** 초당 회복량 누산 → 정수 회복분 반환 */
function accumulate(acc: number, perSecond: number, hz: number): { acc: number; whole: number } {
  const next = acc + perSecond / hz;
  const whole = Math.floor(next + SIM_EPS);
  return { acc: whole >= 1 ? next - whole : next, whole: whole >= 1 ? whole : 0 };
}

export function recoverPhase(s: SimState): void {
  const p = s.player;
  if (!p.alive || s.clearedThisTick) return;
  const inCombat = s.room.phase === 'combat';
  if (!inCombat && s.rules.run.freezeResourcesOutsideCombat) return;
  const rules = s.rules.damage;

  if (p.shield < p.maxShield && rules.shieldPerTick > 0) {
    // firstTickAtDelay: delay 시점에 첫 회복, 이후 tickMs 간격
    const steps = rules.firstTickAtDelay ? p.shieldRegenCount : p.shieldRegenCount + 1;
    const due = rules.shieldDelayMs + steps * rules.shieldTickMs;
    if (hasReached(s.tick, p.shieldClockStartTick, due, s.hz)) {
      p.shield = Math.min(p.maxShield, p.shield + rules.shieldPerTick);
      p.shieldRegenCount += 1;
      emit(s, { type: 'shieldRegen', shieldAfter: p.shield });
    }
  }

  if (rules.hpRegen > 0 && p.hp < p.maxHp) {
    const r = accumulate(s.hpRegenAcc, rules.hpRegen, s.hz);
    s.hpRegenAcc = r.acc;
    if (r.whole > 0) p.hp = Math.min(p.maxHp, p.hp + r.whole);
  }
  if (rules.passiveMpRegen > 0 && p.mp < p.maxMp) {
    const r = accumulate(s.mpRegenAcc, rules.passiveMpRegen, s.hz);
    s.mpRegenAcc = r.acc;
    if (r.whole > 0) p.mp = Math.min(p.maxMp, p.mp + r.whole);
  }
}
