import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager } from '../src/systems/DataManager';
import {
  computeReturnGrant,
  evaluatePurchase,
  getBuyLevelStep,
  getCurrencyId,
  getNextUpgradeCost,
  getNextUpgradeLevel,
  getRetention,
  getUpgradeLevel,
  getUpgradeLevels,
  getWallet,
  isReturnOutcome,
  purchaseTermsOf,
  quotePurchase,
  samePurchaseTerms,
  tryBuyShownUpgrade,
  tryBuyUpgrade,
} from '../src/systems/Economy';
import type { BuyResult, PurchaseQuote, PurchaseTerms } from '../src/systems/Economy';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { StorageLike } from '../src/systems/SaveManager';
import type { GameData, ReturnOutcome } from '../src/types/gameData';

const manager = new DataManager(raw);
const data = manager.data;
const currencyId = getCurrencyId(data);
const storageKey = saveKeyFor(data.meta.id);

function makeSave(storage: StorageLike = new MemoryStorage(), saveDefault = data.hub.economy.saveDefault): SaveManager {
  return new SaveManager({ saveDefault, storageKey, storage });
}

/** 상점 규칙 등을 바꾼 데이터 사본 (검증 없이 직접 구성) */
function withShop(patch: Partial<GameData['hub']['economy']['shop']>): GameData {
  const copy = manager.createRunCopy();
  Object.assign(copy.hub.economy.shop, patch);
  return copy;
}

/** 형식 버전 1 저장 원문 — economy 는 기본값 위에 덮는다, 허브 진행은 기본값 (키 순서 = SaveManager 의 직렬화 순서) */
function saveText(economy: Readonly<Record<string, number>>): string {
  return JSON.stringify({
    version: 1,
    economy: { ...data.hub.economy.saveDefault, ...economy },
    hub: { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn: null },
  });
}

/**
 * 기존 테스트 대역(MemoryStorage)을 감싸 저장 키 쓰기 시도를 기록하고 getItem 예외를 켜고 끄는 저장소 (실제 localStorage 에 접근하지 않는다).
 * 같은 backing 을 넘기면 같은 저장소를 쓰는 다른 탭(다른 작성자)을 흉내 낸다.
 */
class RecordingStorage implements StorageLike {
  readonly backing: MemoryStorage;
  /** true 면 getItem 이 예외를 던진다 */
  failGet = false;
  /** 저장 키를 읽는 순간 부르는 함수 (저장 거래 도중에 일어나는 일을 흉내 낸다) */
  onReadSave: (() => void) | null = null;
  /** 저장 키에 대한 setItem(원문)·removeItem('remove') 시도 */
  readonly saveKeyWrites: string[] = [];

  constructor(backing: MemoryStorage = new MemoryStorage()) {
    this.backing = backing;
  }

