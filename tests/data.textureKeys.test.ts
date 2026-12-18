/**
 * 텍스처 키 충돌 규칙 — 데이터 id 로 만든 텍스처 키가 다른 텍스처 키와 겹치면 부팅 검증이 그 id 를 정의한 자리에서 거부한다.
 * - 계약: 부팅 검증을 통과한 데이터로 만든 에셋 매니페스트(buildAssetManifest)의 텍스처 키는 서로 겹치지 않는다.
 * - 소비자와 같은 기준: 검증기는 겹치는 경우를 따로 적어 두지 않고 매니페스트를 직접 만들어 중복 키를 찾는다.
 *   그래서 테스트도 검증 결과를 같은 사본으로 만든 매니페스트의 중복 키와 직접 견준다.
 * - 지금 키 규칙에서 데이터로 만들 수 있는 충돌은 하나뿐이다: 원거리(kind projectile) 무기의 id 가 적 탄 공용 키의 꼬리와 같을 때
 *   (투사체 키 proj.<무기 id> = 적 탄 공용 키). 이 사실은 textureKeys.ts 가 내보낸 규칙에서 계산해 확인한다.
 * - 겹치지 않는 id 는 거부하지 않는다: 근접 무기는 투사체 키를 만들지 않으므로 같은 이름이어도 통과한다.
 * - 한 원인당 문제 한 건: id 중복처럼 다른 검사가 이미 보고한 원인에는 덧붙이지 않고, 강화 적용 사본에서 되풀이하지 않는다.
 * 기대값(id·경로·키)은 동봉 JSON 과 textureKeys.ts·AssetManifest 가 내보낸 값에서 계산한다.
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { buildAssetManifest, listCommonTextureKeys } from '../src/systems/AssetManifest';
import { DataError, DataManager, validateGameData } from '../src/systems/DataManager';
import { TextureKeys } from '../src/systems/textureKeys';
import type { GameData } from '../src/types/gameData';

type RawData = typeof raw;

const RAW_TEXT = JSON.stringify(raw);

/**
 * id 를 데이터 전체에서 바꾼다 — 정의와 그 id 를 가리키는 참조까지 (JSON 원문에서 그 이름의 문자열 토큰을 모두 바꾼다).
 */
function renameId(from: string, to: string): RawData {
  return JSON.parse(RAW_TEXT.replaceAll(JSON.stringify(from), () => JSON.stringify(to))) as RawData;
}

/** 매니페스트에 두 번 이상 나오는 텍스처 키 (없으면 빈 배열) — 텍스처를 등록하는 쪽이 보는 것과 같은 목록에서 센다 */
function duplicateKeys(data: RawData): string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const entry of buildAssetManifest(data as unknown as GameData)) {
    if (seen.has(entry.key)) duplicated.add(entry.key);
    seen.add(entry.key);
  }
  return [...duplicated];
}

/** 텍스처 키 충돌 문제만 고른다 */
function textureProblems(problems: readonly string[]): string[] {
  return problems.filter((problem) => problem.includes('텍스처 키') && problem.includes('겹칩니다'));
}

// ---------------------------------------------------------------------------
// 키 규칙 (textureKeys.ts) 에서 계산한 충돌 가능성
// ---------------------------------------------------------------------------

/** id 로 텍스처 키를 만드는 규칙 하나 (TextureKeys 의 함수형 항목) */
interface KeyRule {
  readonly name: string;
  readonly build: (id: string) => string;
  /** 키에서 id 앞에 붙는 고정 부분 */
  readonly prefix: string;
}

const KEY_RULES: readonly KeyRule[] = Object.entries(TextureKeys).flatMap(([name, value]) =>
  typeof value === 'function' ? [{ name, build: value, prefix: value('') }] : [],
);
/** 코드가 고정해 둔 공용 텍스처 키 (TextureKeys 의 문자열 항목) */
const FIXED_KEYS: readonly string[] = listCommonTextureKeys();

