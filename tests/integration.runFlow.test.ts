/**
 * 허브 → 출격 → 던전 시뮬레이션 → 귀환 → 다시 출격 통합 흐름.
 * DungeonScene 과 같은 경로로 시뮬레이션을 만든다: GameSession.startRun() 의 runData·characterId·seed 로 new RunSimulation(...).
 * GameSession 은 공개 API 만 쓰고, 저장소는 메모리 저장소다. 기대값은 원본 JSON 에서 따로 계산한다.
 */
import { afterEach, describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, ReturnOutcome, RoomKindKey } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
import {
  clearCombatantsForTest,
  findShooterDefForTest,
  makeInput,
  spawnEnemyForTest,
  spawnIncomingShotForTest,
} from '../src/sim/testSupport';
import { DataManager } from '../src/systems/DataManager';
import { GameSession, type RunLaunchInfo, type RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';

const BASE = structuredClone(raw) as unknown as GameData;

function makeSession(): GameSession {
  const manager = new DataManager(raw);
  const save = new SaveManager({
    saveDefault: manager.data.hub.economy.saveDefault,
    storageKey: saveKeyFor(manager.data.meta.id),
    storage: new MemoryStorage(),
  });
  return new GameSession(manager, save);
}

afterEach(() => {
  GameSession.resetInstanceForTests();
});

/** 지갑을 채우고 상점에서 모든 업그레이드를 최대 레벨까지 산다 (허브 구매 경로) */
function buyAllUpgradesToMax(session: GameSession): void {
  const total = BASE.upgrades.reduce((sum, up) => sum + up.costs.slice(0, up.maxLevel).reduce((a, b) => a + b, 0), 0);
  session.save.setNumber(BASE.hub.economy.currency.id, total);
  for (const up of BASE.upgrades) {
    for (let level = 1; level <= up.maxLevel; level++) expect(session.buyUpgrade(up.id)).toMatchObject({ ok: true, newLevel: level });
  }
  expect(session.getCurrency()).toBe(0);
  expect(session.getUpgradeLevels()).toEqual(Object.fromEntries(BASE.upgrades.map((up) => [up.id, up.maxLevel])));
}

/** 업그레이드 target(점 경로, '*' = 모든 원소)이 구체 경로와 같은 값을 가리키는가 */
function targetMatches(target: string, concretePath: string): boolean {
  const a = target.split('.');
  const b = concretePath.split('.');
  return a.length === b.length && a.every((seg, i) => seg === '*' || seg === b[i]);
}

/** 레벨 기록에서 concretePath 에 더해질 값 (mode add) */
function bonusAt(levels: Record<string, number>, concretePath: string): number {
  let sum = 0;
  for (const up of BASE.upgrades) {
    expect(up.mode).toBe('add');
    if (targetMatches(up.target, concretePath)) sum += up.perLevel * (levels[up.id] ?? 0);
  }
  return sum;
}

/** DungeonScene 과 같은 방법으로 시뮬레이션을 만든다 */
function simOf(launch: RunLaunchInfo): RunSimulation {
  return new RunSimulation({ data: launch.runData, characterId: launch.characterId, seed: launch.seed });
}

/** 실제 문을 지나 kind 방까지 간다 (전투 방은 디버그 일괄 처치로 정리). 도중 이벤트를 돌려준다 */
function walkTo(sim: RunSimulation, kind: RoomKindKey): SimEvent[] {
  const events: SimEvent[] = [];
  for (let guard = 0; sim.room.plan.kind !== kind; guard++) {
    if (guard > sim.plan.rooms.length) throw new Error(`${kind} 방에 도달하지 못했다`);
    if (sim.room.phase === 'combat') {
      sim.queueDebug({ type: 'killAllEnemies' });
      events.push(...sim.step(makeInput()));
    }
    const exit = sim.room.plan.exit;
    if (exit === null) throw new Error('출구가 없다');
    sim.queueDebug({ type: 'teleportPlayer', x: exit.doorPx[0], y: exit.doorPx[1] });
    events.push(...sim.step(makeInput({ interactPressed: true })));
  }
  return events;
}

/** DungeonScene 의 런 결과 기록과 같은 모양 */
function resultOf(sim: RunSimulation, launch: RunLaunchInfo): RunResult {
  const outcome = sim.outcome;
  if (outcome === null) throw new Error('런이 끝나지 않았다');
  return {
    outcome,
    characterId: launch.characterId,
    keeperId: launch.keeperId,
    shardsEarned: sim.shardsEarned,
    roomsCleared: sim.roomsCleared,
    roomsTotal: sim.plan.rooms.filter((r) => r.isCombat).length,
  };
}

describe('허브 업그레이드 → 출격 런 (GameSession.startRun 의 runData 로 만든 시뮬레이션)', () => {
  it('업그레이드를 모두 최대로 산 뒤 출격하면 업그레이드된 최대치로 가득 찬 채 시작한다 (소하/연하)', () => {
    const session = makeSession();
    const original = JSON.stringify(session.data);
    buyAllUpgradesToMax(session);
    const levels = session.getUpgradeLevels();
    BASE.characters.forEach((c, i) => {
      session.selectCharacter(c.id);
      const launch = session.startRun(100 + i);
      expect(launch.characterId).toBe(c.id);
      const p = simOf(launch).player;
      const maxHp = c.stats.hp + bonusAt(levels, `characters.${i}.stats.hp`);
      const maxShield = c.stats.shield + bonusAt(levels, `characters.${i}.stats.shield`);
      const maxMp = c.stats.mp + bonusAt(levels, `characters.${i}.stats.mp`);
      expect(maxHp).toBeGreaterThan(c.stats.hp); // 업그레이드가 실제로 들어간 조합이다
      expect(maxMp).toBeGreaterThan(c.stats.mp);
      expect([p.maxHp, p.hp, p.maxShield, p.shield, p.maxMp, p.mp], c.id).toEqual([maxHp, maxHp, maxShield, maxShield, maxMp, maxMp]);
    });
    // 원본 데이터는 그대로다 (업그레이드는 런 사본에만)
    expect(JSON.stringify(session.data)).toBe(original);
  });

  it('최대 방어막 지연 업그레이드로 출격: 피격 후 (기본 지연 + 보너스)ms 를 올림한 틱에 첫 회복', () => {
    const session = makeSession();
    buyAllUpgradesToMax(session);
    const delayPath = 'meta.rules.damage.shieldDelayMs';
    const delayMs = BASE.meta.rules.damage.shieldDelayMs + bonusAt(session.getUpgradeLevels(), delayPath);
    expect(delayMs).toBeLessThan(BASE.meta.rules.damage.shieldDelayMs);
    const hz = BASE.meta.rules.tickHz;
    for (const c of BASE.characters) {
      session.selectCharacter(c.id);
      const launch = session.startRun(7);
      expect(launch.runData.meta.rules.damage.shieldDelayMs).toBe(delayMs);
      const sim = simOf(launch);
      walkTo(sim, 'normal');
      // 첫 전투 방: 로스터를 비우고 멀리 정지한 적 하나만 두어 피격 1회만 통제한다
      clearCombatantsForTest(sim);
      spawnEnemyForTest(sim, 'rain_haechi', 440, 250, { frozen: true });
      spawnIncomingShotForTest(sim, findShooterDefForTest(launch.runData));
      const H = sim.tick;
      expect(sim.step(makeInput()).some((e) => e.type === 'playerDamaged')).toBe(true);
      const regen: number[] = [];
      for (let i = 0; i < msToTicksCeil(delayMs, hz) + 1; i++) {
        const t = sim.tick;
        if (sim.step(makeInput()).some((e) => e.type === 'shieldRegen')) regen.push(t);
      }
      expect(regen, c.id).toEqual([H + msToTicksCeil(delayMs, hz)]);
    }
  });
});

describe('귀환 후 다음 출격 — 루팅 무기는 런 밖으로 나오지 않는다 (dungeon.loot.discardEquippedLootOnReturn)', () => {
  it.each(['defeat', 'clear'] as ReturnOutcome[])('%s 귀환 뒤 같은 캐릭터로 다시 출격하면 기본 무기만 들고 시작한다', (outcome) => {
    expect(BASE.dungeon.loot.discardEquippedLootOnReturn).toBe(true);
    expect(BASE.dungeon.loot.keepEquippedAcrossRooms).toBe(true);
    const session = makeSession();
    const character = BASE.characters[0];
    if (character === undefined) throw new Error('캐릭터가 없다');
    session.selectCharacter(character.id);
    const first = session.startRun(4242);
    const firstData = JSON.stringify(first.runData);
    const sim = simOf(first);

    // 보물 방에서 바닥 무기를 줍는다
    walkTo(sim, 'treasure');
    const item = sim.floorItems[0];
    if (item === undefined) throw new Error('보물 방 바닥 무기가 없다');
    sim.queueDebug({ type: 'teleportPlayer', x: item.x, y: item.y });
    expect(sim.step(makeInput({ interactPressed: true }))).toContainEqual({ type: 'lootEquipped', weaponId: item.weaponId, replacedWeaponId: null });
    const lootId = item.weaponId;
    expect(lootId).not.toBe(character.startingWeaponId);

    if (outcome === 'clear') {
      walkTo(sim, 'boss');
      expect(sim.player.lootWeaponId).toBe(lootId); // 방을 옮겨도 런 안에서는 유지된다
      sim.queueDebug({ type: 'killAllEnemies' });
    } else {
      sim.queueDebug({ type: 'setPlayerHp', hp: 0 });
    }
    expect(sim.step(makeInput()).some((e) => e.type === 'runEnded')).toBe(true);
    expect(sim.outcome).toBe(outcome);
    expect(sim.player.lootWeaponId).toBe(lootId);
    expect(JSON.stringify(first.runData)).toBe(firstData); // 런이 출격 데이터를 바꾸지 않는다

    // 귀환 정산
    const walletBefore = session.getCurrency();
    session.finishRun(resultOf(sim, first));
    const summary = session.consumePendingReturn();
    expect(summary?.result.outcome).toBe(outcome);
    expect(summary?.walletAfter).toBe(walletBefore + (summary?.granted ?? NaN));
    expect(session.consumePendingReturn()).toBeNull();
    expect(JSON.stringify(session.save.data)).not.toContain(lootId);

    // 같은 캐릭터로 다시 출격
    session.selectCharacter(character.id);
    const second = session.startRun(4242);
    expect(JSON.stringify(second.runData)).toBe(firstData);
    expect(second.runData).not.toBe(first.runData); // 출격마다 새 사본
    const next = simOf(second);
    expect(next.player.lootWeaponId).toBeNull();
    expect(next.player.starterWeaponId).toBe(character.startingWeaponId);
    expect(next.getNextAttackWeaponId()).toBe(character.startingWeaponId);
    walkTo(next, 'treasure');
    expect(next.player.lootWeaponId).toBeNull(); // 같은 시드의 보물 방까지 가도 저절로 장착되지 않는다
  });
});
