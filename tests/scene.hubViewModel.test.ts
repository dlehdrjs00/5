import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, UpgradeDef } from '../src/types/gameData';
import { DataManager } from '../src/systems/DataManager';
import { getNextUpgradeCost, purchaseTermsOf, quotePurchase } from '../src/systems/Economy';
import type { PurchaseTerms, ShownPurchaseResult } from '../src/systems/Economy';
import { GameSession } from '../src/systems/GameSession';
import type { ReturnSummary } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import { UI_TEXT, formatText } from '../src/ui/strings';
import {
  UNKNOWN_SPEAKER_COLOR,
  buildHubViewState,
  buildReturnBanner,
  buyFromShop,
  buyResultToast,
  departHintFor,
  formatUpgradeAmount,
  formatUpgradeEffect,
  hubCharacters,
  isTimeTarget,
  readHubSnapshot,
  resolveSpeakerInfo,
  shownPurchaseTerms,
  shownPurchaseToast,
  speakerHighlightId,
  upgradeTargetLabel,
} from '../src/scenes/hubViewModel';

const manager = new DataManager(raw);
const data: Readonly<GameData> = manager.data;
const currencyId = data.hub.economy.currency.id;
const PORTRAITS = { busy: false, portraitUrl: (id: string): string => `url:${id}` };

function makeSession(storage: MemoryStorage = new MemoryStorage(), dataManager: DataManager = manager): GameSession {
  const save = new SaveManager({
    saveDefault: dataManager.data.hub.economy.saveDefault,
    storageKey: saveKeyFor(dataManager.data.meta.id),
    storage,
  });
  return new GameSession(dataManager, save);
}

function upgrade(id: string): UpgradeDef {
  const def = data.upgrades.find((u) => u.id === id);
  if (def === undefined) throw new Error(`no upgrade ${id}`);
  return def;
}

function baseStats(id: string): { hp: number; shield: number; mp: number; speed: number } {
  const def = data.characters.find((c) => c.id === id);
  if (def === undefined) throw new Error(`no character ${id}`);
  return { hp: def.stats.hp, shield: def.stats.shield, mp: def.stats.mp, speed: def.stats.speed };
}

function view(session: GameSession, busy = false) {
  return buildHubViewState(data, readHubSnapshot(session), { ...PORTRAITS, busy });
}

afterEach(() => {
  GameSession.resetInstanceForTests();
  vi.restoreAllMocks();
});