function ruleNamed(name: string): KeyRule {
  const rule = KEY_RULES.find((candidate) => candidate.name === name);
  if (rule === undefined) throw new Error(`TextureKeys 에 없는 규칙: ${name}`);
  return rule;
}

/** 이 규칙에 넣으면 고정 키와 같은 키가 나오는 id 들 */
function idsCollidingWithFixedKeys(rule: KeyRule): string[] {
  return FIXED_KEYS.filter((key) => key.startsWith(rule.prefix) && key.length > rule.prefix.length)
    .map((key) => key.slice(rule.prefix.length))
    .filter((id) => FIXED_KEYS.includes(rule.build(id)));
}

/** 투사체 키가 적 탄 공용 키와 같아지는 무기 id */
const COLLIDING_ID = TextureKeys.enemyBullet.slice(ruleNamed('projectile').prefix.length);

describe('텍스처 키 규칙 — 데이터 id 로 만들 수 있는 충돌', () => {
  it('규칙은 모두 「접두사 + id」 꼴이고, 서로 다른 규칙의 접두사는 한쪽이 다른 쪽의 앞부분이 아니다 (다른 규칙끼리는 겹칠 수 없다)', () => {
    expect(KEY_RULES.map((rule) => rule.name)).toEqual(['sd', 'portrait', 'mascot', 'enemy', 'boss', 'weaponIcon', 'projectile']);
    for (const rule of KEY_RULES) {
      expect(rule.prefix.length, rule.name).toBeGreaterThan(0);
      for (const id of ['a', COLLIDING_ID, 'with.dot', 'sd.x', ' ']) expect(rule.build(id), rule.name).toBe(`${rule.prefix}${id}`);
    }
    for (const a of KEY_RULES) {
      for (const b of KEY_RULES) {
        if (a !== b) expect(a.prefix.startsWith(b.prefix), `${a.name} / ${b.name}`).toBe(false);
      }
    }
  });

  it('공용 키는 서로 다르다', () => {
    expect(FIXED_KEYS.length).toBeGreaterThan(0);
    expect(new Set(FIXED_KEYS).size).toBe(FIXED_KEYS.length);
    expect(FIXED_KEYS).toContain(TextureKeys.enemyBullet);
  });

  it('공용 키와 같은 키를 만들 수 있는 (규칙, id) 는 하나뿐이다 — 투사체 규칙에 적 탄 공용 키의 꼬리', () => {
    // 이 단언이 깨지면(공용 키나 규칙이 늘어 겹칠 수 있는 경우가 달라지면) 검증기는 그대로 두어도 된다 — 매니페스트의 중복 키를 직접 찾는다.
    // 문서(IMPLEMENTATION_SPEC §3.1 의 텍스처 키 충돌)에 적어 둔 「현재 가능한 경우」만 고치면 된다.
    const pairs = KEY_RULES.flatMap((rule) =>
      idsCollidingWithFixedKeys(rule).map((id) => ({ rule: rule.name, id, key: rule.build(id) })),
    );
    expect(pairs).toEqual([{ rule: 'projectile', id: COLLIDING_ID, key: TextureKeys.enemyBullet }]);
    expect(COLLIDING_ID).toBe('enemy');
    expect(TextureKeys.projectile(COLLIDING_ID)).toBe(TextureKeys.enemyBullet);
  });
});

// ---------------------------------------------------------------------------
// 텍스처 키를 만드는 id 를 정의하는 자리
// ---------------------------------------------------------------------------

interface IdSite {
  readonly label: string;
  /** 동봉 데이터의 현재 id */
  readonly id: string;
  /** 그 id 를 name 으로 바꿨을 때 문제가 붙는 경로 */
  readonly pathFor: (name: string) => string;
  /** 이 id 로 텍스처 키를 만드는 규칙 이름 */
  readonly rules: readonly string[];
}

const isProjectileWeapon = (weapon: RawData['weapons'][number]): boolean => weapon.kind === 'projectile';

