import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager } from '../src/systems/DataManager';
import {
  applyUpgrades,
  buildRunData,
  clampUpgradeLevel,
  resolvePath,
  upgradeBonusAt,
} from '../src/systems/UpgradeApplier';

const manager = new DataManager(raw);
const base = manager.data;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolvePath (dotPathWithArrayWildcard)', () => {
  it("'*' 는 배열의 모든 원소에 매칭되고 구체 경로를 돌려준다", () => {
    const matches = resolvePath(base, 'characters.*.stats.hp');
    expect(matches.map((match) => match.path)).toEqual(['characters.0.stats.hp', 'characters.1.stats.hp']);
    expect(matches.map((match) => match.value)).toEqual(base.characters.map((character) => character.stats.hp));
    for (const match of matches) {
      expect(match.key).toBe('hp');
      expect(Reflect.get(match.parent, match.key)).toBe(match.value);
    }
  });

  it("객체에 쓰인 '*' 는 모든 값에 매칭된다", () => {
    const tree = { slots: { a: { v: 1 }, b: { v: 2 }, c: { w: 3 } } };
    const matches = resolvePath(tree, 'slots.*.v');
    expect(matches.map((match) => [match.path, match.value])).toEqual([
      ['slots.a.v', 1],
      ['slots.b.v', 2],
    ]);
    const all = resolvePath(tree, 'slots.*');
    expect(all.map((match) => match.key)).toEqual(['a', 'b', 'c']);
  });

  it('숫자 세그먼트는 배열 인덱스로 해석한다', () => {
    const matches = resolvePath(base, 'characters.1.stats.mp');
    expect(matches).toHaveLength(1);
    expect(matches[0]?.value).toBe(base.characters[1].stats.mp);
    expect(matches[0]?.key).toBe('mp');
  });

  it('단일 경로는 1개 매칭, 부모에 쓰면 원본 트리가 바뀐다', () => {
    const tree = { meta: { rules: { damage: { shieldDelayMs: 3000 } } } };
    const [match] = resolvePath(tree, 'meta.rules.damage.shieldDelayMs');
    expect(match?.value).toBe(3000);
    if (match !== undefined) Reflect.set(match.parent, match.key, 1234);
    expect(tree.meta.rules.damage.shieldDelayMs).toBe(1234);
  });

  it('없는 경로는 빈 배열이다', () => {
    expect(resolvePath(base, 'characters.*.stats.luck')).toEqual([]);
    expect(resolvePath(base, 'nothing.here')).toEqual([]);
    expect(resolvePath(base, 'characters.9.stats.hp')).toEqual([]);
    expect(resolvePath(base, 'characters.01.stats.hp')).toEqual([]);
    expect(resolvePath(base, 'meta.id.*')).toEqual([]);
    expect(resolvePath(base, '')).toEqual([]);
    expect(resolvePath(base, 'meta..id')).toEqual([]);
    expect(resolvePath(null, 'a.b')).toEqual([]);
    expect(resolvePath({ a: 1 }, 'toString')).toEqual([]);
  });
});

