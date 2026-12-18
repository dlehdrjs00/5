/**
 * 허브 입장·저장 상태 — hubViewModel 의 순수 함수와 세션·저장 관리자 연동.
 * - 귀환 대사 문맥: 이번 런 출격자(summary.result.characterId)로 고른다 (입장 기본 선택 = 직전 지킴이가 아니라)
 * - 결과·귀환 라벨: 정리한 "전투 방" 기준
 * - 저장 상태 알림: 저장할 수 없음·저장 데이터 복구(원본 백업)를 페이지 세션당 한 번
 *   (저장소 읽기 실패면 '원본은 건드리지 않고 이번 세션에만 기록' 문구, 메모리 저장소·쓰기 실패는 일반 저장 불가 문구)
 * - 다른 탭의 저장 변경 알림 뒤 다시 읽은 허브 스냅샷
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { DataManager } from '../src/systems/DataManager';
import { GameSession } from '../src/systems/GameSession';
import type { ReturnSummary } from '../src/systems/GameSession';
import type { StorageChangeEventLike, StorageEventSource, StorageLike } from '../src/systems/SaveManager';
import { MemoryStorage, SaveManager, backupKeyFor, saveKeyFor } from '../src/systems/SaveManager';
import { UI_TEXT, formatText } from '../src/ui/strings';
import type { HubSaveStatus } from '../src/scenes/hubViewModel';
import {
  EMPTY_SAVE_NOTICE_LOG,
  arrivalDialogueContext,
  buildReturnBanner,
  nextSaveNotices,
  readHubSnapshot,
  readSaveStatus,
} from '../src/scenes/hubViewModel';

type Raw = typeof raw;

const baseManager = new DataManager(raw);
const data: Readonly<GameData> = baseManager.data;
const [LEFT_ID, RIGHT_ID] = data.hub.selectableIds as [string, string];
const currencyId = data.hub.economy.currency.id;
const storageKey = saveKeyFor(data.meta.id);

/** 출격자마다 다른 귀환 대사를 둔 데이터 사본 (원본 JSON 은 바꾸지 않는다) */
function managerWithRunnerReturns(): DataManager {
  const copy = structuredClone(raw);
  copy.dialogues.return = [
    { id: 'clear_by_left', when: { outcome: 'clear', characterId: LEFT_ID }, lines: [{ speakerId: LEFT_ID, text: '왼쪽 귀환' }] },
    { id: 'clear_by_right', when: { outcome: 'clear', characterId: RIGHT_ID }, lines: [{ speakerId: RIGHT_ID, text: '오른쪽 귀환' }] },
    { id: 'defeat_any', when: { outcome: 'defeat' }, lines: [{ speakerId: RIGHT_ID, text: '패배' }] },
  ] as unknown as Raw['dialogues']['return'];
  return new DataManager(copy);
}

function makeSave(storage: StorageLike | null = new MemoryStorage(), storageEvents: StorageEventSource | null = null): SaveManager {
  return new SaveManager({ saveDefault: data.hub.economy.saveDefault, storageKey, storage, storageEvents });
}

/** 한 판을 끝내고 허브 입장 순서(기본 선택 → 귀환 정산)를 밟는다 */
function returnFromRun(session: GameSession, runnerId: string): ReturnSummary {
  session.selectCharacter(runnerId);
  const launch = session.startRun(1);
  session.finishRun({
    outcome: 'clear',
    characterId: launch.characterId,
    keeperId: launch.keeperId,
    shardsEarned: 0,
    roomsCleared: 0,
    roomsTotal: 0,
  });
  session.applyDefaultSelection();
  const summary = session.consumePendingReturn();
  if (summary === null) throw new Error('귀환 정산 결과가 없습니다');
  return summary;
}

/** 'storage' 이벤트를 직접 보내는 가짜 대상 (다른 탭의 변경 알림) */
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

/** 쓰기가 실패하는 저장소 (용량 초과·사생활 보호 모드) */
class ThrowingStorage extends MemoryStorage {
  override setItem(): void {
    throw new Error('QuotaExceededError');
  }
}

/** 읽기(getItem)가 예외인 저장소 (보안 정책·프로필 손상 등). 내용은 peek 으로만 확인한다 */
class ReadDeniedStorage extends MemoryStorage {
  override getItem(): string | null {
    throw new Error('SecurityError');
  }

