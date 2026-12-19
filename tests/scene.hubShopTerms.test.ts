/**
 * 강화 상점 — 화면에 보인 구매 조건과 구매 순간의 최신 조건 대조 (작업 A-1).
 *
 * 실제 사용자 저장(localStorage)에는 접근하지 않는다. 기존 테스트 대역(MemoryStorage)을 감싼 StorageLike 로
 * getItem 예외를 켜고 끄며, 저장 키 쓰기 시도를 기록한다.
 *
 * 재현 흐름 (사례마다 독립):
 *  1. MemoryStorage 에 정상 원본을 두고 getItem 만 실패시킨 채 새 GameSession 으로 찻집에 들어간다 (임시 기본값).
 *  2. 일반 방 2개를 정리한 뒤 패배한 결과를 finishRun 에 넣고, 다시 들어가 귀환 정산한다 (임시 잔액 8, 강화 0단계).
 *  3. readHubSnapshot + buildHubViewState 로 상점 표시값을 얻는다 (HubScene.refresh 가 그리는 값).
 *  4. 표시값을 얻은 뒤, 구매 입력 직전에 getItem 을 복구한다 (따로 flush 하지 않는다 — flush 는 대조군에서만).
 *  5. 구매 입력 한 번 = HubScene 의 구매 경로(마우스 값 버튼 클릭·키보드 구매가 함께 쓰는 handleBuy)를 그대로 따른다 (pressBuy).
 *
 * 재현 describe 뒤는 합격 기준·회귀 테스트다 (구매 입력은 모두 pressBuy = buyFromShop 경로).
 * - '새로고침'·'다른 탭'은 같은 backing(MemoryStorage) 위에 새 FlakyStorage·SaveManager·GameSession 을 만드는 것으로 흉내 낸다
 *   (storageEvents: null — 다른 탭의 'storage' 이벤트는 아직 오지 않은 상태).
 * - 화면을 다시 그리는 HubScene.handleExternalSaveChange 는 onExternalChange 구독자(redrawOnExternalChange)로 흉내 낸다.
 * - 구매 취소 뒤 조용한 구간(HubScene.handleBuy 의 buyInputQuiet 가드)은 HubBuyInput 으로 흉내 낸다 (입력 시각을 직접 넘긴다).
 * - 금액·단계는 데이터(강화 비용·보상)에서 유도하고, 저장 원문은 toBe, 저장 키 쓰기 기록은 toEqual 로 정확히 비교한다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import {
  HUB_INPUT_GUARD,
  arrivalDialogueContext,
  buildHubViewState,
  buyFromShop,
  buyInputQuiet,
  readHubSnapshot,
} from '../src/scenes/hubViewModel';
import type { HubToast } from '../src/scenes/hubViewModel';
import { DataManager } from '../src/systems/DataManager';
import { computeReturnGrant } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import type { RunLaunchInfo, RunResult } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, backupKeyFor, saveKeyFor } from '../src/systems/SaveManager';
import type { HubProgress, StorageLike } from '../src/systems/SaveManager';
import type { HubUpgradeRow, HubViewState } from '../src/ui/uiTypes';

const manager = new DataManager(raw);
const data = manager.data;
const saveDefault: Record<string, number> = raw.hub.economy.saveDefault;
const storageKey = saveKeyFor(raw.meta.id);
const [SOHA, YEONHA] = data.hub.selectableIds as [string, string];
const DEW = 'dew_tea';
const HYDRANGEA = 'hydrangea_tea';

/** 조건이 바뀌어 구매를 취소했을 때의 안내 (요청 문구 그대로) */
const CHANGED_TOAST: HubToast = { text: '강화 정보가 바뀌었어요. 다시 확인해 주세요.', kind: 'warn' };

/**
 * 기존 테스트 대역(MemoryStorage)을 감싸 getItem 예외를 켜고 끄며 저장 키 쓰기 시도를 기록하는 저장소.
 * 같은 backing 을 넘기면 새로고침·같은 저장소를 쓰는 다른 탭을 흉내 낸다.
 */
class FlakyStorage implements StorageLike {
  readonly backing: MemoryStorage;
  /** true 면 getItem 이 예외를 던진다 */
  failGet = false;
  /** 저장 키에 대한 setItem(원문)·removeItem('remove') 시도 */
  readonly saveKeyWrites: string[] = [];

  constructor(backing: MemoryStorage = new MemoryStorage()) {
    this.backing = backing;
  }

  getItem(k: string): string | null {
    if (this.failGet) throw new Error('SecurityError: 읽기 거부 (테스트)');
    return this.backing.getItem(k);
  }

  setItem(k: string, v: string): void {
    if (k === storageKey) this.saveKeyWrites.push(v);
    this.backing.setItem(k, v);
  }

  removeItem(k: string): void {
    if (k === storageKey) this.saveKeyWrites.push('remove');
    this.backing.removeItem(k);
  }
}

const DEFAULT_HUB = { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn: null };

/**
 * 형식 버전 1 저장 원문 — economy·hub 는 기본값 위에 덮는다 (hub 를 생략하면 허브 진행은 기본값).
 * 키 순서 = SaveManager 의 직렬화 순서라 setItem 하는 문자열과 그대로 비교할 수 있다.
 */
function saveText(economy: Readonly<Record<string, number>>, hub: Partial<HubProgress> = {}): string {
  return JSON.stringify({ version: 1, economy: { ...saveDefault, ...economy }, hub: { ...DEFAULT_HUB, ...hub } });
}

function makeSession(storage: StorageLike): GameSession {
  return new GameSession(manager, new SaveManager({ saveDefault, storageKey, storage, storageEvents: null }));
}

/** HubScene.create 와 같은 순서의 찻집 입장: 기본 선택 → 귀환 정산 → (지연 뒤) 입장 대사 */
function enterHub(session: GameSession) {
  session.applyDefaultSelection();
  const summary = session.consumePendingReturn();
  session.dialogue.pickHubArrival(arrivalDialogueContext(summary, session.selectedCharacterId));
  return summary;
}

/** 일반 방 rooms 개를 정리한 뒤 쓰러진 런 결과 (조각 = 일반 방 보상 × rooms) */
function defeatAfterNormalRooms(launch: RunLaunchInfo, rooms: number): RunResult {
  return {
    outcome: 'defeat',
    characterId: launch.characterId,
    keeperId: launch.keeperId,
    shardsEarned: rooms * data.hub.economy.reward.normalClear,
    roomsCleared: rooms,
    // 결과·귀환 배너 표시용 값 (정산과 구매에는 쓰이지 않는다)
    roomsTotal: 5,
  };
}

/** 일반 방 2개를 정리한 뒤 쓰러진 런 결과 (조각 = 일반 방 보상 × 2) */
function defeatAfterTwoNormalRooms(launch: RunLaunchInfo): RunResult {
  return defeatAfterNormalRooms(launch, 2);
}

/** HubScene.refresh 가 그리는 화면 상태 (상점 표시값) */
function hubView(session: GameSession): HubViewState {
  return buildHubViewState(data, readHubSnapshot(session), { busy: false, portraitUrl: () => '' });
}

function rowOf(state: HubViewState, upgradeId: string): HubUpgradeRow {
  const row = state.upgrades.find((r) => r.id === upgradeId);
  if (row === undefined) throw new Error(`상점에 ${upgradeId} 행이 없습니다`);
  return row;
}

/** 지갑·강화 단계 (세션 메모리 스냅샷) */
function econ(session: GameSession, upgradeId: string) {
  return { wallet: session.getCurrency(), level: session.getUpgradeLevel(upgradeId) };
}

/**
 * 허브의 구매 입력 한 번 (HubScene.handleBuy — 마우스 값 버튼 클릭·키보드 구매가 함께 쓰는 경로 buyFromShop).
 * 마지막으로 그린 화면(shown)의 상점 행 조건을 넘긴다.
 * (수정 전 f97b66e 의 handleBuy 는 화면 조건을 넘기지 않고 구매 직전 세션에서 지갑·단계를 읽은 뒤 buyUpgrade(id) → buyResultToast 였다 —
 *  이 파일의 ①②③ 재현은 그 순서에서 실패한다 — ①② 는 첫 입력에 사고, ③ 은 「1개 부족」을 띄운다)
 */
function pressBuy(session: GameSession, shown: HubViewState, upgradeId: string): HubToast {
  return buyFromShop(session, shown.upgrades, upgradeId).toast;
}

