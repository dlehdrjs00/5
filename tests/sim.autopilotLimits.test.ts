/**
 * 디버그 브리지 자동 조종(src/sim/autopilot.ts)의 「알려진 한계」 재현.
 * 자동 조종은 상호작용 안내(getInteraction)를 보지 않고 거리 상수만으로 멈추고 누른다. 그래서 생기는 두 한계를 소스 머리말에
 * 적어 두었고, 여기서는 적힌 조건과 경계 그대로 일어나는지, 동봉 데이터는 그 조건 밖인지를 고정한다.
 * - 문 앞 교체 반복: replaceDestroysOld = false + 문 가까운 드롭 자리 → 루팅 무기를 든 채 문 앞에서 교체만 되풀이한다.
 * - 범위 밖 정지: 대상 앞에 선 자리가 데이터의 상호작용 범위 밖이면 눌러도 아무 일이 없다 (정지 거리보다 좁은 범위, 벽에 붙은 자리).
 *   닿은 자리가 누르는 거리(interactReachPx) 밖이면 범위 안이어도 누르지 않는다 (플레이어 반지름이 커서 문 중심에 다가가지 못하는 데이터).
 * 자동 조종을 고쳐 한계가 사라지면 이 파일의 기대와 머리말을 함께 고친다. 한계 밖의 정상 동작(동봉 데이터 런, 루팅 규칙 대응)은
 * tests/sim.autopilot.test.ts 가 본다.
 * 수치는 모두 동봉 JSON 과 자동 조종의 조작 상수에서 읽는다 (조작 상수는 모듈이 내보내지 않으므로 소스 원문에서 읽는다).
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, LootRules, Px2 } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import { autopilotInput } from '../src/sim/autopilot';
import { EMPTY_INPUT } from '../src/sim/simTypes';
import { placeFloorItemForTest, simState } from '../src/sim/testSupport';
import { validateGameData } from '../src/systems/DataManager';
import autopilotSource from '../src/sim/autopilot.ts?raw';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;
const BUNDLED = freshData();

/** 주석을 뺀 소스 (조작 상수는 코드에서만 읽는다) */
const code = autopilotSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

/** 자동 조종 조작 상수(AUTOPILOT_TUNING)의 값 — 없으면 예외 */
function tuning(name: string): number {
  const match = new RegExp(`\\b${name}:\\s*(\\d+(?:\\.\\d+)?)\\s*,`).exec(code);
  if (match === null) throw new Error(`자동 조종 조작 상수를 찾지 못했다: ${name}`);
  return Number(match[1]);
}

const LOOT_STOP_PX = tuning('lootStopPx');
const DOOR_STOP_PX = tuning('doorStopPx');
const INTERACT_REACH_PX = tuning('interactReachPx');

const [ROOM_W, ROOM_H] = BUNDLED.meta.rules.roomSizePx;
const PLAYER_RADIUS_PX = BUNDLED.meta.rules.playerRadiusPx;
const SPAWN: Readonly<Px2> = BUNDLED.dungeon.spawnPx;
const LOOT_RANGE_PX = BUNDLED.dungeon.loot.interactRangePx;
const DOOR_RANGE_PX = BUNDLED.dungeon.doorInteractRangePx;
const CHARACTER_IDS = BUNDLED.hub.selectableIds;
const SEEDS = [1, 2, 3, 4, 5, 4242];

/** 들고 있을 루팅 무기와 바닥에 놓을 무기 (서로 다른 무기 — 교체가 두 무기를 오간다) */
const [HELD_WEAPON_ID, FLOOR_WEAPON_ID] = BUNDLED.dungeon.loot.normalPool.map((entry) => entry.id);

/** 캐릭터가 한 틱에 움직이는 거리(px) */
function stepPx(characterId: string): number {
  const character = BUNDLED.characters.find((c) => c.id === characterId);
  if (character === undefined) throw new Error(`캐릭터 정의가 없다: ${characterId}`);
  return character.stats.speed / BUNDLED.meta.rules.tickHz;
}