  peek(k: string): string | null {
    return super.getItem(k);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  GameSession.resetInstanceForTests();
});

describe('입장 대사 문맥 (귀환 대사는 이번 런 출격자 기준)', () => {
  it('귀환하면 입장 기본 선택(직전 지킴이)이 바뀌어도 출격자의 귀환 대사를 고른다', () => {
    const manager = managerWithRunnerReturns();
    for (const [runner, keeper, expected] of [
      [LEFT_ID, RIGHT_ID, 'clear_by_left'],
      [RIGHT_ID, LEFT_ID, 'clear_by_right'],
    ] as const) {
      const session = new GameSession(manager, makeSave());
      const summary = returnFromRun(session, runner);
      expect(summary.result.characterId).toBe(runner);
      // 입장 기본 선택은 직전 지킴이 — 이 값으로 고르면 출격하지 않은 캐릭터의 대사가 나온다
      expect(session.selectedCharacterId).toBe(keeper);
      const context = arrivalDialogueContext(summary, session.selectedCharacterId);
      expect(context).toEqual({ selectedCharacterId: runner, outcome: 'clear' });
      const picked = session.dialogue.pickHubArrival(context);
      expect(picked.map((p) => [p.category, p.entry.id])).toEqual([['return', expected]]);
    }
  });

  it('귀환이 아니면 현재 선택(첫 방문이면 null)으로 hubEnter 를 고른다', () => {
    expect(arrivalDialogueContext(null, RIGHT_ID)).toEqual({ selectedCharacterId: RIGHT_ID, outcome: null });
    expect(arrivalDialogueContext(null, null)).toEqual({ selectedCharacterId: null, outcome: null });
    const session = new GameSession(baseManager, makeSave());
    const picked = session.dialogue.pickHubArrival(arrivalDialogueContext(null, session.selectedCharacterId));
    expect(picked.map((p) => p.category)).toEqual(['hubEnter']);
  });
});

describe('결과·귀환 라벨은 정리한 전투 방 기준', () => {
  it('결과 화면 라벨과 귀환 배너 문구에 "전투 방"이 드러난다', () => {
    expect(UI_TEXT.resultRooms).toBe('정리한 전투 방');
    const session = new GameSession(baseManager, makeSave());
    session.finishRun({ outcome: 'defeat', characterId: LEFT_ID, keeperId: RIGHT_ID, shardsEarned: 3, roomsCleared: 1, roomsTotal: 4 });
    const banner = buildReturnBanner(data, session.consumePendingReturn() as ReturnSummary);
    expect(banner.rooms).toBe(formatText(UI_TEXT.returnRooms, { cleared: 1, total: 4 }));
    expect(banner.rooms).toBe('정리한 전투 방 1 / 4');
  });
});