/**
 * 읽기 실패 중 찻집 입장 → 일반 방 2개 정리 후 패배 → 귀환 정산 (임시 잔액 8, 강화 0단계) → 상점 표시값.
 * original = 저장소에 남아 있는 정상 원본의 economy (originalHub = 원본의 허브 진행, 생략하면 기본값).
 */
function shopShownDuringReadFailure(original: Readonly<Record<string, number>>, originalHub: Partial<HubProgress> = {}) {
  const storage = new FlakyStorage();
  const originalText = saveText(original, originalHub);
  storage.backing.setItem(storageKey, originalText);
  storage.failGet = true;

  const session = makeSession(storage);
  expect(enterHub(session)).toBeNull();
  session.selectCharacter(SOHA);
  const run = defeatAfterTwoNormalRooms(session.startRun(7));
  session.finishRun(run);
  const summary = enterHub(session);
  const granted = computeReturnGrant(data, run.shardsEarned, run.outcome);
  expect(granted).toBe(8);
  expect(summary?.granted).toBe(granted);

  // 임시 잔액 8, 강화 0단계 — 읽기 실패 중이라 저장소에는 한 번도 쓰지 않았다
  const shown = hubView(session);
  expect(shown.currency).toBe(8);
  expect(session.getUpgradeLevels()).toEqual({ dew_tea: 0, mirror_polish: 0, hydrangea_tea: 0 });
  expect(storage.saveKeyWrites).toEqual([]);
  expect(storage.backing.getItem(storageKey)).toBe(originalText);
  return { storage, session, shown, originalText };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('재현 — 상점 표시 뒤 구매 입력 직전에 저장 읽기가 복구된다', () => {
  it('① 원본 48·이슬차 2단계: 표시 0→1단계·비용 8 → 첫 입력은 사지 않고 48·2단계, 새 입력 한 번에 32·3단계', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: 8, canBuy: true });

    storage.failGet = false; // 구매 입력 직전 복구 (flush 없음)
    const first = pressBuy(session, shown, DEW);
    // 표시 비용 8 과 실제 차감을 한 번에 비교한다 — 수정 전에는 원본 위에서 2→3단계를 16 에 산다
    expect({ toast: first, ...econ(session, DEW), deducted: 48 - session.getCurrency(), stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: CHANGED_TOAST,
      wallet: 48,
      level: 2,
      deducted: 0,
      stored: originalText,
    });

    // 다시 그린 화면은 최신 원본 (48·2단계·비용 16) — 갱신을 본 뒤 새 입력 한 번에 산다
    const refreshed = hubView(session);
    expect(refreshed.currency).toBe(48);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 2, nextCost: 16, canBuy: true });
    const second = pressBuy(session, refreshed, DEW);
    expect({ toast: second, ...econ(session, DEW) }).toEqual({
      toast: { text: '이슬차 우리기 강화! Lv 3/5', kind: 'reward' },
      wallet: 32,
      level: 3,
    });
    expect(storage.saveKeyWrites).toEqual([saveText({ weather_shard: 32, dew_tea: 3 })]);
  });

  it('② 원본 48·수국 찻잔 1단계: 표시 비용 8 = 실제 비용 8 이어도 대상 단계(0→1 / 1→2)가 다르면 첫 입력은 48·1단계, 새 입력 한 번에 40·2단계', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48, hydrangea_tea: 1 });
    expect(rowOf(shown, HYDRANGEA)).toMatchObject({ level: 0, nextCost: 8, canBuy: true });

    storage.failGet = false;
    const first = pressBuy(session, shown, HYDRANGEA);
    expect({ toast: first, ...econ(session, HYDRANGEA), stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: CHANGED_TOAST,
      wallet: 48,
      level: 1,
      stored: originalText,
    });

    const refreshed = hubView(session);
    expect(rowOf(refreshed, HYDRANGEA)).toMatchObject({ level: 1, nextCost: 8, canBuy: true });
    const second = pressBuy(session, refreshed, HYDRANGEA);
    expect({ toast: second, ...econ(session, HYDRANGEA) }).toEqual({
      toast: { text: '수국 찻잔 빚기 강화! Lv 2/2', kind: 'reward' },
      wallet: 40,
      level: 2,
    });
    expect(storage.saveKeyWrites).toEqual([saveText({ weather_shard: 40, hydrangea_tea: 2 })]);
  });

  it('③ 원본 7·이슬차 2단계: 실제 부족량은 16 − 7 = 9 — 첫 입력은 성공·부족 알림 없이 7·2단계 유지, 새 입력의 부족 알림은 9개', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 7, dew_tea: 2 });
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: 8, canBuy: true });

    storage.failGet = false;
    const first = pressBuy(session, shown, DEW);
    // 수정 전 안내는 구매 전에 읽은 임시 값(잔액 8·0단계 비용 8)으로 계산한 '1개 부족'이다
    expect({ toast: first, ...econ(session, DEW), stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: CHANGED_TOAST,
      wallet: 7,
      level: 2,
      stored: originalText,
    });

    const refreshed = hubView(session);
    expect(refreshed.currency).toBe(7);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 2, nextCost: 16, canBuy: false });
    const second = pressBuy(session, refreshed, DEW);
    expect({ toast: second, ...econ(session, DEW) }).toEqual({
      toast: { text: '날씨의 조각이 9개 부족해요', kind: 'warn' },
      wallet: 7,
      level: 2,
    });
    expect(storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(originalText);
  });

  it('대조군 — 구매 전에 따로 flush 하면 화면이 최신 원본으로 다시 그려진 뒤라 ①의 원본에서도 입력 한 번에 32·3단계', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { storage, session } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });

    storage.failGet = false;
    session.save.flush(); // 원본을 따르며 임시 진행(정산한 8 포함)을 버린다 — 재현 조건이 바뀐다
    const shown = hubView(session);
    expect(shown.currency).toBe(48);
    expect(rowOf(shown, DEW)).toMatchObject({ level: 2, nextCost: 16, canBuy: true });

    const toast = pressBuy(session, shown, DEW);
    expect({ toast, ...econ(session, DEW) }).toEqual({
      toast: { text: '이슬차 우리기 강화! Lv 3/5', kind: 'reward' },
      wallet: 32,
      level: 3,
    });
    expect(storage.saveKeyWrites).toEqual([saveText({ weather_shard: 32, dew_tea: 3 })]);
  });
});

// ---------------------------------------------------------------------------
// 합격 기준·회귀 — 도우미
// ---------------------------------------------------------------------------

const MIRROR = 'mirror_polish';
const currencyId = data.hub.economy.currency.id;
const backupKey = backupKeyFor(storageKey);
const dewTea = manager.getUpgrade(DEW);
const hydrangeaTea = manager.getUpgrade(HYDRANGEA);
const mirrorPolish = manager.getUpgrade(MIRROR);
const hubEnter = data.dialogues.hubEnter;
const returnEntries = data.dialogues.return;
const sohaLines = manager.findCharacter(SOHA)?.hubLines ?? [];
/** 'defeat' 귀환에서 cycleMatching(커서 indexStart = 0)이 고르는 return 대사의 인덱스 */
const DEFEAT_RETURN = returnEntries.findIndex((entry) => entry.when.outcome === 'defeat');
/** 'clear' 귀환에서 cycleMatching(커서 indexStart = 0)이 고르는 return 대사의 인덱스 */
const CLEAR_RETURN = returnEntries.findIndex((entry) => entry.when.outcome === 'clear');

/** cycleMatching / cyclePerCharacter: 인덱스 index 를 고른 뒤의 커서 */
function nextCursor(index: number, count: number): number {
  return (index + 1) % count;
}

/** 구매 성공 알림 — 강화 이름과 'Lv 새 단계/최대 단계' */
function boughtToast(upgradeId: string, newLevel: number): HubToast {
  const upgrade = manager.getUpgrade(upgradeId);
  return { text: `${upgrade.name} 강화! Lv ${newLevel}/${upgrade.maxLevel}`, kind: 'reward' };
}

/** 재화 부족 알림 (amount = 판단에 쓴 비용 − 판단에 쓴 잔액) */
function shortToast(amount: number): HubToast {
  return { text: `날씨의 조각이 ${amount}개 부족해요`, kind: 'warn' };
}

