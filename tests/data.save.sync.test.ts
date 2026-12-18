/**
 * 저장 관리자 — 여러 탭(같은 저장 키) 동기화, transact 읽기-수정-쓰기, 손상 원본 백업.
 * 브라우저의 두 탭은 같은 MemoryStorage 를 쓰는 SaveManager 두 개로, window 'storage' 이벤트는 가짜 이벤트 대상으로 흉내 낸다.
 * [3차] 정책 9: 외부 변경 알림은 재진입 구간(transact·'storage' 이벤트 처리)이 끝난 뒤 보내므로 구독자 안에서 저장을 바꿀 수 있다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager } from '../src/systems/DataManager';
import { tryBuyUpgrade } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import { MemoryStorage, SAVE_BACKUP_SUFFIX, SaveManager, backupKeyFor, saveKeyFor } from '../src/systems/SaveManager';
import type { StorageChangeEventLike, StorageEventSource, StorageLike } from '../src/systems/SaveManager';

const manager = new DataManager(raw);
const data = manager.data;
const saveDefault: Record<string, number> = raw.hub.economy.saveDefault;
const currencyId = raw.hub.economy.currency.id;
const storageKey = saveKeyFor(raw.meta.id);
const dewTea = manager.getUpgrade(raw.upgrades[0].id);

/** window 처럼 'storage' 이벤트를 보내는 가짜 대상 */
class FakeStorageEvents implements StorageEventSource {
  readonly listeners = new Set<(event: StorageChangeEventLike) => void>();

  addEventListener(_type: 'storage', listener: (event: StorageChangeEventLike) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'storage', listener: (event: StorageChangeEventLike) => void): void {
    this.listeners.delete(listener);
  }

  emit(key: string | null): void {
    for (const listener of [...this.listeners]) listener({ key });
  }
}

function makeSave(storage: StorageLike, storageEvents: StorageEventSource | null = null): SaveManager {
  return new SaveManager({ saveDefault, storageKey, storage, storageEvents });
}

function makeSession(storage: StorageLike, storageEvents: StorageEventSource | null = null): GameSession {
  return new GameSession(manager, makeSave(storage, storageEvents));
}

function stored(storage: MemoryStorage): { economy: Record<string, number>; hub: Record<string, unknown> } {
  return JSON.parse(storage.getItem(storageKey) ?? 'null') as { economy: Record<string, number>; hub: Record<string, unknown> };
}

function silenceWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}

afterEach(() => {
  vi.restoreAllMocks();
  GameSession.resetInstanceForTests();
});

