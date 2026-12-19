/**
 * meta.rules.tickOrder 가 실제 단계 실행 순서를 정하는지 확인한다.
 * 같은 시나리오를 기본 데이터와 "두 단계 순서만 바꾼 런 사본"으로 돌려 결과가 달라지는 쌍을 본다.
 * 기대값(피해·방어막·틱)은 모두 데이터에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, TickPhase } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  findShooterDefForTest,
  makeInput,
  moveTickPhaseBefore,
  simState,
  spawnEnemyForTest,
  spawnIncomingShotForTest,
  stepN,
  type TickedEvent,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

function types(events: readonly TickedEvent[]): string[] {
  return events.map((x) => x.ev.type);
}

function ofType<T extends SimEvent['type']>(events: readonly TickedEvent[], type: T): Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> {
  const out: Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> = [];
  for (const x of events) if (x.ev.type === type) out.push({ tick: x.tick, ev: x.ev as Extract<SimEvent, { type: T }> });
  return out;
}

/** 기본 데이터에서 first 가 second 보다 앞임을 확인하고, (기본, first 를 second 뒤로 보낸 사본) 데이터 쌍을 만든다 */
function orderPair(first: TickPhase, second: TickPhase): [GameData, GameData] {
  const base = freshData();
  const order = base.meta.rules.tickOrder;
  expect(order.indexOf(first)).toBeGreaterThanOrEqual(0);
  expect(order.indexOf(first)).toBeLessThan(order.indexOf(second));
  const swapped = freshData();
  swapped.meta.rules.tickOrder = moveTickPhaseBefore(order, second, first);
  return [base, swapped];
}

/** 1번(일반) 방 전투: 로스터를 비우고, 무기 사거리·참격 범위 밖 구석에 정리를 미루는 정지 적 하나만 둔다 */
function holdSim(data: GameData): RunSimulation {
  const sim = new RunSimulation({ data, characterId: 'soha', seed: 2 });
  sim.step(makeInput());
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  spawnEnemyForTest(sim, 'rain_haechi', 440, 250, { frozen: true });
  return sim;
}

/** 다음 step(현재 틱)에 첫 방어막 회복이 도래하도록 방어막을 1 깎고 회복 시계를 맞춘다 */
function makeShieldRegenDueNow(sim: RunSimulation): void {
  const s = simState(sim);
  s.player.shield = s.player.maxShield - 1;
  s.player.shieldRegenCount = 0;
  s.player.shieldClockStartTick = s.tick - msToTicksCeil(s.rules.damage.shieldDelayMs, s.hz);
}