/** 저장 원문 text 가 들어 있는 저장소 (null 이면 저장 없음) */
function backingWith(text: string | null): MemoryStorage {
  const backing = new MemoryStorage();
  if (text !== null) backing.setItem(storageKey, text);
  return backing;
}

/** 새로고침(또는 같은 저장소를 쓰는 다른 탭): 같은 backing 위에 새 저장소 대역·SaveManager·GameSession ('storage' 이벤트 없음) */
function openPage(backing: MemoryStorage) {
  const storage = new FlakyStorage(backing);
  return { storage, session: makeSession(storage) };
}

/**
 * 저장소에 정상 원본(original = economy)을 두고 getItem 만 실패시킨 채 새 세션으로 찻집에 들어가 소하를 고른다 (임시 기본값).
 * 상점을 그리기 전에 정산 횟수·메모리 구매를 사례마다 정하는 흐름용 (shopShownDuringReadFailure 는 정산 8 한 번으로 정해 둔 흐름이다)
 */
function enterDuringReadFailure(original: Readonly<Record<string, number>>) {
  const storage = new FlakyStorage();
  const originalText = saveText(original);
  storage.backing.setItem(storageKey, originalText);
  storage.failGet = true;
  const session = makeSession(storage);
  expect(enterHub(session)).toBeNull();
  session.selectCharacter(SOHA);
  return { storage, session, originalText };
}

/** 지금 선택으로 출격해 일반 방 rooms 개를 정리하고 패배 → 다시 들어가 귀환 정산한다 (정산액을 돌려준다) */
function defeatAndReturn(session: GameSession, rooms: number): number {
  const run = defeatAfterNormalRooms(session.startRun(7), rooms);
  session.finishRun(run);
  const granted = computeReturnGrant(data, run.shardsEarned, run.outcome);
  expect(enterHub(session)?.granted).toBe(granted);
  return granted;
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
/** 읽기 실패로 변경을 보류 중 (메모리에만 있다) */
const HELD: SaveFlags = { canPersist: false, lastReadFailed: true, hasUnsavedChanges: true, lastWriteFailed: false };

/** 마지막으로 그린 화면과 다시 그린 횟수 */
interface Screen {
  current: HubViewState;
  redraws: number;
}

/**
 * HubScene.handleExternalSaveChange 흉내 — 저장을 다시 읽었다는 알림(onExternalChange)마다 화면을 다시 그린다.
 * (씬은 refresh() 로 다시 그리고 그 행을 shownUpgrades 로 둔다 — 다음 구매 입력은 그 행을 넘긴다)
 */
function redrawOnExternalChange(session: GameSession, initial: HubViewState): Screen {
  const screen: Screen = { current: initial, redraws: 0 };
  session.save.onExternalChange(() => {
    screen.current = hubView(session);
    screen.redraws += 1;
  });
  return screen;
}

function silenceWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}

/** 원본을 따르며 보류 진행을 버릴 때의 SaveManager 경고 */
const DISCARD_WARNING = '저장소에 기록하지 못한 이 세션의 변경은 버립니다';

/** text 를 담은 console.warn 호출 수 */
function warningsWith(spy: ReturnType<typeof silenceWarn>, text: string): number {
  return spy.mock.calls.filter((call) => String(call[0]).includes(text)).length;
}

/** 수정 전 재현 사례 ①②③ (원본 economy 와 누를 강화) */
interface ReproCase {
  name: string;
  original: Readonly<Record<string, number>>;
  upgradeId: string;
}

const REPRO_CASES: readonly ReproCase[] = [
  { name: '① 원본 48·이슬차 2단계', original: { weather_shard: 48, dew_tea: 2 }, upgradeId: DEW },
  { name: '② 원본 48·수국 찻잔 1단계', original: { weather_shard: 48, hydrangea_tea: 1 }, upgradeId: HYDRANGEA },
  { name: '③ 원본 7·이슬차 2단계', original: { weather_shard: 7, dew_tea: 2 }, upgradeId: DEW },
];

/** 복구 뒤 구매보다 먼저 일어나는 다른 저장 거래 (원본을 따르며 알린다) 와 그 거래가 원본 위에 남기는 허브 진행 */
interface OtherTransaction {
  name: string;
  run: (session: GameSession) => void;
  hub: Partial<HubProgress>;
}

const OTHER_TRANSACTIONS: readonly OtherTransaction[] = [
  { name: 'selectCharacter', run: (session) => session.selectCharacter(SOHA), hub: { lastSelectedId: SOHA } },
  {
    name: 'nextHubLine',
    run: (session) => {
      session.dialogue.nextHubLine(SOHA);
    },
    hub: { hubLineCursors: { [SOHA]: nextCursor(data.hub.initialDialogueIndex, sohaLines.length) } },
  },
];

// ---------------------------------------------------------------------------
// 합격 기준·회귀
// ---------------------------------------------------------------------------

describe('정상 구매 — 화면 조건이 최신 조건과 같으면 입력 한 번에 산다', () => {
  it('정상 저장소(지갑 100): 입력 한 번에 성공 알림·차감·단계 상승·setItem 정확히 1회 — 갱신된 화면으로 최대 단계까지 이어 사도 입력마다 한 번', () => {
    const start = 100;
    const { storage, session } = openPage(backingWith(saveText({ weather_shard: start })));
    const screen = redrawOnExternalChange(session, hubView(session));
    let wallet = start;
    for (let level = 0; level < dewTea.maxLevel; level++) {
      // HubScene.handleBuy 가 구매 뒤 refresh() 로 다시 그린 화면 = 다음 입력이 넘길 행
      const shown = hubView(session);
      const cost = dewTea.costs[level];
      expect({ currency: shown.currency, row: rowOf(shown, DEW) }).toMatchObject({
        currency: wallet,
        row: { level, nextCost: cost, canBuy: true },
      });
      const mark = storage.saveKeyWrites.length;
      const toast = pressBuy(session, shown, DEW);
      wallet -= cost;
      expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites.slice(mark) }).toEqual({
        toast: boughtToast(DEW, level + 1),
        wallet,
        level: level + 1,
        writes: [saveText({ weather_shard: wallet, dew_tea: level + 1 })],
      });
    }
    // 100 − (8 + 12 + 16 + 20 + 24) = 20 — 입력 5번에 쓰기 5번, 원본을 다시 읽거나 버린 일이 없다
    expect(storage.saveKeyWrites).toHaveLength(dewTea.maxLevel);
    expect(storage.backing.getItem(storageKey)).toBe(saveText({ weather_shard: wallet, dew_tea: dewTea.maxLevel }));
    expect({ redraws: screen.redraws, discards: session.save.discardCount, flags: flagsOf(session.save) }).toEqual({
      redraws: 0,
      discards: 0,
      flags: PERSISTED,
    });
  });
});

describe('최대 단계 — 조건이 같아 기존 최대 강화 알림, 쓰기 0', () => {
  it('수국 찻잔 2/2 표시 → 「수국 찻잔 빚기는 이미 최대 강화예요」(info), 저장 키 쓰기 0, 지갑·단계 그대로', () => {
    const original = saveText({ weather_shard: 48, hydrangea_tea: hydrangeaTea.maxLevel });
    const { storage, session } = openPage(backingWith(original));
    const shown = hubView(session);
    expect(rowOf(shown, HYDRANGEA)).toMatchObject({
      level: hydrangeaTea.maxLevel,
      maxLevel: hydrangeaTea.maxLevel,
      nextCost: null,
      canBuy: false,
    });

    const toast = pressBuy(session, shown, HYDRANGEA);
    expect({ toast, ...econ(session, HYDRANGEA), writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: { text: '수국 찻잔 빚기는 이미 최대 강화예요', kind: 'info' },
      wallet: 48,
      level: hydrangeaTea.maxLevel,
      writes: [],
      stored: original,
    });
  });
});

describe('잔액 부족 — 조건이 같아 기존 부족 알림(부족분 = 비용 − 잔액), 쓰기 0', () => {
  it('잔액 3·이슬차 0단계(비용 8) 표시 → 「날씨의 조각이 5개 부족해요」, 저장 키 쓰기 0, 지갑·단계 그대로', () => {
    const original = saveText({ weather_shard: 3 });
    const { storage, session } = openPage(backingWith(original));
    const shown = hubView(session);
    expect(shown.currency).toBe(3);
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: false });

    const toast = pressBuy(session, shown, DEW);
    expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: shortToast(dewTea.costs[0] - 3),
      wallet: 3,
      level: 0,
      writes: [],
      stored: original,
    });
  });
});

