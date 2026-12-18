/**
 * 던전 런 종료 기록 — runEnded 를 받은 순간(결과 화면을 띄우기 전) 런 결과를 정산 대기로 저장에 1회 기록한다.
 * DungeonScene 은 beginEnding 에서 RunEndRecorder(GameSession) 로 기록하고, 결과 화면 확인은 허브 전환만 한다.
 * '결과 화면에서 새로고침'은 같은 저장소로 SaveManager·GameSession 을 다시 만드는 것으로 흉내 낸다.
 * 기록하지 못했으면(저장 불가) 결과 화면이 허브와 같은 기존 저장 경고 문구를 띄운다(resultSaveWarning — 저장 원본 보호 정책 4 [2차]).
 * [3차] 경고의 기준은 기록 직후의 저장 상태다(R2-B2): DungeonScene.beginEnding 이 recordRunEnd 바로 뒤에 captureResultSave 로 붙잡고,
 * 결과 화면(RESULT_DELAY_MS 뒤)을 띄울 때 resultSaveWarningAtShow 가 규칙 (1)~(4) 로 정한다. playToEnd 는 기록 바로 뒤에 같은 순서로
 * 붙잡은 값(captured)을 돌려주고, '결과 화면 전 1초 사이'의 일(읽기 복구·다른 탭의 변경 이벤트·flush·읽기 실패)은 그 뒤에 흉내 낸다.
 * DungeonScene 자체는 node 환경에서 만들 수 없어 연결은 원문으로 확인한다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { enterRoomForTest, findRoomIndex, makeInput } from '../src/sim/testSupport';
import { DataManager } from '../src/systems/DataManager';
import { computeReturnGrant } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import type { RunLaunchInfo, RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { StorageChangeEventLike, StorageEventSource, StorageLike } from '../src/systems/SaveManager';
import type { ReturnOutcome } from '../src/types/gameData';
import { UI_TEXT } from '../src/ui/strings';
import {
  RunEndRecorder,
  buildRunResult,
  captureResultSave,
  countCombatRooms,
  createDungeonViewContext,
  resultSaveWarning,
  resultSaveWarningAtShow,
  type DungeonViewContext,
  type ResultSaveCapture,
  type ResultSaveTrackSource,
} from '../src/scenes/dungeonViewModel';

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}

// DungeonScene 원문을 읽는다 — @types/node 없이 타입 검사를 통과하도록 지정자를 상수로 두고 동적 import 한다 (테스트는 node 환경)
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;

const manager = new DataManager(raw);
const data = manager.data;
const currencyId = data.hub.economy.currency.id;
const storageKey = saveKeyFor(data.meta.id);
const startWallet = data.hub.economy.saveDefault[currencyId];
const [firstId, secondId] = data.hub.selectableIds;
const NO_ASSETS = { portraitUrl: null, weaponIconUrl: (): string | null => null };

/**
 * 같은 저장소를 쓰는 새 세션 (새로고침 = 이 함수를 다시 부른다). null 이면 메모리 저장소(localStorage 사용 불가).
 * storageEvents 를 주면 그 대상의 'storage' 이벤트(다른 탭의 변경 알림)를 받는다.
 */
function openSession(storage: StorageLike | null, storageEvents: StorageEventSource | null = null): GameSession {
  const save = new SaveManager({ saveDefault: data.hub.economy.saveDefault, storageKey, storage, storageEvents });
  return new GameSession(manager, save);
}

/** window 처럼 'storage' 이벤트를 보내는 가짜 대상 (tests/data.save.sync.test.ts 의 FakeStorageEvents 와 같은 패턴) */
class FakeStorageEvents implements StorageEventSource {
  private readonly listeners = new Set<(event: StorageChangeEventLike) => void>();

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

/**
 * 읽기(getItem)·쓰기(setItem) 예외를 켜고 끌 수 있는 저장소 (보안 정책·용량 초과 흉내).
 * 내용은 backing(MemoryStorage)에 있으므로 storedSave(storage.backing) 로 예외 없이 확인한다.
 * 같은 backing 을 넘기면 같은 저장소를 쓰는 다른 탭을 흉내 낸다.
 */
class SwitchableStorage implements StorageLike {
  readonly backing: MemoryStorage;
  failGet = false;
  failSet = false;

  constructor(backing: MemoryStorage = new MemoryStorage()) {
    this.backing = backing;
  }

  getItem(k: string): string | null {
    if (this.failGet) throw new Error('SecurityError: 읽기 거부 (테스트)');
    return this.backing.getItem(k);
  }

  setItem(k: string, v: string): void {
    if (this.failSet) throw new Error('QuotaExceededError: 쓰기 거부 (테스트)');
    this.backing.setItem(k, v);
  }

