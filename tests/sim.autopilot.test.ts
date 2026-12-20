/**
 * 디버그 브리지 자동 조종(src/sim/autopilot.ts) 경계 검사와 루팅 규칙 대응.
 * - 게임 코드가 쓰는 자동 조종은 테스트 보조 모듈(testSupport)과 분리되어 있고, testSupport 는 같은 함수를 다시 내보낼 뿐이다.
 *   게임 코드(src/) 전체가 testSupport 를 import 하지 않는다는 정적 계약은 tests/contracts.imports.test.ts 가 검사한다.
 * - 자동 조종은 읽기 전용 뷰만 읽는다: 시뮬레이션 내부 상태·테스트 보조 모듈·비결정 API 에 기대지 않고, 호출이 상태를 바꾸지 않는다.
 * - 바닥 무기는 시뮬레이션이 실제로 장착해 주고 그 장착이 한 번으로 끝날 때만 주우러 간다. dungeon.loot 의 maxLootWeapons = 0,
 *   equipOnInteract = false, replaceDestroysOld = false 인 (유효한) 데이터에서도 동봉 드롭 자리에서는 런이 끝까지 진행된다 —
 *   집을 수 없는 무기 앞에 멈추거나, 내려놓은 무기를 끝없이 다시 집지 않는다. 동봉 데이터에서는 떨어진 무기를 모두 줍는다.
 *   드롭 자리를 문 가까이 옮기거나 상호작용 범위를 좁힌 데이터의 알려진 한계는 tests/sim.autopilotLimits.test.ts 가 재현한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, LootRules } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import { autopilotInput } from '../src/sim/autopilot';
import { autopilotInput as reexported, makeInput, placeFloorItemForTest, simState, snapshotState } from '../src/sim/testSupport';
import { validateGameData } from '../src/systems/DataManager';
import autopilotSource from '../src/sim/autopilot.ts?raw';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

/** 주석을 뺀 소스 (금지어 검사는 코드에만 적용한다) */
const code = autopilotSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('자동 조종 모듈 경계 (src/sim/autopilot.ts)', () => {
  it('testSupport 의 autopilotInput 은 autopilot 모듈의 같은 함수를 다시 내보낸 것이다', () => {
    expect(reexported).toBe(autopilotInput);
  });

  it('소스가 테스트 보조 모듈·내부 상태 타입·internals()·비결정 API 를 쓰지 않는다', () => {
    expect(autopilotSource.length).toBeGreaterThan(0);
    // 읽기 전용 뷰 타입과 순수 계산 모듈만 허용한다
    const allowed = ['./simTypes', './geometry', './time'];
    const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] ?? '');
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((m) => !allowed.includes(m))).toEqual([]);
    for (const banned of ['testSupport', 'internalTypes', 'internals(', 'Math.random', 'Date', 'performance']) {
      expect(code.includes(banned), banned).toBe(false);
    }
  });

  it('호출은 뷰를 바꾸지 않고, 같은 뷰에는 같은 입력을 낸다 (소하/연하 런 전체)', () => {
    for (const characterId of ['soha', 'yeonha']) {
      const sim = new RunSimulation({ data: freshData(), characterId, seed: 4242 });
      sim.queueDebug({ type: 'setGodMode', on: true });
      for (let i = 0; i < 60000 && sim.outcome === null; i++) {
        const before = snapshotState(sim);
        const first = autopilotInput(sim);
        const second = autopilotInput(sim);
        expect(second).toEqual(first);
        expect(snapshotState(sim)).toBe(before);
        sim.step(first);
      }
      expect(sim.outcome).toBe('clear');
    }
  });
});

// ---------------------------------------------------------------------------
// 루팅 규칙(dungeon.loot)과 바닥 무기
// ---------------------------------------------------------------------------

/** dungeon.loot 일부만 바꾼 데이터 (원본 JSON 은 건드리지 않는다) */
function dataWithLoot(patch: Partial<LootRules>): GameData {
  const data = freshData();
  Object.assign(data.dungeon.loot, patch);
  return data;
}