/** 방 대각선을 두 번 건너고도 남는 틱 수 — 이만큼 지나도 방 안이면 멈춰 선 것으로 본다 (지켜보는 구간의 길이로도 쓴다) */
const CROSS_TICKS = Math.ceil((2 * Math.hypot(ROOM_W, ROOM_H)) / Math.min(...CHARACTER_IDS.map(stepPx)));

/**
 * 런 전체의 틱 한도 (60Hz 기준 약 8분). 동봉 데이터의 자동 조종 런은 3천 틱 안팎에 끝난다 —
 * 한도까지 끝나지 않으면 어딘가에 멈춰 선 것으로 본다.
 */
const TICK_LIMIT = 30_000;

/** 경계 양쪽으로 띄우는 여유(px) — 부동소수 오차와 시뮬레이션의 판정 여유보다 충분히 크다 */
const MARGIN_PX = 0.5;

function distance(a: Readonly<Px2>, b: Readonly<Px2>): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** from 에서 to 쪽으로 px 만큼 간 점 (음수면 반대쪽) */
function toward(from: Readonly<Px2>, to: Readonly<Px2>, px: number): Px2 {
  const d = distance(from, to);
  return [from[0] + ((to[0] - from[0]) / d) * px, from[1] + ((to[1] - from[1]) / d) * px];
}

const playerPx = (sim: RunSimulation): Px2 => [sim.player.x, sim.player.y];

/** dungeon.loot 일부만 바꾼 데이터 (원본 JSON 은 건드리지 않는다) */
function dataWithLoot(patch: Partial<LootRules>): GameData {
  const data = freshData();
  Object.assign(data.dungeon.loot, patch);
  return data;
}

/** dungeon.doorInteractRangePx 만 바꾼 데이터 */
function dataWithDoorRange(rangePx: number): GameData {
  const data = freshData();
  data.dungeon.doorInteractRangePx = rangePx;
  return data;
}

/** 자동 조종에 맡긴 한 구간의 요약 */
interface Stretch {
  /** 상호작용 키를 누른 틱 수 */
  readonly presses: number;
  /** 장착 횟수 (lootEquipped) */
  readonly equips: number;
  /** 플레이어 위치가 바뀐 틱 수 */
  readonly movedTicks: number;
  /** 구간 안에 방을 나갔는가 */
  readonly leftRoom: boolean;
}

/** 자동 조종에 맡겨 ticks 틱 진행한다 — 방을 나가면(또는 런이 끝나면) 거기서 멈춘다 */
function drive(sim: RunSimulation, ticks: number): Stretch {
  const roomIndex = sim.roomIndex;
  let presses = 0;
  let equips = 0;
  let movedTicks = 0;
  for (let i = 0; i < ticks && sim.roomIndex === roomIndex && sim.outcome === null; i++) {
    const before = playerPx(sim);
    const input = autopilotInput(sim);
    if (input.interactPressed) presses += 1;
    for (const event of sim.step(input)) if (event.type === 'lootEquipped') equips += 1;
    if (sim.roomIndex === roomIndex && distance(before, playerPx(sim)) > 0) movedTicks += 1;
  }
  return { presses, equips, movedTicks, leftRoom: sim.roomIndex !== roomIndex };
}

/** 「문 앞 교체 반복」에 빠져 있다: 루팅 무기를 든 채 문 앞 정지 거리 안에 서서, 누를 때마다 교체만 하고 방을 나가지 못한다 */
function expectSwapLoop(sim: RunSimulation, door: Readonly<Px2>, label: string): void {
  expect(sim.player.lootWeaponId, label).not.toBeNull();
  expect(distance(playerPx(sim), door), label).toBeLessThanOrEqual(DOOR_STOP_PX);
  // 문도 범위 안이지만 시뮬레이션은 바닥 무기를 먼저 처리한다 — 안내도 문이 아니라 무기다
  expect(distance(playerPx(sim), door), label).toBeLessThanOrEqual(sim.data.dungeon.doorInteractRangePx);
  expect(sim.getInteraction()?.kind, label).toBe('loot');
  const watch = drive(sim, CROSS_TICKS);
  expect(watch.leftRoom, label).toBe(false);
  expect(watch.movedTicks, label).toBe(0);
  expect(watch.presses, label).toBeGreaterThan(0);
  expect(watch.equips, label).toBe(watch.presses);
  // 내려놓은 무기가 집은 자리에 남아 다음 입력에 다시 집힌다
  expect(sim.floorItems, label).toHaveLength(1);
}

