import { afterEach, describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, UpgradeDef } from '../src/types/gameData';
import { DataManager } from '../src/systems/DataManager';
import { GameSession } from '../src/systems/GameSession';
import type { ReturnSummary } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import { UI_TEXT, formatText } from '../src/ui/strings';
import {
  UNKNOWN_SPEAKER_COLOR,
  buildHubViewState,
  buildReturnBanner,
  buyResultToast,
  departHintFor,
  formatUpgradeAmount,
  formatUpgradeEffect,
  hubCharacters,
  isTimeTarget,
  readHubSnapshot,
  resolveSpeakerInfo,
  speakerHighlightId,
  upgradeTargetLabel,
} from '../src/scenes/hubViewModel';

const manager = new DataManager(raw);
const data: Readonly<GameData> = manager.data;
const currencyId = data.hub.economy.currency.id;
const PORTRAITS = { busy: false, portraitUrl: (id: string): string => `url:${id}` };

function makeSession(): GameSession {
  const save = new SaveManager({
    saveDefault: data.hub.economy.saveDefault,
    storageKey: saveKeyFor(data.meta.id),
    storage: new MemoryStorage(),
  });
  return new GameSession(manager, save);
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
