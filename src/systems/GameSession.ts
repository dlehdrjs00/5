/**
 * 게임 세션 — 허브(물거울 찻집)와 던전 사이의 진행 상태를 잇는 싱글톤.
 *
 * - 캐릭터 선택 (hub)
 *   · 기본 선택은 저장소 최신 원문을 먼저 확인한 뒤 정한다(applyDefaultSelection — 다른 탭의 변경·읽기 복구로 원본을 다시 읽었으면
 *     그 원본의 직전 지킴이를 따른다. 첫 읽기만 실패한 세션이 임시 기본값으로 선택을 정하지 않게).
 *   · firstSelection = 'playerChoice': 첫 방문(직전 지킴이 기록 없음)에는 기본 선택이 없다(null).
 *   · nextDefault = 'previousKeeper': 이후 기본 선택은 직전 런의 찻집 지킴이.
 *   · allowReselect: 기본 선택이 있어도 다른 캐릭터로 바꿀 수 있다.
 *   · keeper = 'unselectedCharacter' (partySize 1): 선택되지 않은 첫 번째 선택 가능 캐릭터가 찻집 지킴이.
 * - 출격(startRun): 시드 결정 → (정산 대기 결과가 남아 있으면 먼저 정산) + lastKeeperId 저장 → 원본 데이터의 깊은 복사본에
 *   업그레이드 적용(buildRunData). HP/방어막/MP 풀 회복은 시뮬레이션 생성자가 이 사본의 최대치로 수행한다(applyBeforeRefill).
 * - 귀환(finishRun → consumePendingReturn): grantAt = 'returnOnce'.
 *   · finishRun 은 런 결과를 저장의 hub.pendingReturn 에 즉시 기록한다 — 결과 화면에서 새로고침하거나 탭을 닫아도 남는다
 *     (저장소를 읽고 쓸 수 있을 때. 저장할 수 없으면(canPersist = false) 결과 화면이 기존 저장 경고를 띄운다 — DungeonScene).
 *   · 정산 대기 결과는 저장(SaveManager 스냅샷)에만 둔다. 그래서 새 세션(새로고침)은 생성 시 저장의 결과를 그대로 이어받고,
 *     다른 탭과도 같은 결과를 공유한다.
 *   · consumePendingReturn 은 저장소 최신 상태에서 지갑 증가와 hub.pendingReturn 비우기를 한 번의 저장 쓰기로 처리한다.
 *     먼저 정산한 쪽만 지급하므로 중복 지급도 유실도 없다.
 *   · 저장소 읽기가 실패하는 동안(SaveManager.lastReadFailed)의 정산·기록은 이번 세션의 메모리에만 반영된다. 읽기가 복구되면
 *     SaveManager 의 원본 우선 규칙에 따라 그 자리에서 이어 쓰이거나(원본이 기준 원문과 같을 때, 또는 첫 읽기 실패 세션의 원본이
 *     '저장 없음'일 때) 버려진다. 버려지면 원본에 남은 정산 대기 결과가 다음 입장·출격에서 1회 정산되므로 이중 지급은 없다
 *     (읽기 실패 중에 끝낸 런의 결과는 이때 사라질 수 있다. 읽기가 끝내 돌아오지 않은 채 새로고침해도 사라진다).
 *   · 저장의 결과는 SaveManager 가 형태를, GameSession 이 현재 데이터 기준 유효성(outcome·캐릭터 id)을 확인한다.
 *     데이터와 맞지 않는 결과는 정산하지 않고 버린다(경고).
 *   · 던전 도중(런 종료 전)에 새로고침하면 그 런은 기록되지 않는다 (runEnded 뒤에야 finishRun 을 부른다).
 * - loot.discardEquippedLootOnReturn: 루팅 무기는 런 사본/시뮬레이션 상태에만 존재하므로,
 *   런이 끝나 그 사본을 버리는 것으로 자동 초기화된다(세션·저장에는 루팅 무기를 남기지 않는다).
 */
