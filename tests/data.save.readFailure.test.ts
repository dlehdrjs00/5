/**
 * 저장소 읽기 실패 — 원본 보호.
 * 실제 사용자 저장(localStorage)에는 접근하지 않는다. 기존 테스트 대역(MemoryStorage)을 감싼 StorageLike 로
 * getItem 예외와 쓰기 시도 횟수를 제어한다.
 *
 * 맨 앞 describe 는 수정 전(f7010b8)의 원본 손실 재현이고, 그 뒤는 저장 원본 보호 정책의 사례별 테스트다.
 * - '새로고침'은 같은 backing(MemoryStorage) 위에 새 FlakyStorage·SaveManager·GameSession 을 만드는 것으로,
 *   '다른 작성자(다른 탭)'는 같은 backing 을 쓰는 두 번째 SaveManager/GameSession 으로 흉내 낸다.
 * - window 'storage' 이벤트는 가짜 이벤트 대상(FakeStorageEvents, tests/data.save.sync.test.ts 와 같은 패턴)으로 보낸다.
 * - 기대 원문은 saveText(형식 버전 1, 키 순서 = SaveManager 의 직렬화 순서)로 만들어 원문은 toBe, 쓰기 기록은 toEqual 로
 *   정확히 비교한다. 금액은 데이터(computeReturnGrant·강화 비용)에서 유도한다.
 * - [2차] 표시 describe 는 적대적 검토(R-1~R-10) 반영 정책: 5a 즉시 이어쓰기, 5a' 저장 없음 이어쓰기, 5e flush,
 *   readRaw 정규화(규격 밖 getItem 값), sameSave(무변경은 미기록 아님), 기본 선택의 transact 안 계산, load 경고 문구.
 * - [3차] 표시는 재검토(R2) 반영 정책: 5a' 단서(foreignChangeSeen — 기준 원문을 모르는 동안 받은 같은 키·key=null 이벤트, R2-B4),
 *   discardCount(R2-B2), String() 이 던지는 getItem 값은 읽기 실패(R2-B1), 기본 선택을 레시피 안에서 대입(R2-B3(a)),
 *   확인 뒤 레시피·검증 예외 때 보류 변경 이어쓰기(R2-B7), 이벤트 처리·reset 의 재진입 차단(R2-B5 — 동기로 알리는 두 탭 대역 EchoStorage).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { arrivalDialogueContext, readHubSnapshot } from '../src/scenes/hubViewModel';
import { DataManager } from '../src/systems/DataManager';
import { computeReturnGrant } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import type { ReturnSummary, RunLaunchInfo, RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, backupKeyFor, saveKeyFor } from '../src/systems/SaveManager';
import type {
  HubProgress,
  SaveData,
  StorageChangeEventLike,
  StorageEventSource,
  StorageLike,
} from '../src/systems/SaveManager';

const manager = new DataManager(raw);
const data = manager.data;
const saveDefault: Record<string, number> = raw.hub.economy.saveDefault;
const storageKey = saveKeyFor(raw.meta.id);
const backupKey = backupKeyFor(storageKey);
const currencyId = data.hub.economy.currency.id;
const [SOHA, YEONHA] = data.hub.selectableIds as [string, string];
const hubEnter = data.dialogues.hubEnter;
const returnEntries = data.dialogues.return;
const dewTea = manager.getUpgrade('dew_tea');
const sohaLines = manager.findCharacter(SOHA)?.hubLines ?? [];
/** 'clear' 귀환에서 cycleMatching(커서 0)이 고르는 return 대사의 인덱스 */
const CLEAR_RETURN = returnEntries.findIndex((entry) => entry.when.outcome === 'clear');

const DEFAULT_HUB = { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn: null };

/** 저장 키·백업 키를 접근 기록용 이름으로 */
function keyLabel(k: string): string {
  if (k === storageKey) return 'save';
  if (k === backupKey) return 'backup';
  return k;
}

/**
 * 기존 테스트 대역(MemoryStorage)을 감싸 getItem·setItem·removeItem 예외를 제어하고 접근 시도를 기록하는 저장소.
 * 같은 backing 을 넘기면 새로고침·다른 작성자(같은 저장소를 쓰는 다른 탭)를 흉내 낸다.
 */
class FlakyStorage implements StorageLike {
  readonly backing: MemoryStorage;
  /** true 면 getItem 이 예외를 던진다 */
  failGet = false;
  /** true 면 setItem 이 예외를 던진다 (시도는 기록한다) */
  failSet = false;
  /** true 면 removeItem 이 예외를 던진다 (시도는 기록한다) */
  failRemove = false;
  /** 저장 키에 대한 setItem·removeItem 시도 (성공·실패 모두) */
  readonly saveKeyWrites: string[] = [];
  /** 백업 키에 대한 setItem·removeItem 시도 (성공·실패 모두) */
  readonly backupKeyWrites: string[] = [];
  /** 모든 접근 시도의 순서 ('get:save' · 'set:backup' · 'remove:save' …, 성공·실패 모두) */
  readonly accessLog: string[] = [];
  /**
   * 규격 밖 저장소 흉내 — 설정하면 저장 키 getItem 이 backing 대신 이 함수의 반환값(undefined·숫자·객체 등, 부를 때마다 새로)을
   * 돌려준다. 저장 키 쓰기·지우기가 성공하면 저장소에 실제 문자열이 생긴 것이므로 null 로 돌아간다.
   */
  looseRead: (() => unknown) | null = null;

  constructor(backing: MemoryStorage = new MemoryStorage()) {
    this.backing = backing;
  }

  getItem(k: string): string | null {
    this.accessLog.push(`get:${keyLabel(k)}`);
    if (this.failGet) throw new Error('SecurityError: 읽기 거부 (테스트)');
    if (k === storageKey && this.looseRead !== null) return this.looseRead() as string | null;
    return this.backing.getItem(k);
  }

  setItem(k: string, v: string): void {
    this.recordWrite('set', k, `set:${v}`);
    if (this.failSet) throw new Error('QuotaExceededError: 쓰기 거부 (테스트)');
    this.backing.setItem(k, v);
    if (k === storageKey) this.looseRead = null;
  }

  removeItem(k: string): void {
    this.recordWrite('remove', k, 'remove');
    if (this.failRemove) throw new Error('SecurityError: 지우기 거부 (테스트)');
    this.backing.removeItem(k);
    if (k === storageKey) this.looseRead = null;
  }

  private recordWrite(op: 'set' | 'remove', k: string, entry: string): void {
    this.accessLog.push(`${op}:${keyLabel(k)}`);
    if (k === storageKey) this.saveKeyWrites.push(entry);
    if (k === backupKey) this.backupKeyWrites.push(entry);
  }
}

/** window 처럼 'storage' 이벤트를 보내는 가짜 대상 (tests/data.save.sync.test.ts 의 FakeStorageEvents 와 같은 패턴) */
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

/** 조각 48, 강화 dew_tea 2 · mirror_polish 3 · hydrangea_tea 1 인 정상 저장 원문 */
const ORIGINAL = JSON.stringify({
  version: 1,
  economy: { weather_shard: 48, dew_tea: 2, mirror_polish: 3, hydrangea_tea: 1 },
  hub: DEFAULT_HUB,
});

function makeSession(storage: StorageLike, storageEvents: StorageEventSource | null = null): GameSession {
  return new GameSession(manager, new SaveManager({ saveDefault, storageKey, storage, storageEvents }));
}

/** HubScene.create 와 같은 순서의 찻집 입장: 기본 선택 → 귀환 정산 → (지연 뒤) 입장 대사 */
function enterHub(session: GameSession) {
  session.applyDefaultSelection();
  const summary = session.consumePendingReturn();
  const picked = session.dialogue.pickHubArrival(arrivalDialogueContext(summary, session.selectedCharacterId));
  return { summary, picked };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('재현 — getItem 만 계속 실패할 때 찻집 입장이 원본을 덮어쓰지 않는다', () => {
  it('정상 저장 → getItem 예외(setItem 정상) → 새 SaveManager → 미정산 없는 입장 → pickHubArrival 뒤에도 원본 그대로, 쓰기 0회', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new FlakyStorage();
    storage.backing.setItem(storageKey, ORIGINAL);
    storage.failGet = true;

    const session = makeSession(storage);
    // 초기화 직후에는 아직 아무것도 쓰지 않는다 — 여기만 확인하면 놓친다
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(storage.saveKeyWrites).toEqual([]);

    const { summary, picked } = enterHub(session);
    expect(summary).toBeNull();
    // 입장 대사는 고른다 (플레이는 이어진다)
    expect(picked.map((item) => item.category)).toEqual(['hubEnter']);
    expect(picked[0].entry.id).toBe(data.dialogues.hubEnter[0].id);

    // 입장 대사 순번을 저장하려 해도 원본은 그대로이고 저장 키에는 한 번도 쓰지 않는다
    // (원문과 쓰기 기록을 한 번에 비교한다 — 수정 전 코드에서는 덮어쓴 원문과 그 쓰기 1회가 실패 출력에 함께 보인다)
    expect({ stored: storage.backing.getItem(storageKey), saveKeyWrites: storage.saveKeyWrites }).toEqual({ stored: ORIGINAL, saveKeyWrites: [] });
  });
});

// ---------------------------------------------------------------------------
// 사례별 테스트 도우미
// ---------------------------------------------------------------------------

/** ORIGINAL 의 경제값 */
const ECON48: Readonly<Record<string, number>> = { weather_shard: 48, dew_tea: 2, mirror_polish: 3, hydrangea_tea: 1 };
/** ORIGINAL 의 지갑 (48) */
const WALLET0 = ECON48[currencyId];

/** 형식 버전 1 저장 데이터 — economy·hub 는 기본값 위에 덮는다 (키 순서 = SaveManager 의 직렬화 순서) */
function saveData(economy: Readonly<Record<string, number>> = {}, hub: Partial<HubProgress> = {}): SaveData {
  return { version: 1, economy: { ...saveDefault, ...economy }, hub: { ...DEFAULT_HUB, ...hub } };
}

/** saveData 의 저장 원문 (SaveManager 가 setItem 하는 문자열과 같은 형식) */
function saveText(economy: Readonly<Record<string, number>> = {}, hub: Partial<HubProgress> = {}): string {
  return JSON.stringify(saveData(economy, hub));
}

/** 원본에 남아 있는 정산 대기 결과 P (소하 출격·클리어, 조각 28) */
const PENDING: RunResult = { outcome: 'clear', characterId: SOHA, keeperId: YEONHA, shardsEarned: 28, roomsCleared: 5, roomsTotal: 5 };
/** P 의 정산액 */
const GRANT_P = computeReturnGrant(data, PENDING.shardsEarned, PENDING.outcome);
/** ORIGINAL + 미정산 결과 P */
const ORIGINAL_P = saveText(ECON48, { pendingReturn: PENDING });
/** 마지막 '}' 가 잘린 손상 원문 (JSON 파싱 실패) */
const CORRUPT = ORIGINAL.slice(0, -1);

/** cycleMatching / cyclePerCharacter: 인덱스 index 를 고른 뒤의 커서 */
function nextCursor(index: number, count: number): number {
  return (index + 1) % count;
}

/** 출격 정보로 만든 이번 런 결과 (클리어) */
function runOf(launch: RunLaunchInfo, shardsEarned: number): RunResult {
  return { outcome: 'clear', characterId: launch.characterId, keeperId: launch.keeperId, shardsEarned, roomsCleared: 4, roomsTotal: 5 };
}

/** 지갑 walletBefore 에서 result 를 정산한 기대 요약 (정산액은 데이터에서 유도) */
function summaryOf(result: RunResult, walletBefore: number): ReturnSummary {
  const granted = computeReturnGrant(data, result.shardsEarned, result.outcome);
  return { result, granted, walletAfter: walletBefore + granted };
}

function backingWith(text: string | null): MemoryStorage {
  const backing = new MemoryStorage();
  if (text !== null) backing.setItem(storageKey, text);
  return backing;
}

/** 새로고침(또는 같은 저장소의 다른 탭): 같은 backing 위에 새 저장소 대역·SaveManager·GameSession 을 만든다 */
function openPage(backing: MemoryStorage, opts: { failGet?: boolean; events?: StorageEventSource } = {}) {
  const storage = new FlakyStorage(backing);
  storage.failGet = opts.failGet ?? false;
  return { storage, session: makeSession(storage, opts.events ?? null) };
}

interface SaveFlags {
  canPersist: boolean;
  lastReadFailed: boolean;
  hasUnsavedChanges: boolean;
  lastWriteFailed: boolean;
}

function flagsOf(save: SaveManager): SaveFlags {
  return {
    canPersist: save.canPersist,
    lastReadFailed: save.lastReadFailed,
    hasUnsavedChanges: save.hasUnsavedChanges,
    lastWriteFailed: save.lastWriteFailed,
  };
}

/** 모두 기록됨 (저장 가능) */
const PERSISTED: SaveFlags = { canPersist: true, lastReadFailed: false, hasUnsavedChanges: false, lastWriteFailed: false };
/** 읽기 실패로 변경을 보류 중 */
const HELD: SaveFlags = { canPersist: false, lastReadFailed: true, hasUnsavedChanges: true, lastWriteFailed: false };
/** 읽기 실패, 아직 보류한 변경은 없음 */
const READ_FAILED_CLEAN: SaveFlags = { canPersist: false, lastReadFailed: true, hasUnsavedChanges: false, lastWriteFailed: false };
/** 읽기는 정상, 쓰기가 실패해 기록하지 못한 변경이 남음 */
const WRITE_FAILED: SaveFlags = { canPersist: false, lastReadFailed: false, hasUnsavedChanges: true, lastWriteFailed: true };

/** onExternalChange 알림 횟수 */
function countExternalChanges(save: SaveManager): { count: number } {
  const counter = { count: 0 };
  save.onExternalChange(() => {
    counter.count += 1;
  });
  return counter;
}

function silenceWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}

type WarnSpy = ReturnType<typeof silenceWarn>;

/** text 를 담은 console.warn 호출 수 */
function warningsWith(spy: WarnSpy, text: string): number {
  return spy.mock.calls.filter((call) => String(call[0]).includes(text)).length;
}

/** 읽기 실패가 시작될 때의 경고 */
const READ_FAILED_WARNING = '저장소를 읽을 수 없습니다';
/** 읽기가 실패 뒤 처음 성공했을 때의 경고 */
const READ_RECOVERED_WARNING = '저장소를 다시 읽을 수 있습니다';
/** 원본을 따르며 보류·미기록 변경을 버릴 때의 경고 */
const DISCARD_WARNING = '저장소에 기록하지 못한 이 세션의 변경은 버립니다';
/** 손상 원본 백업 경고 */
const BACKUP_WARNING = `${backupKey} 에 백업했습니다`;
/** [2차] 쓰기 직전 확인·'storage' 이벤트·flush 가 원본을 따르며 보류 변경을 버릴 때의 경고 전문 (5b) */
const SYNC_DISCARD_MESSAGE =
  '[SaveManager] 저장소의 원본이 이 세션의 기준 원문과 다르거나 기준 원문을 확인한 적이 없어 원본을 따릅니다. ' +
  '저장소에 기록하지 못한 이 세션의 변경은 버립니다.';
/** [2차] load() 가 다시 읽으며 보류 변경을 버릴 때의 경고 전문 (5d) */
const LOAD_DISCARD_MESSAGE =
  '[SaveManager] 저장소에서 다시 읽으라는 요청에 따라 원본을 따릅니다. 저장소에 기록하지 못한 이 세션의 변경은 버립니다.';

/** 첫 인자가 message 와 정확히 같은 console.warn 호출 수 */
function warningsExactly(spy: WarnSpy, message: string): number {
  return spy.mock.calls.filter((call) => call[0] === message).length;
}

/** fn 이 던진 값 (던지지 않으면 이 함수가 Error 를 던져 테스트가 실패한다) */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('예외가 나지 않았습니다 (테스트 기대: 예외)');
}

/**
 * 데이터의 기본 선택 규칙(hub.firstSelection · hub.nextDefault)으로 유도한 기본 선택 (GameSession.computeDefaultSelection 과 따로 계산).
 * 직전 지킴이 기록이 없거나 선택할 수 없는 id 면 첫 방문 규칙, 있으면 다음 기본 규칙을 따른다.
 */
function defaultSelectionFor(lastKeeperId: string | null): string | null {
  const hub = data.hub;
  if (lastKeeperId === null || !hub.selectableIds.includes(lastKeeperId)) {
    if (hub.firstSelection !== 'playerChoice') throw new Error(`테스트가 모르는 hub.firstSelection: ${String(hub.firstSelection)}`);
    return null;
  }
  if (hub.nextDefault !== 'previousKeeper') throw new Error(`테스트가 모르는 hub.nextDefault: ${String(hub.nextDefault)}`);
  return lastKeeperId;
}

// ---------------------------------------------------------------------------
// 사례별 테스트
// ---------------------------------------------------------------------------