describe('hubViewModel: 첫 방문 화면 상태', () => {
  it('허브·던전 문구는 데이터에서, 캐릭터는 hub.selectableIds 순서로 모두 선택 대기', () => {
    const state = view(makeSession());
    expect(state.hubName).toBe(data.hub.name);
    expect(state.location).toBe(data.hub.location);
    expect(state.description).toBe(data.hub.description);
    expect(state.dungeonName).toBe(data.dungeon.name);
    expect(state.objective).toBe(data.dungeon.objective);
    expect(state.currencyName).toBe(data.hub.economy.currency.name);
    expect(state.currency).toBe(0);
    expect(state.characters.map((c) => c.id)).toEqual(data.hub.selectableIds);
    expect(state.characters.every((c) => c.status === 'candidate')).toBe(true);
    expect(state.canDepart).toBe(false);
    expect(state.departHint).toBe(UI_TEXT.departHintNeedSelect);
    expect(state.busy).toBe(false);
  });

  it('카드는 이름·강조색·무기·스킬·마스코트를 정의에서, 포트레이트는 콜백에서 읽는다', () => {
    const state = view(makeSession());
    for (const card of state.characters) {
      const def = data.characters.find((c) => c.id === card.id);
      expect(def).toBeDefined();
      if (def === undefined) continue;
      expect(card.name).toBe(def.name);
      expect(card.accent).toBe(def.palette.accent);
      expect(card.portraitUrl).toBe(`url:${def.id}`);
      expect(card.stats).toEqual(baseStats(def.id));
      expect(card.weaponName).toBe(data.weapons.find((w) => w.id === def.startingWeaponId)?.name);
      expect(card.skillName).toBe(def.skill.name);
      expect(card.mascotName).toBe(def.mascot.name);
    }
  });

  it('상점: Lv0, 다음 비용 = costs[0], 지갑 0 이면 살 수 없음, 첫 강화 효과 문구', () => {
    const state = view(makeSession());
    expect(state.upgrades.map((r) => r.id)).toEqual(data.upgrades.map((u) => u.id));
    for (const row of state.upgrades) {
      const def = upgrade(row.id);
      expect(row.level).toBe(data.hub.economy.shop.levelStart);
      expect(row.maxLevel).toBe(def.maxLevel);
      expect(row.nextCost).toBe(def.costs[0]);
      expect(row.canBuy).toBe(false);
      expect(row.effectText.startsWith('강화하면')).toBe(true);
    }
    expect(state.upgrades.find((r) => r.id === 'dew_tea')?.effectText).toBe('강화하면 최대 HP +1');
    expect(state.upgrades.find((r) => r.id === 'mirror_polish')?.effectText).toBe('강화하면 방어막 회복 대기 -0.25초');
    expect(state.upgrades.find((r) => r.id === 'hydrangea_tea')?.effectText).toBe('강화하면 최대 MP +5');
  });

  it('스냅샷을 읽어도 저장(지갑·레벨)은 바뀌지 않는다', () => {
    const session = makeSession();
    session.save.addNumber(currencyId, 8);
    const before = { wallet: session.getCurrency(), levels: session.getUpgradeLevels() };
    const snapshot = readHubSnapshot(session);
    expect(Object.values(snapshot.purchase).every((r) => r.ok)).toBe(true);
    expect(session.getCurrency()).toBe(before.wallet);
    expect(session.getUpgradeLevels()).toEqual(before.levels);
  });
});

describe('hubViewModel: 선택 / 출격 안내', () => {
  it('선택하면 selected·keeper 상태와 조사가 붙은 안내 문구, 출격 가능', () => {
    const session = makeSession();
    session.selectCharacter('soha');
    const state = view(session);
    expect(state.characters.find((c) => c.id === 'soha')?.status).toBe('selected');
    expect(state.characters.find((c) => c.id === 'yeonha')?.status).toBe('keeper');
    expect(state.canDepart).toBe(true);
    expect(state.departHint).toBe('소하가 내려가고 연하가 찻집을 지켜요');
  });

  it('busy 면 안내 문구가 대화 대기 문구로 바뀐다', () => {
    const session = makeSession();
    session.selectCharacter('yeonha');
    const state = view(session, true);
    expect(state.busy).toBe(true);
    expect(state.departHint).toBe(UI_TEXT.departHintBusy);
  });

  it('지킴이가 없으면 혼자 출격 문구 (받침 없는 이름 → 가)', () => {
    expect(departHintFor(data, 'soha', null, false)).toBe('소하가 내려갈 준비를 마쳤어요');
    expect(departHintFor(data, null, null, false)).toBe(UI_TEXT.departHintNeedSelect);
  });

  it('허브 캐릭터 목록은 정의가 없는 id 를 건너뛴다', () => {
    const edited = structuredClone(data) as GameData;
    edited.hub.selectableIds = ['yeonha', 'nobody', 'soha'];
    expect(hubCharacters(edited).map((c) => c.id)).toEqual(['yeonha', 'soha']);
  });
});

