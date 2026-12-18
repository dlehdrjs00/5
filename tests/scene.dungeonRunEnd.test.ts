/**
 * 던전 런 종료 기록 — runEnded 를 받은 순간(결과 화면을 띄우기 전) 런 결과를 정산 대기로 저장에 1회 기록한다.
 * DungeonScene 은 beginEnding 에서 RunEndRecorder(GameSession) 로 기록하고, 결과 화면 확인은 허브 전환만 한다.
 * '결과 화면에서 새로고침'은 같은 저장소로 SaveManager·GameSession 을 다시 만드는 것으로 흉내 낸다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { enterRoomForTest, findRoomIndex, makeInput } from '../src/sim/testSupport';
import { DataManager } from '../src/systems/DataManager';
import { computeReturnGrant } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import type { RunLaunchInfo, RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { ReturnOutcome } from '../src/types/gameData';
import {
  RunEndRecorder,
  buildRunResult,
  countCombatRooms,
  createDungeonViewContext,
  type DungeonViewContext,
} from '../src/scenes/dungeonViewModel';

const manager = new DataManager(raw);
const data = manager.data;
const currencyId = data.hub.economy.currency.id;
const storageKey = saveKeyFor(data.meta.id);
const startWallet = data.hub.economy.saveDefault[currencyId];
const [firstId, secondId] = data.hub.selectableIds;
const NO_ASSETS = { portraitUrl: null, weaponIconUrl: (): string | null => null };

/** 같은 저장소를 쓰는 새 세션 (새로고침 = 이 함수를 다시 부른다) */
function openSession(storage: MemoryStorage): GameSession {
  const save = new SaveManager({ saveDefault: data.hub.economy.saveDefault, storageKey, storage, storageEvents: null });
  return new GameSession(manager, save);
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
}

/**
 * 출격 → 일반 방 1개 정리(조각 획득) → clear 는 보스 처치, defeat 는 HP 0.
 * DungeonScene.handleStepEvents → beginEnding 과 같은 순서로, runEnded 를 받으면 그 자리에서 기록한다.
 */
function playToEnd(session: GameSession, characterId: string, outcome: ReturnOutcome, seed: number): EndedRun {
  session.selectCharacter(characterId);
  const launch = session.startRun(seed);
  const sim = new RunSimulation({ data: launch.runData, characterId: launch.characterId, seed: launch.seed });
  const ctx = createDungeonViewContext(sim, NO_ASSETS);
  const recorder = new RunEndRecorder(session);
  let runEndedCount = 0;
  const feed = (events: readonly SimEvent[]): void => {
    for (const ev of events) {
      if (ev.type !== 'runEnded') continue;
      runEndedCount += 1;
      recorder.record(sim, ctx, ev.outcome, launch.keeperId);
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
  feed(sim.step(makeInput()));
  // 끝난 런은 더 진행해도 runEnded 를 다시 내지 않는다 (기록기도 한 번만 부른다)
  feed(sim.step(makeInput()));
  return { launch, sim, ctx, recorder, outcome, runEndedCount };
}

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
