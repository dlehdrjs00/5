/**
 * dungeon.normalCountOptions 의 지원 범위 — 값마다 0..MAX_NORMAL_ROOMS 정수.
 * - 상한은 게임 수치가 아니라 HUD 상단 바(방마다 진행 핍 하나 + 보스 방의 보스 HP 바)가 감당하는 구현 지원 범위다.
 * - 1e9(런 시작이 멈추는 방 수), 2^53·1e21(Number.isInteger 로는 정수지만 안전 정수가 아닌 값)도 같은 규칙 한 건으로 거부한다.
 * - 0 은 받는다: 일반 방 없이 시작 → 보물 → 보스로 이어지는 런이 계획되고 끝까지 진행된다.
 * 경계값은 내보낸 상수(MAX_NORMAL_ROOMS)와 명시적인 수(10·11)를 함께 단언한다 — 상한을 바꾸면 이 테스트가 알아챈다.
 * 상한의 근거로 쓴 HUD 치수는 src/ui/ui.css 와 src/config/layout.ts 에서 읽어 다시 계산한다.
 */
import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/config/layout';
import raw from '../src/data/sunshower_mvp.json';
import { buildRoomPips } from '../src/scenes/dungeonViewModel';
import { RunSimulation } from '../src/sim/RunSimulation';
import { makeInput } from '../src/sim/testSupport';
import { DataManager, MAX_NORMAL_ROOMS, validateGameData } from '../src/systems/DataManager';
import type { GameData } from '../src/types/gameData';

type RawData = typeof raw;

const OPTIONS_PATH = 'dungeon.normalCountOptions';
const BUNDLED_COUNTS: readonly number[] = raw.dungeon.normalCountOptions;
/** dungeon.order 에서 일반 방이 아닌 방(시작·보물·보스) — 일반 방 수와 관계없이 늘 있는 방 */
const FIXED_ROOM_KINDS = raw.dungeon.order.filter((token) => token !== 'normalUntilTreasure' && token !== 'remainingNormals');

function cloneRaw(): RawData {
  return structuredClone(raw);
}

/** normalCountOptions 를 바꾼 사본 (가중치는 개수만 맞춰 모두 같은 확률로 둔다) */
function withCounts(counts: readonly unknown[]): RawData {
  const data = cloneRaw();
  Reflect.set(data.dungeon, 'normalCountOptions', [...counts]);
  data.dungeon.normalCountWeights = counts.map(() => 1);
  return data;
}

/** 정확히 그 경로에 붙은 문제 ("경로: 설명") */
function problemsAt(problems: readonly string[], path: string): string[] {
  return problems.filter((problem) => problem.startsWith(`${path}: `));
}

/** 지원 범위 문구 — 내보낸 상수로 만든다 */
const RANGE_FRAGMENT = `지원하지 않는 값(현재 구현은 0~${MAX_NORMAL_ROOMS} 만 지원)`;

