import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { StorageLike } from '../src/systems/SaveManager';

const saveDefault: Record<string, number> = raw.hub.economy.saveDefault;
const currencyId = raw.hub.economy.currency.id;
const storageKey = saveKeyFor(raw.meta.id);

function makeSave(storage: StorageLike | null = new MemoryStorage()): SaveManager {
  return new SaveManager({ saveDefault, storageKey, storage });
}

/** storage 옵션을 생략한 생성 (globalThis.localStorage → 없거나 예외면 메모리) */
function makeSaveWithDefaultStorage(): SaveManager {
  return new SaveManager({ saveDefault, storageKey });
}

function silenceWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}

const DEFAULT_HUB = { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn: null };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('저장 키 / 기본값', () => {
  it('저장 키는 meta.id 에서 파생된다', () => {
    expect(saveKeyFor('sunshower_mvp')).toBe('sunshower_mvp.save.v1');
    expect(storageKey).toBe(`${raw.meta.id}.save.v1`);
  });

  it('비어 있는 저장소에서는 saveDefault 구조의 기본값으로 시작한다', () => {
    const save = makeSave();
    expect(save.data).toEqual({ version: 1, economy: saveDefault, hub: DEFAULT_HUB });
    expect(save.loadIssues).toEqual([]);
    expect(save.storageKind).toBe('injected');
    expect(save.getNumber(currencyId)).toBe(saveDefault[currencyId]);
  });

  it('data 는 동결된 스냅샷이다', () => {
    const save = makeSave();
    expect(Object.isFrozen(save.data)).toBe(true);
    expect(Object.isFrozen(save.data.economy)).toBe(true);
    expect(Object.isFrozen(save.data.hub.dialogueCursors)).toBe(true);
    expect(() => {
      save.data.economy[currencyId] = 999;
    }).toThrow(TypeError);
  });
});

describe('저장/불러오기', () => {
  it('변경은 즉시 저장되어 새 인스턴스에서도 유지된다', () => {
    const storage = new MemoryStorage();
    const save = makeSave(storage);
    save.setNumber(currencyId, 12);
    expect(save.addNumber(currencyId, 4)).toBe(16);
    save.setNumber('dew_tea', 2);
    save.updateHub({ lastKeeperId: 'yeonha', lastSelectedId: 'soha', dialogueCursors: { hubEnter: 1 } });
    save.updateHub({ hubLineCursors: { soha: 2 }, dialogueCursors: { return: 1 } });
    const pending = { outcome: 'clear', characterId: 'soha', keeperId: 'yeonha', shardsEarned: 24, roomsCleared: 4, roomsTotal: 5 };
    save.updateHub({ pendingReturn: pending });

    const reloaded = makeSave(storage);
    expect(reloaded.data).toEqual({
      version: 1,
      economy: { ...saveDefault, [currencyId]: 16, dew_tea: 2 },
      hub: {
        lastKeeperId: 'yeonha',
        lastSelectedId: 'soha',
        dialogueCursors: { hubEnter: 1, return: 1 },
        hubLineCursors: { soha: 2 },
        pendingReturn: pending,
      },
    });
    expect(reloaded.loadIssues).toEqual([]);
    expect(Object.isFrozen(reloaded.data.hub.pendingReturn)).toBe(true);

    save.updateHub({ pendingReturn: null });
    expect(makeSave(storage).data.hub.pendingReturn).toBeNull();
  });

  it('pendingReturn 필드가 없는 기존 저장(버전 1)은 null 로 읽고 복구 내역으로 세지 않는다', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      storageKey,
      JSON.stringify({
        version: 1,
        economy: { ...saveDefault, [currencyId]: 7 },
        hub: { lastKeeperId: 'soha', lastSelectedId: 'yeonha', dialogueCursors: {}, hubLineCursors: {} },
      }),
    );
    const save = makeSave(storage);
    expect(save.data.hub.pendingReturn).toBeNull();
    expect(save.loadIssues).toEqual([]);
    expect(save.getNumber(currencyId)).toBe(7);
  });

  it('updateEconomy 는 여러 값을 한 번에 저장한다', () => {
    const storage = new MemoryStorage();
    const setItem = vi.spyOn(storage, 'setItem');
    const save = makeSave(storage);
    save.updateEconomy({ [currencyId]: 3, mirror_polish: 1 });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(save.getNumber('mirror_polish')).toBe(1);
  });

  it('load() 는 저장소를 다시 읽는다', () => {
    const storage = new MemoryStorage();
    const save = makeSave(storage);
    makeSave(storage).setNumber(currencyId, 77);
    expect(save.getNumber(currencyId)).toBe(saveDefault[currencyId]);
    save.load();
    expect(save.getNumber(currencyId)).toBe(77);
  });

  it('reset() 은 기본값으로 되돌리고 저장 기록을 지운다', () => {
    const storage = new MemoryStorage();
    const save = makeSave(storage);
    save.setNumber(currencyId, 40);
    save.updateHub({ lastKeeperId: 'soha' });
    const data = save.reset();
    expect(data).toEqual({ version: 1, economy: saveDefault, hub: DEFAULT_HUB });
    expect(storage.getItem(storageKey)).toBeNull();
    expect(makeSave(storage).getNumber(currencyId)).toBe(saveDefault[currencyId]);
  });
});

