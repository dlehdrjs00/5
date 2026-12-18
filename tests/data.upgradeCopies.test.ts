/**
 * 강화 적용 사본 검사와 설명용 사본(weapons[].fireRate).
 * - fireRate 는 intervalMs 의 설명용 사본(초당 공격 수)이라 1000 / intervalMs 와 맞는지는 원본에서만 본다.
 * - 업그레이드(mode add)는 실제 값(intervalMs)만 바꾸고 fireRate 는 그대로 두므로, 공격 간격 강화가 있는 데이터도 통과해야 한다.
 * - 강화 사본의 나머지 검사(예: intervalMs > 0)는 그대로 적용되어, 공격 간격을 0 이하로 만드는 강화는 거부된다.
 * 기대값(레벨·경로·남는 간격)은 동봉 JSON 에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataError, DataManager, validateGameData } from '../src/systems/DataManager';
import { buildRunData } from '../src/systems/UpgradeApplier';

type RawData = typeof raw;
type RawUpgrade = RawData['upgrades'][number];

/** 공격 간격 강화 한 레벨의 변화량(ms)과 최대 레벨 — 팀 검토에서 재현에 쓴 값 */
const QUICK_HANDS_PER_LEVEL = -20;
const QUICK_HANDS_MAX_LEVEL = 2;
/** 무기 하나(weapons.0)만 빠르게 하는 강화 */
const SINGLE_WEAPON_INDEX = 0;
const SINGLE_WEAPON_PER_LEVEL = -100;
const SINGLE_WEAPON_MAX_LEVEL = 2;

function cloneRaw(): RawData {
  return structuredClone(raw);
}

/** 동봉 업그레이드를 본떠 target·perLevel·maxLevel 만 바꾼 업그레이드 (costs 는 maxLevel 개) */
function upgradeLike(id: string, target: string, perLevel: number, maxLevel: number): RawUpgrade {
  const template = structuredClone(raw.upgrades[0]);
  expect(template.costs.length).toBeGreaterThanOrEqual(maxLevel);
  return { ...template, id, target, perLevel, maxLevel, costs: template.costs.slice(0, maxLevel) };
}

/** 업그레이드를 추가하고 saveDefault 키 집합 규칙(통화 + 모든 업그레이드 id, 값 = shop.levelStart)에 맞춘다 */
function addUpgrade(data: RawData, upgrade: RawUpgrade): number {
  data.upgrades.push(upgrade);
  Reflect.set(data.hub.economy.saveDefault, upgrade.id, data.hub.economy.shop.levelStart);
  return data.upgrades.length - 1;
}

/** DataManager 문제 경로 표기 (배열 원소에 id 가 있으면 [i:id]) */
function itemPath(section: string, index: number, id: string): string {
  return `${section}[${index}:${id}]`;
}

/** base + perLevel × level 이 0 이하가 되는 첫 레벨 (1..maxLevel, 없으면 0) */
function firstNonPositiveLevel(base: number, perLevel: number, maxLevel: number): number {
  for (let level = 1; level <= maxLevel; level++) {
    if (!(base + perLevel * level > 0)) return level;
  }
  return 0;
}

/** 공격 간격 강화 두 개(모든 무기 −20ms × 2, weapons.0 −100ms × 2)를 더한 데이터 */
function withIntervalUpgrades(): { data: RawData; allIndex: number; singleIndex: number } {
  const data = cloneRaw();
  const allIndex = addUpgrade(data, upgradeLike('test_quick_hands', 'weapons.*.intervalMs', QUICK_HANDS_PER_LEVEL, QUICK_HANDS_MAX_LEVEL));
  const singleIndex = addUpgrade(
    data,
    upgradeLike('test_parasol_rhythm', `weapons.${SINGLE_WEAPON_INDEX}.intervalMs`, SINGLE_WEAPON_PER_LEVEL, SINGLE_WEAPON_MAX_LEVEL),
  );
  return { data, allIndex, singleIndex };
}

