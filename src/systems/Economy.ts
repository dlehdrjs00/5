/**
 * 경제 규칙 (hub.economy) — 통화(날씨의 조각), 영구 강화 상점, 귀환 정산.
 *
 * - 통화 id = hub.economy.currency.id. 지갑과 업그레이드 레벨은 SaveManager.economy 에 계정 공용으로 저장된다.
 * - 상점(shop):
 *   · costIndex = 'currentLevel' → 다음 구매 비용 = costs[현재 레벨]
 *     (지갑은 0 이상 안전 정수만 저장되므로 비용도 0 이상 안전 정수여야 한다. 아니면 구매 불가 noCost)
 *   · levelStart = 저장 기본 레벨 (저장에 레벨 기록이 없을 때 사용)
 *   · rejectAtMaxLevel → 최대 레벨이면 구매 거부(maxLevel)
 *   · requireFunds → 잔액이 비용보다 적으면 구매 거부(insufficientFunds).
 *     false 이면 잔액이 부족해도 구매되며 지갑은 0 아래로 내려가지 않는다.
 *   · buyLevelsAtOnce → 1회 구매로 오르는 레벨 수 (maxLevel 로 클램프). 비용은 costIndex 규칙대로 1회분.
 *   · 구매는 저장소 최신 상태로 평가하고 같은 저장 쓰기로 반영한다 (다른 탭이 바꾼 지갑을 되돌리지 않는다).
 * - 정산(grantAt = 'returnOnce'): 런에서 얻은 조각 × 보존율(clear → clearRetention, defeat → deathRetention)을 내림.
 */
import type { GameData, ReturnOutcome, UpgradeDef } from '../types/gameData';
import type { SaveManager } from './SaveManager';
import { clampUpgradeLevel } from './UpgradeApplier';

/** 귀환 결과 값 집합 (Record 키 완전성으로 ReturnOutcome 의 모든 값을 담도록 컴파일 타임에 강제한다) */
const RETURN_OUTCOMES: Readonly<Record<ReturnOutcome, true>> = { clear: true, defeat: true };

export type BuyFailReason = 'unknownUpgrade' | 'maxLevel' | 'insufficientFunds' | 'noCost';

export type BuyResult =
  | { ok: true; upgradeId: string; newLevel: number; cost: number; walletAfter: number }
  | { ok: false; upgradeId: string; reason: BuyFailReason };

/** 부동소수 곱셈 오차(예: 0.29 × 100 = 28.999…) 로 내림이 1 작아지는 것을 막는 보정값 */
const FLOOR_EPSILON = 1e-9;

/** 통화 id (hub.economy.currency.id) */
export function getCurrencyId(data: Readonly<GameData>): string {
  return data.hub.economy.currency.id;
}

/** 현재 지갑 잔액 */
export function getWallet(data: Readonly<GameData>, save: SaveManager): number {
  return save.getNumber(getCurrencyId(data));
}

/** 업그레이드 정의 조회 (없으면 undefined) */
export function findUpgradeDef(data: Readonly<GameData>, upgradeId: string): UpgradeDef | undefined {
  return data.upgrades.find((upgrade) => upgrade.id === upgradeId);
}

/** 저장된 업그레이드 레벨 (기록이 없으면 shop.levelStart). 0..maxLevel 정수로 클램프한다 */
export function getUpgradeLevel(data: Readonly<GameData>, save: SaveManager, upgrade: UpgradeDef): number {
  const economy = save.data.economy;
  const stored = Object.hasOwn(economy, upgrade.id) ? economy[upgrade.id] : data.hub.economy.shop.levelStart;
  return clampUpgradeLevel(upgrade, stored);
}

/** 모든 업그레이드의 현재 레벨 (buildRunData 입력용) */
export function getUpgradeLevels(data: Readonly<GameData>, save: SaveManager): Record<string, number> {
  const levels: Record<string, number> = {};
  for (const upgrade of data.upgrades) levels[upgrade.id] = getUpgradeLevel(data, save, upgrade);
  return levels;
}