describe('저장 상태 알림 (페이지 세션당 한 번)', () => {
  const ok: HubSaveStatus = { canPersist: true, readFailed: false, loadIssueCount: 0, backupKey: null };

  it('저장 가능하고 복구한 것이 없으면 알림 없음 (기록도 그대로)', () => {
    const next = nextSaveNotices(ok, EMPTY_SAVE_NOTICE_LOG);
    expect(next.toasts).toEqual([]);
    expect(next.log).toBe(EMPTY_SAVE_NOTICE_LOG);
  });

  it('저장할 수 없으면 경고 한 번 — 같은 페이지에서 다시 확인해도 다시 띄우지 않는다', () => {
    const first = nextSaveNotices({ ...ok, canPersist: false }, EMPTY_SAVE_NOTICE_LOG);
    expect(first.toasts).toEqual([{ text: UI_TEXT.toastSaveUnavailable, kind: 'warn' }]);
    const again = nextSaveNotices({ ...ok, canPersist: false }, first.log);
    expect(again.toasts).toEqual([]);
    // 저장이 되살아났다가 다시 실패해도 한 번으로 끝낸다
    const recovered = nextSaveNotices(ok, again.log);
    expect(nextSaveNotices({ ...ok, canPersist: false }, recovered.log).toasts).toEqual([]);
  });

  it('입장 때는 저장 가능 → 이후 쓰기(구매 등) 실패로 처음 저장 불가가 되면 그때 한 번 경고', () => {
    const entry = nextSaveNotices(ok, EMPTY_SAVE_NOTICE_LOG);
    expect(entry.toasts).toEqual([]);
    const afterBuy = nextSaveNotices({ ...ok, canPersist: false }, entry.log);
    expect(afterBuy.toasts.map((t) => t.text)).toEqual([UI_TEXT.toastSaveUnavailable]);
  });

  it('저장 데이터를 복구했으면 안내 한 번 — 원본을 백업했으면 그 사실도 알린다', () => {
    const plain = nextSaveNotices({ ...ok, loadIssueCount: 2 }, EMPTY_SAVE_NOTICE_LOG);
    expect(plain.toasts).toEqual([{ text: UI_TEXT.toastSaveRecovered, kind: 'warn' }]);
    expect(nextSaveNotices({ ...ok, loadIssueCount: 2, backupKey: 'k.backup' }, plain.log).toasts).toEqual([]);
    const withBackup = nextSaveNotices({ ...ok, loadIssueCount: 1, backupKey: 'k.backup' }, EMPTY_SAVE_NOTICE_LOG);
    expect(withBackup.toasts).toEqual([{ text: UI_TEXT.toastSaveRecoveredBackup, kind: 'warn' }]);
    const both = nextSaveNotices({ canPersist: false, readFailed: false, loadIssueCount: 1, backupKey: null }, EMPTY_SAVE_NOTICE_LOG);
    expect(both.toasts.map((t) => t.text)).toEqual([UI_TEXT.toastSaveUnavailable, UI_TEXT.toastSaveRecovered]);
    expect(both.log).toEqual({ unsaved: true, recovered: true });
  });

  it('메모리 저장소(localStorage 사용 불가)는 입장 때부터 저장 불가', () => {
    const status = readSaveStatus(makeSave(null));
    expect(status).toEqual({ canPersist: false, readFailed: false, loadIssueCount: 0, backupKey: null });
    expect(nextSaveNotices(status, EMPTY_SAVE_NOTICE_LOG).toasts.map((t) => t.text)).toEqual([UI_TEXT.toastSaveUnavailable]);
  });

  it('쓰기가 실패하는 저장소는 첫 쓰기 뒤 저장 불가가 된다', () => {
    const session = new GameSession(baseManager, makeSave(new ThrowingStorage()));
    expect(readSaveStatus(session.save).canPersist).toBe(true);
    session.selectCharacter(LEFT_ID);
    expect(readSaveStatus(session.save).canPersist).toBe(false);
  });

  it('손상된 저장은 읽을 때 복구 내역이 남고, 첫 쓰기에서 원본을 백업한다', () => {
    const storage = new MemoryStorage();
    storage.setItem(storageKey, '{broken');
    const session = new GameSession(baseManager, makeSave(storage));
    const atLoad = readSaveStatus(session.save);
    expect(atLoad.loadIssueCount).toBeGreaterThan(0);
    expect(atLoad.backupKey).toBeNull();
    session.selectCharacter(LEFT_ID);
    const afterWrite = readSaveStatus(session.save);
    expect(afterWrite.backupKey).toBe(backupKeyFor(storageKey));
    expect(storage.getItem(backupKeyFor(storageKey))).toBe('{broken');
    expect(nextSaveNotices(afterWrite, EMPTY_SAVE_NOTICE_LOG).toasts.map((t) => t.text)).toEqual([UI_TEXT.toastSaveRecoveredBackup]);
  });
});

