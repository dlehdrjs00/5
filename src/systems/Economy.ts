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
 *   · 상점 화면의 구매(tryBuyShownUpgrade)는 화면에 보인 구매 조건(PurchaseTerms — 강화 id·현재 단계·구매할 단계·비용·
 *     구매 가능 여부)을 받아, 같은 저장 거래 안에서 최신 원본을 반영한 조건과 비교한다. 같으면 tryBuyUpgrade 와 똑같이 사고,
 *     다르면(구매 순간의 읽기 복구로 원본을 따랐다·다른 탭이 바꿨다) 사지 않는다. 조건이 같아도 이번 거래의 원본 확인(5b)이
 *     기록하지 못한 이 세션의 진행을 버렸으면 사지 않는다 — 버려진 진행과 구매 차감이 한 입력의 결과로 섞이지 않게 한다.
 *     사지 않을 때는 이 구매의 차감·단계 상승을 쓰지 않는다(같은 거래의 원본 확인 — 5a·5a' 이어 쓰기, 5b 버림 — 은
 *     transact 규칙대로 일어난다). 화면 조건이 없는 내부 구매(tryBuyUpgrade)는 지금처럼 최신 조건으로 바로 산다.
 * - 정산(grantAt = 'returnOnce'): 런에서 얻은 조각 × 보존율(clear → clearRetention, defeat → deathRetention)을 내림.
 */
import type { GameData, ReturnOutcome, UpgradeDef } from '../types/gameData';
import type { SaveChange, SaveManager } from './SaveManager';
import { clampUpgradeLevel } from './UpgradeApplier';

/** 귀환 결과 값 집합 (Record 키 완전성으로 ReturnOutcome 의 모든 값을 담도록 컴파일 타임에 강제한다) */
const RETURN_OUTCOMES: Readonly<Record<ReturnOutcome, true>> = { clear: true, defeat: true };

export type BuyFailReason = 'unknownUpgrade' | 'maxLevel' | 'insufficientFunds' | 'noCost';

export type BuyResult =
  | { ok: true; upgradeId: string; newLevel: number; cost: number; walletAfter: number }
  | { ok: false; upgradeId: string; reason: BuyFailReason };

/**
 * 구매 조건 — 상점 한 줄이 보여 주는 값이자, 구매 순간 최신 상태와 비교하는 단위 (tryBuyShownUpgrade).
 * 잔액은 넣지 않는다: 같은 강화를 같은 단계·비용으로 사는 한 잔액이 달라도(예: 다른 탭이 조각을 쓰거나 얻었다) 같은 구매다.
 * 잔액 차이로 살 수 있는지가 바뀌면 canBuy 가 달라지므로 조건이 바뀐 것이다.
 * (구매 순간의 원본 확인이 이 세션의 보류 진행을 버린 경우는 조건과 따로 tryBuyShownUpgrade 가 사지 않는다 — 잔액 비교가 아니라 버림 여부로 본다)
 */
export interface PurchaseTerms {
  /** 강화 id */
  upgradeId: string;
  /** 현재 단계 (getUpgradeLevel — 기록이 없으면 shop.levelStart. 알 수 없는 강화면 shop.levelStart) */
  level: number;
  /** 이번 구매로 오를 단계 (getNextUpgradeLevel — 최대 단계이거나 알 수 없는 강화면 null) */
  nextLevel: number | null;
  /** 이번 구매 비용 (getNextUpgradeCost — 최대 단계·비용 없음·알 수 없는 강화면 null) */
  cost: number | null;
  /** 지금 살 수 있는가 (evaluatePurchase 의 ok) */
  canBuy: boolean;
}

/** 구매 조건과 그 판단에 쓴 잔액·평가 결과 (quotePurchase — 저장을 바꾸지 않는다) */
export interface PurchaseQuote extends PurchaseTerms {
  /** 판단에 쓴 지갑 잔액 */
  wallet: number;
  /** 지금 사면 어떻게 되는가 (evaluatePurchase) */
  result: BuyResult;
}