/** 「범위 밖 정지」에 빠져 있다: 상호작용 대상이 없는 자리에서 눌러도 아무 일이 없고, 그 자리에 머문다 */
function expectIdleStall(sim: RunSimulation, label: string): void {
  expect(sim.getInteraction(), label).toBeNull();
  const watch = drive(sim, CROSS_TICKS);
  expect(watch.leftRoom, label).toBe(false);
  expect(watch.movedTicks, label).toBe(0);
  expect(watch.presses, label).toBeGreaterThan(0);
  expect(watch.equips, label).toBe(0);
  expect(sim.getInteraction(), label).toBeNull();
}

/** 시작 방에 선 런과 그 방의 문 자리 */
interface StartRoom {
  readonly sim: RunSimulation;
  readonly door: Readonly<Px2>;
}

/** 시작 방(비전투, 문이 열려 있다)에서 시작한다 — 플레이어는 스폰 자리에 있다 */
function startRoom(data: GameData, characterId: string): StartRoom {
  const sim = new RunSimulation({ data, characterId, seed: SEEDS[0] });
  const exit = sim.room.plan.exit;
  if (exit === null || !sim.room.exitOpen || sim.room.phase === 'combat') throw new Error('시작 방의 전제(비전투, 열린 문)가 깨졌다');
  expect(playerPx(sim)).toEqual([...SPAWN]);
  return { sim, door: exit.doorPx };
}

describe('소스 머리말이 한계를 적어 둔다 (src/sim/autopilot.ts)', () => {
  it('「알려진 한계」가 조작 상수와 데이터 필드를 이름으로 가리키고, 가리킨 이름이 실제로 있다', () => {
    const header = autopilotSource.slice(0, autopilotSource.indexOf('*/'));
    expect(header).toContain('알려진 한계');
    for (const name of ['lootStopPx', 'doorStopPx', 'interactReachPx']) {
      expect(header, name).toContain(name);
      expect(tuning(name), name).toBeGreaterThan(0);
    }
    expect(header).toContain('replaceDestroysOld');
    expect(BUNDLED.dungeon.loot).toHaveProperty('replaceDestroysOld');
    expect(header).toContain('loot.interactRangePx');
    expect(BUNDLED.dungeon.loot).toHaveProperty('interactRangePx');
    expect(header).toContain('dungeon.doorInteractRangePx');
    expect(BUNDLED.dungeon).toHaveProperty('doorInteractRangePx');
    expect(header).toContain('meta.rules.playerRadiusPx');
    expect(BUNDLED.meta.rules).toHaveProperty('playerRadiusPx');
    // 바닥 무기를 문보다 먼저 처리하는 곳과, 한계를 재현하는 이 파일을 가리킨다
    expect(header).toContain('tryInteract');
    expect(header).toContain('tests/sim.autopilotLimits.test.ts');
  });

  it('wantsFloorItem 설명이 「주우러 갈지」만 정한다는 것과 머리말의 한계를 가리킨다', () => {
    const doc = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*function wantsFloorItem\b/.exec(autopilotSource)?.[1] ?? '';
    expect(doc).toContain('주우러 간다');
    expect(doc).toContain('알려진 한계');
  });
});