import type { GameData, ReturnOutcome } from '../types/gameData';
import { makeRandomSeed } from '../core/Rng';
import { DataError, DataManager } from './DataManager';
import { DialogueManager } from './DialogueManager';
import {
  computeReturnGrant,
  getCurrencyId,
  getUpgradeLevel,
  getUpgradeLevels,
  isReturnOutcome,
  tryBuyShownUpgrade,
  tryBuyUpgrade,
} from './Economy';
import type { BuyResult, PurchaseTerms, ShownPurchaseResult } from './Economy';
import { SaveManager, saveKeyFor } from './SaveManager';
import type { SaveData, SavedRunResult } from './SaveManager';
import { buildRunData } from './UpgradeApplier';

export interface RunLaunchInfo {
  characterId: string;
  keeperId: string | null;
  seed: number;
  /** 업그레이드가 적용된 런 전용 데이터 사본 (RunSimulationOptions.data) */
  runData: GameData;
}

export interface RunResult {
  outcome: ReturnOutcome;
  characterId: string;
  keeperId: string | null;
  shardsEarned: number;
  roomsCleared: number;
  roomsTotal: number;
}

export interface ReturnSummary {
  result: RunResult;
  /** 이번 귀환으로 지갑에 들어간 통화 */
  granted: number;
  walletAfter: number;
}

/** 저장 스냅샷의 정산 대기 결과를 정산한 계산 (아직 저장하지 않은 상태) */
interface Settlement {
  /** 지갑에 반영할 정산 결과 (데이터와 맞지 않아 버리는 결과면 null) */
  summary: ReturnSummary | null;
  /** 정산으로 바뀌는 economy 값 (버리는 결과면 빈 객체) */
  economy: Record<string, number>;
}

function normalizeSeed(seed: number): number {
  if (typeof seed !== 'number' || !Number.isFinite(seed)) {
    throw new RangeError(`[GameSession] 시드는 유한한 숫자여야 합니다 (받은 값: ${String(seed)})`);
  }
  // Rng 는 시드를 uint32 로 쓰므로 같은 값으로 정규화해 기록한다 (재현성)
  return seed >>> 0;
}

/** 런 결과의 수량 값 → 0 이상 안전 정수 (소수는 내림, 음수·비정상·안전 정수 초과는 0) */
function sanitizeCount(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  const count = Math.floor(value);
  return Number.isSafeInteger(count) ? count : 0;
}

export class GameSession {
  private static instance: GameSession | null = null;

  /** 번들 데이터 + 기본 저장소(localStorage, 불가 시 메모리)로 만든 싱글톤 */
  static get(): GameSession {
    if (GameSession.instance === null) {
      const dataManager = DataManager.get();
      const data = dataManager.data;
      const save = new SaveManager({
        saveDefault: data.hub.economy.saveDefault,
        storageKey: saveKeyFor(data.meta.id),
      });
      GameSession.instance = new GameSession(dataManager, save);
    }
    return GameSession.instance;
  }

  /** 테스트에서 싱글톤을 버린다 (저장 관리자의 이벤트 구독도 해제. 다음 get() 이 새로 만든다) */
  static resetInstanceForTests(): void {
    GameSession.instance?.save.dispose();
    GameSession.instance = null;
  }

  readonly dataManager: DataManager;
  readonly save: SaveManager;
  readonly dialogue: DialogueManager;

  private selectedId: string | null = null;
  private launched: RunLaunchInfo | null = null;

  /** 저장의 정산 대기 결과(hub.pendingReturn)는 따로 복사하지 않고 save 스냅샷에서 그대로 이어받는다 */
  constructor(dataManager: DataManager, save: SaveManager) {
    this.dataManager = dataManager;
    this.save = save;
    this.dialogue = new DialogueManager(dataManager.data, save);
  }

  get data(): Readonly<GameData> {
    return this.dataManager.data;
  }

  get selectedCharacterId(): string | null {
    return this.selectedId;
  }

