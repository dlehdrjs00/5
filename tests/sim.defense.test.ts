import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import { buildRunData } from '../src/systems/UpgradeApplier';
import type { SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  makeInput,
  simState,
  spawnEnemyBulletForTest,
  spawnEnemyForTest,
  stepN,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

function combatSim(characterId: string, data: GameData = freshData()): RunSimulation {
  const sim = new RunSimulation({ data, characterId, seed: 11 });
  sim.step(makeInput());
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  // 방이 정리되지 않도록 멀리 정지한 적 하나를 둔다
  spawnEnemyForTest(sim, 'ink_kingfisher', 440, 40, { frozen: true });
  return sim;
}

/** 플레이어 중심에 적 탄을 놓아 다음 step 에 맞게 한다 */
function shootPlayer(sim: RunSimulation, damage: number): void {
  spawnEnemyBulletForTest(sim, { x: sim.player.x, y: sim.player.y, damage });
}

function types(events: readonly SimEvent[]): string[] {
  return events.map((e) => e.type);
}

describe('방어막 회복 타이밍 (firstTickAtDelay)', () => {
  it('피격 틱 + shieldDelayMs 정확한 틱에 +1, 이후 shieldTickMs 마다 +1, 최대치에서 정지', () => {
    const data = freshData();
    const sim = combatSim('soha', data);
    const HZ = data.meta.rules.tickHz;
    const delay = msToTicksCeil(data.meta.rules.damage.shieldDelayMs, HZ); // 180
    const tickGap = msToTicksCeil(data.meta.rules.damage.shieldTickMs, HZ); // 30
    stepN(sim, 5);
    shootPlayer(sim, 2);
    const H = sim.tick;
    const hit = sim.step(makeInput());
    expect(hit.find((e) => e.type === 'playerDamaged')).toMatchObject({ amount: 2, shieldLost: 2, hpLost: 0, shieldAfter: 4 });

    const shieldAfterTick = new Map<number, number>();
    const regenTicks: number[] = [];
    for (let i = 0; i < delay + tickGap * 4; i++) {
      const t = sim.tick;
      const ev = sim.step(makeInput());
      shieldAfterTick.set(t, sim.player.shield);
      if (ev.some((e) => e.type === 'shieldRegen')) regenTicks.push(t);
    }
    expect(shieldAfterTick.get(H + delay - 1)).toBe(4);
    expect(shieldAfterTick.get(H + delay)).toBe(5);
    expect(shieldAfterTick.get(H + delay + tickGap - 1)).toBe(5);
    expect(shieldAfterTick.get(H + delay + tickGap)).toBe(6);
    expect(regenTicks).toEqual([H + delay, H + delay + tickGap]);
    expect(sim.player.shield).toBe(sim.player.maxShield);
  });

  it('전투 외(방 정리 후)에는 회복이 동결된다', () => {
    const sim = combatSim('soha');
    shootPlayer(sim, 2);
    sim.step(makeInput());
    expect(sim.player.shield).toBe(4);
    sim.queueDebug({ type: 'killAllEnemies' });
    const ev = sim.step(makeInput());
    expect(types(ev)).toContain('roomCleared');
    stepN(sim, 600);
    expect(sim.room.phase).toBe('cleared');
    expect(sim.player.shield).toBe(4);
  });
});

describe('피격 무적과 피해 분배 (meta.rules.damage)', () => {
  it('650ms(39틱) 동안 피격 무시 — 방어막 시계 리셋 없음, 탄은 소모', () => {
    const data = freshData();
    const sim = combatSim('soha', data);
    const invTicks = msToTicksCeil(data.meta.rules.damage.hitInvulnerableMs, data.meta.rules.tickHz);
    expect(invTicks).toBe(39);
    shootPlayer(sim, 1);
    const H = sim.tick;
    sim.step(makeInput());
    expect(sim.player.invulnEndTick).toBe(H + 39);
    expect(sim.isPlayerInvulnerable()).toBe(true);
    for (let k = 1; k < invTicks; k++) {
      shootPlayer(sim, 1);
      const ev = sim.step(makeInput());
      expect(types(ev)).toContain('playerHitIgnored');
      expect(types(ev)).not.toContain('playerDamaged');
      expect(sim.player.shieldClockStartTick).toBe(H);
      expect(sim.projectiles.filter((p) => p.owner === 'enemy')).toHaveLength(0);
    }
    expect(sim.player.shield).toBe(5);
    expect(sim.isPlayerInvulnerable()).toBe(false);
    shootPlayer(sim, 1);
    const accepted = sim.tick;
    const ev = sim.step(makeInput());
    expect(accepted).toBe(H + 39);
    expect(types(ev)).toContain('playerDamaged');
    expect(sim.player.shield).toBe(4);
    expect(sim.player.shieldClockStartTick).toBe(H + 39);
  });

  it('동시 피격은 최고 피해 1건만 적용', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    const lantern = spawnEnemyForTest(sim, 'mist_lantern', 400, 250, { frozen: true });
    shootPlayer(sim, 1);
    shootPlayer(sim, 2);
    s.pendingPlayerHits.push({ ownerUid: lantern.uid, damage: 3, sourceKind: 'ground' });
    const ev = sim.step(makeInput());
    const dmg = ev.filter((e) => e.type === 'playerDamaged');
    expect(dmg).toEqual([
      { type: 'playerDamaged', amount: 3, shieldLost: 3, hpLost: 0, shieldAfter: 3, hpAfter: 12, sourceKind: 'ground' },
    ]);
    expect(sim.projectiles.filter((p) => p.owner === 'enemy')).toHaveLength(0);
  });

  it('방어막을 먼저 깎고 남은 피해는 HP 로 넘어간다', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    s.player.shield = 2;
    shootPlayer(sim, 3);
    const ev = sim.step(makeInput());
    expect(ev.find((e) => e.type === 'playerDamaged')).toMatchObject({
      amount: 3,
      shieldLost: 2,
      hpLost: 1,
      shieldAfter: 0,
      hpAfter: 11,
    });
  });

  it('갓 모드면 피격 후보가 있어도 무시된다', () => {
    const sim = combatSim('soha');
    sim.queueDebug({ type: 'setGodMode', on: true });
    shootPlayer(sim, 5);
    const ev = sim.step(makeInput());
    expect(types(ev)).not.toContain('playerDamaged');
    expect(sim.player.shield).toBe(6);
  });
});