describe('읽기 실패 지속 — 화면(메모리 스냅샷)과 조건이 같아 입력 한 번에 메모리에서 산다 (원본에 쓰지 않는다)', () => {
  it('① 원본 위에서 getItem 이 계속 실패: 임시 0단계·비용 8 을 입력 한 번에 사고(메모리 0개·1단계) 저장 키 쓰기 0·원문 그대로·읽기 실패/미기록 — 새로고침하면 원본 그대로', () => {
    silenceWarn();
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    expect(flagsOf(session.save)).toEqual(HELD);
    const cost = dewTea.costs[0];

    // getItem 은 여전히 실패한다 — 거래는 메모리 스냅샷(화면에 그린 상태)으로 비교한다
    const toast = pressBuy(session, shown, DEW);
    expect({
      toast,
      ...econ(session, DEW),
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
      flags: flagsOf(session.save),
      discards: session.save.discardCount,
    }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet: shown.currency - cost,
      level: 1,
      writes: [],
      stored: originalText,
      flags: HELD,
      discards: 0,
    });

    // 갱신된 화면(메모리: 잔액 0·1단계·비용 12)으로 다시 눌러도 같은 규칙 — 부족분은 판단에 쓴 메모리 값
    const refreshed = hubView(session);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 1, nextCost: dewTea.costs[1], canBuy: false });
    expect(pressBuy(session, refreshed, DEW)).toEqual(shortToast(dewTea.costs[1] - (shown.currency - cost)));
    expect({ writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({ writes: [], stored: originalText });

    // 새로고침(읽기 정상): 메모리에서 산 강화는 원본에 기록되지 않았다
    const next = openPage(storage.backing);
    expect(econ(next.session, DEW)).toEqual({ wallet: 48, level: 2 });
  });
});

describe('화면 표시 전 복구 — 원본을 따른 뒤 다시 그린 화면이거나 복구해도 스냅샷이 그대로면 입력 한 번에 산다', () => {
  it('(a) 복구 → flush(원본을 따름) → 화면 표시 → 입력 한 번에 산다 (② 원본 48·수국 찻잔 1단계 → 40개·2단계)', () => {
    silenceWarn();
    const { storage, session, originalText } = shopShownDuringReadFailure({ weather_shard: 48, hydrangea_tea: 1 });
    storage.failGet = false;
    session.save.flush(); // 원본을 따르며 임시 진행(정산한 8 포함)을 버린다 — 쓰지 않는다
    expect({ writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey), discards: session.save.discardCount }).toEqual({
      writes: [],
      stored: originalText,
      discards: 1,
    });

    const shown = hubView(session);
    expect(shown.currency).toBe(48);
    expect(rowOf(shown, HYDRANGEA)).toMatchObject({ level: 1, nextCost: hydrangeaTea.costs[1], canBuy: true });
    const toast = pressBuy(session, shown, HYDRANGEA);
    const wallet = 48 - hydrangeaTea.costs[1];
    expect({ toast, ...econ(session, HYDRANGEA), writes: storage.saveKeyWrites, flags: flagsOf(session.save) }).toEqual({
      toast: boughtToast(HYDRANGEA, 2),
      wallet,
      level: 2,
      writes: [saveText({ weather_shard: wallet, hydrangea_tea: 2 })],
      flags: PERSISTED,
    });
  });

  it('(b) 낡은 화면 → 복구 → flush 가 원본을 따르며 알림 → 구독자(HubScene.handleExternalSaveChange 흉내)가 다시 그린 화면으로 입력 한 번에 산다', () => {
    silenceWarn();
    const { storage, session, shown } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    const screen = redrawOnExternalChange(session, shown);
    storage.failGet = false;
    session.save.flush();
    expect(screen.redraws).toBe(1);
    expect(screen.current.currency).toBe(48);
    expect(rowOf(screen.current, DEW)).toMatchObject({ level: 2, nextCost: dewTea.costs[2], canBuy: true });

    const toast = pressBuy(session, screen.current, DEW);
    const wallet = 48 - dewTea.costs[2];
    expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites }).toEqual({
      toast: boughtToast(DEW, 3),
      wallet,
      level: 3,
      writes: [saveText({ weather_shard: wallet, dew_tea: 3 })],
    });
    // 구매 거래는 원본을 다시 읽지 않았다 (기준 원문 = 원본)
    expect(screen.redraws).toBe(1);
  });

  it.each(OTHER_TRANSACTIONS)(
    '(c) 복구 뒤 다른 저장 거래($name)가 먼저 원본을 따르고 알림 → 다시 그린 화면으로 입력 한 번에 산다 (그 거래와 구매는 원본 위에 기록)',
    ({ run, hub }) => {
      silenceWarn();
      const { storage, session, shown } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
      const screen = redrawOnExternalChange(session, shown);
      storage.failGet = false;
      run(session);
      expect({ redraws: screen.redraws, discards: session.save.discardCount, writes: storage.saveKeyWrites }).toEqual({
        redraws: 1,
        discards: 1,
        writes: [saveText({ weather_shard: 48, dew_tea: 2 }, hub)],
      });
      expect(screen.current.currency).toBe(48);
      expect(rowOf(screen.current, DEW)).toMatchObject({ level: 2, nextCost: dewTea.costs[2], canBuy: true });

      const toast = pressBuy(session, screen.current, DEW);
      const wallet = 48 - dewTea.costs[2];
      expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites.slice(1) }).toEqual({
        toast: boughtToast(DEW, 3),
        wallet,
        level: 3,
        writes: [saveText({ weather_shard: wallet, dew_tea: 3 }, hub)],
      });
      expect(screen.redraws).toBe(1);
    },
  );

  it("(d) 원본이 처음부터 '저장 없음'인 5a' 복구 — 스냅샷이 그대로라 조건이 같아 입력 한 번에 사고, 보류 진행(정산 8 포함)과 함께 setItem 1회 — 새로고침해도 다시 지급하지 않는다", () => {
    const warn = silenceWarn();
    const storage = new FlakyStorage();
    storage.failGet = true;
    const session = makeSession(storage);
    expect(enterHub(session)).toBeNull();
    session.selectCharacter(SOHA);
    const run = defeatAfterTwoNormalRooms(session.startRun(7));
    session.finishRun(run);
    const granted = computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(enterHub(session)).toEqual({ result: run, granted, walletAfter: saveDefault[currencyId] + granted });

    const shown = hubView(session);
    expect(shown.currency).toBe(granted);
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    // 보류 진행 = 지킴이·선택·입장/귀환 대사 커서·정산(지갑 8, 정산 대기 비움) — 저장소는 비어 있다
    const hub: Partial<HubProgress> = {
      lastKeeperId: YEONHA,
      lastSelectedId: SOHA,
      dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length), return: nextCursor(DEFEAT_RETURN, returnEntries.length) },
      pendingReturn: null,
    };
    expect(JSON.stringify(session.save.data)).toBe(saveText({ weather_shard: granted }, hub));
    expect({ keys: storage.backing.size, writes: storage.saveKeyWrites, flags: flagsOf(session.save) }).toEqual({ keys: 0, writes: [], flags: HELD });

    const screen = redrawOnExternalChange(session, shown);
    storage.failGet = false; // 원본은 여전히 '저장 없음'
    const toast = pressBuy(session, screen.current, DEW);
    const wallet = granted - dewTea.costs[0];
    const written = saveText({ weather_shard: wallet, dew_tea: 1 }, hub);
    expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet,
      level: 1,
      writes: [written],
      stored: written,
    });
    expect({
      flags: flagsOf(session.save),
      discards: session.save.discardCount,
      redraws: screen.redraws,
      discardWarnings: warningsWith(warn, DISCARD_WARNING),
    }).toEqual({ flags: PERSISTED, discards: 0, redraws: 0, discardWarnings: 0 });

    // 새로고침: 정산 대기가 없고(이미 정산해 함께 기록했다) 지갑·단계는 기록한 그대로
    const next = openPage(storage.backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(econ(next.session, DEW)).toEqual({ wallet, level: 1 });
    expect(next.storage.saveKeyWrites).toEqual([]);
  });

  it('(e) 원본을 정상으로 읽은 뒤 읽기 실패 중 정산·표시 → 구매 직전 복구, 원본이 기준 원문 그대로(5a)면 스냅샷이 그대로라 입력 한 번에 사고 보류 진행(정산 8 포함)과 함께 setItem 1회 — 새로고침해도 다시 지급하지 않는다', () => {
    const warn = silenceWarn();
    const original = saveText({ weather_shard: 48 });
    const { storage, session } = openPage(backingWith(original));
    storage.failGet = true; // 원본을 읽은 뒤부터 실패 — 기준 원문 = 원본
    expect(enterHub(session)).toBeNull();
    session.selectCharacter(SOHA);
    const run = defeatAfterTwoNormalRooms(session.startRun(7));
    session.finishRun(run);
    const granted = computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(enterHub(session)).toEqual({ result: run, granted, walletAfter: 48 + granted });

    const shown = hubView(session);
    expect(shown.currency).toBe(48 + granted);
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    const hub: Partial<HubProgress> = {
      lastKeeperId: YEONHA,
      lastSelectedId: SOHA,
      dialogueCursors: { hubEnter: nextCursor(0, hubEnter.length), return: nextCursor(DEFEAT_RETURN, returnEntries.length) },
      pendingReturn: null,
    };
    expect(JSON.stringify(session.save.data)).toBe(saveText({ weather_shard: 48 + granted }, hub));
    expect({ writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey), flags: flagsOf(session.save) }).toEqual({
      writes: [],
      stored: original,
      flags: HELD,
    });

    const screen = redrawOnExternalChange(session, shown);
    storage.failGet = false; // 원본은 기준 원문 그대로다
    const toast = pressBuy(session, screen.current, DEW);
    const wallet = 48 + granted - dewTea.costs[0];
    const written = saveText({ weather_shard: wallet, dew_tea: 1 }, hub);
    expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet,
      level: 1,
      writes: [written],
      stored: written,
    });
    expect({
      flags: flagsOf(session.save),
      discards: session.save.discardCount,
      redraws: screen.redraws,
      discardWarnings: warningsWith(warn, DISCARD_WARNING),
    }).toEqual({ flags: PERSISTED, discards: 0, redraws: 0, discardWarnings: 0 });

    const next = openPage(storage.backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(econ(next.session, DEW)).toEqual({ wallet, level: 1 });
    expect(next.storage.saveKeyWrites).toEqual([]);
  });
});