describe('여러 탭: 저장소 최신 원문 기준의 읽기-수정-쓰기', () => {
  it('오래된 스냅샷 탭의 대화 커서 저장이 다른 탭의 정산 지갑·지킴이 기록을 되돌리지 않는다', () => {
    const storage = new MemoryStorage();
    const tabB = makeSession(storage); // 먼저 열어 둔 탭 (지갑 0 스냅샷)
    const tabA = makeSession(storage);
    tabA.selectCharacter('soha');
    const launch = tabA.startRun(5);
    tabA.finishRun({ outcome: 'clear', characterId: launch.characterId, keeperId: launch.keeperId, shardsEarned: 28, roomsCleared: 5, roomsTotal: 5 });
    expect(tabA.consumePendingReturn()?.walletAfter).toBe(28);

    expect(tabB.dialogue.nextHubLine('yeonha')).not.toBeNull();
    expect(stored(storage).economy[currencyId]).toBe(28);
    expect(stored(storage).hub.lastKeeperId).toBe(launch.keeperId);
    expect(tabB.getCurrency()).toBe(28);
    expect(makeSession(storage).getCurrency()).toBe(28);
  });

  it('오래된 스냅샷 탭의 강화 구매는 최신 지갑으로 계산된다 (28 → 28 - 비용)', () => {
    const storage = new MemoryStorage();
    const tabB = makeSession(storage);
    const tabA = makeSession(storage);
    tabA.finishRun({ outcome: 'clear', characterId: 'soha', keeperId: 'yeonha', shardsEarned: 28, roomsCleared: 5, roomsTotal: 5 });
    tabA.consumePendingReturn();

    const bought = tabB.buyUpgrade(dewTea.id);
    expect(bought).toEqual({ ok: true, upgradeId: dewTea.id, newLevel: 1, cost: dewTea.costs[0], walletAfter: 28 - dewTea.costs[0] });
    expect(stored(storage).economy[currencyId]).toBe(28 - dewTea.costs[0]);
    expect(stored(storage).economy[dewTea.id]).toBe(1);
  });

  it('두 탭이 번갈아 지갑을 바꿔도 증감이 모두 남는다 (교차 쓰기 유실 없음)', () => {
    const storage = new MemoryStorage();
    const tabA = makeSave(storage);
    const tabB = makeSave(storage);
    tabA.addNumber(currencyId, 10);
    tabB.addNumber(currencyId, 5);
    tabA.updateHub({ hubLineCursors: { soha: 1 } });
    tabB.updateHub({ hubLineCursors: { yeonha: 2 } });
    tabA.addNumber(currencyId, -3);
    expect(tabB.addNumber(currencyId, 1)).toBe(13);
    expect(stored(storage).economy[currencyId]).toBe(13);
    expect(stored(storage).hub.hubLineCursors).toEqual({ soha: 1, yeonha: 2 });
  });

  it('강화 구매는 다른 탭이 방금 산 레벨을 기준으로 다음 비용을 매긴다', () => {
    const storage = new MemoryStorage();
    const tabA = makeSave(storage);
    const tabB = makeSave(storage);
    tabA.setNumber(currencyId, 100);
    expect(tryBuyUpgrade(data, tabA, dewTea.id).ok).toBe(true);
    const second = tryBuyUpgrade(data, tabB, dewTea.id);
    expect(second).toEqual({
      ok: true,
      upgradeId: dewTea.id,
      newLevel: 2,
      cost: dewTea.costs[1],
      walletAfter: 100 - dewTea.costs[0] - dewTea.costs[1],
    });
    expect(stored(storage).economy[dewTea.id]).toBe(2);
  });

  it('변경이 없는 구매 실패는 저장소에 쓰지 않는다', () => {
    const storage = new MemoryStorage();
    const save = makeSave(storage);
    const setItem = vi.spyOn(storage, 'setItem');
    expect(tryBuyUpgrade(data, save, dewTea.id)).toEqual({ ok: false, upgradeId: dewTea.id, reason: 'insufficientFunds' });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('save() 는 다른 탭의 변경을 먼저 다시 읽어 덮어쓰지 않는다', () => {
    const storage = new MemoryStorage();
    const tabA = makeSave(storage);
    const tabB = makeSave(storage);
    tabA.setNumber(currencyId, 40);
    tabB.save();
    expect(stored(storage).economy[currencyId]).toBe(40);
    expect(tabB.getNumber(currencyId)).toBe(40);
  });
});

describe('다른 탭 변경 알림 (window storage 이벤트)', () => {
  it('같은 키의 storage 이벤트를 받으면 스냅샷을 다시 읽고 구독자에게 알린다', () => {
    const storage = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tabB = makeSave(storage, events);
    const listener = vi.fn();
    tabB.onExternalChange(listener);
    const tabA = makeSave(storage);
    tabA.setNumber(currencyId, 28);

    events.emit(storageKey);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tabB.getNumber(currencyId)).toBe(28);

    // 원문이 그대로면(이미 반영) 다시 알리지 않는다
    events.emit(storageKey);
    expect(listener).toHaveBeenCalledTimes(1);

    // 이벤트를 받은 뒤의 쓰기는 최신 값 위에 적용된다 (예: 허브 라인 커서)
    tabB.updateHub({ hubLineCursors: { yeonha: 1 } });
    expect(stored(storage).economy[currencyId]).toBe(28);
  });

  it('다른 키의 이벤트는 무시하고, 키가 null(저장소 비우기)이면 다시 읽는다', () => {
    const storage = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tab = makeSave(storage, events);
    const listener = vi.fn();
    tab.onExternalChange(listener);
    tab.setNumber(currencyId, 9);

    storage.setItem('other.key', '1');
    events.emit('other.key');
    expect(listener).not.toHaveBeenCalled();

    storage.clear();
    events.emit(null);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tab.getNumber(currencyId)).toBe(saveDefault[currencyId]);
  });

  it('다른 탭의 저장 초기화(키 삭제)도 반영한다', () => {
    const storage = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tabB = makeSave(storage, events);
    const tabA = makeSave(storage);
    tabA.setNumber(currencyId, 12);
    events.emit(storageKey);
    expect(tabB.getNumber(currencyId)).toBe(12);
    tabA.reset();
    events.emit(storageKey);
    expect(tabB.data.economy).toEqual(saveDefault);
  });

  it('이벤트 없이도 쓰기 직전에 다른 탭의 변경을 발견하면 쓰기를 마친 뒤 구독자에게 알린다', () => {
    const storage = new MemoryStorage();
    const tabB = makeSave(storage);
    const seen: number[] = [];
    tabB.onExternalChange(() => seen.push(tabB.getNumber(currencyId)));
    makeSave(storage).setNumber(currencyId, 7);
    tabB.addNumber(currencyId, 2);
    expect(seen).toEqual([9]);
    expect(stored(storage).economy[currencyId]).toBe(9);
  });

  it('구독 해제 함수와 dispose 는 알림과 이벤트 구독을 끊는다', () => {
    const storage = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tab = makeSave(storage, events);
    expect(events.listeners.size).toBe(1);
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = tab.onExternalChange(first);
    tab.onExternalChange(second);
    offFirst();
    makeSave(storage).setNumber(currencyId, 3);
    events.emit(storageKey);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    tab.dispose();
    tab.dispose();
    expect(events.listeners.size).toBe(0);
    makeSave(storage).setNumber(currencyId, 4);
    events.emit(storageKey);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('구독자 오류는 저장 흐름을 막지 않는다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storage = new MemoryStorage();
    const tab = makeSave(storage);
    const after = vi.fn();
    tab.onExternalChange(() => {
      throw new Error('boom');
    });
    tab.onExternalChange(after);
    makeSave(storage).setNumber(currencyId, 5);
    expect(tab.addNumber(currencyId, 1)).toBe(6);
    expect(after).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('node 환경(window 없음)에서는 기본값으로 아무것도 구독하지 않는다', () => {
    const save = new SaveManager({ saveDefault, storageKey, storage: new MemoryStorage() });
    expect(() => save.dispose()).not.toThrow();
  });
});

describe('transact', () => {
  it('레시피는 최신 스냅샷을 받고, 돌려준 변경을 한 번의 쓰기로 저장한다', () => {
    const storage = new MemoryStorage();
    const tab = makeSave(storage);
    makeSave(storage).setNumber(currencyId, 30);
    const setItem = vi.spyOn(storage, 'setItem');
    const value = tab.transact((current) => ({
      value: current.economy[currencyId],
      change: { economy: { [currencyId]: current.economy[currencyId] - 8, [dewTea.id]: 1 }, hub: { lastKeeperId: 'soha' } },
    }));
    expect(value).toBe(30);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(stored(storage).economy).toEqual({ ...saveDefault, [currencyId]: 22, [dewTea.id]: 1 });
    expect(stored(storage).hub.lastKeeperId).toBe('soha');
  });

  it('변경 검증이나 레시피가 실패하면 아무것도 쓰지 않는다', () => {
    const storage = new MemoryStorage();
    const tab = makeSave(storage);
    tab.setNumber(currencyId, 5);
    const setItem = vi.spyOn(storage, 'setItem');
    expect(() => tab.transact(() => ({ value: 0, change: { economy: { [currencyId]: 1, [dewTea.id]: -1 } } }))).toThrow(RangeError);
    expect(() =>
      tab.transact(() => {
        throw new Error('recipe');
      }),
    ).toThrow('recipe');
    expect(setItem).not.toHaveBeenCalled();
    expect(tab.getNumber(currencyId)).toBe(5);
  });

  it('레시피 안에서 저장을 다시 바꾸면 거부한다 (원자성 보장)', () => {
    const storage = new MemoryStorage();
    const tab = makeSave(storage);
    expect(() =>
      tab.transact(() => {
        tab.addNumber(currencyId, 1);
        return { value: 0 };
      }),
    ).toThrow(Error);
    expect(() =>
      tab.transact(() => {
        tab.load();
        return { value: 0 };
      }),
    ).toThrow(Error);
    expect(tab.getNumber(currencyId)).toBe(saveDefault[currencyId]);
    // 거부 뒤에도 정상적으로 쓸 수 있다
    expect(tab.addNumber(currencyId, 2)).toBe(saveDefault[currencyId] + 2);
  });
});

describe('복구할 수 없는 저장 원본 백업', () => {
  const corruptJson = '{"version":1,"economy":{"weather_shard":57,';
  const otherVersion = JSON.stringify({ version: 2, economy: { ...saveDefault, [currencyId]: 57 }, hub: {} });

  it('JSON 파싱 실패·버전 불일치 원문은 첫 쓰기 직전에 백업 키로 한 번 복사된다', () => {
    for (const original of [corruptJson, otherVersion, '[1,2]']) {
      const warn = silenceWarn();
      const storage = new MemoryStorage();
      storage.setItem(storageKey, original);
      const save = makeSave(storage);
      expect(save.backupKey).toBeNull();
      // 읽기만으로는 아무것도 쓰지 않는다
      expect(storage.getItem(storageKey)).toBe(original);
      expect(storage.getItem(backupKeyFor(storageKey))).toBeNull();

      save.updateHub({ lastSelectedId: 'soha' });
      expect(storage.getItem(backupKeyFor(storageKey))).toBe(original);
      expect(save.backupKey).toBe(`${storageKey}${SAVE_BACKUP_SUFFIX}`);
      expect(stored(storage).hub.lastSelectedId).toBe('soha');
      expect(warn.mock.calls.some((call) => String(call[0]).includes(backupKeyFor(storageKey)))).toBe(true);

      // 두 번째 쓰기는 백업을 다시 만들지 않는다
      const setItem = vi.spyOn(storage, 'setItem');
      save.addNumber(currencyId, 1);
      expect(setItem).toHaveBeenCalledTimes(1);
      expect(setItem.mock.calls[0][0]).toBe(storageKey);
      vi.restoreAllMocks();
    }
  });

  it('값 일부만 고친 저장은 백업하지 않는다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, JSON.stringify({ version: 1, economy: { ...saveDefault, [currencyId]: -5 } }));
    const save = makeSave(storage);
    expect(save.loadIssues.length).toBeGreaterThan(0);
    save.addNumber(currencyId, 1);
    expect(storage.getItem(backupKeyFor(storageKey))).toBeNull();
    expect(save.backupKey).toBeNull();
  });

  it('백업에 실패하면 원본을 덮어쓰지 않고 저장 실패로 알린다', () => {
    silenceWarn();
    const backing = new MemoryStorage();
    backing.setItem(storageKey, corruptJson);
    const storage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (k === backupKeyFor(storageKey)) throw new Error('QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const save = makeSave(storage);
    save.addNumber(currencyId, 3);
    expect(backing.getItem(storageKey)).toBe(corruptJson);
    expect(save.lastWriteFailed).toBe(true);
    expect(save.canPersist).toBe(false);
    expect(save.backupKey).toBeNull();
    expect(save.getNumber(currencyId)).toBe(saveDefault[currencyId] + 3);
  });

  it('저장 초기화(reset) 도 지우기 전에 손상 원본을 백업한다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, corruptJson);
    const save = makeSave(storage);
    save.reset();
    expect(storage.getItem(storageKey)).toBeNull();
    expect(storage.getItem(backupKeyFor(storageKey))).toBe(corruptJson);
    expect(save.backupKey).toBe(backupKeyFor(storageKey));
  });

  it('다른 탭이 남긴 손상 원문을 다시 읽은 경우에도 덮어쓰기 전에 백업한다', () => {
    silenceWarn();
    const storage = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tab = makeSave(storage, events);
    tab.setNumber(currencyId, 2);
    storage.setItem(storageKey, corruptJson);
    events.emit(storageKey);
    expect(tab.loadIssues.join('\n')).toContain('JSON');
    tab.addNumber(currencyId, 1);
    expect(storage.getItem(backupKeyFor(storageKey))).toBe(corruptJson);
    expect(stored(storage).economy[currencyId]).toBe(saveDefault[currencyId] + 1);
  });
});

describe('[3차] 정책 9 · R2-B5 — 외부 변경 알림은 재진입 구간(transacting)이 끝난 뒤 보낸다: 구독자 안에서 저장을 바꿔도 재진입 Error 가 아니다', () => {
  it("'storage' 이벤트로 다시 읽은 알림: 이벤트 처리를 마친 뒤 알리므로 구독자 안의 addNumber 가 최신 원문 위에 1회 기록된다(구독자 오류 없음)", () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storage = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tabB = makeSave(storage, events);
    const seen: number[] = [];
    tabB.onExternalChange(() => {
      seen.push(tabB.addNumber(currencyId, 1));
    });
    makeSave(storage).setNumber(currencyId, 20);
    const setItem = vi.spyOn(storage, 'setItem');
    events.emit(storageKey);
    expect(seen).toEqual([21]);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(stored(storage).economy[currencyId]).toBe(21);
    expect(tabB.getNumber(currencyId)).toBe(21);
    expect(tabB.canPersist).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('쓰기 직전 확인(transact)으로 다시 읽은 알림: transact 를 마친 뒤 알리므로 구독자 안의 addNumber 가 그 쓰기 위에 이어 기록된다(구독자 오류 없음)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storage = new MemoryStorage();
    const tabB = makeSave(storage);
    const seen: number[] = [];
    tabB.onExternalChange(() => {
      seen.push(tabB.addNumber(currencyId, 1));
    });
    makeSave(storage).setNumber(currencyId, 7);
    const setItem = vi.spyOn(storage, 'setItem');
    expect(tabB.addNumber(currencyId, 2)).toBe(9);
    expect(seen).toEqual([10]);
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(stored(storage).economy[currencyId]).toBe(10);
    expect(error).not.toHaveBeenCalled();
  });
});