describe('사례 1) 반복 실패 — 정상 저장(48/2/3/1) 뒤 getItem 이 계속 예외', () => {
  it('세션 전체 흐름(입장·선택·허브 라인·구매 시도·출격·귀환·재입장·디버그 지급)에서 저장 키·백업 키 쓰기 0회, 원문 그대로이고 진행은 세션 메모리에만 쌓인다', () => {
    const warn = silenceWarn();
    expect(saveText(ECON48)).toBe(ORIGINAL); // 기대 원문 도우미의 형식 전제
    const storage = new FlakyStorage(backingWith(ORIGINAL));
    storage.failGet = true;
    const session = makeSession(storage);
    const external = countExternalChanges(session.save);
    // 원본을 읽지 못해 임시 기본값으로 시작한다 (읽기 실패는 복구 내역이 아니다)
    expect(session.save.data).toEqual(saveData());
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    // 입장: 기본 선택 → 귀환 정산(미정산 없음) → 입장 대사
    const entry = enterHub(session);
    expect(entry.summary).toBeNull();
    expect(entry.picked.map((item) => item.entry.id)).toEqual([hubEnter[0].id]);

    session.selectCharacter(SOHA);
    expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[0] });
    // 구매 시도: 세션 메모리의 지갑은 임시 기본값이라 잔액 부족으로 거절된다 (변경 없음)
    expect(session.buyUpgrade(dewTea.id)).toEqual({ ok: false, upgradeId: dewTea.id, reason: 'insufficientFunds' });

    const launch = session.startRun(7);
    expect([launch.characterId, launch.keeperId]).toEqual([SOHA, YEONHA]);
    const run = runOf(launch, 16);
    session.finishRun(run);

    // 재입장: 기본 선택(직전 지킴이) → 이번 런 결과를 세션 메모리에서 1회 정산 → 귀환 대사
    const back = enterHub(session);
    const walletAfterRun = saveDefault[currencyId] + computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(walletAfterRun).toBeGreaterThan(saveDefault[currencyId]);
    expect(back.summary).toEqual(summaryOf(run, saveDefault[currencyId]));
    expect(back.picked.map((item) => item.entry.id)).toEqual([returnEntries[CLEAR_RETURN].id]);
    expect(session.getCurrency()).toBe(walletAfterRun);

    // 디버그 지급처럼 save.addNumber
    expect(session.save.addNumber(currencyId, 5)).toBe(walletAfterRun + 5);

    // 저장소: 저장 키·백업 키 쓰기(시도 포함) 0회, 원문 그대로
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(storage.backing.getItem(backupKey)).toBeNull();
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    // 세션 메모리: 임시 기본값 위에 이번 세션의 진행이 쌓였다 (지갑 = 기본값 0 + 정산액 + 디버그 지급)
    expect(session.save.data).toEqual(
      saveData(
        { [currencyId]: walletAfterRun + 5 },
        {
          lastKeeperId: YEONHA,
          lastSelectedId: SOHA,
          dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length), return: nextCursor(CLEAR_RETURN, returnEntries.length) },
          hubLineCursors: { [SOHA]: nextCursor(0, sohaLines.length) },
          pendingReturn: null,
        },
      ),
    );
    expect(flagsOf(session.save)).toEqual(HELD);
    expect(session.save.loadIssues).toEqual([]);
    expect(external.count).toBe(0);
    // 읽기 실패 경고는 실패가 시작될 때 한 번이고, 버린 변경은 없다
    expect(warningsWith(warn, READ_FAILED_WARNING)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it('자동 저장 공통 경로(updateHub·setNumber·addNumber·updateEconomy·save·transact)도 읽기 실패가 이어지는 동안 저장소에 쓰지 않는다', () => {
    silenceWarn();
    const storage = new FlakyStorage(backingWith(ORIGINAL));
    storage.failGet = true;
    const save = makeSession(storage).save;

    save.updateHub({ lastKeeperId: YEONHA });
    save.setNumber(currencyId, 70);
    expect(save.addNumber(currencyId, 1)).toBe(71);
    save.updateEconomy({ [dewTea.id]: 3, hydrangea_tea: 2 });
    save.save();
    expect(save.transact(() => ({ value: 'done', change: { hub: { lastSelectedId: SOHA } } }))).toBe('done');

    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(save.data).toEqual(
      saveData({ [currencyId]: 71, [dewTea.id]: 3, hydrangea_tea: 2 }, { lastKeeperId: YEONHA, lastSelectedId: SOHA }),
    );
    expect(flagsOf(save)).toEqual(HELD);
  });
});

describe('사례 2) 첫 읽기만 실패 — 생성 때만 getItem 예외, 이후 정상', () => {
  it('첫 transact(입장 정산)가 원본을 다시 읽어 따르고(알림 1회) 48/2/3/1 을 유지한다 — 쓰기는 변경이 있는 transact 때만, 기록된 원문에 임시 기본값이 섞이지 않는다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    storage.failGet = false;
    const external = countExternalChanges(session.save);
    // 생성 직후: 임시 기본값, 읽기 실패 표시, 보류한 변경은 아직 없다
    expect(session.save.data).toEqual(saveData());
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    expect(session.applyDefaultSelection()).toBeNull();
    expect(session.consumePendingReturn()).toBeNull();
    // 입장 정산 transact 가 원본을 다시 읽어 따랐다 — 변경이 없으므로 쓰지 않는다
    expect(external.count).toBe(1);
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // 입장 대사: 변경이 있는 transact — 원본 + 커서 진행만 1회 쓴다
    const picked = session.dialogue.pickHubArrival(arrivalDialogueContext(null, session.selectedCharacterId));
    expect(picked.map((item) => item.entry.id)).toEqual([hubEnter[0].id]);
    const afterPick = saveText(ECON48, { dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${afterPick}`]);
    expect(storage.backing.getItem(storageKey)).toBe(afterPick);

    session.selectCharacter(SOHA);
    const afterSelect = saveText(ECON48, { lastSelectedId: SOHA, dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${afterPick}`, `set:${afterSelect}`]);
    expect(storage.backing.getItem(storageKey)).toBe(afterSelect);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(session.save.data).toEqual(JSON.parse(afterSelect));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsWith(warn, READ_FAILED_WARNING)).toBe(1);
    expect(warningsWith(warn, READ_RECOVERED_WARNING)).toBe(1);
    // 보류한 변경이 없었으므로 버린 것도 없다
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it('원본의 hubEnter 커서가 1 이면 입장 대사는 원본 커서 기준(인덱스 1)이고 커서는 (1+1)%개수 로 저장된다 — 임시 커서 0 기준이 아니다', () => {
    silenceWarn();
    expect(hubEnter.length).toBeGreaterThanOrEqual(2);
    const original = saveText(ECON48, { dialogueCursors: { hubEnter: 1 } });
    const { storage, session } = openPage(backingWith(original), { failGet: true });
    storage.failGet = false;
    const external = countExternalChanges(session.save);
    expect(session.save.data.hub.dialogueCursors).toEqual({}); // 임시 커서 0

    const { summary, picked } = enterHub(session);
    expect(summary).toBeNull();
    expect(picked.map((item) => item.entry.id)).toEqual([hubEnter[1].id]);
    const expected = saveText(ECON48, { dialogueCursors: { hubEnter: nextCursor(1, hubEnter.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
  });

  it('원본에 미정산 결과 P 가 있으면 첫 transact(입장 정산)가 원본을 따라 P 를 정확히 1회 정산해 기록한다', () => {
    silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const { storage, session } = openPage(backing, { failGet: true });
    storage.failGet = false;
    const external = countExternalChanges(session.save);

    const { summary, picked } = enterHub(session);
    expect(summary).toEqual(summaryOf(PENDING, WALLET0));
    expect(picked.map((item) => item.entry.id)).toEqual([returnEntries[CLEAR_RETURN].id]);
    const settled = saveText({ ...ECON48, [currencyId]: WALLET0 + GRANT_P }, { pendingReturn: null });
    const afterPick = saveText(
      { ...ECON48, [currencyId]: WALLET0 + GRANT_P },
      { dialogueCursors: { return: nextCursor(CLEAR_RETURN, returnEntries.length) }, pendingReturn: null },
    );
    expect(storage.saveKeyWrites).toEqual([`set:${settled}`, `set:${afterPick}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(afterPick);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);

    // 새로고침: 다시 지급하지 않는다
    const next = openPage(backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(next.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(next.storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(afterPick);
  });
});

describe('사례 3) 기존 저장을 정상 로드한 뒤 읽기 실패', () => {
  it('스냅샷은 임시 기본값이 아니라 48/2/3/1 위에서 진행한다(런 정산 뒤 지갑 48+정산액, 구매도 그 위에서) — 저장 키 쓰기 0회, 원문 그대로, 저장 불가', () => {
    const warn = silenceWarn();
    const storage = new FlakyStorage(backingWith(ORIGINAL));
    const session = makeSession(storage);
    const external = countExternalChanges(session.save);
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    storage.failGet = true;

    expect(enterHub(session).summary).toBeNull();
    session.selectCharacter(SOHA);
    const launch = session.startRun(3);
    const run = runOf(launch, 16);
    session.finishRun(run);
    const back = enterHub(session);
    const walletAfterRun = WALLET0 + computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(back.summary).toEqual(summaryOf(run, WALLET0));
    expect(back.summary?.walletAfter).toBe(walletAfterRun);
    expect(session.getCurrency()).toBe(walletAfterRun);

    // 구매도 원본(dew_tea 2) 위의 레벨·지갑으로 평가된다
    const level = ECON48[dewTea.id];
    const cost = dewTea.costs[level];
    expect(session.buyUpgrade(dewTea.id)).toEqual({
      ok: true,
      upgradeId: dewTea.id,
      newLevel: level + 1,
      cost,
      walletAfter: walletAfterRun - cost,
    });

    expect(session.save.data).toEqual(
      saveData(
        { ...ECON48, [currencyId]: walletAfterRun - cost, [dewTea.id]: level + 1 },
        {
          lastKeeperId: YEONHA,
          lastSelectedId: SOHA,
          dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length), return: nextCursor(CLEAR_RETURN, returnEntries.length) },
          pendingReturn: null,
        },
      ),
    );
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(HELD);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, READ_FAILED_WARNING)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });
});

describe('사례 4) 실패 후 복구', () => {
  it('(a) [2차 5a] 3)의 상태에서 읽기 복구, 원문 = 기준 원문 → 변경 없는 transact(미정산 없는 consumePendingReturn)가 확인한 그 자리에서 보류 변경(보류 중 정산한 P 포함)을 setItem 정확히 1회로 기록해 저장 가능이 되고, 그다음 변경 없는 transact 는 쓰지 않는다', () => {
    const warn = silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const { storage, session } = openPage(backing);
    const external = countExternalChanges(session.save);
    storage.failGet = true;

    // 보류 중 입장: 원본의 P 를 세션 메모리에서 정산하고 귀환 대사 커서를 진행한다
    const entry = enterHub(session);
    expect(entry.summary).toEqual(summaryOf(PENDING, WALLET0));
    expect(storage.saveKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(HELD);

    // 읽기 복구 — 저장소 원문은 기준 원문(ORIGINAL_P) 그대로
    storage.failGet = false;
    expect(backing.getItem(storageKey)).toBe(ORIGINAL_P);
    // 변경 없는 transact (미정산 없는 정산): 확인한 그 자리에서 보류 변경을 setItem 1회로 이어 쓴다
    const recoverMark = storage.accessLog.length;
    expect(session.consumePendingReturn()).toBeNull();
    const held = saveText(
      { ...ECON48, [currencyId]: WALLET0 + GRANT_P },
      { dialogueCursors: { return: nextCursor(CLEAR_RETURN, returnEntries.length) }, pendingReturn: null },
    );
    expect(storage.accessLog.slice(recoverMark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(held);
    expect(session.save.data).toEqual(JSON.parse(held));
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // 그다음 변경 없는 transact(정산·기본 선택)는 확인만 하고 쓰지 않는다
    const idleMark = storage.accessLog.length;
    expect(session.consumePendingReturn()).toBeNull();
    expect(session.applyDefaultSelection()).toBe(defaultSelectionFor(null));
    expect(storage.accessLog.slice(idleMark)).toEqual(['get:save', 'get:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // 변경이 있는 다음 transact: 기록된 원문 위에 이번 변경만 더해 1회 쓴다
    session.selectCharacter(SOHA);
    const expected = saveText(
      { ...ECON48, [currencyId]: WALLET0 + GRANT_P },
      { lastSelectedId: SOHA, dialogueCursors: { return: nextCursor(CLEAR_RETURN, returnEntries.length) }, pendingReturn: null },
    );
    expect(storage.saveKeyWrites).toEqual([`set:${held}`, `set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, READ_RECOVERED_WARNING)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);

    // 새로고침: P 는 정확히 1회 정산됐다
    const next = openPage(backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(next.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(next.storage.saveKeyWrites).toEqual([]);
  });

  it('(b) 첫 읽기 실패(임시 기본값)로 쌓은 보류 변경 → 읽기 복구 → 원본을 따르고 보류 변경은 버린다(console.warn) — 기록된 원문 = 원본 + 이번 변경뿐', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    const external = countExternalChanges(session.save);

    enterHub(session); // hubEnter 커서 (보류)
    session.selectCharacter(SOHA); // lastSelectedId (보류)
    expect(session.save.addNumber(currencyId, 5)).toBe(saveDefault[currencyId] + 5); // 임시 지갑 (보류)
    expect(storage.saveKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    // 복구 뒤 첫 transact 의 레시피는 원본(48) 위에서 다시 계산된다 — 임시 지갑(5)이나 보류분(+5)이 섞이지 않는다
    expect(session.save.addNumber(currencyId, 1)).toBe(WALLET0 + 1);
    const expected = saveText({ ...ECON48, [currencyId]: WALLET0 + 1 });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(saveData({ ...ECON48, [currencyId]: WALLET0 + 1 }));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });

  it('(c) 정상 로드 뒤 읽기 실패 중 다른 작성자가 원본의 P 를 정산 → 읽기 복구 → 원본을 따르고 이쪽 보류 정산은 버린다 — 지갑은 한 번만 늘어난다', () => {
    const warn = silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const externalA = countExternalChanges(tabA.session.save);
    tabA.storage.failGet = true;

    // A: 보류 중 입장 정산 (배너 summary 는 있지만 저장소에는 쓰지 않는다)
    const entryA = enterHub(tabA.session);
    expect(entryA.summary).toEqual(summaryOf(PENDING, WALLET0));
    expect(tabA.storage.saveKeyWrites).toEqual([]);

    // B(다른 작성자): 같은 원본의 P 를 정산해 기록한다
    expect(tabB.session.consumePendingReturn()).toEqual(summaryOf(PENDING, WALLET0));
    const settledByB = saveText({ ...ECON48, [currencyId]: WALLET0 + GRANT_P }, { pendingReturn: null });
    expect(tabB.storage.saveKeyWrites).toEqual([`set:${settledByB}`]);
    expect(backing.getItem(storageKey)).toBe(settledByB);

    // A 읽기 복구: 원본(B 가 정산한 상태)이 기준 원문(ORIGINAL_P)과 다르다 → 원본을 따르고 A 의 보류 정산·커서는 버린다
    tabA.storage.failGet = false;
    tabA.session.selectCharacter(SOHA);
    const expected = saveText({ ...ECON48, [currencyId]: WALLET0 + GRANT_P }, { lastSelectedId: SOHA, pendingReturn: null });
    expect(tabA.storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(tabA.storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(tabA.session.save.data).toEqual(JSON.parse(expected));
    expect(tabA.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(externalA.count).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);

    // 새로고침: 미정산 없음, 지갑은 48 + 정산액 (두 번 아님)
    const next = openPage(backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(next.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(next.storage.saveKeyWrites).toEqual([]);
  });

  it("(d-1) [2차 5a] 'storage' 이벤트로 읽기 복구, 원문 = 기준 원문 → 알림 없이 보류 변경을 setItem 1회로 기록해 저장 가능이 된다(같은 원문의 이벤트가 또 와도 다시 쓰지 않는다)", () => {
    const warn = silenceWarn();
    const events = new FakeStorageEvents();
    const { storage, session } = openPage(backingWith(ORIGINAL), { events });
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    // 실패 중 이벤트: 이벤트의 읽기도 실패로 표시하지만(저장 불가) 스냅샷·알림·쓰기는 그대로다
    events.emit(storageKey);
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);
    expect(external.count).toBe(0);
    expect(storage.saveKeyWrites).toEqual([]);

    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    events.emit(storageKey);
    expect(flagsOf(session.save)).toEqual(HELD);
    expect(external.count).toBe(0);
    expect(storage.saveKeyWrites).toEqual([]);

    // 복구된 이벤트: 원문이 기준 원문(ORIGINAL)과 같다 → 그 자리에서 보류 변경을 1회 기록
    storage.failGet = false;
    const mark = storage.accessLog.length;
    events.emit(storageKey);
    const held = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(held);
    expect(session.save.data).toEqual(JSON.parse(held));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);

    // 같은 원문의 이벤트가 또 와도 기록할 것이 없으므로 쓰지 않는다
    events.emit(storageKey);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);

    session.selectCharacter(SOHA);
    const expected = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 }, { lastSelectedId: SOHA });
    expect(storage.saveKeyWrites).toEqual([`set:${held}`, `set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, READ_RECOVERED_WARNING)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it("(d-2) 'storage' 이벤트로 읽기 복구 — 다른 작성자가 원본을 바꿨으면 원본을 따르고 보류 변경을 버린다(알림 1회, 쓰기 없음)", () => {
    const warn = silenceWarn();
    const events = new FakeStorageEvents();
    const backing = backingWith(ORIGINAL);
    const { storage, session } = openPage(backing, { events });
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5); // 보류

    // 다른 작성자가 원본을 바꾼다 (+10)
    const other = openPage(backing);
    expect(other.session.save.addNumber(currencyId, 10)).toBe(WALLET0 + 10);
    const changedByOther = saveText({ ...ECON48, [currencyId]: WALLET0 + 10 });
    expect(backing.getItem(storageKey)).toBe(changedByOther);

    storage.failGet = false;
    events.emit(storageKey);
    expect(session.save.data).toEqual(saveData({ ...ECON48, [currencyId]: WALLET0 + 10 }));
    expect(storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(changedByOther);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);

    // 다음 변경은 원본 위에 기록된다 (버린 +5 는 들어가지 않는다)
    expect(session.save.addNumber(currencyId, 1)).toBe(WALLET0 + 11);
    const expected = saveText({ ...ECON48, [currencyId]: WALLET0 + 11 });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(external.count).toBe(1);
  });

  it("(d-3) 'storage' 이벤트로 읽기 복구 — 첫 읽기 실패(기준 원문 모름)였으면 원본을 따르고 보류 변경을 버린다(알림 1회, 쓰기 없음)", () => {
    const warn = silenceWarn();
    const events = new FakeStorageEvents();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true, events });
    const external = countExternalChanges(session.save);
    session.selectCharacter(SOHA); // 보류
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    events.emit(storageKey);
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });

  it('(d-4) load() — 읽기 실패면 스냅샷을 그대로 두고(임시 기본값으로 바꾸지 않음) 실패만 표시하며, 성공하면 원본을 따르고 보류 변경을 버린다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    session.selectCharacter(SOHA);
    const before = session.save.data;
    expect(before).toEqual(saveData({ ...ECON48, [currencyId]: WALLET0 + 5 }, { lastSelectedId: SOHA }));

    expect(session.save.load()).toBe(before);
    expect(session.save.data).toBe(before);
    expect(flagsOf(session.save)).toEqual(HELD);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);

    storage.failGet = false;
    const loaded = session.save.load();
    expect(loaded).toEqual(saveData(ECON48));
    expect(session.save.data).toBe(loaded);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });

  it('(d-5) load() — 첫 읽기 실패 세션에서 load() 가 또 실패하면 임시 스냅샷(보류 변경 포함)을 그대로 두고, 성공하면 원본을 따른다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    session.selectCharacter(SOHA);
    const before = session.save.data;
    expect(before).toEqual(saveData({}, { lastSelectedId: SOHA }));

    expect(session.save.load()).toBe(before);
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    expect(session.save.load()).toEqual(saveData(ECON48));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });
});

describe('사례 5) 신규 저장 — getItem 이 null(빈 저장)', () => {
  it('빈 저장은 읽기 실패가 아니다 — 기본값으로 시작해 저장 가능하고, 첫 변경이 새 저장을 1회 쓴다', () => {
    const warn = silenceWarn();
    const storage = new FlakyStorage();
    const session = makeSession(storage);
    const external = countExternalChanges(session.save);
    expect(session.save.data).toEqual(saveData());
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // 입장: 정산(변경 없음)은 쓰지 않고, 입장 대사 커서(첫 변경)가 새 저장을 1회 쓴다
    const { summary } = enterHub(session);
    expect(summary).toBeNull();
    const expected = saveText({}, { dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("대비: 같은 빈 저장소라도 getItem 이 예외면 읽기 실패 — 아무것도 쓰지 않고, 복구(저장 없음) 뒤에는 [2차 5a'] 보류 변경(입장 대사 커서·선택)까지 이번 변경과 함께 setItem 1회로 새로 쓴다(알림·버림 없음)", () => {
    const warn = silenceWarn();
    const storage = new FlakyStorage();
    storage.failGet = true;
    const session = makeSession(storage);
    const external = countExternalChanges(session.save);
    expect(session.save.data).toEqual(saveData());
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    enterHub(session); // hubEnter 커서 (보류)
    session.selectCharacter(SOHA); // (보류)
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBeNull();
    expect(storage.backing.size).toBe(0);
    expect(flagsOf(session.save)).toEqual(HELD);

    // 복구: 원본 = 저장 없음, 기준 원문 모름 → 임시 기본값 = 빈 저장의 해석이므로 이어 쓴다
    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.selectCharacter(YEONHA);
    const expected = saveText({}, { lastSelectedId: YEONHA, dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });
});

describe('사례 6) 손상본 백업', () => {
  it('(a) 손상 원문 + 첫 읽기 실패 → 실패 동안 백업·쓰기 0회 → 복구 뒤 첫 쓰기 직전에 백업 키에 원문 1회 복사, loadIssues 에 파싱 실패, backupKey 설정', () => {
    const warn = silenceWarn();
    expect(() => JSON.parse(CORRUPT)).toThrow();
    const { storage, session } = openPage(backingWith(CORRUPT), { failGet: true });
    const external = countExternalChanges(session.save);
    expect(session.save.loadIssues).toEqual([]);
    expect(session.save.backupKey).toBeNull();

    enterHub(session);
    session.selectCharacter(SOHA);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(CORRUPT);
    expect(storage.backing.getItem(backupKey)).toBeNull();
    expect(session.save.backupKey).toBeNull();
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.selectCharacter(YEONHA);
    // 원본(손상)을 따라 기본값으로 복구하고, 덮어쓰기 직전에 원문을 백업한 뒤 이번 변경만 쓴다
    const expected = saveText({}, { lastSelectedId: YEONHA });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:backup', 'set:save']);
    expect(storage.backupKeyWrites).toEqual([`set:${CORRUPT}`]);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backing.getItem(backupKey)).toBe(CORRUPT);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.backupKey).toBe(backupKey);
    expect(session.save.loadIssues).toHaveLength(1);
    expect(session.save.loadIssues[0]).toContain('JSON 파싱 실패');
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsWith(warn, BACKUP_WARNING)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);

    // 백업은 1회뿐이다
    session.selectCharacter(SOHA);
    expect(storage.backupKeyWrites).toEqual([`set:${CORRUPT}`]);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`, `set:${saveText({}, { lastSelectedId: SOHA })}`]);
  });

  it('(b) 손상 원문을 정상 로드(백업 대기) → 읽기 실패 → 보류(백업도 안 씀) → 복구(같은 원문) → 백업한 뒤 보류 변경 + 이번 변경을 쓴다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(CORRUPT));
    const external = countExternalChanges(session.save);
    expect(session.save.data).toEqual(saveData());
    expect(session.save.loadIssues).toHaveLength(1);
    expect(session.save.loadIssues[0]).toContain('JSON 파싱 실패');
    expect(session.save.backupKey).toBeNull();
    storage.failGet = true;

    enterHub(session); // hubEnter 커서 (보류)
    session.selectCharacter(SOHA); // (보류)
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(backupKey)).toBeNull();
    expect(storage.backing.getItem(storageKey)).toBe(CORRUPT);
    expect(session.save.backupKey).toBeNull();
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    const mark = storage.accessLog.length;
    expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[0] });
    const expected = saveText(
      {},
      {
        lastSelectedId: SOHA,
        dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) },
        hubLineCursors: { [SOHA]: nextCursor(0, sohaLines.length) },
      },
    );
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:backup', 'set:save']);
    expect(storage.backupKeyWrites).toEqual([`set:${CORRUPT}`]);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backing.getItem(backupKey)).toBe(CORRUPT);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.backupKey).toBe(backupKey);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, BACKUP_WARNING)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });
});