describe('저장 원본 보호 — 취소된 첫 입력은 아무것도 쓰지 않는다', () => {
  it.each(REPRO_CASES)(
    '$name: 취소된 첫 입력은 저장 키·백업 키에 쓰지 않는다 — discardCount 는 복구 때 1 늘고, 낡은 화면으로 다시 취소돼도 늘지 않는다',
    ({ original, upgradeId }) => {
      const warn = silenceWarn();
      const { storage, session, shown, originalText } = shopShownDuringReadFailure(original);
      expect(session.save.discardCount).toBe(0);
      const screen = redrawOnExternalChange(session, shown);

      storage.failGet = false;
      const first = pressBuy(session, shown, upgradeId);
      const after = () => ({
        writes: storage.saveKeyWrites,
        stored: storage.backing.getItem(storageKey),
        backup: storage.backing.getItem(backupKey),
        keys: storage.backing.size,
        flags: flagsOf(session.save),
        discards: session.save.discardCount,
        discardWarnings: warningsWith(warn, DISCARD_WARNING),
        redraws: screen.redraws,
      });
      // 복구는 구매 거래 안에서 원본을 따르며 보류 진행을 한 번 버린다 (구매가 아니라 복구가 버렸다)
      const protectedState = {
        writes: [],
        stored: originalText,
        backup: null,
        keys: 1,
        flags: PERSISTED,
        discards: 1,
        discardWarnings: 1,
        redraws: 1,
      };
      expect({ toast: first, ...after() }).toEqual({ toast: CHANGED_TOAST, ...protectedState });

      // 낡은 화면(취소 전 행)으로 다시 눌러 또 취소돼도 버린 것이 없다 — 구매 취소 자체는 discardCount 를 늘리지 않는다
      const again = pressBuy(session, shown, upgradeId);
      expect({ toast: again, ...after() }).toEqual({ toast: CHANGED_TOAST, ...protectedState });
    },
  );
});

describe('귀환 한 번 지급 — 정산은 한 번만, 구매는 그 위에서', () => {
  it('(a) 정상 저장소: finishRun → 입장 정산 8 → 화면 조건으로 구매 → 새로고침해도 정산 대기 없음, 지갑 = 8 − 비용', () => {
    const storage = new FlakyStorage();
    const session = makeSession(storage);
    expect(enterHub(session)).toBeNull();
    session.selectCharacter(SOHA);
    const run = defeatAfterTwoNormalRooms(session.startRun(7));
    const granted = computeReturnGrant(data, run.shardsEarned, run.outcome);
    expect(granted).toBe(8);
    const mark = storage.saveKeyWrites.length;
    session.finishRun(run);
    expect(enterHub(session)).toEqual({ result: run, granted, walletAfter: saveDefault[currencyId] + granted });

    const shown = hubView(session);
    expect(shown.currency).toBe(granted);
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    const toast = pressBuy(session, shown, DEW);
    const wallet = granted - dewTea.costs[0];
    expect({ toast, ...econ(session, DEW) }).toEqual({ toast: boughtToast(DEW, 1), wallet, level: 1 });

    // finishRun 기록 → 입장 정산 1회(지갑 +8·정산 대기 비움) → 귀환 대사 커서 → 구매 1회
    const enterCursor = { hubEnter: nextCursor(0, hubEnter.length) };
    const arrivalCursors = { ...enterCursor, return: nextCursor(DEFEAT_RETURN, returnEntries.length) };
    const hub = { lastKeeperId: YEONHA, lastSelectedId: SOHA };
    const purchased = saveText({ weather_shard: wallet, dew_tea: 1 }, { ...hub, dialogueCursors: arrivalCursors, pendingReturn: null });
    expect(storage.saveKeyWrites.slice(mark)).toEqual([
      saveText({}, { ...hub, dialogueCursors: enterCursor, pendingReturn: run }),
      saveText({ weather_shard: granted }, { ...hub, dialogueCursors: enterCursor, pendingReturn: null }),
      saveText({ weather_shard: granted }, { ...hub, dialogueCursors: arrivalCursors, pendingReturn: null }),
      purchased,
    ]);

    // 새로고침: 다시 지급하지 않는다
    const next = openPage(storage.backing);
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(econ(next.session, DEW)).toEqual({ wallet, level: 1 });
    expect(next.storage.saveKeyWrites).toEqual([]);
    expect(storage.backing.getItem(storageKey)).toBe(purchased);
  });

  it('(b) ① 흐름(복구·취소·재구매) 뒤 새로고침 — 정산 대기 없음, 지갑 32 (임시로 정산한 8 은 원본 우선 복구로 버려져 다시 지급되지 않는다)', () => {
    silenceWarn();
    const { storage, session, shown } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    storage.failGet = false;
    expect(pressBuy(session, shown, DEW)).toEqual(CHANGED_TOAST);
    expect(pressBuy(session, hubView(session), DEW)).toEqual(boughtToast(DEW, 3));
    const wallet = 48 - dewTea.costs[2];
    expect(storage.saveKeyWrites).toEqual([saveText({ weather_shard: wallet, dew_tea: 3 })]);

    const next = openPage(storage.backing);
    expect(next.session.peekPendingReturn()).toBeNull();
    expect(next.session.consumePendingReturn()).toBeNull();
    expect(econ(next.session, DEW)).toEqual({ wallet, level: 3 });
    expect(next.storage.saveKeyWrites).toEqual([]);
  });

  it('(c) 원본에 미정산 결과 P 가 있는 ① 흐름 — 구매 순간 복구로 취소·재구매해도 구매 거래는 P 를 정산하거나 버리지 않고, 새로고침 뒤 입장에서 정확히 1회 정산된다', () => {
    silenceWarn();
    const pending: RunResult = { outcome: 'clear', characterId: SOHA, keeperId: YEONHA, shardsEarned: 28, roomsCleared: 5, roomsTotal: 5 };
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 }, { pendingReturn: pending });
    storage.failGet = false;
    expect(pressBuy(session, shown, DEW)).toEqual(CHANGED_TOAST);
    expect({ stored: storage.backing.getItem(storageKey), pending: session.peekPendingReturn() }).toEqual({ stored: originalText, pending });

    expect(pressBuy(session, hubView(session), DEW)).toEqual(boughtToast(DEW, 3));
    const wallet = 48 - dewTea.costs[2];
    expect(storage.saveKeyWrites).toEqual([saveText({ weather_shard: wallet, dew_tea: 3 }, { pendingReturn: pending })]);

    // 새로고침 → 입장: P 의 정산은 구매 차감과 따로 정확히 1회
    const grantP = computeReturnGrant(data, pending.shardsEarned, pending.outcome);
    const page2 = openPage(storage.backing);
    expect(enterHub(page2.session)).toEqual({ result: pending, granted: grantP, walletAfter: wallet + grantP });
    expect(page2.storage.saveKeyWrites).toEqual([
      saveText({ weather_shard: wallet + grantP, dew_tea: 3 }),
      saveText({ weather_shard: wallet + grantP, dew_tea: 3 }, { dialogueCursors: { return: nextCursor(CLEAR_RETURN, returnEntries.length) } }),
    ]);
    // 다시 새로고침: 재지급 없음
    const page3 = openPage(storage.backing);
    expect(page3.session.consumePendingReturn()).toBeNull();
    expect(econ(page3.session, DEW)).toEqual({ wallet: wallet + grantP, level: 3 });
  });
});

