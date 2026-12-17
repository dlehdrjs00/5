import { afterEach, describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataError, DataManager } from '../src/systems/DataManager';
import { GameSession } from '../src/systems/GameSession';
import type { RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';

const manager = new DataManager(raw);
const currencyId = raw.hub.economy.currency.id;

function makeSession(storage: MemoryStorage = new MemoryStorage(), dataManager: DataManager = manager): GameSession {
  const save = new SaveManager({
    saveDefault: dataManager.data.hub.economy.saveDefault,
    storageKey: saveKeyFor(dataManager.data.meta.id),
    storage,
  });
  return new GameSession(dataManager, save);
}

/** 원본 JSON 을 고친 뒤 검증을 통과하는 DataManager 를 만든다 */
function customManager(edit: (data: typeof raw) => void): DataManager {
  const data = structuredClone(raw);
  edit(data);
  return new DataManager(data);
}

function result(patch: Partial<RunResult> = {}): RunResult {
  return {
    outcome: 'clear',
    characterId: 'soha',
    keeperId: 'yeonha',
    shardsEarned: 28,
    roomsCleared: 5,
    roomsTotal: 7,
    ...patch,
  };
}

afterEach(() => {
  GameSession.resetInstanceForTests();
});

describe('캐릭터 선택 / 찻집 지킴이', () => {
  it('첫 방문에는 기본 선택이 없고(playerChoice) 출격할 수 없다', () => {
    const session = makeSession();
    expect(session.computeDefaultSelection()).toBeNull();
    expect(session.applyDefaultSelection()).toBeNull();
    expect(session.selectedCharacterId).toBeNull();
    expect(session.keeperId).toBeNull();
    expect(() => session.startRun(1)).toThrow();
  });

  it('지킴이는 선택되지 않은 캐릭터 (partySize 1)', () => {
    const session = makeSession();
    expect(session.keeperFor('soha')).toBe('yeonha');
    expect(session.keeperFor('yeonha')).toBe('soha');
    expect(session.keeperFor(null)).toBeNull();
    expect(session.keeperFor('haru')).toBeNull();
  });

  it('selectCharacter 는 선택 가능 캐릭터만 받고 lastSelectedId 를 저장한다', () => {
    const session = makeSession();
    session.selectCharacter('yeonha');
    expect(session.selectedCharacterId).toBe('yeonha');
    expect(session.keeperId).toBe('soha');
    expect(session.save.data.hub.lastSelectedId).toBe('yeonha');
    expect(() => session.selectCharacter('haru')).toThrow(DataError);
    expect(session.selectedCharacterId).toBe('yeonha');
  });

  it('소하로 출격하면 다음 기본 선택은 직전 지킴이인 연하 (previousKeeper), 재선택 허용', () => {
    const storage = new MemoryStorage();
    const first = makeSession(storage);
    first.selectCharacter('soha');
    const info = first.startRun(1234);
    expect(info.characterId).toBe('soha');
    expect(info.keeperId).toBe('yeonha');
    expect(info.seed).toBe(1234);
    expect(first.save.data.hub.lastKeeperId).toBe('yeonha');

    // 같은 세션에서 허브로 돌아온 경우
    expect(first.applyDefaultSelection()).toBe('yeonha');
    // 새로고침 후(새 세션, 같은 저장소)에도 동일
    const second = makeSession(storage);
    expect(second.computeDefaultSelection()).toBe('yeonha');
    expect(second.applyDefaultSelection()).toBe('yeonha');
    expect(second.keeperId).toBe('soha');
    second.selectCharacter('soha');
    expect(second.selectedCharacterId).toBe('soha');
  });

  it('저장된 지킴이가 선택 불가 캐릭터면 기본 선택은 null', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.save.updateHub({ lastKeeperId: 'haru' });
    expect(session.computeDefaultSelection()).toBeNull();
  });

  it('allowReselect=false 면 다른 캐릭터로 바꿀 수 없다', () => {
    const session = makeSession(
      new MemoryStorage(),
      customManager((data) => {
        data.hub.allowReselect = false;
      }),
    );
    session.selectCharacter('soha');
    session.selectCharacter('soha');
    expect(() => session.selectCharacter('yeonha')).toThrow();
    expect(session.selectedCharacterId).toBe('soha');
  });
});

