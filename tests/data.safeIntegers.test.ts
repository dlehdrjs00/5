/**
 * 저장·정산 수량의 안전 정수 규칙 — 업그레이드 비용·최대 레벨, hub.economy.saveDefault, shop.levelStart, 보상 금액.
 * - 0 이상 안전 정수(Number.isSafeInteger)만 받는다: 2^53 − 1 통과, 2^53·1e21(Number.isInteger 로는 정수)·3.5·−1 거부.
 * - 검증기가 받는 값은 소비자도 받는다: saveDefault ↔ SaveManager(생성자 RangeError), 비용 ↔ Economy.getNextUpgradeCost(noCost).
 * - 보상 금액은 런 동안 그대로 더해지므로 한 런 누계의 상한(start + treasure × 보물 방 + bossClear × 보스 방
 *   + normalClear × 최대 일반 방 + perKill × 최대 처치)도 안전 정수 이하여야 한다. 상한은 실제 런 누계 이상이어야 한다.
 * 기대값(경로·상한·런 누계)은 동봉 JSON 에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import { makeInput } from '../src/sim/testSupport';
import { DataError, DataManager, validateGameData } from '../src/systems/DataManager';
import { getNextUpgradeCost } from '../src/systems/Economy';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { GameData } from '../src/types/gameData';

type RawData = typeof raw;
type PathSegment = string | number;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
/** 2^53 — 정수지만 안전 정수가 아니다 (2^53 + 1 과 구별되지 않는다) */
const TWO_POW_53 = 2 ** 53;
/** 정수지만 안전 정수가 아닌 큰 값 */
const HUGE_INTEGER = 1e21;
const SAFE_LIMIT_FRAGMENT = `안전 정수 상한(2^53 − 1 = ${MAX_SAFE})`;
const RUN_LIMIT_FRAGMENT = '한 런에서 쌓일 수 있는 조각 수가 안전 정수 상한';

const CURRENCY_ID = raw.hub.economy.currency.id;
const FIRST_UPGRADE_ID = raw.upgrades[0].id;

function cloneRaw(): RawData {
  return structuredClone(raw);
}

function setAt(root: object, segments: readonly PathSegment[], value: unknown): void {
  let node: unknown = root;
  for (const segment of segments.slice(0, -1)) node = Reflect.get(node as object, segment);
  Reflect.set(node as object, segments[segments.length - 1], value);
}

/** 정확히 그 경로에 붙은 문제 ("경로: 설명") */
function problemsAt(problems: readonly string[], path: string): string[] {
  return problems.filter((problem) => problem.startsWith(`${path}: `));
}

interface SafeIntCase {
  /** DataManager 문제 경로 */
  readonly path: string;
  readonly segments: readonly PathSegment[];
  /** 2^53 − 1 하나만 바꿔도 전체 검증을 통과하는가 (다른 규칙 — costs 개수·levelStart·한 런 상한 — 에 걸리지 않는가) */
  readonly passesAlone: boolean;
}

const UPGRADE_PATH = `upgrades[0:${FIRST_UPGRADE_ID}]`;
const REWARD_AMOUNT_KEYS = ['normalClear', 'bossClear', 'start', 'treasure', 'perKill'] as const;

const SAFE_INT_CASES: readonly SafeIntCase[] = [
  { path: `${UPGRADE_PATH}.costs[0]`, segments: ['upgrades', 0, 'costs', 0], passesAlone: true },
  { path: `hub.economy.saveDefault.${CURRENCY_ID}`, segments: ['hub', 'economy', 'saveDefault', CURRENCY_ID], passesAlone: true },
  { path: `${UPGRADE_PATH}.maxLevel`, segments: ['upgrades', 0, 'maxLevel'], passesAlone: false },
  { path: 'hub.economy.shop.levelStart', segments: ['hub', 'economy', 'shop', 'levelStart'], passesAlone: false },
  {
    path: `hub.economy.saveDefault.${FIRST_UPGRADE_ID}`,
    segments: ['hub', 'economy', 'saveDefault', FIRST_UPGRADE_ID],
    passesAlone: false,
  },
  ...REWARD_AMOUNT_KEYS.map((key) => ({
    path: `hub.economy.reward.${key}`,
    segments: ['hub', 'economy', 'reward', key],
    passesAlone: false,
  })),
];

function validateWith(segments: readonly PathSegment[], value: unknown): string[] {
  const data = cloneRaw();
  setAt(data, segments, value);
  return validateGameData(data);
}

