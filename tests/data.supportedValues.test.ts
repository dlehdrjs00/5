/**
 * 0 또는 1 만 지원하는 횟수·칸 수 규칙 값 — 검증을 통과하는 0 이 실제로 "효과 없음"으로 구현되어 있는지 시뮬레이션으로 확인한다.
 * - enemies[].attack.maxHits (kind ground) = 0: 폭발(groundBlast 이벤트·연출)은 일어나지만 플레이어는 맞지 않는다.
 * - boss.patterns[].maxHitsPerBlast (kind ground) = 0: 보스 지면 폭발도 같다.
 * - characters[].skill.maxHitsPerEnemyPerPulse (targetPulse) = 0: 펄스는 대상을 찾아 터지지만(hitCount 0) 적은 피해를 받지 않는다.
 * - dungeon.loot.maxLootWeapons = 0: 바닥 무기는 떨어지지만 집을 수 없다 (상호작용 안내 없음, 상호작용 키로 장착되지 않음,
 *   문 상호작용을 막지 않음). 루팅 무기 슬롯은 비어 있다.
 * 같은 상황에서 1 이면 효과가 있음을 함께 확인한다. 데이터는 DataManager 검증을 거친 런 사본이고, 기대값은 데이터에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  findRoomIndex,
  makeInput,
  placeFloorItemForTest,
  simState,
  spawnEnemyForTest,
  stepN,
  type TickedEvent,
} from '../src/sim/testSupport';
import { msToTicksCeil } from '../src/sim/time';
import { DataManager } from '../src/systems/DataManager';
import type { GameData } from '../src/types/gameData';

type RawData = typeof raw;

/** 0(효과 없음)과 1(한 번·한 칸) */
const ZERO_OR_ONE = [0, 1] as const;

/** 보스 첫 지면 폭발을 기다리는 상한 (입장 대기 + 폭발 선딜보다 넉넉히) */
const BOSS_BLAST_GUARD_MS = 10_000;

/** 끝까지 진행하는 런의 안전장치 — 방마다 처치·아이템·문 이동 몇 틱이면 충분하다 */
const LOOT_RUN_STEP_GUARD = 200;

/** 원본 JSON 사본을 바꾼 뒤 DataManager 검증을 거친 런 사본 (검증기가 받는 값만 시뮬레이션에 들어간다) */
function validData(mutate: (data: RawData) => void): GameData {
  const data = structuredClone(raw);
  mutate(data);
  return new DataManager(data).createRunCopy();
}

function ofType<T extends SimEvent['type']>(events: readonly TickedEvent[], type: T): Array<Extract<SimEvent, { type: T }>> {
  const out: Array<Extract<SimEvent, { type: T }>> = [];
  for (const x of events) if (x.ev.type === type) out.push(x.ev as Extract<SimEvent, { type: T }>);
  return out;
}

function playerHitsFrom(events: readonly TickedEvent[], sourceKind: string): number[] {
  return ofType(events, 'playerDamaged')
    .filter((ev) => ev.sourceKind === sourceKind)
    .map((ev) => ev.amount);
}

const GROUND_ENEMY_INDEX = raw.enemies.findIndex((enemy) => enemy.attack.kind === 'ground');
const GROUND_PATTERN_INDEX = raw.boss.patterns.findIndex((pattern) => pattern.kind === 'ground');
const PULSE_CHARACTER_INDEX = raw.characters.findIndex((character) => character.skill.type === 'targetPulse');

