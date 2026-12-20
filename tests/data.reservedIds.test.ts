/**
 * 정의 id 의 예약 이름 규칙 — 객체 키로 쓸 수 없는 이름은 부팅 검증이 그 id 를 정의한 자리에서 거부한다.
 * - 거부하는 이름 = SaveManager 가 저장 레코드 키로 거부하는 이름(UNSAFE_KEYS) ∪ Object.prototype 이 물려주는 이름.
 * - 계약: 부팅 검증을 통과한 데이터는 SaveManager 가 거부하지 않는다. 통화·업그레이드 id 는 saveDefault 의 키(SaveManager 생성자),
 *   캐릭터 id 는 허브 대사 커서의 키(DialogueManager.nextHubLine → SaveManager.updateHub)가 되므로 두 소비자의 실제 동작과 직접 비교한다.
 * - 같은 원인은 한 번만 보고한다: 정의·참조·saveDefault 키를 모두 예약 이름으로 바꿔도 문제는 정의 자리 하나다.
 * 기대값(id·경로)은 동봉 JSON 에서, 예약 이름은 SaveManager 가 내보낸 집합과 실행 환경의 Object.prototype 에서 읽는다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataError, DataManager, validateGameData } from '../src/systems/DataManager';
import { DialogueManager } from '../src/systems/DialogueManager';
import { MemoryStorage, SaveManager, UNSAFE_KEYS, saveKeyFor } from '../src/systems/SaveManager';
import { DIALOGUE_CATEGORIES } from '../src/types/gameData';
import type { GameData } from '../src/types/gameData';

type RawData = typeof raw;
type PathSegment = string | number;

/** SaveManager 가 저장 레코드 키로 거부하는 이름 (내보낸 집합 그대로) */
const UNSAFE_NAMES: readonly string[] = [...UNSAFE_KEYS];
/** Object.prototype 이 물려주는 이름 (실행 환경에서 그대로 읽는다 — 열거되지 않는 이름까지) */
const INHERITED_NAMES: readonly string[] = Object.getOwnPropertyNames(Object.prototype);
/** 부팅 검증이 id 로 받지 않는 이름 */
const RESERVED_NAMES: readonly string[] = [...new Set([...UNSAFE_NAMES, ...INHERITED_NAMES])];
/** 예약 이름과 닮았지만 객체 키로 써도 문제없는 이름 — 받아야 한다 */
const SAFE_LOOKALIKES: readonly string[] = ['proto', '__proto', 'Constructor', 'tostring', 'toJSON', 'then', 'length', 'name', 'hasOwn'];
/** 평범한 새 이름 */
const PLAIN_NAME = 'renamed_test_id';
/** 소비자와 비교할 이름 전체 */
const CANDIDATE_NAMES: readonly string[] = [...RESERVED_NAMES, ...SAFE_LOOKALIKES, PLAIN_NAME];

const RESERVED_FRAGMENT = '객체 키로 쓸 수 없는 예약 이름입니다';
const UNKNOWN_KEY_FRAGMENT = '알 수 없는 키입니다';

const RAW_TEXT = JSON.stringify(raw);
const STORAGE_KEY = saveKeyFor(raw.meta.id);

function cloneRaw(): RawData {
  return structuredClone(raw);
}

/**
 * id 를 데이터 전체에서 바꾼다 — 정의, 그 id 를 가리키는 참조, saveDefault 의 키까지 (JSON 원문에서 그 이름의 문자열 토큰을 모두 바꾼다).
 * JSON.parse 는 "__proto__" 키도 자기 속성으로 만들므로 바꾼 이름이 그대로 키로 남는다.
 */
function renameId(from: string, to: string): RawData {
  return JSON.parse(RAW_TEXT.replaceAll(JSON.stringify(from), () => JSON.stringify(to))) as RawData;
}

/** 정확히 그 경로에 붙은 문제 ("경로: 설명") */
function problemsAt(problems: readonly string[], path: string): string[] {
  return problems.filter((problem) => problem.startsWith(`${path}: `));
}

function nodeAt(root: unknown, segments: readonly PathSegment[]): object {
  let node: unknown = root;
  for (const segment of segments) node = Reflect.get(node as object, segment);
  return node as object;
}

/** RangeError 를 던지는가 (다른 예외는 그대로 실패시킨다) */
function throwsRangeError(action: () => unknown): boolean {
  try {
    action();
    return false;
  } catch (error) {
    if (error instanceof RangeError) return true;
    throw error;
  }
}

/** id 를 정의하는 자리 하나 */
interface IdSite {
  readonly label: string;
  /** 동봉 데이터의 현재 id */
  readonly id: string;
  /** 그 id 를 name 으로 바꿨을 때 문제가 붙는 경로 (배열 원소 경로에는 원소의 id 가 붙는다) */
  readonly pathFor: (name: string) => string;
}