  removeItem(k: string): void {
    this.backing.removeItem(k);
  }
}

function storedSave(storage: MemoryStorage): { economy: Record<string, number>; hub: { pendingReturn: unknown } } {
  return JSON.parse(storage.getItem(storageKey) ?? 'null') as { economy: Record<string, number>; hub: { pendingReturn: unknown } };
}

interface EndedRun {
  launch: RunLaunchInfo;
  sim: RunSimulation;
  ctx: DungeonViewContext;
  recorder: RunEndRecorder;
  outcome: ReturnOutcome;
  /** runEnded 를 받은 횟수 */
  runEndedCount: number;
  /** [3차] 기록 바로 뒤에 붙잡은 저장 상태 (DungeonScene.beginEnding 의 captureResultSave 와 같은 자리) */
  captured: ResultSaveCapture | null;
}

/**
 * 출격 → 일반 방 1개 정리(조각 획득) → clear 는 보스 처치, defeat 는 HP 0.
 * DungeonScene.handleStepEvents → beginEnding 과 같은 순서로, runEnded 를 받으면 그 자리에서 기록한다.
 * beforeRunEnd 는 runEnded 를 내는 step 직전에 부른다 (출격은 정상으로 기록하고 기록(finishRun) 때만 저장소를 실패시키는 용도).
 */
function playToEnd(
  session: GameSession,
  characterId: string,
  outcome: ReturnOutcome,
  seed: number,
  beforeRunEnd?: () => void,
): EndedRun {
  session.selectCharacter(characterId);
  const launch = session.startRun(seed);
  const sim = new RunSimulation({ data: launch.runData, characterId: launch.characterId, seed: launch.seed });
  const ctx = createDungeonViewContext(sim, NO_ASSETS);
  const recorder = new RunEndRecorder(session);
  let runEndedCount = 0;
  let captured: ResultSaveCapture | null = null;
  const feed = (events: readonly SimEvent[]): void => {
    for (const ev of events) {
      if (ev.type !== 'runEnded') continue;
      runEndedCount += 1;
      // DungeonScene.beginEnding 과 같은 순서: 기록(recordRunEnd) 바로 뒤에 저장 상태를 붙잡는다
      if (recorder.record(sim, ctx, ev.outcome, launch.keeperId)) captured = captureResultSave(session.save);
    }
  };
  feed(sim.step(makeInput()));
  feed(enterRoomForTest(sim, findRoomIndex(sim, 'normal')));
  sim.queueDebug({ type: 'killAllEnemies' });
  feed(sim.step(makeInput()));
  if (outcome === 'clear') {
    feed(enterRoomForTest(sim, findRoomIndex(sim, 'boss')));
    sim.queueDebug({ type: 'killAllEnemies' });
  } else {
    sim.queueDebug({ type: 'setPlayerHp', hp: 0 });
  }
  expect(runEndedCount).toBe(0);
  beforeRunEnd?.();
  feed(sim.step(makeInput()));
  // 끝난 런은 더 진행해도 runEnded 를 다시 내지 않는다 (기록기도 한 번만 부른다)
  feed(sim.step(makeInput()));
  return { launch, sim, ctx, recorder, outcome, runEndedCount, captured };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RunEndRecorder — 런 결과를 정확히 1회 기록', () => {
  it('처음 기록만 기록 대상(finishRun)을 부르고, 같은 런의 두 번째 기록은 무시한다', () => {
    const calls: RunResult[] = [];
    const sim = new RunSimulation({ data: structuredClone(data), characterId: firstId, seed: 4 });
    sim.step(makeInput());
    const ctx = createDungeonViewContext(sim, NO_ASSETS);
    const recorder = new RunEndRecorder({ finishRun: (result) => calls.push(result) });
    expect(recorder.recorded).toBe(false);
    expect(recorder.recordedResult).toBeNull();

    expect(recorder.record(sim, ctx, 'defeat', secondId)).toBe(true);
    expect(recorder.record(sim, ctx, 'clear', secondId)).toBe(false);
    expect(calls).toEqual([buildRunResult(sim, ctx, 'defeat', secondId)]);
    expect(recorder.recorded).toBe(true);
    expect(recorder.recordedResult).toEqual(calls[0]);
  });

  it('기록 대상이 예외를 던져도 다시 시도하지 않는다 (두 번 정산될 위험을 만들지 않는다)', () => {
    let calls = 0;
    const sim = new RunSimulation({ data: structuredClone(data), characterId: firstId, seed: 4 });
    const ctx = createDungeonViewContext(sim, NO_ASSETS);
    const recorder = new RunEndRecorder({
      finishRun: () => {
        calls += 1;
        throw new Error('저장 실패');
      },
    });
    expect(() => recorder.record(sim, ctx, 'clear', null)).toThrow('저장 실패');
    expect(recorder.record(sim, ctx, 'clear', null)).toBe(false);
    expect(calls).toBe(1);
  });
});