describe("다른 탭의 변경 — 'storage' 이벤트가 아직 오지 않아도 구매 거래가 최신 원본과 비교한다", () => {
  it('탭 A 가 이슬차 0단계·비용 8 을 표시한 사이 탭 B 가 같은 저장소에서 이슬차를 사면 탭 A 의 입력은 취소(두 번째 단계를 12 에 사지 않는다) → 다시 그린 화면으로 입력 한 번에 산다', () => {
    const backing = backingWith(saveText({ weather_shard: 48 }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const shownA = hubView(tabA.session);
    expect(rowOf(shownA, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    const screenA = redrawOnExternalChange(tabA.session, shownA);

    // 탭 B 가 이슬차를 산다 (탭 A 에는 storage 이벤트가 오지 않았다 — 화면은 그대로)
    expect(pressBuy(tabB.session, hubView(tabB.session), DEW)).toEqual(boughtToast(DEW, 1));
    const afterB = 48 - dewTea.costs[0];
    const textB = saveText({ weather_shard: afterB, dew_tea: 1 });
    expect(tabB.storage.saveKeyWrites).toEqual([textB]);

    const first = pressBuy(tabA.session, shownA, DEW);
    expect({
      toast: first,
      ...econ(tabA.session, DEW),
      writes: tabA.storage.saveKeyWrites,
      stored: backing.getItem(storageKey),
      redraws: screenA.redraws,
      discards: tabA.session.save.discardCount,
    }).toEqual({ toast: CHANGED_TOAST, wallet: afterB, level: 1, writes: [], stored: textB, redraws: 1, discards: 0 });

    // 다시 그린 화면 = 최신 원본 (1단계·비용 12) — 그것을 보고 새로 누른 입력으로 산다
    expect(rowOf(screenA.current, DEW)).toMatchObject({ level: 1, nextCost: dewTea.costs[1], canBuy: true });
    const second = pressBuy(tabA.session, screenA.current, DEW);
    const wallet = afterB - dewTea.costs[1];
    expect({ toast: second, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites }).toEqual({
      toast: boughtToast(DEW, 2),
      wallet,
      level: 2,
      writes: [saveText({ weather_shard: wallet, dew_tea: 2 })],
    });
  });
});

describe('자동 재시도 없음 — 취소한 입력은 보관하지 않고, 갱신된 화면의 새 입력으로만 다시 산다', () => {
  it('① 취소 뒤 아무 입력이 없으면 화면 갱신·flush·다른 확인 거래가 지나가도 상태 그대로(보류 구매 없음), 낡은 화면으로 다시 누르면 또 취소 — 새 화면의 새 입력 한 번에 32개·3단계', () => {
    silenceWarn();
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    storage.failGet = false;
    expect(pressBuy(session, shown, DEW)).toEqual(CHANGED_TOAST);

    // 입력 없이 지나가는 일들 — HubScene.handleBuy 뒤의 refresh(), pagehide·숨김 때의 flush, 원본을 확인하는 다른 거래
    hubView(session);
    session.save.flush();
    session.applyDefaultSelection();
    const untouched = () => ({ ...econ(session, DEW), writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) });
    expect(untouched()).toEqual({ wallet: 48, level: 2, writes: [], stored: originalText });

    // 낡은 화면(취소 전 행: 0단계·비용 8)으로 다시 누르면 또 취소 — 구매 없음
    expect(pressBuy(session, shown, DEW)).toEqual(CHANGED_TOAST);
    expect(untouched()).toEqual({ wallet: 48, level: 2, writes: [], stored: originalText });

    // 갱신된 화면의 새 입력으로만 산다
    const refreshed = hubView(session);
    const toast = pressBuy(session, refreshed, DEW);
    const wallet = 48 - dewTea.costs[2];
    expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites }).toEqual({
      toast: boughtToast(DEW, 3),
      wallet,
      level: 3,
      writes: [saveText({ weather_shard: wallet, dew_tea: 3 })],
    });
  });

  it('구매 거래 안에서 원본을 따른 알림으로 화면이 먼저 다시 그려져도 그 입력은 누를 때 넘긴 행으로 판단해 취소하고, 다시 그린 행으로 저절로 사지 않는다', () => {
    silenceWarn();
    const { storage, session, shown } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    const screen = redrawOnExternalChange(session, shown);
    storage.failGet = false;

    expect(pressBuy(session, screen.current, DEW)).toEqual(CHANGED_TOAST);
    // 거래가 끝날 때(finally) 알림이 화면을 최신 원본으로 다시 그렸다 — 그래도 구매는 없다
    expect(screen.redraws).toBe(1);
    expect(rowOf(screen.current, DEW)).toMatchObject({ level: 2, nextCost: dewTea.costs[2], canBuy: true });
    expect({ ...econ(session, DEW), writes: storage.saveKeyWrites }).toEqual({ wallet: 48, level: 2, writes: [] });

    // 다시 그린 화면을 보고 새로 누른 입력으로만 산다
    expect(pressBuy(session, screen.current, DEW)).toEqual(boughtToast(DEW, 3));
    expect(storage.saveKeyWrites).toEqual([saveText({ weather_shard: 48 - dewTea.costs[2], dew_tea: 3 })]);
  });
});

/**
 * HubScene.handleBuy 의 구매 입력 가드 흉내 — 'changed'(취소)로 끝난 입력의 시각을 기록하고,
 * 그 뒤 HUB_INPUT_GUARD.buyChangedQuietMs 가 지나기 전의 구매 입력은 버리며 시각을 갱신한다 (buyInputQuiet).
 * 씬 소스가 같은 순서로 연결됐는지는 scene.hubKeys.test.ts 'HubScene 연결' 이 확인한다.
 * (화면은 HubScene 처럼 입력마다 refresh 로 다시 그린 행을 넘긴다)
 */
class HubBuyInput {
  lastBuyChangedAtMs: number | null = null;

  constructor(private readonly session: GameSession) {}

  /** 구매 입력 한 번 — 버린 입력은 null (알림 없음) */
  press(nowMs: number, shown: HubViewState, upgradeId: string): HubToast | null {
    if (!buyInputQuiet(this.lastBuyChangedAtMs, nowMs)) {
      this.lastBuyChangedAtMs = nowMs;
      return null;
    }
    const { purchase, toast } = buyFromShop(this.session, shown.upgrades, upgradeId);
    this.lastBuyChangedAtMs = purchase?.kind === 'changed' ? nowMs : null;
    return toast;
  }
}

describe('구매 취소 뒤 조용한 구간 — 취소 안내 직후의 빠른 다음 입력(더블클릭·연타)은 버리고, 멈췄다가 새로 누른 입력만 산다 (HUB_INPUT_GUARD.buyChangedQuietMs)', () => {
  const BUY_QUIET = HUB_INPUT_GUARD.buyChangedQuietMs;

  it('① 상황: 첫 입력 취소 → 다시 그린 화면(2단계·비용 16)에서 구간 안의 입력은 어느 줄이든 버리고 시각을 갱신(48·2단계·쓰기 0) — 마지막 입력 뒤 구간이 지난 새 입력 한 번에 32·3단계', () => {
    silenceWarn();
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    const input = new HubBuyInput(session);
    storage.failGet = false;

    const t0 = 10_000;
    expect(input.press(t0, shown, DEW)).toEqual(CHANGED_TOAST);
    expect(input.lastBuyChangedAtMs).toBe(t0);

    // handleBuy 뒤 refresh() 가 다시 그린 화면 — 최신 원본 2단계·비용 16 (이 행으로 누르면 조건이 같아 산다)
    const refreshed = hubView(session);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 2, nextCost: dewTea.costs[2], canBuy: true });

    // 더블클릭의 두 번째 클릭·키 연타 — 각 입력이 앞 입력에서 구간 안이라 줄과 상관없이 모두 버린다 (알림 없음)
    const mash: ReadonlyArray<readonly [number, string]> = [
      [t0 + 120, DEW],
      [t0 + 200, DEW],
      [t0 + 280, MIRROR],
      [t0 + 360, DEW],
      [t0 + 440, DEW],
      [t0 + 520, HYDRANGEA],
    ];
    expect(mash.map(([at, upgradeId]) => input.press(at, refreshed, upgradeId))).toEqual(mash.map(() => null));
    expect({
      ...econ(session, DEW),
      mirror: session.getUpgradeLevel(MIRROR),
      hydrangea: session.getUpgradeLevel(HYDRANGEA),
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
    }).toEqual({ wallet: 48, level: 2, mirror: 0, hydrangea: 0, writes: [], stored: originalText });

    // 마지막으로 버린 입력에서 구간이 다 지나기 전(1ms 모자람)의 입력도 버리고 시각을 갱신한다
    const early = t0 + 520 + BUY_QUIET - 1;
    expect(input.press(early, refreshed, DEW)).toBeNull();
    expect(input.lastBuyChangedAtMs).toBe(early);

    // 구간이 지난 뒤 새로 누른 입력은 다시 그린 조건으로 한 번에 산다
    const toast = input.press(early + BUY_QUIET, refreshed, DEW);
    const wallet = 48 - dewTea.costs[2];
    expect({ toast, ...econ(session, DEW), writes: storage.saveKeyWrites, last: input.lastBuyChangedAtMs }).toEqual({
      toast: boughtToast(DEW, 3),
      wallet,
      level: 3,
      writes: [saveText({ weather_shard: wallet, dew_tea: 3 })],
      last: null,
    });
  });

  it('직전 취소가 없으면 기다리지 않는다 — 정상 저장소(보유 30)에서 80ms 간격 연타도 입력마다 한 번 산다(Lv1·Lv2), 모자라진 뒤의 입력은 부족 알림 (성공·부족 알림은 구간을 만들지 않는다)', () => {
    const { storage, session } = openPage(backingWith(saveText({ weather_shard: 30 })));
    const input = new HubBuyInput(session);
    const t0 = 10_000;

    expect(input.press(t0, hubView(session), DEW)).toEqual(boughtToast(DEW, 1));
    expect(input.press(t0 + 80, hubView(session), DEW)).toEqual(boughtToast(DEW, 2));
    const wallet = 30 - dewTea.costs[0] - dewTea.costs[1];
    expect(input.press(t0 + 160, hubView(session), DEW)).toEqual(shortToast(dewTea.costs[2] - wallet));
    expect(input.press(t0 + 240, hubView(session), DEW)).toEqual(shortToast(dewTea.costs[2] - wallet));
    expect({ ...econ(session, DEW), last: input.lastBuyChangedAtMs, writes: storage.saveKeyWrites }).toEqual({
      wallet,
      level: 2,
      last: null,
      writes: [
        saveText({ weather_shard: 30 - dewTea.costs[0], dew_tea: 1 }),
        saveText({ weather_shard: wallet, dew_tea: 2 }),
      ],
    });
  });
});

