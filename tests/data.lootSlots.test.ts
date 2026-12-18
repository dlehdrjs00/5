/**
 * 바닥 무기 자리 규칙 — dungeon.loot.rollsPerRoom 의 지원 범위.
 * - 계약: 부팅 검증을 통과한 데이터에서는 일반 방을 정리할 때 놓일 수 있는 모든 바닥 무기 자리가 방 범위 안이다.
 *   자리 = 기준 자리(dungeon.loot.defaultFloorPositionPx)에서 x 로 FLOOR_ITEM_SPREAD_PX × 순번(0..rollsPerRoom − 1),
 *   방 범위 = 0..meta.rules.roomSizePx (경계 포함 — 다른 좌표 검사와 같은 기준).
 * - 단일 출처: 자리 계산은 src/sim/lootSlots.ts 하나이고 시뮬레이션(rooms.ts)과 부팅 검증(DataManager)이 함께 쓴다.
 *   그래서 실제 런의 lootDropped 좌표를 공용 함수 결과와 직접 견준다 (소비자와 같은 기준).
 * - 반복 없이 산술로 판정한다: 1e9·2^53 − 1·2^53·1e21 도 바로 한 건으로 거부한다 (자리마다 도는 구현이면 이 테스트가 끝나지 않는다).
 * - 한 원인당 문제 한 건: 정수가 아니거나 음수면 구조 문구만, 기준 자리가 방 밖이면 좌표 문구만 나온다.
 * 기대값(허용 최댓값·경계·좌표)은 동봉 JSON 과 lootSlots 가 내보낸 간격 상수·함수에서 계산한다.
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { FLOOR_ITEM_SPREAD_PX, floorItemSlotPx } from '../src/sim/lootSlots';
import lootSlotsSource from '../src/sim/lootSlots.ts?raw';
import roomsSource from '../src/sim/rooms.ts?raw';
import { RunSimulation } from '../src/sim/RunSimulation';
import { makeInput } from '../src/sim/testSupport';
import { DataError, DataManager, validateGameData } from '../src/systems/DataManager';
import dataManagerSource from '../src/systems/DataManager.ts?raw';
import type { GameData, Px2 } from '../src/types/gameData';

type RawData = typeof raw;
type RawUpgrade = RawData['upgrades'][number];

const ROLLS_PATH = 'dungeon.loot.rollsPerRoom';
const BASE_PATH = 'dungeon.loot.defaultFloorPositionPx';
const ROOM_SIZE_PATH = 'meta.rules.roomSizePx';

const [ROOM_W, ROOM_H] = raw.meta.rules.roomSizePx;
const [BASE_X, BASE_Y] = raw.dungeon.loot.defaultFloorPositionPx;
const BUNDLED_ROLLS = raw.dungeon.loot.rollsPerRoom;

/** 한 자리 수 탐색의 안전장치 (테스트가 쓰는 방 폭에서는 훨씬 작다) */
const SLOT_SEARCH_GUARD = 10_000;

/** 좌표가 방 범위(0..폭, 0..높이 — 경계 포함) 안인가 */
function insideRoom(point: Readonly<Px2>, roomW: number, roomH: number): boolean {
  return point[0] >= 0 && point[0] <= roomW && point[1] >= 0 && point[1] <= roomH;
}

/**
 * 방 범위 안에 놓이는 자리 수 — 시뮬레이션과 같은 공용 함수로 순번을 하나씩 늘려 가며 센다.
 * (검증기는 반복 없이 계산한다. 테스트는 그 결과를 이 느린 정의와 견준다.)
 */
function slotsInRoom(base: Readonly<Px2>, roomW: number, roomH: number): number {
  let count = 0;
  while (count < SLOT_SEARCH_GUARD && insideRoom(floorItemSlotPx(base, count), roomW, roomH)) count += 1;
  expect(count).toBeLessThan(SLOT_SEARCH_GUARD);
  return count;
}

/** 동봉 수치에서 허용하는 rollsPerRoom 의 최댓값 */
const MAX_ROLLS = slotsInRoom([BASE_X, BASE_Y], ROOM_W, ROOM_H);

function cloneRaw(): RawData {
  return structuredClone(raw);
}

interface LootPatch {
  readonly rolls?: unknown;
  readonly base?: unknown;
  readonly roomW?: unknown;
  readonly dropChance?: number;
}