/**
 * 틱 한도 (60Hz 기준 약 8분). 동봉 데이터의 자동 조종 런은 3천 틱 안팎에 끝난다 —
 * 한도까지 끝나지 않으면 어딘가에 멈춰 선 것으로 본다.
 */
const TICK_LIMIT = 30_000;
const SEEDS = [1, 2, 3, 4, 5, 4242];
const CHARACTER_IDS = freshData().hub.selectableIds;

/** 자동 조종 런 한 판의 요약 */
interface AutopilotRun {
  readonly label: string;
  readonly outcome: string | null;
  readonly ticks: number;
  readonly roomCount: number;
  /** 바닥에 떨어진 무기 수 (lootDropped) */
  readonly drops: number;
  /** 장착 횟수 (lootEquipped) */
  readonly equips: number;
  /** 보물 방에서 장착한 횟수 */
  readonly treasureEquips: number;
  /** 한 방에서 장착한 횟수의 최댓값 */
  readonly maxEquipsInRoom: number;
}

/** 무적 상태로 자동 조종에 런을 맡긴다 (끝나거나 틱 한도까지) */
function runAutopilot(data: GameData, characterId: string, seed: number): AutopilotRun {
  const sim = new RunSimulation({ data, characterId, seed });
  sim.queueDebug({ type: 'setGodMode', on: true });
  let drops = 0;
  let equips = 0;
  let treasureEquips = 0;
  const equipsByRoom = new Map<number, number>();
  while (sim.outcome === null && sim.tick < TICK_LIMIT) {
    const roomIndex = sim.roomIndex;
    const roomKind = sim.room.plan.kind;
    for (const event of sim.step(autopilotInput(sim))) {
      if (event.type === 'lootDropped') drops += 1;
      if (event.type !== 'lootEquipped') continue;
      equips += 1;
      if (roomKind === 'treasure') treasureEquips += 1;
      equipsByRoom.set(roomIndex, (equipsByRoom.get(roomIndex) ?? 0) + 1);
    }
  }
  return {
    label: `${characterId} seed ${seed}`,
    outcome: sim.outcome,
    ticks: sim.tick,
    roomCount: sim.plan.rooms.length,
    drops,
    equips,
    treasureEquips,
    maxEquipsInRoom: Math.max(0, ...equipsByRoom.values()),
  };
}

describe('시드 4242 회피·궁극기 기준선 (궁극기 미사용은 2.1-A와 동일)', () => {
  it.each([
    ['soha', true, false, 3241], ['yeonha', true, false, 2660],
    ['soha', false, false, 3241], ['yeonha', false, false, 2660],
    ['soha', true, true, 2782], ['yeonha', true, true, 2452],
    ['soha', false, true, 2782], ['yeonha', false, true, 2452],
  ] as const)('%s 무적 %s 궁극기 %s 에서 %i틱에 28개를 들고 귀환한다', (characterId, on, useUltimate, ticks) => {
    const sim = new RunSimulation({ data: freshData(), characterId, seed: 4242 });
    if (on) sim.queueDebug({ type: 'setGodMode', on: true });
    let dodges = 0;
    let casts = 0;
    while (!sim.outcome && sim.tick < TICK_LIMIT) {
      const input = autopilotInput(sim);
      if (!useUltimate) input.ultimatePressed = false;
      for (const event of sim.step(input)) {
        if (event.type === 'dodgeStarted') dodges++;
        if (event.type === 'ultimateCast') casts++;
      }
    }
    expect(casts).toBe(useUltimate ? 3 : 0);
    expect(dodges).toBeGreaterThan(0);
    expect([sim.outcome, sim.tick, sim.shardsEarned]).toEqual(['clear', ticks, 28]);
  });
});

/** 두 캐릭터 × 여러 시드 */
function runAll(make: () => GameData): AutopilotRun[] {
  return CHARACTER_IDS.flatMap((characterId) => SEEDS.map((seed) => runAutopilot(make(), characterId, seed)));
}

function sum(runs: readonly AutopilotRun[], pick: (run: AutopilotRun) => number): number {
  return runs.reduce((total, run) => total + pick(run), 0);
}