describe.each<ReturnOutcome>(['clear', 'defeat'])('런 종료(%s) 결과는 결과 화면 전에 저장된다', (outcome) => {
  const grantOf = (run: EndedRun): number => computeReturnGrant(data, run.sim.shardsEarned, outcome);

  it('runEnded 직후 저장에 정산 대기 결과가 있고, 지갑은 아직 그대로다', () => {
    const storage = new MemoryStorage();
    const session = openSession(storage);
    const run = playToEnd(session, firstId, outcome, 7);
    expect(run.runEndedCount).toBe(1);
    expect(run.sim.outcome).toBe(outcome);
    expect(run.sim.shardsEarned).toBeGreaterThan(0);
    const expected = buildRunResult(run.sim, run.ctx, outcome, run.launch.keeperId);
    expect(expected.roomsTotal).toBe(countCombatRooms(run.sim.plan));
    expect(run.recorder.recordedResult).toEqual(expected);
    // 결과 화면을 확인하기 전 = 저장소 원문에 이미 남아 있다
    expect(storedSave(storage).hub.pendingReturn).toEqual(expected);
    expect(storedSave(storage).economy[currencyId]).toBe(startWallet);
    expect(session.peekPendingReturn()).toEqual(expected);
  });

  it('결과 화면에서 새로고침해도 다음 허브 입장에서 1회만 정산되고, 그 뒤 새로고침에서는 다시 지급되지 않는다', () => {
    const storage = new MemoryStorage();
    const run = playToEnd(openSession(storage), firstId, outcome, 7);
    const grant = grantOf(run);
    expect(grant).toBeGreaterThan(0);

    const afterReload = openSession(storage);
    expect(afterReload.hasPendingReturn).toBe(true);
    const summary = afterReload.consumePendingReturn();
    expect(summary).not.toBeNull();
    expect(summary?.result.outcome).toBe(outcome);
    expect(summary?.granted).toBe(grant);
    expect(summary?.walletAfter).toBe(startWallet + grant);
    expect(afterReload.consumePendingReturn()).toBeNull();

    const reloadAgain = openSession(storage);
    expect(reloadAgain.hasPendingReturn).toBe(false);
    expect(reloadAgain.consumePendingReturn()).toBeNull();
    expect(reloadAgain.getCurrency()).toBe(startWallet + grant);
  });

  it('결과 화면 도중 다시 출격하면(디버그 재출격) 출격이 대기 결과를 먼저 1회 정산한다', () => {
    const storage = new MemoryStorage();
    const session = openSession(storage);
    const run = playToEnd(session, firstId, outcome, 7);
    const grant = grantOf(run);

    session.selectCharacter(secondId);
    session.startRun(9);
    expect(session.getCurrency()).toBe(startWallet + grant);
    expect(session.hasPendingReturn).toBe(false);
    expect(storedSave(storage).hub.pendingReturn).toBeNull();
    // 앞 런의 결과 화면이 뒤늦게 닫혀도 기록기는 다시 기록하지 않는다
    expect(run.recorder.record(run.sim, run.ctx, outcome, run.launch.keeperId)).toBe(false);
    expect(openSession(storage).consumePendingReturn()).toBeNull();
    expect(openSession(storage).getCurrency()).toBe(startWallet + grant);
  });

  it('결과 화면 도중 저장을 초기화하면 대기 결과도 함께 지워진다', () => {
    const storage = new MemoryStorage();
    const session = openSession(storage);
    playToEnd(session, firstId, outcome, 7);
    session.resetSave();
    const afterReset = openSession(storage);
    expect(afterReset.hasPendingReturn).toBe(false);
    expect(afterReset.consumePendingReturn()).toBeNull();
    expect(afterReset.getCurrency()).toBe(startWallet);
  });
});