  getItem(k: string): string | null {
    if (this.failGet) throw new Error('SecurityError: 읽기 거부 (테스트)');
    if (k === storageKey) this.onReadSave?.();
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

/** economy 원문이 들어 있는 기록 저장소와 그 위의 SaveManager (backing 을 넘기면 그 저장소를 같이 쓴다) */
function recordedSave(economy: Readonly<Record<string, number>>, backing?: MemoryStorage) {
  const storage = new RecordingStorage(backing);
  if (backing === undefined) storage.backing.setItem(storageKey, saveText(economy));
  return { storage, save: makeSave(storage) };
}

/** 비용 경계 둘레의 잔액 (0·비용−1·비용·비용+1·넉넉함, 비용이 없으면 0·넉넉함) */
function walletsAround(cost: number | null): number[] {
  const wallets = cost === null ? [0, 1000] : [0, cost - 1, cost, cost + 1, 1000];
  return [...new Set(wallets.filter((wallet) => wallet >= 0))];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('통화', () => {
  it('통화 id 는 hub.economy.currency.id', () => {
    expect(currencyId).toBe(raw.hub.economy.currency.id);
  });

  it('지갑과 레벨의 초기값은 saveDefault', () => {
    const save = makeSave();
    expect(getWallet(data, save)).toBe(raw.hub.economy.saveDefault.weather_shard);
    expect(getUpgradeLevels(data, save)).toEqual({ dew_tea: 0, mirror_polish: 0, hydrangea_tea: 0 });
  });
});

describe('getNextUpgradeCost (costIndex: currentLevel)', () => {
  it('비용은 costs[현재 레벨] 순서이며 최대 레벨이면 null', () => {
    const dewTea = manager.getUpgrade('dew_tea');
    const costs = Array.from({ length: dewTea.maxLevel + 1 }, (_, level) => getNextUpgradeCost(dewTea, level));
    expect(costs).toEqual([...dewTea.costs.slice(0, dewTea.maxLevel), null]);
    expect(getNextUpgradeCost(dewTea, 99)).toBeNull();
  });

  it('비용이 정의되지 않은 레벨은 null', () => {
    const broken = { ...manager.getUpgrade('dew_tea'), costs: [8] };
    expect(getNextUpgradeCost(broken, 0)).toBe(8);
    expect(getNextUpgradeCost(broken, 1)).toBeNull();
  });

  it('소수·안전 정수 초과 비용은 null (지갑에 소수가 생기지 않는다)', () => {
    const base = manager.getUpgrade('dew_tea');
    expect(getNextUpgradeCost({ ...base, costs: [7.5] }, 0)).toBeNull();
    expect(getNextUpgradeCost({ ...base, costs: [1e21] }, 0)).toBeNull();
    expect(getNextUpgradeCost({ ...base, costs: [-1] }, 0)).toBeNull();
  });

  it('소수 비용 데이터로는 구매가 거부되어(noCost) 지갑이 정수로 남는다', () => {
    const custom = manager.createRunCopy();
    custom.upgrades[0].costs = custom.upgrades[0].costs.map((cost) => cost + 0.5);
    const save = makeSave();
    save.setNumber(currencyId, 50);
    expect(tryBuyUpgrade(custom, save, custom.upgrades[0].id)).toEqual({ ok: false, upgradeId: custom.upgrades[0].id, reason: 'noCost' });
    expect(getWallet(custom, save)).toBe(50);
  });
});

describe('tryBuyUpgrade', () => {
  it('비용 인덱스 순서대로 차감하고 레벨을 올리며 최대 레벨에서 거부한다', () => {
    const save = makeSave();
    save.setNumber(currencyId, 200);
    const dewTea = manager.getUpgrade('dew_tea');
    let wallet = 200;
    for (let level = 0; level < dewTea.maxLevel; level++) {
      const result = tryBuyUpgrade(data, save, 'dew_tea');
      wallet -= dewTea.costs[level];
      expect(result).toEqual({ ok: true, upgradeId: 'dew_tea', newLevel: level + 1, cost: dewTea.costs[level], walletAfter: wallet });
      expect(getWallet(data, save)).toBe(wallet);
      expect(getUpgradeLevel(data, save, dewTea)).toBe(level + 1);
    }
    expect(tryBuyUpgrade(data, save, 'dew_tea')).toEqual({ ok: false, upgradeId: 'dew_tea', reason: 'maxLevel' });
    expect(getWallet(data, save)).toBe(wallet);
    expect(getUpgradeLevel(data, save, dewTea)).toBe(dewTea.maxLevel);
  });

  it('잔액이 부족하면 거부하고 아무것도 바꾸지 않는다', () => {
    const save = makeSave();
    const firstCost = manager.getUpgrade('mirror_polish').costs[0];
    save.setNumber(currencyId, firstCost - 1);
    expect(tryBuyUpgrade(data, save, 'mirror_polish')).toEqual({
      ok: false,
      upgradeId: 'mirror_polish',
      reason: 'insufficientFunds',
    });
    expect(getWallet(data, save)).toBe(firstCost - 1);
    expect(save.getNumber('mirror_polish')).toBe(0);
  });

  it('잔액이 비용과 정확히 같으면 구매되어 0 이 된다', () => {
    const save = makeSave();
    const cost = manager.getUpgrade('hydrangea_tea').costs[0];
    save.setNumber(currencyId, cost);
    const result = tryBuyUpgrade(data, save, 'hydrangea_tea');
    expect(result.ok).toBe(true);
    expect(getWallet(data, save)).toBe(0);
  });

  it('알 수 없는 업그레이드는 unknownUpgrade', () => {
    const save = makeSave();
    save.setNumber(currencyId, 100);
    expect(tryBuyUpgrade(data, save, 'golden_teapot')).toEqual({
      ok: false,
      upgradeId: 'golden_teapot',
      reason: 'unknownUpgrade',
    });
    expect(getWallet(data, save)).toBe(100);
  });

  it('구매 결과는 저장소에 기록되어 다시 불러와도 유지된다', () => {
    const storage = new MemoryStorage();
    const save = makeSave(storage);
    save.setNumber(currencyId, 50);
    tryBuyUpgrade(data, save, 'hydrangea_tea');
    tryBuyUpgrade(data, save, 'hydrangea_tea');
    const reloaded = makeSave(storage);
    expect(reloaded.getNumber('hydrangea_tea')).toBe(2);
    expect(reloaded.getNumber(currencyId)).toBe(50 - 8 - 8);
  });

  it('evaluatePurchase 는 저장을 바꾸지 않는다', () => {
    const save = makeSave();
    save.setNumber(currencyId, 30);
    const preview = evaluatePurchase(data, save, 'dew_tea');
    expect(preview.ok).toBe(true);
    expect(getWallet(data, save)).toBe(30);
    expect(save.getNumber('dew_tea')).toBe(0);
  });

  it('비용이 정의되지 않은 레벨은 noCost', () => {
    const custom = manager.createRunCopy();
    custom.upgrades[0].costs = [8];
    const save = makeSave();
    save.setNumber(currencyId, 100);
    expect(tryBuyUpgrade(custom, save, 'dew_tea').ok).toBe(true);
    expect(tryBuyUpgrade(custom, save, 'dew_tea')).toEqual({ ok: false, upgradeId: 'dew_tea', reason: 'noCost' });
  });

  it('rejectAtMaxLevel=false 면 최대 레벨은 비용 없음(noCost)으로 거부된다', () => {
    const custom = withShop({ rejectAtMaxLevel: false });
    const save = makeSave();
    save.updateEconomy({ [currencyId]: 100, hydrangea_tea: 2 });
    expect(tryBuyUpgrade(custom, save, 'hydrangea_tea')).toEqual({ ok: false, upgradeId: 'hydrangea_tea', reason: 'noCost' });
  });

  it('requireFunds=false 면 잔액이 부족해도 구매되고 지갑은 0 에서 멈춘다', () => {
    const custom = withShop({ requireFunds: false });
    const save = makeSave();
    save.setNumber(currencyId, 3);
    const result = tryBuyUpgrade(custom, save, 'dew_tea');
    expect(result).toEqual({ ok: true, upgradeId: 'dew_tea', newLevel: 1, cost: 8, walletAfter: 0 });
    expect(getWallet(custom, save)).toBe(0);
  });

  it('buyLevelsAtOnce 만큼 레벨이 오르되 maxLevel 로 클램프된다', () => {
    const custom = withShop({ buyLevelsAtOnce: 3 });
    const save = makeSave();
    save.updateEconomy({ [currencyId]: 100, hydrangea_tea: 1 });
    const result = tryBuyUpgrade(custom, save, 'hydrangea_tea');
    expect(result.ok && result.newLevel).toBe(2);
  });

  it('저장에 레벨 기록이 없으면 levelStart 를 현재 레벨로 쓴다', () => {
    const custom = withShop({ levelStart: 1 });
    const save = makeSave(new MemoryStorage(), { [currencyId]: 0 });
    expect(getUpgradeLevel(custom, save, manager.getUpgrade('dew_tea'))).toBe(1);
  });
});

describe('computeReturnGrant (grantAt: returnOnce)', () => {
  it('보존율 1 이면 얻은 조각 전부', () => {
    expect(getRetention(data, 'clear')).toBe(raw.hub.economy.reward.clearRetention);
    expect(getRetention(data, 'defeat')).toBe(raw.hub.economy.reward.deathRetention);
    expect(computeReturnGrant(data, 28, 'clear')).toBe(28 * raw.hub.economy.reward.clearRetention);
    expect(computeReturnGrant(data, 9, 'defeat')).toBe(9 * raw.hub.economy.reward.deathRetention);
  });

  it('보존율을 곱한 뒤 내림하며 부동소수 오차로 1 작아지지 않는다', () => {
    const custom = manager.createRunCopy();
    custom.hub.economy.reward.deathRetention = 0.5;
    custom.hub.economy.reward.clearRetention = 0.29;
    expect(computeReturnGrant(custom, 7, 'defeat')).toBe(3);
    expect(computeReturnGrant(custom, 100, 'clear')).toBe(29);
  });

  it('0/음수/비정상 입력은 0', () => {
    expect(computeReturnGrant(data, 0, 'clear')).toBe(0);
    expect(computeReturnGrant(data, -5, 'clear')).toBe(0);
    expect(computeReturnGrant(data, Number.NaN, 'defeat')).toBe(0);
  });

  it('isReturnOutcome 은 정산할 수 있는 귀환 결과 값만 인정한다 (저장에서 읽은 문자열 확인용)', () => {
    for (const outcome of Object.values(raw.hub.dialoguePolicy.returnOutcomeByEvent)) {
      expect(isReturnOutcome(outcome)).toBe(true);
      expect(() => getRetention(data, outcome as ReturnOutcome)).not.toThrow();
    }
    for (const value of ['victory', '', 'CLEAR', 'constructor', '__proto__', null, undefined, 1]) {
      expect(isReturnOutcome(value)).toBe(false);
    }
  });
});

describe('getBuyLevelStep · getNextUpgradeLevel — 한 번 구매로 오르는 단계', () => {
  it('한 번 구매로 오르는 단계 수 = buyLevelsAtOnce 를 내린 값 (최소 1)', () => {
    expect(getBuyLevelStep(data)).toBe(raw.hub.economy.shop.buyLevelsAtOnce);
    const steps = [2, 3, 2.9, 1, 0.5, 0, -2].map((buyLevelsAtOnce) => getBuyLevelStep(withShop({ buyLevelsAtOnce })));
    expect(steps).toEqual([2, 3, 2, 1, 1, 1, 1]);
  });

  it('다음 단계 = 현재 단계 + 한 번 구매 단계 수 (maxLevel 로 클램프), 최대 단계면 null — 강화마다 0..maxLevel', () => {
    const step = raw.hub.economy.shop.buyLevelsAtOnce;
    for (const upgrade of data.upgrades) {
      const next = Array.from({ length: upgrade.maxLevel + 1 }, (_, level) => getNextUpgradeLevel(data, upgrade, level));
      const expected = Array.from({ length: upgrade.maxLevel + 1 }, (_, level) =>
        level >= upgrade.maxLevel ? null : Math.min(upgrade.maxLevel, level + step),
      );
      expect({ id: upgrade.id, next }).toEqual({ id: upgrade.id, next: expected });
    }
    expect(getNextUpgradeLevel(data, manager.getUpgrade('hydrangea_tea'), 1)).toBe(2);
    expect(getNextUpgradeLevel(data, manager.getUpgrade('hydrangea_tea'), 2)).toBeNull();
  });

  it('범위 밖 단계는 0..maxLevel 로 클램프해서 본다 (getNextUpgradeCost 와 같은 단계 해석)', () => {
    const dewTea = manager.getUpgrade('dew_tea');
    const inputs = [-1, 2.7, dewTea.maxLevel + 1, 99, Number.NaN];
    expect(inputs.map((level) => getNextUpgradeLevel(data, dewTea, level))).toEqual([1, 3, null, null, 1]);
    expect(inputs.map((level) => getNextUpgradeCost(dewTea, level))).toEqual([dewTea.costs[0], dewTea.costs[2], null, null, dewTea.costs[0]]);
  });

  it('buyLevelsAtOnce 2 사본: 2단계씩 오르되 maxLevel 로 클램프하고 최대 단계면 null', () => {
    const twice = withShop({ buyLevelsAtOnce: 2 });
    const levelsOf = (id: string) => {
      const upgrade = manager.getUpgrade(id);
      return Array.from({ length: upgrade.maxLevel + 1 }, (_, level) => getNextUpgradeLevel(twice, upgrade, level));
    };
    expect(levelsOf('dew_tea')).toEqual([2, 3, 4, 5, 5, null]);
    expect(levelsOf('hydrangea_tea')).toEqual([2, 2, null]);
  });

  it('성공한 구매의 newLevel 은 그 단계의 getNextUpgradeLevel 과 같다 (buyLevelsAtOnce 1·2·3 × 모든 강화 × 최대 전 단계)', () => {
    const actual: unknown[] = [];
    const expected: unknown[] = [];
    for (const buyLevelsAtOnce of [1, 2, 3]) {
      const custom = withShop({ buyLevelsAtOnce });
      for (const upgrade of custom.upgrades) {
        for (let level = 0; level < upgrade.maxLevel; level++) {
          const save = makeSave();
          save.updateEconomy({ [currencyId]: 1000, [upgrade.id]: level });
          const label = `×${buyLevelsAtOnce} ${upgrade.id} Lv${level}`;
          const preview = evaluatePurchase(custom, save, upgrade.id);
          const bought = tryBuyUpgrade(custom, save, upgrade.id);
          actual.push({ label, preview: preview.ok && preview.newLevel, bought: bought.ok && bought.newLevel, saved: getUpgradeLevel(custom, save, upgrade) });
          const next = getNextUpgradeLevel(custom, upgrade, level);
          expected.push({ label, preview: next, bought: next, saved: next });
        }
      }
    }
    expect(actual).toHaveLength(3 * data.upgrades.reduce((sum, upgrade) => sum + upgrade.maxLevel, 0));
    expect(actual).toEqual(expected);
  });
});

describe('quotePurchase — 지금 스냅샷의 구매 조건과 판단에 쓴 잔액·평가 결과 (저장을 바꾸지 않는다)', () => {
  const dewTea = manager.getUpgrade('dew_tea');

  it('정상: 0단계·지갑 30 → id·단계 0·구매할 단계 1·비용 8·구매 가능, 잔액 30 과 평가 결과 — 저장소에 쓰지 않고 스냅샷도 그대로', () => {
    const { storage, save } = recordedSave({ [currencyId]: 30 });
    const before = save.data;
    const cost = dewTea.costs[0];
    expect(quotePurchase(data, save, 'dew_tea')).toEqual({
      upgradeId: 'dew_tea',
      level: 0,
      nextLevel: 1,
      cost,
      canBuy: true,
      wallet: 30,
      result: { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost, walletAfter: 30 - cost },
    });
    expect({ writes: storage.saveKeyWrites, sameSnapshot: save.data === before }).toEqual({ writes: [], sameSnapshot: true });
  });

  it('최대 단계: 구매할 단계·비용 null, 구매 불가(maxLevel)', () => {
    const hydrangea = manager.getUpgrade('hydrangea_tea');
    const { storage, save } = recordedSave({ [currencyId]: 30, hydrangea_tea: hydrangea.maxLevel });
    expect(quotePurchase(data, save, 'hydrangea_tea')).toEqual({
      upgradeId: 'hydrangea_tea',
      level: hydrangea.maxLevel,
      nextLevel: null,
      cost: null,
      canBuy: false,
      wallet: 30,
      result: { ok: false, upgradeId: 'hydrangea_tea', reason: 'maxLevel' },
    });
    expect(storage.saveKeyWrites).toEqual([]);
  });

  it('잔액 부족: 조건(단계 0·구매할 단계 1·비용 8)은 그대로이고 구매 불가(insufficientFunds), 잔액은 판단에 쓴 3', () => {
    const { save } = recordedSave({ [currencyId]: 3 });
    expect(quotePurchase(data, save, 'dew_tea')).toEqual({
      upgradeId: 'dew_tea',
      level: 0,
      nextLevel: 1,
      cost: dewTea.costs[0],
      canBuy: false,
      wallet: 3,
      result: { ok: false, upgradeId: 'dew_tea', reason: 'insufficientFunds' },
    });
  });

  it('알 수 없는 id: 단계 = shop.levelStart, 구매할 단계·비용 null, 구매 불가(unknownUpgrade) — levelStart 1 사본이면 1', () => {
    for (const custom of [data, withShop({ levelStart: 1 })]) {
      const { save } = recordedSave({ [currencyId]: 30 });
      expect(quotePurchase(custom, save, 'golden_teapot')).toEqual({
        upgradeId: 'golden_teapot',
        level: custom.hub.economy.shop.levelStart,
        nextLevel: null,
        cost: null,
        canBuy: false,
        wallet: 30,
        result: { ok: false, upgradeId: 'golden_teapot', reason: 'unknownUpgrade' },
      });
    }
  });

  it('비용이 정의되지 않은 단계(noCost 사본): 구매할 단계는 있지만 비용 null·구매 불가', () => {
    const custom = manager.createRunCopy();
    custom.upgrades[0].costs = [8]; // dew_tea: 1단계부터 비용이 없다
    const { save } = recordedSave({ [currencyId]: 100, dew_tea: 1 });
    expect(quotePurchase(custom, save, 'dew_tea')).toEqual({
      upgradeId: 'dew_tea',
      level: 1,
      nextLevel: 2,
      cost: null,
      canBuy: false,
      wallet: 100,
      result: { ok: false, upgradeId: 'dew_tea', reason: 'noCost' },
    });
  });

  it('requireFunds=false 사본: 잔액 3 이어도 비용 8 로 구매 가능 (평가 결과의 지갑은 0 에서 멈춘다)', () => {
    const custom = withShop({ requireFunds: false });
    const { save } = recordedSave({ [currencyId]: 3 });
    expect(quotePurchase(custom, save, 'dew_tea')).toEqual({
      upgradeId: 'dew_tea',
      level: 0,
      nextLevel: 1,
      cost: dewTea.costs[0],
      canBuy: true,
      wallet: 3,
      result: { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost: dewTea.costs[0], walletAfter: 0 },
    });
  });

  it('rejectAtMaxLevel=false 사본의 최대 단계·범위 밖 저장 단계(클램프): 구매할 단계·비용 null, 구매 불가', () => {
    const custom = withShop({ rejectAtMaxLevel: false });
    const { save } = recordedSave({ [currencyId]: 30, hydrangea_tea: 2 });
    expect(quotePurchase(custom, save, 'hydrangea_tea')).toMatchObject({
      level: 2,
      nextLevel: null,
      cost: null,
      canBuy: false,
      result: { ok: false, reason: 'noCost' },
    });
    // 저장 단계 7 은 maxLevel 2 로 클램프해서 본다 (상점 행과 같은 해석)
    const outOfRange = recordedSave({ [currencyId]: 30, hydrangea_tea: 7 });
    expect(quotePurchase(data, outOfRange.save, 'hydrangea_tea')).toMatchObject({
      level: 2,
      nextLevel: null,
      cost: null,
      canBuy: false,
      result: { ok: false, reason: 'maxLevel' },
    });
  });
});

describe('purchaseTermsOf · samePurchaseTerms — 구매 조건 5필드 (잔액은 조건이 아니다)', () => {
  const TERMS: PurchaseTerms = { upgradeId: 'dew_tea', level: 2, nextLevel: 3, cost: 16, canBuy: true };
  const TERM_KEYS = ['upgradeId', 'level', 'nextLevel', 'cost', 'canBuy'];

  function quoteAt(wallet: number, dewLevel: number): PurchaseQuote {
    const { save } = recordedSave({ [currencyId]: wallet, dew_tea: dewLevel });
    return quotePurchase(data, save, 'dew_tea');
  }

  it('purchaseTermsOf 는 5필드만 담은 새 사본 — 견적의 잔액·평가 결과나 다른 필드는 뺀다', () => {
    const quote = quoteAt(48, 2);
    const terms = purchaseTermsOf(quote);
    expect(Object.keys(terms)).toEqual(TERM_KEYS);
    expect(terms).toEqual(TERMS);
    expect(terms).not.toBe(quote);
    // 사본을 바꿔도 원본은 그대로
    terms.level = 0;
    expect(quote.level).toBe(2);
    const extended = { ...TERMS, wallet: 1, note: '표시용' };
    expect(purchaseTermsOf(extended)).toEqual(TERMS);
  });

  it('samePurchaseTerms 는 5필드가 모두 같을 때만 true — 필드 하나만 달라도(양쪽 순서 모두) false', () => {
    expect(samePurchaseTerms(TERMS, { ...TERMS })).toBe(true);
    const variants: Array<[string, PurchaseTerms]> = [
      ['upgradeId', { ...TERMS, upgradeId: 'mirror_polish' }],
      ['level', { ...TERMS, level: 1 }],
      ['nextLevel', { ...TERMS, nextLevel: 4 }],
      ['nextLevel null', { ...TERMS, nextLevel: null }],
      ['cost', { ...TERMS, cost: 12 }],
      ['cost null', { ...TERMS, cost: null }],
      ['cost 0', { ...TERMS, cost: 0 }],
      ['canBuy', { ...TERMS, canBuy: false }],
    ];
    const results = variants.map(([field, other]) => [field, samePurchaseTerms(TERMS, other), samePurchaseTerms(other, TERMS)]);
    expect(results).toEqual(variants.map(([field]) => [field, false, false]));
  });

  it('잔액은 비교하지 않는다 — 잔액만 다른 두 견적(48·20)은 같은 조건, 잔액 차이로 구매 가능 여부가 바뀌면(15) 다른 조건', () => {
    const rich = quoteAt(48, 2);
    const poor = quoteAt(20, 2);
    const broke = quoteAt(15, 2);
    expect([rich.wallet, poor.wallet, broke.wallet]).toEqual([48, 20, 15]);
    expect(samePurchaseTerms(rich, poor)).toBe(true);
    expect(samePurchaseTerms(rich, TERMS)).toBe(true);
    expect(broke).toMatchObject({ level: 2, nextLevel: 3, cost: 16, canBuy: false });
    expect(samePurchaseTerms(rich, broke)).toBe(false);
  });
});

describe('tryBuyShownUpgrade — 화면에 보인 조건으로 산다 (같은 저장 거래 안에서 최신 조건과 비교)', () => {
  const dewTea = manager.getUpgrade('dew_tea');

  it('matched 성공: 보인 조건 = 최신 조건이면 tryBuyUpgrade 와 같이 사고 잔액 차감·단계 상승을 setItem 1회로 기록한다', () => {
    const { storage, save } = recordedSave({ [currencyId]: 30 });
    const shown = purchaseTermsOf(quotePurchase(data, save, 'dew_tea'));
    const cost = dewTea.costs[0];
    const bought: BuyResult = { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost, walletAfter: 30 - cost };
    expect(tryBuyShownUpgrade(data, save, shown)).toEqual({ kind: 'matched', result: bought, latest: { ...shown, wallet: 30, result: bought } });
    expect({
      writes: storage.saveKeyWrites,
      wallet: getWallet(data, save),
      level: getUpgradeLevel(data, save, dewTea),
    }).toEqual({ writes: [saveText({ [currencyId]: 30 - cost, dew_tea: 1 })], wallet: 30 - cost, level: 1 });
  });

  it('matched 실패(재화 부족·최대·알 수 없음): 조건이 같아 평가만 하고 저장 키에 쓰지 않는다 — 원문 그대로', () => {
    const cases: Array<{ economy: Record<string, number>; id: string; reason: string }> = [
      { economy: { [currencyId]: 3 }, id: 'dew_tea', reason: 'insufficientFunds' },
      { economy: { [currencyId]: 30, hydrangea_tea: 2 }, id: 'hydrangea_tea', reason: 'maxLevel' },
      { economy: { [currencyId]: 30 }, id: 'golden_teapot', reason: 'unknownUpgrade' },
    ];
    for (const { economy, id, reason } of cases) {
      const { storage, save } = recordedSave(economy);
      const latest = quotePurchase(data, save, id);
      expect(tryBuyShownUpgrade(data, save, purchaseTermsOf(latest))).toEqual({
        kind: 'matched',
        result: { ok: false, upgradeId: id, reason },
        latest,
      });
      expect({ id, writes: storage.saveKeyWrites, stored: storage.backing.getItem(storageKey) }).toEqual({
        id,
        writes: [],
        stored: saveText(economy),
      });
    }
  });

  it('changed: 보인 뒤 같은 저장소의 다른 탭이 이슬차를 사면 사지 않고 비교한 최신 조건을 돌려준다 — 이 탭은 저장 키에 쓰지 않는다', () => {
    const backing = new MemoryStorage();
    backing.setItem(storageKey, saveText({ [currencyId]: 30 }));
    const tabA = recordedSave({}, backing);
    const tabB = recordedSave({}, backing);
    const shown = purchaseTermsOf(quotePurchase(data, tabA.save, 'dew_tea')); // 0단계·비용 8
    expect(tryBuyUpgrade(data, tabB.save, 'dew_tea').ok).toBe(true); // 다른 탭: 0→1단계
    const [first, second] = dewTea.costs;

    expect(tryBuyShownUpgrade(data, tabA.save, shown)).toEqual({
      kind: 'changed',
      shown,
      latest: {
        upgradeId: 'dew_tea',
        level: 1,
        nextLevel: 2,
        cost: second,
        canBuy: true,
        wallet: 30 - first,
        result: { ok: true, upgradeId: 'dew_tea', newLevel: 2, cost: second, walletAfter: 30 - first - second },
      },
    });
    expect({
      writesA: tabA.storage.saveKeyWrites,
      stored: backing.getItem(storageKey),
      wallet: getWallet(data, tabA.save),
      level: getUpgradeLevel(data, tabA.save, dewTea),
    }).toEqual({ writesA: [], stored: saveText({ [currencyId]: 30 - first, dew_tea: 1 }), wallet: 30 - first, level: 1 });
  });

  it('changed: 조건이 같아도 이번 거래의 원본 확인이 기록하지 못한 진행을 버렸으면(5b) 사지 않는다 — 쓰기 0·원문 그대로, 버린 뒤 다시 본 조건으로 부르면 산다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new RecordingStorage();
    const originalText = saveText({ [currencyId]: 10 });
    storage.backing.setItem(storageKey, originalText);
    storage.failGet = true; // 첫 읽기부터 실패 — 기준 원문을 모른 채 임시 기본값에서 시작한다
    const save = makeSave(storage);
    save.addNumber(currencyId, 30); // 기록하지 못한 이 세션의 진행 (메모리 잔액 30)
    const shown = purchaseTermsOf(quotePurchase(data, save, 'dew_tea'));
    const cost = dewTea.costs[0];
    expect(shown).toEqual({ upgradeId: 'dew_tea', level: 0, nextLevel: 1, cost, canBuy: true });

    storage.failGet = false; // 구매 거래의 원본 확인이 원본(잔액 10)을 따르며 보류 진행을 버린다
    const outcome = tryBuyShownUpgrade(data, save, shown);
    const result: BuyResult = { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost, walletAfter: 10 - cost };
    expect(outcome).toEqual({ kind: 'changed', shown, latest: { ...shown, wallet: 10, result } });
    // 비교한 조건 5필드는 같다 — 취소 이유는 조건이 아니라 버림이다
    expect(samePurchaseTerms(shown, outcome.latest)).toBe(true);
    expect({
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
      wallet: getWallet(data, save),
      level: getUpgradeLevel(data, save, dewTea),
      discards: save.discardCount,
      hasUnsavedChanges: save.hasUnsavedChanges,
      discardWarnings: warn.mock.calls.filter((call) => String(call[0]).includes('기록하지 못한 이 세션의 변경은 버립니다')).length,
    }).toEqual({ writes: [], stored: originalText, wallet: 10, level: 0, discards: 1, hasUnsavedChanges: false, discardWarnings: 1 });

    // 버린 뒤의 조건(원본 위)으로 다시 부르면 이번 거래는 버린 것이 없어 산다 — 차감은 비용만큼
    expect(tryBuyShownUpgrade(data, save, purchaseTermsOf(outcome.latest))).toEqual({
      kind: 'matched',
      result,
      latest: { ...shown, wallet: 10, result },
    });
    expect({ writes: storage.saveKeyWrites, discards: save.discardCount }).toEqual({
      writes: [saveText({ [currencyId]: 10 - cost, dew_tea: 1 })],
      discards: 1,
    });
  });

  it('matched: 다른 탭이 잔액만 바꿨고(10 → 20) 이 탭에 버릴 진행이 없으면 원본을 다시 읽어도 조건이 같아 산다 — 차감은 비용만큼(20 − 8), 버림 0', () => {
    const backing = new MemoryStorage();
    backing.setItem(storageKey, saveText({ [currencyId]: 10 }));
    const tabA = recordedSave({}, backing);
    const tabB = recordedSave({}, backing);
    const shown = purchaseTermsOf(quotePurchase(data, tabA.save, 'dew_tea')); // 0단계·비용 8·구매 가능 (잔액 10)
    tabB.save.addNumber(currencyId, 10); // 다른 탭: 잔액만 10 → 20
    const cost = dewTea.costs[0];
    const bought: BuyResult = { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost, walletAfter: 20 - cost };

    expect(tryBuyShownUpgrade(data, tabA.save, shown)).toEqual({ kind: 'matched', result: bought, latest: { ...shown, wallet: 20, result: bought } });
    expect({ writesA: tabA.storage.saveKeyWrites, discards: tabA.save.discardCount }).toEqual({
      writesA: [saveText({ [currencyId]: 20 - cost, dew_tea: 1 })],
      discards: 0,
    });
  });

  it('읽기 실패 중: 메모리 스냅샷과 비교해 같으면 메모리에서 산다 — 저장 키 쓰기 0·원문 그대로·읽기 실패/미기록', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { storage, save } = recordedSave({ [currencyId]: 30 });
    storage.failGet = true;
    const shown = purchaseTermsOf(quotePurchase(data, save, 'dew_tea'));
    const cost = dewTea.costs[0];
    expect(tryBuyShownUpgrade(data, save, shown)).toEqual({
      kind: 'matched',
      result: { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost, walletAfter: 30 - cost },
      latest: { ...shown, wallet: 30, result: { ok: true, upgradeId: 'dew_tea', newLevel: 1, cost, walletAfter: 30 - cost } },
    });
    expect({
      writes: storage.saveKeyWrites,
      stored: storage.backing.getItem(storageKey),
      wallet: getWallet(data, save),
      level: getUpgradeLevel(data, save, dewTea),
      lastReadFailed: save.lastReadFailed,
      hasUnsavedChanges: save.hasUnsavedChanges,
    }).toEqual({ writes: [], stored: saveText({ [currencyId]: 30 }), wallet: 30 - cost, level: 1, lastReadFailed: true, hasUnsavedChanges: true });
  });

  it('tryBuyUpgrade 결과 모양 그대로: 같은 저장 상태에서 matched 의 result·저장 쓰기는 tryBuyUpgrade 와 같고, 성공한 newLevel·비용은 최신 조건의 구매할 단계·비용 (데이터 사본 × 강화 × 단계 × 잔액)', () => {
    const variants: Array<[string, GameData]> = [
      ['번들 데이터', data],
      ['buyLevelsAtOnce 2', withShop({ buyLevelsAtOnce: 2 })],
      ['requireFunds false', withShop({ requireFunds: false })],
      ['rejectAtMaxLevel false', withShop({ rejectAtMaxLevel: false })],
    ];
    const actual: unknown[] = [];
    const expected: unknown[] = [];
    for (const [name, custom] of variants) {
      for (const id of [...custom.upgrades.map((upgrade) => upgrade.id), 'golden_teapot']) {
        const upgrade = custom.upgrades.find((candidate) => candidate.id === id);
        for (let level = 0; level <= (upgrade?.maxLevel ?? 0); level++) {
          const cost = upgrade === undefined ? null : getNextUpgradeCost(upgrade, level);
          for (const wallet of walletsAround(cost)) {
            const economy = upgrade === undefined ? { [currencyId]: wallet } : { [currencyId]: wallet, [id]: level };
            const plain = recordedSave(economy);
            const shownSide = recordedSave(economy);
            const label = `${name} · ${id} Lv${level} · 잔액 ${wallet}`;
            const result = tryBuyUpgrade(custom, plain.save, id);
            const latest = quotePurchase(custom, shownSide.save, id);
            const outcome = tryBuyShownUpgrade(custom, shownSide.save, purchaseTermsOf(latest));
            actual.push({
              label,
              kind: outcome.kind,
              result: outcome.kind === 'matched' ? outcome.result : null,
              writes: shownSide.storage.saveKeyWrites,
              bought: result.ok ? { newLevel: latest.nextLevel, cost: latest.cost } : null,
            });
            expected.push({
              label,
              kind: 'matched',
              result,
              writes: plain.storage.saveKeyWrites,
              bought: result.ok ? { newLevel: upgrade === undefined ? null : getNextUpgradeLevel(custom, upgrade, level), cost: result.cost } : null,
            });
            if (result.ok) expect({ label, newLevel: result.newLevel }).toEqual({ label, newLevel: latest.nextLevel });
          }
        }
      }
    }
    expect(actual).toEqual(expected);
    // 성공·실패가 모두 들어 있다
    const kinds = expected.map((entry) => (entry as { writes: string[] }).writes.length > 0);
    expect(kinds.includes(true) && kinds.includes(false)).toBe(true);
  });

  it('비교 기준은 부를 때의 shown 사본 — 거래 도중 호출한 쪽의 객체가 바뀌어도 판단과 changed.shown 은 흔들리지 않고, 견적을 넘겨도 5필드만 남는다', () => {
    const { storage, save } = recordedSave({ [currencyId]: 30 });
    // (1) 같은 조건의 견적(잔액·평가 결과가 붙은 객체)을 넘긴 뒤, 거래가 저장소를 읽는 순간 그 객체를 바꾼다 → 부를 때의 조건으로 산다
    const shown: PurchaseQuote = quotePurchase(data, save, 'dew_tea');
    storage.onReadSave = () => {
      shown.level = 4;
      shown.cost = 999;
    };
    expect(tryBuyShownUpgrade(data, save, shown)).toMatchObject({ kind: 'matched', result: { ok: true, newLevel: 1 } });
    storage.onReadSave = null;
    expect(storage.saveKeyWrites).toEqual([saveText({ [currencyId]: 30 - dewTea.costs[0], dew_tea: 1 })]);

    // (2) 낡은 조건(0단계)의 견적을 넘기면 취소 — changed.shown 은 부를 때 뜬 5필드 사본이다 (거래 도중 바뀐 값이 아니다)
    const stale: PurchaseQuote = quotePurchase(data, recordedSave({ [currencyId]: 30 }).save, 'dew_tea');
    storage.onReadSave = () => {
      stale.level = 3;
    };
    const outcome = tryBuyShownUpgrade(data, save, stale);
    storage.onReadSave = null;
    expect(outcome).toEqual({
      kind: 'changed',
      shown: { upgradeId: 'dew_tea', level: 0, nextLevel: 1, cost: dewTea.costs[0], canBuy: true },
      latest: quotePurchase(data, save, 'dew_tea'),
    });
    expect(storage.saveKeyWrites).toHaveLength(1);
  });
});