describe('hubViewModel: 강화 상점', () => {
  it('이슬차 우리기 Lv1 구매 → 카드 HP 가 perLevel 만큼 오르고 지갑·다음 비용 갱신', () => {
    const session = makeSession();
    const dew = upgrade('dew_tea');
    session.save.addNumber(currencyId, 40);
    const result = session.buyUpgrade(dew.id);
    expect(result.ok).toBe(true);
    const state = view(session);
    for (const card of state.characters) {
      expect(card.stats.hp).toBe(baseStats(card.id).hp + dew.perLevel);
      expect(card.stats.mp).toBe(baseStats(card.id).mp);
    }
    expect(state.characters.find((c) => c.id === 'soha')?.stats.hp).toBe(13);
    expect(state.characters.find((c) => c.id === 'yeonha')?.stats.hp).toBe(9);
    expect(state.currency).toBe(40 - (dew.costs[0] ?? 0));
    const row = state.upgrades.find((r) => r.id === dew.id);
    expect(row?.level).toBe(1);
    expect(row?.nextCost).toBe(dew.costs[1]);
    expect(row?.canBuy).toBe(true);
    expect(row?.effectText).toBe('최대 HP +1 (다음 +2)');
  });

  it('최대 강화면 다음 비용 null·구매 불가·최대 문구', () => {
    const session = makeSession();
    const hyd = upgrade('hydrangea_tea');
    session.save.addNumber(currencyId, 100);
    for (let i = 0; i < hyd.maxLevel; i++) expect(session.buyUpgrade(hyd.id).ok).toBe(true);
    const row = view(session).upgrades.find((r) => r.id === hyd.id);
    expect(row?.level).toBe(hyd.maxLevel);
    expect(row?.nextCost).toBeNull();
    expect(row?.canBuy).toBe(false);
    expect(row?.effectText).toBe(`최대 MP +${hyd.perLevel * hyd.maxLevel} (최대 강화)`);
  });

  it('시간 대상(…Ms, meta.units 의 ms 키)은 초로, 그 밖은 그대로 표기한다', () => {
    const polish = upgrade('mirror_polish');
    expect(isTimeTarget(data, polish)).toBe(true);
    expect(isTimeTarget(data, upgrade('dew_tea'))).toBe(false);
    expect(isTimeTarget(data, { ...polish, target: 'characters.*.skill.cooldown' })).toBe(true);
    expect(isTimeTarget(data, { ...polish, target: 'characters.*.skill.range' })).toBe(false);
    expect(formatUpgradeAmount(data, polish, -250)).toBe(`-0.25${UI_TEXT.secondsSuffix}`);
    expect(formatUpgradeAmount(data, polish, -1000)).toBe(`-1${UI_TEXT.secondsSuffix}`);
    expect(formatUpgradeAmount(data, upgrade('dew_tea'), 3)).toBe('+3');
    expect(formatUpgradeEffect(data, polish, 1)).toBe('방어막 회복 대기 -0.25초 (다음 -0.5초)');
  });

  it('표시 이름이 없는 대상은 업그레이드 이름을 쓴다', () => {
    const dew = upgrade('dew_tea');
    expect(upgradeTargetLabel(dew)).toBe(UI_TEXT.upgradeTargets.hp);
    expect(upgradeTargetLabel({ ...dew, target: 'characters.*.stats.luck' })).toBe(dew.name);
  });

  it('구매 결과 알림: 성공(reward) · 재화 부족(부족분) · 최대(info) · 알 수 없음(warn)', () => {
    const session = makeSession();
    const dew = upgrade('dew_tea');
    const hyd = upgrade('hydrangea_tea');

    const short = buyResultToast(data, session.buyUpgrade(dew.id), { wallet: 0, level: 0 });
    expect(short).toEqual({ text: `날씨의 조각이 ${dew.costs[0]}개 부족해요`, kind: 'warn' });

    session.save.addNumber(currencyId, 20);
    const ok = buyResultToast(data, session.buyUpgrade(dew.id), { wallet: 20, level: 0 });
    expect(ok).toEqual({ text: formatText(UI_TEXT.toastBuySuccess, { name: dew.name, level: `Lv 1/${dew.maxLevel}` }), kind: 'reward' });

    session.save.addNumber(currencyId, 100);
    for (let i = 0; i < hyd.maxLevel; i++) session.buyUpgrade(hyd.id);
    const maxed = buyResultToast(data, session.buyUpgrade(hyd.id), { wallet: session.getCurrency(), level: hyd.maxLevel });
    expect(maxed).toEqual({ text: `${hyd.name}는 이미 최대 강화예요`, kind: 'info' });

    const unknown = buyResultToast(data, session.buyUpgrade('no_such_upgrade'), { wallet: 0, level: 0 });
    expect(unknown).toEqual({ text: UI_TEXT.toastBuyUnavailable, kind: 'warn' });
  });
});

