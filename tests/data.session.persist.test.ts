/**
 * 게임 세션 — 귀환 정산 대기 결과(hub.pendingReturn)의 영속과 1회 정산(grantAt = returnOnce).
 * '새로고침'은 같은 저장소로 SaveManager·GameSession 을 다시 만드는 것으로, '두 탭'은 같은 저장소를 쓰는 세션 두 개로 흉내 낸다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import { enterRoomForTest, findRoomIndex, makeInput } from '../src/sim/testSupport';
import { DataError, DataManager } from '../src/systems/DataManager';
import { computeReturnGrant } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import type { RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { StorageChangeEventLike, StorageEventSource } from '../src/systems/SaveManager';
import type { ReturnOutcome } from '../src/types/gameData';

const manager = new DataManager(raw);
const data = manager.data;
const currencyId = raw.hub.economy.currency.id;
const storageKey = saveKeyFor(raw.meta.id);
const [firstId, secondId] = raw.hub.selectableIds;

function makeSession(storage: MemoryStorage, storageEvents: StorageEventSource | null = null): GameSession {
  const save = new SaveManager({ saveDefault: data.hub.economy.saveDefault, storageKey, storage, storageEvents });
  return new GameSession(manager, save);
}

function result(patch: Partial<RunResult> = {}): RunResult {
  return {
    outcome: 'clear',
    characterId: firstId,
    keeperId: secondId,
    shardsEarned: 28,
    roomsCleared: 5,
    roomsTotal: 5,
    ...patch,
  };
}

function grantOf(shards: number, outcome: ReturnOutcome = 'clear'): number {
  return computeReturnGrant(data, shards, outcome);
}

function storedHub(storage: MemoryStorage): Record<string, unknown> {
  return (JSON.parse(storage.getItem(storageKey) ?? 'null') as { hub: Record<string, unknown> }).hub;
}

function storedWallet(storage: MemoryStorage): number {
  return (JSON.parse(storage.getItem(storageKey) ?? 'null') as { economy: Record<string, number> }).economy[currencyId];
}

/** 같은 저장소에 정산 대기 결과를 직접 써 넣는다 (형태는 맞지만 데이터와 맞지 않는 결과 재현용) */
function writePending(storage: MemoryStorage, pendingReturn: Record<string, unknown>): void {
  storage.setItem(
    storageKey,
    JSON.stringify({
      version: 1,
      economy: data.hub.economy.saveDefault,
      hub: { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn },
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  GameSession.resetInstanceForTests();
});

describe('정산 대기 결과의 영속 (결과 화면 새로고침·탭 닫기)', () => {
  it('finishRun 직후 새로고침해도 결과가 남아 다음 허브 입장에서 1회만 정산되고, 그다음 새로고침에서는 0 이다', () => {
    const storage = new MemoryStorage();
    const first = makeSession(storage);
    first.selectCharacter(firstId);
    const launch = first.startRun(11);
    first.finishRun(result({ keeperId: launch.keeperId }));
    expect(storedHub(storage).pendingReturn).toEqual(result({ keeperId: launch.keeperId }));
    expect(storedWallet(storage)).toBe(data.hub.economy.saveDefault[currencyId]);

    // 새로고침: 저장의 결과를 그대로 이어받는다
    const second = makeSession(storage);
    expect(second.save.loadIssues).toEqual([]);
    expect(second.hasPendingReturn).toBe(true);
    expect(second.peekPendingReturn()).toEqual(result({ keeperId: launch.keeperId }));
    const summary = second.consumePendingReturn();
    expect(summary).toEqual({ result: result({ keeperId: launch.keeperId }), granted: grantOf(28), walletAfter: grantOf(28) });
    expect(second.consumePendingReturn()).toBeNull();
    expect(second.hasPendingReturn).toBe(false);

    // 정산 뒤 다시 새로고침: 남은 결과 없음, 지갑 그대로
    const third = makeSession(storage);
    expect(third.hasPendingReturn).toBe(false);
    expect(third.consumePendingReturn()).toBeNull();
    expect(third.getCurrency()).toBe(grantOf(28));
    expect(storedHub(storage).pendingReturn).toBeNull();
  });

  it('consumePendingReturn 은 지갑 증가와 결과 비우기를 한 번의 저장 쓰기로 처리한다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.finishRun(result({ shardsEarned: 12 }));
    const setItem = vi.spyOn(storage, 'setItem');
    session.consumePendingReturn();
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(storedWallet(storage)).toBe(grantOf(12));
    expect(storedHub(storage).pendingReturn).toBeNull();
  });

  it('정산할 결과가 없으면 저장소에 쓰지 않는다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    const setItem = vi.spyOn(storage, 'setItem');
    expect(session.consumePendingReturn()).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('두 탭이 같은 결과를 정산해도 한 번만 지급한다 (먼저 정산한 쪽만)', () => {
    const storage = new MemoryStorage();
    const tabB = makeSession(storage); // 결과가 기록되기 전에 열린 탭
    const tabA = makeSession(storage);
    tabA.finishRun(result({ shardsEarned: 20 }));
    expect(tabB.consumePendingReturn()?.granted).toBe(grantOf(20));
    expect(tabA.consumePendingReturn()).toBeNull();
    expect(storedWallet(storage)).toBe(grantOf(20));
    expect(makeSession(storage).getCurrency()).toBe(grantOf(20));
  });

  it('다른 탭이 남긴 결과는 storage 이벤트로 바로 알아챈다', () => {
    const storage = new MemoryStorage();
    const listeners = new Set<(event: StorageChangeEventLike) => void>();
    const events: StorageEventSource = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
    const tabB = makeSession(storage, events);
    makeSession(storage).finishRun(result({ outcome: 'defeat', characterId: secondId, keeperId: firstId, shardsEarned: 9 }));
    expect(tabB.hasPendingReturn).toBe(false);
    for (const listener of listeners) listener({ key: storageKey });
    expect(tabB.peekPendingReturn()?.characterId).toBe(secondId);
    tabB.save.dispose();
    expect(listeners.size).toBe(0);
  });

  it('새로고침 뒤 허브를 거치지 않고 출격해도(startRun) 남은 결과를 지킴이 기록과 같은 쓰기에서 먼저 정산한다', () => {
    const storage = new MemoryStorage();
    makeSession(storage).finishRun(result({ shardsEarned: 16 }));
    const reloaded = makeSession(storage);
    reloaded.selectCharacter(secondId);
    const setItem = vi.spyOn(storage, 'setItem');
    const launch = reloaded.startRun(3);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(reloaded.getCurrency()).toBe(grantOf(16));
    expect(reloaded.hasPendingReturn).toBe(false);
    expect(storedHub(storage)).toMatchObject({ pendingReturn: null, lastKeeperId: launch.keeperId, lastSelectedId: secondId });
  });

  it('잘못된 시드로 출격하면 정산도 기록도 하지 않는다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.finishRun(result({ shardsEarned: 4 }));
    session.selectCharacter(firstId);
    expect(() => session.startRun(Number.NaN)).toThrow(RangeError);
    expect(session.hasPendingReturn).toBe(true);
    expect(session.getCurrency()).toBe(data.hub.economy.saveDefault[currencyId]);
  });

  it('finishRun 은 이전 결과가 남아 있으면 같은 쓰기에서 먼저 정산하고 새 결과를 기록한다', () => {
    const storage = new MemoryStorage();
    makeSession(storage).finishRun(result({ shardsEarned: 5 }));
    const reloaded = makeSession(storage);
    const setItem = vi.spyOn(storage, 'setItem');
    reloaded.finishRun(result({ shardsEarned: 6 }));
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(storedWallet(storage)).toBe(grantOf(5));
    expect(makeSession(storage).consumePendingReturn()?.walletAfter).toBe(grantOf(5) + grantOf(6));
  });

  it('resetSave 는 저장된 정산 대기 결과도 지운다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.finishRun(result());
    session.resetSave();
    expect(session.hasPendingReturn).toBe(false);
    expect(makeSession(storage).hasPendingReturn).toBe(false);
  });

  it('결과의 수량은 0 이상 안전 정수로 정규화해 기록한다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.finishRun(result({ shardsEarned: 12.9, roomsCleared: 3.5, roomsTotal: Number.NaN }));
    expect(storedHub(storage).pendingReturn).toMatchObject({ shardsEarned: 12, roomsCleared: 3, roomsTotal: 0 });
    session.finishRun(result({ shardsEarned: 1e21, roomsCleared: -2, roomsTotal: Number.POSITIVE_INFINITY }));
    expect(storedHub(storage).pendingReturn).toMatchObject({ shardsEarned: 0, roomsCleared: 0, roomsTotal: 0 });
  });

  it('지갑이 안전 정수 상한 근처면 넘치는 정산은 잘라 내고 예외 없이 1회 정산한다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.save.setNumber(currencyId, Number.MAX_SAFE_INTEGER - 3);
    session.finishRun(result({ shardsEarned: 10 }));
    const summary = session.consumePendingReturn();
    expect(summary?.granted).toBe(Math.min(grantOf(10), 3));
    expect(summary?.walletAfter).toBe(Number.MAX_SAFE_INTEGER - 3 + Math.min(grantOf(10), 3));
    expect(Number.isSafeInteger(session.getCurrency())).toBe(true);
  });
});

