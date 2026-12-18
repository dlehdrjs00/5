import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager } from '../src/systems/DataManager';
import {
  computeReturnGrant,
  evaluatePurchase,
  getCurrencyId,
  getNextUpgradeCost,
  getRetention,
  getUpgradeLevel,
  getUpgradeLevels,
  getWallet,
  isReturnOutcome,
  tryBuyUpgrade,
} from '../src/systems/Economy';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { GameData, ReturnOutcome } from '../src/types/gameData';

const manager = new DataManager(raw);
const data = manager.data;
const currencyId = getCurrencyId(data);

function makeSave(storage: MemoryStorage = new MemoryStorage(), saveDefault = data.hub.economy.saveDefault): SaveManager {
  return new SaveManager({ saveDefault, storageKey: saveKeyFor(data.meta.id), storage });
}

/** 상점 규칙 등을 바꾼 데이터 사본 (검증 없이 직접 구성) */
function withShop(patch: Partial<GameData['hub']['economy']['shop']>): GameData {
  const copy = manager.createRunCopy();
  Object.assign(copy.hub.economy.shop, patch);
  return copy;
}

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