describe('사례 7) 쓰기 실패', () => {
  it('읽기 정상·setItem 예외 → lastWriteFailed·저장 불가, 원문 그대로 — 쓰기가 되살아나면 메모리 변경까지 함께 기록한다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failSet = true;

    session.selectCharacter(SOHA);
    const attempt = saveText(ECON48, { lastSelectedId: SOHA });
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`]); // 시도 1회 (실패)
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(session.save.data).toEqual(JSON.parse(attempt));
    expect(flagsOf(session.save)).toEqual({ canPersist: false, lastReadFailed: false, hasUnsavedChanges: true, lastWriteFailed: true });
    expect(warningsWith(warn, '저장에 실패했습니다')).toBe(1);

    storage.failSet = false;
    expect(session.save.addNumber(currencyId, 2)).toBe(WALLET0 + 2);
    const written = saveText({ ...ECON48, [currencyId]: WALLET0 + 2 }, { lastSelectedId: SOHA });
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`, `set:${written}`]);
    expect(storage.backing.getItem(storageKey)).toBe(written);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });

  it('읽기·쓰기 모두 실패 → setItem 시도 자체가 0회(보류)이고 쓰기 실패로 표시하지 않는다 — 읽기만 돌아오면 시도(실패), 쓰기도 돌아오면 모두 기록', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    storage.failSet = true;

    enterHub(session);
    session.selectCharacter(SOHA);
    expect(session.save.addNumber(currencyId, 2)).toBe(WALLET0 + 2);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual(HELD);

    // 읽기만 돌아오고 쓰기는 계속 실패: 이제야 쓰기를 시도하고(실패) 쓰기 실패로 표시한다
    storage.failGet = false;
    expect(session.save.addNumber(currencyId, 1)).toBe(WALLET0 + 3);
    const cursors = { dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } };
    const attempt = saveText({ ...ECON48, [currencyId]: WALLET0 + 3 }, { lastSelectedId: SOHA, ...cursors });
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual({ canPersist: false, lastReadFailed: false, hasUnsavedChanges: true, lastWriteFailed: true });

    // 쓰기도 돌아오면 보류·실패한 변경까지 한 번에 기록한다
    storage.failSet = false;
    expect(session.save.addNumber(currencyId, 1)).toBe(WALLET0 + 4);
    const written = saveText({ ...ECON48, [currencyId]: WALLET0 + 4 }, { lastSelectedId: SOHA, ...cursors });
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`, `set:${written}`]);
    expect(storage.backing.getItem(storageKey)).toBe(written);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });
});

describe('사례 8) 미정산 결과 재진입과 귀환 1회 지급', () => {
  const returnCursor = { return: nextCursor(CLEAR_RETURN, returnEntries.length) };
  const walletWithP = { ...ECON48, [currencyId]: WALLET0 + GRANT_P };
  /** 원본(ORIGINAL_P)의 P 를 입장에서 정산한 쓰기와 이어진 귀환 대사 커서 쓰기 */
  const settledP = saveText(walletWithP, { pendingReturn: null });
  const settledPAfterPick = saveText(walletWithP, { dialogueCursors: returnCursor, pendingReturn: null });

  it('(a) 정상: finishRun → 새로고침 → 입장 정산 1회 → 다시 새로고침 → 재지급 없음', () => {
    silenceWarn();
    const backing = backingWith(ORIGINAL);
    const page1 = openPage(backing);
    enterHub(page1.session);
    page1.session.selectCharacter(SOHA);
    const run = runOf(page1.session.startRun(11), 28);
    page1.session.finishRun(run);
    const grant = computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(grant).toBeGreaterThan(0);
    const hub = { lastKeeperId: YEONHA, lastSelectedId: SOHA };
    const enterCursor = { hubEnter: nextCursor(0, hubEnter.length) };
    expect(backing.getItem(storageKey)).toBe(saveText(ECON48, { ...hub, dialogueCursors: enterCursor, pendingReturn: run }));

    // 새로고침: 결과를 이어받아 입장에서 1회 정산
    const page2 = openPage(backing);
    const entry = enterHub(page2.session);
    expect(entry.summary).toEqual(summaryOf(run, WALLET0));
    const wallet = { ...ECON48, [currencyId]: WALLET0 + grant };
    const settled = saveText(wallet, { ...hub, dialogueCursors: enterCursor, pendingReturn: null });
    const afterPick = saveText(wallet, { ...hub, dialogueCursors: { ...enterCursor, ...returnCursor }, pendingReturn: null });
    expect(page2.storage.saveKeyWrites).toEqual([`set:${settled}`, `set:${afterPick}`]);
    expect(page2.storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(afterPick);
    expect(flagsOf(page2.session.save)).toEqual(PERSISTED);

    // 다시 새로고침: 재지급 없음
    const page3 = openPage(backing);
    expect(page3.session.consumePendingReturn()).toBeNull();
    expect(page3.session.getCurrency()).toBe(WALLET0 + grant);
    expect(page3.storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(afterPick);
  });

  it('(b) 원본에 P + 새로고침 때 읽기 실패 → 입장에서 지급·쓰기 없음, P 유지 → 읽기 정상으로 다시 새로고침 → P 정확히 1회 → 다시 새로고침 → 재지급 없음', () => {
    silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const page1 = openPage(backing, { failGet: true });
    const entry1 = enterHub(page1.session);
    expect(entry1.summary).toBeNull();
    expect(page1.session.getCurrency()).toBe(saveDefault[currencyId]); // 임시 기본값 (지급 없음)
    expect(page1.storage.saveKeyWrites).toEqual([]);
    expect(page1.storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(ORIGINAL_P); // P 유지
    expect(flagsOf(page1.session.save)).toEqual(HELD);

    const page2 = openPage(backing);
    const entry2 = enterHub(page2.session);
    expect(entry2.summary).toEqual(summaryOf(PENDING, WALLET0));
    expect(page2.storage.saveKeyWrites).toEqual([`set:${settledP}`, `set:${settledPAfterPick}`]);
    expect(backing.getItem(storageKey)).toBe(settledPAfterPick);
    expect(flagsOf(page2.session.save)).toEqual(PERSISTED);

    const page3 = openPage(backing);
    expect(page3.session.consumePendingReturn()).toBeNull();
    expect(page3.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(page3.storage.saveKeyWrites).toEqual([]);
  });

  it('(c) P 를 정상 로드 → 읽기 실패 중 입장 정산(세션 배너 summary 있음) → 새로고침(읽기 정상) → P 1회 지급(저장 지갑 = 48+정산액, 두 번 아님) → 새로고침 → 재지급 없음', () => {
    silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const page1 = openPage(backing);
    page1.storage.failGet = true;
    const entry1 = enterHub(page1.session);
    expect(entry1.summary).toEqual(summaryOf(PENDING, WALLET0)); // 세션 배너
    expect(page1.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(page1.storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(ORIGINAL_P);
    expect(flagsOf(page1.session.save)).toEqual(HELD);

    // 새로고침 (보류 정산은 기록되지 않았다): 원본의 P 를 1회 정산
    const page2 = openPage(backing);
    const entry2 = enterHub(page2.session);
    expect(entry2.summary).toEqual(summaryOf(PENDING, WALLET0));
    expect(page2.storage.saveKeyWrites).toEqual([`set:${settledP}`, `set:${settledPAfterPick}`]);
    expect(backing.getItem(storageKey)).toBe(settledPAfterPick);
    expect(page2.session.getCurrency()).toBe(WALLET0 + GRANT_P);

    const page3 = openPage(backing);
    expect(page3.session.consumePendingReturn()).toBeNull();
    expect(page3.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(page3.storage.saveKeyWrites).toEqual([]);
  });

  it('(d) P 정상 로드 → 읽기 실패 중 정산 → 같은 세션에서 읽기 복구 → 다음 쓰기가 P 의 1회 정산을 기록 → 새 세션에서 미정산 없음·지갑 48+정산액', () => {
    silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const page1 = openPage(backing);
    const external = countExternalChanges(page1.session.save);
    page1.storage.failGet = true;
    expect(enterHub(page1.session).summary).toEqual(summaryOf(PENDING, WALLET0));
    expect(page1.storage.saveKeyWrites).toEqual([]);

    page1.storage.failGet = false;
    page1.session.selectCharacter(SOHA);
    const expected = saveText(walletWithP, { lastSelectedId: SOHA, dialogueCursors: returnCursor, pendingReturn: null });
    expect(page1.storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(page1.session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);

    const page2 = openPage(backing);
    expect(page2.session.hasPendingReturn).toBe(false);
    expect(page2.session.consumePendingReturn()).toBeNull();
    expect(page2.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(page2.storage.saveKeyWrites).toEqual([]);
  });

  it('(e) 첫 읽기 실패 세션의 보류가 복구로 버려지면(원본 우선) 원본의 P 가 남아 같은 세션의 다음 출격에서 정확히 1회 정산된다', () => {
    silenceWarn();
    expect(GRANT_P).toBeGreaterThan(0);
    const backing = backingWith(ORIGINAL_P);
    const page1 = openPage(backing, { failGet: true });
    const external = countExternalChanges(page1.session.save);
    expect(enterHub(page1.session).summary).toBeNull(); // 임시 기본값에는 P 가 없다
    page1.session.selectCharacter(SOHA); // 보류
    expect(page1.storage.saveKeyWrites).toEqual([]);

    // 복구: 원본을 따른다 — 보류는 버리고, P 는 원본에 그대로 남는다
    page1.storage.failGet = false;
    expect(page1.session.dialogue.nextHubLine(YEONHA)).not.toBeNull();
    const yeonhaCursor = { [YEONHA]: nextCursor(0, manager.findCharacter(YEONHA)?.hubLines.length ?? 0) };
    const afterLine = saveText(ECON48, { hubLineCursors: yeonhaCursor, pendingReturn: PENDING });
    expect(page1.storage.saveKeyWrites).toEqual([`set:${afterLine}`]);
    expect(page1.session.hasPendingReturn).toBe(true);
    expect(external.count).toBe(1);

    // 같은 세션의 출격: 지킴이 기록과 같은 쓰기에서 P 를 1회 정산한다
    page1.session.startRun(5);
    const afterStart = saveText(walletWithP, {
      lastKeeperId: YEONHA,
      lastSelectedId: SOHA,
      hubLineCursors: yeonhaCursor,
      pendingReturn: null,
    });
    expect(page1.storage.saveKeyWrites).toEqual([`set:${afterLine}`, `set:${afterStart}`]);
    expect(backing.getItem(storageKey)).toBe(afterStart);
    expect(page1.session.getCurrency()).toBe(WALLET0 + GRANT_P);

    const page2 = openPage(backing);
    expect(page2.session.consumePendingReturn()).toBeNull();
    expect(page2.session.getCurrency()).toBe(WALLET0 + GRANT_P);
    expect(page2.storage.saveKeyWrites).toEqual([]);
  });
});

describe('사례 9) 사용자 확인 저장 초기화 유지', () => {
  it('읽기 실패 중 resetSave() → removeItem 1회로 원본 삭제·메모리 기본값 → 이후 자동 저장은 계속 보류(setItem 0회) → 복구(저장소 null = 기준 null) 뒤 다음 변경이 보류분과 함께 기록된다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    session.selectCharacter(SOHA);
    session.save.addNumber(currencyId, 5);
    expect(flagsOf(session.save)).toEqual(HELD);

    session.resetSave();
    expect(storage.saveKeyWrites).toEqual(['remove']);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBeNull();
    expect(session.save.data).toEqual(saveData());
    expect(session.selectedCharacterId).toBeNull();
    // 읽기 실패 표시는 그대로(읽기를 시도하지 않았다), 미기록 변경은 없다
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    // 이후 자동 저장은 계속 보류
    enterHub(session);
    session.selectCharacter(YEONHA);
    expect(storage.saveKeyWrites).toEqual(['remove']);
    expect(storage.backing.getItem(storageKey)).toBeNull();
    expect(flagsOf(session.save)).toEqual(HELD);

    // 복구: 저장소 null = 기준 원문 null → 보류분을 이어서 기록한다
    storage.failGet = false;
    expect(session.save.addNumber(currencyId, 3)).toBe(saveDefault[currencyId] + 3);
    const expected = saveText(
      { [currencyId]: saveDefault[currencyId] + 3 },
      { lastSelectedId: YEONHA, dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } },
    );
    expect(storage.saveKeyWrites).toEqual(['remove', `set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it('첫 읽기 실패(임시 기본값) 중에도 resetSave() 는 원본을 지우고 기준 원문이 "키 없음"이 된다 — 복구 뒤 보류분을 이어서 기록한다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    const external = countExternalChanges(session.save);
    session.selectCharacter(SOHA);

    session.resetSave();
    expect(storage.saveKeyWrites).toEqual(['remove']);
    expect(storage.backing.getItem(storageKey)).toBeNull();
    expect(session.save.data).toEqual(saveData());
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    session.selectCharacter(YEONHA); // 보류
    expect(storage.saveKeyWrites).toEqual(['remove']);
    storage.failGet = false;
    session.save.addNumber(currencyId, 2);
    const expected = saveText({ [currencyId]: saveDefault[currencyId] + 2 }, { lastSelectedId: YEONHA });
    expect(storage.saveKeyWrites).toEqual(['remove', `set:${expected}`]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it('손상 원본을 알고 있으면 읽기 실패 중 resetSave() 도 지우기 전에 백업한다', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(CORRUPT));
    storage.failGet = true;
    session.selectCharacter(SOHA); // 읽기 실패 → 보류 (백업·쓰기 없음)
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(HELD);
    const mark = storage.accessLog.length;

    session.resetSave();
    expect(storage.accessLog.slice(mark)).toEqual(['set:backup', 'remove:save']);
    expect(storage.backupKeyWrites).toEqual([`set:${CORRUPT}`]);
    expect(storage.saveKeyWrites).toEqual(['remove']);
    expect(storage.backing.getItem(backupKey)).toBe(CORRUPT);
    expect(storage.backing.getItem(storageKey)).toBeNull();
    expect(session.save.backupKey).toBe(backupKey);
    expect(session.save.data).toEqual(saveData());
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);
  });

  it('읽기 실패 중 resetSave() 의 지우기가 실패하면 lastWriteFailed·미기록 — 읽기·지우기가 돌아온 뒤 이어진 쓰기가 성공하면 초기화 상태가 저장된다', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    storage.failRemove = true;
    session.selectCharacter(SOHA);

    session.resetSave();
    expect(storage.saveKeyWrites).toEqual(['remove']); // 시도 1회 (실패)
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(session.save.data).toEqual(saveData());
    expect(flagsOf(session.save)).toEqual({ canPersist: false, lastReadFailed: true, hasUnsavedChanges: true, lastWriteFailed: true });

    storage.failGet = false;
    storage.failRemove = false;
    session.selectCharacter(YEONHA);
    const expected = saveText({}, { lastSelectedId: YEONHA });
    expect(storage.saveKeyWrites).toEqual(['remove', `set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });

  it('[2차 정책 6 · 잔여 한계 R-1] 첫 읽기부터 실패한 세션에서 resetSave() 의 지우기까지 실패하면, 복구 때 원본을 따라(5b) 초기화가 적용되지 않는다 — 다시 초기화하면 지워진다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    const external = countExternalChanges(session.save);
    storage.failRemove = true;
    session.resetSave();
    expect(storage.saveKeyWrites).toEqual(['remove']); // 시도 1회 (실패)
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual({ canPersist: false, lastReadFailed: true, hasUnsavedChanges: true, lastWriteFailed: true });

    // 복구: 기준 원문을 모르고 원본이 있다 → 원본을 따르고 미기록 초기화는 버린다(쓰기 0회).
    // 지우기 실패 표시(lastWriteFailed)는 다음 쓰기·지우기가 성공할 때까지 남으므로 아직 저장 가능이 아니다
    storage.failGet = false;
    storage.failRemove = false;
    session.save.flush();
    expect(storage.saveKeyWrites).toEqual(['remove']);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(flagsOf(session.save)).toEqual({ canPersist: false, lastReadFailed: false, hasUnsavedChanges: false, lastWriteFailed: true });
    expect(external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);

    // 다시 초기화하면 지워지고 기준 원문은 '키 없음'이다
    session.resetSave();
    expect(storage.saveKeyWrites).toEqual(['remove', 'remove']);
    expect(storage.backing.getItem(storageKey)).toBeNull();
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });
});

describe('사례 10) 대사 커서(DialogueManager) — 읽기 복구가 pick·nextHubLine 의 transact 안에서 일어나면 원본 커서에서 이어 간다', () => {
  it('pickHubArrival: 첫 읽기 실패 세션의 첫 transact 가 입장 대사 pick 이면 원본 hubEnter 커서(1) 기준 대사를 고르고 (1+1)%개수 를 저장한다', () => {
    silenceWarn();
    expect(hubEnter.length).toBeGreaterThanOrEqual(2);
    const original = saveText(ECON48, { dialogueCursors: { hubEnter: 1 } });
    const { storage, session } = openPage(backingWith(original), { failGet: true });
    storage.failGet = false;
    const external = countExternalChanges(session.save);

    // 정산 없이 곧바로 입장 대사 — 읽기 복구가 pick 의 transact 안에서 일어난다
    const picked = session.dialogue.pickHubArrival({ selectedCharacterId: null, outcome: null });
    expect(picked.map((item) => item.entry.id)).toEqual([hubEnter[1].id]);
    const expected = saveText(ECON48, { dialogueCursors: { hubEnter: nextCursor(1, hubEnter.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
  });

  it('nextHubLine: 첫 읽기 실패 세션의 첫 transact 가 허브 라인이면 원본 커서(2) 기준 라인을 돌려주고 (2+1)%개수 를 저장한다', () => {
    silenceWarn();
    expect(sohaLines.length).toBeGreaterThanOrEqual(3);
    const original = saveText(ECON48, { hubLineCursors: { [SOHA]: 2 } });
    const { storage, session } = openPage(backingWith(original), { failGet: true });
    storage.failGet = false;
    const external = countExternalChanges(session.save);

    expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[2] });
    const expected = saveText(ECON48, { hubLineCursors: { [SOHA]: nextCursor(2, sohaLines.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
  });

  it('pickHubArrival: 정상 로드 뒤 읽기 실패 중 다른 작성자가 커서를 진행했으면, 복구한 pick 이 그 원본 커서에서 이어 간다(보류 커서는 버림)', () => {
    const warn = silenceWarn();
    const backing = backingWith(ORIGINAL);
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const externalA = countExternalChanges(tabA.session.save);
    const ctx = { selectedCharacterId: null, outcome: null };
    tabA.storage.failGet = true;
    expect(tabA.session.dialogue.pickHubArrival(ctx).map((item) => item.entry.id)).toEqual([hubEnter[0].id]); // A 보류 커서 1

    // B 가 두 번 골라 원본 커서를 (0 → 1 → 2%개수) 로 진행한다
    tabB.session.dialogue.pickHubArrival(ctx);
    tabB.session.dialogue.pickHubArrival(ctx);
    const cursorByB = nextCursor(1, hubEnter.length);
    expect(cursorByB).not.toBe(1); // A 의 보류 커서(1)와 달라야 구별된다
    expect(backing.getItem(storageKey)).toBe(saveText(ECON48, { dialogueCursors: { hubEnter: cursorByB } }));

    tabA.storage.failGet = false;
    const picked = tabA.session.dialogue.pickHubArrival(ctx);
    expect(picked.map((item) => item.entry.id)).toEqual([hubEnter[cursorByB].id]);
    const expected = saveText(ECON48, { dialogueCursors: { hubEnter: nextCursor(cursorByB, hubEnter.length) } });
    expect(tabA.storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(externalA.count).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });

  it('nextHubLine: 정상 로드 뒤 읽기 실패 중 다른 작성자가 커서를 진행했으면, 복구한 nextHubLine 이 그 원본 커서에서 이어 간다(보류 커서는 버림)', () => {
    const warn = silenceWarn();
    expect(sohaLines.length).toBeGreaterThanOrEqual(3);
    const backing = backingWith(ORIGINAL);
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const externalA = countExternalChanges(tabA.session.save);
    tabA.storage.failGet = true;
    expect(tabA.session.dialogue.nextHubLine(SOHA)?.text).toBe(sohaLines[0]); // A 보류 커서 1

    expect(tabB.session.dialogue.nextHubLine(SOHA)?.text).toBe(sohaLines[0]);
    expect(tabB.session.dialogue.nextHubLine(SOHA)?.text).toBe(sohaLines[1]); // 원본 커서 2

    tabA.storage.failGet = false;
    expect(tabA.session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[2] });
    const expected = saveText(ECON48, { hubLineCursors: { [SOHA]: nextCursor(2, sohaLines.length) } });
    expect(tabA.storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(externalA.count).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });

  it('nextHubLine: 원본이 그대로면 보류 중 진행한 커서에서 이어 간다 — 원본 커서로 되돌아가 같은 라인을 반복하지 않는다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.dialogue.nextHubLine(SOHA)?.text).toBe(sohaLines[0]); // 보류 커서 1
    expect(storage.saveKeyWrites).toEqual([]);

    storage.failGet = false;
    expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[1] });
    const expected = saveText(ECON48, { hubLineCursors: { [SOHA]: nextCursor(1, sohaLines.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// [2차] 적대적 검토(R-1~R-10) 반영 정책
// ---------------------------------------------------------------------------

describe('[2차] 정책 5e) flush() — 기록하지 못한 변경이 있을 때만 원본을 확인해 기록한다 (main.ts 가 pagehide·숨김 전환에서 부른다)', () => {
  it('미기록 변경이 없으면 저장소에 접근하지 않는다(getItem 도 없음) — 저장 가능 상태도, 읽기 실패 중 보류한 변경이 없는 상태도', () => {
    silenceWarn();
    const normal = openPage(backingWith(ORIGINAL));
    const before = normal.session.save.data;
    expect(flagsOf(normal.session.save)).toEqual(PERSISTED);
    const mark = normal.storage.accessLog.length;
    normal.session.save.flush();
    expect(normal.storage.accessLog.slice(mark)).toEqual([]);
    expect(normal.session.save.data).toBe(before);
    expect(flagsOf(normal.session.save)).toEqual(PERSISTED);

    // 첫 읽기 실패 + 무변경 save() 뿐: 기록할 것이 없으므로 읽을 수 있게 되어도 확인하지 않는다(읽기 실패 표시 그대로)
    const failing = openPage(backingWith(ORIGINAL), { failGet: true });
    const external = countExternalChanges(failing.session.save);
    failing.session.save.save();
    expect(flagsOf(failing.session.save)).toEqual(READ_FAILED_CLEAN);
    failing.storage.failGet = false;
    const failingMark = failing.storage.accessLog.length;
    failing.session.save.flush();
    expect(failing.storage.accessLog.slice(failingMark)).toEqual([]);
    expect(failing.session.save.data).toEqual(saveData());
    expect(flagsOf(failing.session.save)).toEqual(READ_FAILED_CLEAN);
    expect(failing.storage.saveKeyWrites).toEqual([]);
    expect(external.count).toBe(0);
  });

  it('읽기 실패가 이어지면 확인(getItem 1회)만 하고 쓰지 않는다 — 스냅샷·플래그 불변, 알림 없음', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    const before = session.save.data;
    expect(flagsOf(session.save)).toEqual(HELD);

    const mark = storage.accessLog.length;
    session.save.flush();
    expect(storage.accessLog.slice(mark)).toEqual(['get:save']);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(session.save.data).toBe(before);
    expect(flagsOf(session.save)).toEqual(HELD);
    expect(external.count).toBe(0);
    // 읽기 실패 경고는 실패가 시작될 때 한 번뿐이다
    expect(warningsWith(warn, READ_FAILED_WARNING)).toBe(1);
  });

  it('5a — 원본 = 기준 원문이면 보류 변경을 setItem 1회로 기록해 저장 가능이 되고(알림 없음), 다시 부르면 저장소에 접근하지 않는다', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    session.selectCharacter(SOHA);
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.save.flush();
    const expected = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 }, { lastSelectedId: SOHA });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);

    const again = storage.accessLog.length;
    session.save.flush();
    expect(storage.accessLog.slice(again)).toEqual([]);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it("5a' — 저장 없음 + 첫 읽기 실패로 쌓은 보류 진행(선택·허브 라인 커서)을 복구(저장 없음) 뒤 setItem 1회로 새로 쓴다(알림·버림 없음)", () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(null), { failGet: true });
    const external = countExternalChanges(session.save);
    session.selectCharacter(SOHA);
    expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[0] });
    expect(flagsOf(session.save)).toEqual(HELD);
    expect(storage.saveKeyWrites).toEqual([]);

    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.save.flush();
    const expected = saveText({}, { lastSelectedId: SOHA, hubLineCursors: { [SOHA]: nextCursor(0, sohaLines.length) } });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it('5b — 기준 원문을 모르는데(첫 읽기 실패) 원본이 있으면 원본을 따르고 보류 변경을 버린다 — 경고 문구(sync)·알림 1회, 쓰기 0회', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    const external = countExternalChanges(session.save);
    session.selectCharacter(SOHA);
    expect(session.save.addNumber(currencyId, 5)).toBe(saveDefault[currencyId] + 5);
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.save.flush();
    expect(storage.accessLog.slice(mark)).toEqual(['get:save']);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(1);
  });

  it('5b — 정상 로드 뒤 읽기 실패 중 다른 작성자가 원본을 바꿨으면 그 원본을 따르고 보류 변경을 버린다 — 쓰기 0회·알림 1회', () => {
    const warn = silenceWarn();
    const backing = backingWith(ORIGINAL);
    const { storage, session } = openPage(backing);
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5); // 보류
    const other = openPage(backing);
    expect(other.session.save.addNumber(currencyId, 10)).toBe(WALLET0 + 10);
    const changedByOther = saveText({ ...ECON48, [currencyId]: WALLET0 + 10 });
    expect(backing.getItem(storageKey)).toBe(changedByOther);

    storage.failGet = false;
    session.save.flush();
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(changedByOther);
    expect(session.save.data).toEqual(JSON.parse(changedByOther));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
  });

  it('transact 레시피 안에서 부르면 아무것도 하지 않는다(예외 없음·저장소 접근 없음) — 보류 변경은 바깥 transact 가 1회 이어 쓴다', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    expect(flagsOf(session.save)).toEqual(HELD);
    storage.failGet = false;

    const value = session.save.transact(() => {
      const inside = storage.accessLog.length;
      expect(() => session.save.flush()).not.toThrow();
      expect(storage.accessLog.length).toBe(inside);
      expect(session.save.hasUnsavedChanges).toBe(true);
      return { value: '레시피' };
    });
    expect(value).toBe('레시피');
    const expected = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });

  it('[3차 정책 5a · R2-B7] 5a 확인 뒤 레시피가 예외를 던지면 예외를 다시 던지기 전에 보류 변경을 그 자리에서 setItem 1회로 기록한다(예외는 그대로 전파, 저장 가능) — 다음 flush 는 저장소에 접근하지 않는다', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    expect(flagsOf(session.save)).toEqual(HELD);
    storage.failGet = false;

    const failure = new Error('레시피 실패 (테스트)');
    const mark = storage.accessLog.length;
    let recipeSaw: SaveData | null = null;
    const thrown = thrownBy(() =>
      session.save.transact((current) => {
        recipeSaw = current;
        throw failure;
      }),
    );
    // 레시피가 던진 예외가 그대로 전파된다 (이어쓰기가 삼키거나 바꾸지 않는다)
    expect(thrown).toBe(failure);
    const held = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 });
    // 레시피는 원본(= 기준 원문) 위의 보류 스냅샷을 받았다
    expect(recipeSaw).toEqual(JSON.parse(held));
    // 확인(get) → 레시피 예외 → 다시 던지기 전에 보류 변경 기록(set) 1회
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(held);
    expect(session.save.data).toEqual(JSON.parse(held));
    expect(session.save.canPersist).toBe(true);
    expect(session.save.hasUnsavedChanges).toBe(false);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);

    // 다음 flush: 기록할 것이 없으므로 저장소에 접근하지 않는다
    const again = storage.accessLog.length;
    session.save.flush();
    expect(storage.accessLog.slice(again)).toEqual([]);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });

  it('쓰기 실패 뒤에는 변경 없는 transact 와 flush 가 다시 시도한다 — 쓰기가 돌아오면 1회로 기록하고 저장 가능', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failSet = true;
    session.selectCharacter(SOHA); // 시도 1 (실패)
    const attempt = saveText(ECON48, { lastSelectedId: SOHA });
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`]);
    expect(flagsOf(session.save)).toEqual(WRITE_FAILED);

    // 쓰기가 계속 실패하는 동안: 변경 없는 transact 도 원본 확인 뒤 다시 시도한다 (실패 — 상태 그대로)
    expect(session.consumePendingReturn()).toBeNull();
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`, `set:${attempt}`]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual(WRITE_FAILED);

    // 쓰기가 돌아오면 변경 없는 transact(기본 선택)가 기록한다
    storage.failSet = false;
    const mark = storage.accessLog.length;
    expect(session.applyDefaultSelection()).toBe(defaultSelectionFor(null));
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${attempt}`, `set:${attempt}`, `set:${attempt}`]);
    expect(storage.backing.getItem(storageKey)).toBe(attempt);
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // flush 도 같다: 쓰기 실패로 남은 변경을 다시 시도하고(실패), 쓰기가 돌아오면 1회로 기록한다
    storage.failSet = true;
    expect(session.save.addNumber(currencyId, 2)).toBe(WALLET0 + 2); // 시도 (실패)
    const attempt2 = saveText({ ...ECON48, [currencyId]: WALLET0 + 2 }, { lastSelectedId: SOHA });
    expect(flagsOf(session.save)).toEqual(WRITE_FAILED);
    session.save.flush(); // 시도 (실패)
    expect(storage.saveKeyWrites.slice(3)).toEqual([`set:${attempt2}`, `set:${attempt2}`]);
    expect(flagsOf(session.save)).toEqual(WRITE_FAILED);
    storage.failSet = false;
    const flushMark = storage.accessLog.length;
    session.save.flush();
    expect(storage.accessLog.slice(flushMark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites.slice(3)).toEqual([`set:${attempt2}`, `set:${attempt2}`, `set:${attempt2}`]);
    expect(storage.backing.getItem(storageKey)).toBe(attempt2);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(warningsWith(warn, '저장에 실패했습니다')).toBe(4);
  });
});