describe('결과 화면 저장 경고 (resultSaveWarning) — 런 결과를 저장하지 못했으면 허브와 같은 기존 경고 문구를 결과 화면에 띄운다', () => {
  it('순수 입력: 저장 가능(canPersist)이면 null, 아니면 읽기 실패는 읽기 실패 문구·그 밖은 일반 저장 불가 문구', () => {
    expect(resultSaveWarning({ canPersist: true, lastReadFailed: false })).toBeNull();
    expect(resultSaveWarning({ canPersist: true, lastReadFailed: true })).toBeNull();
    expect(resultSaveWarning({ canPersist: false, lastReadFailed: true })).toBe(UI_TEXT.toastSaveReadFailed);
    expect(resultSaveWarning({ canPersist: false, lastReadFailed: false })).toBe(UI_TEXT.toastSaveUnavailable);
    expect(UI_TEXT.toastSaveReadFailed).not.toBe(UI_TEXT.toastSaveUnavailable);
  });

  describe.each<ReturnOutcome>(['clear', 'defeat'])('실제 기록 흐름 (%s)', (outcome) => {
    const grantOf = (run: EndedRun): number => computeReturnGrant(data, run.sim.shardsEarned, outcome);

    it('정상 기록: 결과가 저장소에 남았으므로 경고 없음(null)', () => {
      const storage = new SwitchableStorage();
      const session = openSession(storage);
      const run = playToEnd(session, firstId, outcome, 7);
      expect(run.runEndedCount).toBe(1);
      expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);
      expect(session.save.canPersist).toBe(true);
      expect(resultSaveWarning(session.save)).toBeNull();
    });

    it('finishRun 때 저장소 읽기 실패: 결과는 이번 세션의 메모리에만 있고(저장소는 출격 기록 그대로) 읽기 실패 문구', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new SwitchableStorage();
      const session = openSession(storage);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failGet = true;
      });
      expect(run.runEndedCount).toBe(1);
      expect(storedSave(storage.backing).hub.pendingReturn).toBeNull();
      expect(session.peekPendingReturn()).toEqual(run.recorder.recordedResult);
      expect(session.save.lastReadFailed).toBe(true);
      expect(session.save.lastWriteFailed).toBe(false);
      expect(session.save.canPersist).toBe(false);
      expect(resultSaveWarning(session.save)).toBe(UI_TEXT.toastSaveReadFailed);
      expect(warn.mock.calls.filter((call) => String(call[0]).includes('저장소를 읽을 수 없습니다'))).toHaveLength(1);
    });

    it('finishRun 때 저장 쓰기(setItem) 실패: 결과는 메모리에만 있고 일반 저장 불가 문구', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new SwitchableStorage();
      const session = openSession(storage);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failSet = true;
      });
      expect(storedSave(storage.backing).hub.pendingReturn).toBeNull();
      expect(session.peekPendingReturn()).toEqual(run.recorder.recordedResult);
      expect(session.save.lastReadFailed).toBe(false);
      expect(session.save.lastWriteFailed).toBe(true);
      expect(session.save.canPersist).toBe(false);
      expect(resultSaveWarning(session.save)).toBe(UI_TEXT.toastSaveUnavailable);
      expect(warn.mock.calls.filter((call) => String(call[0]).includes('저장에 실패했습니다'))).toHaveLength(1);
    });

    it('메모리 저장소(storage: null): 기록은 되지만 새로고침에 남지 않으므로 일반 저장 불가 문구', () => {
      const session = openSession(null);
      expect(session.save.storageKind).toBe('memory');
      const run = playToEnd(session, firstId, outcome, 7);
      expect(session.peekPendingReturn()).toEqual(run.recorder.recordedResult);
      expect(session.save.lastReadFailed).toBe(false);
      expect(session.save.lastWriteFailed).toBe(false);
      expect(session.save.canPersist).toBe(false);
      expect(resultSaveWarning(session.save)).toBe(UI_TEXT.toastSaveUnavailable);
    });

    it('읽기 실패로 보류한 결과도 읽기가 돌아온 뒤 flush(페이지 이탈)가 기록하면 경고 없음(null) — 새로고침 뒤 1회만 정산', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new SwitchableStorage();
      const session = openSession(storage);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failGet = true;
      });
      expect(resultSaveWarning(session.save)).toBe(UI_TEXT.toastSaveReadFailed);

      storage.failGet = false;
      session.save.flush();
      expect(session.save.canPersist).toBe(true);
      expect(resultSaveWarning(session.save)).toBeNull();
      expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);
      expect(storedSave(storage.backing).economy[currencyId]).toBe(startWallet);

      // 결과 화면에서 새로고침: 다음 허브 입장에서 1회만 정산된다
      const grant = grantOf(run);
      expect(grant).toBeGreaterThan(0);
      const afterReload = openSession(storage);
      expect(afterReload.consumePendingReturn()?.granted).toBe(grant);
      expect(afterReload.consumePendingReturn()).toBeNull();
      const reloadAgain = openSession(storage);
      expect(reloadAgain.consumePendingReturn()).toBeNull();
      expect(reloadAgain.getCurrency()).toBe(startWallet + grant);
    });
  });
});

// ---------------------------------------------------------------------------
// [3차] 결과 화면 저장 경고의 기준 = 기록 직후의 저장 상태 (정책 4 · R2-B2)
// ---------------------------------------------------------------------------