describe('저장된 결과의 데이터 유효성 (GameSession 이 한 번 더 확인)', () => {
  const shapeValid = { outcome: 'clear', characterId: 'soha', keeperId: 'yeonha', shardsEarned: 12, roomsCleared: 3, roomsTotal: 5 };

  it('형태는 맞지만 현재 데이터와 맞지 않는 결과는 정산하지 않고 버린다', () => {
    for (const pendingReturn of [
      { ...shapeValid, outcome: 'victory' },
      { ...shapeValid, characterId: 'haru' },
      { ...shapeValid, keeperId: 'haru' },
    ]) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new MemoryStorage();
      writePending(storage, pendingReturn);
      const session = makeSession(storage);
      expect(session.save.loadIssues).toEqual([]);
      expect(session.save.data.hub.pendingReturn).toEqual(pendingReturn);
      expect(session.hasPendingReturn).toBe(false);
      expect(session.peekPendingReturn()).toBeNull();
      expect(session.consumePendingReturn()).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(storedHub(storage).pendingReturn).toBeNull();
      expect(session.getCurrency()).toBe(data.hub.economy.saveDefault[currencyId]);
      vi.restoreAllMocks();
    }
  });

  it('finishRun 은 귀환 결과 값이 아니거나 데이터에 없는 캐릭터면 DataError 이며 저장을 바꾸지 않는다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.finishRun(result({ shardsEarned: 3 }));
    const before = storage.getItem(storageKey);
    const setItem = vi.spyOn(storage, 'setItem');
    expect(() => session.finishRun(result({ outcome: 'victory' as ReturnOutcome }))).toThrow(DataError);
    expect(() => session.finishRun(result({ characterId: 'haru' }))).toThrow(DataError);
    expect(() => session.finishRun(result({ keeperId: 'haru' }))).toThrow(DataError);
    expect(setItem).not.toHaveBeenCalled();
    expect(storage.getItem(storageKey)).toBe(before);
    expect(session.peekPendingReturn()?.shardsEarned).toBe(3);
  });
});