describe('clampUpgradeLevel', () => {
  const dewTea = manager.getUpgrade('dew_tea');

  it('0..maxLevel 정수로 클램프한다', () => {
    expect(clampUpgradeLevel(dewTea, 3)).toBe(3);
    expect(clampUpgradeLevel(dewTea, 99)).toBe(dewTea.maxLevel);
    expect(clampUpgradeLevel(dewTea, -2)).toBe(0);
    expect(clampUpgradeLevel(dewTea, 2.7)).toBe(2);
    expect(clampUpgradeLevel(dewTea, Number.NaN)).toBe(0);
    expect(clampUpgradeLevel(dewTea, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('upgradeBonusAt 은 perLevel × 클램프된 레벨', () => {
    expect(upgradeBonusAt(dewTea, 2)).toBe(dewTea.perLevel * 2);
    expect(upgradeBonusAt(dewTea, 50)).toBe(dewTea.perLevel * dewTea.maxLevel);
  });
});

describe('applyUpgrades (mode: add, applyTo: freshRunCopy)', () => {
  it('이슬차 우리기 Lv2 → 모든 캐릭터 최대 HP +2', () => {
    const run = manager.createRunCopy();
    const changes = applyUpgrades(run, { dew_tea: 2 });
    run.characters.forEach((character, index) => {
      expect(character.stats.hp).toBe(base.characters[index].stats.hp + 2);
    });
    expect(changes).toEqual(
      base.characters.map((character, index) => ({
        upgradeId: 'dew_tea',
        path: `characters.${index}.stats.hp`,
        before: character.stats.hp,
        after: character.stats.hp + 2,
      })),
    );
  });

  it('물거울 닦기 Lv3 → 방어막 회복 대기 3000 → 2250ms', () => {
    const run = manager.createRunCopy();
    applyUpgrades(run, { mirror_polish: 3 });
    const polish = manager.getUpgrade('mirror_polish');
    expect(run.meta.rules.damage.shieldDelayMs).toBe(base.meta.rules.damage.shieldDelayMs + polish.perLevel * 3);
    expect(run.meta.rules.damage.shieldDelayMs).toBe(2250);
    // 이후 회복 간격은 그대로
    expect(run.meta.rules.damage.shieldTickMs).toBe(base.meta.rules.damage.shieldTickMs);
  });

  it('수국 찻잔 빚기 Lv2 → 모든 캐릭터 최대 MP +10', () => {
    const run = manager.createRunCopy();
    applyUpgrades(run, { hydrangea_tea: 2 });
    run.characters.forEach((character, index) => {
      expect(character.stats.mp).toBe(base.characters[index].stats.mp + 10);
    });
  });

  it('여러 업그레이드를 함께 적용하고 원본(base)은 바뀌지 않는다', () => {
    const before = structuredClone(base);
    const run = manager.createRunCopy();
    applyUpgrades(run, { weather_shard: 999, dew_tea: 5, mirror_polish: 5, hydrangea_tea: 2 });
    expect(run.characters[0].stats.hp).toBe(base.characters[0].stats.hp + 5);
    expect(run.meta.rules.damage.shieldDelayMs).toBe(base.meta.rules.damage.shieldDelayMs - 1250);
    expect(run.characters[1].stats.mp).toBe(base.characters[1].stats.mp + 10);
    expect(base).toEqual(before);
    expect(raw.characters[0].stats.hp).toBe(before.characters[0].stats.hp);
  });

  it('레벨은 0..maxLevel 로 클램프되고 0 레벨·기록 없음은 아무것도 바꾸지 않는다', () => {
    const over = manager.createRunCopy();
    applyUpgrades(over, { hydrangea_tea: 10 });
    expect(over.characters[0].stats.mp).toBe(base.characters[0].stats.mp + 10);

    const none = manager.createRunCopy();
    expect(applyUpgrades(none, {})).toEqual([]);
    expect(applyUpgrades(none, { dew_tea: 0, mirror_polish: -3, hydrangea_tea: Number.NaN })).toEqual([]);
    expect(none).toEqual(base);
  });

  it('숫자가 아닌 대상은 건너뛰고 경고한다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = manager.createRunCopy();
    run.upgrades[0].target = 'characters.*.name';
    const changes = applyUpgrades(run, { dew_tea: 1 });
    expect(changes).toEqual([]);
    expect(run.characters.map((character) => character.name)).toEqual(base.characters.map((character) => character.name));
    expect(warn).toHaveBeenCalled();
  });

  it('없는 경로를 가리키면 경고하고 건너뛴다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = manager.createRunCopy();
    run.upgrades[1].target = 'meta.rules.damage.noSuchField';
    expect(applyUpgrades(run, { mirror_polish: 2 })).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  it('동결된 원본에 적용하려 하면 TypeError', () => {
    expect(() => applyUpgrades(manager.data, { dew_tea: 1 })).toThrow(TypeError);
    expect(manager.data.characters[0].stats.hp).toBe(raw.characters[0].stats.hp);
  });
});

describe('buildRunData', () => {
  it('깊은 복사 + 적용: 매번 새 사본, 동결되지 않음, 원본 불변', () => {
    const first = buildRunData(base, { dew_tea: 1, hydrangea_tea: 1 });
    const second = buildRunData(base, { dew_tea: 1, hydrangea_tea: 1 });
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
    expect(Object.isFrozen(first)).toBe(false);
    expect(first.characters[0].stats.hp).toBe(base.characters[0].stats.hp + 1);
    expect(first.characters[1].stats.mp).toBe(base.characters[1].stats.mp + 5);
    first.characters[0].stats.hp = 1;
    expect(second.characters[0].stats.hp).toBe(base.characters[0].stats.hp + 1);
    expect(base.characters[0].stats.hp).toBe(raw.characters[0].stats.hp);
  });
});