describe('지면 폭발 maxHits / maxHitsPerBlast — 0 이면 폭발만 일어나고 맞히지 않는다', () => {
  it.each(ZERO_OR_ONE)('일반 적 attack.maxHits = %i', (maxHits) => {
    const data = validData((d) => {
      Reflect.set(d.enemies[GROUND_ENEMY_INDEX].attack, 'maxHits', maxHits);
    });
    const def = data.enemies[GROUND_ENEMY_INDEX];
    if (def.attack.kind !== 'ground') throw new Error('지면 폭발 적 정의가 없다');
    const sim = new RunSimulation({ data, characterId: data.hub.selectableIds[0], seed: 21 });
    sim.step(makeInput());
    enterRoomForTest(sim, findRoomIndex(sim, 'normal'));
    clearCombatantsForTest(sim);
    // 적을 행동 상태로 두고 플레이어를 거리 밴드 한가운데에 둔다 → 다음 틱에 선딜 시작(플레이어 위치에 폭발 고정)
    const enemy = spawnEnemyForTest(sim, def.id, 40, 144, { active: true });
    const player = simState(sim).player;
    player.x = 40 + (def.minPx + def.maxPx) / 2;
    player.y = 144;
    sim.step(makeInput());
    expect(enemy.ai).toBe('windup');
    const events = stepN(sim, msToTicksCeil(def.windupMs, data.meta.rules.tickHz));

    expect(ofType(events, 'groundBlast')).toHaveLength(1);
    expect(playerHitsFrom(events, 'ground')).toEqual(maxHits === 1 ? [def.attack.damage] : []);
  });

  it.each(ZERO_OR_ONE)('보스 지면 패턴 maxHitsPerBlast = %i', (maxHitsPerBlast) => {
    const data = validData((d) => {
      Reflect.set(d.boss.patterns[GROUND_PATTERN_INDEX], 'maxHitsPerBlast', maxHitsPerBlast);
    });
    const pattern = data.boss.patterns[GROUND_PATTERN_INDEX];
    const sim = new RunSimulation({ data, characterId: data.hub.selectableIds[0], seed: 31 });
    sim.step(makeInput());
    const bossRoom = findRoomIndex(sim, 'boss');
    enterRoomForTest(sim, bossRoom);
    const boss = sim.boss;
    if (boss === null) throw new Error('보스가 없다');
    boss.cycleIndex = data.boss.cycle.indexOf(pattern.id); // 첫 패턴을 지면 패턴으로
    expect(boss.cycleIndex).toBeGreaterThanOrEqual(0);

    // 플레이어는 움직이지 않으므로 폭발은 매번 플레이어 위치에 고정된다 — 첫 폭발 다음 틱까지 진행
    const events: TickedEvent[] = [];
    const guardTicks = msToTicksCeil(BOSS_BLAST_GUARD_MS, data.meta.rules.tickHz);
    for (let i = 0; i < guardTicks && ofType(events, 'groundBlast').length === 0; i++) events.push(...stepN(sim, 1));
    events.push(...stepN(sim, 1));

    expect(ofType(events, 'groundBlast').length).toBeGreaterThan(0);
    expect(playerHitsFrom(events, 'ground')).toEqual(maxHitsPerBlast === 1 ? [pattern.damage] : []);
  });
});

describe('펄스 스킬 maxHitsPerEnemyPerPulse — 0 이면 펄스는 터지지만 적은 맞지 않는다', () => {
  it.each(ZERO_OR_ONE)('maxHitsPerEnemyPerPulse = %i', (maxHits) => {
    const data = validData((d) => {
      Reflect.set(d.characters[PULSE_CHARACTER_INDEX].skill, 'maxHitsPerEnemyPerPulse', maxHits);
    });
    const character = data.characters[PULSE_CHARACTER_INDEX];
    const skill = character.skill;
    if (skill.type !== 'targetPulse') throw new Error('펄스 스킬 캐릭터가 없다');
    const sim = new RunSimulation({ data, characterId: character.id, seed: 3 });
    sim.step(makeInput());
    enterRoomForTest(sim, findRoomIndex(sim, 'normal'));
    clearCombatantsForTest(sim);
    const player = simState(sim).player;
    // 사거리 안(스킬 range 절반 거리)에 정지한 적 하나
    const target = spawnEnemyForTest(sim, data.enemies[0].id, player.x + skill.range / 2, player.y, { frozen: true });
    const hpBefore = target.hp;

    const events = stepN(sim, 1, makeInput({ skillPressed: true }));
    events.push(...stepN(sim, msToTicksCeil(skill.pulseTimesMs[0], data.meta.rules.tickHz)));

    expect(ofType(events, 'skillCast')).toHaveLength(1);
    const [pulse] = ofType(events, 'pulse');
    expect(pulse?.targetUid).toBe(target.uid);
    expect(pulse?.hitCount).toBe(maxHits);
    const damaged = ofType(events, 'enemyDamaged').filter((ev) => ev.source === 'pulse');
    expect(damaged.map((ev) => ev.amount)).toEqual(maxHits === 1 ? [skill.damage] : []);
    if (maxHits === 0) expect(target.hp).toBe(hpBefore);
  });
});