describe('실제 런 종료 → 결과 기록 → 새로고침 → 정산', () => {
  it('보스를 쓰러뜨린 런의 보상이 결과 화면 새로고침 뒤에도 1회 지급된다', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.selectCharacter(firstId);
    const launch = session.startRun(7);
    const sim = new RunSimulation({ data: launch.runData, characterId: launch.characterId, seed: launch.seed });
    sim.step(makeInput());
    enterRoomForTest(sim, findRoomIndex(sim, 'boss'));
    sim.queueDebug({ type: 'setGodMode', on: true });
    sim.queueDebug({ type: 'damageBoss', amount: Number.MAX_SAFE_INTEGER });
    let outcome: ReturnOutcome | null = null;
    for (let i = 0; i < 600 && outcome === null; i++) {
      for (const event of sim.step(makeInput())) if (event.type === 'runEnded') outcome = event.outcome;
    }
    expect(outcome).toBe('clear');
    const earned = sim.shardsEarned;
    expect(earned).toBeGreaterThan(0);

    // runEnded 직후(결과 화면 전) 기록 — 이 시점에 창을 닫거나 새로고침해도 보상이 남는다
    session.finishRun({
      outcome: outcome ?? 'clear',
      characterId: sim.characterId,
      keeperId: launch.keeperId,
      shardsEarned: earned,
      roomsCleared: sim.roomsCleared,
      roomsTotal: sim.plan.rooms.filter((room) => room.isCombat).length,
    });
    const reloaded = makeSession(storage);
    expect(reloaded.consumePendingReturn()?.granted).toBe(grantOf(earned));
    expect(makeSession(storage).consumePendingReturn()).toBeNull();
    expect(makeSession(storage).getCurrency()).toBe(grantOf(earned));
  });
});