/** 저장 상태 (ResultSaveTrackSource) — 기본은 저장 가능(injected 저장소, 버림 0) */
function track(over: Partial<ResultSaveTrackSource> = {}): ResultSaveTrackSource {
  return { canPersist: true, lastReadFailed: false, discardCount: 0, hasUnsavedChanges: false, storageKind: 'injected', ...over };
}

/** 읽기 실패로 결과를 보류 중 */
const READ_FAILED_HELD = track({ canPersist: false, lastReadFailed: true, hasUnsavedChanges: true });
/** 쓰기 실패로 결과를 기록하지 못함 */
const WRITE_FAILED_HELD = track({ canPersist: false, hasUnsavedChanges: true });
/** 메모리 저장소 (기록은 되지만 새로고침에 남지 않는다) */
const MEMORY_STORAGE = track({ canPersist: false, storageKind: 'memory' });

describe('[3차] 정책 4 · R2-B2 결과 화면 저장 경고 — 순수 입력: captureResultSave 와 resultSaveWarningAtShow 규칙 (1)~(4)', () => {
  it('captureResultSave 는 기록 직후의 경고(resultSaveWarning 과 같은 판정)와 버림 횟수(discardCount)를 붙잡는다', () => {
    expect(captureResultSave(track())).toEqual({ warning: null, discards: 0 });
    expect(captureResultSave(track({ discardCount: 3 }))).toEqual({ warning: null, discards: 3 });
    expect(captureResultSave(READ_FAILED_HELD)).toEqual({ warning: UI_TEXT.toastSaveReadFailed, discards: 0 });
    expect(captureResultSave({ ...WRITE_FAILED_HELD, discardCount: 2 })).toEqual({ warning: UI_TEXT.toastSaveUnavailable, discards: 2 });
    expect(captureResultSave(MEMORY_STORAGE)).toEqual({ warning: UI_TEXT.toastSaveUnavailable, discards: 0 });
    for (const save of [track(), READ_FAILED_HELD, WRITE_FAILED_HELD, MEMORY_STORAGE]) {
      expect(captureResultSave(save).warning).toBe(resultSaveWarning(save));
    }
  });

  it('규칙 (1) 기록 직후 저장했으면(warning = null) 결과 화면을 띄울 때의 상태와 무관하게 null — 그 사이 읽기 실패·보류·버림이 있어도 거짓 경고 없음', () => {
    const captured: ResultSaveCapture = { warning: null, discards: 0 };
    for (const now of [
      track(),
      READ_FAILED_HELD,
      WRITE_FAILED_HELD,
      MEMORY_STORAGE,
      track({ canPersist: false, lastReadFailed: true }),
      { ...READ_FAILED_HELD, discardCount: 1 },
      track({ discardCount: 5 }),
    ]) {
      expect(resultSaveWarningAtShow(captured, now)).toBeNull();
    }
  });

  it('규칙 (2) 그 사이 버렸으면(discardCount 가 붙잡은 값과 다름) 기록 직후의 경고 — 지금 상태가 저장 가능이거나 다른 문구여도', () => {
    for (const warning of [UI_TEXT.toastSaveReadFailed, UI_TEXT.toastSaveUnavailable]) {
      const captured: ResultSaveCapture = { warning, discards: 2 };
      // 지금 저장 가능(5b 로 원본을 따름) — 규칙 (3)(미기록 없음)보다 먼저다
      expect(resultSaveWarningAtShow(captured, track({ discardCount: 3 }))).toBe(warning);
      // 지금 다른 원인으로 저장 불가 — 지금 상태의 문구가 아니라 기록 직후의 문구
      expect(resultSaveWarningAtShow(captured, { ...READ_FAILED_HELD, discardCount: 3 })).toBe(warning);
      expect(resultSaveWarningAtShow(captured, { ...WRITE_FAILED_HELD, discardCount: 4 })).toBe(warning);
      expect(resultSaveWarningAtShow(captured, track({ canPersist: false, lastReadFailed: true, discardCount: 3 }))).toBe(warning);
    }
  });

  it('규칙 (3) 버림 없이 보류 진행이 모두 기록됐으면(미기록 없음·메모리 저장소 아님) null — 그 뒤 다시 읽기·쓰기 실패로 canPersist 가 false 여도', () => {
    for (const warning of [UI_TEXT.toastSaveReadFailed, UI_TEXT.toastSaveUnavailable]) {
      const captured: ResultSaveCapture = { warning, discards: 1 };
      expect(resultSaveWarningAtShow(captured, track({ discardCount: 1 }))).toBeNull();
      expect(resultSaveWarningAtShow(captured, track({ discardCount: 1, storageKind: 'localStorage' }))).toBeNull();
      // 기록된 뒤 다시 읽기 실패 (지금 상태만 보면 읽기 실패 문구였다)
      const readFailedAgain = track({ canPersist: false, lastReadFailed: true, discardCount: 1 });
      expect(resultSaveWarning(readFailedAgain)).toBe(UI_TEXT.toastSaveReadFailed);
      expect(resultSaveWarningAtShow(captured, readFailedAgain)).toBeNull();
      // 기록된 뒤 남은 쓰기 실패 표시
      expect(resultSaveWarningAtShow(captured, track({ canPersist: false, discardCount: 1 }))).toBeNull();
    }
  });

  it('규칙 (4) 그 밖(아직 기록하지 못함·메모리 저장소)은 지금 상태의 경고 — 읽기 실패면 읽기 실패 문구, 아니면 일반 저장 불가 문구', () => {
    const readFailedCapture: ResultSaveCapture = { warning: UI_TEXT.toastSaveReadFailed, discards: 0 };
    const unavailableCapture: ResultSaveCapture = { warning: UI_TEXT.toastSaveUnavailable, discards: 0 };
    // 아직 기록하지 못함 — 지금 상태를 따른다 (읽기는 돌아왔지만 쓰기가 실패하면 일반 문구로 바뀐다)
    expect(resultSaveWarningAtShow(readFailedCapture, READ_FAILED_HELD)).toBe(UI_TEXT.toastSaveReadFailed);
    expect(resultSaveWarningAtShow(readFailedCapture, WRITE_FAILED_HELD)).toBe(UI_TEXT.toastSaveUnavailable);
    expect(resultSaveWarningAtShow(unavailableCapture, READ_FAILED_HELD)).toBe(UI_TEXT.toastSaveReadFailed);
    expect(resultSaveWarningAtShow(unavailableCapture, WRITE_FAILED_HELD)).toBe(UI_TEXT.toastSaveUnavailable);
    // 메모리 저장소 — 미기록이 없어도(쓰기는 성공) 새로고침에 남지 않는다
    expect(resultSaveWarningAtShow(unavailableCapture, MEMORY_STORAGE)).toBe(UI_TEXT.toastSaveUnavailable);
    expect(resultSaveWarningAtShow(readFailedCapture, MEMORY_STORAGE)).toBe(UI_TEXT.toastSaveUnavailable);
  });

  it('규칙 (4) 의 지금 상태가 경고 없음(canPersist)인데 미기록이 남은 모순 입력이면 기록 직후의 경고를 쓴다 (?? captured.warning — 경고를 빠뜨리지 않는다)', () => {
    const contradictory = track({ canPersist: true, hasUnsavedChanges: true });
    expect(resultSaveWarning(contradictory)).toBeNull();
    for (const warning of [UI_TEXT.toastSaveReadFailed, UI_TEXT.toastSaveUnavailable]) {
      expect(resultSaveWarningAtShow({ warning, discards: 0 }, contradictory)).toBe(warning);
    }
  });
});