const fixedSite = (path: string, id: string): IdSite => ({ label: path, id, pathFor: () => path });
const listSite = (list: string, index: number, id: string): IdSite => ({
  label: `${list}[${index}].id`,
  id,
  pathFor: (name) => `${list}[${index}:${name}].id`,
});

const CURRENCY_SITE = fixedSite('hub.economy.currency.id', raw.hub.economy.currency.id);
const UPGRADE_SITES = raw.upgrades.map((upgrade, index) => listSite('upgrades', index, upgrade.id));
const CHARACTER_SITES = raw.characters.map((character, index) => listSite('characters', index, character.id));

/** 동봉 데이터에서 id 를 정의하는 모든 자리 */
const ID_SITES: readonly IdSite[] = [
  fixedSite('meta.id', raw.meta.id),
  fixedSite('hub.id', raw.hub.id),
  CURRENCY_SITE,
  ...CHARACTER_SITES,
  ...raw.characters.flatMap((character, index) => [
    fixedSite(`characters[${index}:${character.id}].skill.id`, character.skill.id),
    fixedSite(`characters[${index}:${character.id}].ultimate.id`, character.ultimate.id),
    fixedSite(`characters[${index}:${character.id}].mascot.id`, character.mascot.id),
  ]),
  ...raw.weapons.map((weapon, index) => listSite('weapons', index, weapon.id)),
  ...raw.enemies.map((enemy, index) => listSite('enemies', index, enemy.id)),
  fixedSite('boss.id', raw.boss.id),
  ...raw.boss.patterns.map((pattern, index) => listSite('boss.patterns', index, pattern.id)),
  fixedSite('dungeon.id', raw.dungeon.id),
  ...UPGRADE_SITES,
  ...DIALOGUE_CATEGORIES.flatMap((category) =>
    raw.dialogues[category].map((entry, index) => listSite(`dialogues.${category}`, index, entry.id)),
  ),
];

/** 저장 레코드의 키가 되는 id 의 대표 자리: 통화·업그레이드(economy 키), 캐릭터(허브 대사 커서 키) */
const SAVE_KEY_SITES: readonly IdSite[] = [CURRENCY_SITE, UPGRADE_SITES[0], CHARACTER_SITES[0]];

describe('예약 이름 id — 정의한 자리에서 한 번만 거부한다', () => {
  it('비교에 쓰는 예약 이름 목록에 대표 이름이 모두 들어 있다', () => {
    for (const name of ['__proto__', 'prototype', 'constructor']) expect(UNSAFE_NAMES, name).toContain(name);
    for (const name of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) expect(INHERITED_NAMES, name).toContain(name);
    for (const name of [...SAFE_LOOKALIKES, PLAIN_NAME]) expect(RESERVED_NAMES, name).not.toContain(name);
  });

  it('동봉 JSON 은 통과하고, 어떤 id 도 예약 이름이 아니다', () => {
    expect(validateGameData(raw)).toEqual([]);
    for (const site of ID_SITES) expect(RESERVED_NAMES, site.label).not.toContain(site.id);
  });

  it('어느 자리의 id 든 평범한 새 이름으로 바꾸면(정의·참조·saveDefault 키 모두) 통과한다', () => {
    for (const site of ID_SITES) expect(validateGameData(renameId(site.id, PLAIN_NAME)), site.label).toEqual([]);
  });

  it.each(ID_SITES)('$label: 예약 이름이면 그 자리 한 건으로 거부한다', ({ id, pathFor }) => {
    for (const name of RESERVED_NAMES) {
      const problems = validateGameData(renameId(id, name));
      expect(problems, name).toHaveLength(1);
      expect(problems[0].startsWith(`${pathFor(name)}: ${RESERVED_FRAGMENT}`), `${name}: ${problems[0]}`).toBe(true);
      expect(problems[0].endsWith(`(받은 값: "${name}")`), `${name}: ${problems[0]}`).toBe(true);
    }
  });

  it('문제 문구는 SaveManager 가 거부하는 이름을 모두 적는다', () => {
    const [problem] = validateGameData(renameId(UPGRADE_SITES[0].id, 'constructor'));
    for (const name of UNSAFE_NAMES) expect(problem).toContain(name);
    expect(problem).toContain('Object.prototype');
  });

  it('닮았지만 문제없는 이름은 통화·업그레이드·캐릭터 id 로 받는다', () => {
    for (const site of SAVE_KEY_SITES) {
      for (const name of SAFE_LOOKALIKES) expect(validateGameData(renameId(site.id, name)), `${site.label} = ${name}`).toEqual([]);
    }
  });

  it('예약 이름 id 는 SaveManager 까지 가지 않고 DataManager 가 DataError 로 거부한다', () => {
    for (const site of SAVE_KEY_SITES) {
      for (const name of UNSAFE_NAMES) {
        let caught: unknown = null;
        try {
          new DataManager(renameId(site.id, name));
        } catch (error) {
          caught = error;
        }
        expect(caught, `${site.label} = ${name}`).toBeInstanceOf(DataError);
        const problems = caught instanceof DataError ? caught.problems : [];
        expect(problems).toHaveLength(1);
        expect(problemsAt(problems, site.pathFor(name))[0]).toContain(RESERVED_FRAGMENT);
      }
    }
  });
});

