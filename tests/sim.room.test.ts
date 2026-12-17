import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import {
  autopilotInput,
  clearCombatantsForTest,
  enterRoomForTest,
  findRoomIndex,
  makeInput,
  simState,
  spawnEnemyBulletForTest,
  spawnEnemyForTest,
  stepN,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

function types(events: readonly SimEvent[]): string[] {
  return events.map((e) => e.type);
}

describe('방 정리 (checkClear)', () => {
  it('normalClear 보상, MP +20(최대치 캡), 출구 개방, roomsCleared++', () => {
    const data = freshData();
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 2 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    const s = simState(sim);
    expect(sim.room.phase).toBe('combat');
    expect(sim.room.exitOpen).toBe(false);
    s.player.mp = 50;
    sim.queueDebug({ type: 'killAllEnemies' });
    const ev = sim.step(makeInput());
    const killed = ev.filter((e) => e.type === 'enemyKilled');
    expect(killed).toHaveLength(sim.plan.rooms[1]?.rosterIds.length ?? -1);
    const cleared = ev.find((e) => e.type === 'roomCleared');
    expect(cleared).toEqual({ type: 'roomCleared', roomIndex: 1, kind: 'normal', shardsAwarded: 4, mpRestored: 10 });
    expect(sim.player.mp).toBe(60);
    expect(sim.room.phase).toBe('cleared');
    expect(sim.room.exitOpen).toBe(true);
    expect(sim.room.clearedTick).toBe(sim.tick - 1);
    expect(sim.roomsCleared).toBe(1);
    expect(sim.shardsEarned).toBe(data.hub.economy.reward.start + 4);
    expect(sim.enemies).toHaveLength(0);
  });

  it('clearRoomCancels: 투사체·스윙·스킬(대시)·텔레그래프·대기 피격을 모두 취소', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 2 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    const s = simState(sim);
    const k = spawnEnemyForTest(sim, 'ink_kingfisher', 240, 40, { active: true }); // d = 104 → 후퇴 중
    spawnEnemyBulletForTest(sim, { x: 400, y: 250, speedPxS: 10 });
    stepN(sim, 1, makeInput({ skillPressed: true, moveX: -1 }));
    expect(s.player.skill?.type).toBe('dash');
    s.pendingPlayerHits.push({ ownerUid: k.uid, damage: 2, sourceKind: 'charge' });
    sim.queueDebug({ type: 'killAllEnemies' });
    const ev = sim.step(makeInput());
    expect(types(ev)).toContain('roomCleared');
    expect(ev.find((e) => e.type === 'dashEnded')).toMatchObject({ reason: 'canceled' });
    expect(types(ev)).not.toContain('playerDamaged');
    expect(sim.projectiles).toHaveLength(0);
    expect(sim.player.skill).toBeNull();
    expect(sim.player.swing).toBeNull();
    expect(sim.telegraphs).toHaveLength(0);
    expect(s.pendingPlayerHits).toHaveLength(0);
  });

  it('정리 후 휘두르기도 취소되고, 열린 문으로 다음 방에 입장한다 (doorUsed → roomEntered)', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 6 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    spawnEnemyForTest(sim, 'rain_haechi', 440, 250, { frozen: true });
    // 닫힌 문
    const exit = sim.plan.rooms[1]?.exit;
    if (!exit) throw new Error('출구 없음');
    sim.queueDebug({ type: 'teleportPlayer', x: exit.doorPx[0], y: exit.doorPx[1] });
    let ev = sim.step(makeInput({ interactPressed: true }));
    expect(ev).toContainEqual({ type: 'doorLocked', dir: exit.dir });
    expect(sim.getInteraction()).toEqual({ kind: 'door', dir: exit.dir, open: false });
    // 휘두르기 중 정리
    sim.step(makeInput({ attackHeld: true }));
    expect(sim.player.swing).not.toBeNull();
    sim.queueDebug({ type: 'killAllEnemies' });
    sim.step(makeInput());
    expect(sim.player.swing).toBeNull();
    expect(sim.getInteraction()).toEqual({ kind: 'door', dir: exit.dir, open: true });
    const before = sim.tick;
    ev = sim.step(makeInput({ interactPressed: true }));
    expect(types(ev)).toEqual(['doorUsed', 'roomEntered', ...(sim.plan.rooms[2]?.isCombat ? ['combatStarted'] : [])]);
    expect(ev[0]).toEqual({ type: 'doorUsed', fromRoomIndex: 1, dir: exit.dir });
    expect(sim.roomIndex).toBe(2);
    expect(sim.room.enterTick).toBe(before);
    expect([sim.player.x, sim.player.y]).toEqual(sim.data.dungeon.spawnPx);
  });

  it('보물 방: 비전투, 출구 즉시 개방, treasurePool 에서 바닥 무기 1개', () => {
    const data = freshData();
    const sim = new RunSimulation({ data, characterId: 'yeonha', seed: 9 });
    const idx = findRoomIndex(sim, 'treasure');
    const ev = enterRoomForTest(sim, idx);
    expect(sim.room.phase).toBe('peaceful');
    expect(sim.room.exitOpen).toBe(true);
    const drop = ev.find((e) => e.type === 'lootDropped');
    expect(drop).toMatchObject({ source: 'treasure', x: data.dungeon.loot.defaultFloorPositionPx[0], y: data.dungeon.loot.defaultFloorPositionPx[1] });
    expect(data.dungeon.loot.treasurePool.map((w) => w.id)).toContain(sim.floorItems[0]?.weaponId);
    // 방을 나가면 바닥 아이템은 사라지고 장착 무기는 유지
    simState(sim).player.lootWeaponId = 'willow_bow';
    enterRoomForTest(sim, idx + 1);
    expect(sim.floorItems).toHaveLength(0);
    expect(sim.player.lootWeaponId).toBe('willow_bow');
  });

  it('일반 방 정리 시 루팅은 normalPool 에서만, 확률적으로 떨어진다', () => {
    const data = freshData();
    let dropped = 0;
    for (let seed = 0; seed < 60; seed++) {
      const sim = new RunSimulation({ data: structuredClone(data), characterId: 'soha', seed });
      enterRoomForTest(sim, 1);
      sim.queueDebug({ type: 'killAllEnemies' });
      const drops = sim.step(makeInput()).filter((e) => e.type === 'lootDropped');
      for (const d of drops) {
        expect(d).toMatchObject({ source: 'normal' });
        expect(data.dungeon.loot.normalPool.map((w) => w.id)).toContain(d.type === 'lootDropped' ? d.weaponId : '');
      }
      dropped += drops.length;
    }
    expect(dropped).toBeGreaterThan(5);
    expect(dropped).toBeLessThan(45);
  });
});