/** 드롭 규칙 일부만 바꾼 사본 (타입과 다른 값도 넣을 수 있게 Reflect 로 쓴다) */
function withLoot(patch: LootPatch): RawData {
  const data = cloneRaw();
  if (patch.rolls !== undefined) Reflect.set(data.dungeon.loot, 'rollsPerRoom', patch.rolls);
  if (patch.base !== undefined) Reflect.set(data.dungeon.loot, 'defaultFloorPositionPx', patch.base);
  if (patch.roomW !== undefined) Reflect.set(data.meta.rules.roomSizePx, 0, patch.roomW);
  if (patch.dropChance !== undefined) data.dungeon.loot.normalDropChance = patch.dropChance;
  return data;
}

/** 정확히 그 경로에 붙은 문제 ("경로: 설명") */
function problemsAt(problems: readonly string[], path: string): string[] {
  return problems.filter((problem) => problem.startsWith(`${path}: `));
}

/** 지원 범위 문구 — 허용 최댓값으로 만든다 */
function rangeFragment(max: number): string {
  return `지원하지 않는 값(현재 구현은 0~${max} 만 지원)`;
}

// ---------------------------------------------------------------------------
// 공용 계산 모듈
// ---------------------------------------------------------------------------

describe('바닥 무기 자리 계산 — 공용 순수 모듈 (src/sim/lootSlots.ts)', () => {
  it('0번은 기준 자리 그대로이고, 순번마다 x 로 간격만큼 옮긴다 (y 는 그대로)', () => {
    expect(FLOOR_ITEM_SPREAD_PX).toBe(24);
    const base: Readonly<Px2> = Object.freeze<Px2>([BASE_X, BASE_Y]);
    expect(floorItemSlotPx(base, 0)).toEqual([BASE_X, BASE_Y]);
    expect(floorItemSlotPx(base, 0)).not.toBe(base);
    for (const order of [1, 2, 7, MAX_ROLLS - 1, MAX_ROLLS]) {
      expect(floorItemSlotPx(base, order)).toEqual([BASE_X + FLOOR_ITEM_SPREAD_PX * order, BASE_Y]);
    }
  });

  it('import 는 타입뿐이고 최상위에는 상수 선언과 함수 선언만 있다 (systems 가 가져다 써도 sim 의 다른 모듈을 끌어오지 않는다)', () => {
    expect(lootSlotsSource.length).toBeGreaterThan(0);
    const sf = ts.createSourceFile('lootSlots.ts', lootSlotsSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const imports = sf.statements.filter(ts.isImportDeclaration);
    expect(imports.length).toBeGreaterThan(0);
    for (const declaration of imports) expect(declaration.importClause?.isTypeOnly, declaration.getText(sf)).toBe(true);
    for (const statement of sf.statements) {
      if (ts.isImportDeclaration(statement) || ts.isFunctionDeclaration(statement)) continue;
      // 그 밖에는 숫자 리터럴로 초기화한 const 선언만 허용한다
      const literalConst =
        ts.isVariableStatement(statement) &&
        (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
        statement.declarationList.declarations.every((d) => d.initializer !== undefined && ts.isNumericLiteral(d.initializer));
      expect(literalConst, statement.getText(sf)).toBe(true);
    }
  });

  it('시뮬레이션과 부팅 검증이 같은 모듈을 쓴다 — 간격 상수는 lootSlots 에만 있다', () => {
    const importsSlots = (source: string): boolean => /import\s*\{[^}]*\bfloorItemSlotPx\b[^}]*\}\s*from\s*'[^']*\/lootSlots'/.test(source);
    expect(importsSlots(roomsSource)).toBe(true);
    expect(importsSlots(dataManagerSource)).toBe(true);
    // 간격 상수를 다시 정의하는 곳이 없다
    const redefinition = /\bconst\s+FLOOR_ITEM_SPREAD_PX\b/;
    expect(redefinition.test(lootSlotsSource)).toBe(true);
    expect(redefinition.test(roomsSource)).toBe(false);
    expect(redefinition.test(dataManagerSource)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 지원 범위
// ---------------------------------------------------------------------------

describe('dungeon.loot.rollsPerRoom — 방 범위 안에 놓이는 자리까지만 받는다', () => {
  it('동봉 JSON 은 통과하고, 동봉 수치의 허용 최댓값은 11 이다 (240 + 24 × 10 = 480 = 방 폭)', () => {
    expect(validateGameData(raw)).toEqual([]);
    expect(MAX_ROLLS).toBe(Math.floor((ROOM_W - BASE_X) / FLOOR_ITEM_SPREAD_PX) + 1);
    expect(MAX_ROLLS).toBe(11);
    expect(BUNDLED_ROLLS).toBeGreaterThanOrEqual(0);
    expect(BUNDLED_ROLLS).toBeLessThanOrEqual(MAX_ROLLS);
    // 마지막으로 받는 자리는 방 경계 위(안), 그다음 자리는 방 밖
    expect(insideRoom(floorItemSlotPx([BASE_X, BASE_Y], MAX_ROLLS - 1), ROOM_W, ROOM_H)).toBe(true);
    expect(insideRoom(floorItemSlotPx([BASE_X, BASE_Y], MAX_ROLLS), ROOM_W, ROOM_H)).toBe(false);
  });

  it.each([0, 1, 2, MAX_ROLLS - 1, MAX_ROLLS])('rollsPerRoom %d 은 받는다', (rolls) => {
    expect(validateGameData(withLoot({ rolls }))).toEqual([]);
    expect(validateGameData(withLoot({ rolls, dropChance: 1 }))).toEqual([]);
  });

  it('허용 최댓값 + 1 은 지원 범위·이유·받은 값을 적어 한 건으로 거부한다', () => {
    const rolls = MAX_ROLLS + 1;
    const problems = validateGameData(withLoot({ rolls }));
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, ROLLS_PATH);
    expect(problem).toContain(rangeFragment(MAX_ROLLS));
    expect(problem).toContain('지원하지 않는 값(현재 구현은 0~11 만 지원)');
    // 이유: 기준 자리·간격·방 범위와 처음으로 방 밖에 놓이는 순번
    expect(problem).toContain(`defaultFloorPositionPx([${BASE_X}, ${BASE_Y}])`);
    expect(problem).toContain(`${FLOOR_ITEM_SPREAD_PX}px`);
    expect(problem).toContain(`${MAX_ROLLS + 1}번째부터`);
    expect(problem).toContain(`방 범위(0..${ROOM_W}, 0..${ROOM_H})`);
    expect(problem.endsWith(`(받은 값: ${rolls})`), problem).toBe(true);
    // 문구 전체 (명세 §3.1 에 옮겨 적은 예와 같은 꼴)
    expect(problems).toEqual([
      `${ROLLS_PATH}: 지원하지 않는 값(현재 구현은 0~${MAX_ROLLS} 만 지원): 일반 방을 정리하면 무기가 최대 rollsPerRoom 개 떨어지고, ` +
        `떨어진 순서대로 defaultFloorPositionPx([${BASE_X}, ${BASE_Y}])에서 x 로 ${FLOOR_ITEM_SPREAD_PX}px 씩 벌려 놓는다 — ` +
        `${MAX_ROLLS + 1}번째부터는 방 범위(0..${ROOM_W}, 0..${ROOM_H}) 밖에 놓인다 (받은 값: ${rolls})`,
    ]);
    expect(() => new DataManager(withLoot({ rolls }))).toThrow(DataError);
  });

  it('1e9 · 2^53 − 1 · 2^53 · 1e21 도 같은 문구 한 건으로 바로 거부한다 (자리마다 반복하지 않는다)', () => {
    const hugeCounts = [1e9, Number.MAX_SAFE_INTEGER, 2 ** 53, 1e21, Number.MAX_VALUE];
    const startedAt = performance.now();
    for (const rolls of hugeCounts) {
      expect(Number.isInteger(rolls), String(rolls)).toBe(true);
      const problems = validateGameData(withLoot({ rolls }));
      expect(problems, String(rolls)).toHaveLength(1);
      const [problem] = problemsAt(problems, ROLLS_PATH);
      expect(problem, String(rolls)).toContain(rangeFragment(MAX_ROLLS));
      expect(problem.endsWith(`(받은 값: ${String(rolls)})`), problem).toBe(true);
    }
    // 자리 수만큼 도는 구현이면 1e9 에서 이미 몇 초가 걸리고 2^53 − 1 에서는 끝나지 않는다
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });

  it('정수가 아니거나 음수거나 숫자가 아닌 값은 종전 구조 문구 한 건으로만 거부한다 (자리 규칙이 덧붙이지 않는다)', () => {
    const cases: ReadonlyArray<{ value: unknown; expected: string }> = [
      { value: 3.5, expected: '정수여야 합니다 (받은 값: 3.5)' },
      { value: MAX_ROLLS + 0.5, expected: `정수여야 합니다 (받은 값: ${MAX_ROLLS + 0.5})` },
      { value: 1e9 + 0.5, expected: '정수여야 합니다 (받은 값: 1000000000.5)' },
      { value: -1, expected: '0 이상이어야 합니다 (받은 값: -1)' },
      { value: -1e9, expected: '0 이상이어야 합니다 (받은 값: -1000000000)' },
      { value: '3', expected: '유한한 숫자여야 합니다 (받은 값: "3")' },
      { value: null, expected: '유한한 숫자여야 합니다 (받은 값: null)' },
      { value: Number.POSITIVE_INFINITY, expected: '유한한 숫자여야 합니다 (받은 값: Infinity)' },
    ];
    for (const { value, expected } of cases) {
      expect(validateGameData(withLoot({ rolls: value })), String(value)).toEqual([`${ROLLS_PATH}: ${expected}`]);
    }
  });

  it('드롭 확률과 무관하게 적용한다 — 추첨은 확률이 0 이어도 rollsPerRoom 번 돈다', () => {
    expect(validateGameData(withLoot({ rolls: MAX_ROLLS, dropChance: 0 }))).toEqual([]);
    for (const dropChance of [0, raw.dungeon.loot.normalDropChance, 1]) {
      const problems = validateGameData(withLoot({ rolls: MAX_ROLLS + 1, dropChance }));
      expect(problems, String(dropChance)).toHaveLength(1);
      expect(problemsAt(problems, ROLLS_PATH)[0], String(dropChance)).toContain(rangeFragment(MAX_ROLLS));
    }
  });
});

describe('dungeon.loot.rollsPerRoom — 경계는 기준 자리와 방 폭을 따라 움직인다', () => {
  /** 동봉 좌표(문·적 슬롯·보스 등)가 모두 들어가는 가장 좁은 방 폭보다 조금 넓은 폭 */
  const NARROW_ROOM_W = ROOM_W - 10;
  const WIDE_ROOM_W = ROOM_W + FLOOR_ITEM_SPREAD_PX * 5;

  interface BoundaryCase {
    readonly label: string;
    readonly baseX: number;
    readonly roomW: number;
  }

  const BOUNDARY_CASES: readonly BoundaryCase[] = [
    { label: '동봉 수치', baseX: BASE_X, roomW: ROOM_W },
    { label: '기준 자리가 왼쪽 벽', baseX: 0, roomW: ROOM_W },
    { label: '기준 자리가 오른쪽 벽 (0번 자리 하나뿐)', baseX: ROOM_W, roomW: ROOM_W },
    { label: '기준 자리가 오른쪽 벽에서 한 칸', baseX: ROOM_W - FLOOR_ITEM_SPREAD_PX, roomW: ROOM_W },
    { label: '기준 자리가 오른쪽 벽에서 한 칸보다 1px 가까움', baseX: ROOM_W - FLOOR_ITEM_SPREAD_PX + 1, roomW: ROOM_W },
    { label: '기준 자리를 한 칸 왼쪽으로', baseX: BASE_X - FLOOR_ITEM_SPREAD_PX, roomW: ROOM_W },
    { label: '기준 자리를 1px 오른쪽으로', baseX: BASE_X + 1, roomW: ROOM_W },
    { label: '소수 기준 자리', baseX: BASE_X + 0.5, roomW: ROOM_W },
    { label: '소수 기준 자리 (0.1)', baseX: 0.1, roomW: ROOM_W },
    { label: '방 폭을 다섯 칸 넓힘', baseX: BASE_X, roomW: WIDE_ROOM_W },
    { label: '방 폭을 10px 좁힘', baseX: BASE_X, roomW: NARROW_ROOM_W },
    { label: '방 폭을 1px 좁힘', baseX: BASE_X, roomW: ROOM_W - 1 },
  ];

  it('전제: 방 폭을 바꾼 사본에서도 다른 좌표는 모두 방 범위 안이다', () => {
    for (const roomW of [NARROW_ROOM_W, WIDE_ROOM_W, ROOM_W - 1]) expect(validateGameData(withLoot({ roomW }))).toEqual([]);
  });

  it.each(BOUNDARY_CASES)('$label (기준 x $baseX, 방 폭 $roomW): 방 안에 놓이는 자리 수까지 받고 하나 더 많으면 거부한다', ({ baseX, roomW }) => {
    const base: Px2 = [baseX, BASE_Y];
    const max = slotsInRoom(base, roomW, ROOM_H);
    expect(max).toBeGreaterThanOrEqual(1);
    expect(validateGameData(withLoot({ base, roomW, rolls: max }))).toEqual([]);

    const problems = validateGameData(withLoot({ base, roomW, rolls: max + 1 }));
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, ROLLS_PATH);
    expect(problem).toContain(rangeFragment(max));
    expect(problem).toContain(`defaultFloorPositionPx([${baseX}, ${BASE_Y}])`);
    expect(problem).toContain(`방 범위(0..${roomW}, 0..${ROOM_H})`);
    expect(problem.endsWith(`(받은 값: ${max + 1})`), problem).toBe(true);
  });

  it('경계가 실제로 움직인다 — 대표 경우의 허용 최댓값', () => {
    const maxFor = (baseX: number, roomW: number): number => slotsInRoom([baseX, BASE_Y], roomW, ROOM_H);
    expect(maxFor(0, ROOM_W)).toBe(ROOM_W / FLOOR_ITEM_SPREAD_PX + 1);
    expect(maxFor(ROOM_W, ROOM_W)).toBe(1);
    expect(maxFor(ROOM_W - FLOOR_ITEM_SPREAD_PX, ROOM_W)).toBe(2);
    expect(maxFor(ROOM_W - FLOOR_ITEM_SPREAD_PX + 1, ROOM_W)).toBe(1);
    expect(maxFor(BASE_X - FLOOR_ITEM_SPREAD_PX, ROOM_W)).toBe(MAX_ROLLS + 1);
    expect(maxFor(BASE_X + 1, ROOM_W)).toBe(MAX_ROLLS - 1);
    expect(maxFor(BASE_X, WIDE_ROOM_W)).toBe(MAX_ROLLS + 5);
    expect(maxFor(BASE_X, ROOM_W - 1)).toBe(MAX_ROLLS - 1);
  });

  it('남은 폭 ÷ 간격 어림이 한 칸 어긋나는 기준 자리에서도 시뮬레이션의 계산을 따른다', () => {
    // 기준 x 가 240 보다 아주 조금 크면 어림은 한 칸 적게 나오지만, 시뮬레이션이 계산하는 11번째 자리는 정확히 방 폭이다
    const baseX = BASE_X + 2 ** -45;
    expect(baseX).toBeGreaterThan(BASE_X);
    expect(Math.floor((ROOM_W - baseX) / FLOOR_ITEM_SPREAD_PX) + 1).toBe(MAX_ROLLS - 1);
    expect(floorItemSlotPx([baseX, BASE_Y], MAX_ROLLS - 1)[0]).toBe(ROOM_W);
    expect(slotsInRoom([baseX, BASE_Y], ROOM_W, ROOM_H)).toBe(MAX_ROLLS);

    expect(validateGameData(withLoot({ base: [baseX, BASE_Y], rolls: MAX_ROLLS }))).toEqual([]);
    const problems = validateGameData(withLoot({ base: [baseX, BASE_Y], rolls: MAX_ROLLS + 1 }));
    expect(problems).toHaveLength(1);
    expect(problemsAt(problems, ROLLS_PATH)[0]).toContain(rangeFragment(MAX_ROLLS));
  });
});

describe('dungeon.loot.rollsPerRoom — 한 원인당 문제 한 건', () => {
  it('기준 자리가 방 밖이면 이 규칙은 침묵한다 — 좌표 문제 한 건만 나온다', () => {
    const outside: ReadonlyArray<Px2> = [
      [ROOM_W + 1, BASE_Y],
      [-1, BASE_Y],
      [BASE_X, ROOM_H + 1],
      [BASE_X, -1],
    ];
    for (const base of outside) {
      for (const rolls of [BUNDLED_ROLLS, MAX_ROLLS + 1, 1e9]) {
        expect(validateGameData(withLoot({ base, rolls })), `${base.join(',')} × ${rolls}`).toEqual([
          `${BASE_PATH}: 방 범위(0..${ROOM_W}, 0..${ROOM_H}) 밖의 좌표입니다 (받은 값: [${base[0]}, ${base[1]}])`,
        ]);
      }
    }
  });

  it('방 크기나 기준 자리가 구조 검사를 통과하지 못하면 이 규칙은 침묵한다', () => {
    const broken: ReadonlyArray<{ label: string; patch: LootPatch; path: string }> = [
      { label: '방 폭이 정수가 아님', patch: { roomW: ROOM_W - 0.5 }, path: `${ROOM_SIZE_PATH}[0]` },
      { label: '방 폭이 0', patch: { roomW: 0 }, path: `${ROOM_SIZE_PATH}[0]` },
      { label: '방 폭이 숫자가 아님', patch: { roomW: '480' }, path: `${ROOM_SIZE_PATH}[0]` },
      { label: '기준 자리가 숫자 하나', patch: { base: [BASE_X] }, path: BASE_PATH },
      { label: '기준 자리 x 가 문자열', patch: { base: ['240', BASE_Y] }, path: `${BASE_PATH}[0]` },
      { label: '기준 자리가 없음', patch: { base: null }, path: BASE_PATH },
    ];
    for (const { label, patch, path } of broken) {
      for (const rolls of [MAX_ROLLS, MAX_ROLLS + 1, 1e9]) {
        const problems = validateGameData(withLoot({ ...patch, rolls }));
        expect(problemsAt(problems, path).length, `${label}: ${problems.join(' / ')}`).toBeGreaterThan(0);
        expect(problemsAt(problems, ROLLS_PATH), `${label} × ${rolls}`).toEqual([]);
        expect(problems.filter((problem) => problem.includes('검증 중 예외')), label).toEqual([]);
      }
    }
  });

  it('dungeon.loot 가 통째로 망가져도 예외 없이 구조 문제만 보고한다', () => {
    for (const loot of [null, [], 'loot', 7]) {
      const data = cloneRaw();
      Reflect.set(data.dungeon, 'loot', loot);
      const problems = validateGameData(data);
      expect(problemsAt(problems, 'dungeon.loot'), String(loot)).toHaveLength(1);
      expect(problemsAt(problems, ROLLS_PATH), String(loot)).toEqual([]);
      expect(problems.filter((problem) => problem.includes('검증 중 예외')), String(loot)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// 강화 적용 사본
// ---------------------------------------------------------------------------

describe('dungeon.loot.rollsPerRoom — 강화 적용 사본에도 적용한다', () => {
  const UPGRADE_ID = 'test_loot_slots';

  /** 동봉 업그레이드를 본떠 target·perLevel 만 바꾼 1레벨 업그레이드를 더한다 (saveDefault 키 집합 규칙에 맞춘다) */
  function addUpgrade(data: RawData, target: string, perLevel: number): string {
    const template: RawUpgrade = structuredClone(raw.upgrades[0]);
    const maxLevel = 1;
    data.upgrades.push({ ...template, id: UPGRADE_ID, target, perLevel, maxLevel, costs: template.costs.slice(0, maxLevel) });
    Reflect.set(data.hub.economy.saveDefault, UPGRADE_ID, data.hub.economy.shop.levelStart);
    return `upgrades[${data.upgrades.length - 1}:${UPGRADE_ID}] Lv ${maxLevel} 적용 후`;
  }

  it('rollsPerRoom 을 올리는 강화: 허용 최댓값까지는 통과하고 넘기면 그 레벨에서 거부한다', () => {
    const room = MAX_ROLLS - BUNDLED_ROLLS;
    expect(room).toBeGreaterThan(0);

    const fits = cloneRaw();
    addUpgrade(fits, ROLLS_PATH, room);
    expect(validateGameData(fits)).toEqual([]);

    const over = cloneRaw();
    const label = addUpgrade(over, ROLLS_PATH, room + 1);
    const problems = validateGameData(over);
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, `${label} ${ROLLS_PATH}`);
    expect(problem).toContain(rangeFragment(MAX_ROLLS));
    expect(problem.endsWith(`(받은 값: ${MAX_ROLLS + 1})`), problem).toBe(true);
  });

  it('기준 자리를 오른쪽으로 옮기는 강화: 마지막 자리가 방 밖으로 나가면 거부한다', () => {
    const shift = 1;
    const shiftedMax = slotsInRoom([BASE_X + shift, BASE_Y], ROOM_W, ROOM_H);
    expect(shiftedMax).toBeLessThan(MAX_ROLLS);

    const fits = withLoot({ rolls: shiftedMax });
    addUpgrade(fits, `${BASE_PATH}.0`, shift);
    expect(validateGameData(fits)).toEqual([]);

    const over = withLoot({ rolls: MAX_ROLLS });
    const label = addUpgrade(over, `${BASE_PATH}.0`, shift);
    const problems = validateGameData(over);
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, `${label} ${ROLLS_PATH}`);
    expect(problem).toContain(rangeFragment(shiftedMax));
    expect(problem).toContain(`defaultFloorPositionPx([${BASE_X + shift}, ${BASE_Y}])`);
    expect(problem.endsWith(`(받은 값: ${MAX_ROLLS})`), problem).toBe(true);
  });

  it('방 폭을 줄이는 강화: 마지막 자리가 방 밖으로 나가면 거부한다', () => {
    const shrink = -1;
    const shrunkMax = slotsInRoom([BASE_X, BASE_Y], ROOM_W + shrink, ROOM_H);
    expect(shrunkMax).toBeLessThan(MAX_ROLLS);

    const fits = withLoot({ rolls: shrunkMax });
    addUpgrade(fits, `${ROOM_SIZE_PATH}.0`, shrink);
    expect(validateGameData(fits)).toEqual([]);

    const over = withLoot({ rolls: MAX_ROLLS });
    const label = addUpgrade(over, `${ROOM_SIZE_PATH}.0`, shrink);
    const problems = validateGameData(over);
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, `${label} ${ROLLS_PATH}`);
    expect(problem).toContain(rangeFragment(shrunkMax));
    expect(problem).toContain(`방 범위(0..${ROOM_W + shrink}, 0..${ROOM_H})`);
  });
});

// ---------------------------------------------------------------------------
// 소비자와 같은 기준: 실제 런의 드롭 좌표
// ---------------------------------------------------------------------------

/** 한 런 진행의 안전장치 — 방마다 처치 1틱 + 문 이동 몇 틱이면 충분하다 */
const RUN_STEP_GUARD = 400;
const RUN_SEEDS = [1, 2, 3, 4242];

interface Drop {
  readonly roomIndex: number;
  readonly source: 'normal' | 'treasure';
  readonly at: Px2;
}

/** 방마다 디버그 처치(killAllEnemies)와 문 앞 이동으로 보스 방까지 진행하며 바닥 드롭을 모은다 */
function collectDrops(data: GameData, seed: number): { sim: RunSimulation; drops: Drop[] } {
  const sim = new RunSimulation({ data, characterId: data.hub.selectableIds[0], seed });
  const drops: Drop[] = [];
  const step = (interact: boolean): void => {
    for (const event of sim.step(makeInput({ interactPressed: interact }))) {
      if (event.type === 'lootDropped') drops.push({ roomIndex: sim.roomIndex, source: event.source, at: [event.x, event.y] });
    }
  };
  step(false);
  for (let guard = 0; guard < RUN_STEP_GUARD && sim.outcome === null && sim.room.plan.kind !== 'boss'; guard++) {
    if (sim.room.phase === 'combat') {
      sim.queueDebug({ type: 'killAllEnemies' });
      step(false);
      continue;
    }
    const exit = sim.room.plan.exit;
    if (exit === null) break;
    sim.queueDebug({ type: 'teleportPlayer', x: exit.doorPx[0], y: exit.doorPx[1] });
    step(true);
  }
  return { sim, drops };
}

describe('소비자와 같은 기준 — 실제 런에서 떨어진 무기의 좌표', () => {
  /** 추첨마다 반드시 떨어지는 사본 (드롭 확률 1, 풀은 동봉 그대로 — 중복 허용이라 비지 않는다) */
  function alwaysDrop(patch: LootPatch): RawData {
    expect(raw.dungeon.loot.allowDuplicates).toBe(true);
    expect(raw.dungeon.loot.normalPool.length).toBeGreaterThan(0);
    return withLoot({ ...patch, dropChance: 1 });
  }

  /** 순번 0..count − 1 의 자리 (공용 함수) */
  function slots(base: Readonly<Px2>, count: number): Px2[] {
    return Array.from({ length: count }, (_, order) => floorItemSlotPx(base, order));
  }

  const EDGE_BASE: Px2 = [BASE_X + 2 ** -45, BASE_Y];
  const ACCEPTED: ReadonlyArray<{ label: string; base: Px2 }> = [
    { label: '동봉 기준 자리', base: [BASE_X, BASE_Y] },
    { label: '어림이 한 칸 어긋나는 기준 자리', base: EDGE_BASE },
    { label: '왼쪽 벽의 기준 자리', base: [0, BASE_Y] },
  ];

  it.each(ACCEPTED)('$label, 허용 최댓값 + 드롭 확률 1: 일반 방마다 최댓값만큼 떨어지고 모든 좌표가 공용 함수 결과와 같으며 방 범위 안이다', ({ base }) => {
    const max = slotsInRoom(base, ROOM_W, ROOM_H);
    const data = alwaysDrop({ base, rolls: max });
    expect(validateGameData(data)).toEqual([]);
    const manager = new DataManager(data);
    const expected = slots(base, max);
    for (const point of expected) expect(insideRoom(point, ROOM_W, ROOM_H), point.join(',')).toBe(true);

    for (const seed of RUN_SEEDS) {
      const { sim, drops } = collectDrops(manager.createRunCopy(), seed);
      expect(sim.room.plan.kind, `seed ${seed}`).toBe('boss');
      const normalRooms = sim.plan.rooms.flatMap((room, index) => (room.kind === 'normal' ? [index] : []));
      expect(normalRooms.length, `seed ${seed}`).toBeGreaterThan(0);
      for (const roomIndex of normalRooms) {
        const points = drops.filter((drop) => drop.roomIndex === roomIndex && drop.source === 'normal').map((drop) => drop.at);
        expect(points, `seed ${seed} 방 ${roomIndex}`).toEqual(expected);
      }
      // 보물 방은 0번 자리 하나
      for (const drop of drops.filter((entry) => entry.source === 'treasure')) expect(drop.at).toEqual(expected[0]);
      // 떨어진 무기는 하나도 빠짐없이 방 범위 안이다
      expect(drops.length, `seed ${seed}`).toBeGreaterThanOrEqual(normalRooms.length * max);
      for (const drop of drops) expect(insideRoom(drop.at, ROOM_W, ROOM_H), `seed ${seed} ${drop.at.join(',')}`).toBe(true);
    }
  });

  it('경계가 느슨하지 않다 — 허용 최댓값 + 1 을 검증 없이 돌리면 마지막 무기가 방 밖에 놓인다 (검증기가 막는 바로 그 경우)', () => {
    const rolls = MAX_ROLLS + 1;
    const data = alwaysDrop({ rolls });
    expect(problemsAt(validateGameData(data), ROLLS_PATH)).toHaveLength(1);

    // 부팅 검증을 거치지 않은 런 사본 (DataManager 는 이 데이터를 거부한다)
    const { sim, drops } = collectDrops(structuredClone(data) as unknown as GameData, RUN_SEEDS[0]);
    const firstNormal = sim.plan.rooms.findIndex((room) => room.kind === 'normal');
    const points = drops.filter((drop) => drop.roomIndex === firstNormal && drop.source === 'normal').map((drop) => drop.at);
    expect(points).toEqual(slots([BASE_X, BASE_Y], rolls));
    expect(points.filter((point) => !insideRoom(point, ROOM_W, ROOM_H))).toEqual([floorItemSlotPx([BASE_X, BASE_Y], MAX_ROLLS)]);
  });

  it('동봉 데이터의 런: 떨어진 무기는 모두 기준 자리(0번 자리)에 놓인다', () => {
    expect(BUNDLED_ROLLS).toBe(1);
    const manager = new DataManager(raw);
    let dropCount = 0;
    for (let seed = 0; seed < 40; seed++) {
      const { drops } = collectDrops(manager.createRunCopy(), seed);
      dropCount += drops.length;
      for (const drop of drops) expect(drop.at, `seed ${seed}`).toEqual([BASE_X, BASE_Y]);
    }
    expect(dropCount).toBeGreaterThan(0);
  });
});