describe('자동 조종과 루팅 규칙 (dungeon.loot)', () => {
  it('동봉 데이터: 떨어진 무기를 모두 줍고(보물 방 무기 포함) 런을 끝낸다', () => {
    const loot = freshData().dungeon.loot;
    // 이 테스트가 전제하는 동봉 데이터의 규칙: 상호작용으로 장착, 루팅 칸 있음, 교체하면 옛 무기는 사라짐, 보물 방은 반드시 드롭
    expect([loot.equipOnInteract, loot.maxLootWeapons >= 1, loot.replaceDestroysOld, loot.treasureDropChance]).toEqual([true, true, true, 1]);
    for (const run of runAll(freshData)) {
      expect(run.outcome, run.label).toBe('clear');
      expect(run.ticks, run.label).toBeLessThan(TICK_LIMIT);
      expect(run.drops, run.label).toBeGreaterThan(0);
      expect(run.equips, run.label).toBe(run.drops);
      expect(run.treasureEquips, run.label).toBe(1);
    }
  });

  it.each([
    { name: 'maxLootWeapons = 0 (루팅 칸 없음)', patch: { maxLootWeapons: 0 } },
    { name: 'equipOnInteract = false (상호작용으로 장착하지 않음)', patch: { equipOnInteract: false } },
  ] satisfies { name: string; patch: Partial<LootRules> }[])('$name: 집을 수 없는 바닥 무기를 두고 문으로 가 런을 끝낸다', ({ patch }) => {
    expect(validateGameData(dataWithLoot(patch))).toEqual([]);
    const runs = runAll(() => dataWithLoot(patch));
    for (const run of runs) {
      expect(run.outcome, run.label).toBe('clear');
      expect(run.ticks, run.label).toBeLessThan(TICK_LIMIT);
      expect(run.equips, run.label).toBe(0);
    }
    // 모든 런에서 바닥에 무기가 떨어졌다 (지나쳐 간 무기가 실제로 있었다)
    for (const run of runs) expect(run.drops, run.label).toBeGreaterThan(0);
  });

  it('replaceDestroysOld = false (바꾼 무기를 그 자리에 내려놓음): 루팅 무기가 없을 때만 주워, 동봉 드롭 자리에서는 교체를 되풀이하지 않는다', () => {
    const patch: Partial<LootRules> = { replaceDestroysOld: false };
    expect(validateGameData(dataWithLoot(patch))).toEqual([]);
    const runs = runAll(() => dataWithLoot(patch));
    for (const run of runs) {
      expect(run.outcome, run.label).toBe('clear');
      expect(run.ticks, run.label).toBeLessThan(TICK_LIMIT);
      // 장착은 방마다 많아야 한 번 — 방 수를 넘지 않는다
      expect(run.equips, run.label).toBeGreaterThan(0);
      expect(run.equips, run.label).toBeLessThanOrEqual(run.roomCount);
      expect(run.maxEquipsInRoom, run.label).toBe(1);
    }
    // 루팅 무기를 든 뒤에 떨어진 무기는 줍지 않고 지나갔다 (그런 무기가 실제로 있었다)
    expect(sum(runs, (run) => run.drops)).toBeGreaterThan(sum(runs, (run) => run.equips));
  });

  it('replaceDestroysOld = false 이고 방을 옮길 때 루팅 무기를 잃는 데이터(keepEquippedAcrossRooms = false)에서도 방마다 한 번만 줍는다', () => {
    const patch: Partial<LootRules> = { replaceDestroysOld: false, keepEquippedAcrossRooms: false };
    expect(validateGameData(dataWithLoot(patch))).toEqual([]);
    for (const run of runAll(() => dataWithLoot(patch))) {
      expect(run.outcome, run.label).toBe('clear');
      expect(run.equips, run.label).toBeLessThanOrEqual(run.roomCount);
      expect(run.maxEquipsInRoom, run.label).toBeLessThanOrEqual(1);
    }
  });
});