/**
 * 읽기가 돌아온 뒤의 첫 확인 — 'flush' 는 페이지 이탈(main.ts pagehide), 'transact' 는 결과 확인 뒤 허브 입장의 기본 선택(변경 없는
 * transact), 'storage 이벤트' 는 다른 탭이 같은 키를 건드린 알림(window 'storage')
 */
type RecoveryVia = 'flush' | 'transact' | 'storage 이벤트';
const RECOVERY_VIAS: readonly RecoveryVia[] = ['flush', 'transact', 'storage 이벤트'];
/**
 * [3차] 'storage' 이벤트 없이 확인하는 경로 — 기준 원문을 모르는 동안 같은 키 이벤트를 받으면(foreignChangeSeen) 5a' 를 쓰지 않으므로
 * 5a' 이어쓰기는 이 두 경로로만 일어난다 (이벤트 경로는 이벤트 자체가 다른 작성자의 증거다 — 정책 5a' 단서)
 */
const NO_EVENT_VIAS: readonly RecoveryVia[] = ['flush', 'transact'];

function recoverVia(via: RecoveryVia, session: GameSession, events: FakeStorageEvents): void {
  switch (via) {
    case 'flush':
      session.save.flush();
      return;
    case 'transact':
      session.applyDefaultSelection();
      return;
    case 'storage 이벤트':
      events.emit(storageKey);
      return;
    default: {
      const unknownVia: never = via;
      throw new Error(`알 수 없는 복구 경로: ${String(unknownVia)}`);
    }
  }
}