  /** 현재 선택 기준 찻집 지킴이 */
  get keeperId(): string | null {
    return this.keeperFor(this.selectedId);
  }

  /** 가장 최근 startRun 결과 (finishRun/resetSave 후 null) */
  get activeRun(): RunLaunchInfo | null {
    return this.launched;
  }

  /** 기본 선택: 직전 지킴이(nextDefault = previousKeeper). 기록이 없으면 null(firstSelection = playerChoice) */
  computeDefaultSelection(): string | null {
    const hub = this.data.hub;
    const lastKeeper = this.save.data.hub.lastKeeperId;
    if (lastKeeper === null || !hub.selectableIds.includes(lastKeeper)) {
      switch (hub.firstSelection) {
        case 'playerChoice':
          return null;
        default: {
          const unknownRule: never = hub.firstSelection;
          throw new DataError(`[GameSession] 지원하지 않는 hub.firstSelection: ${String(unknownRule)}`);
        }
      }
    }
    switch (hub.nextDefault) {
      case 'previousKeeper':
        return lastKeeper;
      default: {
        const unknownRule: never = hub.nextDefault;
        throw new DataError(`[GameSession] 지원하지 않는 hub.nextDefault: ${String(unknownRule)}`);
      }
    }
  }

  /**
   * 기본 선택을 현재 선택으로 설정하고 반환한다 (null 이면 선택 해제 상태).
   * 저장소 최신 원문을 먼저 확인한다(change 없는 transact — 원본이 기준 원문과 같으면 보류했던 변경만 이어 쓴다) — 다른 탭의 변경이나
   * 읽기 복구로 원본을 다시 읽었으면 그 원본의 직전 지킴이로 정한다. 읽기가 실패하면 이번 세션의 스냅샷으로 정한다.
   * 원본을 다시 읽은 transact 가 끝날 때 나가는 알림(onExternalChange)의 구독자도 새 기본 선택을 보도록 레시피 안에서 대입한다.
   */
  applyDefaultSelection(): string | null {
    return this.save.transact(() => {
      this.selectedId = this.computeDefaultSelection();
      return { value: this.selectedId };
    });
  }

  /** 선택된 캐릭터 기준의 찻집 지킴이 (선택이 없거나 선택 불가 캐릭터면 null) */
  keeperFor(selectedId: string | null): string | null {
    const hub = this.data.hub;
    if (selectedId === null || !hub.selectableIds.includes(selectedId)) return null;
    switch (hub.keeper) {
      case 'unselectedCharacter':
        return hub.selectableIds.find((id) => id !== selectedId) ?? null;
      default: {
        const unknownRule: never = hub.keeper;
        throw new DataError(`[GameSession] 지원하지 않는 hub.keeper: ${String(unknownRule)}`);
      }
    }
  }

  /** 출격 캐릭터를 선택한다 (selectableIds 검증, allowReselect, lastSelectedId 저장) */
  selectCharacter(id: string): void {
    const hub = this.data.hub;
    if (!hub.selectableIds.includes(id)) {
      throw new DataError(`[GameSession] 선택할 수 없는 캐릭터입니다: "${id}"`);
    }
    if (!hub.allowReselect && this.selectedId !== null && this.selectedId !== id) {
      throw new Error(`[GameSession] 재선택이 허용되지 않습니다 (현재 선택: "${this.selectedId}")`);
    }
    this.selectedId = id;
    this.save.updateHub({ lastSelectedId: id });
  }

  /** 지갑 잔액 (날씨의 조각) */
  getCurrency(): number {
    return this.save.getNumber(getCurrencyId(this.data));
  }

  /** 업그레이드 현재 레벨 (알 수 없는 id 면 DataError) */
  getUpgradeLevel(id: string): number {
    return getUpgradeLevel(this.data, this.save, this.dataManager.getUpgrade(id));
  }

  /** 모든 업그레이드의 현재 레벨 */
  getUpgradeLevels(): Record<string, number> {
    return getUpgradeLevels(this.data, this.save);
  }