/**
 * 다음 구매 비용. 최대 레벨이면 null.
 * costIndex = 'currentLevel' → costs[level]. 해당 비용이 정의되어 있지 않거나 0 이상 안전 정수가 아니면 null
 * (소수 비용으로 지갑에 소수가 생기지 않게 한다 — 저장 값 규칙과 같다).
 */
export function getNextUpgradeCost(upgrade: UpgradeDef, level: number): number | null {
  const current = clampUpgradeLevel(upgrade, level);
  if (current >= upgrade.maxLevel) return null;
  const cost = upgrade.costs[current];
  return typeof cost === 'number' && Number.isSafeInteger(cost) && cost >= 0 ? cost : null;
}

/** 구매 가능 여부와 결과를 저장을 바꾸지 않고 계산한다 (UI 의 canBuy 표시용) */
export function evaluatePurchase(data: Readonly<GameData>, save: SaveManager, upgradeId: string): BuyResult {
  const upgrade = findUpgradeDef(data, upgradeId);
  if (upgrade === undefined) return { ok: false, upgradeId, reason: 'unknownUpgrade' };

  const shop = data.hub.economy.shop;
  const level = getUpgradeLevel(data, save, upgrade);
  if (shop.rejectAtMaxLevel && level >= upgrade.maxLevel) return { ok: false, upgradeId, reason: 'maxLevel' };

  const cost = getNextUpgradeCost(upgrade, level);
  if (cost === null) return { ok: false, upgradeId, reason: 'noCost' };

  const wallet = getWallet(data, save);
  if (shop.requireFunds && wallet < cost) return { ok: false, upgradeId, reason: 'insufficientFunds' };

  const step = Math.max(1, Math.floor(shop.buyLevelsAtOnce));
  const newLevel = Math.min(upgrade.maxLevel, level + step);
  const walletAfter = Math.max(0, wallet - cost);
  return { ok: true, upgradeId, newLevel, cost, walletAfter };
}

/**
 * 업그레이드를 구매한다. 저장소 최신 상태(다른 탭의 정산·구매 포함)로 평가하고,
 * 성공하면 잔액 차감과 레벨 상승을 한 번의 저장 쓰기로 반영한다.
 */
export function tryBuyUpgrade(data: Readonly<GameData>, save: SaveManager, upgradeId: string): BuyResult {
  return save.transact<BuyResult>(() => {
    // transact 안에서는 save 의 스냅샷이 저장소 최신 상태다
    const result = evaluatePurchase(data, save, upgradeId);
    if (!result.ok) return { value: result };
    return {
      value: result,
      change: { economy: { [getCurrencyId(data)]: result.walletAfter, [upgradeId]: result.newLevel } },
    };
  });
}

/** value 가 귀환 결과 값(ReturnOutcome)인가 — 저장에서 읽은 정산 대기 결과를 정산 전에 확인할 때 쓴다 */
export function isReturnOutcome(value: unknown): value is ReturnOutcome {
  return typeof value === 'string' && Object.hasOwn(RETURN_OUTCOMES, value);
}

/** 귀환 결과에 적용할 보존율 */
export function getRetention(data: Readonly<GameData>, outcome: ReturnOutcome): number {
  const reward = data.hub.economy.reward;
  switch (outcome) {
    case 'clear':
      return reward.clearRetention;
    case 'defeat':
      return reward.deathRetention;
    default: {
      const unknownOutcome: never = outcome;
      throw new Error(`[Economy] 알 수 없는 귀환 결과입니다: ${String(unknownOutcome)}`);
    }
  }
}

/** 귀환 정산액 = floor(런에서 얻은 조각 × 보존율). 음수/비정상 입력은 0 */
export function computeReturnGrant(data: Readonly<GameData>, shardsEarned: number, outcome: ReturnOutcome): number {
  if (typeof shardsEarned !== 'number' || !Number.isFinite(shardsEarned) || shardsEarned <= 0) return 0;
  const retention = getRetention(data, outcome);
  if (!Number.isFinite(retention) || retention <= 0) return 0;
  return Math.max(0, Math.floor(shardsEarned * retention + FLOOR_EPSILON));
}