describe('루팅 무기 슬롯 maxLootWeapons — 0 이면 바닥 무기를 집을 수 없다', () => {
  const WEAPON_ID = raw.dungeon.loot.treasurePool[0].id;

  function lootData(maxLootWeapons: number): GameData {
    return validData((d) => {
      d.dungeon.loot.maxLootWeapons = maxLootWeapons;
    });
  }

  it.each(ZERO_OR_ONE)('maxLootWeapons = %i: 발밑의 바닥 무기 — 상호작용 안내와 장착', (maxLootWeapons) => {
    const sim = new RunSimulation({ data: lootData(maxLootWeapons), characterId: raw.hub.selectableIds[0], seed: 7 });
    sim.step(makeInput()); // 시작 방(비전투) — 문은 상호작용 거리 밖
    const uid = placeFloorItemForTest(sim, WEAPON_ID, sim.player.x, sim.player.y);
    const canLoot = maxLootWeapons === 1;
    expect(sim.getInteraction()).toEqual(canLoot ? { kind: 'loot', floorUid: uid, weaponId: WEAPON_ID } : null);
    const events = sim.step(makeInput({ interactPressed: true }));
    expect(events).toEqual(canLoot ? [{ type: 'lootEquipped', weaponId: WEAPON_ID, replacedWeaponId: null }] : []);
    expect(sim.player.lootWeaponId).toBe(canLoot ? WEAPON_ID : null);
    expect(sim.floorItems.map((item) => item.uid)).toEqual(canLoot ? [] : [uid]);
  });

  it.each(ZERO_OR_ONE)('maxLootWeapons = %i: 문 앞의 바닥 무기 — 0 이면 문 상호작용을 막지 않는다', (maxLootWeapons) => {
    const sim = new RunSimulation({ data: lootData(maxLootWeapons), characterId: raw.hub.selectableIds[0], seed: 7 });
    sim.step(makeInput());
    const exit = sim.room.plan.exit;
    if (exit === null) throw new Error('시작 방에 출구가 없다');
    const [doorX, doorY] = exit.doorPx;
    sim.queueDebug({ type: 'teleportPlayer', x: doorX, y: doorY });
    sim.step(makeInput());
    placeFloorItemForTest(sim, WEAPON_ID, sim.player.x, sim.player.y);
    const types = sim.step(makeInput({ interactPressed: true })).map((ev) => ev.type);
    if (maxLootWeapons === 1) {
      expect(types).toEqual(['lootEquipped']);
      expect(sim.roomIndex).toBe(0);
    } else {
      expect(types).toContain('roomEntered');
      expect(sim.roomIndex).toBe(1);
    }
  });

  it('maxLootWeapons = 0: 보물 방을 포함해 끝까지 진행해도 루팅 무기 슬롯은 비어 있다', () => {
    const data = lootData(0);
    const sim = new RunSimulation({ data, characterId: data.hub.selectableIds[0], seed: 5 });
    sim.step(makeInput());
    let dropped = 0;
    for (let guard = 0; guard < LOOT_RUN_STEP_GUARD && sim.outcome === null; guard++) {
      if (sim.room.phase === 'combat') {
        sim.queueDebug({ type: 'killAllEnemies' });
        dropped += ofType(stepN(sim, 1), 'lootDropped').length;
        continue;
      }
      // 떨어진 무기 위에서 상호작용해도 장착되지 않는다
      for (const item of [...sim.floorItems]) {
        sim.queueDebug({ type: 'teleportPlayer', x: item.x, y: item.y });
        sim.step(makeInput());
        expect(sim.getInteraction()?.kind).not.toBe('loot');
        expect(ofType(stepN(sim, 1, makeInput({ interactPressed: true })), 'lootEquipped')).toEqual([]);
      }
      const exit = sim.room.plan.exit;
      if (exit === null) break;
      sim.queueDebug({ type: 'teleportPlayer', x: exit.doorPx[0], y: exit.doorPx[1] });
      const entered = stepN(sim, 1, makeInput({ interactPressed: true }));
      dropped += ofType(entered, 'lootDropped').length;
    }
    expect(sim.outcome).toBe('clear');
    expect(sim.plan.rooms.some((room) => room.kind === 'treasure')).toBe(true);
    // 보물 방 드롭 확률이 1 이면 무기는 떨어진다 — 떨어져도 집을 수 없을 뿐이다
    if (data.dungeon.loot.treasureDropChance === 1) expect(dropped).toBeGreaterThan(0);
    expect(sim.player.lootWeaponId).toBeNull();
  });
});