describe('저장 손상 복구', () => {
  it('깨진 JSON 은 기본값으로 복구하고 경고한다', () => {
    const warn = silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, '{"version":1,"economy":{"weather_shard":5');
    const save = makeSave(storage);
    expect(save.data).toEqual({ version: 1, economy: saveDefault, hub: DEFAULT_HUB });
    expect(save.loadIssues.join('\n')).toContain('JSON');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('NaN 리터럴이 든 저장 문자열도 기본값으로 복구한다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, '{"version":1,"economy":{"weather_shard":NaN}}');
    expect(makeSave(storage).getNumber(currencyId)).toBe(saveDefault[currencyId]);
  });

  it('음수·null(NaN 직렬화)·비숫자 값은 해당 키만 기본값으로 복구하고 나머지는 유지한다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(
      storageKey,
      JSON.stringify({
        version: 1,
        economy: { weather_shard: -5, dew_tea: '3', mirror_polish: Number.NaN, hydrangea_tea: 1, bogus: 9 },
        hub: { lastKeeperId: 'yeonha', lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {} },
      }),
    );
    const save = makeSave(storage);
    expect(save.data.economy).toEqual({ ...saveDefault, hydrangea_tea: 1 });
    expect(Object.hasOwn(save.data.economy, 'bogus')).toBe(false);
    expect(save.data.hub.lastKeeperId).toBe('yeonha');
    const issues = save.loadIssues.join('\n');
    expect(issues).toContain('economy.weather_shard');
    expect(issues).toContain('economy.dew_tea');
    expect(issues).toContain('economy.mirror_polish');
  });

  it('버전이 다르면 기본값으로 복구한다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, JSON.stringify({ version: 2, economy: { weather_shard: 50 }, hub: DEFAULT_HUB }));
    const save = makeSave(storage);
    expect(save.getNumber(currencyId)).toBe(saveDefault[currencyId]);
    expect(save.loadIssues.join('\n')).toContain('버전');
  });

  it('필드가 빠지면 기본값으로 채운다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, JSON.stringify({ version: 1, economy: { weather_shard: 20 } }));
    const save = makeSave(storage);
    expect(save.data).toEqual({ version: 1, economy: { ...saveDefault, weather_shard: 20 }, hub: DEFAULT_HUB });
    const issues = save.loadIssues.join('\n');
    expect(issues).toContain('economy.dew_tea');
    expect(issues).toContain('hub');
  });

  it('객체가 아닌 저장 값은 기본값으로 복구한다', () => {
    silenceWarn();
    for (const text of ['[]', '42', '"save"', 'null']) {
      const storage = new MemoryStorage();
      storage.setItem(storageKey, text);
      expect(makeSave(storage).data).toEqual({ version: 1, economy: saveDefault, hub: DEFAULT_HUB });
    }
  });

  it('허브 진행 값을 정리한다 (비정상 id → null, 잘못된 커서 제거)', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(
      storageKey,
      JSON.stringify({
        version: 1,
        economy: saveDefault,
        hub: {
          lastKeeperId: 42,
          lastSelectedId: '',
          dialogueCursors: { hubEnter: 1, characterSelect: -1, return: 1.5, beforeDeparture: 'x' },
          hubLineCursors: JSON.parse('{"soha":2,"__proto__":1}'),
        },
      }),
    );
    const save = makeSave(storage);
    expect(save.data.hub).toEqual({
      lastKeeperId: null,
      lastSelectedId: null,
      dialogueCursors: { hubEnter: 1 },
      hubLineCursors: { soha: 2 },
      pendingReturn: null,
    });
    expect(Object.getPrototypeOf(save.data.hub.hubLineCursors)).toBe(Object.prototype);
  });

  it('economy 값은 0 이상 안전 정수만 유효: 소수는 내림, 안전 정수 초과는 기본값이며 모두 복구 내역에 남는다', () => {
    silenceWarn();
    const [levelA, levelB, levelC] = raw.upgrades.map((upgrade) => upgrade.id);
    const storage = new MemoryStorage();
    storage.setItem(
      storageKey,
      JSON.stringify({
        version: 1,
        economy: { ...saveDefault, [currencyId]: 3.5, [levelA]: 1e21, [levelB]: 2.9, [levelC]: Number.MAX_SAFE_INTEGER + 2 },
        hub: DEFAULT_HUB,
      }),
    );
    const save = makeSave(storage);
    expect(save.getNumber(currencyId)).toBe(3);
    expect(save.getNumber(levelA)).toBe(saveDefault[levelA]);
    expect(save.getNumber(levelB)).toBe(2);
    expect(save.getNumber(levelC)).toBe(saveDefault[levelC]);
    const issues = save.loadIssues.join('\n');
    expect(issues).toContain(`economy.${currencyId}: 소수 값(3.5) → 내림 3`);
    expect(issues).toContain(`economy.${levelA}: 안전 정수 범위를 넘는 값(1e+21)`);
    expect(issues).toContain(`economy.${levelB}: 소수 값(2.9) → 내림 2`);
    expect(issues).toContain(`economy.${levelC}: 안전 정수 범위를 넘는 값`);
    for (const value of Object.values(save.data.economy)) expect(Number.isSafeInteger(value)).toBe(true);
  });

  it('지갑 1e21 은 기본값으로 복구되어 이후 정산이 정확히 더해지고, 최대 안전 정수는 그대로 유지된다', () => {
    const warn = silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, JSON.stringify({ version: 1, economy: { ...saveDefault, [currencyId]: 1e21 }, hub: DEFAULT_HUB }));
    const save = makeSave(storage);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(save.getNumber(currencyId))).toBe(String(saveDefault[currencyId]));
    expect(save.addNumber(currencyId, 4)).toBe(saveDefault[currencyId] + 4);

    const edge = new MemoryStorage();
    edge.setItem(storageKey, JSON.stringify({ version: 1, economy: { ...saveDefault, [currencyId]: Number.MAX_SAFE_INTEGER }, hub: DEFAULT_HUB }));
    const edgeSave = makeSave(edge);
    expect(edgeSave.getNumber(currencyId)).toBe(Number.MAX_SAFE_INTEGER);
    expect(edgeSave.loadIssues).toEqual([]);
  });

  it('형태가 틀린 pendingReturn 은 버리고(null) 복구 내역에 남긴다. 소수 수량은 내림한다', () => {
    silenceWarn();
    const valid = { outcome: 'clear', characterId: 'soha', keeperId: 'yeonha', shardsEarned: 12, roomsCleared: 3, roomsTotal: 5 };
    const missingKeeper: Record<string, unknown> = { ...valid };
    delete missingKeeper.keeperId;
    const cases: Array<[unknown, string]> = [
      ['broken', 'hub.pendingReturn:'],
      [[valid], 'hub.pendingReturn:'],
      [{ ...valid, outcome: 3 }, 'hub.pendingReturn.outcome'],
      [{ ...valid, characterId: '' }, 'hub.pendingReturn.characterId'],
      [{ ...valid, keeperId: 5 }, 'hub.pendingReturn.keeperId'],
      [missingKeeper, 'hub.pendingReturn.keeperId'],
      [{ ...valid, shardsEarned: -3 }, 'hub.pendingReturn.shardsEarned'],
      [{ ...valid, roomsTotal: 1e21 }, 'hub.pendingReturn.roomsTotal'],
      [{ ...valid, roomsCleared: '3' }, 'hub.pendingReturn.roomsCleared'],
    ];
    for (const [pendingReturn, issue] of cases) {
      const storage = new MemoryStorage();
      storage.setItem(storageKey, JSON.stringify({ version: 1, economy: saveDefault, hub: { ...DEFAULT_HUB, pendingReturn } }));
      const save = makeSave(storage);
      expect(save.data.hub.pendingReturn).toBeNull();
      expect(save.loadIssues.join('\n')).toContain(issue);
    }

    const storage = new MemoryStorage();
    storage.setItem(
      storageKey,
      JSON.stringify({ version: 1, economy: saveDefault, hub: { ...DEFAULT_HUB, pendingReturn: { ...valid, shardsEarned: 12.7 } } }),
    );
    const save = makeSave(storage);
    expect(save.data.hub.pendingReturn).toEqual(valid);
    expect(save.loadIssues.join('\n')).toContain('hub.pendingReturn.shardsEarned: 소수 값(12.7) → 내림 12');
  });

  it('저장소 읽기 예외는 임시 기본값으로 시작하고 저장 불가(읽기 실패)로 알린다 — 복구 내역으로 세지 않는다', () => {
    const warn = silenceWarn();
    const storage: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const save = makeSave(storage);
    expect(save.data.economy).toEqual(saveDefault);
    // 읽지 못했을 뿐 고친 값이 없으므로 '저장 데이터를 복구했어요' 안내 대상이 아니다
    expect(save.loadIssues).toEqual([]);
    expect(save.lastReadFailed).toBe(true);
    expect(save.canPersist).toBe(false);
    expect(save.lastWriteFailed).toBe(false);
    expect(warn.mock.calls.some((call) => String(call[0]).includes('저장소를 읽을 수 없습니다'))).toBe(true);
  });
});