  /**
   * 업그레이드를 최신 조건으로 바로 산다 (Economy.tryBuyUpgrade — 화면에 보인 조건을 받지 않는 내부 구매).
   * 상점 화면의 구매 입력은 buyShownUpgrade 를 쓴다.
   */
  buyUpgrade(id: string): BuyResult {
    return tryBuyUpgrade(this.data, this.save, id);
  }

  /**
   * 상점 화면에 보인 구매 조건(shown)으로 산다 (HubScene 의 구매 입력 — hubViewModel.buyFromShop).
   * 같은 저장 거래 안에서 최신 원본을 반영한 조건과 비교해 같으면 buyUpgrade 와 똑같이 산다. 조건이 다르거나, 그 거래의 원본 확인이
   * 기록하지 못한 이 세션의 진행을 버렸으면 사지 않는다('changed' — 이 구매의 차감·단계 상승은 쓰지 않는다. 같은 거래의 원본 확인 —
   * 5a·5a' 이어 쓰기, 5b 버림 — 은 transact 규칙대로 일어난다). Economy.tryBuyShownUpgrade — 재시도하지 않는다.
   */
  buyShownUpgrade(shown: Readonly<PurchaseTerms>): ShownPurchaseResult {
    return tryBuyShownUpgrade(this.data, this.save, shown);
  }

  /** 현재 업그레이드를 적용한 런 데이터 미리보기 (허브 스탯 표시용, 매번 새 사본) */
  previewRunData(): GameData {
    return buildRunData(this.data, this.getUpgradeLevels());
  }

  /** 출격한다. 선택이 없으면 예외. seed 생략 시 무작위 시드 */
  startRun(seed?: number): RunLaunchInfo {
    const characterId = this.selectedId;
    if (characterId === null) throw new Error('[GameSession] 출격할 캐릭터가 선택되지 않았습니다.');
    const runSeed = normalizeSeed(seed ?? makeRandomSeed());
    const keeperId = this.keeperFor(characterId);
    // 정산되지 않은 귀환 결과가 남아 있으면 보상을 잃지 않도록 지킴이 기록과 같은 저장 쓰기에서 먼저 정산한다
    this.save.transact((current) => {
      const settlement = this.settle(current);
      return {
        value: undefined,
        change: {
          economy: settlement?.economy,
          hub:
            settlement === null
              ? { lastKeeperId: keeperId, lastSelectedId: characterId }
              : { lastKeeperId: keeperId, lastSelectedId: characterId, pendingReturn: null },
        },
      };
    });
    const info: RunLaunchInfo = {
      characterId,
      keeperId,
      seed: runSeed,
      runData: buildRunData(this.data, this.getUpgradeLevels()),
    };
    this.launched = info;
    return info;
  }

  /**
   * 런 결과를 정산 대기 상태로 보류하고 저장(hub.pendingReturn)에 즉시 기록한다 (새로고침·탭 닫기에도 남는다).
   * 이전 정산 대기 결과가 남아 있으면 같은 저장 쓰기에서 먼저 정산한다 (보상을 잃지 않는다).
   * outcome 이 귀환 결과 값이 아니거나 캐릭터·지킴이 id 가 데이터에 없으면 DataError 이며 아무것도 기록하지 않는다.
   */
  finishRun(result: RunResult): void {
    const record = this.recordOf(result);
    this.save.transact((current) => {
      const settlement = this.settle(current);
      return { value: undefined, change: { economy: settlement?.economy, hub: { pendingReturn: record } } };
    });
    this.launched = null;
  }

  /** 정산을 기다리는 런 결과가 있는가 (현재 데이터와 맞지 않는 저장 결과는 없는 것으로 본다) */
  get hasPendingReturn(): boolean {
    return this.peekPendingReturn() !== null;
  }

  /** 정산을 기다리는 런 결과 (정산하지 않고 확인만, 사본) */
  peekPendingReturn(): RunResult | null {
    const stored = this.save.data.hub.pendingReturn;
    return stored === null ? null : this.restoreRunResult(stored);
  }

