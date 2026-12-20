import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import {
  clearCombatantsForTest, enterRoomForTest, makeInput, simState, spawnEnemyForTest, stepN,
} from '../src/sim/testSupport';
import type { GameData } from '../src/types/gameData';

const rules = raw.meta.rules.ultimate;
const attack = makeInput({ attackPressed: true });
const cast = makeInput({ skillPressed: true });
const ultimate = makeInput({ ultimatePressed: true });

function arena(characterId = 'soha') {
  const sim = new RunSimulation({ data: structuredClone(raw) as unknown as GameData, seed: 4242, characterId });
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  return sim;
}
function dummy(sim: RunSimulation, dx = 24, hp = 9999) {
  const { x, y } = sim.player;
  const target = spawnEnemyForTest(sim, 'rain_haechi', x + dx, y, { frozen: true });
  target.hp = target.maxHp = hp;
  return target;
}
const basicPercent = (ms: number) => Math.round(rules.basicPerSecond * ms) / 1000;

describe('처리된 피해의 출처와 공격별 충전 상한', () => {
  it.each(raw.weapons)('$name 한 번 발동 시 다발·관통·폭발·다중 접촉을 모두 더해도 공격 간격 한도', (w) => {
    const sim = arena();
    simState(sim).player.lootWeaponId = w.id;
    dummy(sim, 20);
    dummy(sim, 42);
    const events = [...sim.step(attack), ...stepN(sim, 24).map(({ ev }) => ev)];
    expect(events.filter(e => e.type === 'basicAttack')).toHaveLength(1);
    const hits = events.filter(e => e.type === 'enemyDamaged');
    expect(hits.length).toBeGreaterThanOrEqual(w.id === 'crystal_brush' ? 1 : 2);
    if (w.id === 'paper_swallow') expect(hits).toHaveLength(3);
    if (w.id === 'lotus_fans') expect(hits).toHaveLength(4);
    expect(sim.player.ultimateGauge).toBe(basicPercent(w.intervalMs));
  });

  it('무기 교체 후 도달한 관통 화살은 발사 당시 무기의 한도를 유지한다', () => {
    const sim = arena();
    const p = simState(sim).player;
    dummy(sim, 65);
    dummy(sim, 170);
    p.lootWeaponId = 'willow_bow';
    sim.step(attack);
    expect(p.ultimateGauge).toBe(0);
    p.lootWeaponId = 'full_moon_jade';
    const events = stepN(sim, 48);
    expect(events.filter(x => x.ev.type === 'enemyDamaged')).toHaveLength(2);
    expect(p.ultimateGauge).toBe(basicPercent(500));
  });

  it('MP 부족 시 실제 사용한 장우산으로 충전한다', () => {
    const sim = arena();
    dummy(sim);
    const p = simState(sim).player;
    p.lootWeaponId = 'rain_chime';
    p.mp = 0;
    expect(sim.step(attack).some(ev => ev.type === 'starterFallback')).toBe(true);
    expect(p.ultimateGauge).toBe(basicPercent(500));
  });

  it('두 적을 한 번에 처치하면 처치 보너스만 두 번 적용한다', () => {
    const sim = arena();
    dummy(sim, 25, 1);
    dummy(sim, 36, 1);
    sim.step(attack);
    expect(sim.player.ultimateGauge).toBe(basicPercent(500) + 2 * rules.killBonus);
    expect(sim.room.phase).toBe('cleared');
  });

  it('빗나감·디버그 처치는 충전하지 않는다', () => {
    const sim = arena();
    dummy(sim, 220);
    sim.step(attack);
    stepN(sim, 9);
    sim.queueDebug({type: 'killAllEnemies'});
    sim.step(makeInput());
    expect(sim.player.ultimateGauge).toBe(0);
  });

  it.each(['soha', 'yeonha'])('%s 일반 스킬은 한 시전마다 한도를 다시 적용한다', id => {
    const sim = arena(id);
    for (let i = 0; i < 5; ++i) dummy(sim, 24 + 2 * i);
    sim.step(cast);
    stepN(sim, 480);
    expect(sim.player.ultimateGauge).toBe(rules.skillCastCap);
    sim.step(cast);
    expect(sim.player.ultimateGauge).toBe(2 * rules.skillCastCap);
  });

  it('한 대상에게 4파동이 맞아도 한 시전의 잔여 한도까지만 적립한다', () => {
    const sim = arena('yeonha');
    dummy(sim);
    sim.step(cast);
    for (let i = 1; i <= 4; ++i) {
      if (i > 1) stepN(sim, 30);
      expect(sim.player.ultimateGauge).toBe(Math.min(i * rules.skillPerHit, rules.skillCastCap));
    }
  });

  it('100% 알림은 한 번만, 미리 발동한 파동은 소모 후에도 같은 한도를 이어 쓴다', () => {
    const sim = arena('yeonha');
    dummy(sim);
    const p = simState(sim).player;
    p.ultimateGauge = 99.999;
    const events = [...sim.step(cast), ...stepN(sim, 30).map(x => x.ev)];
    expect(events.filter(e => e.type === 'ultimateReady')).toHaveLength(1);
    expect(p.ultimateGauge).toBe(100);
    sim.step(ultimate);
    expect(p.ultimateGauge).toBe(0);
    stepN(sim, 100);
    expect(p.ultimateGauge).toBe(Math.max(0, rules.skillCastCap - 2 * rules.skillPerHit));
  });

  it.each(['soha', 'yeonha'])('%s 궁극기는 막타와 일반 적중으로 스스로 충전하지 않는다', id => {
    const sim = arena(id);
    dummy(sim, 22, 1);
    dummy(sim, 36, 32);
    dummy(sim, 42);
    simState(sim).player.ultimateGauge = 100;
    const events = [...sim.step(ultimate), ...stepN(sim, 150).map(x => x.ev)];
    expect(events.filter(e => e.type === 'enemyKilled')).toHaveLength(2);
    expect(events.some(e => e.type === 'ultimateReady')).toBe(false);
    expect(sim.player.ultimateGauge).toBe(0);
  });

  it('폭우 직후 일반 파동이 낸 막타는 정상 충전한다', () => {
    const sim = arena('yeonha');
    dummy(sim, 20, 20);
    dummy(sim, 23);
    simState(sim).player.ultimateGauge = 100;
    sim.step(ultimate);
    sim.step(cast);
    expect(sim.player.ultimateGauge).toBe(2 * rules.skillPerHit + rules.killBonus);
  });

  it('방 전환 시 소수점과 만충을 유지하고 알림을 다시 울리지 않으며 새 런은 비운다', () => {
    const sim = arena();
    expect(sim.player.ultimateGauge).toBe(0);
    dummy(sim, 24, 1);
    simState(sim).player.lootWeaponId = 'crescent_hairpin';
    sim.step(attack);
    const after = basicPercent(300) + rules.killBonus;
    expect(sim.player.ultimateGauge).toBe(after);
    enterRoomForTest(sim, 2);
    expect(sim.player.ultimateGauge).toBe(after);
    simState(sim).player.ultimateGauge = 100;
    for (let i = 3; i < sim.plan.rooms.length; i++) {
      expect(enterRoomForTest(sim, i).some(e => e.type === 'ultimateReady')).toBe(false);
      expect(sim.player.ultimateGauge).toBe(100);
    }
    expect(arena().player.ultimateGauge).toBe(0);
  });
});