describe('tickOrder — 단계 순서를 바꾸면 결과가 바뀐다 (데이터 주도)', () => {
  it('skill → basic: 같은 틱의 공격·스킬 입력은 참격만 시전(locksBasic) — basic 을 앞으로 옮기면 휘두른 뒤 참격이 휘두르기를 취소(cancelActiveSwing)', () => {
    const skill = raw.characters.find((c) => c.id === 'soha')?.skill;
    if (skill === undefined || skill.type !== 'slash') throw new Error('소하 참격 스킬 정의가 없다');
    expect(skill.locksBasic).toBe(true);
    expect(skill.cancelActiveSwing).toBe(true);
    const [base, swapped] = orderPair('skill', 'basic');
    const run = (data: GameData) => {
      const sim = holdSim(data);
      const ev = stepN(sim, 1, makeInput({ attackPressed: true, skillPressed: true }));
      return { sim, t: types(ev).filter((x) => x === 'skillCast' || x === 'basicAttack') };
    };
    const a = run(base);
    expect(a.t).toEqual(['skillCast']);
    expect(a.sim.player.skill?.type).toBe('slash');
    expect(a.sim.player.swing).toBeNull();
    const b = run(swapped);
    expect(b.t).toEqual(['basicAttack', 'skillCast']);
    expect(b.sim.player.skill?.type).toBe('slash');
    expect(b.sim.player.swing).toBeNull();
  });

  it('damageEnemies → checkClear: 마지막 적을 죽인 틱에 정리 — checkClear 를 앞으로 옮기면 한 틱 늦게 정리', () => {
    const [base, swapped] = orderPair('damageEnemies', 'checkClear');
    const run = (data: GameData) => {
      const sim = holdSim(data);
      clearCombatantsForTest(sim);
      const weapon = data.weapons.find((w) => w.id === sim.player.starterWeaponId);
      if (weapon === undefined || weapon.kind !== 'sector') throw new Error('소하 기본 무기가 근접 부채꼴이 아니다');
      const p = sim.player;
      const target = spawnEnemyForTest(sim, 'rain_haechi', p.x + weapon.range / 2, p.y, { frozen: true });
      target.hp = weapon.damage * weapon.hitsPerContact; // 한 번 휘두르면 죽는다
      const t0 = sim.tick;
      const ev = stepN(sim, 2, makeInput({ attackPressed: true }));
      return { t0, killed: ofType(ev, 'enemyKilled'), cleared: ofType(ev, 'roomCleared') };
    };
    const a = run(base);
    expect(a.killed.map((x) => x.tick)).toEqual([a.t0]);
    expect(a.cleared.map((x) => x.tick)).toEqual([a.t0]);
    const b = run(swapped);
    expect(b.killed.map((x) => x.tick)).toEqual([b.t0]);
    expect(b.cleared.map((x) => x.tick)).toEqual([b.t0 + 1]);
  });

  it('checkClear → recoverIfAlive: 회복이 도래한 틱에 방을 정리하면 회복하지 않는다 — recoverIfAlive 를 앞으로 옮기면 정리 직전에 회복', () => {
    const [base, swapped] = orderPair('checkClear', 'recoverIfAlive');
    expect(raw.meta.rules.run.freezeResourcesOutsideCombat).toBe(true); // 정리 뒤에는 회복이 멈춘다
    const run = (data: GameData) => {
      const sim = holdSim(data);
      makeShieldRegenDueNow(sim);
      sim.queueDebug({ type: 'killAllEnemies' });
      const ev = stepN(sim, 1, makeInput());
      const later = stepN(sim, msToTicksCeil(data.meta.rules.damage.shieldTickMs, data.meta.rules.tickHz) * 2, makeInput());
      return { sim, t: types(ev).filter((x) => x === 'roomCleared' || x === 'shieldRegen'), laterRegen: ofType(later, 'shieldRegen').length };
    };
    const a = run(base);
    expect(a.t).toEqual(['roomCleared']);
    expect(a.sim.player.shield).toBe(a.sim.player.maxShield - 1);
    expect(a.laterRegen).toBe(0);
    const b = run(swapped);
    expect(b.t).toEqual(['shieldRegen', 'roomCleared']);
    expect(b.sim.player.shield).toBe(b.sim.player.maxShield);
  });

  it('damagePlayer → recoverIfAlive: 회복이 도래한 틱에 맞으면 회복 시계가 다시 시작돼 회복하지 않는다 — 순서를 바꾸면 회복 후 피격', () => {
    const [base, swapped] = orderPair('damagePlayer', 'recoverIfAlive');
    expect(raw.meta.rules.damage.resetShieldDelayOn).toBe('acceptedHit');
    const run = (data: GameData) => {
      const sim = holdSim(data);
      const shooter = findShooterDefForTest(data);
      expect(sim.player.maxShield - 1).toBeGreaterThanOrEqual(shooter.attack.damage); // 방어막만으로 받는다
      makeShieldRegenDueNow(sim);
      spawnIncomingShotForTest(sim, shooter);
      expect(sim.isPlayerInvulnerable()).toBe(false);
      const ev = stepN(sim, 1, makeInput());
      return { sim, damage: shooter.attack.damage, t: types(ev).filter((x) => x === 'playerDamaged' || x === 'shieldRegen') };
    };
    const a = run(base);
    expect(a.t).toEqual(['playerDamaged']);
    expect(a.sim.player.shield).toBe(a.sim.player.maxShield - 1 - a.damage);
    expect(a.sim.player.hp).toBe(a.sim.player.maxHp);
    const b = run(swapped);
    expect(b.t).toEqual(['shieldRegen', 'playerDamaged']);
    expect(b.sim.player.shield).toBe(b.sim.player.maxShield - b.damage);
    expect(b.sim.player.hp).toBe(b.sim.player.maxHp);
  });
});