  /**
   * 정산을 기다리는 런 결과를 1회만 정산한다 (grantAt = returnOnce). 정산할 결과가 없으면 null.
   * 저장소 최신 상태에서 지갑 증가와 hub.pendingReturn 비우기를 한 번의 저장 쓰기로 처리한다
   * (다른 탭이나 이전 세션이 이미 정산했으면 null — 중복 지급 없음).
   */
  consumePendingReturn(): ReturnSummary | null {
    return this.save.transact((current) => {
      const settlement = this.settle(current);
      if (settlement === null) return { value: null };
      return { value: settlement.summary, change: { economy: settlement.economy, hub: { pendingReturn: null } } };
    });
  }

  /** 저장을 초기화하고 선택·정산 대기 결과(저장)·진행 중 런 정보를 모두 비운다 */
  resetSave(): void {
    this.save.reset();
    this.selectedId = null;
    this.launched = null;
  }

  // -------------------------------------------------------------------------
  // 정산 대기 결과
  // -------------------------------------------------------------------------

  /** finishRun 인자를 검증해 저장할 형태로 만든다 (수량은 0 이상 안전 정수로 정규화) */
  private recordOf(result: RunResult): SavedRunResult {
    if (!isReturnOutcome(result.outcome)) {
      throw new DataError(`[GameSession] 알 수 없는 귀환 결과입니다: ${String(result.outcome)}`);
    }
    for (const id of [result.characterId, result.keeperId]) {
      if (id !== null && this.dataManager.findCharacter(id) === undefined) {
        throw new DataError(`[GameSession] 런 결과의 캐릭터 id 가 데이터에 없습니다: "${String(id)}"`);
      }
    }
    return {
      outcome: result.outcome,
      characterId: result.characterId,
      keeperId: result.keeperId,
      shardsEarned: sanitizeCount(result.shardsEarned),
      roomsCleared: sanitizeCount(result.roomsCleared),
      roomsTotal: sanitizeCount(result.roomsTotal),
    };
  }

  /** 저장된 결과를 현재 데이터 기준으로 검증해 RunResult 로 되살린다 (맞지 않으면 null) */
  private restoreRunResult(stored: Readonly<SavedRunResult>): RunResult | null {
    const { outcome, characterId, keeperId } = stored;
    if (!isReturnOutcome(outcome)) return null;
    if (this.dataManager.findCharacter(characterId) === undefined) return null;
    if (keeperId !== null && this.dataManager.findCharacter(keeperId) === undefined) return null;
    return {
      outcome,
      characterId,
      keeperId,
      shardsEarned: stored.shardsEarned,
      roomsCleared: stored.roomsCleared,
      roomsTotal: stored.roomsTotal,
    };
  }

  /** 스냅샷에 정산 대기 결과가 있으면 정산을 계산한다 (저장하지 않는다). 결과가 없으면 null */
  private settle(current: Readonly<SaveData>): Settlement | null {
    const stored = current.hub.pendingReturn;
    if (stored === null) return null;
    const result = this.restoreRunResult(stored);
    if (result === null) {
      console.warn('[GameSession] 저장된 귀환 결과가 현재 데이터와 맞지 않아 정산하지 않고 버립니다.', stored);
      return { summary: null, economy: {} };
    }
    const currencyId = getCurrencyId(this.data);
    const wallet = Object.hasOwn(current.economy, currencyId) ? current.economy[currencyId] : this.save.getNumber(currencyId);
    // 저장 값 규칙(0 이상 안전 정수)을 넘지 않도록, 지갑이 상한에 닿으면 넘치는 만큼은 지급하지 않는다
    const granted = Math.min(computeReturnGrant(this.data, result.shardsEarned, result.outcome), Number.MAX_SAFE_INTEGER - wallet);
    const walletAfter = wallet + granted;
    return { summary: { result, granted, walletAfter }, economy: { [currencyId]: walletAfter } };
  }
}