describe.each<ReturnOutcome>(['clear', 'defeat'])(
  '[3차] 정책 4 · R2-B2 결과 화면 저장 경고 — 실제 기록 흐름(%s): 기록 직후 붙잡은 상태 기준으로 결과 화면(1초 뒤)에서 정한다',
  (outcome) => {
    it('정상 기록 → 기록 직후 저장했으므로(warning null) 1초 사이 읽기 실패가 시작되고 디버그 지급까지 보류돼도 경고 없음 — 지금 상태만 보면 거짓 경고였다', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new SwitchableStorage();
      const session = openSession(storage);
      const run = playToEnd(session, firstId, outcome, 7);
      expect(run.captured).toEqual({ warning: null, discards: 0 });
      expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);

      storage.failGet = true;
      expect(session.save.addNumber(currencyId, 1)).toBe(startWallet + 1); // 결과 화면 전 1초 사이의 디버그 지급 (보류)
      expect(session.save.lastReadFailed).toBe(true);
      expect(session.save.hasUnsavedChanges).toBe(true);
      expect(resultSaveWarning(session.save)).toBe(UI_TEXT.toastSaveReadFailed);
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBeNull();
      // 이번 결과는 저장소에 그대로 있다
      expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);
      expect(warn.mock.calls.filter((call) => String(call[0]).includes('저장소를 읽을 수 없습니다'))).toHaveLength(1);
    });

    it.each(['storage 이벤트', 'flush'] as const)(
      '기록 때 읽기 실패(읽기 실패 문구를 붙잡음) → 1초 안에 읽기 복구 + %s 가 5a 로 결과를 이어 쓰면 경고 없음(null)',
      (via) => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const events = new FakeStorageEvents();
        const storage = new SwitchableStorage();
        const session = openSession(storage, events);
        const run = playToEnd(session, firstId, outcome, 7, () => {
          storage.failGet = true;
        });
        expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveReadFailed, discards: 0 });
        expect(storedSave(storage.backing).hub.pendingReturn).toBeNull();

        storage.failGet = false;
        if (via === 'storage 이벤트') events.emit(storageKey);
        else session.save.flush();
        expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);
        expect(session.save.canPersist).toBe(true);
        expect(session.save.discardCount).toBe(0);
        expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBeNull();
      },
    );

    it('기록 때 읽기 실패 → flush 로 기록된 뒤 다시 읽기 실패(이벤트의 읽기도 실패) → 경고 없음(null) — 결과는 저장소에 있다(지금 상태만 보면 거짓 경고)', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const events = new FakeStorageEvents();
      const storage = new SwitchableStorage();
      const session = openSession(storage, events);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failGet = true;
      });
      expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveReadFailed, discards: 0 });
      storage.failGet = false;
      session.save.flush();
      expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);

      storage.failGet = true;
      events.emit(storageKey);
      expect(session.save.lastReadFailed).toBe(true);
      expect(session.save.canPersist).toBe(false);
      expect(session.save.hasUnsavedChanges).toBe(false);
      expect(resultSaveWarning(session.save)).toBe(UI_TEXT.toastSaveReadFailed);
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBeNull();
    });

    it('기록 때 읽기 실패 → 1초 안에 다른 탭의 변경 이벤트로 5b(원본을 따르며 결과를 버림, discardCount +1) → 기록 직후의 읽기 실패 문구 — 지금 상태(저장 가능)만 보면 경고를 빠뜨렸다', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const backing = new MemoryStorage();
      const events = new FakeStorageEvents();
      const storage = new SwitchableStorage(backing);
      const session = openSession(storage, events);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failGet = true;
      });
      expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveReadFailed, discards: 0 });

      // 다른 탭(같은 저장소)이 저장을 바꾼다 — 이번 결과는 그 원본에 없다
      const otherTab = openSession(new SwitchableStorage(backing));
      expect(otherTab.save.addNumber(currencyId, 3)).toBe(startWallet + 3);
      storage.failGet = false;
      events.emit(storageKey);
      expect(session.save.discardCount).toBe(1);
      expect(session.save.canPersist).toBe(true);
      expect(session.peekPendingReturn()).toBeNull();
      expect(storedSave(backing).hub.pendingReturn).toBeNull();
      expect(resultSaveWarning(session.save)).toBeNull();
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBe(UI_TEXT.toastSaveReadFailed);
      expect(warn.mock.calls.filter((call) => String(call[0]).includes('저장소에 기록하지 못한 이 세션의 변경은 버립니다'))).toHaveLength(1);
    });

    it('기록 때 setItem 실패 → 1초 안에 다른 탭의 변경 이벤트로 5b(버림, 쓰기 실패 표시는 남음) → 기록 직후의 일반 저장 불가 문구', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const backing = new MemoryStorage();
      const events = new FakeStorageEvents();
      const storage = new SwitchableStorage(backing);
      const session = openSession(storage, events);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failSet = true;
      });
      expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveUnavailable, discards: 0 });

      const otherTab = openSession(new SwitchableStorage(backing));
      otherTab.save.addNumber(currencyId, 3);
      events.emit(storageKey);
      expect(session.save.discardCount).toBe(1);
      expect(session.save.hasUnsavedChanges).toBe(false);
      expect(session.save.lastWriteFailed).toBe(true);
      expect(session.peekPendingReturn()).toBeNull();
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBe(UI_TEXT.toastSaveUnavailable);
    });

    it('기록 때 setItem 실패 → 1초 안에 쓰기가 돌아와 flush 로 기록하면 경고 없음(null)', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new SwitchableStorage();
      const session = openSession(storage);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failSet = true;
      });
      expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveUnavailable, discards: 0 });
      storage.failSet = false;
      session.save.flush();
      expect(storedSave(storage.backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBeNull();
    });

    it('출격 전에 이미 버린 적이 있는 세션(discardCount 1)에서도 기준은 기록 직후의 버림 횟수다 — 기록 때 읽기 실패 → flush 로 기록하면 경고 없음(null)', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const backing = new MemoryStorage();
      const events = new FakeStorageEvents();
      const storage = new SwitchableStorage(backing);
      const session = openSession(storage, events);
      // 출격 전: 읽기 실패 중 보류한 변경이 다른 탭의 변경 이벤트로 버려진다(5b — discardCount 1)
      storage.failGet = true;
      expect(session.save.addNumber(currencyId, 1)).toBe(startWallet + 1);
      expect(openSession(new SwitchableStorage(backing)).save.addNumber(currencyId, 3)).toBe(startWallet + 3);
      storage.failGet = false;
      events.emit(storageKey);
      expect(session.save.discardCount).toBe(1);
      expect(session.save.canPersist).toBe(true);

      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failGet = true;
      });
      expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveReadFailed, discards: 1 });
      storage.failGet = false;
      session.save.flush();
      expect(storedSave(backing).hub.pendingReturn).toEqual(run.recorder.recordedResult);
      expect(session.save.discardCount).toBe(1);
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBeNull();
    });

    it('기록 때부터 읽기 실패가 이어지면(그 사이 이벤트도 읽지 못함) 읽기 실패 문구', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const events = new FakeStorageEvents();
      const storage = new SwitchableStorage();
      const session = openSession(storage, events);
      const run = playToEnd(session, firstId, outcome, 7, () => {
        storage.failGet = true;
      });
      events.emit(storageKey);
      session.save.flush();
      expect(session.save.discardCount).toBe(0);
      expect(session.save.hasUnsavedChanges).toBe(true);
      expect(storedSave(storage.backing).hub.pendingReturn).toBeNull();
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBe(UI_TEXT.toastSaveReadFailed);
    });

    it('메모리 저장소(storage: null) → 미기록이 없어도 새로고침에 남지 않으므로 일반 저장 불가 문구', () => {
      const session = openSession(null);
      const run = playToEnd(session, firstId, outcome, 7);
      expect(run.captured).toEqual({ warning: UI_TEXT.toastSaveUnavailable, discards: 0 });
      expect(session.save.hasUnsavedChanges).toBe(false);
      expect(resultSaveWarningAtShow(run.captured as ResultSaveCapture, session.save)).toBe(UI_TEXT.toastSaveUnavailable);
    });
  },
);