describe('동봉 데이터는 한계의 조건 밖이다', () => {
  it('상호작용 범위가 자동 조종의 누르는 거리 이상이다 — 정지 거리에 닿기 전, 처음 누를 때 이미 범위 안이다', () => {
    expect(LOOT_STOP_PX).toBeLessThan(INTERACT_REACH_PX);
    expect(DOOR_STOP_PX).toBeLessThan(INTERACT_REACH_PX);
    expect(LOOT_RANGE_PX).toBeGreaterThanOrEqual(INTERACT_REACH_PX);
    expect(DOOR_RANGE_PX).toBeGreaterThanOrEqual(INTERACT_REACH_PX);
  });

  it('교체한 무기는 사라지고, 드롭 자리는 어느 문에서 눌러도 닿지 않을 만큼 멀다', () => {
    const loot = BUNDLED.dungeon.loot;
    expect(loot.replaceDestroysOld).toBe(true);
    expect(BUNDLED.dungeon.routeSteps.length).toBeGreaterThan(0);
    for (const step of BUNDLED.dungeon.routeSteps) {
      // 문에서 누르는 거리 안에 선 자리에서 줍기 범위 밖
      expect(distance(loot.defaultFloorPositionPx, step.doorPx), step.dir).toBeGreaterThan(INTERACT_REACH_PX + LOOT_RANGE_PX);
    }
  });
});

// ---------------------------------------------------------------------------
// 문 앞 교체 반복
// ---------------------------------------------------------------------------

describe.each(BUNDLED.dungeon.routeSteps.map((step) => ({ dir: step.dir, doorPx: step.doorPx })))(
  '문 앞 교체 반복 — 드롭 자리가 $dir 문 가까이인 데이터',
  ({ dir, doorPx }) => {
    // 문에서 스폰 쪽으로 (줍기 범위 − 문 앞 정지 거리)만큼 들어온 자리: 문 앞 정지 거리 안 어디에 서도 줍기 범위 안이다
    const dropSpot = toward(doorPx, SPAWN, LOOT_RANGE_PX - DOOR_STOP_PX);
    const nearDoor = (replaceDestroysOld: boolean): GameData => dataWithLoot({ replaceDestroysOld, defaultFloorPositionPx: dropSpot });

    /** 무적 상태로 런을 맡긴 결과와, 「루팅 무기를 든 채, 이 문으로 나가야 하는 방에 무기가 떨어진」 첫 방 (없으면 null) */
    function run(data: GameData, characterId: string, seed: number): { label: string; sim: RunSimulation; trapRoom: number | null } {
      const sim = new RunSimulation({ data, characterId, seed });
      sim.queueDebug({ type: 'setGodMode', on: true });
      let trapRoom: number | null = null;
      while (sim.outcome === null && sim.tick < TICK_LIMIT) {
        for (const event of sim.step(autopilotInput(sim))) {
          if (event.type !== 'lootDropped' || trapRoom !== null) continue;
          if (sim.player.lootWeaponId !== null && sim.room.plan.exit?.dir === dir) trapRoom = sim.roomIndex;
        }
      }
      return { label: `${characterId} seed ${seed}`, sim, trapRoom };
    }

    it('전제: 드롭 자리만 옮기고 replaceDestroysOld 를 끈 데이터는 검증을 통과한다', () => {
      expect(LOOT_RANGE_PX).toBeGreaterThan(DOOR_STOP_PX);
      expect(distance(dropSpot, doorPx)).toBeCloseTo(LOOT_RANGE_PX - DOOR_STOP_PX, 9);
      expect(validateGameData(nearDoor(false))).toEqual([]);
    });

    it('replaceDestroysOld = false: 루팅 무기를 든 채 이 문으로 나가야 하는 방에 무기가 떨어지면, 그 방 문 앞에서 교체만 되풀이한다', () => {
      const runs = CHARACTER_IDS.flatMap((characterId) => SEEDS.map((seed) => run(nearDoor(false), characterId, seed)));
      for (const { label, sim, trapRoom } of runs) {
        if (trapRoom === null) {
          // 그런 방을 만나지 않은 런은 끝까지 간다
          expect(sim.outcome, label).toBe('clear');
          continue;
        }
        expect(sim.outcome, label).toBeNull();
        expect(sim.roomIndex, label).toBe(trapRoom);
        expectSwapLoop(sim, doorPx, label);
      }
      // 고른 시드에 그런 방을 만나는 런이 실제로 있다
      expect(runs.filter((r) => r.trapRoom !== null).length).toBeGreaterThan(0);
    });

    it('대조 — 같은 드롭 자리라도 replaceDestroysOld = true(동봉 규칙)면 모든 런이 끝까지 간다', () => {
      expect(BUNDLED.dungeon.loot.replaceDestroysOld).toBe(true);
      for (const characterId of CHARACTER_IDS) {
        for (const seed of SEEDS) {
          const { label, sim } = run(nearDoor(true), characterId, seed);
          expect(sim.outcome, label).toBe('clear');
        }
      }
    });
  },
);