describe('런 종료', () => {
  it('HP 0 → outcome defeat, 이후 step 은 no-op', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'yeonha', seed: 2 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    spawnEnemyForTest(sim, 'rain_haechi', 440, 250, { frozen: true });
    const s = simState(sim);
    s.player.shield = 0;
    s.player.hp = 1;
    spawnEnemyBulletForTest(sim, { x: s.player.x, y: s.player.y, damage: 2 });
    const ev = sim.step(makeInput());
    expect(types(ev).slice(-3)).toEqual(['playerDamaged', 'playerDied', 'runEnded']);
    expect(ev[ev.length - 1]).toEqual({ type: 'runEnded', outcome: 'defeat' });
    expect(sim.outcome).toBe('defeat');
    expect(sim.player.alive).toBe(false);
    const tick = sim.tick;
    const snapshot = JSON.stringify(sim.player);
    expect(sim.step(makeInput({ attackHeld: true, moveX: 1, skillPressed: true }))).toEqual([]);
    expect(sim.tick).toBe(tick);
    expect(JSON.stringify(sim.player)).toBe(snapshot);
  });

  it('디버그 setPlayerHp 0 도 패배로 처리된다', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 2 });
    sim.queueDebug({ type: 'setPlayerHp', hp: 0 });
    const ev = sim.step(makeInput());
    expect(types(ev)).toEqual(['roomEntered', 'playerDied', 'runEnded']);
    expect(sim.outcome).toBe('defeat');
  });

  it('시뮬레이션은 데이터를 변경하지 않는다 (깊게 동결된 데이터로도 전체 런 진행)', () => {
    const deepFreeze = <T>(o: T): T => {
      if (o !== null && typeof o === 'object' && !Object.isFrozen(o)) {
        Object.freeze(o);
        for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
      }
      return o;
    };
    const data = deepFreeze(freshData());
    const before = JSON.stringify(data);
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 77 });
    sim.queueDebug({ type: 'setGodMode', on: true });
    for (let i = 0; i < 60000 && sim.outcome === null; i++) sim.step(autopilotInput(sim));
    expect(sim.outcome).toBe('clear');
    expect(JSON.stringify(data)).toBe(before);
  });

  it('자동 조종(갓 모드)으로 모든 방을 지나 보스를 쓰러뜨린다 — 소하/연하', () => {
    for (const characterId of ['soha', 'yeonha']) {
      const data = freshData();
      const sim = new RunSimulation({ data, characterId, seed: 4242 });
      sim.queueDebug({ type: 'setGodMode', on: true });
      const visited: string[] = [];
      for (let i = 0; i < 60000 && sim.outcome === null; i++) {
        for (const e of sim.step(autopilotInput(sim))) if (e.type === 'roomEntered') visited.push(e.kind);
      }
      expect(sim.outcome).toBe('clear');
      expect(visited).toEqual(sim.plan.rooms.map((r) => r.kind));
      expect(sim.roomsCleared).toBe(sim.plan.normalCount + 1);
      const reward = data.hub.economy.reward;
      expect(sim.shardsEarned).toBe(reward.start + reward.treasure + sim.plan.normalCount * reward.normalClear + reward.bossClear);
    }
  });
});