/** 화면에 보인 조건으로 산 결과 (tryBuyShownUpgrade) */
export type ShownPurchaseResult =
  /**
   * 보인 조건과 최신 조건이 같았고 이번 거래의 원본 확인이 보류 진행을 버리지 않았다 — tryBuyUpgrade 와 같이 평가했다
   * (성공이면 차감·단계 상승을 반영했다)
   */
  | { kind: 'matched'; result: BuyResult; latest: PurchaseQuote }
  /**
   * 사지 않았다 (이 구매의 차감·단계 상승 없음). 보인 조건과 최신 조건이 달랐거나, 조건은 같아도 이번 거래의 원본 확인(5b)이
   * 기록하지 못한 이 세션의 진행을 버렸다(SaveManager.discardCount 증가). latest = 비교한 최신 조건
   */
  | { kind: 'changed'; shown: PurchaseTerms; latest: PurchaseQuote };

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

/** 한 번 구매로 오르는 단계 수 (shop.buyLevelsAtOnce 를 내림, 최소 1) */
export function getBuyLevelStep(data: Readonly<GameData>): number {
  return Math.max(1, Math.floor(data.hub.economy.shop.buyLevelsAtOnce));
}

/** 다음 구매로 오를 단계 (level 은 0..maxLevel 로 클램프해서 본다). 최대 단계면 null — evaluatePurchase 의 newLevel 과 같은 계산 */
export function getNextUpgradeLevel(data: Readonly<GameData>, upgrade: UpgradeDef, level: number): number | null {
  const current = clampUpgradeLevel(upgrade, level);
  if (current >= upgrade.maxLevel) return null;
  return Math.min(upgrade.maxLevel, current + getBuyLevelStep(data));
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

  const newLevel = Math.min(upgrade.maxLevel, level + getBuyLevelStep(data));
  const walletAfter = Math.max(0, wallet - cost);
  return { ok: true, upgradeId, newLevel, cost, walletAfter };
}

/**
 * 지금 스냅샷의 구매 조건과 그 판단에 쓴 잔액·평가 결과 (저장을 바꾸지 않는다).
 * 상점 표시(hubViewModel 의 상점 행)와 구매 순간의 확인(tryBuyShownUpgrade)이 같은 계산을 쓴다 — 저장이 그대로면 두 조건은 같다.
 */
export function quotePurchase(data: Readonly<GameData>, save: SaveManager, upgradeId: string): PurchaseQuote {
  const result = evaluatePurchase(data, save, upgradeId);
  const wallet = getWallet(data, save);
  const upgrade = findUpgradeDef(data, upgradeId);
  if (upgrade === undefined) {
    return { upgradeId, level: data.hub.economy.shop.levelStart, nextLevel: null, cost: null, canBuy: false, wallet, result };
  }
  const level = getUpgradeLevel(data, save, upgrade);
  return {
    upgradeId,
    level,
    nextLevel: getNextUpgradeLevel(data, upgrade, level),
    cost: getNextUpgradeCost(upgrade, level),
    canBuy: result.ok,
    wallet,
    result,
  };
}

/** 구매 조건만 뽑은 사본 (견적의 잔액·평가 결과는 뺀다) */
export function purchaseTermsOf(terms: Readonly<PurchaseTerms>): PurchaseTerms {
  return {
    upgradeId: terms.upgradeId,
    level: terms.level,
    nextLevel: terms.nextLevel,
    cost: terms.cost,
    canBuy: terms.canBuy,
  };
}

/** 두 구매 조건이 같은가 — 강화 id·현재 단계·구매할 단계·비용·구매 가능 여부 (잔액은 비교하지 않는다) */
export function samePurchaseTerms(a: Readonly<PurchaseTerms>, b: Readonly<PurchaseTerms>): boolean {
  return (
    a.upgradeId === b.upgradeId &&
    a.level === b.level &&
    a.nextLevel === b.nextLevel &&
    a.cost === b.cost &&
    a.canBuy === b.canBuy
  );
}

/** 성공한 구매를 반영할 저장 변경 (잔액 차감과 단계 상승을 한 번에). 실패한 구매면 null (아무것도 쓰지 않는다) */
function purchaseChange(data: Readonly<GameData>, result: BuyResult): SaveChange | null {
  if (!result.ok) return null;
  return { economy: { [getCurrencyId(data)]: result.walletAfter, [result.upgradeId]: result.newLevel } };
}

