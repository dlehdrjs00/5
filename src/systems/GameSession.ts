/**
 * 게임 세션 — 허브(물거울 찻집)와 던전 사이의 진행 상태를 잇는 싱글톤.
 *
 * - 캐릭터 선택 (hub)
 *   · firstSelection = 'playerChoice': 첫 방문(직전 지킴이 기록 없음)에는 기본 선택이 없다(null).
 *   · nextDefault = 'previousKeeper': 이후 기본 선택은 직전 런의 찻집 지킴이.
 *   · allowReselect: 기본 선택이 있어도 다른 캐릭터로 바꿀 수 있다.
 *   · keeper = 'unselectedCharacter' (partySize 1): 선택되지 않은 첫 번째 선택 가능 캐릭터가 찻집 지킴이.
 * - 출격(startRun): 시드 결정 → lastKeeperId 저장 → 원본 데이터의 깊은 복사본에 업그레이드 적용(buildRunData).
 *   HP/방어막/MP 풀 회복은 시뮬레이션 생성자가 이 사본의 최대치로 수행한다(applyBeforeRefill).
 * - 귀환(finishRun → consumePendingReturn): grantAt = 'returnOnce' — 결과를 메모리에 보류했다가 허브에서 1회만 정산한다.
 * - loot.discardEquippedLootOnReturn: 루팅 무기는 런 사본/시뮬레이션 상태에만 존재하므로,
 *   런이 끝나 그 사본을 버리는 것으로 자동 초기화된다(세션·저장에는 루팅 무기를 남기지 않는다).
 */
import type { GameData, ReturnOutcome } from '../types/gameData';
import { makeRandomSeed } from '../core/Rng';
import { DataError, DataManager } from './DataManager';
import { DialogueManager } from './DialogueManager';
import { computeReturnGrant, getCurrencyId, getUpgradeLevel, getUpgradeLevels, tryBuyUpgrade } from './Economy';
import type { BuyResult } from './Economy';
import { SaveManager, saveKeyFor } from './SaveManager';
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

function normalizeSeed(seed: number): number {
  if (typeof seed !== 'number' || !Number.isFinite(seed)) {
    throw new RangeError(`[GameSession] 시드는 유한한 숫자여야 합니다 (받은 값: ${String(seed)})`);
  }
  // Rng 는 시드를 uint32 로 쓰므로 같은 값으로 정규화해 기록한다 (재현성)
  return seed >>> 0;
}

function sanitizeCount(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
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

  /** 테스트에서 싱글톤을 버린다 (다음 get() 이 새로 만든다) */
  static resetInstanceForTests(): void {
    GameSession.instance = null;
  }

  readonly dataManager: DataManager;
  readonly save: SaveManager;
  readonly dialogue: DialogueManager;

  private selectedId: string | null = null;
  private pending: RunResult | null = null;
  private launched: RunLaunchInfo | null = null;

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

  /** 기본 선택을 현재 선택으로 설정하고 반환한다 (null 이면 선택 해제 상태) */
  applyDefaultSelection(): string | null {
    this.selectedId = this.computeDefaultSelection();
    return this.selectedId;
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

  buyUpgrade(id: string): BuyResult {
    return tryBuyUpgrade(this.data, this.save, id);
  }

  /** 현재 업그레이드를 적용한 런 데이터 미리보기 (허브 스탯 표시용, 매번 새 사본) */
  previewRunData(): GameData {
    return buildRunData(this.data, this.getUpgradeLevels());
  }

  /** 출격한다. 선택이 없으면 예외. seed 생략 시 무작위 시드 */
  startRun(seed?: number): RunLaunchInfo {
    const characterId = this.selectedId;
    if (characterId === null) throw new Error('[GameSession] 출격할 캐릭터가 선택되지 않았습니다.');
    // 정산되지 않은 귀환 결과가 남아 있으면 보상을 잃지 않도록 먼저 정산한다
    if (this.pending !== null) this.consumePendingReturn();

    const runSeed = normalizeSeed(seed ?? makeRandomSeed());
    const keeperId = this.keeperFor(characterId);
    this.save.updateHub({ lastKeeperId: keeperId, lastSelectedId: characterId });
    const info: RunLaunchInfo = {
      characterId,
      keeperId,
      seed: runSeed,
      runData: buildRunData(this.data, this.getUpgradeLevels()),
    };
    this.launched = info;
    return info;
  }

  /** 런 결과를 정산 대기 상태로 보류한다 (메모리). 이전 보류분이 남아 있으면 먼저 정산한다 */
  finishRun(result: RunResult): void {
    if (this.pending !== null) this.consumePendingReturn();
    this.pending = {
      outcome: result.outcome,
      characterId: result.characterId,
      keeperId: result.keeperId,
      shardsEarned: sanitizeCount(result.shardsEarned),
      roomsCleared: sanitizeCount(result.roomsCleared),
      roomsTotal: sanitizeCount(result.roomsTotal),
    };
    this.launched = null;
  }

  get hasPendingReturn(): boolean {
    return this.pending !== null;
  }

  /** 보류 중인 런 결과 (정산하지 않고 확인만) */
  peekPendingReturn(): RunResult | null {
    return this.pending === null ? null : { ...this.pending };
  }

  /** 보류 중인 런 결과를 1회만 정산한다 (grantAt = returnOnce). 보류분이 없으면 null */
  consumePendingReturn(): ReturnSummary | null {
    const result = this.pending;
    if (result === null) return null;
    this.pending = null;
    const granted = computeReturnGrant(this.data, result.shardsEarned, result.outcome);
    const walletAfter = this.save.addNumber(getCurrencyId(this.data), granted);
    return { result, granted, walletAfter };
  }

  /** 저장을 초기화하고 선택·보류 결과·진행 중 런 정보를 모두 비운다 */
  resetSave(): void {
    this.save.reset();
    this.selectedId = null;
    this.pending = null;
    this.launched = null;
  }
}
