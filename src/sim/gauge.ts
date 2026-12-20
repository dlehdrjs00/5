import { emit, type PendingEnemyDamage, type SimState } from './internalTypes';

// 공개 상태는 백분율, 합산과 한도 차감은 0.001% 단위 정수로 처리한다.
const UNIT = 1000;
const FULL = 100 * UNIT;

/** 같은 발사에서 갈라진 모든 탄, 관통·폭발, 또는 한 번의 시전이 이 한도를 공유한다. */
export interface ChargeBudget {
  readonly perHit: number;
  remaining: number;
}

export function basicCharge(s: SimState, intervalMs: number): ChargeBudget {
  const perHit = Math.round(s.rules.ultimate.basicPerSecond * intervalMs * UNIT / 1000);
  return { perHit, remaining: perHit };
}

export function skillCharge(s: SimState): ChargeBudget {
  const rules = s.rules.ultimate;
  return { perHit: Math.round(rules.skillPerHit * UNIT), remaining: Math.round(rules.skillCastCap * UNIT) };
}

/** 실제 피해를 처리한 순서로만 충전한다. 막타 출처도 이 피해 한 건으로 판별한다. */
export function chargeOnDamage(s: SimState, hit: PendingEnemyDamage, killed: boolean): void {
  if (hit.source === 'ultimate' || hit.source === 'debug' || hit.amount <= 0) return;
  const budget = hit.charge;
  const gain = budget ? Math.min(budget.perHit, budget.remaining) : 0;
  // 이미 만충일 때 맞힌 공격도 한도를 소모한다. 이후 탄이나 파동이 새 한도를 얻지 않는다.
  if (budget) budget.remaining -= gain;
  const bonus = killed ? Math.round(s.rules.ultimate.killBonus * UNIT) : 0;
  const p = s.player;
  if (gain + bonus === 0 || p.ultimateGauge >= 100) return;
  const next = Math.min(FULL, Math.round(p.ultimateGauge * UNIT) + gain + bonus);
  p.ultimateGauge = next / UNIT;
  if (next === FULL) emit(s, { type: 'ultimateReady', characterId: p.characterId });
}
