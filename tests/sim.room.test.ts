import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { ClearCancelKey, GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
import {
  autopilotInput,
  clearCombatantsForTest,
  enterRoomForTest,
  findRoomIndex,
  findShooterDefForTest,
  makeInput,
  moveTickPhaseBefore,
  placeFloorItemForTest,
  simState,
  spawnEnemyBulletForTest,
  spawnEnemyForTest,
  spawnIncomingShotForTest,
  stepN,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

function types(events: readonly SimEvent[]): string[] {
  return events.map((e) => e.type);
}

/** 깊게 동결한다 (시뮬레이션이 데이터를 바꾸지 않음을 확인하거나, 여러 시뮬레이션이 한 사본을 안전하게 공유할 때) */
function deepFreeze<T>(o: T): T {
  if (o !== null && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

/** clearRoomCancels 에서 keys 를 뺀 런 사본 (빼는 키는 원본 데이터에 있어야 한다) */
function withoutCancels(...keys: ClearCancelKey[]): GameData {
  const data = freshData();
  for (const key of keys) expect(data.meta.rules.run.clearRoomCancels).toContain(key);
  data.meta.rules.run.clearRoomCancels = data.meta.rules.run.clearRoomCancels.filter((k) => !keys.includes(k));
  return data;
}

/** 1번(일반) 방 전투: 로스터를 비우고, 무기 사거리·대시 탐색 범위 밖 구석에 정리를 미루는 정지 적 하나만 둔다 */
function holdSim(characterId: string, data: GameData = freshData()): RunSimulation {
  const sim = new RunSimulation({ data, characterId, seed: 2 });
  sim.step(makeInput());
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  spawnEnemyForTest(sim, 'rain_haechi', 440, 250, { frozen: true });
  return sim;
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

  it('정리 틱 규칙(tickOrder: checkClear → damagePlayer): 같은 틱에 닿은 적 탄은 피해 없이 취소된다 — damagePlayer 를 checkClear 앞으로 옮긴 사본에서는 같은 탄이 피해를 준다', () => {
    /** 비무적 플레이어에게 이번 틱 이동 중 닿는 적 탄을 남기고, 같은 틱에 그 탄의 소유자(마지막 적)를 처치한다 */
    const clearTickWithIncomingShot = (data: GameData) => {
      const shooterDef = findShooterDefForTest(data);
      expect(data.meta.rules.attacks.enemyOwnerDeathCancelsShots).toBe(false); // 소유자가 죽어도 탄은 남는다
      const sim = new RunSimulation({ data, characterId: 'soha', seed: 2 });
      sim.step(makeInput());
      enterRoomForTest(sim, 1);
      clearCombatantsForTest(sim);
      const shooter = spawnEnemyForTest(sim, shooterDef.def.id, 440, 250, { frozen: true });
      spawnIncomingShotForTest(sim, shooterDef, 0, shooter.uid);
      expect(sim.isPlayerInvulnerable()).toBe(false);
      sim.queueDebug({ type: 'killAllEnemies' });
      const ev = sim.step(makeInput());
      return { sim, ev, attack: shooterDef.attack };
    };

    const base = freshData();
    const order = base.meta.rules.tickOrder;
    expect(order.indexOf('checkClear')).toBeLessThan(order.indexOf('damagePlayer'));
    const kept = clearTickWithIncomingShot(base);
    expect(types(kept.ev)).toEqual(expect.arrayContaining(['enemyKilled', 'roomCleared']));
    expect(types(kept.ev)).not.toContain('playerDamaged');
    expect(kept.sim.player.shield).toBe(kept.sim.player.maxShield);
    expect(kept.sim.player.hp).toBe(kept.sim.player.maxHp);
    expect(kept.sim.projectiles).toHaveLength(0);

    // projectiles 취소를 뺀 사본: 탄은 남지만 정리 틱(clearedThisTick)과 그 뒤(전투 아님)에는 피해 판정을 하지 않는다
    const lingering = clearTickWithIncomingShot(withoutCancels('projectiles'));
    expect(types(lingering.ev)).toContain('roomCleared');
    expect(types(lingering.ev)).not.toContain('playerDamaged');
    expect(lingering.sim.projectiles).toHaveLength(1);
    const after = stepN(lingering.sim, 10);
    expect(after.filter((x) => x.ev.type === 'playerDamaged')).toHaveLength(0);
    expect(lingering.sim.player.shield).toBe(lingering.sim.player.maxShield);

    const swapped = freshData();
    swapped.meta.rules.tickOrder = moveTickPhaseBefore(order, 'damagePlayer', 'checkClear');
    const hit = clearTickWithIncomingShot(swapped);
    const t = types(hit.ev);
    expect(t).toContain('roomCleared');
    expect(t).toContain('playerDamaged');
    expect(t.indexOf('playerDamaged')).toBeLessThan(t.indexOf('roomCleared'));
    expect(hit.ev.find((e) => e.type === 'playerDamaged')).toMatchObject({ amount: hit.attack.damage, sourceKind: hit.attack.kind });
    const p = hit.sim.player;
    expect(p.shield + p.hp).toBe(p.maxShield + p.maxHp - hit.attack.damage);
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
});

describe('clearRoomCancels — 정리 틱에 데이터(run.clearRoomCancels)에 적힌 일시 상태를 일괄 취소한다', () => {
  it('attacks: 진행 중인 휘두르기를 취소한다 (키를 뺀 사본에서는 activeMs 동안 남는다)', () => {
    for (const [data, canceled] of [
      [freshData(), true],
      [withoutCancels('attacks'), false],
    ] as const) {
      const sim = holdSim('soha', data);
      sim.step(makeInput({ attackPressed: true }));
      expect(sim.player.swing).not.toBeNull();
      sim.queueDebug({ type: 'killAllEnemies' });
      expect(types(sim.step(makeInput()))).toContain('roomCleared');
      expect(sim.player.swing === null).toBe(canceled);
    }
  });

  it('skills: 진행 중인 대시를 canceled 로 끝낸다 (키를 뺀 사본에서는 대시가 이어진다)', () => {
    for (const [data, canceled] of [
      [freshData(), true],
      [withoutCancels('skills'), false],
    ] as const) {
      const sim = holdSim('soha', data);
      sim.step(makeInput({ skillPressed: true }));
      expect(sim.player.skill?.type).toBe('dash');
      sim.queueDebug({ type: 'killAllEnemies' });
      const ev = sim.step(makeInput());
      expect(types(ev)).toContain('roomCleared');
      const ended = ev.filter((e) => e.type === 'dashEnded');
      if (canceled) {
        expect(ended).toMatchObject([{ type: 'dashEnded', reason: 'canceled' }]);
        expect(sim.player.skill).toBeNull();
      } else {
        expect(ended).toHaveLength(0);
        expect(sim.player.skill?.type).toBe('dash');
      }
    }
  });

  it('projectiles: 남은 적 탄을 모두 없앤다 (키를 뺀 사본에서는 그대로 남는다)', () => {
    for (const [data, canceled] of [
      [freshData(), true],
      [withoutCancels('projectiles'), false],
    ] as const) {
      const sim = holdSim('soha', data);
      const bullet = spawnEnemyBulletForTest(sim, { x: 400, y: 40, speedPxS: 0 }); // 플레이어와 멀리 떨어진 정지 탄
      sim.queueDebug({ type: 'killAllEnemies' });
      expect(types(sim.step(makeInput()))).toContain('roomCleared');
      expect(sim.projectiles.includes(bullet)).toBe(!canceled);
    }
  });

  it('scheduledEffects: 남은 펄스 예약을 취소한다 (skills 를 뺀 사본에서도 펄스가 더 나가지 않고, 둘 다 빼면 남은 펄스가 이어진다)', () => {
    const def = freshData().characters.find((c) => c.id === 'yeonha')?.skill;
    if (def === undefined || def.type !== 'targetPulse') throw new Error('연하 펄스 스킬 정의가 없다');
    const durationTicks = msToTicksCeil(def.duration, raw.meta.rules.tickHz);
    const run = (data: GameData) => {
      const sim = new RunSimulation({ data, characterId: 'yeonha', seed: 2 });
      sim.step(makeInput());
      enterRoomForTest(sim, 1);
      clearCombatantsForTest(sim);
      const p = sim.player;
      spawnEnemyForTest(sim, 'rain_haechi', p.x + def.range / 2, p.y, { frozen: true }); // 펄스 탐색 범위 안의 유일한 적
      const cast = types(sim.step(makeInput({ skillPressed: true })));
      expect(cast).toEqual(expect.arrayContaining(['skillCast', 'pulse'])); // 0ms 펄스는 시전 틱
      sim.queueDebug({ type: 'killAllEnemies' });
      expect(types(sim.step(makeInput()))).toContain('roomCleared');
      const skillAfterClear = sim.player.skill?.type ?? null;
      const later = stepN(sim, durationTicks);
      const pulses = later.filter((x) => x.ev.type === 'pulse' || x.ev.type === 'pulseSkipped').map((x) => x.ev.type);
      return { skillAfterClear, pulses };
    };
    expect(run(freshData())).toEqual({ skillAfterClear: null, pulses: [] });
    expect(run(withoutCancels('skills'))).toEqual({ skillAfterClear: 'targetPulse', pulses: [] });
    // 정리 후에는 대상이 없으므로 남은 펄스는 모두 건너뛴다 (missingTarget: skipPulse)
    const remaining = def.pulseTimesMs.length - 1;
    expect(run(withoutCancels('skills', 'scheduledEffects'))).toEqual({
      skillAfterClear: 'targetPulse',
      pulses: Array.from({ length: remaining }, () => 'pulseSkipped'),
    });
  });

  it('telegraphs: 정리 틱 뒤에는 텔레그래프가 없다 (POST 에서 전투 중 선딜 개체로만 다시 만들므로 키를 뺀 사본도 같다)', () => {
    for (const data of [freshData(), withoutCancels('telegraphs')]) {
      const { def } = findShooterDefForTest(data);
      const sim = holdSim('soha', data);
      const p = sim.player;
      // 거리 밴드 한가운데 → 첫 행동 틱에 선딜을 시작한다
      spawnEnemyForTest(sim, def.id, p.x - (def.minPx + def.maxPx) / 2, p.y, { active: true });
      sim.step(makeInput());
      expect(sim.telegraphs.length).toBeGreaterThan(0);
      sim.queueDebug({ type: 'killAllEnemies' });
      expect(types(sim.step(makeInput()))).toContain('roomCleared');
      expect(sim.telegraphs).toHaveLength(0);
    }
  });
});

describe('상호작용 거리 (경계 포함: dungeon.doorInteractRangePx · loot.interactRangePx)', () => {
  /** 시작 방 출구 방향이 dir 인 가장 작은 시드 */
  function seedWithStartExit(dir: string): number {
    const data = deepFreeze(freshData());
    for (let seed = 0; seed < 500; seed++) {
      if (new RunSimulation({ data, characterId: 'soha', seed }).plan.rooms[0]?.exit?.dir === dir) return seed;
    }
    throw new Error(`시작 방 출구가 ${dir} 인 시드를 찾지 못했다`);
  }

  it('문: 문 좌표까지 doorInteractRangePx 면 E 로 다음 방에 들어가고, 0.5px 더 멀면 아무 일도 없다 (모든 routeSteps 방향)', () => {
    const data = freshData();
    const range = data.dungeon.doorInteractRangePx;
    const [sx, sy] = data.dungeon.spawnPx;
    for (const route of data.dungeon.routeSteps) {
      const seed = seedWithStartExit(route.dir);
      for (const [dist, used] of [
        [range, true],
        [range + 0.5, false],
      ] as const) {
        const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed });
        sim.step(makeInput());
        const exit = sim.room.plan.exit;
        if (exit === null) throw new Error('시작 방 출구 없음');
        expect(exit.dir).toBe(route.dir);
        // 문에서 시작 위치 쪽(방 안쪽)으로 dist 만큼 떨어진 곳
        const [dx, dy] = exit.doorPx;
        const len = Math.hypot(sx - dx, sy - dy);
        const p = simState(sim).player;
        p.x = dx + ((sx - dx) / len) * dist;
        p.y = dy + ((sy - dy) / len) * dist;
        expect(Math.hypot(p.x - dx, p.y - dy)).toBeCloseTo(dist, 9);
        expect(sim.getInteraction()).toEqual(used ? { kind: 'door', dir: route.dir, open: true } : null);
        const ev = sim.step(makeInput({ interactPressed: true }));
        if (used) {
          expect(types(ev)).toEqual(['doorUsed', 'roomEntered', ...(sim.plan.rooms[1]?.isCombat ? ['combatStarted'] : [])]);
          expect(sim.roomIndex).toBe(1);
        } else {
          expect(ev).toEqual([]);
          expect(sim.roomIndex).toBe(0);
        }
      }
    }
  });

  it('바닥 무기: 플레이어 중심까지 interactRangePx 면 E 로 장착하고, 0.5px 더 멀면 장착하지 않는다', () => {
    const data = freshData();
    const range = data.dungeon.loot.interactRangePx;
    const weaponId = data.dungeon.loot.treasurePool[0]?.id ?? '';
    for (const [dist, equipped] of [
      [range, true],
      [range + 0.5, false],
    ] as const) {
      const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 7 });
      sim.step(makeInput()); // 시작 방(비전투) — 문은 상호작용 거리 밖
      const p = sim.player;
      const uid = placeFloorItemForTest(sim, weaponId, p.x, p.y + dist);
      expect(sim.getInteraction()).toEqual(equipped ? { kind: 'loot', floorUid: uid, weaponId } : null);
      const ev = sim.step(makeInput({ interactPressed: true }));
      expect(ev).toEqual(equipped ? [{ type: 'lootEquipped', weaponId, replacedWeaponId: null }] : []);
      expect(sim.player.lootWeaponId).toBe(equipped ? weaponId : null);
    }
  });
});

describe('루팅 추첨 분포 (dungeon.loot — 고정 시드, 기대값 ±3σ)', () => {
  const SEEDS = 1500;

  /** 관측 횟수가 이항 분포 B(trials, p) 기대값의 ±3σ 안인지 (p 가 0 또는 1 이면 정확히 일치) */
  function expectWithin3Sigma(observed: number, trials: number, p: number): void {
    const mean = trials * p;
    const sigma = Math.sqrt(trials * p * (1 - p));
    expect(Math.abs(observed - mean)).toBeLessThanOrEqual(3 * sigma);
  }

  it('일반 방 정리: 드롭 수 ≈ 시드 × rollsPerRoom × normalDropChance, 무기별 비율 ≈ normalPool 가중치 비율', () => {
    const data = deepFreeze(freshData()); // 시뮬레이션은 데이터를 바꾸지 않으므로 모든 시드가 한 사본을 공유한다
    const loot = data.dungeon.loot;
    const counts = new Map<string, number>();
    let drops = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      const sim = new RunSimulation({ data, characterId: 'soha', seed });
      enterRoomForTest(sim, findRoomIndex(sim, 'normal'));
      sim.queueDebug({ type: 'killAllEnemies' });
      for (const e of sim.step(makeInput())) {
        if (e.type !== 'lootDropped') continue;
        expect(e.source).toBe('normal');
        drops += 1;
        counts.set(e.weaponId, (counts.get(e.weaponId) ?? 0) + 1);
      }
    }
    expectWithin3Sigma(drops, SEEDS * loot.rollsPerRoom, loot.normalDropChance);
    const total = loot.normalPool.reduce((sum, w) => sum + w.weight, 0);
    for (const w of loot.normalPool) expectWithin3Sigma(counts.get(w.id) ?? 0, drops, w.weight / total);
    expect([...counts.keys()].filter((id) => !loot.normalPool.some((w) => w.id === id))).toEqual([]);
  });

  it('보물 방 입장: 드롭 수 ≈ 시드 × treasureDropChance (1 이면 모든 시드), 무기별 비율 ≈ treasurePool 가중치 비율', () => {
    const data = deepFreeze(freshData());
    const loot = data.dungeon.loot;
    const counts = new Map<string, number>();
    let drops = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      const sim = new RunSimulation({ data, characterId: 'yeonha', seed });
      for (const e of enterRoomForTest(sim, findRoomIndex(sim, 'treasure'))) {
        if (e.type !== 'lootDropped') continue;
        expect(e).toMatchObject({ source: 'treasure', x: loot.defaultFloorPositionPx[0], y: loot.defaultFloorPositionPx[1] });
        drops += 1;
        counts.set(e.weaponId, (counts.get(e.weaponId) ?? 0) + 1);
      }
    }
    expectWithin3Sigma(drops, SEEDS, loot.treasureDropChance);
    const total = loot.treasurePool.reduce((sum, w) => sum + w.weight, 0);
    for (const w of loot.treasurePool) expectWithin3Sigma(counts.get(w.id) ?? 0, drops, w.weight / total);
    expect([...counts.keys()].filter((id) => !loot.treasurePool.some((w) => w.id === id))).toEqual([]);
  });
});

