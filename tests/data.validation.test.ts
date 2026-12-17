import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataError, DataManager, deepFreeze, formatDataProblems, validateGameData } from '../src/systems/DataManager';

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