describe('dungeon.normalCountOptions — 지원 범위 0..MAX_NORMAL_ROOMS', () => {
  it('상한은 10 이다 — [10] 은 받고 [11] 은 거부한다', () => {
    expect(MAX_NORMAL_ROOMS).toBe(10);
    expect(RANGE_FRAGMENT).toBe('지원하지 않는 값(현재 구현은 0~10 만 지원)');
    expect(validateGameData(withCounts([10]))).toEqual([]);
    expect(problemsAt(validateGameData(withCounts([11])), `${OPTIONS_PATH}[0]`)).toHaveLength(1);
  });

  it('동봉 JSON 은 통과하고 모든 값이 범위 안이다', () => {
    expect(validateGameData(raw)).toEqual([]);
    expect(BUNDLED_COUNTS.length).toBeGreaterThan(0);
    for (const count of BUNDLED_COUNTS) {
      expect(Number.isInteger(count) && count >= 0 && count <= MAX_NORMAL_ROOMS, `${count}`).toBe(true);
    }
  });

  it.each([0, 1, MAX_NORMAL_ROOMS])('[%d] 은 받는다', (count) => {
    expect(validateGameData(withCounts([count]))).toEqual([]);
  });

  it('[MAX_NORMAL_ROOMS + 1] 은 지원 범위와 이유를 적어 한 건으로 거부한다', () => {
    const count = MAX_NORMAL_ROOMS + 1;
    const problems = validateGameData(withCounts([count]));
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, `${OPTIONS_PATH}[0]`);
    expect(problem).toContain(RANGE_FRAGMENT);
    expect(problem).toContain('HUD');
    expect(problem.endsWith(`(받은 값: ${count})`), problem).toBe(true);
  });

  it.each([1e9, Number.MAX_SAFE_INTEGER, 2 ** 53, 1e21])(
    '[동봉 값, %d] 은 둘째 값 한 건으로 거부한다 (넘친 보상 누계 같은 따름 문제를 덧붙이지 않는다)',
    (count) => {
      const problems = validateGameData(withCounts([BUNDLED_COUNTS[0], count]));
      expect(problems).toHaveLength(1);
      const [problem] = problemsAt(problems, `${OPTIONS_PATH}[1]`);
      expect(problem).toContain(RANGE_FRAGMENT);
      expect(problem.endsWith(`(받은 값: ${String(count)})`), problem).toBe(true);
    },
  );

  it('정수가 아니거나 음수거나 숫자가 아닌 값은 종전 문구 한 건으로 거부한다', () => {
    const cases: ReadonlyArray<{ value: unknown; expected: string }> = [
      { value: 3.5, expected: '정수여야 합니다 (받은 값: 3.5)' },
      { value: -1, expected: '0 이상이어야 합니다 (받은 값: -1)' },
      { value: '3', expected: '유한한 숫자여야 합니다 (받은 값: "3")' },
    ];
    for (const { value, expected } of cases) {
      const problems = validateGameData(withCounts([value]));
      expect(problems, String(value)).toEqual([`${OPTIONS_PATH}[0]: ${expected}`]);
    }
  });

  it('강화로 일반 방 수가 상한을 넘는 사본도 거부한다', () => {
    /** normalCountOptions 의 모든 값을 perLevel 만큼 올리는 1레벨 업그레이드를 추가한다 (saveDefault 키 집합 규칙에 맞춘다) */
    function withRoomCountUpgrade(perLevel: number): { data: RawData; label: string } {
      const data = cloneRaw();
      const template = structuredClone(raw.upgrades[0]);
      const id = 'test_more_rooms';
      const maxLevel = 1;
      data.upgrades.push({ ...template, id, target: `${OPTIONS_PATH}.*`, perLevel, maxLevel, costs: template.costs.slice(0, maxLevel) });
      Reflect.set(data.hub.economy.saveDefault, id, data.hub.economy.shop.levelStart);
      return { data, label: `upgrades[${data.upgrades.length - 1}:${id}]` };
    }
    const largest = Math.max(...BUNDLED_COUNTS);
    const largestIndex = BUNDLED_COUNTS.indexOf(largest);
    const room = MAX_NORMAL_ROOMS - largest;
    expect(room).toBeGreaterThan(0);

    expect(validateGameData(withRoomCountUpgrade(room).data)).toEqual([]);

    const { data, label } = withRoomCountUpgrade(room + 1);
    const problems = validateGameData(data);
    const [problem] = problemsAt(problems, `${label} Lv 1 적용 후 ${OPTIONS_PATH}[${largestIndex}]`);
    expect(problem).toContain(RANGE_FRAGMENT);
    expect(problem.endsWith(`(받은 값: ${MAX_NORMAL_ROOMS + 1})`), problem).toBe(true);
    // 상한을 넘는 값마다 한 건 (가장 큰 동봉 값만 넘는다)
    expect(problems).toHaveLength(BUNDLED_COUNTS.filter((count) => count === largest).length);
  });
});

// ---------------------------------------------------------------------------
// 경계의 런: 일반 방 0개와 상한
// ---------------------------------------------------------------------------

/** 한 런 진행의 안전장치 — 방마다 처치 1틱 + 문 이동 1틱이면 충분하다 */
const RUN_STEP_GUARD = 200;
const RUN_SEEDS = [1, 2, 3];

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

