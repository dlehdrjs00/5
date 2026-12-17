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

const DEFAULT_HUB = { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {} };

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

    const reloaded = makeSave(storage);
    expect(reloaded.data).toEqual({
      version: 1,
      economy: { ...saveDefault, [currencyId]: 16, dew_tea: 2 },
      hub: {
        lastKeeperId: 'yeonha',
        lastSelectedId: 'soha',
        dialogueCursors: { hubEnter: 1, return: 1 },
        hubLineCursors: { soha: 2 },
      },
    });
    expect(reloaded.loadIssues).toEqual([]);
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
    });
    expect(Object.getPrototypeOf(save.data.hub.hubLineCursors)).toBe(Object.prototype);
  });

  it('저장소 읽기 예외는 기본값으로 시작한다', () => {
    silenceWarn();
    const storage: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const save = makeSave(storage);
    expect(save.data.economy).toEqual(saveDefault);
    expect(save.loadIssues.length).toBe(1);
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
    save.setNumber(currencyId, 9);
    expect(warn).toHaveBeenCalled();
    expect(save.getNumber(currencyId)).toBe(9);
    save.updateHub({ lastKeeperId: 'soha' });
    expect(save.data.hub.lastKeeperId).toBe('soha');
  });

  it('localStorage 가 없으면 메모리 저장소로 동작한다 (node 환경)', () => {
    const save = makeSaveWithDefaultStorage();
    expect(save.storageKind).toBe('memory');
    save.setNumber(currencyId, 5);
    expect(save.getNumber(currencyId)).toBe(5);
  });

  it('storage: null 이면 메모리 저장소', () => {
    expect(makeSave(null).storageKind).toBe('memory');
  });

  it('globalThis.localStorage 가 있으면 사용한다', () => {
    const fake = new MemoryStorage();
    vi.stubGlobal('localStorage', fake);
    const save = makeSaveWithDefaultStorage();
    expect(save.storageKind).toBe('localStorage');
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

  it('잘못된 saveDefault 로는 생성할 수 없다', () => {
    expect(() => new SaveManager({ saveDefault: { coin: -1 }, storageKey, storage: new MemoryStorage() })).toThrow(RangeError);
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