describe("[2차] 정책 5a') 신규 플레이어 — 저장 없음 + 첫 읽기 실패 뒤 복구되면 보류 진행과 끝낸 런 결과를 이어 쓴다", () => {
  it.each(NO_EVENT_VIAS)(
    '선택·출격·finishRun(P) 을 메모리에만 둔 결과 화면 → 복구(저장 없음) → 다음 %s 가 P 를 포함해 setItem 1회 기록 → 새로고침에서 P 정확히 1회 정산 → 다시 새로고침해도 재지급 없음',
    (via) => {
      const warn = silenceWarn();
      const backing = backingWith(null);
      const events = new FakeStorageEvents();
      const page1 = openPage(backing, { failGet: true, events });
      const external = countExternalChanges(page1.session.save);
      expect(flagsOf(page1.session.save)).toEqual(READ_FAILED_CLEAN);

      const entry = enterHub(page1.session);
      expect(entry.summary).toBeNull();
      expect(entry.picked.map((item) => item.entry.id)).toEqual([hubEnter[0].id]);
      page1.session.selectCharacter(SOHA);
      const launch = page1.session.startRun(7);
      expect([launch.characterId, launch.keeperId]).toEqual([SOHA, YEONHA]);
      const run = runOf(launch, 28);
      const grant = computeReturnGrant(data, run.shardsEarned, run.outcome);
      expect(grant).toBeGreaterThan(0);
      page1.session.finishRun(run);
      // 결과 화면: 런 결과는 이번 세션의 메모리에만 있다 (저장소는 여전히 비어 있다)
      expect(page1.session.peekPendingReturn()).toEqual(run);
      // 읽기 실패가 이어지는 동안의 확인(같은 경로)은 아무것도 쓰지 않는다
      recoverVia(via, page1.session, events);
      expect(page1.storage.saveKeyWrites).toEqual([]);
      expect(page1.storage.backupKeyWrites).toEqual([]);
      expect(backing.size).toBe(0);
      expect(flagsOf(page1.session.save)).toEqual(HELD);

      // 읽기 복구 — 원본은 여전히 '저장 없음': 보류 진행 + P 를 1회로 이어 쓴다
      page1.storage.failGet = false;
      const mark = page1.storage.accessLog.length;
      recoverVia(via, page1.session, events);
      const hub = { lastKeeperId: YEONHA, lastSelectedId: SOHA };
      const enterCursor = { hubEnter: nextCursor(0, hubEnter.length) };
      const written = saveText({}, { ...hub, dialogueCursors: enterCursor, pendingReturn: run });
      expect(page1.storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
      expect(page1.storage.saveKeyWrites).toEqual([`set:${written}`]);
      expect(page1.storage.backupKeyWrites).toEqual([]);
      expect(backing.getItem(storageKey)).toBe(written);
      expect(page1.session.save.data).toEqual(JSON.parse(written));
      expect(flagsOf(page1.session.save)).toEqual(PERSISTED);
      expect(external.count).toBe(0);
      expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
      if (via === 'transact') expect(page1.session.selectedCharacterId).toBe(defaultSelectionFor(YEONHA));

      // 새로고침(결과 화면에서): 다음 허브 입장에서 P 를 정확히 1회 정산한다
      const page2 = openPage(backing);
      expect(page2.session.peekPendingReturn()).toEqual(run);
      const back = enterHub(page2.session);
      expect(back.summary).toEqual(summaryOf(run, saveDefault[currencyId]));
      expect(back.picked.map((item) => item.entry.id)).toEqual([returnEntries[CLEAR_RETURN].id]);
      const wallet = { [currencyId]: saveDefault[currencyId] + grant };
      const settled = saveText(wallet, { ...hub, dialogueCursors: enterCursor, pendingReturn: null });
      const afterPick = saveText(wallet, {
        ...hub,
        dialogueCursors: { ...enterCursor, return: nextCursor(CLEAR_RETURN, returnEntries.length) },
        pendingReturn: null,
      });
      expect(page2.storage.saveKeyWrites).toEqual([`set:${settled}`, `set:${afterPick}`]);
      expect(page2.storage.backupKeyWrites).toEqual([]);
      expect(backing.getItem(storageKey)).toBe(afterPick);
      expect(page2.session.getCurrency()).toBe(saveDefault[currencyId] + grant);

      // 다시 새로고침: 재지급 없음
      const page3 = openPage(backing);
      expect(page3.session.consumePendingReturn()).toBeNull();
      expect(page3.session.getCurrency()).toBe(saveDefault[currencyId] + grant);
      expect(page3.storage.saveKeyWrites).toEqual([]);
      expect(backing.getItem(storageKey)).toBe(afterPick);
    },
  );

  it("[3차 정책 5a' 단서 · R2-B4] 같은 흐름을 'storage' 이벤트로 확인하면 — 기준 원문을 모르는 동안 받은 같은 키 이벤트는 다른 작성자의 증거라 5a' 를 쓰지 않고 5b 로 원본(저장 없음)을 따라 보류 진행(P 포함)을 버린다(sync 경고 1회·discardCount +1·알림 1회·쓰기 0) — 새로고침해도 정산할 P 가 없다", () => {
    const warn = silenceWarn();
    const backing = backingWith(null);
    const events = new FakeStorageEvents();
    const page1 = openPage(backing, { failGet: true, events });
    const external = countExternalChanges(page1.session.save);
    expect(flagsOf(page1.session.save)).toEqual(READ_FAILED_CLEAN);

    const entry = enterHub(page1.session);
    expect(entry.summary).toBeNull();
    page1.session.selectCharacter(SOHA);
    const launch = page1.session.startRun(7);
    const run = runOf(launch, 28);
    expect(computeReturnGrant(data, run.shardsEarned, run.outcome)).toBeGreaterThan(0);
    page1.session.finishRun(run);
    // 결과 화면: 런 결과는 이번 세션의 메모리에만 있다
    expect(page1.session.peekPendingReturn()).toEqual(run);
    // 읽기 실패가 이어지는 동안 받은 이벤트: 읽지 못해 처리하지 않지만(쓰기 0) 다른 작성자가 있었다는 표시는 남는다
    recoverVia('storage 이벤트', page1.session, events);
    expect(page1.storage.saveKeyWrites).toEqual([]);
    expect(backing.size).toBe(0);
    expect(flagsOf(page1.session.save)).toEqual(HELD);
    expect(page1.session.save.discardCount).toBe(0);

    // 읽기 복구 뒤의 이벤트 — 원본 '저장 없음'은 다른 탭의 초기화일 수 있으므로 원본을 따른다(5b)
    page1.storage.failGet = false;
    const mark = page1.storage.accessLog.length;
    recoverVia('storage 이벤트', page1.session, events);
    expect(page1.storage.accessLog.slice(mark)).toEqual(['get:save']);
    expect(page1.storage.saveKeyWrites).toEqual([]);
    expect(page1.storage.backupKeyWrites).toEqual([]);
    expect(backing.size).toBe(0);
    expect(page1.session.save.data).toEqual(saveData());
    expect(page1.session.peekPendingReturn()).toBeNull();
    expect(flagsOf(page1.session.save)).toEqual(PERSISTED);
    expect(page1.session.save.discardCount).toBe(1);
    expect(external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);

    // 페이지 이탈 flush 도 기록할 것이 없다
    const flushMark = page1.storage.accessLog.length;
    page1.session.save.flush();
    expect(page1.storage.accessLog.slice(flushMark)).toEqual([]);

    // 새로고침: 정산할 P 가 없고 지갑은 기본값이다
    const page2 = openPage(backing);
    expect(page2.session.peekPendingReturn()).toBeNull();
    expect(page2.session.consumePendingReturn()).toBeNull();
    expect(page2.session.getCurrency()).toBe(saveDefault[currencyId]);
    expect(page2.storage.saveKeyWrites).toEqual([]);
    expect(backing.size).toBe(0);
  });

  it.each(RECOVERY_VIAS)(
    '대비: 원본이 있으면(첫 읽기 실패 + 원본 48/2/3/1) 복구 때 5b 로 원본을 따라 보류 진행과 끝낸 런 결과를 버린다(%s, 쓰기 0회·알림 1회) — 새로고침해도 정산할 결과가 없다',
    (via) => {
      const warn = silenceWarn();
      const backing = backingWith(ORIGINAL);
      const events = new FakeStorageEvents();
      const page1 = openPage(backing, { failGet: true, events });
      const external = countExternalChanges(page1.session.save);
      enterHub(page1.session);
      page1.session.selectCharacter(SOHA);
      const run = runOf(page1.session.startRun(7), 28);
      page1.session.finishRun(run);
      expect(page1.session.peekPendingReturn()).toEqual(run);
      expect(flagsOf(page1.session.save)).toEqual(HELD);

      page1.storage.failGet = false;
      const mark = page1.storage.accessLog.length;
      recoverVia(via, page1.session, events);
      expect(page1.storage.accessLog.slice(mark)).toEqual(['get:save']);
      expect(page1.storage.saveKeyWrites).toEqual([]);
      expect(page1.storage.backupKeyWrites).toEqual([]);
      expect(backing.getItem(storageKey)).toBe(ORIGINAL);
      expect(page1.session.save.data).toEqual(saveData(ECON48));
      expect(page1.session.peekPendingReturn()).toBeNull();
      expect(flagsOf(page1.session.save)).toEqual(PERSISTED);
      expect(external.count).toBe(1);
      expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
      // 기본 선택도 원본(직전 지킴이 없음) 기준이다
      if (via === 'transact') expect(page1.session.selectedCharacterId).toBe(defaultSelectionFor(null));

      const page2 = openPage(backing);
      expect(page2.session.consumePendingReturn()).toBeNull();
      expect(page2.session.getCurrency()).toBe(WALLET0);
      expect(page2.storage.saveKeyWrites).toEqual([]);
    },
  );
});

describe('[2차] 정책 1) 규격 밖 getItem 값의 정규화 — undefined 는 저장 없음, 그 밖의 문자열 아닌 값은 String(값)', () => {
  it('getItem 이 undefined 를 돌려주는 저장소는 저장 없음이다 — 읽기 실패·복구 내역·백업이 아니고 첫 변경이 새 저장을 1회 쓴다', () => {
    const warn = silenceWarn();
    const storage = new FlakyStorage();
    storage.looseRead = () => undefined;
    const session = makeSession(storage);
    const external = countExternalChanges(session.save);
    expect(session.save.data).toEqual(saveData());
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // 입장: 정산(변경 없음)은 쓰지 않고, 입장 대사 커서(첫 변경)가 새 저장을 1회 쓴다
    const { summary } = enterHub(session);
    expect(summary).toBeNull();
    const expected = saveText({}, { dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.backupKey).toBeNull();
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("첫 읽기 예외 뒤 getItem 이 undefined 를 돌려주면 저장 없음과 같아 5a' 로 이어 쓴다 — 보류 진행을 이번 변경과 함께 setItem 1회(알림·버림 없음)", () => {
    const warn = silenceWarn();
    const storage = new FlakyStorage();
    storage.failGet = true;
    const session = makeSession(storage);
    const external = countExternalChanges(session.save);
    session.selectCharacter(SOHA); // 보류
    expect(flagsOf(session.save)).toEqual(HELD);

    storage.failGet = false;
    storage.looseRead = () => undefined;
    expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[0] });
    const expected = saveText({}, { lastSelectedId: SOHA, hubLineCursors: { [SOHA]: nextCursor(0, sohaLines.length) } });
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(expected);
    expect(session.save.loadIssues).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it.each([
    { label: '숫자 42', make: (): unknown => 42, text: '42', issue: '저장 데이터가 객체가 아닙니다(42) → 기본값으로 복구' },
    {
      label: '객체(부를 때마다 새 객체)',
      make: (): unknown => ({ version: 1 }),
      text: '[object Object]',
      issue: '저장 데이터 JSON 파싱 실패 → 기본값으로 복구',
    },
  ])(
    'getItem 이 $label 을 돌려주면 String 으로 본 원문 "$text" 의 해석 실패로 기본값에서 시작하고, 덮어쓰기 직전에 백업 키에 그 원문을 1회 복사한다(다시 읽기·알림 없음)',
    ({ make, text, issue }) => {
      const warn = silenceWarn();
      const storage = new FlakyStorage();
      storage.looseRead = make;
      const session = makeSession(storage);
      const external = countExternalChanges(session.save);
      expect(session.save.data).toEqual(saveData());
      expect(session.save.loadIssues).toEqual([issue]);
      expect(session.save.backupKey).toBeNull();
      expect(flagsOf(session.save)).toEqual(PERSISTED);

      // 변경 없는 확인: 원문(String 값)이 기준 원문과 같아 다시 읽지 않고 쓰지도 않는다
      expect(session.consumePendingReturn()).toBeNull();
      expect(external.count).toBe(0);
      expect(storage.saveKeyWrites).toEqual([]);
      expect(storage.backupKeyWrites).toEqual([]);

      const mark = storage.accessLog.length;
      session.selectCharacter(SOHA);
      const expected = saveText({}, { lastSelectedId: SOHA });
      expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:backup', 'set:save']);
      expect(storage.backupKeyWrites).toEqual([`set:${text}`]);
      expect(storage.backing.getItem(backupKey)).toBe(text);
      expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
      expect(storage.backing.getItem(storageKey)).toBe(expected);
      expect(session.save.backupKey).toBe(backupKey);
      expect(flagsOf(session.save)).toEqual(PERSISTED);
      expect(external.count).toBe(0);
      expect(warningsWith(warn, BACKUP_WARNING)).toBe(1);

      // 백업은 1회뿐이다
      session.selectCharacter(YEONHA);
      expect(storage.backupKeyWrites).toEqual([`set:${text}`]);
      expect(storage.saveKeyWrites).toEqual([`set:${expected}`, `set:${saveText({}, { lastSelectedId: YEONHA })}`]);
    },
  );
});

describe('[2차] 정책 2) 실제로 바뀐 것이 없는 변경은 미기록이 아니다 (sameSave)', () => {
  it('읽기 실패 중 save()·같은 값 updateHub·selectCharacter·updateEconomy·setNumber·addNumber(0)·미정산 없는 정산은 hasUnsavedChanges=false(canPersist 는 읽기 실패로 false), 실제 변경은 true', () => {
    silenceWarn();
    const original = saveText(ECON48, { lastSelectedId: SOHA });
    const { storage, session } = openPage(backingWith(original));
    const save = session.save;
    storage.failGet = true;

    save.save();
    expect(flagsOf(save)).toEqual(READ_FAILED_CLEAN);
    save.updateHub({ lastSelectedId: SOHA, lastKeeperId: null });
    expect(flagsOf(save)).toEqual(READ_FAILED_CLEAN);
    session.selectCharacter(SOHA);
    save.updateEconomy({ [currencyId]: WALLET0, [dewTea.id]: ECON48[dewTea.id] });
    save.setNumber(currencyId, WALLET0);
    expect(save.addNumber(currencyId, 0)).toBe(WALLET0);
    expect(session.consumePendingReturn()).toBeNull();
    expect(save.transact(() => ({ value: '무변경', change: { hub: { dialogueCursors: {} } } }))).toBe('무변경');
    expect(save.hasUnsavedChanges).toBe(false);
    expect(save.canPersist).toBe(false);
    expect(flagsOf(save)).toEqual(READ_FAILED_CLEAN);
    expect(save.data).toEqual(JSON.parse(original));
    expect(storage.saveKeyWrites).toEqual([]);

    // 실제 변경은 미기록이다
    save.updateHub({ lastSelectedId: YEONHA });
    expect(save.hasUnsavedChanges).toBe(true);
    expect(flagsOf(save)).toEqual(HELD);
    expect(storage.saveKeyWrites).toEqual([]);
  });

  it("무변경만 있었다면 5b 복구(첫 읽기 실패 + 원본 있음) 때 원본을 따르되 '버립니다' 경고가 없다 — 실제 변경이 있었으면 같은 복구에서 경고 1회", () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL), { failGet: true });
    const external = countExternalChanges(session.save);
    session.save.save();
    session.save.updateHub({ lastSelectedId: null });
    session.save.updateEconomy({ [currencyId]: saveDefault[currencyId] });
    expect(session.consumePendingReturn()).toBeNull();
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    storage.failGet = false;
    expect(session.applyDefaultSelection()).toBe(defaultSelectionFor(null));
    expect(session.save.data).toEqual(saveData(ECON48));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(external.count).toBe(1);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);

    // 대비: 실제 변경(선택)이 있었으면 같은 복구에서 버림 경고 1회
    const other = openPage(backingWith(ORIGINAL), { failGet: true });
    other.session.save.updateHub({ lastSelectedId: SOHA });
    expect(flagsOf(other.session.save)).toEqual(HELD);
    other.storage.failGet = false;
    expect(other.session.applyDefaultSelection()).toBe(defaultSelectionFor(null));
    expect(other.session.save.data).toEqual(saveData(ECON48));
    expect(other.storage.saveKeyWrites).toEqual([]);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
  });
});