describe('업그레이드가 반영된 런 사본 (게임과 같은 buildRunData 경로)', () => {
  /** 업그레이드 target(점 경로, '*' = 모든 원소)이 구체 경로와 같은 값을 가리키는가 — 적용기와 독립적으로 기대값을 세기 위한 비교 */
  function targetMatches(target: string, concretePath: string): boolean {
    const a = target.split('.');
    const b = concretePath.split('.');
    return a.length === b.length && a.every((seg, i) => seg === '*' || seg === b[i]);
  }

  /** levels 에서 concretePath 에 더해질 값 (mode add: perLevel × level 의 합) */
  function bonusAt(data: GameData, levels: Record<string, number>, concretePath: string): number {
    let sum = 0;
    for (const up of data.upgrades) {
      expect(up.mode).toBe('add');
      if (targetMatches(up.target, concretePath)) sum += up.perLevel * (levels[up.id] ?? 0);
    }
    return sum;
  }

  /** 모든 업그레이드를 같은 규칙으로 정한 레벨 기록 */
  function levelsOf(data: GameData, pick: (maxLevel: number, index: number) => number): Record<string, number> {
    return Object.fromEntries(data.upgrades.map((up, i) => [up.id, pick(up.maxLevel, i)]));
  }

  const DELAY_PATH = 'meta.rules.damage.shieldDelayMs';

  it('방어막 지연 업그레이드 레벨마다: 런 사본 shieldDelayMs = 기본 + 보너스, 피격 후 그 ms 를 올림한 틱에 첫 회복', () => {
    const base = freshData();
    const up = base.upgrades.find((u) => targetMatches(u.target, DELAY_PATH));
    if (up === undefined) throw new Error('방어막 지연 업그레이드가 없다');
    const hz = base.meta.rules.tickHz;
    for (let level = 0; level <= up.maxLevel; level++) {
      const levels = levelsOf(base, () => 0);
      levels[up.id] = level;
      const data = buildRunData(base, levels);
      const delayMs = base.meta.rules.damage.shieldDelayMs + bonusAt(base, levels, DELAY_PATH);
      expect(data.meta.rules.damage.shieldDelayMs).toBe(delayMs);
      const sim = combatSim('yeonha', data);
      shootPlayer(sim, 1);
      const H = sim.tick;
      expect(types(sim.step(makeInput()))).toContain('playerDamaged');
      const regen: number[] = [];
      for (let i = 0; i < msToTicksCeil(delayMs, hz) + 1; i++) {
        const t = sim.tick;
        if (sim.step(makeInput()).some((e) => e.type === 'shieldRegen')) regen.push(t);
      }
      expect(regen).toEqual([H + msToTicksCeil(delayMs, hz)]);
    }
    expect(JSON.stringify(base)).toBe(JSON.stringify(raw)); // 원본은 바뀌지 않는다
  });

  it('HP·방어막·MP 최대치 = 캐릭터 기본값 + 업그레이드 보너스, fullAtStart 로 가득 찬 채 시작 (레벨 0·혼합·최대)', () => {
    const base = freshData();
    expect(base.meta.rules.run.fullAtStart).toEqual(expect.arrayContaining(['shield', 'mp']));
    const combos = [levelsOf(base, () => 0), levelsOf(base, (max, i) => (i % 2 === 0 ? Math.min(2, max) : 1)), levelsOf(base, (max) => max)];
    for (const levels of combos) {
      const data = buildRunData(base, levels);
      base.characters.forEach((c, i) => {
        const sim = new RunSimulation({ data: structuredClone(data), characterId: c.id, seed: 1 });
        const p = sim.player;
        const maxHp = c.stats.hp + bonusAt(base, levels, `characters.${i}.stats.hp`);
        const maxShield = c.stats.shield + bonusAt(base, levels, `characters.${i}.stats.shield`);
        const maxMp = c.stats.mp + bonusAt(base, levels, `characters.${i}.stats.mp`);
        expect([p.maxHp, p.hp, p.maxShield, p.shield, p.maxMp, p.mp], `${c.id} ${JSON.stringify(levels)}`).toEqual([
          maxHp,
          maxHp,
          maxShield,
          maxShield,
          maxMp,
          maxMp,
        ]);
      });
    }
    // 최대 레벨 조합은 실제로 기본값보다 크다 (보너스가 0 인 우연한 통과 방지)
    const maxed = levelsOf(base, (max) => max);
    expect(bonusAt(base, maxed, 'characters.0.stats.hp')).toBeGreaterThan(0);
    expect(bonusAt(base, maxed, 'characters.0.stats.mp')).toBeGreaterThan(0);
  });
});