describe('hubViewModel: 대화 화자 / 귀환 정산', () => {
  it('화자 정보는 이름·palette.accent·포트레이트, 모르는 화자는 기본 색', () => {
    const soha = data.characters.find((c) => c.id === 'soha');
    expect(resolveSpeakerInfo(data, 'soha', (id) => `p:${id}`)).toEqual({
      id: 'soha',
      name: soha?.name,
      color: soha?.palette.accent,
      portraitUrl: 'p:soha',
    });
    expect(resolveSpeakerInfo(data, 'narrator', () => 'x')).toEqual({
      id: 'narrator',
      name: 'narrator',
      color: UNKNOWN_SPEAKER_COLOR,
      portraitUrl: null,
    });
    expect(speakerHighlightId(data, 'yeonha')).toBe('yeonha');
    expect(speakerHighlightId(data, 'narrator')).toBeNull();
  });

  it('귀환 정산 배너: 클리어/패배 문구, 지급액·잔액·방 수, 돌아온 캐릭터 강조색', () => {
    const session = makeSession();
    session.finishRun({ outcome: 'clear', characterId: 'soha', keeperId: 'yeonha', shardsEarned: 16, roomsCleared: 4, roomsTotal: 5 });
    const clear = session.consumePendingReturn();
    expect(clear).not.toBeNull();
    const banner = buildReturnBanner(data, clear as ReturnSummary);
    expect(banner.outcome).toBe('clear');
    expect(banner.label).toBe(UI_TEXT.returnBannerLabel);
    expect(banner.title).toBe(UI_TEXT.resultClearTitle);
    expect(banner.line).toBe('소하는 무사히 물거울 찻집으로 돌아왔다');
    expect(banner.granted).toBe(16);
    expect(banner.wallet).toBe('보유 16');
    // 분모는 이번 런의 전투 방 수 — 라벨이 '전투 방' 기준임을 밝힌다
    expect(banner.rooms).toBe('정리한 전투 방 4 / 5');
    expect(banner.currencyName).toBe(data.hub.economy.currency.name);
    expect(banner.accent).toBe(data.characters.find((c) => c.id === 'soha')?.palette.accent);

    session.finishRun({ outcome: 'defeat', characterId: 'yeonha', keeperId: 'soha', shardsEarned: 9, roomsCleared: 2, roomsTotal: 5 });
    const defeat = buildReturnBanner(data, session.consumePendingReturn() as ReturnSummary);
    expect(defeat.title).toBe(UI_TEXT.resultDefeatTitle);
    expect(defeat.line).toBe('연하는 쓰러졌지만 물거울 찻집으로 돌아왔다');
    expect(defeat.wallet).toBe(`보유 ${16 + defeat.granted}`);
  });
});