describe('[2차] 정책 7) 기본 선택 applyDefaultSelection 은 transact 안에서 계산한다', () => {
  it('첫 읽기만 실패 + 원본에 직전 지킴이 → 원본의 지킴이를 기본 선택으로 돌려준다(데이터 규칙 nextDefault) — 알림 1회, 쓰기 0회', () => {
    silenceWarn();
    const original = saveText(ECON48, { lastKeeperId: YEONHA });
    const expected = defaultSelectionFor(YEONHA);
    expect(expected).not.toBeNull();
    // 임시 기본값(직전 지킴이 없음)으로 고른 값과 달라야 구별된다
    expect(defaultSelectionFor(null)).not.toBe(expected);
    const { storage, session } = openPage(backingWith(original), { failGet: true });
    storage.failGet = false;
    const external = countExternalChanges(session.save);
    expect(session.save.data.hub.lastKeeperId).toBeNull(); // 임시 기본값

    expect(session.applyDefaultSelection()).toBe(expected);
    expect(session.selectedCharacterId).toBe(expected);
    expect(external.count).toBe(1);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backupKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(original);
    expect(session.save.data).toEqual(JSON.parse(original));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });

  it('정상 로드 뒤 읽기 실패 중 다른 작성자가 직전 지킴이를 바꿨으면, 복구한 기본 선택은 그 원본의 지킴이다(보류 변경은 버림)', () => {
    silenceWarn();
    const backing = backingWith(saveText(ECON48, { lastKeeperId: YEONHA }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const externalA = countExternalChanges(tabA.session.save);
    tabA.storage.failGet = true;
    expect(tabA.session.applyDefaultSelection()).toBe(defaultSelectionFor(YEONHA)); // 로드한 스냅샷 기준
    tabA.session.selectCharacter(SOHA); // 보류

    // B: 소하가 지킴이인 출격(연하 선택)으로 원본의 직전 지킴이를 바꾼다
    tabB.session.selectCharacter(YEONHA);
    expect(tabB.session.startRun(2).keeperId).toBe(SOHA);
    tabA.storage.failGet = false;
    expect(tabA.session.applyDefaultSelection()).toBe(defaultSelectionFor(SOHA));
    expect(tabA.session.selectedCharacterId).toBe(SOHA);
    expect(externalA.count).toBe(1);
    expect(tabA.storage.saveKeyWrites).toEqual([]);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
  });

  it('읽기가 계속 실패하면 이번 세션의 스냅샷 기준이다 — 임시 기본값이면 null, 이번 세션에서 출격해 메모리에 지킴이가 남으면 그 지킴이(알림·쓰기 0회)', () => {
    silenceWarn();
    const original = saveText(ECON48, { lastKeeperId: YEONHA });
    const { storage, session } = openPage(backingWith(original), { failGet: true });
    const external = countExternalChanges(session.save);
    expect(session.applyDefaultSelection()).toBe(defaultSelectionFor(null));
    expect(session.selectedCharacterId).toBeNull();
    expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);

    // 이번 세션에서 연하로 출격하면 지킴이(소하)가 메모리 스냅샷에 남는다
    session.selectCharacter(YEONHA);
    expect(session.startRun(3).keeperId).toBe(SOHA);
    expect(session.applyDefaultSelection()).toBe(defaultSelectionFor(SOHA));
    expect(session.selectedCharacterId).toBe(SOHA);
    expect(external.count).toBe(0);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(original);
    expect(flagsOf(session.save)).toEqual(HELD);
  });
});

describe('[2차] 정책 5d) load() 의 보류 버림 경고 문구', () => {
  it("load() 가 원본을 따르며 보류 변경을 버릴 때의 경고는 '다시 읽으라는 요청에 따라' 문구이고, 쓰기 직전 확인(sync)이 버릴 때의 문구와 다르다", () => {
    const warn = silenceWarn();
    expect(LOAD_DISCARD_MESSAGE).not.toBe(SYNC_DISCARD_MESSAGE);
    expect(LOAD_DISCARD_MESSAGE).toContain('다시 읽으라는 요청에 따라');
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    storage.failGet = false;
    // 원본 = 기준 원문이어도 load() 는 명시적 다시 읽기라 원본을 따르고 보류 변경을 버린다 (5a 를 적용하지 않는다)
    expect(session.save.load()).toEqual(saveData(ECON48));
    expect(storage.saveKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(warningsExactly(warn, LOAD_DISCARD_MESSAGE)).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(0);

    // 대비: 쓰기 직전 확인이 원본을 따르며 버릴 때는 sync 문구다
    const other = openPage(backingWith(ORIGINAL), { failGet: true });
    other.session.selectCharacter(SOHA);
    other.storage.failGet = false;
    other.session.selectCharacter(YEONHA);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
    expect(warningsExactly(warn, LOAD_DISCARD_MESSAGE)).toBe(1);
  });

  it("load() 는 5a' 도 적용하지 않는다 — 첫 읽기 실패 + 저장 없음에서도 다시 읽기는 보류 변경을 버리고 빈 저장(기본값)을 따른다", () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(null), { failGet: true });
    session.selectCharacter(SOHA);
    expect(flagsOf(session.save)).toEqual(HELD);
    storage.failGet = false;
    expect(session.save.load()).toEqual(saveData());
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.size).toBe(0);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(warningsExactly(warn, LOAD_DISCARD_MESSAGE)).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// [3차] 재검토(R2-B1·B2·B3(a)·B4·B5·B7) 반영 정책
// ---------------------------------------------------------------------------

/** 신규 플레이어(저장 없음)·첫 읽기 실패 세션의 보류 진행: 소하 선택 + 소하 허브 라인 1번 (이어 쓰면 이 원문) */
const NEW_PLAYER_HELD = saveText({}, { lastSelectedId: SOHA, hubLineCursors: { [SOHA]: nextCursor(0, sohaLines.length) } });

/**
 * 신규 플레이어(저장 없음) + 첫 읽기 실패 세션을 열고 보류 진행(NEW_PLAYER_HELD)을 쌓는다 — 기준 원문을 모른다.
 * 'storage' 이벤트는 events 로 보낸다.
 */
function openHeldNewPlayer(events: FakeStorageEvents) {
  const backing = backingWith(null);
  const page = openPage(backing, { failGet: true, events });
  const external = countExternalChanges(page.session.save);
  page.session.selectCharacter(SOHA);
  expect(page.session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[0] });
  expect(page.session.save.data).toEqual(JSON.parse(NEW_PLAYER_HELD));
  expect(flagsOf(page.session.save)).toEqual(HELD);
  expect(page.storage.saveKeyWrites).toEqual([]);
  return { backing, storage: page.storage, session: page.session, external };
}

describe("[3차] 정책 5a' 단서 · R2-B4 — 기준 원문을 모르는 동안 같은 키(또는 key=null) 'storage' 이벤트를 받았으면(foreignChangeSeen) 원본의 '저장 없음'을 이어 쓰지 않고 따른다(5b)", () => {
  it.each(NO_EVENT_VIAS)(
    "(i) 읽기 실패 중에 받은 같은 키 이벤트로도 표시된다 — 복구 뒤 %s 가 원본(저장 없음)을 읽으면 5a' 로 쓰지 않고 5b 로 보류 진행을 버린다(쓰기 0·알림 1회·discardCount +1·sync 경고 1회)",
    (via) => {
      const warn = silenceWarn();
      const events = new FakeStorageEvents();
      const { backing, storage, session, external } = openHeldNewPlayer(events);
      // 읽기 실패 중의 이벤트: 읽기를 시도하지만 실패해 처리하지 않는다(쓰기·알림 없음)
      const eventMark = storage.accessLog.length;
      events.emit(storageKey);
      expect(storage.accessLog.slice(eventMark)).toEqual(['get:save']);
      expect(flagsOf(session.save)).toEqual(HELD);
      expect(external.count).toBe(0);

      storage.failGet = false;
      const mark = storage.accessLog.length;
      recoverVia(via, session, events);
      expect(storage.accessLog.slice(mark)).toEqual(['get:save']);
      expect(storage.saveKeyWrites).toEqual([]);
      expect(storage.backupKeyWrites).toEqual([]);
      expect(backing.size).toBe(0);
      expect(session.save.data).toEqual(saveData());
      expect(flagsOf(session.save)).toEqual(PERSISTED);
      expect(session.save.discardCount).toBe(1);
      expect(external.count).toBe(1);
      expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
      if (via === 'transact') expect(session.selectedCharacterId).toBe(defaultSelectionFor(null));
    },
  );

  it('(i) 같은 표시 뒤 변경이 있는 transact(선택)로 복구하면 원본(저장 없음) 위에 이번 변경만 다시 계산해 setItem 1회 — 보류 진행은 섞이지 않는다', () => {
    const warn = silenceWarn();
    const events = new FakeStorageEvents();
    const { backing, storage, session, external } = openHeldNewPlayer(events);
    events.emit(storageKey);
    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.selectCharacter(YEONHA);
    const expected = saveText({}, { lastSelectedId: YEONHA });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${expected}`]);
    expect(backing.getItem(storageKey)).toBe(expected);
    expect(session.save.data).toEqual(JSON.parse(expected));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(session.save.discardCount).toBe(1);
    expect(external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
  });

  it('(ii) key=null(저장소 전체 비우기) 이벤트도 표시한다 — 복구 뒤 받으면 그 자리에서, 읽기 실패 중에 받으면 복구 뒤 flush 에서 원본(저장 없음)을 따른다(둘 다 쓰기 0)', () => {
    const warn = silenceWarn();
    // 복구 뒤 받은 null 이벤트 (다른 탭의 localStorage.clear())
    const eventsA = new FakeStorageEvents();
    const a = openHeldNewPlayer(eventsA);
    a.storage.failGet = false;
    const markA = a.storage.accessLog.length;
    eventsA.emit(null);
    expect(a.storage.accessLog.slice(markA)).toEqual(['get:save']);
    expect(a.storage.saveKeyWrites).toEqual([]);
    expect(a.backing.size).toBe(0);
    expect(a.session.save.data).toEqual(saveData());
    expect(flagsOf(a.session.save)).toEqual(PERSISTED);
    expect(a.session.save.discardCount).toBe(1);
    expect(a.external.count).toBe(1);

    // 읽기 실패 중에 받은 null 이벤트 → 복구 뒤 flush
    const eventsB = new FakeStorageEvents();
    const b = openHeldNewPlayer(eventsB);
    eventsB.emit(null);
    expect(flagsOf(b.session.save)).toEqual(HELD);
    b.storage.failGet = false;
    const markB = b.storage.accessLog.length;
    b.session.save.flush();
    expect(b.storage.accessLog.slice(markB)).toEqual(['get:save']);
    expect(b.storage.saveKeyWrites).toEqual([]);
    expect(b.backing.size).toBe(0);
    expect(b.session.save.data).toEqual(saveData());
    expect(b.session.save.discardCount).toBe(1);
    expect(b.external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(2);
  });

  it("(iii) 다른 키의 이벤트(다른 저장 키·백업 키)는 표시하지 않는다 — 읽지도 않고, 복구 뒤 flush 는 5a' 로 보류 진행을 setItem 1회로 새로 쓴다(알림·버림 없음)", () => {
    const warn = silenceWarn();
    const events = new FakeStorageEvents();
    const { backing, storage, session, external } = openHeldNewPlayer(events);
    const failingMark = storage.accessLog.length;
    events.emit('other.key');
    events.emit(backupKey);
    expect(storage.accessLog.slice(failingMark)).toEqual([]);
    storage.failGet = false;
    const mark = storage.accessLog.length;
    events.emit('other.key');
    events.emit(backupKey);
    expect(storage.accessLog.slice(mark)).toEqual([]);

    session.save.flush();
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${NEW_PLAYER_HELD}`]);
    expect(backing.getItem(storageKey)).toBe(NEW_PLAYER_HELD);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(session.save.discardCount).toBe(0);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it.each([storageKey, null])(
    "(iv) 기준 원문을 아는 세션(정상 로드한 빈 저장 — 기준 원문 '키 없음')에는 영향이 없다 — 읽기 실패 중 이벤트(key=%s)를 받아도 복구 뒤 원본 = 기준 원문이라 5a 로 보류 변경을 setItem 1회로 이어 쓴다",
    (key) => {
      const warn = silenceWarn();
      const events = new FakeStorageEvents();
      const backing = backingWith(null);
      const { storage, session } = openPage(backing, { events });
      const external = countExternalChanges(session.save);
      expect(flagsOf(session.save)).toEqual(PERSISTED);
      storage.failGet = true;
      session.selectCharacter(SOHA);
      expect(session.dialogue.nextHubLine(SOHA)).toEqual({ speakerId: SOHA, text: sohaLines[0] });
      expect(flagsOf(session.save)).toEqual(HELD);
      events.emit(key);
      expect(storage.saveKeyWrites).toEqual([]);

      storage.failGet = false;
      const mark = storage.accessLog.length;
      session.save.flush();
      expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
      expect(storage.saveKeyWrites).toEqual([`set:${NEW_PLAYER_HELD}`]);
      expect(backing.getItem(storageKey)).toBe(NEW_PLAYER_HELD);
      expect(flagsOf(session.save)).toEqual(PERSISTED);
      expect(session.save.discardCount).toBe(0);
      expect(external.count).toBe(0);
      expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
    },
  );

  it("(iv') 첫 읽기 실패 세션도 5a' 로 기준 원문을 '키 없음'으로 정한 뒤에는 이벤트를 표시하지 않는다 — 그 뒤 읽기 실패 중 다른 탭이 썼다가 초기화해 원본이 다시 '저장 없음'이면 5a 로 보류 변경을 setItem 1회로 이어 쓴다(잔여 한계 R-7 과 같은 동작 — 동작 고정)", () => {
    const warn = silenceWarn();
    const events = new FakeStorageEvents();
    const backing = backingWith(null);
    const { storage, session } = openPage(backing, { failGet: true, events });
    const external = countExternalChanges(session.save);
    // 복구 뒤 변경 없는 확인(미정산 없는 정산): 원본 '저장 없음' → 5a' 로 기준 원문 = '키 없음' (쓰기 0)
    storage.failGet = false;
    const confirmMark = storage.accessLog.length;
    expect(session.consumePendingReturn()).toBeNull();
    expect(storage.accessLog.slice(confirmMark)).toEqual(['get:save']);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(flagsOf(session.save)).toEqual(PERSISTED);

    // 다시 읽기 실패 중 선택을 보류하고, 그동안 다른 탭이 저장을 만들었다가 초기화한다(이벤트 2회 — 둘 다 읽지 못함)
    storage.failGet = true;
    session.selectCharacter(SOHA);
    expect(flagsOf(session.save)).toEqual(HELD);
    const other = openPage(backing);
    expect(other.session.save.addNumber(currencyId, 5)).toBe(saveDefault[currencyId] + 5);
    events.emit(storageKey);
    other.session.resetSave();
    events.emit(storageKey);
    expect(backing.getItem(storageKey)).toBeNull();

    storage.failGet = false;
    const mark = storage.accessLog.length;
    session.save.flush();
    const held = saveText({}, { lastSelectedId: SOHA });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(backing.getItem(storageKey)).toBe(held);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(session.save.discardCount).toBe(0);
    expect(external.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  /**
   * R2-B4 두 탭: 원본(48/2/3/1 + 미정산 P)이 있는 저장소에서 탭 A 는 첫 읽기 실패로 임시 기본값에서 출격·귀환 정산을 세션 메모리에만 하고,
   * 탭 B(정상 로드)는 사용자 확인으로 저장을 초기화한다. A 의 정산 진행은 기본값 + 정산액(데이터에서 유도)이다.
   */
  function twoTabsWithHeldSettlement() {
    const backing = backingWith(ORIGINAL_P);
    const eventsA = new FakeStorageEvents();
    const tabA = openPage(backing, { failGet: true, events: eventsA });
    const tabB = openPage(backing);
    const externalA = countExternalChanges(tabA.session.save);
    expect(enterHub(tabA.session).summary).toBeNull(); // 임시 기본값에는 P 가 없다
    tabA.session.selectCharacter(SOHA);
    const run = runOf(tabA.session.startRun(7), 28);
    tabA.session.finishRun(run);
    const back = enterHub(tabA.session);
    const grant = computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(grant).toBeGreaterThan(0);
    expect(back.summary).toEqual(summaryOf(run, saveDefault[currencyId]));
    expect(tabA.session.getCurrency()).toBe(saveDefault[currencyId] + grant);
    expect(flagsOf(tabA.session.save)).toEqual(HELD);
    expect(tabA.storage.saveKeyWrites).toEqual([]);
    // A 의 읽기가 돌아온다(아직 확인 전) → B 가 저장을 초기화한다
    tabA.storage.failGet = false;
    tabB.session.resetSave();
    expect(tabB.storage.saveKeyWrites).toEqual(['remove']);
    expect(backing.getItem(storageKey)).toBeNull();
    /** A 가 이어 쓰면 기록될 임시 진행 (정산 뒤 지갑·출격 기록·입장/귀환 대사 커서) */
    const heldText = saveText(
      { [currencyId]: saveDefault[currencyId] + grant },
      {
        lastKeeperId: YEONHA,
        lastSelectedId: SOHA,
        dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length), return: nextCursor(CLEAR_RETURN, returnEntries.length) },
        pendingReturn: null,
      },
    );
    expect(tabA.session.save.data).toEqual(JSON.parse(heldText));
    return { backing, eventsA, tabA, tabB, externalA, grant, heldText };
  }

  it('(v) R2-B4 두 탭: A 가 첫 읽기 실패로 이번 런 결과를 메모리에서 정산 → A 읽기 복구 → B 가 저장 초기화(removeItem) → A 에 그 이벤트 → A 는 쓰지 않고 원본(저장 없음)을 따른다(지갑 기본값) — B 의 초기화가 유지되고 새로고침해도 정산할 결과가 없다(이중 지급 없음)', () => {
    const warn = silenceWarn();
    const { backing, eventsA, tabA, tabB, externalA } = twoTabsWithHeldSettlement();

    const mark = tabA.storage.accessLog.length;
    eventsA.emit(storageKey);
    expect(tabA.storage.accessLog.slice(mark)).toEqual(['get:save']);
    expect(tabA.storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBeNull();
    expect(tabA.session.save.data).toEqual(saveData());
    expect(tabA.session.getCurrency()).toBe(saveDefault[currencyId]);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(tabA.session.save.discardCount).toBe(1);
    expect(externalA.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);

    // 페이지 이탈 flush 도 쓸 것이 없다
    const flushMark = tabA.storage.accessLog.length;
    tabA.session.save.flush();
    expect(tabA.storage.accessLog.slice(flushMark)).toEqual([]);

    // 새로고침·B: 초기화가 유지되고 정산할 결과(원본의 P·A 의 런 결과)가 없다
    const next = openPage(backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(next.session.getCurrency()).toBe(saveDefault[currencyId]);
    expect(tabB.session.consumePendingReturn()).toBeNull();
    expect(tabB.session.getCurrency()).toBe(saveDefault[currencyId]);
    expect(backing.getItem(storageKey)).toBeNull();
    expect(tabB.storage.saveKeyWrites).toEqual(['remove']);
  });

  it.each(NO_EVENT_VIAS)(
    "(vi) [잔여 한계 — 5a' 의 짧은 틈] 같은 두 탭에서 B 의 초기화 이벤트가 오기 전에 A 의 %s 가 먼저 원본(저장 없음)을 읽으면 다른 탭의 변경을 알 수 없어 5a' 로 임시 진행을 기록한다(초기화가 되돌려짐 — 동작 고정) — 뒤늦게 온 이벤트는 바꾸는 것이 없다",
    (via) => {
      const warn = silenceWarn();
      const { backing, eventsA, tabA, externalA, grant, heldText } = twoTabsWithHeldSettlement();

      const mark = tabA.storage.accessLog.length;
      recoverVia(via, tabA.session, eventsA);
      expect(tabA.storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
      expect(tabA.storage.saveKeyWrites).toEqual([`set:${heldText}`]);
      expect(backing.getItem(storageKey)).toBe(heldText);
      expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
      expect(tabA.session.save.discardCount).toBe(0);
      if (via === 'transact') expect(tabA.session.selectedCharacterId).toBe(defaultSelectionFor(YEONHA));

      // 뒤늦게 온 B 의 이벤트: 원본 = 이 탭이 쓴 원문(기준 원문)이라 아무것도 하지 않는다
      eventsA.emit(storageKey);
      expect(tabA.storage.saveKeyWrites).toEqual([`set:${heldText}`]);
      expect(externalA.count).toBe(0);
      expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);

      // 새로고침: A 의 임시 진행(정산 뒤 지갑)이 남아 있다 — 정산할 결과는 없다(지급은 A 의 정산 1회뿐)
      const next = openPage(backing);
      expect(next.session.consumePendingReturn()).toBeNull();
      expect(next.session.getCurrency()).toBe(saveDefault[currencyId] + grant);
    },
  );
});

describe('[3차] 정책 1 · R2-B1 — String(값) 이 던지는 getItem 값(문자열로 바꿀 수 없는 원문)은 읽기 실패다 (readRaw 정규화가 try 안)', () => {
  /** 문자열로 바꿀 수 없는 규격 밖 getItem 값 (부를 때마다 새로) */
  const UNSTRINGIFIABLE = [
    { label: 'Object.create(null)', make: (): unknown => Object.create(null) as unknown },
    {
      label: 'toString 이 던지는 객체',
      make: (): unknown => ({
        toString(): string {
          throw new Error('toString 실패 (테스트)');
        },
      }),
    },
  ];

  it.each(UNSTRINGIFIABLE)(
    '첫 읽기가 $label 이면 생성자·transact·flush·storage 이벤트가 던지지 않고 읽기 실패로 보류한다(쓰기 0, 복구 내역 아님) — 정상 원문(ORIGINAL)이 돌아오면 기준 원문을 모르므로 원본을 따른다(5b)',
    ({ make }) => {
      const warn = silenceWarn();
      expect(() => String(make())).toThrow();
      const events = new FakeStorageEvents();
      const storage = new FlakyStorage(backingWith(ORIGINAL));
      storage.looseRead = make;
      const created: GameSession[] = [];
      expect(() => created.push(makeSession(storage, events))).not.toThrow();
      const session = created[0];
      const external = countExternalChanges(session.save);
      expect(session.save.data).toEqual(saveData());
      expect(session.save.loadIssues).toEqual([]);
      expect(session.save.backupKey).toBeNull();
      expect(flagsOf(session.save)).toEqual(READ_FAILED_CLEAN);
      const failures = warn.mock.calls.filter((call) => String(call[0]).includes(READ_FAILED_WARNING));
      expect(failures).toHaveLength(1);
      expect(failures[0][1]).toBeInstanceOf(Error);

      expect(() => session.selectCharacter(SOHA)).not.toThrow();
      expect(flagsOf(session.save)).toEqual(HELD);
      const mark = storage.accessLog.length;
      expect(() => session.save.flush()).not.toThrow();
      expect(() => events.emit(storageKey)).not.toThrow();
      expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'get:save']);
      expect(storage.saveKeyWrites).toEqual([]);
      expect(storage.backupKeyWrites).toEqual([]);
      expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
      expect(session.save.data).toEqual(saveData({}, { lastSelectedId: SOHA }));
      expect(flagsOf(session.save)).toEqual(HELD);
      expect(warningsWith(warn, READ_FAILED_WARNING)).toBe(1);

      storage.looseRead = null;
      session.save.flush();
      expect(storage.saveKeyWrites).toEqual([]);
      expect(session.save.data).toEqual(saveData(ECON48));
      expect(session.save.loadIssues).toEqual([]);
      expect(flagsOf(session.save)).toEqual(PERSISTED);
      expect(session.save.discardCount).toBe(1);
      expect(external.count).toBe(1);
    },
  );

  it.each(UNSTRINGIFIABLE)(
    '정상 로드 뒤 getItem 이 $label 을 돌려주는 동안 변경은 보류되고(load 도 스냅샷 유지), 같은 원문이 돌아오면 storage 이벤트가 5a 로 보류 변경을 setItem 1회로 이어 쓴다',
    ({ make }) => {
      const warn = silenceWarn();
      const events = new FakeStorageEvents();
      const { storage, session } = openPage(backingWith(ORIGINAL), { events });
      const external = countExternalChanges(session.save);
      storage.looseRead = make;
      expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
      const before = session.save.data;
      expect(() => events.emit(storageKey)).not.toThrow();
      expect(() => session.save.flush()).not.toThrow();
      expect(session.save.load()).toBe(before);
      expect(session.save.data).toEqual(saveData({ ...ECON48, [currencyId]: WALLET0 + 5 }));
      expect(flagsOf(session.save)).toEqual(HELD);
      expect(storage.saveKeyWrites).toEqual([]);

      storage.looseRead = null;
      const mark = storage.accessLog.length;
      events.emit(storageKey);
      const held = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 });
      expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
      expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
      expect(storage.backing.getItem(storageKey)).toBe(held);
      expect(flagsOf(session.save)).toEqual(PERSISTED);
      expect(session.save.discardCount).toBe(0);
      expect(external.count).toBe(0);
      expect(warningsWith(warn, READ_FAILED_WARNING)).toBe(1);
      expect(warningsWith(warn, READ_RECOVERED_WARNING)).toBe(1);
    },
  );
});

describe('[3차] 정책 7 · R2-B3(a) — applyDefaultSelection 은 selectedId 를 transact 레시피 안에서 대입한다 (원본을 다시 읽은 알림의 구독자도 새 기본 선택을 본다)', () => {
  /** HubScene 처럼 외부 변경 알림에서 허브 스냅샷(readHubSnapshot)을 다시 읽는 구독자 — 알림 순간의 선택·지킴이·지갑을 모은다 */
  function watchHub(session: GameSession) {
    const seen: Array<{ selectedId: string | null; keeperId: string | null; wallet: number }> = [];
    session.save.onExternalChange(() => {
      const snapshot = readHubSnapshot(session);
      seen.push({ selectedId: snapshot.selectedId, keeperId: snapshot.keeperId, wallet: snapshot.wallet });
    });
    return seen;
  }

  it('첫 읽기만 실패 + 원본에 직전 지킴이 → 기본 선택 확인이 원본을 다시 읽을 때의 알림 안에서 이미 새 기본 선택(원본의 지킴이)·그 지킴이·원본 지갑이 보인다 (2차에서는 옛 선택 null 이었다)', () => {
    silenceWarn();
    const original = saveText(ECON48, { lastKeeperId: YEONHA });
    const expected = defaultSelectionFor(YEONHA);
    expect(expected).not.toBeNull();
    expect(defaultSelectionFor(null)).not.toBe(expected);
    const { storage, session } = openPage(backingWith(original), { failGet: true });
    storage.failGet = false;
    expect(session.selectedCharacterId).toBeNull();
    const seen = watchHub(session);

    expect(session.applyDefaultSelection()).toBe(expected);
    expect(seen).toEqual([{ selectedId: expected, keeperId: session.keeperFor(expected), wallet: WALLET0 }]);
    expect(seen[0].keeperId).not.toBeNull();
    expect(storage.saveKeyWrites).toEqual([]);
  });

  it('정상 로드 뒤 읽기 실패 중 다른 작성자가 직전 지킴이를 바꿨으면, 복구한 기본 선택 확인의 알림 안에서 바뀐 기본 선택이 보인다', () => {
    silenceWarn();
    const backing = backingWith(saveText(ECON48, { lastKeeperId: YEONHA }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    tabA.storage.failGet = true;
    expect(tabA.session.applyDefaultSelection()).toBe(defaultSelectionFor(YEONHA));
    tabB.session.selectCharacter(YEONHA);
    expect(tabB.session.startRun(2).keeperId).toBe(SOHA);
    const expected = defaultSelectionFor(SOHA);
    expect(expected).not.toBe(defaultSelectionFor(YEONHA));
    tabA.storage.failGet = false;
    const seen = watchHub(tabA.session);

    expect(tabA.session.applyDefaultSelection()).toBe(expected);
    expect(seen).toEqual([{ selectedId: expected, keeperId: tabA.session.keeperFor(expected), wallet: WALLET0 }]);
    expect(tabA.storage.saveKeyWrites).toEqual([]);
  });
});

describe('[3차] 정책 5a · R2-B7 — transact 의 원본 확인 뒤 레시피·검증이 예외를 던지면: 5a·5a′ 면 보류 변경을 다시 던지기 전에 이어 쓰고, 5b·읽기 실패·보류 없음이면 쓰지 않는다', () => {
  it('5a + 검증 예외(addNumber 결과가 음수 → RangeError): 이번 change 는 버리고 보류 변경만 setItem 1회로 기록한 뒤 RangeError 를 그대로 던진다', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    session.selectCharacter(SOHA);
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    expect(flagsOf(session.save)).toEqual(HELD);
    storage.failGet = false;

    const mark = storage.accessLog.length;
    expect(thrownBy(() => session.save.addNumber(currencyId, -(WALLET0 + 6)))).toBeInstanceOf(RangeError);
    const held = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 }, { lastSelectedId: SOHA });
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(storage.backing.getItem(storageKey)).toBe(held);
    // 이번 change(지갑을 음수로)는 적용되지 않았다
    expect(session.getCurrency()).toBe(WALLET0 + 5);
    expect(session.save.data).toEqual(JSON.parse(held));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(session.save.discardCount).toBe(0);
    expect(external.count).toBe(0);
  });

  it("5a' (저장 없음 + 첫 읽기 실패) + 레시피 예외: 보류 진행을 setItem 1회로 새로 쓰고 레시피의 예외를 던진다(알림·버림 없음)", () => {
    silenceWarn();
    const events = new FakeStorageEvents();
    const { backing, storage, session, external } = openHeldNewPlayer(events);
    storage.failGet = false;
    const failure = new Error('레시피 실패 (테스트)');
    const mark = storage.accessLog.length;
    expect(
      thrownBy(() =>
        session.save.transact(() => {
          throw failure;
        }),
      ),
    ).toBe(failure);
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'set:save']);
    expect(storage.saveKeyWrites).toEqual([`set:${NEW_PLAYER_HELD}`]);
    expect(backing.getItem(storageKey)).toBe(NEW_PLAYER_HELD);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(session.save.discardCount).toBe(0);
    expect(external.count).toBe(0);
  });

  it('5b (기준 원문과 다른 원본) + 레시피 예외: 원본을 따르며 보류 변경을 버리고(알림 1회·discardCount +1) 아무것도 쓰지 않는다 — 레시피는 다시 읽은 원본을 받았다', () => {
    const warn = silenceWarn();
    const backing = backingWith(ORIGINAL);
    const { storage, session } = openPage(backing);
    const external = countExternalChanges(session.save);
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    const other = openPage(backing);
    expect(other.session.save.addNumber(currencyId, 10)).toBe(WALLET0 + 10);
    const changedByOther = saveText({ ...ECON48, [currencyId]: WALLET0 + 10 });
    storage.failGet = false;

    const failure = new Error('레시피 실패 (테스트)');
    let recipeSaw: SaveData | null = null;
    const mark = storage.accessLog.length;
    expect(
      thrownBy(() =>
        session.save.transact((current) => {
          recipeSaw = current;
          throw failure;
        }),
      ),
    ).toBe(failure);
    expect(recipeSaw).toEqual(JSON.parse(changedByOther));
    expect(storage.accessLog.slice(mark)).toEqual(['get:save']);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBe(changedByOther);
    expect(session.save.data).toEqual(JSON.parse(changedByOther));
    expect(flagsOf(session.save)).toEqual(PERSISTED);
    expect(session.save.discardCount).toBe(1);
    expect(external.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
  });

  it('읽기 실패 중 레시피 예외: 확인(get)만 실패하고 쓰기 0 — 보류 그대로(HELD), 스냅샷도 그대로', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    const before = session.save.data;
    const failure = new Error('레시피 실패 (테스트)');
    const mark = storage.accessLog.length;
    expect(
      thrownBy(() =>
        session.save.transact(() => {
          throw failure;
        }),
      ),
    ).toBe(failure);
    expect(storage.accessLog.slice(mark)).toEqual(['get:save']);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(session.save.data).toBe(before);
    expect(flagsOf(session.save)).toEqual(HELD);
  });

  it('보류 없음(저장 가능) + 레시피·검증 예외: 확인(get)만 하고 쓰기 0 — 저장 가능 그대로', () => {
    silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    const mark = storage.accessLog.length;
    expect(
      thrownBy(() =>
        session.save.transact(() => {
          throw new Error('레시피 실패 (테스트)');
        }),
      ),
    ).toBeInstanceOf(Error);
    expect(thrownBy(() => session.save.addNumber(currencyId, -(WALLET0 + 1)))).toBeInstanceOf(RangeError);
    expect(storage.accessLog.slice(mark)).toEqual(['get:save', 'get:save']);
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual(PERSISTED);
  });

  it('5a + 레시피 예외인데 이어쓰기(setItem)도 실패하면: 시도 1회 뒤 쓰기 실패로 표시하고 레시피의 예외를 그대로 던진다(쓰기 예외로 바꾸지 않는다)', () => {
    const warn = silenceWarn();
    const { storage, session } = openPage(backingWith(ORIGINAL));
    storage.failGet = true;
    expect(session.save.addNumber(currencyId, 5)).toBe(WALLET0 + 5);
    storage.failGet = false;
    storage.failSet = true;
    const failure = new Error('레시피 실패 (테스트)');
    expect(
      thrownBy(() =>
        session.save.transact(() => {
          throw failure;
        }),
      ),
    ).toBe(failure);
    const held = saveText({ ...ECON48, [currencyId]: WALLET0 + 5 });
    expect(storage.saveKeyWrites).toEqual([`set:${held}`]);
    expect(storage.backing.getItem(storageKey)).toBe(ORIGINAL);
    expect(flagsOf(session.save)).toEqual(WRITE_FAILED);
    expect(warningsWith(warn, '저장에 실패했습니다')).toBe(1);
  });
});