describe('dungeon.normalCountOptions — 경계의 런', () => {
  it('[0]: 일반 방 없이 시작 → 보물 → 보스로 계획되고 끝까지 진행된다', () => {
    expect(FIXED_ROOM_KINDS).toEqual(['start', 'treasure', 'boss']);
    const manager = new DataManager(withCounts([0]));
    const reward = manager.data.hub.economy.reward;
    for (const seed of RUN_SEEDS) {
      const sim = runToClear(manager.createRunCopy(), seed);
      expect(sim.plan.normalCount, `seed ${seed}`).toBe(0);
      expect(sim.plan.rooms.map((room) => room.kind), `seed ${seed}`).toEqual(FIXED_ROOM_KINDS);
      expect(buildRoomPips(sim.plan, 0), `seed ${seed}`).toHaveLength(FIXED_ROOM_KINDS.length);
      expect(sim.outcome, `seed ${seed}`).toBe('clear');
      // 보상: 시작 + 보물 방 + 보스 방 정리 + 보스 처치 (일반 방 항은 없다)
      expect(sim.shardsEarned, `seed ${seed}`).toBe(reward.start + reward.treasure + reward.bossClear + reward.perKill);
    }
  });

  it('[MAX_NORMAL_ROOMS]: 일반 방 10개 + 시작·보물·보스 = 방 13개(핍 13개)로 계획되고 끝까지 진행된다', () => {
    const manager = new DataManager(withCounts([MAX_NORMAL_ROOMS]));
    for (const seed of RUN_SEEDS) {
      const sim = runToClear(manager.createRunCopy(), seed);
      const kinds = sim.plan.rooms.map((room) => room.kind);
      expect(sim.plan.normalCount, `seed ${seed}`).toBe(MAX_NORMAL_ROOMS);
      expect(kinds.filter((kind) => kind === 'normal'), `seed ${seed}`).toHaveLength(MAX_NORMAL_ROOMS);
      expect(kinds, `seed ${seed}`).toHaveLength(MAX_NORMAL_ROOMS + FIXED_ROOM_KINDS.length);
      expect(kinds, `seed ${seed}`).toHaveLength(13);
      expect(buildRoomPips(sim.plan, 0), `seed ${seed}`).toHaveLength(kinds.length);
      expect(sim.outcome, `seed ${seed}`).toBe('clear');
    }
  });
});

// ---------------------------------------------------------------------------
// 상한의 근거: HUD 상단 바 치수
// ---------------------------------------------------------------------------

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}

// vitest 는 *.css 모듈을 빈 문자열로 바꾸므로 원문은 node:fs 로 직접 읽는다 (지정자를 상수로 두고 동적 import — 테스트는 node 환경).
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;
const css = fs.readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 선택자가 정확히 selector 인 규칙에 한 번만 선언된 속성 값 (없거나 여러 번이면 실패) */
function cssValue(selector: string, property: string): string {
  const values: string[] = [];
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (rule[1] ?? '').split(',').map((part) => part.trim().replace(/\s+/g, ' '));
    if (!selectors.includes(selector)) continue;
    for (const declaration of (rule[2] ?? '').split(';')) {
      const colon = declaration.indexOf(':');
      if (colon >= 0 && declaration.slice(0, colon).trim() === property) values.push(declaration.slice(colon + 1).trim());
    }
  }
  if (values.length !== 1) throw new Error(`ui.css: ${selector} 의 ${property} 선언이 ${values.length}개입니다 (1개여야 합니다)`);
  return values[0];
}

function parsePx(value: string, what: string): number {
  const match = /^(\d+)px$/.exec(value);
  if (match === null) throw new Error(`ui.css: ${what} 가 px 값이 아닙니다 (${value})`);
  return Number(match[1]);
}

const cssPx = (selector: string, property: string): number => parsePx(cssValue(selector, property), `${selector} ${property}`);

/** padding 축약(위아래 좌우 | 위 좌우 아래)의 좌우 값 */
function horizontalPaddingPx(selector: string): number {
  const parts = cssValue(selector, 'padding').split(/\s+/);
  if (parts.length !== 2 && parts.length !== 3) throw new Error(`ui.css: ${selector} padding 이 예상한 축약 형식이 아닙니다`);
  return parts[1] === '0' ? 0 : parsePx(parts[1], `${selector} padding`);
}