describe('자동 조종의 비전투 이동: 주울 바닥 무기가 있으면 무기로, 없으면 문으로', () => {
  /** 문 반대쪽으로 이만큼 떨어진 곳에 바닥 무기를 놓는다 (문으로 가는 방향과 정반대라 어느 쪽으로 가는지 분명하다) */
  const ITEM_OFFSET_PX = 60;

  /** 시작 방(비전투, 문 열림)에서 문 반대쪽에 바닥 무기 하나를 놓은 런과, 문 쪽 단위 벡터 */
  function startRoomWithItemBehind(data: GameData): { sim: RunSimulation; doorDir: readonly [number, number] } {
    const sim = new RunSimulation({ data, characterId: CHARACTER_IDS[0] ?? '', seed: SEEDS[0] ?? 1 });
    sim.step(makeInput());
    const exit = sim.room.plan.exit;
    if (exit === null) throw new Error('시작 방에 문이 없다');
    expect(sim.room.phase).not.toBe('combat');
    expect(sim.floorItems).toHaveLength(0);
    const dx = exit.doorPx[0] - sim.player.x;
    const dy = exit.doorPx[1] - sim.player.y;
    const distance = Math.hypot(dx, dy);
    expect(distance).toBeGreaterThan(ITEM_OFFSET_PX);
    const doorDir: readonly [number, number] = [dx / distance, dy / distance];
    const weaponId = data.dungeon.loot.treasurePool[0]?.id ?? '';
    placeFloorItemForTest(sim, weaponId, sim.player.x - doorDir[0] * ITEM_OFFSET_PX, sim.player.y - doorDir[1] * ITEM_OFFSET_PX);
    return { sim, doorDir };
  }

  /** 자동 조종이 문 쪽으로 가는가 (+1), 문 반대쪽의 바닥 무기 쪽으로 가는가 (-1) */
  function heading(sim: RunSimulation, doorDir: readonly [number, number]): number {
    const input = autopilotInput(sim);
    return input.moveX * doorDir[0] + input.moveY * doorDir[1];
  }

  it('동봉 데이터: 바닥 무기로 간다 — 루팅 무기를 들고 있어도 간다 (바꾼 무기가 사라지므로)', () => {
    const { sim, doorDir } = startRoomWithItemBehind(freshData());
    expect(heading(sim, doorDir)).toBeCloseTo(-1, 6);
    simState(sim).player.lootWeaponId = sim.data.dungeon.loot.normalPool[0]?.id ?? null;
    expect(sim.player.lootWeaponId).not.toBeNull();
    expect(heading(sim, doorDir)).toBeCloseTo(-1, 6);
  });

  it.each([
    { name: 'maxLootWeapons = 0', patch: { maxLootWeapons: 0 } },
    { name: 'equipOnInteract = false', patch: { equipOnInteract: false } },
  ] satisfies { name: string; patch: Partial<LootRules> }[])('$name: 시뮬레이션이 장착해 주지 않으므로 바닥 무기를 두고 문으로 간다', ({ patch }) => {
    const { sim, doorDir } = startRoomWithItemBehind(dataWithLoot(patch));
    expect(heading(sim, doorDir)).toBeCloseTo(1, 6);
    // 바닥 무기 바로 위에 서도 상호작용 대상이 아니다 (그래서 주우러 가면 그 앞에서 멈춰 선다)
    const item = sim.floorItems[0];
    sim.queueDebug({ type: 'teleportPlayer', x: item?.x ?? 0, y: item?.y ?? 0 });
    sim.step(makeInput());
    expect(sim.getInteraction()?.kind ?? null).not.toBe('loot');
  });

  it('replaceDestroysOld = false: 루팅 무기가 없으면 바닥 무기로, 들고 있으면 문으로 간다', () => {
    const { sim, doorDir } = startRoomWithItemBehind(dataWithLoot({ replaceDestroysOld: false }));
    expect(sim.player.lootWeaponId).toBeNull();
    expect(heading(sim, doorDir)).toBeCloseTo(-1, 6);
    simState(sim).player.lootWeaponId = sim.data.dungeon.loot.normalPool[0]?.id ?? null;
    expect(sim.player.lootWeaponId).not.toBeNull();
    expect(heading(sim, doorDir)).toBeCloseTo(1, 6);
  });
});