describe('문 앞 교체 반복 — 조건과 경계 (시작 방의 문 앞에 바닥 무기를 놓아 본다)', () => {
  const keepsOld = (): GameData => dataWithLoot({ replaceDestroysOld: false });

  /** 시작 방에서, 문에서 스폰 쪽으로 offsetPx 떨어진 자리(문으로 걸어가는 길 위)에 바닥 무기를 놓는다 */
  function doorway(data: GameData, characterId: string, offsetPx: number, holding: boolean): StartRoom {
    const scene = startRoom(data, characterId);
    if (holding) simState(scene.sim).player.lootWeaponId = HELD_WEAPON_ID;
    const [x, y] = toward(scene.door, SPAWN, offsetPx);
    placeFloorItemForTest(scene.sim, FLOOR_WEAPON_ID, x, y);
    return scene;
  }

  it('전제: 들고 있을 무기와 바닥에 놓을 무기가 서로 다른 루팅 무기다', () => {
    expect(HELD_WEAPON_ID).toBeTypeOf('string');
    expect(FLOOR_WEAPON_ID).toBeTypeOf('string');
    expect(FLOOR_WEAPON_ID).not.toBe(HELD_WEAPON_ID);
  });

  it.each(CHARACTER_IDS)('%s: 문 앞에 선 자리에서 줍기 범위 안의 무기면 되풀이하고, 범위를 벗어난 무기면 다가가는 동안만 바꾸고 나간다', (characterId) => {
    // 선 자리 재기 — 무기를 문 자리에 놓으면 문 앞 어디에 서든 범위 안이다
    const probe = doorway(keepsOld(), characterId, 0, true);
    expect(drive(probe.sim, CROSS_TICKS).leftRoom).toBe(false);
    const standPx = distance(playerPx(probe.sim), probe.door);
    expect(standPx).toBeLessThanOrEqual(DOOR_STOP_PX);
    expect(standPx).toBeGreaterThan(DOOR_STOP_PX - stepPx(characterId));
    expectSwapLoop(probe.sim, probe.door, '문 자리의 무기');

    // 선 자리에서 줍기 범위 바로 안
    const inside = doorway(keepsOld(), characterId, standPx + LOOT_RANGE_PX - MARGIN_PX, true);
    expect(drive(inside.sim, CROSS_TICKS).leftRoom).toBe(false);
    expect(distance(playerPx(inside.sim), inside.door)).toBeCloseTo(standPx, 9);
    expectSwapLoop(inside.sim, inside.door, '범위 바로 안의 무기');

    // 선 자리에서 줍기 범위 바로 밖 — 문으로 다가가며 누른 입력은 무기에 닿지만, 문 앞에 서면 문만 남는다
    const outside = doorway(keepsOld(), characterId, standPx + LOOT_RANGE_PX + MARGIN_PX, true);
    const walk = drive(outside.sim, CROSS_TICKS);
    expect(walk.leftRoom).toBe(true);
    expect(walk.equips).toBeGreaterThan(0);
    expect(walk.equips).toBe(walk.presses - 1);
  });

  it.each(CHARACTER_IDS)('%s: 문에서 누르는 거리 + 줍기 범위보다 먼 무기는 건드리지 않고 나간다', (characterId) => {
    const scene = doorway(keepsOld(), characterId, INTERACT_REACH_PX + LOOT_RANGE_PX + MARGIN_PX, true);
    expect(drive(scene.sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 0, presses: 1 });
  });

  it.each(CHARACTER_IDS)('%s: 대조 — 루팅 무기가 없거나 replaceDestroysOld = true 면 문 자리의 무기를 한 번 집고 나간다', (characterId) => {
    // 루팅 무기가 없으면 내려놓을 무기가 없다
    const emptyHanded = doorway(keepsOld(), characterId, 0, false);
    expect(drive(emptyHanded.sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 1 });
    // 동봉 규칙: 바꾼 무기가 사라진다
    const destroysOld = doorway(freshData(), characterId, 0, true);
    expect(drive(destroysOld.sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 1 });
  });
});