const WEAPON_SITES: readonly IdSite[] = raw.weapons.map((weapon, index) => ({
  label: `weapons[${index}].id (${weapon.kind})`,
  id: weapon.id,
  pathFor: (name) => `weapons[${index}:${name}].id`,
  rules: isProjectileWeapon(weapon) ? ['weaponIcon', 'projectile'] : ['weaponIcon'],
}));
const PROJECTILE_WEAPON_SITES = WEAPON_SITES.filter((_, index) => isProjectileWeapon(raw.weapons[index]));
const OTHER_WEAPON_SITES = WEAPON_SITES.filter((_, index) => !isProjectileWeapon(raw.weapons[index]));

/** 텍스처 키를 만드는 id 를 정의하는 모든 자리 (매니페스트가 읽는 캐릭터·마스코트·적·보스·무기) */
const ID_SITES: readonly IdSite[] = [
  ...raw.characters.map((character, index) => ({
    label: `characters[${index}].id`,
    id: character.id,
    pathFor: (name: string) => `characters[${index}:${name}].id`,
    rules: ['sd', 'portrait'],
  })),
  ...raw.characters.map((character, index) => ({
    label: `characters[${index}].mascot.id`,
    id: character.mascot.id,
    pathFor: () => `characters[${index}:${character.id}].mascot.id`,
    rules: ['mascot'],
  })),
  ...raw.enemies.map((enemy, index) => ({
    label: `enemies[${index}].id`,
    id: enemy.id,
    pathFor: (name: string) => `enemies[${index}:${name}].id`,
    rules: ['enemy'],
  })),
  { label: 'boss.id', id: raw.boss.id, pathFor: () => 'boss.id', rules: ['boss'] },
  ...WEAPON_SITES,
];

/** 평범한 새 이름 */
const PLAIN_NAME = 'renamed_test_id';

/**
 * 겹칠 법한 이름들 — 공용 키 전체, 공용 키의 꼬리(첫 점 뒤)와 머리(첫 점 앞), 규칙의 접두사 낱말, 평범한 새 이름.
 * (동봉 id 와 같은 이름은 뺀다 — id 중복은 다른 검사의 몫이다.)
 */
const CANDIDATE_NAMES: readonly string[] = [
  ...new Set([
    ...FIXED_KEYS,
    ...FIXED_KEYS.map((key) => key.slice(key.indexOf('.') + 1)),
    ...FIXED_KEYS.map((key) => key.slice(0, key.indexOf('.'))),
    ...KEY_RULES.map((rule) => rule.prefix.replace(/\.$/, '')),
    PLAIN_NAME,
  ]),
].filter((name) => !ID_SITES.some((site) => site.id === name));

/** 그 자리의 id 를 name 으로 바꾸면 공용 키와 겹치는 키 (키 규칙으로 계산) */
function expectedCollisions(site: IdSite, name: string): string[] {
  return site.rules.map((rule) => ruleNamed(rule).build(name)).filter((key) => FIXED_KEYS.includes(key));
}

/** 기대하는 문제 문구 전체 — 원거리 무기의 투사체 키가 공용 키와 겹칠 때 */
function projectileCollisionProblem(site: IdSite, name: string): string {
  return (
    `${site.pathFor(name)}: 이 id 로 만든 원거리 무기 투사체 텍스처 키 ${JSON.stringify(TextureKeys.projectile(name))} 가 ` +
    '코드가 고정해 둔 공용 텍스처 키(textureKeys.ts)와 겹칩니다 — 텍스처는 키마다 하나만 등록되어 한쪽 그림이 다른 쪽에도 쓰인다 ' +
    `(받은 값: ${JSON.stringify(name)})`
  );
}

// ---------------------------------------------------------------------------
// 검증 규칙
// ---------------------------------------------------------------------------

