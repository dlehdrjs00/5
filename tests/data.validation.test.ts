import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataError, DataManager, deepFreeze, formatDataProblems, validateGameData } from '../src/systems/DataManager';
import { buildBindings } from '../src/systems/InputManager';

type RawData = typeof raw;

/** 테스트마다 손댈 수 있는 원본 JSON 의 깊은 복사본 */
function cloneRaw(): RawData {
  return structuredClone(raw);
}

/** 타입과 다른 값을 일부러 넣기 위한 헬퍼 */
function setField(target: object, key: string, value: unknown): void {
  Reflect.set(target, key, value);
}

function removeField(target: object, key: string): void {
  Reflect.deleteProperty(target, key);
}

/** 문제 목록에 경로 접두사(와 선택적 문구)가 포함된 항목이 있는지 확인 */
function expectProblem(problems: readonly string[], pathPrefix: string, fragment?: string): void {
  const hit = problems.some((problem) => problem.startsWith(pathPrefix) && (fragment === undefined || problem.includes(fragment)));
  expect(hit, `"${pathPrefix}"${fragment === undefined ? '' : ` + "${fragment}"`} 문제가 없습니다:\n${problems.join('\n')}`).toBe(true);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('validateGameData — 동봉 JSON', () => {
  it('동봉된 sunshower_mvp.json 은 문제가 없다', () => {
    expect(validateGameData(raw)).toEqual([]);
  });

  it('객체가 아닌 입력은 루트 문제로 보고하고 예외를 던지지 않는다', () => {
    for (const input of [null, undefined, 42, 'json', [], true]) {
      const problems = validateGameData(input);
      expect(problems.length).toBeGreaterThan(0);
      expectProblem(problems, '(루트)', '객체');
    }
  });

  it('최상위 섹션이 빠지면 필수 키 누락을 보고한다', () => {
    const data = cloneRaw();
    removeField(data, 'boss');
    const problems = validateGameData(data);
    expectProblem(problems, 'boss', '필수 키');
  });
});

describe('validateGameData — 규칙(meta.rules)', () => {
  it('tickOrder 는 알려진 7단계로 구성되어야 한다', () => {
    const missing = cloneRaw();
    missing.meta.rules.tickOrder = missing.meta.rules.tickOrder.filter((phase) => phase !== 'checkClear');
    expectProblem(validateGameData(missing), 'meta.rules.tickOrder', 'checkClear');

    const unknown = cloneRaw();
    unknown.meta.rules.tickOrder[0] = 'dance';
    expectProblem(validateGameData(unknown), 'meta.rules.tickOrder[0]', 'skill');

    const duplicated = cloneRaw();
    duplicated.meta.rules.tickOrder.push('basic');
    expectProblem(validateGameData(duplicated), 'meta.rules.tickOrder[7]', '중복');
  });

  it('roomSizePx 는 양의 정수 [w, h] 여야 한다', () => {
    const wrongLength = cloneRaw();
    setField(wrongLength.meta.rules, 'roomSizePx', [480]);
    expectProblem(validateGameData(wrongLength), 'meta.rules.roomSizePx', '길이 2');

    const zero = cloneRaw();
    zero.meta.rules.roomSizePx[0] = 0;
    expectProblem(validateGameData(zero), 'meta.rules.roomSizePx[0]', '1 이상');
  });

  it('숫자 자리에 문자열이 오면 타입 문제를 보고한다', () => {
    const data = cloneRaw();
    setField(data.meta.rules, 'tickHz', 'sixty');
    expectProblem(validateGameData(data), 'meta.rules.tickHz', '숫자');
  });

  it('LD 포트레이트는 3:4 비율이어야 한다', () => {
    const data = cloneRaw();
    data.meta.art.ldPortraitPx = [200, 200];
    expectProblem(validateGameData(data), 'meta.art.ldPortraitPx', '3:4');
  });
});

describe('validateGameData — 회피·제자리 참격·근접 조준', () => {
  it('회피는 공용 규칙이고 전투 방마다 쿨타임이 초기화된다', () => {
    const { dodge, run } = raw.meta.rules;
    expect(dodge).toEqual({ distancePx: 72, durationMs: 180, invulnerableMs: 160, cooldownMs: 1800 });
    expect(run.resetEachCombat).toContain('dodgeCooldown');
    const data = cloneRaw();
    data.meta.rules.dodge.invulnerableMs = dodge.durationMs;
    expect(validateGameData(data)).toEqual([]);
  });

  it.each(['distancePx', 'durationMs', 'invulnerableMs', 'cooldownMs'] as const)('회피의 %s 는 양수여야 한다', (key) => {
    const data = cloneRaw();
    data.meta.rules.dodge[key] = 0;
    expectProblem(validateGameData(data), `meta.rules.dodge.${key}`);
  });

  it('지속 시간을 넘는 무적과 끝나자마자 다시 쓰는 회피를 거부한다', () => {
    const data = cloneRaw();
    const { dodge } = data.meta.rules;
    dodge.invulnerableMs = dodge.durationMs + 1;
    dodge.cooldownMs = dodge.durationMs;
    const problems = validateGameData(data);
    expectProblem(problems, 'meta.rules.dodge.invulnerableMs', 'durationMs');
    expectProblem(problems, 'meta.rules.dodge.cooldownMs', 'durationMs');
  });

  it('ms 값이 달라도 같은 틱에 끝나는 회피와 쿨타임은 거부한다', () => {
    const data = cloneRaw();
    data.meta.rules.dodge.cooldownMs = 181;
    expectProblem(validateGameData(data), 'meta.rules.dodge.cooldownMs', '한 틱');
    data.meta.rules.dodge.cooldownMs = 184;
    expect(validateGameData(data)).toEqual([]);
  });

  it('소하 참격은 이동이나 무적 필드를 받지 않으며 기존 돌진 타입도 거부한다', () => {
    const data = cloneRaw();
    const skill = data.characters[0].skill;
    expect(skill).toMatchObject({
      id: 'petal_step', type: 'slash', hitShape: 'sector', locksMovement: true,
      canClearBullets: true, maxHitsPerEnemy: 1,
    });
    setField(skill, 'speedPxS', 480);
    setField(skill, 'invulnerableFromCastMs', 350);
    const problems = validateGameData(data);
    expectProblem(problems, 'characters[0:soha].skill.speedPxS', '알 수 없는 키');
    expectProblem(problems, 'characters[0:soha].skill.invulnerableFromCastMs', '알 수 없는 키');
    skill.type = 'dash';
    expectProblem(validateGameData(data), 'characters[0:soha].skill.type', 'slash');
  });

  it.each([
    ['range', 0], ['arcDeg', 0], ['arcDeg', 361], ['duration', 0], ['maxHitsPerEnemy', 2],
  ] as const)('참격의 잘못된 %s 값 %i 을 거부한다', (key, value) => {
    const data = cloneRaw();
    setField(data.characters[0].skill, key, value);
    expectProblem(validateGameData(data), `characters[0:soha].skill.${key}`);
  });

  it('근접 조준은 우산만 설정하고 0~10도 또는 생략만 허용한다', () => {
    const data = cloneRaw();
    expect(data.weapons.filter((weapon) => weapon.aimAssistDeg !== undefined).map((weapon) => weapon.id)).toEqual(['sunshower_parasol']);
    const parasol = data.weapons[0];
    for (const deg of [-1, 11]) {
      setField(parasol, 'aimAssistDeg', deg);
      expectProblem(validateGameData(data), 'weapons[0:sunshower_parasol].aimAssistDeg');
    }
    for (const deg of [0, 10]) {
      setField(parasol, 'aimAssistDeg', deg);
      expect(validateGameData(data)).toEqual([]);
    }
    removeField(parasol, 'aimAssistDeg');
    expect(validateGameData(data)).toEqual([]);
    setField(data.weapons[4], 'aimAssistDeg', 6);
    expectProblem(validateGameData(data), 'weapons[4:crystal_brush].aimAssistDeg', '알 수 없는 키');
  });
});

describe('validateGameData — 캐릭터·무기·적·보스', () => {
  it('캐릭터의 기본 무기는 존재해야 한다', () => {
    const data = cloneRaw();
    data.characters[0].startingWeaponId = 'missing_weapon';
    expectProblem(validateGameData(data), 'characters[0:soha].startingWeaponId', 'missing_weapon');
  });

  it('팔레트 색은 #RRGGBB 형식이어야 한다', () => {
    const data = cloneRaw();
    data.characters[0].palette.accent = 'red';
    expectProblem(validateGameData(data), 'characters[0:soha].palette.accent', '#RRGGBB');
  });

  it('cosmeticOnly 마스코트는 충돌/타겟/공격이 모두 꺼져 있어야 한다', () => {
    const data = cloneRaw();
    data.characters[1].mascot.canAttack = true;
    expectProblem(validateGameData(data), 'characters[1:yeonha].mascot', 'cosmeticOnly');
  });

  it('펄스 시각은 스킬 지속시간 안이어야 한다', () => {
    const data = cloneRaw();
    const skill = data.characters[1].skill;
    setField(skill, 'pulseTimesMs', [0, 500, 1000, 2500]);
    expectProblem(validateGameData(data), 'characters[1:yeonha].skill.pulseTimesMs[3]', 'duration');
  });

  it('무기 category 와 kind 가 어긋나거나 종류별 필드가 빠지면 보고한다', () => {
    const kindMismatch = cloneRaw();
    kindMismatch.weapons[0].kind = 'projectile';
    expectProblem(validateGameData(kindMismatch), 'weapons[0:sunshower_parasol].kind', 'sector');

    const noArc = cloneRaw();
    removeField(noArc.weapons[0], 'arcDeg');
    expectProblem(validateGameData(noArc), 'weapons[0:sunshower_parasol].arcDeg', '필수 키');

    const noShots = cloneRaw();
    removeField(noShots.weapons[4], 'shots');
    expectProblem(validateGameData(noShots), 'weapons[4:crystal_brush].shots', '필수 키');

    const badCategory = cloneRaw();
    badCategory.weapons[1].category = 'magic';
    expectProblem(validateGameData(badCategory), 'weapons[1:crescent_hairpin].category', 'melee');
  });

  it('무기 id 가 중복되면 보고한다', () => {
    const data = cloneRaw();
    data.weapons[1].id = data.weapons[0].id;
    expectProblem(validateGameData(data), 'weapons[1]', '중복');
  });

  it('적 attack.kind 별 필수 필드를 검사한다', () => {
    const noAngles = cloneRaw();
    removeField(noAngles.enemies[1].attack, 'anglesDeg');
    expectProblem(validateGameData(noAngles), 'enemies[1:ink_kingfisher].attack.anglesDeg', '필수 키');

    const unknownKind = cloneRaw();
    unknownKind.enemies[0].attack.kind = 'laser';
    expectProblem(validateGameData(unknownKind), 'enemies[0:rain_haechi].attack.kind', 'charge');

    const band = cloneRaw();
    band.enemies[1].maxPx = 10;
    expectProblem(validateGameData(band), 'enemies[1:ink_kingfisher].maxPx', 'minPx');
  });

  it('boss.cycle 은 patterns 의 id 만 쓸 수 있다', () => {
    const data = cloneRaw();
    data.boss.cycle[1] = 'thunder_roar';
    expectProblem(validateGameData(data), 'boss.cycle[1]', 'thunder_roar');
  });

  it('보스 radial 패턴의 offsetsDeg 길이는 volleyTimesMs 와 같아야 한다', () => {
    const data = cloneRaw();
    const pattern = data.boss.patterns[0];
    setField(pattern.phase2, 'offsetsDeg', [0]);
    expectProblem(validateGameData(data), 'boss.patterns[0:pearl_rain].phase2.offsetsDeg', 'volleyTimesMs');
  });
});

describe('validateGameData — 던전', () => {
  it('로스터의 적 id 는 존재해야 한다', () => {
    const data = cloneRaw();
    data.dungeon.normalRosters[0][1] = 'ghost';
    expectProblem(validateGameData(data), 'dungeon.normalRosters[0][1]', 'ghost');
  });

  it('루팅 풀의 무기 id 는 존재해야 한다', () => {
    const data = cloneRaw();
    data.dungeon.loot.normalPool[0].id = 'wooden_sword';
    data.dungeon.loot.treasurePool[4].id = 'golden_sword';
    const problems = validateGameData(data);
    expectProblem(problems, 'dungeon.loot.normalPool[0].id', 'wooden_sword');
    expectProblem(problems, 'dungeon.loot.treasurePool[4].id', 'golden_sword');
  });

  it('normalCountOptions 와 normalCountWeights 의 길이가 같아야 한다', () => {
    const data = cloneRaw();
    data.dungeon.normalCountWeights = [1];
    expectProblem(validateGameData(data), 'dungeon.normalCountWeights', '길이');
  });

  it('routeSteps 는 비어 있으면 안 된다', () => {
    const data = cloneRaw();
    data.dungeon.routeSteps = [];
    expectProblem(validateGameData(data), 'dungeon.routeSteps', '최소 1개');
  });

  it('roomNames 는 start/normal/treasure/boss 4종이 모두 있어야 한다', () => {
    const data = cloneRaw();
    removeField(data.dungeon.roomNames, 'treasure');
    expectProblem(validateGameData(data), 'dungeon.roomNames.treasure', '필수 키');
  });

  it('order 토큰은 유효해야 하고 boss 로 끝나야 한다', () => {
    const unknownToken = cloneRaw();
    unknownToken.dungeon.order[1] = 'shop';
    expectProblem(validateGameData(unknownToken), 'dungeon.order[1]', 'normalUntilTreasure');

    const noBossAtEnd = cloneRaw();
    noBossAtEnd.dungeon.order = ['start', 'normalUntilTreasure', 'boss', 'treasure', 'remainingNormals'];
    expectProblem(validateGameData(noBossAtEnd), 'dungeon.order', 'boss');
  });

  it('dungeon.bossId 는 boss.id 와 같아야 한다', () => {
    const data = cloneRaw();
    data.dungeon.bossId = 'other_boss';
    expectProblem(validateGameData(data), 'dungeon.bossId', 'other_boss');
  });

  it('좌표는 방 범위 안이어야 한다', () => {
    const data = cloneRaw();
    data.dungeon.normalEnemySlotsPx[2] = [999, 10];
    expectProblem(validateGameData(data), 'dungeon.normalEnemySlotsPx[2]', '방 범위');
  });

  it('드롭 확률이 있는데 풀이 비면 보고한다', () => {
    const data = cloneRaw();
    data.dungeon.loot.normalPool = [];
    expectProblem(validateGameData(data), 'dungeon.loot.normalPool', '1개 이상');
  });
});

describe('validateGameData — 허브·업그레이드·대사', () => {
  it('selectableIds 는 존재하는 캐릭터여야 한다', () => {
    const data = cloneRaw();
    data.hub.selectableIds[1] = 'haru';
    expectProblem(validateGameData(data), 'hub.selectableIds[1]', 'haru');
  });

  it('saveDefault 에는 통화 id 와 모든 업그레이드 id 가 있어야 한다', () => {
    const data = cloneRaw();
    removeField(data.hub.economy.saveDefault, 'dew_tea');
    removeField(data.hub.economy.saveDefault, 'weather_shard');
    const problems = validateGameData(data);
    expectProblem(problems, 'hub.economy.saveDefault', '"dew_tea"');
    expectProblem(problems, 'hub.economy.saveDefault', '"weather_shard"');
  });

  it('업그레이드 target 은 숫자 값 1개 이상으로 해석되어야 한다', () => {
    const unresolved = cloneRaw();
    unresolved.upgrades[0].target = 'characters.*.stats.hpp';
    expectProblem(validateGameData(unresolved), 'upgrades[0:dew_tea].target', '어떤 값도');

    const nonNumeric = cloneRaw();
    nonNumeric.upgrades[0].target = 'characters.*.name';
    expectProblem(validateGameData(nonNumeric), 'upgrades[0:dew_tea].target', '숫자가 아닌');
  });

  it('업그레이드 costs 개수는 maxLevel 이상이어야 한다', () => {
    const data = cloneRaw();
    data.upgrades[2].costs = [8];
    expectProblem(validateGameData(data), 'upgrades[2:hydrangea_tea].costs', 'maxLevel');
  });

  it('대사 카테고리 4종이 모두 있어야 한다', () => {
    const data = cloneRaw();
    removeField(data.dialogues, 'return');
    expectProblem(validateGameData(data), 'dialogues.return', '필수 키');
  });

  it('화자와 when.characterId 는 존재하는 캐릭터여야 한다', () => {
    const data = cloneRaw();
    data.dialogues.hubEnter[0].lines[0].speakerId = 'narrator';
    setField(data.dialogues.characterSelect[1].when, 'characterId', 'haru');
    const problems = validateGameData(data);
    expectProblem(problems, 'dialogues.hubEnter[0:tea_for_two].lines[0].speakerId', 'narrator');
    expectProblem(problems, 'dialogues.characterSelect[1:select_yeonha].when.characterId', 'haru');
  });

  it('when 키는 characterId / outcome 만 허용한다', () => {
    const data = cloneRaw();
    setField(data.dialogues.characterSelect[0].when, 'mood', 'happy');
    expectProblem(validateGameData(data), 'dialogues.characterSelect[0:select_soha].when.mood', '알 수 없는 키');
  });

  it('when.outcome 은 clear / defeat 중 하나여야 한다', () => {
    const data = cloneRaw();
    setField(data.dialogues.return[0].when, 'outcome', 'draw');
    expectProblem(validateGameData(data), 'dialogues.return[0:clear_sunshower].when.outcome', 'clear');
  });

  it('구조 문제와 교차 참조 문제를 한 번에 모두 보고한다', () => {
    const data = cloneRaw();
    setField(data.meta.rules, 'tickHz', -1);
    data.dungeon.normalRosters[1][0] = 'ghost';
    data.characters[1].startingWeaponId = 'nope';
    const problems = validateGameData(data);
    expectProblem(problems, 'meta.rules.tickHz');
    expectProblem(problems, 'dungeon.normalRosters[1][0]');
    expectProblem(problems, 'characters[1:yeonha].startingWeaponId');
    expect(formatDataProblems(problems)).toContain(`${problems.length}건`);
  });
});

describe('DataManager', () => {
  it('정상 데이터로 생성되며 원본 데이터를 깊게 동결한다', () => {
    const manager = new DataManager(raw);
    expect(Object.isFrozen(manager.data)).toBe(true);
    expect(Object.isFrozen(manager.data.characters[0].stats)).toBe(true);
    expect(Object.isFrozen(manager.data.boss.patterns[0])).toBe(true);
    expect(Object.isFrozen(manager.data.meta.rules.tickOrder)).toBe(true);
    // ES 모듈은 엄격 모드이므로 동결 객체에 대입하면 TypeError
    expect(() => {
      manager.data.characters[0].stats.hp = 999;
    }).toThrow(TypeError);
    expect(Reflect.set(manager.data.meta.rules, 'tickHz', 1)).toBe(false);
    expect(manager.data.characters[0].stats.hp).toBe(raw.characters[0].stats.hp);
  });

  it('입력 객체(JSON import) 자체는 동결하지 않는다', () => {
    new DataManager(raw);
    expect(Object.isFrozen(raw)).toBe(false);
    expect(Object.isFrozen(raw.characters)).toBe(false);
  });

  it('get() 은 같은 인스턴스를 반환한다', () => {
    expect(DataManager.get()).toBe(DataManager.get());
    expect(DataManager.get().data.meta.id).toBe(raw.meta.id);
  });

  it('getX 는 없으면 DataError, findX 는 undefined', () => {
    const manager = new DataManager(raw);
    expect(manager.getCharacter('soha').name).toBe(raw.characters[0].name);
    expect(manager.getWeapon('rain_chime').id).toBe('rain_chime');
    expect(manager.getEnemy('mist_lantern').attack.kind).toBe('ground');
    expect(manager.getUpgrade('mirror_polish').target).toBe(raw.upgrades[1].target);
    expect(manager.getBossPattern('sky_bloom').kind).toBe('ground');
    expect(manager.rules).toBe(manager.data.meta.rules);

    expect(() => manager.getCharacter('haru')).toThrow(DataError);
    expect(() => manager.getWeapon('nope')).toThrow(DataError);
    expect(() => manager.getEnemy('nope')).toThrow(DataError);
    expect(() => manager.getUpgrade('nope')).toThrow(DataError);
    expect(() => manager.getBossPattern('nope')).toThrow(DataError);
    expect(manager.findCharacter('haru')).toBeUndefined();
    expect(manager.findWeapon('nope')).toBeUndefined();
    expect(manager.findEnemy('nope')).toBeUndefined();
    expect(manager.findUpgrade('nope')).toBeUndefined();
    expect(manager.findBossPattern('nope')).toBeUndefined();
  });

  it('선택 가능 캐릭터를 selectableIds 순서로 돌려준다', () => {
    const manager = new DataManager(raw);
    expect(manager.getSelectableCharacters().map((character) => character.id)).toEqual(raw.hub.selectableIds);
  });

  it('createRunCopy 는 동결되지 않은 독립 사본이다', () => {
    const manager = new DataManager(raw);
    const copy = manager.createRunCopy();
    expect(copy).toEqual(manager.data);
    expect(Object.isFrozen(copy)).toBe(false);
    expect(Object.isFrozen(copy.characters[0].stats)).toBe(false);
    copy.characters[0].stats.hp += 100;
    expect(manager.data.characters[0].stats.hp).toBe(raw.characters[0].stats.hp);
  });

  it('잘못된 데이터면 문제 목록을 담은 DataError 를 던진다', () => {
    const data = cloneRaw();
    data.dungeon.bossId = 'other_boss';
    let caught: unknown = null;
    try {
      new DataManager(data);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DataError);
    const problems = caught instanceof DataError ? caught.problems : [];
    expectProblem(problems, 'dungeon.bossId');
  });

  it('deepFreeze 는 중첩 배열/객체를 모두 동결한다', () => {
    const tree = { a: [{ b: 1 }], c: { d: { e: [2] } } };
    deepFreeze(tree);
    expect(Object.isFrozen(tree.a[0])).toBe(true);
    expect(Object.isFrozen(tree.c.d.e)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 지원 값 고정 · 규칙 간 검사 · 강화 적용 사본 검사
// (기대값은 가능한 한 동봉 JSON 에서 계산한다 — 지원 값 = 동봉 JSON 의 현재 값)
// ---------------------------------------------------------------------------

type PathSegment = string | number;

function getAt(root: object, segments: readonly PathSegment[]): unknown {
  let node: unknown = root;
  for (const segment of segments) node = Reflect.get(node as object, segment);
  return node;
}

function setAt(root: object, segments: readonly PathSegment[], value: unknown): void {
  const parent = getAt(root, segments.slice(0, -1)) as object;
  Reflect.set(parent, segments[segments.length - 1], value);
}

/** DataManager 의 문제 경로 표기 (배열 원소에 id 가 있으면 [i:id]) */
function problemPath(root: object, segments: readonly PathSegment[]): string {
  let node: unknown = root;
  let path = '';
  for (const segment of segments) {
    node = Reflect.get(node as object, segment);
    if (typeof segment === 'number') {
      const id: unknown = typeof node === 'object' && node !== null ? Reflect.get(node, 'id') : undefined;
      path += typeof id === 'string' && id !== '' ? `[${segment}:${id}]` : `[${segment}]`;
    } else {
      path = path === '' ? segment : `${path}.${segment}`;
    }
  }
  return path;
}

/** 동봉 JSON 에서 조건에 맞는 첫 원소의 인덱스 (없으면 테스트 전제가 깨진 것이므로 실패) */
function indexWhere<T>(items: readonly T[], predicate: (item: T) => boolean, what: string): number {
  const index = items.findIndex(predicate);
  if (index < 0) throw new Error(`동봉 JSON 에 ${what} 이(가) 없습니다`);
  return index;
}

/** base + perLevel × level 이 valid 를 처음 어기는 레벨 (1..maxLevel, 없으면 0) */
function firstFailingLevel(base: number, perLevel: number, maxLevel: number, valid: (value: number) => boolean): number {
  for (let level = 1; level <= maxLevel; level++) {
    if (!valid(base + perLevel * level)) return level;
  }
  return 0;
}

const PULSE_CHARACTER = indexWhere(raw.characters, (character) => character.skill.type === 'targetPulse', 'targetPulse 스킬 캐릭터');
const MELEE_WEAPON = indexWhere(raw.weapons, (weapon) => weapon.category === 'melee', '근접 무기');
const RANGED_WEAPON = indexWhere(raw.weapons, (weapon) => weapon.category === 'ranged', '원거리 무기');
const CHARGE_ENEMY = indexWhere(raw.enemies, (enemy) => enemy.attack.kind === 'charge', '돌진 적');
const GROUND_ENEMY = indexWhere(raw.enemies, (enemy) => enemy.attack.kind === 'ground', '지면 공격 적');
const LINE_ENEMY = indexWhere(raw.enemies, (enemy) => enemy.attack.kind === 'line', 'line 공격 적');
const CHARGE_PATTERN = indexWhere(raw.boss.patterns, (pattern) => pattern.kind === 'charge', '보스 돌진 패턴');
const GROUND_PATTERN = indexWhere(raw.boss.patterns, (pattern) => pattern.kind === 'ground', '보스 지면 패턴');

/** 현재 구현이 한 값의 동작만 가진 규칙 값의 경로 */
const PINNED_VALUE_PATHS: ReadonlyArray<readonly PathSegment[]> = [
  ['meta', 'rules', 'interiorObstacles'],
  ['meta', 'rules', 'attacks', 'enemyOwnerDeathCancelsShots'],
  ['meta', 'rules', 'attacks', 'allowBodyOverlap'],
  ['meta', 'rules', 'damage', 'critEnabled'],
  ['meta', 'rules', 'run', 'cutInPausesGame'],
  ['hub', 'solo'],
  ['hub', 'partySize'],
  ['hub', 'economy', 'accountWide'],
  ['hub', 'economy', 'shop', 'applyBeforeRefill'],
  ['characters', 0, 'stats', 'critRate'],
  ['characters', 0, 'mascot', 'cosmeticOnly'],
  ['characters', 0, 'mascot', 'hasCollision'],
  ['characters', 0, 'mascot', 'targetable'],
  ['characters', 0, 'mascot', 'canAttack'],
  ['characters', PULSE_CHARACTER, 'skill', 'canClearBullets'],
  ['weapons', MELEE_WEAPON, 'projectileSpeed'],
  ['weapons', RANGED_WEAPON, 'canClearBullets'],
  ['enemies', CHARGE_ENEMY, 'attack', 'erasable'],
  ['enemies', GROUND_ENEMY, 'attack', 'erasable'],
  ['boss', 'baseMovePxS'],
  ['boss', 'patterns', CHARGE_PATTERN, 'erasable'],
  ['boss', 'patterns', GROUND_PATTERN, 'erasable'],
  ['dungeon', 'returnAllowed'],
  ['dungeon', 'killAllForClear'],
  ['dungeon', 'zone'],
  ['dungeon', 'loot', 'starterLocked'],
  ['dungeon', 'loot', 'manualSwitch'],
  ['dungeon', 'loot', 'discardFloorItemsOnRoomExit'],
  ['dungeon', 'loot', 'discardEquippedLootOnReturn'],
];

/**
 * 0(효과 없음)과 1(한 번·한 칸)만 서로 다른 동작으로 구현된 횟수·칸 수 규칙 값의 경로.
 * 2 이상은 1 과 같은 동작이라(순간 판정 1회·슬롯 1칸) 거부한다. 0 의 실제 동작은 tests/data.supportedValues.test.ts.
 */
const ZERO_OR_ONE_PATHS: ReadonlyArray<readonly PathSegment[]> = [
  ['characters', PULSE_CHARACTER, 'skill', 'maxHitsPerEnemyPerPulse'],
  ['enemies', GROUND_ENEMY, 'attack', 'maxHits'],
  ['boss', 'patterns', GROUND_PATTERN, 'maxHitsPerBlast'],
  ['dungeon', 'loot', 'maxLootWeapons'],
];

describe('validateGameData — 0 또는 1 만 지원하는 횟수·칸 수', () => {
  const cases = ZERO_OR_ONE_PATHS.map((segments) => ({ name: problemPath(raw, segments), segments }));

  it.each(cases)('$name: 0 과 1 은 통과하고, 그 밖의 값은 지원하지 않는 값으로 거부한다', ({ name, segments }) => {
    expect([0, 1]).toContain(getAt(raw, segments));
    for (const value of [0, 1]) {
      const data = cloneRaw();
      setAt(data, segments, value);
      expect(validateGameData(data)).toEqual([]);
    }
    for (const value of [2, 3, 0.5, -1]) {
      const data = cloneRaw();
      setAt(data, segments, value);
      const problems = validateGameData(data);
      expectProblem(problems, name, '지원하지 않는 값(현재 구현은 0 또는 1 만 지원)');
      expectProblem(problems, name, `(받은 값: ${value})`);
    }
  });
});

describe('validateGameData — 지원 값 고정 (구현되지 않은 값은 거부)', () => {
  const cases = PINNED_VALUE_PATHS.map((segments) => ({ name: problemPath(raw, segments), segments }));

  it.each(cases)('$name: 동봉 JSON 의 값만 지원하고 다른 값은 거부한다', ({ name, segments }) => {
    const supported = getAt(raw, segments);
    expect(['boolean', 'number']).toContain(typeof supported);
    const data = cloneRaw();
    setAt(data, segments, typeof supported === 'boolean' ? !supported : Number(supported) + 1);
    expectProblem(validateGameData(data), name, `지원하지 않는 값(현재 구현은 ${String(supported)} 만 지원)`);
  });

  it('타입이 틀리면 지원 값 문구 대신 타입 문제를 보고한다', () => {
    const data = cloneRaw();
    setField(data.hub, 'solo', 'yes');
    setField(data.dungeon.loot, 'maxLootWeapons', 'one');
    const problems = validateGameData(data);
    expectProblem(problems, 'hub.solo', 'true/false');
    expectProblem(problems, 'dungeon.loot.maxLootWeapons', '숫자');
    expect(problems.some((problem) => problem.includes('지원하지 않는 값'))).toBe(false);
  });

  it('selectableIds 는 정확히 2명이다 (선택되지 않은 1명이 지킴이, 허브 2열)', () => {
    expect(raw.hub.selectableIds).toHaveLength(2);

    const one = cloneRaw();
    one.hub.selectableIds = one.hub.selectableIds.slice(0, 1);
    expectProblem(validateGameData(one), 'hub.selectableIds', '지원하지 않는 값(현재 구현은 캐릭터 2명 만 지원)');

    const three = cloneRaw();
    const extra = structuredClone(three.characters[0]);
    extra.id = `${extra.id}_extra`;
    extra.mascot.id = `${extra.mascot.id}_extra`;
    three.characters.push(extra);
    three.hub.selectableIds.push(extra.id);
    expectProblem(validateGameData(three), 'hub.selectableIds', '3명');
  });

  it('line 공격의 anglesDeg 는 [0] 하나뿐이다 (예고선이 조준 방향 하나만 그린다)', () => {
    const segments = ['enemies', LINE_ENEMY, 'attack', 'anglesDeg'];
    expect(getAt(raw, segments)).toEqual([0]);
    for (const angles of [[0, 15], [10]]) {
      const data = cloneRaw();
      setAt(data, segments, angles);
      const problems = validateGameData(data);
      expectProblem(problems, problemPath(raw, segments), '지원하지 않는 값(현재 구현은 [0] 만 지원)');
      // 이유: 탄은 항목마다 나가지만 예고선은 한 줄뿐 — 각도 오프셋·여러 갈래는 fan 으로 안내한다
      expectProblem(problems, problemPath(raw, segments), '예고선(aimLine)은 조준 방향 한 줄만 그린다');
      expectProblem(problems, problemPath(raw, segments), 'kind "fan"');
    }
  });

  it('fireRate 는 intervalMs 로 계산한 초당 공격 수와 같아야 한다 (소수 둘째 자리 반올림 허용)', () => {
    const stale = cloneRaw();
    stale.weapons[RANGED_WEAPON].fireRate += 0.5;
    expectProblem(validateGameData(stale), `${problemPath(raw, ['weapons', RANGED_WEAPON])}.fireRate`, 'intervalMs');

    const rounded = cloneRaw();
    for (const weapon of rounded.weapons) weapon.fireRate = Number((1000 / weapon.intervalMs).toFixed(2));
    expect(validateGameData(rounded)).toEqual([]);
  });

  it('캐릭터 기본 무기는 MP 를 쓰지 않는다 (MP 가 모자랄 때 대신 쓰는 무기)', () => {
    for (const character of raw.characters) {
      expect(raw.weapons.find((weapon) => weapon.id === character.startingWeaponId)?.mpCost).toBe(0);
    }
    const starter = indexWhere(raw.weapons, (weapon) => weapon.id === raw.characters[0].startingWeaponId, '기본 무기');
    const data = cloneRaw();
    data.weapons[starter].mpCost = 3;
    const problems = validateGameData(data);
    expectProblem(problems, `${problemPath(raw, ['weapons', starter])}.mpCost`, '지원하지 않는 값(현재 구현은 0 만 지원)');
    expectProblem(problems, `${problemPath(raw, ['weapons', starter])}.mpCost`, problemPath(raw, ['characters', 0]));
  });
});

describe('validateGameData — tickOrder 와 우선순위 플래그', () => {
  const flags = [
    { name: 'skillPriorityOverBasic', segments: ['meta', 'rules', 'run', 'skillPriorityOverBasic'], first: 'skill', second: 'basic' },
    {
      name: 'playerAttacksBeforeEnemyDamage',
      segments: ['meta', 'rules', 'damage', 'playerAttacksBeforeEnemyDamage'],
      first: 'damageEnemies',
      second: 'damagePlayer',
    },
  ];

  it.each(flags)('$name 은 tickOrder 의 $first / $second 순서와 일치해야 한다', ({ segments, first, second }) => {
    const order = raw.meta.rules.tickOrder;
    const flag = getAt(raw, segments);
    expect(flag).toBe(order.indexOf(first) < order.indexOf(second));
    const path = problemPath(raw, segments);

    // 순서만 뒤집으면 플래그와 어긋난다
    const swapped = cloneRaw();
    const swappedOrder = swapped.meta.rules.tickOrder;
    const firstIndex = swappedOrder.indexOf(first);
    const secondIndex = swappedOrder.indexOf(second);
    [swappedOrder[firstIndex], swappedOrder[secondIndex]] = [swappedOrder[secondIndex], swappedOrder[firstIndex]];
    expectProblem(validateGameData(swapped), path, 'tickOrder');

    // 순서와 플래그를 함께 뒤집으면 통과한다 (플래그는 고정하지 않고 tickOrder 와의 일치만 본다)
    setAt(swapped, segments, !flag);
    expect(validateGameData(swapped)).toEqual([]);

    // 플래그만 뒤집어도 어긋난다
    const flagOnly = cloneRaw();
    setAt(flagOnly, segments, !flag);
    expectProblem(validateGameData(flagOnly), path, 'tickOrder');
  });
});

describe('validateGameData — 공격 한 주기 > 0', () => {
  const enemyCases = raw.enemies.map((_, index) => ({ name: problemPath(raw, ['enemies', index]), index }));

  it.each(enemyCases)('$name: windupMs + recoveryMs 가 0 이면 거부한다 (돌진 durationMs 는 벽에서 첫 틱에 끝날 수 있어 주기에 넣지 않음)', ({ name, index }) => {
    expect(raw.enemies[index].windupMs + raw.enemies[index].recoveryMs).toBeGreaterThan(0);

    const zero = cloneRaw();
    zero.enemies[index].windupMs = 0;
    zero.enemies[index].recoveryMs = 0;
    expectProblem(validateGameData(zero), name, '한 주기');

    const minimal = cloneRaw();
    minimal.enemies[index].windupMs = 0;
    minimal.enemies[index].recoveryMs = 1;
    expect(validateGameData(minimal)).toEqual([]);
  });

  /** 패턴 phase 의 주기에 드는 시간을 모두 0 으로 만든다 (있는 키만 바꾸고, 돌진 durationMs 는 그대로 둔다) */
  function zeroCycle(pattern: object, phase: object): void {
    for (const key of ['windupMs', 'windupPerBlastMs', 'recoveryMs']) {
      if (Reflect.has(phase, key)) setField(phase, key, 0);
    }
    const volleys = Reflect.get(phase, 'volleyTimesMs');
    if (Array.isArray(volleys)) setField(phase, 'volleyTimesMs', volleys.map(() => 0));
    if (Reflect.has(pattern, 'gapAfterBlastMs')) setField(pattern, 'gapAfterBlastMs', 0);
  }

  it('보스 패턴의 각 phase 한 주기가 0 이면 그 phase 경로로 거부한다', () => {
    raw.boss.patterns.forEach((_, index) => {
      for (const phaseKey of ['phase1', 'phase2'] as const) {
        const data = cloneRaw();
        const target = data.boss.patterns[index];
        zeroCycle(target, target[phaseKey]);
        expectProblem(validateGameData(data), `${problemPath(raw, ['boss', 'patterns', index])}.${phaseKey}`, '한 주기');
      }
    });
  });

  it('지면 패턴은 폭발 사이 간격(gapAfterBlastMs)도 주기에 넣는다 (폭발 2회 이상)', () => {
    const data = cloneRaw();
    const target = data.boss.patterns[GROUND_PATTERN];
    for (const phaseKey of ['phase1', 'phase2'] as const) {
      expect(Reflect.get(target[phaseKey], 'blasts')).toBeGreaterThan(1);
      zeroCycle(target, target[phaseKey]);
    }
    setField(target, 'gapAfterBlastMs', 1);
    expect(validateGameData(data)).toEqual([]);
  });
});

describe('validateGameData — 적 거리 밴드 폭', () => {
  const tickHz = raw.meta.rules.tickHz;

  it('동봉 JSON 의 움직이는 적은 밴드 폭이 한 틱 이동량 이상이다', () => {
    for (const enemy of raw.enemies) {
      if (enemy.movePxS > 0) expect(enemy.maxPx - enemy.minPx).toBeGreaterThanOrEqual(enemy.movePxS / tickHz);
    }
  });

  it('밴드 폭이 한 틱 이동량보다 좁으면 거부하고, 같으면 통과한다', () => {
    const index = indexWhere(raw.enemies, (enemy) => enemy.movePxS > 0, '움직이는 적');
    const stepPx = raw.enemies[index].movePxS / tickHz;

    const narrow = cloneRaw();
    narrow.enemies[index].maxPx = narrow.enemies[index].minPx + stepPx / 2;
    expectProblem(validateGameData(narrow), `${problemPath(raw, ['enemies', index])}.maxPx`, '한 틱 이동량');

    const exact = cloneRaw();
    exact.enemies[index].maxPx = exact.enemies[index].minPx + stepPx;
    expect(validateGameData(exact)).toEqual([]);
  });

  it('정지형 적(movePxS 0)은 폭 0 밴드도 허용한다', () => {
    const index = indexWhere(raw.enemies, (enemy) => enemy.movePxS === 0, '정지형 적');
    const data = cloneRaw();
    data.enemies[index].maxPx = data.enemies[index].minPx;
    expect(validateGameData(data)).toEqual([]);
  });
});

describe('validateGameData — saveDefault 와 shop.levelStart', () => {
  const economy = raw.hub.economy;

  it('동봉 JSON: 업그레이드 기본 레벨은 levelStart 이고, 키는 통화 + 업그레이드 id 뿐이다', () => {
    for (const upgrade of raw.upgrades) expect(Reflect.get(economy.saveDefault, upgrade.id)).toBe(economy.shop.levelStart);
    expect(Object.keys(economy.saveDefault).sort()).toEqual([economy.currency.id, ...raw.upgrades.map((upgrade) => upgrade.id)].sort());
  });

  it('levelStart 와 다른 업그레이드 기본 레벨은 거부한다', () => {
    const data = cloneRaw();
    data.hub.economy.shop.levelStart = economy.shop.levelStart + 1;
    const problems = validateGameData(data);
    for (const upgrade of raw.upgrades) expectProblem(problems, `hub.economy.saveDefault.${upgrade.id}`, 'levelStart');
  });

  it('levelStart 와 saveDefault 를 함께 바꾸면 통과한다', () => {
    const data = cloneRaw();
    const level = economy.shop.levelStart + 1;
    data.hub.economy.shop.levelStart = level;
    for (const upgrade of raw.upgrades) Reflect.set(data.hub.economy.saveDefault, upgrade.id, level);
    expect(validateGameData(data)).toEqual([]);
  });

  it('통화·업그레이드 어느 쪽도 아닌 saveDefault 키는 거부한다', () => {
    const data = cloneRaw();
    Reflect.set(data.hub.economy.saveDefault, 'ghost_upgrade', 0);
    expectProblem(validateGameData(data), 'hub.economy.saveDefault.ghost_upgrade', '알 수 없는 키');
  });
});

describe('validateGameData — 알 수 없는 키', () => {
  const cases: Array<{ segments: PathSegment[]; key: string }> = [
    { segments: [], key: 'extraSection' },
    { segments: ['meta', 'rules', 'attacks'], key: 'contactDamge' },
    { segments: ['weapons', 0], key: 'critMultiplier' },
    { segments: ['boss'], key: 'phase3AtOrBelowHp' },
    { segments: ['dungeon', 'loot'], key: 'maxLootWeapon' },
  ];

  it.each(cases)('$key 같은 선언되지 않은 키는 경로와 함께 거부한다', ({ segments, key }) => {
    const data = cloneRaw();
    setField(getAt(data, segments) as object, key, 1);
    const parent = problemPath(raw, segments);
    expectProblem(validateGameData(data), parent === '' ? key : `${parent}.${key}`, '알 수 없는 키');
  });
});

describe('validateGameData — defaultKeys', () => {
  const keys = raw.meta.rules.defaultKeys;
  const bindings = buildBindings(new DataManager(raw).rules);
  const attackAux = bindings.codes.attack.filter((code) => code !== keys.attack);
  const skillAux = bindings.codes.skill.filter((code) => code !== keys.skill);
  const dodgeAux = bindings.codes.dodge.filter((code) => code !== keys.dodge);
  const ultimateAux = bindings.codes.ultimate.filter((code) => code !== keys.ultimate);

  it('동봉 JSON 의 기본 키는 서로 다르고 다른 동작의 보조 키와 겹치지 않는다', () => {
    const all = [...keys.move, keys.attack, keys.skill, keys.dodge, keys.ultimate, keys.interact];
    expect(new Set(all).size).toBe(all.length);
    expect(attackAux.length).toBeGreaterThan(0);
    expect(skillAux.length).toBeGreaterThan(0);
    expect(keys.dodge).toBe('KeyL');
    expect(dodgeAux).toContain('KeyC');
    expect(keys.ultimate).toBe('KeyQ');
    expect(ultimateAux).toContain('KeyU');
    for (const aux of [...attackAux, ...skillAux, ...dodgeAux, ...ultimateAux]) expect(all).not.toContain(aux);
  });

  it('KeyboardEvent.code 형식이 아니면 거부하고, 한 글자 키는 바꿔 쓸 코드를 알려 준다', () => {
    const letter = cloneRaw();
    letter.meta.rules.defaultKeys.skill = 'K';
    expectProblem(validateGameData(letter), 'meta.rules.defaultKeys.skill', '"KeyK"');

    const digit = cloneRaw();
    digit.meta.rules.defaultKeys.attack = '1';
    expectProblem(validateGameData(digit), 'meta.rules.defaultKeys.attack', '"Digit1"');

    // Ctrl/Alt/Meta 는 InputManager 가 무시하고, Escape·Tab·F 키는 UI·브라우저가 쓴다
    for (const code of ['ControlLeft', 'AltLeft', 'MetaLeft', 'Escape', 'Tab', 'F5', 'keyj', '']) {
      const data = cloneRaw();
      data.meta.rules.defaultKeys.interact = code;
      expectProblem(validateGameData(data), 'meta.rules.defaultKeys.interact', 'KeyboardEvent.code');
    }
  });

  it('두 동작에 같은 키를 쓰면 뒤쪽 동작 경로로 거부한다', () => {
    const attack = cloneRaw();
    attack.meta.rules.defaultKeys.attack = keys.move[0];
    expectProblem(validateGameData(attack), 'meta.rules.defaultKeys.attack', 'move[0]');

    const interact = cloneRaw();
    interact.meta.rules.defaultKeys.interact = keys.move[3];
    expectProblem(validateGameData(interact), 'meta.rules.defaultKeys.interact', 'move[3]');

    const ultimate = cloneRaw();
    ultimate.meta.rules.defaultKeys.ultimate = keys.skill;
    expectProblem(validateGameData(ultimate), 'meta.rules.defaultKeys.ultimate', 'skill');
  });

  it('InputManager 보조 키를 다른 동작의 기본 키로 쓰면 거부하고, 같은 동작이면 허용한다', () => {
    const interact = cloneRaw();
    interact.meta.rules.defaultKeys.interact = attackAux[0];
    expectProblem(validateGameData(interact), 'meta.rules.defaultKeys.interact', '보조 키');

    const moveUp = cloneRaw();
    moveUp.meta.rules.defaultKeys.move[0] = skillAux[0];
    expectProblem(validateGameData(moveUp), 'meta.rules.defaultKeys.move[0]', 'skill');

    const dodge = cloneRaw();
    dodge.meta.rules.defaultKeys.dodge = attackAux[0];
    expectProblem(validateGameData(dodge), 'meta.rules.defaultKeys.dodge', 'attack');

    const skill = cloneRaw();
    skill.meta.rules.defaultKeys.skill = dodgeAux[0];
    expectProblem(validateGameData(skill), 'meta.rules.defaultKeys.skill', 'dodge');

    const conflict = cloneRaw();
    conflict.meta.rules.defaultKeys.dodge = ultimateAux[0];
    expectProblem(validateGameData(conflict), 'meta.rules.defaultKeys.dodge', 'ultimate');

    const sameAction = cloneRaw();
    sameAction.meta.rules.defaultKeys.attack = attackAux[0];
    sameAction.meta.rules.defaultKeys.skill = skillAux[0];
    sameAction.meta.rules.defaultKeys.dodge = dodgeAux[0];
    sameAction.meta.rules.defaultKeys.ultimate = ultimateAux[0];
    expect(validateGameData(sameAction)).toEqual([]);
  });
});

describe('validateGameData — 궁극기', () => {
  it('공용 무적 시간과 충전 경로별 수치는 양수이고 % 단위 충전량은 100을 넘지 않는다', () => {
    const data = cloneRaw();
    const rules = data.meta.rules.ultimate;
    const keys = Object.keys(rules) as Array<keyof typeof rules>;
    for (const key of keys) rules[key] = 0;
    const problems = validateGameData(data);
    for (const key of keys) expectProblem(problems, 'meta.rules.ultimate.' + key);
    rules.killBonus = 101;
    expectProblem(validateGameData(data), 'meta.rules.ultimate.killBonus', '100');
  });

  it.each([
    { times: [], field: '' },
    { times: [1, 100], field: '[0]' },
    { times: [0, 60, 40], field: '[2]' },
    { times: [0, 100, 100], field: '[2]' },
    { times: [0, 101, 102], field: '[2]' }, // 60Hz에서 둘 다 7틱
    { times: [0, 499], field: '[1]' }, // 500ms 이전이지만 발동은 종료 틱으로 밀린다
    { times: [0, 500], field: '[1]' },
  ])('파동 시각 검증 $times', ({ times, field }) => {
    const data = cloneRaw();
    data.characters[0].ultimate.pulseTimesMs = times;
    expectProblem(validateGameData(data), 'characters[0:soha].ultimate.pulseTimesMs' + field);
  });

  it('개화의 미사용 값과 폭우의 둔화 하한을 구분한다', () => {
    const data = cloneRaw();
    data.characters[0].ultimate.slowPercent = 1;
    data.characters[1].ultimate.slowPercent = 100;
    const problems = validateGameData(data);
    expectProblem(problems, 'characters[0:soha].ultimate.slowPercent');
    expectProblem(problems, 'characters[1:yeonha].ultimate.slowPercent');
    data.characters[0].ultimate.slowPercent = 0;
    data.characters[1].ultimate.slowPercent = 90;
    expect(validateGameData(data)).toEqual([]);
  });

  it('무적·파동·둔화 종료 틱이 안전 정수를 벗어나면 거부한다', () => {
    const data = cloneRaw();
    data.meta.rules.ultimate.invulnerableMs = 1e24;
    data.characters[0].ultimate.duration = 1e24;
    data.characters[1].ultimate.slowLingerMs = 1e24;
    const problems = validateGameData(data);
    expectProblem(problems, 'meta.rules.ultimate.invulnerableMs', '안전 정수');
    expectProblem(problems, 'characters[0:soha].ultimate.duration', '안전 정수');
    expectProblem(problems, 'characters[1:yeonha].ultimate.slowLingerMs', '안전 정수');
  });

  it('지원하지 않는 유형, 필수 필드 누락, 무한대와 알 수 없는 속성을 경로별로 표시한다', () => {
    const data = cloneRaw();
    const ult = data.characters[1].ultimate;
    ult.type = 'dash';
    removeField(ult, 'damage');
    ult.radiusPx = Infinity;
    setField(ult, 'selfCharge', true);
    const problems = validateGameData(data);
    for (const key of ['type', 'damage', 'radiusPx', 'selfCharge']) expectProblem(problems, 'characters[1:yeonha].ultimate.' + key);
  });
});

describe('validateGameData — 업그레이드 비용과 강화 적용 사본', () => {
  const shieldUpgrade = indexWhere(raw.upgrades, (upgrade) => upgrade.target === 'meta.rules.damage.shieldDelayMs', '방어막 지연 업그레이드');
  const hpUpgrade = indexWhere(raw.upgrades, (upgrade) => upgrade.target === 'characters.*.stats.hp', '최대 HP 업그레이드');

  it('업그레이드 비용은 0 이상 안전 정수다 (경계값은 tests/data.safeIntegers.test.ts)', () => {
    for (const upgrade of raw.upgrades) {
      for (const cost of upgrade.costs) expect(Number.isSafeInteger(cost) && cost >= 0).toBe(true);
    }
    const data = cloneRaw();
    data.upgrades[0].costs[0] = 7.5;
    expectProblem(validateGameData(data), `${problemPath(raw, ['upgrades', 0])}.costs[0]`, '정수');
  });

  it('단독 강화가 방어막 지연을 음수로 만들면 처음 어긋나는 레벨 하나만 보고한다', () => {
    const base = raw.meta.rules.damage.shieldDelayMs;
    const upgrade = raw.upgrades[shieldUpgrade];
    const label = problemPath(raw, ['upgrades', shieldUpgrade]);
    for (const perLevel of [-1000, -700]) {
      const level = firstFailingLevel(base, perLevel, upgrade.maxLevel, (value) => value >= 0);
      expect(level).toBeGreaterThan(0);
      const data = cloneRaw();
      data.upgrades[shieldUpgrade].perLevel = perLevel;
      const problems = validateGameData(data);
      expectProblem(problems, `${label} Lv ${level} 적용 후 meta.rules.damage.shieldDelayMs`, '0 이상');
      expect(problems.filter((problem) => problem.startsWith(label))).toHaveLength(1);
    }
  });

  it('단독 강화가 최대 HP 를 0 이하로 만들면 그 캐릭터 경로로 보고한다', () => {
    const upgrade = raw.upgrades[hpUpgrade];
    const perLevel = -3;
    const failures = raw.characters
      .map((character, index) => ({ index, level: firstFailingLevel(character.stats.hp, perLevel, upgrade.maxLevel, (value) => value > 0) }))
      .filter((failure) => failure.level > 0);
    expect(failures.length).toBeGreaterThan(0);
    const firstLevel = Math.min(...failures.map((failure) => failure.level));

    const data = cloneRaw();
    data.upgrades[hpUpgrade].perLevel = perLevel;
    const problems = validateGameData(data);
    for (const failure of failures.filter((entry) => entry.level === firstLevel)) {
      const characterPath = problemPath(raw, ['characters', failure.index]);
      expectProblem(problems, `${problemPath(raw, ['upgrades', hpUpgrade])} Lv ${firstLevel} 적용 후 ${characterPath}.stats.hp`, '0보다 커야');
    }
  });

  it('단독으로는 괜찮지만 모두 최대 레벨일 때 범위를 벗어나는 조합을 보고한다', () => {
    const base = raw.meta.rules.damage.shieldDelayMs;
    const upgrade = raw.upgrades[shieldUpgrade];
    expect(upgrade.perLevel).toBeLessThan(0);
    const remaining = base + upgrade.perLevel * upgrade.maxLevel;
    expect(remaining).toBeGreaterThan(0);

    // 같은 값을 깎는 두 번째 업그레이드: 혼자 최대 레벨이면 (base − remaining) / 2 ≥ 0, 함께면 (remaining − base) / 2 < 0
    const data = cloneRaw();
    const extra = structuredClone(data.upgrades[shieldUpgrade]);
    extra.id = `${extra.id}_extra`;
    extra.perLevel = -(base + remaining) / 2 / extra.maxLevel;
    data.upgrades.push(extra);
    Reflect.set(data.hub.economy.saveDefault, extra.id, data.hub.economy.shop.levelStart);

    const problems = validateGameData(data);
    expectProblem(problems, 'upgrades[*] 전부 최대 레벨', 'meta.rules.damage.shieldDelayMs');
    expect(problems.every((problem) => problem.startsWith('upgrades[*]'))).toBe(true);
    expect(() => new DataManager(data)).toThrow(DataError);
  });
});
