/** 궁극기의 시전·파동·둔화. 시간은 전부 시뮬레이션 틱으로만 진행한다. */
import { circlesOverlap } from './geometry';
import { clamp, emit, gatherCombatants, pushEnemyDamage, type SimState } from './internalTypes';
import type { Combatant, UltimateState } from './simTypes';
import { findTarget } from './targeting';
import { hasReached, msToTicksCeil } from './time';

/** 회피 우선. 유효하지 않은 입력은 소비·예약·피드백 없이 무시한다. */
export function tryCastUltimate(s: SimState): boolean {
  const p = s.player;
  if (!s.input.ultimatePressed || p.ultimateGauge !== 100 || s.room.phase !== 'combat' ||
      !p.alive || p.dodge !== null || p.ultimate !== null) return false;

  const def = s.character.ultimate;
  const target = def.type === 'downpour' ? findTarget(s, p.x, p.y, def.range) : null;
  const { x, y } = target ?? p;
  p.ultimateGauge = 0;
  p.invulnEndTick = Math.max(p.invulnEndTick, s.tick + msToTicksCeil(s.rules.ultimate.invulnerableMs, s.hz));
  // 쿨타임은 그대로 둔다. 이미 날아간 탄과 연하의 파문은 별도로 계속 처리한다.
  p.swing = null;
  if (p.skill?.type === 'slash') p.skill = null;
  p.ultimate = {
    id: def.id, x, y, radiusPx: def.radiusPx,
    startTick: s.tick,
    endTick: s.tick + Math.max(1, msToTicksCeil(def.duration, s.hz)),
    nextPulseIndex: 0,
    lastPulseTick: -1,
  };
  emit(s, { type: 'ultimateCast', ultimateId: def.id, characterId: p.characterId, x, y, radiusPx: def.radiusPx });
  return true;
}

function inside(field: UltimateState, c: Combatant): boolean {
  return circlesOverlap(field.x, field.y, field.radiusPx, c.x, c.y, c.radius);
}

function refreshSlow(s: SimState, c: Combatant): void {
  // PRE 이동은 시전 틱에 이미 끝났다. 다음 틱부터 잔여 시간만큼 이동 속도를 낮춘다.
  c.slowEndTick = s.tick + 1 + msToTicksCeil(s.character.ultimate.slowLingerMs, s.hz);
}

/** 폭우에 맞은 적만 영역 안에서 남은 시간을 갱신한다. 이번 이동으로 이탈하면 다음 틱부터 잔여 시간. */
export function sustainRainSlow(s: SimState): void {
  const field = s.player.ultimate;
  if (field === null || s.character.ultimate.type !== 'downpour') return;
  for (const c of gatherCombatants(s)) {
    if (s.tick < c.slowEndTick && inside(field, c)) refreshSlow(s, c);
  }
}

/** 원본 속도와 AI 패턴 시계·발사체 속도는 보존하고 이동 거리만 줄인다. */
export function movementFactor(s: SimState, c: Combatant): number {
  if (s.tick >= c.slowEndTick) return 1;
  const slow = s.character.ultimate.slowPercent;
  return Number.isFinite(slow) ? clamp(1 - slow / 100, 0.1, 1) : 1;
}

/** skill 단계에서 일반 파문과 독립적으로 실행. 발동한 틱에만 개화의 탄 소거가 뒤따른다. */
export function advanceUltimate(s: SimState): void {
  const field = s.player.ultimate;
  if (field === null) return;
  const def = s.character.ultimate;
  const { x, y, radiusPx } = field;
  while (field.nextPulseIndex < def.pulseTimesMs.length) {
    const index = field.nextPulseIndex;
    const at = def.pulseTimesMs[index];
    if (at === undefined || !hasReached(s.tick, field.startTick, at, s.hz)) break;
    field.nextPulseIndex++;
    field.lastPulseTick = s.tick;
    emit(s, { type: 'ultimatePulse', ultimateId: field.id, index, x, y, radiusPx });
    for (const c of gatherCombatants(s)) {
      if (!inside(field, c)) continue;
      if (def.type === 'downpour') refreshSlow(s, c);
      pushEnemyDamage(s, c.uid, def.damage, 'ultimate');
    }
  }
}

/** 방 종료나 사망 시 연출·판정만 정리한다. 같은 런의 충전량은 보존한다. */
export function cancelUltimate(s: SimState): void {
  s.player.ultimate = null;
  for (const c of gatherCombatants(s)) c.slowEndTick = 0;
}