describe('텍스처 키 충돌 — 부팅 검증이 id 를 정의한 자리에서 거부한다', () => {
  it('동봉 JSON 은 통과하고 매니페스트의 텍스처 키가 모두 다르다', () => {
    expect(validateGameData(raw)).toEqual([]);
    expect(duplicateKeys(raw)).toEqual([]);
    const keys = buildAssetManifest(raw as unknown as GameData).map((entry) => entry.key);
    expect(keys.length).toBeGreaterThan(FIXED_KEYS.length);
    // 전제: 동봉 데이터에 원거리 무기와 그 밖의 무기가 모두 있고, 어떤 id 도 겹치는 이름이 아니다
    expect(PROJECTILE_WEAPON_SITES.length).toBeGreaterThan(0);
    expect(OTHER_WEAPON_SITES.length).toBeGreaterThan(0);
    for (const site of ID_SITES) expect(site.id, site.label).not.toBe(COLLIDING_ID);
    expect(CANDIDATE_NAMES).toContain(COLLIDING_ID);
    expect(CANDIDATE_NAMES).toContain(TextureKeys.enemyBullet);
  });

  it.each(PROJECTILE_WEAPON_SITES)('$label: id 가 적 탄 공용 키의 꼬리와 같으면 그 자리 한 건으로 거부한다 — 같은 사본의 매니페스트에 실제로 중복 키가 있다', (site) => {
    const data = renameId(site.id, COLLIDING_ID);
    expect(duplicateKeys(data)).toEqual([TextureKeys.enemyBullet]);

    const problems = validateGameData(data);
    expect(problems).toEqual([projectileCollisionProblem(site, COLLIDING_ID)]);
    // 문구의 뼈대: 정의 자리 · 겹친 키 · 받은 값
    expect(problems[0].startsWith(`${site.pathFor(COLLIDING_ID)}: `), problems[0]).toBe(true);
    expect(problems[0]).toContain(`"${TextureKeys.enemyBullet}"`);
    expect(problems[0].endsWith(`(받은 값: "${COLLIDING_ID}")`), problems[0]).toBe(true);
  });

  it('DataManager 는 그런 데이터로 만들 수 없다 (DataError 의 문제 목록에 같은 한 건)', () => {
    const [site] = PROJECTILE_WEAPON_SITES;
    const data = renameId(site.id, COLLIDING_ID);
    let caught: unknown = null;
    try {
      new DataManager(data);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DataError);
    expect((caught as DataError).problems).toEqual([projectileCollisionProblem(site, COLLIDING_ID)]);
  });

  it.each(OTHER_WEAPON_SITES)('$label: 투사체 키를 만들지 않는 무기는 같은 이름이어도 통과하고 매니페스트 키가 모두 다르다', (site) => {
    const data = renameId(site.id, COLLIDING_ID);
    expect(validateGameData(data)).toEqual([]);
    expect(duplicateKeys(data)).toEqual([]);
    // 매니페스트에는 그 무기의 아이콘 키만 있고 투사체 키는 공용 키 하나뿐이다
    const keys = buildAssetManifest(data as unknown as GameData).map((entry) => entry.key);
    expect(keys).toContain(TextureKeys.weaponIcon(COLLIDING_ID));
    expect(keys.filter((key) => key === TextureKeys.enemyBullet)).toHaveLength(1);
    expect(() => new DataManager(data)).not.toThrow();
  });

  it.each(ID_SITES)('$label: 겹칠 법한 이름 어느 것으로 바꿔도 「검증이 거부한다 ⇔ 매니페스트에 중복 키가 있다」', (site) => {
    for (const name of CANDIDATE_NAMES) {
      const data = renameId(site.id, name);
      const expected = expectedCollisions(site, name);
      // 매니페스트의 실제 중복 = 키 규칙으로 계산한 충돌
      expect(duplicateKeys(data), name).toEqual(expected);
      const problems = validateGameData(data);
      if (expected.length === 0) {
        expect(problems, name).toEqual([]);
        continue;
      }
      expect(problems, name).toHaveLength(expected.length);
      expected.forEach((key, index) => {
        const problem = problems[index];
        expect(problem.startsWith(`${site.pathFor(name)}: `), problem).toBe(true);
        expect(problem, name).toContain(JSON.stringify(key));
        expect(problem.endsWith(`(받은 값: ${JSON.stringify(name)})`), problem).toBe(true);
      });
    }
  });

  it('겹치는 (자리, 이름) 은 원거리 무기 × 적 탄 공용 키의 꼬리뿐이다', () => {
    const colliding = ID_SITES.flatMap((site) =>
      CANDIDATE_NAMES.filter((name) => expectedCollisions(site, name).length > 0).map((name) => `${site.label} ← ${name}`),
    );
    expect(colliding).toEqual(PROJECTILE_WEAPON_SITES.map((site) => `${site.label} ← ${COLLIDING_ID}`));
  });
});