/**
 * 업그레이드를 구매한다. 저장소 최신 상태(다른 탭의 정산·구매 포함)로 평가하고,
 * 성공하면 잔액 차감과 레벨 상승을 한 번의 저장 쓰기로 반영한다.
 * 화면에 보인 조건을 받지 않는 내부 구매다 (최신 조건으로 바로 산다). 상점 입력은 tryBuyShownUpgrade 를 쓴다.
 */
export function tryBuyUpgrade(data: Readonly<GameData>, save: SaveManager, upgradeId: string): BuyResult {
  return save.transact<BuyResult>(() => {
    // transact 안에서는 save 의 스냅샷이 저장소 최신 상태다
    const result = evaluatePurchase(data, save, upgradeId);
    return { value: result, change: purchaseChange(data, result) };
  });
}

/**
 * 화면에 보인 구매 조건(shown)으로 강화를 산다 — 상점의 구매 입력(마우스·키보드)이 쓰는 구매.
 * tryBuyUpgrade 와 같은 저장 거래(transact) 하나 안에서, 저장소 최신 원본을 반영한 스냅샷(읽기 복구·다른 탭의 변경 포함)으로
 * 조건을 다시 계산해 실제 차감 직전에 shown 과 비교한다.
 * - 같으면 tryBuyUpgrade 와 똑같이 평가하고, 성공이면 잔액 차감과 단계 상승을 한 번의 저장 쓰기로 반영한다 ('matched').
 * - 다르면 사지 않고 비교한 최신 조건을 돌려준다 ('changed').
 * - 조건이 같아도 이번 거래의 원본 확인(SaveManager 5b — 원본을 따름)이 기록하지 못한 이 세션의 진행(임시 잔액·메모리에서 산
 *   다른 강화·보류 중 정산)을 버렸으면 사지 않는다 ('changed'). 버려진 진행과 이번 구매 차감이 한 입력의 결과로 섞이지 않게,
 *   원본을 따라 다시 그린 화면을 먼저 보이고 새 입력으로만 산다. 버림 여부는 거래 전후의 discardCount 로 본다 — 잔액 비교가
 *   아니므로, 버린 진행 없이 원본을 다시 읽은 경우(다른 탭이 잔액만 바꿈)는 조건이 같으면 그대로 산다.
 * 'changed' 는 이 구매의 차감·단계 상승을 쓰지 않는다는 뜻이다. 같은 거래의 원본 확인은 transact 규칙대로 일어난다
 * (5a·5a' 면 보류 진행을 이어 쓰고, 5b 면 보류 진행을 버리고 onExternalChange 로 알린다).
 * 이 함수는 재시도하지 않는다 — 다시 사려면 호출한 쪽이 최신 조건으로 화면을 다시 그리고 새 입력을 받는다.
 * 읽기가 실패하면 transact 규칙대로 지금 메모리 스냅샷으로 비교하고, 같아서 산 결과도 메모리에만 둔다(원본 보호).
 * 비교 기준은 부를 때의 shown 사본이다 (거래 도중 호출한 쪽의 객체가 바뀌어도 흔들리지 않는다).
 */
export function tryBuyShownUpgrade(data: Readonly<GameData>, save: SaveManager, shown: Readonly<PurchaseTerms>): ShownPurchaseResult {
  const terms = purchaseTermsOf(shown);
  // 이번 거래의 원본 확인이 보류 진행을 버렸는지 보는 기준 (discardCount 는 버릴 때만 1씩 늘고 줄지 않는다)
  const discardsBefore = save.discardCount;
  return save.transact<ShownPurchaseResult>(() => {
    const latest = quotePurchase(data, save, terms.upgradeId);
    if (save.discardCount !== discardsBefore || !samePurchaseTerms(terms, latest)) {
      return { value: { kind: 'changed', shown: terms, latest } };
    }
    return { value: { kind: 'matched', result: latest.result, latest }, change: purchaseChange(data, latest.result) };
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