// ---------------------------------------------------------------------------
// 범위 밖 정지
// ---------------------------------------------------------------------------

describe('범위 밖 정지 — 정지 거리보다 좁은 줍기 범위 (loot.interactRangePx < lootStopPx)', () => {
  /** 시작 방에서, 스폰에서 문 반대쪽으로 누르는 거리의 두 배만큼 떨어진 자리에 바닥 무기를 놓는다 (루팅 무기 없음 → 주우러 간다) */
  function itemBehind(rangePx: number, characterId: string): StartRoom & { readonly item: Px2 } {
    const scene = startRoom(dataWithLoot({ interactRangePx: rangePx }), characterId);
    const item = toward(SPAWN, scene.door, -2 * INTERACT_REACH_PX);
    placeFloorItemForTest(scene.sim, FLOOR_WEAPON_ID, item[0], item[1]);
    return { ...scene, item };
  }

  it.each(CHARACTER_IDS)('%s: 무기 앞에 선 자리가 범위 밖이면 그 자리에 멈추고, 범위 안이면 줍고 문으로 나간다', (characterId) => {
    // 선 자리 재기 — 범위 0 이면 어디에 서든 범위 밖이다
    const probe = itemBehind(0, characterId);
    expect(drive(probe.sim, CROSS_TICKS).leftRoom).toBe(false);
    const standPx = distance(playerPx(probe.sim), probe.item);
    expect(standPx).toBeLessThanOrEqual(LOOT_STOP_PX);
    expect(standPx).toBeGreaterThan(LOOT_STOP_PX - stepPx(characterId));
    expectIdleStall(probe.sim, '범위 0');

    // 선 자리에 못 미치는 범위 (정지 거리보다 좁다)
    const shortPx = standPx - MARGIN_PX;
    expect(shortPx).toBeGreaterThan(0);
    expect(shortPx).toBeLessThan(LOOT_STOP_PX);
    expect(validateGameData(dataWithLoot({ interactRangePx: shortPx }))).toEqual([]);
    const short = itemBehind(shortPx, characterId);
    expect(drive(short.sim, CROSS_TICKS).leftRoom).toBe(false);
    expect(distance(playerPx(short.sim), short.item)).toBeCloseTo(standPx, 9);
    expectIdleStall(short.sim, '선 자리에 못 미치는 범위');

    // 선 자리에 닿는 범위
    expect(drive(itemBehind(standPx + MARGIN_PX, characterId).sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 1 });
    // 범위가 정지 거리 이상이면 다가가 선 자리는 늘 범위 안이다
    expect(drive(itemBehind(LOOT_STOP_PX, characterId).sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 1 });
  });
});