describe('0 이상 안전 정수 — 경계값', () => {
  it.each(SAFE_INT_CASES)('$path: 2^53 − 1 은 받고 2^53·1e21·3.5·−1 은 그 경로 하나로 거부한다', ({ path, segments, passesAlone }) => {
    const atMax = validateWith(segments, MAX_SAFE);
    expect(problemsAt(atMax, path).filter((problem) => problem.includes('안전 정수'))).toEqual([]);
    if (passesAlone) expect(atMax).toEqual([]);

    for (const value of [TWO_POW_53, HUGE_INTEGER]) {
      const problems = problemsAt(validateWith(segments, value), path);
      expect(problems, `${path} = ${value}`).toHaveLength(1);
      expect(problems[0]).toContain(SAFE_LIMIT_FRAGMENT);
    }

    const fraction = problemsAt(validateWith(segments, 3.5), path);
    expect(fraction).toHaveLength(1);
    expect(fraction[0]).toContain('정수여야 합니다 (받은 값: 3.5)');

    const negative = problemsAt(validateWith(segments, -1), path);
    expect(negative).toHaveLength(1);
    expect(negative[0]).toContain('0 이상');
  });

  it('보존율(deathRetention·clearRetention)은 금액이 아니라 정산 때 곱한 뒤 내림하는 비율이라 소수도 받는다', () => {
    for (const key of ['deathRetention', 'clearRetention'] as const) {
      expect(validateWith(['hub', 'economy', 'reward', key], 0.5)).toEqual([]);
    }
  });

  it('saveDefault 통화 값이 정수가 아니면 구조 검사 한 건만 보고한다 (교차 검사와 중복 보고하지 않는다)', () => {
    const problems = validateWith(['hub', 'economy', 'saveDefault', CURRENCY_ID], 3.5);
    expect(problems.filter((problem) => problem.startsWith(`hub.economy.saveDefault.${CURRENCY_ID}`))).toHaveLength(1);
  });
});

describe('0 이상 안전 정수 — 소비자와 같은 기준', () => {
  const storageKey = saveKeyFor(raw.meta.id);
  const VALUES = [0, 1, MAX_SAFE, TWO_POW_53, HUGE_INTEGER, 3.5, -1, Number.NaN, Number.POSITIVE_INFINITY];

  it('saveDefault 값: 검증기가 받는 값만 SaveManager 도 받는다', () => {
    const path = `hub.economy.saveDefault.${CURRENCY_ID}`;
    for (const value of VALUES) {
      const data = cloneRaw();
      setAt(data, ['hub', 'economy', 'saveDefault', CURRENCY_ID], value);
      const accepted = problemsAt(validateGameData(data), path).length === 0;
      const saveDefault: Record<string, number> = data.hub.economy.saveDefault;
      const create = (): SaveManager => new SaveManager({ saveDefault, storageKey, storage: new MemoryStorage() });
      if (accepted) expect(create, `${value}`).not.toThrow();
      else expect(create, `${value}`).toThrow(RangeError);
    }
  });

  it('saveDefault 가 1e21 이면 SaveManager 까지 가지 않고 DataManager 가 DataError 로 거부한다', () => {
    const data = cloneRaw();
    setAt(data, ['hub', 'economy', 'saveDefault', CURRENCY_ID], HUGE_INTEGER);
    let caught: unknown = null;
    try {
      new DataManager(data);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DataError);
    const problems = caught instanceof DataError ? caught.problems : [];
    expect(problemsAt(problems, `hub.economy.saveDefault.${CURRENCY_ID}`)[0]).toContain(SAFE_LIMIT_FRAGMENT);
  });

  it('업그레이드 비용: 검증기가 받는 비용만 Economy 가 구매 가능한 비용으로 본다 (그 밖은 noCost)', () => {
    const upgrade = new DataManager(raw).data.upgrades[0];
    const path = `${UPGRADE_PATH}.costs[0]`;
    for (const value of VALUES) {
      const accepted = problemsAt(validateWith(['upgrades', 0, 'costs', 0], value), path).length === 0;
      const cost = getNextUpgradeCost({ ...upgrade, costs: [value, ...upgrade.costs.slice(1)] }, 0);
      expect(cost, `${value}`).toBe(accepted ? value : null);
    }
  });
});

// ---------------------------------------------------------------------------
// 한 런 보상 누계의 상한
// ---------------------------------------------------------------------------

interface RewardAmounts {
  start: number;
  treasure: number;
  normalClear: number;
  bossClear: number;
  perKill: number;
}