describe('[3차] 정책 4 · R2-B2 DungeonScene 연결 — 결과 화면 저장 경고의 기준 (씬은 node 환경에서 만들 수 없어 원문으로 확인한다)', () => {
  const source = fs.readFileSync(new URL('../src/scenes/DungeonScene.ts', import.meta.url), 'utf8');

  /** 클래스 메서드 본문 원문 — `시그니처 {` 다음 줄부터 메서드를 닫는 `}`(2칸 들여쓰기) 앞까지. 없으면 빈 문자열 */
  function methodBody(signature: string): string {
    const head = `${signature} {\n`;
    const start = source.indexOf(head);
    if (start < 0) return '';
    const from = start + head.length;
    const end = source.indexOf('\n  }\n', from);
    return end < 0 ? '' : source.slice(from, end);
  }

  it('beginEnding 은 recordRunEnd 바로 뒤(결과 화면 지연 타이머 전)에 captureResultSave 로 기록 직후의 저장 상태를 붙잡는다 — 붙잡는 곳은 여기뿐이다', () => {
    const body = methodBody('  private beginEnding(outcome: ReturnOutcome): void');
    const record = body.search(/this\.recordRunEnd\(outcome\);/);
    const capture = body.search(/this\.resultSaveCapture\s*=\s*captureResultSave\(GameSession\.get\(\)\.save\);/);
    const timer = body.search(/this\.time\.delayedCall\(RESULT_DELAY_MS/);
    expect(record).toBeGreaterThanOrEqual(0);
    expect(capture).toBeGreaterThan(record);
    expect(timer).toBeGreaterThan(capture);
    // 기록과 붙잡기 사이에는 주석만 있다 (바로 뒤)
    const between = body
      .slice(record, capture)
      .split('\n')
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('//'));
    expect(between).toEqual([]);
    expect(source.match(/captureResultSave\(/g)).toHaveLength(1);
  });

  it('showResultSaveWarning 은 붙잡은 상태가 있으면 resultSaveWarningAtShow(붙잡은 상태, 지금 저장 상태)로 정하고 다시 붙잡지 않는다', () => {
    const body = methodBody('  private showResultSaveWarning(): void');
    expect(body).toMatch(/const captured = this\.resultSaveCapture;/);
    expect(body).toMatch(/resultSaveWarningAtShow\(captured, save\)/);
    expect(body).not.toMatch(/captureResultSave\(/);
  });

  it('붙잡은 상태는 런마다 새로 시작한다 — create 와 정리(teardown)에서 비운다', () => {
    expect(methodBody('  create(): void')).toMatch(/this\.resultSaveCapture = null;/);
    expect(methodBody('  private teardown(): void')).toMatch(/this\.resultSaveCapture = null;/);
  });
});