describe('[3차] 정책 4·5b·5d discardCount — 원본을 따르며 기록하지 못한 변경을 버린 횟수 (버릴 때만 1씩 늘고 줄지 않는다)', () => {
  it('sync 버림(storage 이벤트·쓰기 직전 확인·flush 의 5b)과 load 버림(5d)에서 1씩 늘고, 미기록이 없는 다시 읽기·5a 이어쓰기·reset·쓰기 실패에서는 그대로다', () => {
    silenceWarn();
    const events = new FakeStorageEvents();
    const backing = backingWith(ORIGINAL);
    const { storage, session } = openPage(backing, { events });
    const other = openPage(backing);
    const save = session.save;
    const counts: number[] = [];
    const note = (): void => {
      counts.push(save.discardCount);
    };
    note(); // 생성 직후 0
    /** 이 탭의 읽기가 실패하는 동안 변경을 보류하고, 다른 탭이 원본을 바꾼 뒤 읽기가 돌아온다 */
    const holdThenOtherWrites = (): void => {
      storage.failGet = true;
      save.addNumber(currencyId, 1);
      expect(save.hasUnsavedChanges).toBe(true);
      other.session.save.addNumber(currencyId, 1);
      storage.failGet = false;
    };

    // 미기록이 없는 다시 읽기: 다른 작성자의 변경을 이벤트·쓰기 직전 확인·load 로 따른다
    other.session.save.addNumber(currencyId, 1);
    events.emit(storageKey);
    other.session.save.addNumber(currencyId, 1);
    save.addNumber(currencyId, 1);
    save.load();
    note(); // 0

    // 5a 이어쓰기: 원본이 그대로면 보류 변경을 기록한다
    storage.failGet = true;
    save.addNumber(currencyId, 1);
    storage.failGet = false;
    save.flush();
    expect(save.hasUnsavedChanges).toBe(false);
    note(); // 0

    holdThenOtherWrites();
    events.emit(storageKey); // 5b — storage 이벤트
    note(); // 1
    holdThenOtherWrites();
    save.addNumber(currencyId, 1); // 5b — 쓰기 직전 확인 (변경 있는 transact)
    note(); // 2
    holdThenOtherWrites();
    save.flush(); // 5b — flush
    note(); // 3

    // load 버림(5d): 원본이 그대로여도 다시 읽기 요청이면 버린다
    storage.failGet = true;
    save.addNumber(currencyId, 1);
    storage.failGet = false;
    save.load();
    note(); // 4

    // reset: 보류 변경을 지우지만 '원본을 따르며 버림'이 아니다
    storage.failGet = true;
    save.addNumber(currencyId, 1);
    save.reset();
    storage.failGet = false;
    note(); // 4

    // 쓰기 실패: 미기록이 남아도 버린 것이 아니다 — 그 뒤 다른 작성자의 변경 이벤트로 원본을 따르면 1 늘어난다
    storage.failSet = true;
    save.addNumber(currencyId, 1);
    expect(flagsOf(save)).toEqual(WRITE_FAILED);
    note(); // 4
    other.session.save.addNumber(currencyId, 1);
    events.emit(storageKey);
    expect(save.hasUnsavedChanges).toBe(false);
    note(); // 5
    storage.failSet = false;

    // 미기록이 없는 load
    save.load();
    note(); // 5

    expect(counts).toEqual([0, 0, 0, 1, 2, 3, 4, 4, 4, 5, 5]);
    for (let i = 1; i < counts.length; i += 1) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
  });

  it("첫 읽기 실패 세션: 원본이 있으면 복구 때 5b 로 1 늘고, 저장 없음이면 5a' 로 그대로다 — 무변경만 있었으면 5b 여도 그대로", () => {
    silenceWarn();
    const withOriginal = openPage(backingWith(ORIGINAL), { failGet: true });
    withOriginal.session.selectCharacter(SOHA);
    withOriginal.storage.failGet = false;
    withOriginal.session.save.flush();
    expect(withOriginal.session.save.discardCount).toBe(1);

    const newPlayer = openPage(backingWith(null), { failGet: true });
    newPlayer.session.selectCharacter(SOHA);
    newPlayer.storage.failGet = false;
    newPlayer.session.save.flush();
    expect(newPlayer.storage.saveKeyWrites).toHaveLength(1);
    expect(newPlayer.session.save.discardCount).toBe(0);

    const unchanged = openPage(backingWith(ORIGINAL), { failGet: true });
    unchanged.session.save.save();
    unchanged.storage.failGet = false;
    expect(unchanged.session.applyDefaultSelection()).toBe(defaultSelectionFor(null));
    expect(unchanged.session.save.data).toEqual(saveData(ECON48));
    expect(unchanged.session.save.discardCount).toBe(0);
  });
});