/** 던전 구성에서 상한 계산에 쓰는 방·처치 수 (BigInt — 상한 근처에서도 정확하게) */
interface RunShape {
  treasureRooms: bigint;
  bossRooms: bigint;
  normalRooms: bigint;
  kills: bigint;
}

/** 상한 어림의 방·처치 수: 일반 방 = normalCountOptions 최댓값, 일반 방 i 의 로스터 = normalRosters[i % 개수], 보스도 처치 1 */
function runShapeOf(data: RawData): RunShape {
  const dungeon = data.dungeon;
  const normalRooms = Math.max(...dungeon.normalCountOptions);
  const bossRooms = dungeon.order.filter((token) => token === 'boss').length;
  let kills = bossRooms;
  for (let i = 0; i < normalRooms; i++) kills += dungeon.normalRosters[i % dungeon.normalRosters.length].length;
  return {
    treasureRooms: BigInt(dungeon.order.filter((token) => token === 'treasure').length),
    bossRooms: BigInt(bossRooms),
    normalRooms: BigInt(normalRooms),
    kills: BigInt(kills),
  };
}

function runBound(reward: RewardAmounts, shape: RunShape): bigint {
  return (
    BigInt(reward.start) +
    BigInt(reward.treasure) * shape.treasureRooms +
    BigInt(reward.bossClear) * shape.bossRooms +
    BigInt(reward.normalClear) * shape.normalRooms +
    BigInt(reward.perKill) * shape.kills
  );
}

const MAX_SAFE_BIG = BigInt(MAX_SAFE);

/** 상한 비교에 쓰는 시드 수 (normalCountOptions 의 모든 값이 나오도록 넉넉히) */
const RUN_SEEDS = 12;
/** 한 런 진행의 안전장치 — 방마다 처치 1틱 + 문 이동 1틱이면 충분하다 */
const RUN_STEP_GUARD = 200;

/** 방마다 디버그 처치(killAllEnemies)와 문 앞 이동으로 보스까지 진행한다 */
function runToClear(data: GameData, seed: number): RunSimulation {
  const sim = new RunSimulation({ data, characterId: data.hub.selectableIds[0], seed });
  sim.step(makeInput());
  for (let guard = 0; guard < RUN_STEP_GUARD && sim.outcome === null; guard++) {
    if (sim.room.phase === 'combat') {
      sim.queueDebug({ type: 'killAllEnemies' });
      sim.step(makeInput());
      continue;
    }
    const exit = sim.room.plan.exit;
    if (exit === null) break;
    sim.queueDebug({ type: 'teleportPlayer', x: exit.doorPx[0], y: exit.doorPx[1] });
    sim.step(makeInput({ interactPressed: true }));
  }
  return sim;
}