describe('저장 실패 / 저장소 대체', () => {
  it('저장 실패 시 경고하고 메모리 상태를 유지한다', () => {
    const warn = silenceWarn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    const save = makeSave(storage);
    expect(save.canPersist).toBe(true);
    expect(save.lastWriteFailed).toBe(false);
    save.setNumber(currencyId, 9);
    expect(warn).toHaveBeenCalled();
    expect(save.getNumber(currencyId)).toBe(9);
    expect(save.lastWriteFailed).toBe(true);
    expect(save.canPersist).toBe(false);
    save.updateHub({ lastKeeperId: 'soha' });
    expect(save.data.hub.lastKeeperId).toBe('soha');
  });

  it('쓰기가 다시 성공하면 저장 실패 상태가 풀리고 메모리에만 있던 변경도 함께 기록된다', () => {
    silenceWarn();
    const backing = new MemoryStorage();
    let full = true;
    const storage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (full) throw new Error('QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const save = makeSave(storage);
    save.setNumber(currencyId, 6);
    expect(save.lastWriteFailed).toBe(true);
    expect(backing.getItem(storageKey)).toBeNull();
    full = false;
    save.updateHub({ lastKeeperId: 'yeonha' });
    expect(save.lastWriteFailed).toBe(false);
    expect(save.canPersist).toBe(true);
    const reloaded = makeSave(backing);
    expect(reloaded.getNumber(currencyId)).toBe(6);
    expect(reloaded.data.hub.lastKeeperId).toBe('yeonha');
  });

  it('reset 의 지우기가 실패해도 저장 실패 상태로 알린다', () => {
    silenceWarn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const save = makeSave(storage);
    expect(save.reset()).toEqual({ version: 1, economy: saveDefault, hub: DEFAULT_HUB });
    expect(save.lastWriteFailed).toBe(true);
    expect(save.canPersist).toBe(false);
  });

  it('localStorage 가 없으면 메모리 저장소로 동작한다 (node 환경, 저장 불가로 공개)', () => {
    const save = makeSaveWithDefaultStorage();
    expect(save.storageKind).toBe('memory');
    expect(save.canPersist).toBe(false);
    save.setNumber(currencyId, 5);
    expect(save.getNumber(currencyId)).toBe(5);
    expect(save.lastWriteFailed).toBe(false);
    expect(save.canPersist).toBe(false);
  });

  it('storage: null 이면 메모리 저장소', () => {
    const save = makeSave(null);
    expect(save.storageKind).toBe('memory');
    expect(save.canPersist).toBe(false);
  });

  it('globalThis.localStorage 가 있으면 사용한다', () => {
    const fake = new MemoryStorage();
    vi.stubGlobal('localStorage', fake);
    const save = makeSaveWithDefaultStorage();
    expect(save.storageKind).toBe('localStorage');
    expect(save.canPersist).toBe(true);
    save.setNumber(currencyId, 21);
    expect(JSON.parse(fake.getItem(storageKey) ?? '{}')).toMatchObject({ version: 1, economy: { [currencyId]: 21 } });
  });

  it('localStorage 접근이 예외를 던지면 메모리 저장소로 대체한다', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      const save = makeSaveWithDefaultStorage();
      expect(save.storageKind).toBe('memory');
      expect(save.canPersist).toBe(false);
      save.setNumber(currencyId, 1);
      expect(save.getNumber(currencyId)).toBe(1);
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});

describe('값 검증', () => {
  it('saveDefault 에 없는 키나 비정상 값은 거부한다', () => {
    const save = makeSave();
    expect(() => save.setNumber('unknown_key', 1)).toThrow(RangeError);
    expect(() => save.setNumber(currencyId, -1)).toThrow(RangeError);
    expect(() => save.setNumber(currencyId, Number.NaN)).toThrow(RangeError);
    expect(() => save.addNumber(currencyId, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => save.addNumber(currencyId, -1)).toThrow(RangeError);
    expect(save.getNumber(currencyId)).toBe(saveDefault[currencyId]);
    expect(save.getNumber('unknown_key')).toBe(0);
  });

  it('허브 커서는 0 이상의 정수, id 는 문자열 또는 null 만 허용한다', () => {
    const save = makeSave();
    expect(() => save.updateHub({ dialogueCursors: { hubEnter: -1 } })).toThrow(RangeError);
    expect(() => save.updateHub({ hubLineCursors: { soha: 0.5 } })).toThrow(RangeError);
    expect(() => save.updateHub({ lastKeeperId: '' })).toThrow(TypeError);
    save.updateHub({ lastKeeperId: 'soha' });
    save.updateHub({ lastKeeperId: null });
    expect(save.data.hub.lastKeeperId).toBeNull();
  });

  it('economy 인자는 0 이상 안전 정수만 받는다 (소수·안전 정수 초과는 RangeError 이며 아무것도 바뀌지 않는다)', () => {
    const storage = new MemoryStorage();
    const setItem = vi.spyOn(storage, 'setItem');
    const save = makeSave(storage);
    const upgradeId = raw.upgrades[0].id;
    expect(() => save.setNumber(currencyId, 3.5)).toThrow(RangeError);
    expect(() => save.setNumber(currencyId, Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(() => save.setNumber(currencyId, 1e21)).toThrow(RangeError);
    expect(() => save.updateEconomy({ [currencyId]: 1, [upgradeId]: 0.5 })).toThrow(RangeError);
    expect(() => save.addNumber(currencyId, 0.5)).toThrow(RangeError);
    expect(() => save.addNumber(currencyId, 1e21)).toThrow(RangeError);
    expect(setItem).not.toHaveBeenCalled();
    expect(save.data.economy).toEqual(saveDefault);

    save.setNumber(currencyId, Number.MAX_SAFE_INTEGER);
    expect(() => save.addNumber(currencyId, 1)).toThrow(RangeError);
    expect(save.getNumber(currencyId)).toBe(Number.MAX_SAFE_INTEGER);
    expect(save.addNumber(currencyId, -Number.MAX_SAFE_INTEGER)).toBe(0);
  });

  it('pendingReturn 인자는 런 결과 형태(문자열 id, 0 이상 안전 정수 수량)만 받는다', () => {
    const save = makeSave();
    const valid = { outcome: 'defeat', characterId: 'yeonha', keeperId: null, shardsEarned: 9, roomsCleared: 2, roomsTotal: 5 };
    expect(() => save.updateHub({ pendingReturn: { ...valid, outcome: '' } })).toThrow(TypeError);
    expect(() => save.updateHub({ pendingReturn: { ...valid, characterId: '' } })).toThrow(TypeError);
    expect(() => save.updateHub({ pendingReturn: { ...valid, keeperId: '' } })).toThrow(TypeError);
    expect(() => save.updateHub({ pendingReturn: { ...valid, shardsEarned: 1.5 } })).toThrow(RangeError);
    expect(() => save.updateHub({ pendingReturn: { ...valid, roomsTotal: -1 } })).toThrow(RangeError);
    expect(save.data.hub.pendingReturn).toBeNull();
    save.updateHub({ pendingReturn: valid });
    expect(save.data.hub.pendingReturn).toEqual(valid);
    expect(save.data.hub.pendingReturn).not.toBe(valid);
  });

  it('잘못된 saveDefault 로는 생성할 수 없다', () => {
    expect(() => new SaveManager({ saveDefault: { coin: -1 }, storageKey, storage: new MemoryStorage() })).toThrow(RangeError);
    expect(() => new SaveManager({ saveDefault: { coin: 0.5 }, storageKey, storage: new MemoryStorage() })).toThrow(RangeError);
    expect(() => new SaveManager({ saveDefault: { coin: 1e21 }, storageKey, storage: new MemoryStorage() })).toThrow(RangeError);
    expect(() => new SaveManager({ saveDefault, storageKey: '', storage: new MemoryStorage() })).toThrow(TypeError);
  });
});

describe('MemoryStorage', () => {
  it('getItem/setItem/removeItem', () => {
    const storage = new MemoryStorage();
    expect(storage.getItem('a')).toBeNull();
    storage.setItem('a', '1');
    expect(storage.getItem('a')).toBe('1');
    expect(storage.size).toBe(1);
    storage.removeItem('a');
    expect(storage.getItem('a')).toBeNull();
  });
});