describe('범위 밖 정지 — 정지 거리보다 좁은 문 범위 (dungeon.doorInteractRangePx < doorStopPx)', () => {
  it.each(CHARACTER_IDS)('%s: 문 앞에 선 자리가 범위 밖이면 시작 방에서 멈추고, 범위 안이면 나간다', (characterId) => {
    // 선 자리 재기 — 범위 0 이면 어디에 서든 범위 밖이다
    const probe = startRoom(dataWithDoorRange(0), characterId);
    expect(drive(probe.sim, CROSS_TICKS).leftRoom).toBe(false);
    const standPx = distance(playerPx(probe.sim), probe.door);
    expect(standPx).toBeLessThanOrEqual(DOOR_STOP_PX);
    expect(standPx).toBeGreaterThan(DOOR_STOP_PX - stepPx(characterId));
    expectIdleStall(probe.sim, '범위 0');

    // 선 자리에 못 미치는 범위 (정지 거리보다 좁다)
    const shortPx = standPx - MARGIN_PX;
    expect(shortPx).toBeGreaterThan(0);
    expect(shortPx).toBeLessThan(DOOR_STOP_PX);
    expect(validateGameData(dataWithDoorRange(shortPx))).toEqual([]);
    const short = startRoom(dataWithDoorRange(shortPx), characterId);
    expect(drive(short.sim, CROSS_TICKS).leftRoom).toBe(false);
    expect(distance(playerPx(short.sim), short.door)).toBeCloseTo(standPx, 9);
    expectIdleStall(short.sim, '선 자리에 못 미치는 범위');

    // 선 자리에 닿는 범위
    expect(drive(startRoom(dataWithDoorRange(standPx + MARGIN_PX), characterId).sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 0 });
    // 범위가 정지 거리 이상이면 다가가 선 자리는 늘 범위 안이다
    expect(drive(startRoom(dataWithDoorRange(DOOR_STOP_PX), characterId).sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 0 });
  });
});

describe('범위 밖 정지 — 벽에 붙은 자리의 바닥 무기 (정지 거리까지 다가가지 못한다)', () => {
  /** 방 모서리의 점에 가장 가까이 간 플레이어 중심까지의 거리 — 두 벽에서 반지름만큼씩 떨어진다 */
  const CORNER_GAP_PX = Math.hypot(PLAYER_RADIUS_PX, PLAYER_RADIUS_PX);
  const CORNERS: readonly Px2[] = [
    [0, 0],
    [ROOM_W, 0],
    [0, ROOM_H],
    [ROOM_W, ROOM_H],
  ];

  /** 시작 방에서, 문에서 가장 먼 모서리에 바닥 무기를 놓는다 (루팅 무기 없음 → 주우러 간다) */
  function itemInCorner(rangePx: number, characterId: string): StartRoom & { readonly item: Px2 } {
    const scene = startRoom(dataWithLoot({ interactRangePx: rangePx }), characterId);
    const item = CORNERS.reduce((best, corner) => (distance(corner, scene.door) > distance(best, scene.door) ? corner : best));
    placeFloorItemForTest(scene.sim, FLOOR_WEAPON_ID, item[0], item[1]);
    return { ...scene, item };
  }

  it.each(CHARACTER_IDS)('%s: 범위가 정지 거리 이상이어도, 벽에 막혀 닿은 자리가 범위 밖이면 그 자리에 멈춘다', (characterId) => {
    // 벽에 막혀 정지 거리까지 다가가지 못하고, 그 사이의 범위는 「정지 거리보다 좁은 범위」가 아니다
    const shortPx = CORNER_GAP_PX - MARGIN_PX;
    expect(shortPx).toBeGreaterThanOrEqual(LOOT_STOP_PX);
    const short = itemInCorner(shortPx, characterId);
    // 모서리 자리의 드롭도 검증을 통과하는 데이터다
    expect(validateGameData(dataWithLoot({ interactRangePx: shortPx, defaultFloorPositionPx: short.item }))).toEqual([]);
    expect(drive(short.sim, CROSS_TICKS).leftRoom).toBe(false);
    expect(distance(playerPx(short.sim), short.item)).toBeCloseTo(CORNER_GAP_PX, 9);
    expectIdleStall(short.sim, '닿은 자리에 못 미치는 범위');

    // 닿은 자리까지 닿는 범위면 줍고 문으로 나간다
    expect(drive(itemInCorner(CORNER_GAP_PX + MARGIN_PX, characterId).sim, CROSS_TICKS)).toMatchObject({ leftRoom: true, equips: 1 });
  });
});

