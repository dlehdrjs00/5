import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  makeInput,
  simState,
  spawnEnemyBulletForTest,
  spawnEnemyForTest,
  stepN,
} from '../src/sim/testSupport';

function combat(characterId = 'soha', data = structuredClone(raw) as unknown as GameData) {
  const sim = new RunSimulation({ data, characterId, seed: 4242 });
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  spawnEnemyForTest(sim, 'rain_haechi', 440, 144, { frozen: true });
  return sim;
}

const dodge = makeInput({ dodgePressed: true });

describe('공용 회피', () => {
  it.each(['soha', 'yeonha'])('%s 이동 우선·대각선 정규화·11틱 동안 총 72px, 홀드 공격과 스킬보다 우선', (id) => {
    const sim = combat(id);
    const { x, y } = sim.player;
    const ev = sim.step({ ...dodge, moveX: -1, moveY: 1, attackHeld: true, skillPressed: true });
    expect(ev).toEqual([{ type: 'dodgeStarted', x, y, dirDeg: 135 }]);
    expect(Math.hypot(sim.player.x - x, sim.player.y - y)).toBeCloseTo(72 / 11, 9);
    const hold = makeInput({ moveX: 1, attackHeld: true, skillPressed: true });
    // 중간 방향 입력은 받지 않는다. 이동/공격/스킬은 12번째 틱에 재개한다.
    expect(stepN(sim, 10, hold)).toEqual([]);
    expect(sim.player.dodge).toBeNull();
    expect(sim.player.facingDeg).toBe(135);
    expect(sim.player.x).toBeCloseTo(x - 72 * Math.SQRT1_2, 9);
    expect(sim.player.y).toBeCloseTo(y + 72 * Math.SQRT1_2, 9);
    expect(sim.getSkillCooldownRemainingMs()).toBe(0);
    const x0 = sim.player.x;
    spawnEnemyForTest(sim, 'rain_haechi', x0 + 50, sim.player.y, { frozen: true });
    expect(sim.step(makeInput({ moveX: 1, attackHeld: true }))).toContainEqual(expect.objectContaining({ type: 'basicAttack' }));
    expect(sim.player.x).toBeGreaterThan(x0);
  });

  it('정지 시 마지막 방향으로 움직이며, 적을 재조준하지 않는다', () => {
    const sim = combat();
    sim.step(makeInput({ moveY: -1 }));
    const { x, y } = sim.player;
    expect(sim.step(dodge)).toEqual([{ type: 'dodgeStarted', x, y, dirDeg: -90 }]);
    stepN(sim, 10);
    expect(sim.player).toMatchObject({ x, y: y - 72 });
  });

  it.each([-1, 1])('벽과 모서리에서 몸체를 방 안에 유지하고 즉시 이탈 가능 (%i)', (sign) => {
    const sim = combat();
    const { player: p, roomW, roomH } = simState(sim);
    p.x = sign > 0 ? roomW - 24 : 24;
    p.y = sign > 0 ? roomH - 48 : 48;
    for (let i = 0; i < 11; i++) {
      sim.step(makeInput({ dodgePressed: i === 0, moveX: sign, moveY: sign }));
      expect(p.x).toBeGreaterThanOrEqual(p.radius);
      expect(p.x).toBeLessThanOrEqual(roomW - p.radius);
      expect(p.y).toBeGreaterThanOrEqual(p.radius);
      expect(p.y).toBeLessThanOrEqual(roomH - p.radius);
    }
    expect(p.x).toBe(sign > 0 ? roomW - p.radius : p.radius);
    expect(p.y).toBe(sign > 0 ? roomH - p.radius : p.radius);
    const { x, y } = p;
    sim.step(makeInput({ moveX: -sign, moveY: -sign }));
    expect((p.x - x) * sign).toBeLessThan(0);
    expect((p.y - y) * sign).toBeLessThan(0);
  });

  it('시작 틱부터 10틱은 탄에 무적이고 마지막 이동 틱에는 피격된다', () => {
    const sim = combat();
    const shield = sim.player.shield;
    for (let i = 0; i < 11; i++) {
      spawnEnemyBulletForTest(sim, { x: sim.player.x + 6, y: sim.player.y });
      const types = sim.step(makeInput({ dodgePressed: i === 0 })).map((e) => e.type);
      if (i < 10) {
        expect(types).toContain('playerHitIgnored');
        expect(types).not.toContain('playerDamaged');
        expect(sim.player.shield).toBe(shield);
      } else {
        expect(types).toEqual(['playerDamaged']);
        expect(sim.player.shield).toBe(shield - 1);
      }
      expect(sim.projectiles).toHaveLength(0);
    }
  });

  it('해치 돌진을 통과하면 무적 중 접촉 시도가 소모되고 한 돌진으로 재피격되지 않는다', () => {
    const sim = combat();
    const haechi = spawnEnemyForTest(sim, 'rain_haechi', 225, 144, { active: true });
    haechi.ai = 'charge';
    haechi.stateStartTick = sim.tick;
    haechi.lockedDirX = 1;
    haechi.lockedDirY = 0;
    haechi.lockedDirDeg = 0;
    const ev = sim.step({ ...dodge, moveX: -1 });
    expect(ev).toContainEqual({ type: 'playerHitIgnored', reason: 'invulnerable' });
    const later = stepN(sim, 20);
    expect(haechi.chargeHits).toBe(1);
    expect(later.some(({ ev }) => ev.type === 'playerDamaged')).toBe(false);
    expect(sim.player.shield).toBe(sim.player.maxShield);
  });

  it('회피를 시작해도 이미 받은 공격의 긴 무적·방어막 지연 시간을 줄이거나 늘리지 않는다', () => {
    const sim = combat();
    spawnEnemyBulletForTest(sim, { x: sim.player.x, y: sim.player.y });
    sim.step(makeInput());
    const { invulnEndTick, shieldClockStartTick } = sim.player;
    sim.step(dodge);
    expect(sim.player).toMatchObject({ invulnEndTick, shieldClockStartTick });
  });

  it('1.8초(108틱) 동안 재입력을 버리고 정확히 경계에서 다시 허용한다', () => {
    const sim = combat();
    const start = sim.tick;
    expect(sim.getDodgeCooldownRemainingMs()).toBe(0);
    const starts = stepN(sim, 108, dodge).filter(({ ev }) => ev.type === 'dodgeStarted');
    expect(starts.map((x) => x.tick)).toEqual([start]);
    expect(sim.player.dodgeReadyTick).toBe(start + 108);
    expect(sim.getDodgeCooldownRemainingMs()).toBe(0);
    expect(sim.step(dodge)).toContainEqual(expect.objectContaining({ type: 'dodgeStarted' }));
    expect(sim.getDodgeCooldownRemainingMs()).toBeCloseTo(1800 - 1000 / 60);
  });

  it('이동 거리·지속·무적·쿨타임과 전투 방 입장 초기화는 데이터에 따른다', () => {
    const data = structuredClone(raw) as unknown as GameData;
    data.meta.rules.dodge = { distancePx: 61, durationMs: 150, invulnerableMs: 100, cooldownMs: 2000 };
    const sim = combat('yeonha', data);
    sim.step(dodge);
    expect(sim.player.dodge?.endTick).toBe(9);
    expect(sim.player.invulnEndTick).toBe(6);
    expect(sim.player.dodgeReadyTick).toBe(120);
    stepN(sim, 8);
    expect(sim.player.x).toBe(301);
    enterRoomForTest(sim, 2);
    expect(sim.getDodgeCooldownRemainingMs()).toBe(0);
    sim.step(dodge);
    expect(sim.player.dodge).not.toBeNull();
    enterRoomForTest(sim, 1);
    expect(sim.player.dodge).toBeNull();
    expect(sim.getDodgeCooldownRemainingMs()).toBe(0);
    expect(sim.isPlayerInvulnerable()).toBe(false);
  });

  it.each(['attackPressed', 'skillPressed'])('회피는 진행 중인 %s 판정을 취소하지만 이미 시작된 쿨타임은 유지한다', (key) => {
    const sim = combat();
    sim.step(makeInput({ [key]: true }));
    expect(sim.player.swing ?? sim.player.skill).not.toBeNull();
    const { attackReadyTick, skillReadyTick } = sim.player;
    const target = spawnEnemyForTest(sim, 'rain_haechi', 280, 144, { frozen: true });
    const ev = sim.step({ ...dodge, attackHeld: true });
    expect(ev.map((e) => e.type)).toEqual(['dodgeStarted']);
    expect(sim.player).toMatchObject({ skill: null, swing: null, attackReadyTick, skillReadyTick });
    expect(target.hp).toBe(target.maxHp);
  });

  it('연하가 회피해도 기존 파동의 예약된 타격은 유지한다', () => {
    const sim = combat('yeonha');
    sim.step(makeInput({ skillPressed: true }));
    stepN(sim, 28);
    sim.step(dodge);
    expect(sim.player.dodge).not.toBeNull();
    expect(sim.step(makeInput())).toContainEqual(expect.objectContaining({ type: 'pulse', index: 1 }));
  });
});