/**
 * 동봉 데이터의 보스 바 머리줄에 필요한 폭 — 브라우저(1280×720)에서 잰 값이라 테스트에서 다시 계산할 수 없다.
 * 보스 이름 106px + 페이즈 칩 60px(2페이즈) + HP 글자 "600 / 600" 64px + 사이 간격 8px × 2.
 */
const MEASURED_BOSS_HEAD_PX = 246;

describe('MAX_NORMAL_ROOMS 의 근거 — HUD 상단 바 치수 (ui.css · layout.ts 로 다시 계산)', () => {
  const layout = computeLayout(new DataManager(raw).rules);
  const top = {
    inset: cssPx('.ss-hud__top', 'left'),
    gap: cssPx('.ss-hud__top', 'gap'),
    padding: horizontalPaddingPx('.ss-hud__top'),
  };
  /** 진행 영역 = 상단 바 안쪽 − 방 이름 블록 − 획득 조각 블록 − 블록 사이 간격 2곳 */
  const progressPx =
    layout.width - 2 * top.inset - 2 * top.padding - cssPx('.ss-hud__room', 'min-width') - cssPx('.ss-hud__earned', 'min-width') - 2 * top.gap;
  const pipPx = cssPx('.ss-pip', 'width');
  const bossPipPx = cssPx(".ss-pip[data-kind='boss']", 'width');
  /** 핍 줄 = 방마다 핍 하나(보스 핍만 더 넓다) + 이웃한 핍 사이 연결선 */
  const trackPx = (normalRooms: number, linkPx: number): number => {
    const rooms = normalRooms + FIXED_ROOM_KINDS.length;
    return pipPx * (rooms - 1) + bossPipPx + linkPx * (rooms - 1);
  };
  const linkPx = cssPx('.ss-pip-link', 'width');
  const bossLinkPx = cssPx('.ss-hud.has-boss .ss-pip-link', 'width');
  /** 보스 방: 핍 줄 옆 남는 폭이 보스 HP 바 */
  const bossBarPx = (normalRooms: number): number =>
    progressPx - cssPx('.ss-hud.has-boss .ss-hud__progress', 'gap') - trackPx(normalRooms, bossLinkPx);
  const bossHeadPx = (normalRooms: number): number => bossBarPx(normalRooms) - 2 * horizontalPaddingPx('.ss-boss');

  it('상단 바의 좌우 여백은 대칭이고 디자인 해상도는 1280 이다 (동봉 roomSizePx 기준)', () => {
    expect(cssPx('.ss-hud__top', 'right')).toBe(top.inset);
    expect(layout.width).toBe(1280);
  });

  it('상한에서 핍 줄은 진행 영역에 들어가고, 보스 바 머리줄은 동봉 데이터의 이름·페이즈·HP 글자를 담는다', () => {
    expect(trackPx(MAX_NORMAL_ROOMS, linkPx)).toBeLessThanOrEqual(progressPx);
    expect(bossHeadPx(MAX_NORMAL_ROOMS)).toBeGreaterThanOrEqual(MEASURED_BOSS_HEAD_PX);
  });

  it('DataManager 의 MAX_NORMAL_ROOMS 주석에 적은 치수와 같다 (달라지면 주석·상한을 다시 확인한다)', () => {
    expect({
      progress: progressPx,
      track: trackPx(MAX_NORMAL_ROOMS, linkPx),
      bossTrack: trackPx(MAX_NORMAL_ROOMS, bossLinkPx),
      bossBar: bossBarPx(MAX_NORMAL_ROOMS),
      bossHead: bossHeadPx(MAX_NORMAL_ROOMS),
    }).toEqual({ progress: 680, track: 460, bossTrack: 364, bossBar: 302, bossHead: 278 });
    // 상한 바로 위(11)는 여유가 4px 뿐이고, 12 부터는 머리줄이 모자란다
    expect(bossHeadPx(MAX_NORMAL_ROOMS + 1) - MEASURED_BOSS_HEAD_PX).toBe(4);
    expect(bossHeadPx(MAX_NORMAL_ROOMS + 2)).toBeLessThan(MEASURED_BOSS_HEAD_PX);
  });
});