describe('강화 적용 사본 — 공격 간격(intervalMs) 강화와 설명용 fireRate', () => {
  it('공격 간격 강화(weapons.*.intervalMs)와 무기 하나의 공격 간격 강화를 더한 데이터는 통과한다', () => {
    // 전제: 두 강화를 모두 최대 레벨로 적용해도 모든 무기의 간격이 0 보다 크다
    for (const [index, weapon] of raw.weapons.entries()) {
      const single = index === SINGLE_WEAPON_INDEX ? SINGLE_WEAPON_PER_LEVEL * SINGLE_WEAPON_MAX_LEVEL : 0;
      expect(weapon.intervalMs + QUICK_HANDS_PER_LEVEL * QUICK_HANDS_MAX_LEVEL + single).toBeGreaterThan(0);
    }
    const { data } = withIntervalUpgrades();
    expect(validateGameData(data)).toEqual([]);
    expect(() => new DataManager(data)).not.toThrow();
  });

  it('강화 사본의 공격 간격은 바뀌고 fireRate 는 원본 값 그대로다 (fireRate 는 설명용 사본 — 강화가 반영되지 않는다)', () => {
    const { data, allIndex, singleIndex } = withIntervalUpgrades();
    const manager = new DataManager(data);
    const levels: Record<string, number> = {
      [data.upgrades[allIndex].id]: QUICK_HANDS_MAX_LEVEL,
      [data.upgrades[singleIndex].id]: SINGLE_WEAPON_MAX_LEVEL,
    };
    const run = buildRunData(manager.data, levels);
    for (const [index, weapon] of raw.weapons.entries()) {
      const single = index === SINGLE_WEAPON_INDEX ? SINGLE_WEAPON_PER_LEVEL * SINGLE_WEAPON_MAX_LEVEL : 0;
      expect(run.weapons[index].intervalMs).toBe(weapon.intervalMs + QUICK_HANDS_PER_LEVEL * QUICK_HANDS_MAX_LEVEL + single);
      expect(run.weapons[index].fireRate).toBe(weapon.fireRate);
    }
  });

  it('강화 사본에서도 intervalMs 는 0 보다 커야 한다 — 처음 어긋나는 레벨과 무기 경로로 보고하고 fireRate 는 보고하지 않는다', () => {
    // 가장 짧은 간격의 무기가 maxLevel 에서 정확히 0 이 되는 변화량
    const maxLevel = 2;
    const shortest = Math.min(...raw.weapons.map((weapon) => weapon.intervalMs));
    const perLevel = -shortest / maxLevel;
    const failures = raw.weapons
      .map((weapon, index) => ({ index, id: weapon.id, level: firstNonPositiveLevel(weapon.intervalMs, perLevel, maxLevel) }))
      .filter((failure) => failure.level > 0);
    expect(failures.length).toBeGreaterThan(0);
    const firstLevel = Math.min(...failures.map((failure) => failure.level));

    const data = cloneRaw();
    const index = addUpgrade(data, upgradeLike('test_too_quick', 'weapons.*.intervalMs', perLevel, maxLevel));
    const label = `${itemPath('upgrades', index, 'test_too_quick')} Lv ${firstLevel} 적용 후`;
    const problems = validateGameData(data);
    for (const failure of failures.filter((entry) => entry.level === firstLevel)) {
      const intervalPath = `${label} ${itemPath('weapons', failure.index, failure.id)}.intervalMs`;
      expect(
        problems.some((problem) => problem.startsWith(intervalPath) && problem.includes('0보다 커야')),
        `"${intervalPath}" 문제가 없습니다:\n${problems.join('\n')}`,
      ).toBe(true);
    }
    expect(problems.filter((problem) => problem.includes('.fireRate'))).toEqual([]);
    expect(() => new DataManager(data)).toThrow(DataError);
  });

  it('원본의 fireRate 불일치는 공격 간격 강화가 있어도 그대로 거부한다', () => {
    const ranged = raw.weapons.findIndex((weapon) => weapon.category === 'ranged');
    expect(ranged).toBeGreaterThanOrEqual(0);
    const firePath = `${itemPath('weapons', ranged, raw.weapons[ranged].id)}.fireRate`;

    const stale = withIntervalUpgrades().data;
    stale.weapons[ranged].fireRate += 0.5;
    const staleProblems = validateGameData(stale);
    expect(staleProblems.some((problem) => problem.startsWith(firePath) && problem.includes('intervalMs'))).toBe(true);
    // 원본 검사에서 걸렸으므로 강화 적용 사본 검사는 하지 않는다
    expect(staleProblems.filter((problem) => problem.startsWith('upgrades['))).toEqual([]);

    // 원본의 intervalMs 만 바꾸고 fireRate 를 고치지 않아도 거부한다
    const moved = withIntervalUpgrades().data;
    moved.weapons[ranged].intervalMs += 100;
    const movedProblems = validateGameData(moved);
    expect(movedProblems.some((problem) => problem.startsWith(firePath) && problem.includes(`intervalMs(${moved.weapons[ranged].intervalMs})`))).toBe(
      true,
    );
  });
});