describe('한 런 보상 누계의 상한 (checkRunRewardLimit)', () => {
  const shape = runShapeOf(raw);
  const reward = raw.hub.economy.reward;

  it('동봉 JSON 의 상한은 안전 정수 이하다', () => {
    expect(runBound(reward, shape) <= MAX_SAFE_BIG).toBe(true);
  });

  it('start 로 상한을 정확히 2^53 − 1 로 맞추면 통과하고, 1 더하면 hub.economy.reward 로 거부한다', () => {
    const start = Number(MAX_SAFE_BIG - (runBound(reward, shape) - BigInt(reward.start)));
    const atLimit = cloneRaw();
    atLimit.hub.economy.reward.start = start;
    expect(validateGameData(atLimit)).toEqual([]);

    const over = cloneRaw();
    over.hub.economy.reward.start = start + 1;
    const problems = validateGameData(over);
    expect(problems).toHaveLength(1);
    expect(problemsAt(problems, 'hub.economy.reward')[0]).toContain(RUN_LIMIT_FRAGMENT);
    expect(problems[0]).toContain(`= ${MAX_SAFE_BIG + 1n})`);
  });

  it('perKill 은 최대 처치 수(최대 일반 방의 로스터 + 보스)만큼 곱해 본다', () => {
    const others = runBound({ ...reward, perKill: 0 }, shape);
    const perKill = (MAX_SAFE_BIG - others) / shape.kills; // BigInt 나눗셈 = 내림
    const atLimit = cloneRaw();
    atLimit.hub.economy.reward.perKill = Number(perKill);
    expect(validateGameData(atLimit)).toEqual([]);

    const over = cloneRaw();
    over.hub.economy.reward.perKill = Number(perKill + 1n);
    expect(problemsAt(validateGameData(over), 'hub.economy.reward')[0]).toContain(RUN_LIMIT_FRAGMENT);
  });

  it('상한 어림은 실제 런 누계 이상이다 (시뮬레이션으로 끝까지 진행한 런의 shardsEarned 와 비교)', () => {
    // 항마다 다른 값을 넣어 시뮬레이션이 같은 항을 같은 횟수로 더하는지 본다
    const amounts: RewardAmounts = { start: 1, treasure: 10, normalClear: 100, bossClear: 1000, perKill: 10000 };
    const data = cloneRaw();
    Object.assign(data.hub.economy.reward, amounts);
    const manager = new DataManager(data);
    const bound = runBound(amounts, runShapeOf(data));
    const seenCounts = new Set<number>();
    for (let seed = 1; seed <= RUN_SEEDS; seed++) {
      const sim = runToClear(manager.createRunCopy(), seed);
      expect(sim.outcome, `seed ${seed}`).toBe('clear');
      const rooms = sim.plan.rooms;
      const count = (kind: string): number => rooms.filter((room) => room.kind === kind).length;
      const kills = rooms.reduce((sum, room) => sum + room.rosterIds.length, 0) + count('boss');
      const expected =
        amounts.start +
        amounts.treasure * count('treasure') +
        amounts.normalClear * count('normal') +
        amounts.bossClear * count('boss') +
        amounts.perKill * kills;
      expect(sim.shardsEarned, `seed ${seed}`).toBe(expected);
      expect(BigInt(sim.shardsEarned) <= bound, `seed ${seed}`).toBe(true);
      seenCounts.add(sim.plan.normalCount);
    }
    // 가장 큰 일반 방 수가 나온 런이 있어야 상한과 같은 구성을 확인한 것이다
    expect(seenCounts).toContain(Math.max(...data.dungeon.normalCountOptions));
  });
});

describe('보상 금액 강화 — 강화 적용 사본도 안전 정수·한 런 상한으로 검사한다', () => {
  /** 보상 금액 하나를 올리는 업그레이드를 추가한다 (saveDefault 키 집합 규칙에 맞춘다) */
  function withRewardUpgrade(perLevel: number, maxLevel: number): { data: RawData; label: string } {
    const data = cloneRaw();
    const template = structuredClone(raw.upgrades[0]);
    const id = 'test_bright_shards';
    data.upgrades.push({ ...template, id, target: 'hub.economy.reward.normalClear', perLevel, maxLevel, costs: template.costs.slice(0, maxLevel) });
    Reflect.set(data.hub.economy.saveDefault, id, data.hub.economy.shop.levelStart);
    return { data, label: `upgrades[${data.upgrades.length - 1}:${id}]` };
  }

  it('정수 변화량이면 통과한다', () => {
    expect(validateGameData(withRewardUpgrade(2, 2).data)).toEqual([]);
  });

  it('소수 변화량은 Lv 1 사본의 보상 금액이 정수가 아니어서 거부한다', () => {
    const { data, label } = withRewardUpgrade(0.5, 2);
    const problems = validateGameData(data);
    expect(problemsAt(problems, `${label} Lv 1 적용 후 hub.economy.reward.normalClear`)[0]).toContain('정수여야 합니다');
  });

  it('최대 레벨에서 한 런 상한을 넘기면 처음 넘는 레벨로 거부한다', () => {
    const shape = runShapeOf(raw);
    const reward = raw.hub.economy.reward;
    const maxLevel = 2;
    // Lv 1 은 상한 이하, Lv 2 는 상한 초과가 되도록: normalClear 가 레벨마다 perLevel 씩 늘면 상한은 normalRooms × perLevel 씩 는다
    const room = MAX_SAFE_BIG - runBound(reward, shape);
    const perLevel = room / shape.normalRooms / 2n + 1n;
    const levelOf = (level: bigint): bigint => runBound(reward, shape) + shape.normalRooms * perLevel * level;
    expect(levelOf(1n) <= MAX_SAFE_BIG).toBe(true);
    expect(levelOf(2n) > MAX_SAFE_BIG).toBe(true);

    const { data, label } = withRewardUpgrade(Number(perLevel), maxLevel);
    const problems = validateGameData(data);
    expect(problems).toHaveLength(1);
    expect(problemsAt(problems, `${label} Lv 2 적용 후 hub.economy.reward`)[0]).toContain(RUN_LIMIT_FRAGMENT);
  });
});