describe('예약 이름 id — 참조만 예약 이름이면 참조 검사가 보고한다', () => {
  it('정의되지 않은 예약 이름을 가리키는 참조는 "존재하지 않는 id" 한 건이다 (예약 이름 문구를 덧붙이지 않는다)', () => {
    const cases: ReadonlyArray<{ path: string; segments: readonly PathSegment[]; expected: string }> = [
      { path: 'hub.selectableIds[0]', segments: ['hub', 'selectableIds', 0], expected: '존재하지 않는 캐릭터 id 입니다' },
      {
        path: `characters[0:${raw.characters[0].id}].startingWeaponId`,
        segments: ['characters', 0, 'startingWeaponId'],
        expected: '존재하지 않는 무기 id 입니다',
      },
      { path: 'dungeon.loot.treasurePool[0].id', segments: ['dungeon', 'loot', 'treasurePool', 0, 'id'], expected: '존재하지 않는 무기 id 입니다' },
    ];
    for (const { path, segments, expected } of cases) {
      for (const name of ['constructor', '__proto__', 'toString']) {
        const data = cloneRaw();
        Reflect.set(nodeAt(data, segments.slice(0, -1)), segments[segments.length - 1], name);
        const problems = validateGameData(data);
        expect(problems.filter((problem) => problem.includes(RESERVED_FRAGMENT)), `${path} = ${name}`).toEqual([]);
        expect(problemsAt(problems, path), `${path} = ${name}`).toEqual([`${path}: ${expected} (받은 값: "${name}")`]);
      }
    }
  });
});

describe('예약 이름 id — 소비자와 같은 기준 (부팅 검증을 통과한 데이터는 SaveManager 가 거부하지 않는다)', () => {
  it('saveDefault 키(통화·업그레이드 id): SaveManager 생성자가 거부하는 이름은 검증기가 먼저 거부한다', () => {
    for (const site of [CURRENCY_SITE, ...UPGRADE_SITES]) {
      for (const name of CANDIDATE_NAMES) {
        const label = `${site.label} = ${name}`;
        const data = renameId(site.id, name);
        const saveDefault: Record<string, number> = data.hub.economy.saveDefault;
        // 바꾼 id 가 실제로 saveDefault 의 키다 (SaveManager 가 보는 것과 같은 모양)
        expect(Object.keys(saveDefault), label).toContain(name);

        const problems = validateGameData(data);
        const validatorRejects = problemsAt(problems, site.pathFor(name)).length > 0;
        const consumerRejects = throwsRangeError(() => new SaveManager({ saveDefault, storageKey: STORAGE_KEY, storage: new MemoryStorage() }));

        // 소비자가 실제로 거부하는 이름 = 내보낸 집합, 검증기가 거부하는 이름 = 그 집합을 포함하는 예약 이름
        expect(consumerRejects, label).toBe(UNSAFE_KEYS.has(name));
        expect(validatorRejects, label).toBe(RESERVED_NAMES.includes(name));
        if (consumerRejects) expect(validatorRejects, label).toBe(true);
        if (!validatorRejects) expect(problems, label).toEqual([]);
      }
    }
  });

  it('허브 대사 커서 키(캐릭터 id): 커서 쓰기가 거부하는 이름은 검증기가 먼저 거부한다', () => {
    for (const [index, site] of CHARACTER_SITES.entries()) {
      expect(raw.characters[index].hubLines.length, site.label).toBeGreaterThan(0);
      for (const name of CANDIDATE_NAMES) {
        const label = `${site.label} = ${name}`;
        const data = renameId(site.id, name);
        const problems = validateGameData(data);
        const validatorRejects = problemsAt(problems, site.pathFor(name)).length > 0;

        // 허브에서 그 캐릭터에게 말을 걸 때와 같은 경로: DialogueManager.nextHubLine → SaveManager.updateHub({ hubLineCursors })
        const save = new SaveManager({ saveDefault: data.hub.economy.saveDefault, storageKey: STORAGE_KEY, storage: new MemoryStorage() });
        const dialogue = new DialogueManager(data as unknown as GameData, save);
        const consumerRejects = throwsRangeError(() => dialogue.nextHubLine(name));

        expect(consumerRejects, label).toBe(UNSAFE_KEYS.has(name));
        expect(validatorRejects, label).toBe(RESERVED_NAMES.includes(name));
        if (consumerRejects) expect(validatorRejects, label).toBe(true);
        if (!validatorRejects) expect(problems, label).toEqual([]);
        // 거부하지 않았다면 커서가 그 이름의 키로 저장됐다
        expect(Object.hasOwn(save.data.hub.hubLineCursors, name), label).toBe(!consumerRejects);
      }
    }
  });

  it('대사 카테고리 커서의 키는 데이터 문자열이 아니라 고정 목록이고, 어느 것도 예약 이름이 아니다', () => {
    expect(Object.keys(raw.dialogues).sort()).toEqual([...DIALOGUE_CATEGORIES].sort());
    const save = new SaveManager({ saveDefault: raw.hub.economy.saveDefault, storageKey: STORAGE_KEY, storage: new MemoryStorage() });
    for (const category of DIALOGUE_CATEGORIES) {
      expect(RESERVED_NAMES, category).not.toContain(category);
      expect(() => save.updateHub({ dialogueCursors: { [category]: 1 } }), category).not.toThrow();
    }
    // 목록 밖의 카테고리 키는 데이터에 둘 수 없다
    const data = cloneRaw();
    Object.defineProperty(data.dialogues, 'constructor', { value: [], enumerable: true, writable: true, configurable: true });
    expect(problemsAt(validateGameData(data), 'dialogues.constructor')[0]).toContain(UNKNOWN_KEY_FRAGMENT);
  });
});