/**
 * [3차] 동기로 알리는 저장소 대역 — 저장 키 setItem·removeItem 이 성공하면 그 자리에서(동기로) onSaveKeyChange 를 부른다(상대 탭에
 * 'storage' 이벤트 보내기). 브라우저는 이 이벤트를 다른 문서에만 비동기로 보내므로 실제로는 생기지 않는 재진입을 만든다(정책 9).
 */
class EchoStorage extends FlakyStorage {
  onSaveKeyChange: (() => void) | null = null;

  override setItem(k: string, v: string): void {
    super.setItem(k, v);
    if (k === storageKey) this.onSaveKeyChange?.();
  }

  override removeItem(k: string): void {
    super.removeItem(k);
    if (k === storageKey) this.onSaveKeyChange?.();
  }
}

/**
 * 같은 backing 을 쓰는 두 탭 A·B — 한 탭의 저장 키 변경이 상대 탭에 'storage' 이벤트로 동기 전달된다(EchoStorage).
 * deliveries 는 이벤트 전달 기록('겹친 깊이→받은 탭', 1 = 바깥 전달), deliverTo 는 바깥에서 한 탭에 이벤트를 보낸다(지난 알림 흉내).
 */
function openEchoTabs(backing: MemoryStorage, opts: { failGetA?: boolean } = {}) {
  const deliveries: string[] = [];
  let depth = 0;
  const events = { A: new FakeStorageEvents(), B: new FakeStorageEvents() };
  const deliverTo = (tab: 'A' | 'B'): void => {
    depth += 1;
    deliveries.push(`${depth}→${tab}`);
    try {
      events[tab].emit(storageKey);
    } finally {
      depth -= 1;
    }
  };
  const storageA = new EchoStorage(backing);
  storageA.failGet = opts.failGetA ?? false;
  storageA.onSaveKeyChange = () => deliverTo('B');
  const storageB = new EchoStorage(backing);
  storageB.onSaveKeyChange = () => deliverTo('A');
  const tabA = { storage: storageA, session: makeSession(storageA, events.A) };
  const tabB = { storage: storageB, session: makeSession(storageB, events.B) };
  return { tabA, tabB, deliveries, deliverTo };
}

describe("[3차] 정책 9 · R2-B5 — 재진입: transact·'storage' 이벤트 처리·reset 도중 동기로 다시 들어온 이벤트는 처리하지 않는다(foreignChangeSeen 표시만, 다음 확인에 맡김)", () => {
  it('핑퐁이 깊이 1 에서 멈춘다(무한 재귀 없음) — A 의 이벤트 처리가 보류 변경을 이어 쓰면 B 가 그 쓰기를 받아 자기 보류 변경을 이어 쓰고, B 의 쓰기가 A 에 보낸 재진입 이벤트는 처리하지 않는다 → A 의 다음 확인이 원본(B 의 쓰기)을 따른다(5b)', () => {
    const warn = silenceWarn();
    const backing = backingWith(ORIGINAL);
    const { tabA, tabB, deliveries, deliverTo } = openEchoTabs(backing);
    const externalA = countExternalChanges(tabA.session.save);
    const externalB = countExternalChanges(tabB.session.save);
    const minusOne = saveText({ ...ECON48, [currencyId]: WALLET0 - 1 });

    // B: 읽기 실패 중 지갑 -1 을 보류 (이어 쓰면 원문 minusOne — B 의 기준 원문은 ORIGINAL)
    tabB.storage.failGet = true;
    expect(tabB.session.save.addNumber(currencyId, -1)).toBe(WALLET0 - 1);
    expect(flagsOf(tabB.session.save)).toEqual(HELD);
    // A: 지갑 -1 을 기록(minusOne) — B 는 그 이벤트를 받지만 읽지 못해 처리하지 않는다
    expect(tabA.session.save.addNumber(currencyId, -1)).toBe(WALLET0 - 1);
    expect(backing.getItem(storageKey)).toBe(minusOne);
    expect(deliveries).toEqual(['1→B']);
    // A: 읽기 실패 중 지갑 +1 을 보류 (이어 쓰면 원문 ORIGINAL — 바로 B 의 기준 원문)
    tabA.storage.failGet = true;
    expect(tabA.session.save.addNumber(currencyId, 1)).toBe(WALLET0);
    expect(flagsOf(tabA.session.save)).toEqual(HELD);
    tabA.storage.failGet = false;
    tabB.storage.failGet = false;

    // 바깥에서 A 에 이벤트: A 5a 이어쓰기(ORIGINAL) → B 5a 이어쓰기(minusOne) → A 에 온 재진입 이벤트는 읽지도 않는다
    // (전달 기록의 숫자는 겹친 전달 깊이다 — '3→A' 는 A 가 '1→A' 를 처리하는 도중 받은 재진입 이벤트(각 탭의 재진입 깊이 1)로, 여기서 핑퐁이 멈춘다)
    const markA = tabA.storage.accessLog.length;
    const markB = tabB.storage.accessLog.length;
    deliverTo('A');
    expect(deliveries).toEqual(['1→B', '1→A', '2→B', '3→A']);
    expect(tabA.storage.accessLog.slice(markA)).toEqual(['get:save', 'set:save']);
    expect(tabB.storage.accessLog.slice(markB)).toEqual(['get:save', 'set:save']);
    expect(tabA.storage.saveKeyWrites).toEqual([`set:${minusOne}`, `set:${ORIGINAL}`]);
    expect(tabB.storage.saveKeyWrites).toEqual([`set:${minusOne}`]);
    expect(backing.getItem(storageKey)).toBe(minusOne);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(flagsOf(tabB.session.save)).toEqual(PERSISTED);
    expect(tabB.session.save.data).toEqual(JSON.parse(minusOne));
    expect(tabA.session.save.discardCount).toBe(0);
    expect(tabB.session.save.discardCount).toBe(0);
    expect(externalA.count).toBe(0);
    expect(externalB.count).toBe(0);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);

    // A 의 다음 확인: 원본(B 의 쓰기)이 A 의 기준 원문(ORIGINAL)과 달라 원본을 따른다 — A 의 -1·+1 과 B 의 -1 이 모두 반영된 값
    const nextMark = tabA.storage.accessLog.length;
    expect(tabA.session.consumePendingReturn()).toBeNull();
    expect(tabA.storage.accessLog.slice(nextMark)).toEqual(['get:save']);
    expect(tabA.session.save.data).toEqual(JSON.parse(minusOne));
    expect(tabA.session.getCurrency()).toBe(WALLET0 - 1);
    expect(externalA.count).toBe(1);
    expect(tabA.session.save.discardCount).toBe(0);
    expect(deliveries).toHaveLength(4);
  });

  it("reset 도중 재진입 이벤트는 무시한다 — 스냅샷은 기준 원문('키 없음')의 해석(기본값)이고 알림도 없다, 다음 확인에서 원본(B 의 쓰기)을 따라 5b 로 맞춰진다", () => {
    const warn = silenceWarn();
    const backing = backingWith(null);
    const { tabA, tabB, deliveries } = openEchoTabs(backing);
    const externalA = countExternalChanges(tabA.session.save);
    // B: 빈 저장(기준 원문 '키 없음')을 읽은 뒤 읽기 실패 중 선택을 보류
    tabB.storage.failGet = true;
    tabB.session.selectCharacter(SOHA);
    expect(flagsOf(tabB.session.save)).toEqual(HELD);
    // A: 지갑 +5 를 기록 — B 는 그 이벤트를 읽지 못해 처리하지 않는다(B 의 기준 원문은 여전히 '키 없음')
    expect(tabA.session.save.addNumber(currencyId, 5)).toBe(saveDefault[currencyId] + 5);
    const aWrite = saveText({ [currencyId]: saveDefault[currencyId] + 5 });
    expect(deliveries).toEqual(['1→B']);
    tabB.storage.failGet = false;

    // A: 사용자 확인 초기화 — 지우기가 B 에 이벤트 → B 는 원본 '키 없음' = 기준 원문이라 보류 선택을 이어 쓰고(R-7 의 같은 원문 비교),
    //    그 쓰기가 A 에 보낸 재진입 이벤트는 reset 도중이라 처리하지 않는다
    const markA = tabA.storage.accessLog.length;
    const resetResult = tabA.session.save.reset();
    const writtenByB = saveText({}, { lastSelectedId: SOHA });
    expect(deliveries).toEqual(['1→B', '1→B', '2→A']);
    expect(tabA.storage.accessLog.slice(markA)).toEqual(['remove:save']);
    expect(resetResult).toEqual(saveData());
    expect(tabA.session.save.data).toBe(resetResult);
    expect(externalA.count).toBe(0);
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(backing.getItem(storageKey)).toBe(writtenByB);
    expect(tabB.storage.saveKeyWrites).toEqual([`set:${writtenByB}`]);
    expect(flagsOf(tabB.session.save)).toEqual(PERSISTED);

    // A 의 다음 확인: 원본(B 의 쓰기)이 기준 원문('키 없음')과 달라 원본을 따른다(5b — 버린 것 없음, 알림 1회, 쓰기 0)
    const nextMark = tabA.storage.accessLog.length;
    expect(tabA.session.consumePendingReturn()).toBeNull();
    expect(tabA.storage.accessLog.slice(nextMark)).toEqual(['get:save']);
    expect(tabA.session.save.data).toEqual(JSON.parse(writtenByB));
    expect(externalA.count).toBe(1);
    expect(tabA.session.save.discardCount).toBe(0);
    expect(tabA.storage.saveKeyWrites).toEqual([`set:${aWrite}`, 'remove']);
    expect(warningsWith(warn, DISCARD_WARNING)).toBe(0);
  });

  it("재진입으로 무시된 이벤트도 foreignChangeSeen 을 표시한다 — 첫 읽기 실패(기준 원문 모름) 탭 A 의 transact 도중 B 가 초기화하면 A 는 그 이벤트를 읽지도 않지만, 복구 뒤 원본 '저장 없음'을 5a' 로 이어 쓰지 않고 5b 로 따른다(B 의 초기화 유지)", () => {
    const warn = silenceWarn();
    const backing = backingWith(ORIGINAL);
    const { tabA, tabB, deliveries } = openEchoTabs(backing, { failGetA: true });
    const externalA = countExternalChanges(tabA.session.save);
    tabA.session.selectCharacter(SOHA);
    expect(flagsOf(tabA.session.save)).toEqual(HELD);

    // A 의 transact 레시피가 도는 동안 B 가 저장을 초기화한다 (동기 대역에서만 가능한 끼어들기)
    const markA = tabA.storage.accessLog.length;
    const value = tabA.session.save.transact(() => {
      tabB.session.resetSave();
      return { value: '레시피', change: { hub: { lastKeeperId: YEONHA } } };
    });
    expect(value).toBe('레시피');
    expect(deliveries).toEqual(['1→A']);
    // A 는 확인(get, 실패) 한 번뿐 — 재진입 이벤트는 처리하지 않았다
    expect(tabA.storage.accessLog.slice(markA)).toEqual(['get:save']);
    expect(tabB.storage.saveKeyWrites).toEqual(['remove']);
    expect(backing.getItem(storageKey)).toBeNull();
    expect(flagsOf(tabA.session.save)).toEqual(HELD);

    // A 읽기 복구 → flush: 원본 '저장 없음'이지만 기준 원문을 모르는 동안 이벤트를 받았으므로 5b — 보류 진행을 버리고 쓰지 않는다
    tabA.storage.failGet = false;
    const flushMark = tabA.storage.accessLog.length;
    tabA.session.save.flush();
    expect(tabA.storage.accessLog.slice(flushMark)).toEqual(['get:save']);
    expect(tabA.storage.saveKeyWrites).toEqual([]);
    expect(backing.getItem(storageKey)).toBeNull();
    expect(tabA.session.save.data).toEqual(saveData());
    expect(flagsOf(tabA.session.save)).toEqual(PERSISTED);
    expect(tabA.session.save.discardCount).toBe(1);
    expect(externalA.count).toBe(1);
    expect(warningsExactly(warn, SYNC_DISCARD_MESSAGE)).toBe(1);
  });
});