describe('RNG 소비 순서 (rooms.ts: 입장 시 슬롯 셔플·보물 추첨 → 정리 시 루팅 추첨)', () => {
  /** 실제 문을 지나며 방마다 적 배치(정의·좌표)와 드롭을 기록한다 (갓 모드, 보스 방 입장까지) */
  function traceRun(seed: number, characterId: string, waitTicks: number, pickUp: boolean): string[] {
    const sim = new RunSimulation({ data: freshData(), characterId, seed });
    sim.queueDebug({ type: 'setGodMode', on: true });
    const trace: string[] = [];
    const record = (events: readonly SimEvent[]): void => {
      for (const e of events) {
        if (e.type === 'roomEntered') trace.push(`${e.roomIndex}:${e.kind}:${JSON.stringify(sim.enemies.map((x) => [x.defId, x.x, x.y]))}`);
        if (e.type === 'lootDropped') trace.push(`${sim.roomIndex}:drop:${e.source}:${e.weaponId}`);
      }
    };
    record(sim.step(makeInput()));
    while (sim.outcome === null && sim.room.plan.kind !== 'boss') {
      if (sim.room.phase === 'combat') {
        for (let i = 0; i < waitTicks; i++) record(sim.step(makeInput()));
        sim.queueDebug({ type: 'killAllEnemies' });
        record(sim.step(makeInput()));
      }
      const item = sim.floorItems[0];
      if (pickUp && item !== undefined) {
        sim.queueDebug({ type: 'teleportPlayer', x: item.x, y: item.y });
        expect(types(sim.step(makeInput({ interactPressed: true })))).toContain('lootEquipped');
      }
      const exit = sim.room.plan.exit;
      if (exit === null) break;
      sim.queueDebug({ type: 'teleportPlayer', x: exit.doorPx[0], y: exit.doorPx[1] });
      record(sim.step(makeInput({ interactPressed: true })));
    }
    expect(sim.room.plan.kind).toBe('boss');
    return trace;
  }

  it('같은 시드면 캐릭터·정리 시점·바닥 무기 줍기와 무관하게 방마다 같은 적 배치와 같은 드롭이 나온다', () => {
    // 줍기와 무관하려면 장착한 루팅 무기가 추첨 풀을 바꾸지 않아야 한다 (allowDuplicates)
    expect(raw.dungeon.loot.allowDuplicates).toBe(true);
    let normalDrops = 0;
    for (const seed of [3, 11, 29, 101, 555, 2024]) {
      const base = traceRun(seed, 'soha', 0, false);
      expect(traceRun(seed, 'yeonha', 137, true)).toEqual(base);
      expect(traceRun(seed, 'soha', 61, true)).toEqual(base);
      normalDrops += base.filter((line) => line.includes(':drop:normal:')).length;
    }
    expect(normalDrops).toBeGreaterThan(0); // 일반 방 루팅 추첨 결과도 비교에 들어 있다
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