describe('예약 이름 키 — 데이터 객체의 키', () => {
  /** 데이터 트리의 모든 객체 노드(루트 포함)까지 가는 경로 */
  function objectNodePaths(node: unknown, prefix: readonly PathSegment[] = []): PathSegment[][] {
    if (Array.isArray(node)) return node.flatMap((element, index) => objectNodePaths(element, [...prefix, index]));
    if (typeof node !== 'object' || node === null) return [];
    return [[...prefix], ...Object.keys(node).flatMap((key) => objectNodePaths(Reflect.get(node, key), [...prefix, key]))];
  }

  it('어느 객체에든 예약 이름 키가 자기 속성으로 들어 있으면 알 수 없는 키로 거부한다 (JSON.parse 는 "__proto__" 도 자기 속성으로 만든다)', () => {
    const paths = objectNodePaths(raw);
    expect(paths.length).toBeGreaterThan(raw.weapons.length + raw.enemies.length);
    for (const path of paths) {
      for (const key of ['__proto__', 'constructor', 'toString']) {
        const data = cloneRaw();
        Object.defineProperty(nodeAt(data, path), key, { value: 0, enumerable: true, writable: true, configurable: true });
        const problems = validateGameData(data);
        // "…<객체 경로>.<키>: 알 수 없는 키입니다 …" (루트면 경로가 키 하나)
        const reported = problems.some((problem) => {
          const [problemPath, ...rest] = problem.split(': ');
          return problemPath.split('.').at(-1) === key && rest.join(': ').startsWith(UNKNOWN_KEY_FRAGMENT);
        });
        expect(reported, `${path.join('.') || '(루트)'} + ${key}: ${problems.join(' / ')}`).toBe(true);
      }
    }
  });

  it('saveDefault 에 "__proto__" 키가 자기 속성으로 남지 않은 데이터도 id 문제 한 건만 보고한다', () => {
    // JSON 을 자바스크립트 객체 리터럴로 옮기는 번들러(Vite 의 JSON import)를 거치면 "__proto__": 0 은 자기 속성으로 남지 않는다.
    // 그 모양에서도 "키가 없습니다" 를 덧붙이지 않고 id 를 정의한 자리 하나만 보고해야 한다.
    for (const site of [CURRENCY_SITE, UPGRADE_SITES[0]]) {
      const data = renameId(site.id, '__proto__');
      Reflect.deleteProperty(data.hub.economy.saveDefault, '__proto__');
      expect(Object.keys(data.hub.economy.saveDefault), site.label).not.toContain('__proto__');
      const problems = validateGameData(data);
      expect(problems, site.label).toHaveLength(1);
      expect(problemsAt(problems, site.pathFor('__proto__'))[0]).toContain(RESERVED_FRAGMENT);
    }
  });

  it('예약 이름이 아닌 id 의 saveDefault 키가 빠지면 그대로 "키가 없습니다" 로 보고한다', () => {
    for (const [site, kind] of [
      [CURRENCY_SITE, '통화'],
      [UPGRADE_SITES[0], '업그레이드'],
    ] as const) {
      const data = cloneRaw();
      Reflect.deleteProperty(data.hub.economy.saveDefault, site.id);
      expect(problemsAt(validateGameData(data), 'hub.economy.saveDefault'), site.label).toEqual([
        `hub.economy.saveDefault: ${kind} id "${site.id}" 키가 없습니다`,
      ]);
    }
  });
});