describe('hubViewModel: 상점 구매 입력 — 그린 행의 조건·알림 (shownPurchaseTerms · shownPurchaseToast · buyFromShop)', () => {
  /** 원본 JSON 의 상점 규칙을 바꾼 뒤 검증을 통과하는 DataManager */
  function managerWithShop(patch: Partial<GameData['hub']['economy']['shop']>): DataManager {
    const edited = structuredClone(raw);
    Object.assign(edited.hub.economy.shop, patch);
    return new DataManager(edited);
  }

  /** 비용 경계 둘레의 잔액 (0·비용−1·비용·비용+1·넉넉함, 비용이 없으면 0·넉넉함) */
  function walletsAround(cost: number | null): number[] {
    const wallets = cost === null ? [0, 1000] : [0, cost - 1, cost, cost + 1, 1000];
    return [...new Set(wallets.filter((wallet) => wallet >= 0))];
  }

  /** economy 저장 상태에서 upgradeId 를 지금 사려 할 때의 최신 견적 (번들 데이터) */
  function latestAt(economy: Readonly<Record<string, number>>, upgradeId: string) {
    const session = makeSession();
    session.save.updateEconomy(economy);
    return quotePurchase(data, session.save, upgradeId);
  }

  it('여러 저장 상태(단계 0..max·범위 밖 저장 단계 × 잔액 × 상점 규칙)에서 그린 행의 조건 = quotePurchase 의 조건 — 그대로 누르면 입력 한 번에 판단하고(취소 없음) 알림은 기존 구매 결과 알림', () => {
    const managers: Array<[string, DataManager]> = [
      ['번들 데이터', manager],
      ['buyLevelsAtOnce 2', managerWithShop({ buyLevelsAtOnce: 2 })],
      ['requireFunds false', managerWithShop({ requireFunds: false })],
      ['rejectAtMaxLevel false', managerWithShop({ rejectAtMaxLevel: false })],
    ];
    const actual: unknown[] = [];
    const expected: unknown[] = [];
    for (const [name, dataManager] of managers) {
      const d = dataManager.data;
      for (const def of d.upgrades) {
        // 저장 단계 0..maxLevel 과 범위 밖 저장 단계(maxLevel + 1·99 — 0..maxLevel 로 클램프해서 그린다)
        const storedLevels = [...Array.from({ length: def.maxLevel + 1 }, (_, level) => level), def.maxLevel + 1, 99];
        for (const stored of storedLevels) {
          const level = Math.min(stored, def.maxLevel);
          for (const wallet of walletsAround(getNextUpgradeCost(def, level))) {
            const session = makeSession(new MemoryStorage(), dataManager);
            session.save.updateEconomy({ [currencyId]: wallet, [def.id]: stored });
            const state = buildHubViewState(d, readHubSnapshot(session), PORTRAITS);
            const row = state.upgrades.find((r) => r.id === def.id);
            const label = `${name} · ${def.id} 저장 ${stored} · 잔액 ${wallet}`;
            const latest = quotePurchase(d, session.save, def.id);
            // 그린 화면 그대로 한 번 누른다 (HubScene.handleBuy 와 같은 경로)
            const pressed = buyFromShop(session, state.upgrades, def.id);
            actual.push({
              label,
              level: row?.level,
              terms: row === undefined ? null : shownPurchaseTerms(d, row),
              kind: pressed.purchase?.kind ?? null,
              toast: pressed.toast,
            });
            expected.push({
              label,
              level,
              terms: purchaseTermsOf(latest),
              kind: 'matched',
              toast: buyResultToast(d, latest.result, { wallet, level }),
            });
          }
        }
      }
    }
    expect(actual).toEqual(expected);
  });

  it('shownPurchaseToast: changed 는 최신 조건과 상관없이 「강화 정보가 바뀌었어요. 다시 확인해 주세요.」(warn) — 성공·재화 부족·최대 알림이 아니다', () => {
    const shown: PurchaseTerms = { upgradeId: 'dew_tea', level: 0, nextLevel: 1, cost: upgrade('dew_tea').costs[0], canBuy: true };
    const changedToast = { text: '강화 정보가 바뀌었어요. 다시 확인해 주세요.', kind: 'warn' };
    // 최신 조건이 살 수 있음(48·2단계) / 재화 부족(7·2단계) / 최대 단계여도 같은 안내
    const latests = [
      latestAt({ [currencyId]: 48, dew_tea: 2 }, 'dew_tea'),
      latestAt({ [currencyId]: 7, dew_tea: 2 }, 'dew_tea'),
      latestAt({ [currencyId]: 48, dew_tea: upgrade('dew_tea').maxLevel }, 'dew_tea'),
    ];
    expect(latests.map((latest) => latest.result.ok || latest.result.reason)).toEqual([true, 'insufficientFunds', 'maxLevel']);
    for (const latest of latests) expect(shownPurchaseToast(data, { kind: 'changed', shown, latest })).toEqual(changedToast);
    expect(UI_TEXT.toastBuyChanged).toBe(changedToast.text);
  });

  it('shownPurchaseToast: matched 는 판단에 쓴 최신 값으로 — 성공(reward)·재화 부족분(최신 비용 − 최신 잔액)·최대(info)·알 수 없음(warn)', () => {
    const matched = (economy: Readonly<Record<string, number>>, upgradeId: string): ShownPurchaseResult => {
      const latest = latestAt(economy, upgradeId);
      return { kind: 'matched', result: latest.result, latest };
    };
    const dew = upgrade('dew_tea');
    expect(shownPurchaseToast(data, matched({ [currencyId]: 30 }, 'dew_tea'))).toEqual({
      text: `${dew.name} 강화! Lv 1/${dew.maxLevel}`,
      kind: 'reward',
    });
    // 2단계 비용 16 − 잔액 7 = 9 (구매 전에 따로 읽은 값이 아니라 거래 안에서 판단에 쓴 최신 비용·잔액)
    expect(shownPurchaseToast(data, matched({ [currencyId]: 7, dew_tea: 2 }, 'dew_tea'))).toEqual({
      text: `날씨의 조각이 ${dew.costs[2] - 7}개 부족해요`,
      kind: 'warn',
    });
    expect(shownPurchaseToast(data, matched({ [currencyId]: 30, hydrangea_tea: 2 }, 'hydrangea_tea'))).toEqual({
      text: '수국 찻잔 빚기는 이미 최대 강화예요',
      kind: 'info',
    });
    expect(shownPurchaseToast(data, matched({ [currencyId]: 30 }, 'golden_teapot'))).toEqual({ text: '지금은 강화할 수 없어요', kind: 'warn' });
  });

  it('buyFromShop: 그린 행에 그 강화가 없으면(아직 그리지 않음·다른 강화의 행뿐·알 수 없는 id) 사지 않고 「지금은 강화할 수 없어요」(warn)', () => {
    const storage = new MemoryStorage();
    const session = makeSession(storage);
    session.save.addNumber(currencyId, 100);
    const stored = storage.getItem(saveKeyFor(data.meta.id));
    const buyShown = vi.spyOn(session, 'buyShownUpgrade');
    const buyPlain = vi.spyOn(session, 'buyUpgrade');
    const rows = view(session).upgrades;
    const unavailable = { purchase: null, toast: { text: '지금은 강화할 수 없어요', kind: 'warn' } };

    expect(buyFromShop(session, [], 'dew_tea')).toEqual(unavailable);
    expect(buyFromShop(session, rows.filter((row) => row.id !== 'dew_tea'), 'dew_tea')).toEqual(unavailable);
    expect(buyFromShop(session, rows, 'golden_teapot')).toEqual(unavailable);

    expect({ buyShown: buyShown.mock.calls.length, buyPlain: buyPlain.mock.calls.length }).toEqual({ buyShown: 0, buyPlain: 0 });
    expect({
      wallet: session.getCurrency(),
      levels: session.getUpgradeLevels(),
      stored: storage.getItem(saveKeyFor(data.meta.id)),
    }).toEqual({ wallet: 100, levels: { dew_tea: 0, mirror_polish: 0, hydrangea_tea: 0 }, stored });
  });
});