describe('부족분은 판단에 쓴 최신 값으로 계산한다', () => {
  it('조건(0단계·비용 8·구매 불가)은 같고 잔액만 3 → 5 로 바뀌면 조건이 같아 평가되고, 부족분은 최신 잔액 기준 3개 (표시 잔액 기준 5개가 아니다)', () => {
    const backing = backingWith(saveText({ weather_shard: 3 }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const shownA = hubView(tabA.session);
    expect(shownA.currency).toBe(3);
    expect(rowOf(shownA, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: false });

    // 다른 탭이 잔액만 바꾼다 (3 → 5, 여전히 비용 8 에 못 미친다)
    tabB.session.save.addNumber(currencyId, 2);
    expect(backing.getItem(storageKey)).toBe(saveText({ weather_shard: 5 }));

    const toast = pressBuy(tabA.session, shownA, DEW);
    expect({ toast, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites }).toEqual({
      toast: shortToast(dewTea.costs[0] - 5),
      wallet: 5,
      level: 0,
      writes: [],
    });
  });
});

describe('잔액만 바뀐 경우(잔액은 구매 조건이 아님) — 다른 탭이 보유만 바꿨으면 입력 한 번에 사고 차감은 비용만큼, 구매 거래의 복구가 이번 세션의 임시 진행을 버렸으면 조건이 같아도 첫 입력은 취소', () => {
  it('다른 탭이 지갑을 늘림(10 → 20): 0단계·비용 8 조건이 같고 이 탭이 버린 진행도 없어 입력 한 번에 사고 20 − 8 = 12 (다른 탭이 늘린 몫을 되돌리지 않는다)', () => {
    const backing = backingWith(saveText({ weather_shard: 10 }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const shownA = hubView(tabA.session);
    expect(shownA.currency).toBe(10);
    expect(rowOf(shownA, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });

    tabB.session.save.addNumber(currencyId, 10);
    const toast = pressBuy(tabA.session, shownA, DEW);
    const wallet = 20 - dewTea.costs[0];
    expect({ toast, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites, discards: tabA.session.save.discardCount }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet,
      level: 1,
      writes: [saveText({ weather_shard: wallet, dew_tea: 1 })],
      discards: 0,
    });
  });

  it('구매 순간 복구로 임시 진행이 사라짐(표시 보유 8 → 원본 48, 둘 다 0단계·비용 8): 조건은 같아도 그 거래가 임시 진행을 버렸으므로 첫 입력은 사지 않고 안내(48·0단계·쓰기 0) — 다시 그린 화면의 새 입력 한 번에 40·1단계', () => {
    const warn = silenceWarn();
    const { storage, session, shown, originalText } = shopShownDuringReadFailure({ weather_shard: 48 });
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    const screen = redrawOnExternalChange(session, shown);

    storage.failGet = false;
    const first = buyFromShop(session, shown.upgrades, DEW);
    // 조건(0단계·구매할 단계 1·비용 8·구매 가능)은 같고 보유만 8 → 48 — 취소는 구매 거래의 복구가 임시 진행을 버렸기 때문이다
    const terms = { upgradeId: DEW, level: 0, nextLevel: 1, cost: dewTea.costs[0], canBuy: true };
    expect(first.purchase).toMatchObject({ kind: 'changed', shown: terms, latest: { ...terms, wallet: 48 } });
    expect({
      toast: first.toast,
      ...econ(session, DEW),
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
      discards: session.save.discardCount,
      discardWarnings: warningsWith(warn, DISCARD_WARNING),
      redraws: screen.redraws,
      flags: flagsOf(session.save),
    }).toEqual({
      toast: CHANGED_TOAST,
      wallet: 48,
      level: 0,
      writes: [],
      stored: originalText,
      discards: 1,
      discardWarnings: 1,
      redraws: 1,
      flags: PERSISTED,
    });

    // 다시 그린 화면(원본: 보유 48·0단계·비용 8)을 보고 새로 누른 입력 한 번에 산다 — 차감은 비용만큼
    const refreshed = hubView(session);
    expect(refreshed.currency).toBe(48);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    const second = pressBuy(session, refreshed, DEW);
    const wallet = 48 - dewTea.costs[0];
    expect({ toast: second, ...econ(session, DEW), writes: storage.saveKeyWrites, discards: session.save.discardCount }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet,
      level: 1,
      writes: [saveText({ weather_shard: wallet, dew_tea: 1 })],
      discards: 1,
    });
  });

  it('원본 3·임시 4(둘 다 0단계·비용 8·구매 불가 — 조건이 같다): 첫 입력은 부족 알림이 아니라 취소 안내(3·0단계·쓰기 0) — 다시 그린 화면의 새 입력에 최신 보유 기준 「5개 부족」', () => {
    silenceWarn();
    const { storage, session, originalText } = enterDuringReadFailure({ weather_shard: 3 });
    expect(defeatAndReturn(session, 1)).toBe(4);
    const shown = hubView(session);
    expect(shown.currency).toBe(4);
    expect(rowOf(shown, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: false });

    storage.failGet = false;
    const first = buyFromShop(session, shown.upgrades, DEW);
    const terms = { upgradeId: DEW, level: 0, nextLevel: 1, cost: dewTea.costs[0], canBuy: false };
    expect(first.purchase).toMatchObject({ kind: 'changed', shown: terms, latest: { ...terms, wallet: 3 } });
    expect({
      toast: first.toast,
      ...econ(session, DEW),
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
      discards: session.save.discardCount,
    }).toEqual({ toast: CHANGED_TOAST, wallet: 3, level: 0, writes: [], stored: originalText, discards: 1 });

    const refreshed = hubView(session);
    expect(refreshed.currency).toBe(3);
    expect(pressBuy(session, refreshed, DEW)).toEqual(shortToast(dewTea.costs[0] - 3));
    expect({ ...econ(session, DEW), writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({
      wallet: 3,
      level: 0,
      writes: [],
      stored: originalText,
    });
  });

  it('메모리에서 산 다른 강화가 복구로 되돌아감(원본 보유 8): 읽기 실패 중 물거울 닦기를 메모리에서 사고(Lv1) 다시 정산한 뒤, 원본과 조건이 같은 이슬차 우리기(0단계·비용 8)를 누르면 첫 입력은 취소 — 다시 그린 화면은 물거울 Lv0·보유 8, 새 입력 한 번에 이슬차 Lv1·보유 0', () => {
    silenceWarn();
    const { storage, session, originalText } = enterDuringReadFailure({ weather_shard: 8 });
    const firstGrant = defeatAndReturn(session, 2);
    // 읽기 실패 지속 — 물거울 닦기는 메모리에서만 산다 (원본에 쓰지 않는다)
    expect(pressBuy(session, hubView(session), MIRROR)).toEqual(boughtToast(MIRROR, 1));
    const secondGrant = defeatAndReturn(session, 2);
    const shown = hubView(session);
    expect({ currency: shown.currency, dew: rowOf(shown, DEW), mirror: rowOf(shown, MIRROR).level }).toMatchObject({
      currency: firstGrant - mirrorPolish.costs[0] + secondGrant,
      dew: { level: 0, nextCost: dewTea.costs[0], canBuy: true },
      mirror: 1,
    });
    expect(shown.currency).toBe(8);
    expect(storage.saveKeyWrites).toEqual([]);
    const screen = redrawOnExternalChange(session, shown);

    storage.failGet = false;
    const first = pressBuy(session, shown, DEW);
    // 원본(보유 8·강화 0)의 이슬차 조건은 표시와 같지만, 그 거래가 메모리 진행(정산 두 번·물거울 Lv1)을 버렸다 — 사지 않는다
    expect({
      toast: first,
      ...econ(session, DEW),
      mirror: session.getUpgradeLevel(MIRROR),
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
      discards: session.save.discardCount,
      redraws: screen.redraws,
    }).toEqual({ toast: CHANGED_TOAST, wallet: 8, level: 0, mirror: 0, writes: [], stored: originalText, discards: 1, redraws: 1 });

    // 다시 그린 화면이 물거울이 Lv0 으로 돌아간 것을 먼저 보여 주고, 새 입력 한 번에 이슬차를 산다 (구매와 되돌아감이 한 입력에 섞이지 않는다)
    expect({ currency: screen.current.currency, dew: rowOf(screen.current, DEW), mirror: rowOf(screen.current, MIRROR).level }).toMatchObject({
      currency: 8,
      dew: { level: 0, nextCost: dewTea.costs[0], canBuy: true },
      mirror: 0,
    });
    const second = pressBuy(session, screen.current, DEW);
    const wallet = 8 - dewTea.costs[0];
    expect({ toast: second, ...econ(session, DEW), mirror: session.getUpgradeLevel(MIRROR), writes: storage.saveKeyWrites }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet,
      level: 1,
      mirror: 0,
      writes: [saveText({ weather_shard: wallet, dew_tea: 1 })],
    });
  });
});

describe('구매 가능 여부가 뒤집히면 조건이 바뀐 것 — 양방향 모두 첫 입력은 취소, 새 입력은 최신 조건으로', () => {
  it('표시는 구매 불가(잔액 3)인데 최신은 구매 가능(다른 탭이 +10 → 13): 첫 입력은 사지 않고 안내(성공 알림 아님) → 새 입력 한 번에 산다', () => {
    const backing = backingWith(saveText({ weather_shard: 3 }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const shownA = hubView(tabA.session);
    expect(rowOf(shownA, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: false });

    tabB.session.save.addNumber(currencyId, 10);
    const first = pressBuy(tabA.session, shownA, DEW);
    expect({ toast: first, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites }).toEqual({
      toast: CHANGED_TOAST,
      wallet: 13,
      level: 0,
      writes: [],
    });

    const refreshed = hubView(tabA.session);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });
    const second = pressBuy(tabA.session, refreshed, DEW);
    const wallet = 13 - dewTea.costs[0];
    expect({ toast: second, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites }).toEqual({
      toast: boughtToast(DEW, 1),
      wallet,
      level: 1,
      writes: [saveText({ weather_shard: wallet, dew_tea: 1 })],
    });
  });

  it('표시는 구매 가능(잔액 10)인데 최신은 부족(다른 탭이 물거울 닦기를 사서 2): 첫 입력은 부족 알림이 아니라 취소 안내 → 새 입력에 최신 부족분 6개', () => {
    const backing = backingWith(saveText({ weather_shard: 10 }));
    const tabA = openPage(backing);
    const tabB = openPage(backing);
    const shownA = hubView(tabA.session);
    expect(rowOf(shownA, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: true });

    expect(pressBuy(tabB.session, hubView(tabB.session), MIRROR)).toEqual(boughtToast(MIRROR, 1));
    const latestWallet = 10 - mirrorPolish.costs[0];
    const textB = saveText({ weather_shard: latestWallet, mirror_polish: 1 });
    expect(backing.getItem(storageKey)).toBe(textB);

    const first = pressBuy(tabA.session, shownA, DEW);
    expect({ toast: first, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites }).toEqual({
      toast: CHANGED_TOAST,
      wallet: latestWallet,
      level: 0,
      writes: [],
    });

    const refreshed = hubView(tabA.session);
    expect(rowOf(refreshed, DEW)).toMatchObject({ level: 0, nextCost: dewTea.costs[0], canBuy: false });
    const second = pressBuy(tabA.session, refreshed, DEW);
    expect({ toast: second, ...econ(tabA.session, DEW), writes: tabA.storage.saveKeyWrites, stored: backing.getItem(storageKey) }).toEqual({
      toast: shortToast(dewTea.costs[0] - latestWallet),
      wallet: latestWallet,
      level: 0,
      writes: [],
      stored: textB,
    });
  });
});

describe('내부 구매 API 의미 유지 — 화면 조건을 받지 않는 session.buyUpgrade 는 최신 조건으로 바로 산다', () => {
  it('① 과 같은 복구 상황에서 session.buyUpgrade(이슬차)는 확인 없이 최신 원본의 2→3단계를 16 에 산다 (수정 전과 같은 내부 구매 의미)', () => {
    silenceWarn();
    const { storage, session } = shopShownDuringReadFailure({ weather_shard: 48, dew_tea: 2 });
    storage.failGet = false;
    const cost = dewTea.costs[2];
    expect(session.buyUpgrade(DEW)).toEqual({ ok: true, upgradeId: DEW, newLevel: 3, cost, walletAfter: 48 - cost });
    expect({ ...econ(session, DEW), writes: storage.saveKeyWrites }).toEqual({
      wallet: 48 - cost,
      level: 3,
      writes: [saveText({ weather_shard: 48 - cost, dew_tea: 3 })],
    });
  });
});