describe('출격 (startRun)', () => {
  it('runData 는 현재 업그레이드가 적용된 새 사본이며 원본은 그대로다', () => {
    const session = makeSession();
    session.save.setNumber(currencyId, 100);
    expect(session.buyUpgrade('dew_tea').ok).toBe(true);
    expect(session.buyUpgrade('mirror_polish').ok).toBe(true);
    expect(session.getUpgradeLevel('dew_tea')).toBe(1);
    expect(session.getUpgradeLevels()).toEqual({ dew_tea: 1, mirror_polish: 1, hydrangea_tea: 0 });

    session.selectCharacter('yeonha');
    const first = session.startRun(7);
    const second = session.startRun(7);
    const base = session.data;
    expect(first.runData).not.toBe(second.runData);
    expect(Object.isFrozen(first.runData)).toBe(false);
    first.runData.characters.forEach((character, index) => {
      expect(character.stats.hp).toBe(base.characters[index].stats.hp + 1);
    });
    expect(first.runData.meta.rules.damage.shieldDelayMs).toBe(base.meta.rules.damage.shieldDelayMs - 250);
    expect(base.characters[0].stats.hp).toBe(raw.characters[0].stats.hp);
    expect(session.previewRunData()).toEqual(first.runData);
    expect(session.activeRun).toBe(second);
  });

  it('시드를 생략하면 uint32 무작위 시드, 지정 시드는 uint32 로 정규화', () => {
    const session = makeSession();
    session.selectCharacter('soha');
    const seed = session.startRun().seed;
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(seed).toBeLessThan(2 ** 32);
    expect(session.startRun(-1).seed).toBe(2 ** 32 - 1);
    expect(() => session.startRun(Number.NaN)).toThrow(RangeError);
  });

  it('알 수 없는 업그레이드 id 의 레벨 조회는 DataError', () => {
    expect(() => makeSession().getUpgradeLevel('golden_teapot')).toThrow(DataError);
  });
});

describe('귀환 정산 (grantAt: returnOnce)', () => {
  it('정산은 1회만: 두 번째 consume 은 null 이고 지갑은 그대로다', () => {
    const session = makeSession();
    session.selectCharacter('soha');
    session.startRun(3);
    session.finishRun(result({ shardsEarned: 28 }));
    expect(session.hasPendingReturn).toBe(true);
    expect(session.activeRun).toBeNull();
    expect(session.peekPendingReturn()?.shardsEarned).toBe(28);

    const summary = session.consumePendingReturn();
    const expectedGrant = Math.floor(28 * raw.hub.economy.reward.clearRetention);
    expect(summary).toEqual({ result: result({ shardsEarned: 28 }), granted: expectedGrant, walletAfter: expectedGrant });
    expect(session.getCurrency()).toBe(expectedGrant);
    expect(session.hasPendingReturn).toBe(false);

    expect(session.consumePendingReturn()).toBeNull();
    expect(session.getCurrency()).toBe(expectedGrant);
  });

  it('패배 시 deathRetention 을 적용해 내림한다', () => {
    const session = makeSession(
      new MemoryStorage(),
      customManager((data) => {
        data.hub.economy.reward.deathRetention = 0.5;
      }),
    );
    session.finishRun(result({ outcome: 'defeat', shardsEarned: 9 }));
    expect(session.consumePendingReturn()?.granted).toBe(4);
    expect(session.getCurrency()).toBe(4);
  });

  it('정산 결과는 저장소에 남는다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.finishRun(result({ shardsEarned: 12 }));
    session.consumePendingReturn();
    expect(makeSession(storage).getCurrency()).toBe(12);
  });

  it('정산되지 않은 결과가 있으면 다음 출격/귀환 때 먼저 정산해 보상을 잃지 않는다', () => {
    const session = makeSession();
    session.selectCharacter('soha');
    session.finishRun(result({ shardsEarned: 4 }));
    session.startRun(1);
    expect(session.hasPendingReturn).toBe(false);
    expect(session.getCurrency()).toBe(4);

    session.finishRun(result({ shardsEarned: 5 }));
    session.finishRun(result({ shardsEarned: 6 }));
    expect(session.getCurrency()).toBe(9);
    expect(session.consumePendingReturn()?.walletAfter).toBe(15);
  });

  it('비정상 보상 값은 0 으로 정산한다', () => {
    const session = makeSession();
    session.finishRun(result({ shardsEarned: -10 }));
    expect(session.consumePendingReturn()?.granted).toBe(0);
    expect(session.getCurrency()).toBe(0);
  });
});

describe('초기화 / 싱글톤 / 대사 연동', () => {
  it('resetSave 는 저장을 초기화하고 선택과 보류 결과를 비운다', () => {
    const session = makeSession();
    session.save.setNumber(currencyId, 30);
    session.selectCharacter('soha');
    session.startRun(1);
    session.finishRun(result());
    session.resetSave();
    expect(session.getCurrency()).toBe(raw.hub.economy.saveDefault.weather_shard);
    expect(session.selectedCharacterId).toBeNull();
    expect(session.hasPendingReturn).toBe(false);
    expect(session.activeRun).toBeNull();
    expect(session.save.data.hub.lastKeeperId).toBeNull();
    expect(session.computeDefaultSelection()).toBeNull();
  });

  it('get() 은 싱글톤이며 resetInstanceForTests 후 새로 만든다', () => {
    const first = GameSession.get();
    expect(GameSession.get()).toBe(first);
    expect(first.dataManager).toBe(DataManager.get());
    expect(first.save.storageKey).toBe(saveKeyFor(raw.meta.id));
    expect(first.save.storageKind).toBe('memory');
    GameSession.resetInstanceForTests();
    expect(GameSession.get()).not.toBe(first);
  });

  it('세션의 대사 관리자는 같은 저장을 공유한다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.selectCharacter('soha');
    const entry = session.dialogue.pick('characterSelect', { selectedCharacterId: session.selectedCharacterId, outcome: null });
    expect(entry?.when.characterId).toBe('soha');
    expect(makeSession(storage).save.data.hub.dialogueCursors.characterSelect).toBe(session.save.data.hub.dialogueCursors.characterSelect);
  });
});