describe('범위 밖 정지 — 누르는 거리 밖 (플레이어 반지름이 커서 문 중심에서 interactReachPx 안으로 다가가지 못한다)', () => {
  /** 문 중심에서 가장 가까운 벽까지의 거리 — 벽에 붙은 플레이어 중심은 문 중심에서 (반지름 − 이 거리)보다 가까이 갈 수 없다 */
  const wallGapPx = (door: Readonly<Px2>): number => Math.min(door[0], ROOM_W - door[0], door[1], ROOM_H - door[1]);
  const DOOR_WALL_GAP_PX = Math.min(...BUNDLED.dungeon.routeSteps.map((step) => wallGapPx(step.doorPx)));
  /** 이 반지름을 넘으면 벽에 막혀 닿은 자리가 누르는 거리 밖이다 (동봉 문 자리: 16 + 30 = 46) */
  const STALL_RADIUS_PX = DOOR_WALL_GAP_PX + INTERACT_REACH_PX;

  /** meta.rules.playerRadiusPx 만 바꾼 데이터 */
  function dataWithRadius(radiusPx: number): GameData {
    const data = freshData();
    data.meta.rules.playerRadiusPx = radiusPx;
    return data;
  }

  it('전제: 동봉 문 자리는 모두 벽에서 같은 거리이고, 동봉 반지름으로는 누르는 거리 안까지 다가간다', () => {
    for (const step of BUNDLED.dungeon.routeSteps) expect(wallGapPx(step.doorPx), step.dir).toBe(DOOR_WALL_GAP_PX);
    expect(PLAYER_RADIUS_PX).toBeLessThan(STALL_RADIUS_PX);
    // 머리말이 적어 둔 동봉 문 자리의 경계값
    expect(STALL_RADIUS_PX).toBe(46);
  });

  it.each(CHARACTER_IDS)('%s: 문 범위 안인데도 누르지 않고 열린 문 앞에 멈춘다 — 사람은 그 자리에서 눌러 지나간다', (characterId) => {
    const radiusPx = STALL_RADIUS_PX + MARGIN_PX;
    // 닿은 자리는 데이터의 문 범위 안이다 — 사람은 지나갈 수 있는, 검증을 통과하는 데이터
    expect(radiusPx - DOOR_WALL_GAP_PX).toBeLessThanOrEqual(DOOR_RANGE_PX);
    expect(validateGameData(dataWithRadius(radiusPx))).toEqual([]);

    const stall = startRoom(dataWithRadius(radiusPx), characterId);
    expect(drive(stall.sim, CROSS_TICKS).leftRoom).toBe(false);
    const reachedPx = distance(playerPx(stall.sim), stall.door);
    expect(reachedPx).toBeCloseTo(radiusPx - wallGapPx(stall.door), 9);
    expect(reachedPx).toBeGreaterThan(INTERACT_REACH_PX);
    expect(reachedPx).toBeLessThanOrEqual(DOOR_RANGE_PX);
    // 안내는 열린 문을 가리키지만 자동 조종은 누르지 않고, 벽에 막혀 그 자리에 머문다
    expect(stall.sim.getInteraction()?.kind).toBe('door');
    expect(drive(stall.sim, CROSS_TICKS)).toMatchObject({ leftRoom: false, movedTicks: 0, presses: 0, equips: 0 });

    // 같은 자리에서 상호작용 키를 한 번 누르면(사람의 조작) 다음 방으로 간다
    const roomIndex = stall.sim.roomIndex;
    stall.sim.step({ ...EMPTY_INPUT, interactPressed: true });
    expect(stall.sim.roomIndex).toBe(roomIndex + 1);

    // 경계 안쪽 반지름이면 자동 조종도 누르는 거리 안까지 다가가 나간다
    expect(drive(startRoom(dataWithRadius(STALL_RADIUS_PX - MARGIN_PX), characterId).sim, CROSS_TICKS).leftRoom).toBe(true);
  });
});