describe('텍스처 키 충돌 — 한 원인당 문제 한 건', () => {
  const [PROJECTILE_SITE] = PROJECTILE_WEAPON_SITES;

  it('마스코트 id 중복: 종전 문구 한 건만 나온다 (매니페스트의 중복 키를 한 번 더 보고하지 않는다)', () => {
    const data = structuredClone(raw);
    const [first, second] = data.characters;
    second.mascot.id = first.mascot.id;
    expect(duplicateKeys(data)).toEqual([TextureKeys.mascot(first.mascot.id)]);
    const problems = validateGameData(data);
    expect(problems).toEqual([
      `characters[1:${second.id}].mascot.id: characters[0] 의 마스코트 id 와 중복됩니다 (받은 값: "${first.mascot.id}")`,
    ]);
    expect(textureProblems(problems)).toEqual([]);
  });

  it('무기 id 중복: id 중복 문제로만 보고한다', () => {
    const data = structuredClone(raw);
    const [first, second] = PROJECTILE_WEAPON_SITES.map((site) => raw.weapons.findIndex((weapon) => weapon.id === site.id));
    data.weapons[second].id = data.weapons[first].id;
    expect(duplicateKeys(data).length).toBeGreaterThan(0);
    const problems = validateGameData(data);
    expect(problems.filter((problem) => problem.startsWith(`weapons[${second}]: 중복된 `))).toHaveLength(1);
    expect(textureProblems(problems)).toEqual([]);
    expect(problems.filter((problem) => problem.includes('검증 중 예외'))).toEqual([]);
  });

  it('구조·교차 검사 문제가 있으면 텍스처 키 검사는 그 문제를 고친 뒤에 한다 (형태가 깨진 데이터로 매니페스트를 만들지 않는다)', () => {
    const structural = renameId(PROJECTILE_SITE.id, COLLIDING_ID);
    Reflect.set(structural.dungeon.loot, 'rollsPerRoom', -1);
    expect(validateGameData(structural)).toEqual(['dungeon.loot.rollsPerRoom: 0 이상이어야 합니다 (받은 값: -1)']);

    // 무기 목록 자체가 깨져도 예외 없이 구조 문제만 보고한다
    for (const broken of [null, 'weapons', [null], [{ id: COLLIDING_ID, kind: 'projectile' }]]) {
      const data = renameId(PROJECTILE_SITE.id, COLLIDING_ID);
      Reflect.set(data, 'weapons', broken);
      const problems = validateGameData(data);
      expect(problems.length, JSON.stringify(broken)).toBeGreaterThan(0);
      expect(textureProblems(problems), JSON.stringify(broken)).toEqual([]);
      expect(problems.filter((problem) => problem.includes('검증 중 예외')), JSON.stringify(broken)).toEqual([]);
    }
  });

  it('다른 원본 전용 검사(fireRate)의 문제와는 함께 보고한다', () => {
    const data = renameId(PROJECTILE_SITE.id, COLLIDING_ID);
    data.weapons[0].fireRate += 1;
    const problems = validateGameData(data);
    expect(problems).toHaveLength(2);
    expect(problems.filter((problem) => problem.startsWith(`weapons[0:${data.weapons[0].id}].fireRate: `))).toHaveLength(1);
    expect(textureProblems(problems)).toEqual([projectileCollisionProblem(PROJECTILE_SITE, COLLIDING_ID)]);
  });

  it('강화 적용 사본에서 되풀이하지 않는다 — 업그레이드가 있어도 문제는 정의 자리 한 건이다', () => {
    expect(raw.upgrades.length).toBeGreaterThan(0);
    const problems = validateGameData(renameId(PROJECTILE_SITE.id, COLLIDING_ID));
    expect(problems.filter((problem) => problem.startsWith('upgrades['))).toEqual([]);
    expect(problems).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 모듈 의존 방향: DataManager → AssetManifest (되돌아오지 않는다)
// ---------------------------------------------------------------------------

/** src/ 아래 모든 .ts 원문 (키: 이 파일 기준 상대 경로 '../src/…') */
const SOURCES = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });
const SOURCE_BY_FILE = new Map(Object.entries(SOURCES).map(([key, source]) => [key.replace(/^(?:\.\.\/)+/, ''), source]));

const DATA_MANAGER_FILE = 'src/systems/DataManager.ts';
const MANIFEST_FILE = 'src/systems/AssetManifest.ts';
const TEXTURE_KEYS_FILE = 'src/systems/textureKeys.ts';

/** 상대 경로 모듈 지정자를 src/ 안의 .ts 파일 경로로 (src 밖이거나 .ts 가 아니면 null) */
function resolveImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const parts = fromFile.split('/').slice(0, -1);
  for (const part of specifier.replace(/\?.*$/, '').split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  const joined = parts.join('/');
  return [joined, `${joined}.ts`, `${joined}/index.ts`].find((candidate) => SOURCE_BY_FILE.has(candidate)) ?? null;
}

/** 파일이 직접 가져오는 src/ 안의 .ts 파일 (import · export … from · import() — 타입 전용 import 도 따라간다) */
function directImports(file: string): string[] {
  const source = SOURCE_BY_FILE.get(file);
  if (source === undefined || source.length === 0) throw new Error(`원문을 읽지 못한 파일: ${file}`);
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
      if (ts.isStringLiteralLike(node.moduleSpecifier)) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = node.arguments;
      if (first !== undefined && ts.isStringLiteralLike(first)) specifiers.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specifiers.flatMap((specifier) => {
    const resolved = resolveImport(file, specifier);
    return resolved === null ? [] : [resolved];
  });
}

/** start 에서 import 를 따라 닿는 모든 파일 (start 자신 제외) */
function reachableFrom(start: string): Set<string> {
  const reached = new Set<string>();
  const queue = [start];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const next of directImports(file)) {
      if (next === start || reached.has(next)) continue;
      reached.add(next);
      queue.push(next);
    }
  }
  return reached;
}

describe('텍스처 키 검사의 모듈 의존 방향', () => {
  it('DataManager 는 매니페스트를 직접 가져다 쓰고, 매니페스트에서 따라갈 수 있는 모듈에 DataManager 가 없다 (순환 없음)', () => {
    expect(directImports(DATA_MANAGER_FILE)).toContain(MANIFEST_FILE);
    const fromManifest = [...reachableFrom(MANIFEST_FILE)];
    // 실제로 따라갔다 (빈 목록으로 통과하지 않는다)
    expect(fromManifest).toContain(TEXTURE_KEYS_FILE);
    expect(fromManifest).not.toContain(DATA_MANAGER_FILE);
    // 되돌아오는 import 가 생기면 잡는다 (검사기 자체 확인: DataManager 쪽에서는 매니페스트에 닿는다)
    expect([...reachableFrom(DATA_MANAGER_FILE)]).toContain(MANIFEST_FILE);
  });
});