describe('저장소 읽기 실패 알림 (원본 보호)', () => {
  it('getItem 이 예외인 저장은 readFailed=true·canPersist=false·복구 내역 0 — 읽기 실패 경고 하나만 띄우고 같은 페이지에서 다시 띄우지 않는다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new ReadDeniedStorage();
    const original = JSON.stringify({
      version: 1,
      economy: { ...data.hub.economy.saveDefault, [currencyId]: 48 },
      hub: { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn: null },
    });
    storage.setItem(storageKey, original);
    const session = new GameSession(baseManager, makeSave(storage));

    const status = readSaveStatus(session.save);
    expect(status).toEqual({ canPersist: false, readFailed: true, loadIssueCount: 0, backupKey: null });
    const first = nextSaveNotices(status, EMPTY_SAVE_NOTICE_LOG);
    // 읽기 실패 문구 하나뿐 — 일반 저장 불가(toastSaveUnavailable)도, 복구 안내(toastSaveRecovered)도 아니다
    expect(first.toasts).toEqual([{ text: UI_TEXT.toastSaveReadFailed, kind: 'warn' }]);
    expect(first.log).toEqual({ unsaved: true, recovered: false });

    // 입장 흐름(기본 선택 → 귀환 정산 → 입장 대사)을 지나도 읽기 실패 그대로이고 원본도 그대로 — 같은 페이지에서는 다시 띄우지 않는다
    session.applyDefaultSelection();
    const summary = session.consumePendingReturn();
    session.dialogue.pickHubArrival(arrivalDialogueContext(summary, session.selectedCharacterId));
    const afterEntry = readSaveStatus(session.save);
    expect(afterEntry).toEqual({ canPersist: false, readFailed: true, loadIssueCount: 0, backupKey: null });
    const again = nextSaveNotices(afterEntry, first.log);
    expect(again.toasts).toEqual([]);
    expect(again.log).toBe(first.log);
    expect(storage.peek(storageKey)).toBe(original);
    expect(warn.mock.calls.some((call) => String(call[0]).includes('저장소를 읽을 수 없습니다'))).toBe(true);
  });

  it('읽기 실패 경고 문구는 원본을 건드리지 않는다는 안내이며 일반 저장 불가·복구 안내 문구와 구별된다', () => {
    expect(UI_TEXT.toastSaveReadFailed).toBe('저장된 진행을 읽을 수 없어요 — 원본은 건드리지 않고 이번 세션에만 기록돼요');
    expect(UI_TEXT.toastSaveUnavailable).toBe('진행을 저장할 수 없어요 — 이번 세션에만 기록돼요');
    const texts = [UI_TEXT.toastSaveReadFailed, UI_TEXT.toastSaveUnavailable, UI_TEXT.toastSaveRecovered, UI_TEXT.toastSaveRecoveredBackup];
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('쓰기 실패는 읽기 실패가 아니므로 여전히 일반 저장 불가 경고(toastSaveUnavailable)다', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = new GameSession(baseManager, makeSave(new ThrowingStorage()));
    session.selectCharacter(LEFT_ID);
    const status = readSaveStatus(session.save);
    expect(status).toEqual({ canPersist: false, readFailed: false, loadIssueCount: 0, backupKey: null });
    expect(nextSaveNotices(status, EMPTY_SAVE_NOTICE_LOG).toasts).toEqual([{ text: UI_TEXT.toastSaveUnavailable, kind: 'warn' }]);
  });

  it('메모리 저장소도 일반 저장 불가 경고(toastSaveUnavailable)다 — 읽기 실패 문구가 아니다', () => {
    const save = makeSave(null);
    expect(save.storageKind).toBe('memory');
    const status = readSaveStatus(save);
    expect(status).toEqual({ canPersist: false, readFailed: false, loadIssueCount: 0, backupKey: null });
    expect(nextSaveNotices(status, EMPTY_SAVE_NOTICE_LOG).toasts).toEqual([{ text: UI_TEXT.toastSaveUnavailable, kind: 'warn' }]);
  });
});

describe('다른 탭의 저장 변경', () => {
  it('외부 변경 알림 구독자에서 허브 스냅샷을 다시 읽으면 다른 탭의 지갑·강화가 보인다', () => {
    const shared = new MemoryStorage();
    const events = new FakeStorageEvents();
    const tabA = new GameSession(baseManager, makeSave(shared, events));
    const tabB = new GameSession(baseManager, makeSave(shared));
    const upgrade = data.upgrades[0];
    if (upgrade === undefined) throw new Error('강화 데이터가 없습니다');
    const cost = upgrade.costs[0] ?? 0;

    const seen: Array<{ wallet: number; level: number }> = [];
    const off = tabA.save.onExternalChange(() => {
      const snapshot = readHubSnapshot(tabA);
      seen.push({ wallet: snapshot.wallet, level: snapshot.levels[upgrade.id] ?? 0 });
    });
    tabB.save.addNumber(currencyId, cost + 5);
    expect(tabB.buyUpgrade(upgrade.id).ok).toBe(true);
    expect(readHubSnapshot(tabA).wallet).toBe(0);
    events.emit(storageKey);
    expect(seen).toEqual([{ wallet: 5, level: 1 }]);
    // 다른 키의 변경이나 해제 뒤에는 부르지 않는다
    events.emit('other.key');
    off();
    tabB.save.addNumber(currencyId, 1);
    events.emit(storageKey);
    expect(seen).toHaveLength(1);
  });
});
