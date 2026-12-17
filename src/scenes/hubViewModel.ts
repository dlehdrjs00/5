/**
 * 허브(물거울 찻집) 뷰모델 — HubScene 이 세션 상태를 UI 가 그릴 값(HubViewState·화자 정보·알림 문구)으로 바꾸는 순수 함수 모음.
 *
 * - Phaser 와 DOM 에 의존하지 않는다 (vitest node 환경에서 그대로 테스트한다).
 * - 이름·수치·색·대사는 모두 게임 데이터(GameData)와 세션 스냅샷(HubSnapshot)에서 읽고,
 *   화면 고정 문구만 UI_TEXT(src/ui/strings.ts)에서 가져온다.
 * - 카드 스탯은 업그레이드를 적용한 미리보기 데이터(GameSession.previewRunData)에서 읽는다
 *   (예: 이슬차 우리기 Lv1 → 소하 HP 12 → 13).
 * - 강화 효과 문구의 단위는 대상 경로에서 유도한다: 마지막 키가 meta.units.timeSuffix('Ms')로 끝나거나
 *   meta.units 에서 'ms' 단위인 키(cooldown·duration)면 초 단위로 바꿔 보여 준다.
 */
import type { CharacterDef, GameData, MetaUnits, UpgradeDef } from '../types/gameData';
import type { BuyResult } from '../systems/Economy';
import { evaluatePurchase, getNextUpgradeCost } from '../systems/Economy';
import type { GameSession, ReturnSummary } from '../systems/GameSession';
import { clampUpgradeLevel, upgradeBonusAt } from '../systems/UpgradeApplier';
import type {
  HubCharacterCard,
  HubCharacterStatus,
  HubUpgradeRow,
  HubViewState,
  SpeakerInfo,
  ToastKind,
} from '../ui/uiTypes';
import type { HubReturnBanner } from '../ui/HubView';
import { formatUpgradeLevel } from '../ui/HubView';
import { UI_TEXT, formatText, josa } from '../ui/strings';

/** 데이터에 없는 화자의 이름표 색 (UI 테두리 색 변수) */
export const UNKNOWN_SPEAKER_COLOR = 'var(--ss-border)';

/** 초 단위 표시 소수 자릿수 (0.25초 단위까지) */
const SECONDS_DIGITS = 2;

/** HubScene 이 세션에서 읽어 온 허브 상태 (뷰모델 입력) */
export interface HubSnapshot {
  selectedId: string | null;
  keeperId: string | null;
  /** 지갑 잔액 (hub.economy.currency) */
  wallet: number;
  /** 업그레이드 id → 현재 레벨 */
  levels: Readonly<Record<string, number>>;
  /** 업그레이드 id → 지금 구매하면 어떻게 되는가 (Economy.evaluatePurchase, 저장 불변) */
  purchase: Readonly<Record<string, BuyResult>>;
  /** 업그레이드를 적용한 런 데이터 미리보기 (카드 스탯) */
  preview: Readonly<GameData>;
}

export interface HubViewBuildOptions {
  /** 대화·출격 연출 중이면 true (버튼 비활성) */
  busy: boolean;
  /** 캐릭터 id → 포트레이트 data URL (없으면 빈 문자열 → 이름 첫 글자 대체 표시) */
  portraitUrl(characterId: string): string;
}

/** 허브 알림 한 건 (Toasts.show 인자) */
export interface HubToast {
  text: string;
  kind: ToastKind;
}

/** 세션의 현재 허브 상태를 읽는다 (저장을 바꾸지 않는다) */
export function readHubSnapshot(session: GameSession): HubSnapshot {
  const data = session.data;
  const selectedId = session.selectedCharacterId;
  const purchase: Record<string, BuyResult> = {};
  for (const upgrade of data.upgrades) purchase[upgrade.id] = evaluatePurchase(data, session.save, upgrade.id);
  return {
    selectedId,
    keeperId: session.keeperFor(selectedId),
    wallet: session.getCurrency(),
    levels: session.getUpgradeLevels(),
    purchase,
    preview: session.previewRunData(),
  };
}

// ---------------------------------------------------------------------------
// 캐릭터
// ---------------------------------------------------------------------------

/** 허브에 서는 캐릭터 정의 (hub.selectableIds 순서, 정의가 없는 id 는 건너뛴다) */
export function hubCharacters(data: Readonly<GameData>): CharacterDef[] {
  const out: CharacterDef[] = [];
  for (const id of data.hub.selectableIds) {
    const def = data.characters.find((c) => c.id === id);
    if (def !== undefined) out.push(def);
  }
  return out;
}

/** 캐릭터 이름 (정의가 없으면 id 그대로) */
export function characterName(data: Readonly<GameData>, characterId: string): string {
  return data.characters.find((c) => c.id === characterId)?.name ?? characterId;
}

/** 선택/지킴이/선택 대기 상태 (firstSelection = playerChoice 인 첫 방문은 모두 선택 대기) */
export function characterStatusOf(
  characterId: string,
  selectedId: string | null,
  keeperId: string | null,
): HubCharacterStatus {
  if (characterId === selectedId) return 'selected';
  if (characterId === keeperId) return 'keeper';
  return 'candidate';
}

/** 캐릭터 카드. 스탯은 업그레이드 미리보기(preview)에서, 나머지는 원본 정의에서 읽는다 */
export function buildCharacterCard(
  data: Readonly<GameData>,
  preview: Readonly<GameData>,
  def: CharacterDef,
  status: HubCharacterStatus,
  portraitUrl: string,
): HubCharacterCard {
  const stats = (preview.characters.find((c) => c.id === def.id) ?? def).stats;
  const weapon = data.weapons.find((w) => w.id === def.startingWeaponId);
  return {
    id: def.id,
    name: def.name,
    nameEn: def.nameEn,
    title: def.title,
    style: def.style,
    role: def.role,
    keywords: [...def.keywords],
    accent: def.palette.accent,
    portraitUrl,
    status,
    stats: { hp: stats.hp, shield: stats.shield, mp: stats.mp, speed: stats.speed },
    weaponName: weapon?.name ?? def.startingWeaponId,
    skillName: def.skill.name,
    skillDescription: def.skill.description,
    mascotName: def.mascot.name,
  };
}

// ---------------------------------------------------------------------------
// 강화 상점
// ---------------------------------------------------------------------------

/** 대상 경로의 마지막 키 (예: 'characters.*.stats.hp' → 'hp') */
export function upgradeTargetKey(upgrade: UpgradeDef): string {
  const segments = upgrade.target.split('.');
  return segments[segments.length - 1] ?? upgrade.target;
}

/** 대상 값이 밀리초 단위인가 (키 접미사 meta.units.timeSuffix, 또는 meta.units 에서 'ms' 로 정의된 키) */
export function isTimeTarget(data: Readonly<GameData>, upgrade: UpgradeDef): boolean {
  const units = data.meta.units;
  const key = upgradeTargetKey(upgrade);
  if (key.length > units.timeSuffix.length && key.endsWith(units.timeSuffix)) return units.duration === 'ms';
  if (!Object.hasOwn(units, key)) return false;
  return units[key as keyof MetaUnits] === 'ms';
}

/** 효과 대상의 표시 이름 (UI_TEXT.upgradeTargets, 없으면 업그레이드 이름) */
export function upgradeTargetLabel(upgrade: UpgradeDef): string {
  const labels: Readonly<Record<string, string>> = UI_TEXT.upgradeTargets;
  const key = upgradeTargetKey(upgrade);
  return Object.hasOwn(labels, key) ? (labels[key] ?? upgrade.name) : upgrade.name;
}

/** 소수 자릿수를 제한하고 끝의 0 을 지운다 (0.25 → '0.25', 0.5 → '0.5', 1 → '1') */
function trimNumber(value: number, digits: number): string {
  return String(Number(value.toFixed(digits)));
}

/** 누적 효과량 표기 (부호 포함). 시간 대상은 ms → 초 (예: -250 → '-0.25초') */
export function formatUpgradeAmount(data: Readonly<GameData>, upgrade: UpgradeDef, amount: number): string {
  const sign = amount < 0 ? '-' : '+';
  const magnitude = Math.abs(amount);
  if (isTimeTarget(data, upgrade)) {
    return `${sign}${trimNumber(magnitude / 1000, SECONDS_DIGITS)}${UI_TEXT.secondsSuffix}`;
  }
  return `${sign}${trimNumber(magnitude, SECONDS_DIGITS)}`;
}

/** 한 번 구매로 오르는 레벨 수 (shop.buyLevelsAtOnce, Economy.evaluatePurchase 와 같은 해석) */
function buyStep(data: Readonly<GameData>): number {
  return Math.max(1, Math.floor(data.hub.economy.shop.buyLevelsAtOnce));
}

/**
 * 강화 효과 문구 — 현재 누적 효과(perLevel × level)와 다음 단계 효과.
 * 예) Lv0 '강화하면 최대 HP +1' / Lv1 '최대 HP +1 (다음 +2)' / 최대 '최대 HP +5 (최대 강화)'
 */
export function formatUpgradeEffect(data: Readonly<GameData>, upgrade: UpgradeDef, level: number): string {
  const current = clampUpgradeLevel(upgrade, level);
  const label = upgradeTargetLabel(upgrade);
  const amountAt = (lv: number): string => formatUpgradeAmount(data, upgrade, upgradeBonusAt(upgrade, lv));
  if (current >= upgrade.maxLevel) {
    return formatText(UI_TEXT.upgradeEffectMaxed, { label, current: amountAt(current) });
  }
  const next = amountAt(current + buyStep(data));
  if (current <= 0) return formatText(UI_TEXT.upgradeEffectFirst, { label, next });
  return formatText(UI_TEXT.upgradeEffectNext, { label, current: amountAt(current), next });
}

/** 상점 한 줄 */
export function buildUpgradeRow(
  data: Readonly<GameData>,
  upgrade: UpgradeDef,
  level: number,
  purchase: BuyResult | undefined,
): HubUpgradeRow {
  const current = clampUpgradeLevel(upgrade, level);
  return {
    id: upgrade.id,
    name: upgrade.name,
    description: upgrade.description,
    level: current,
    maxLevel: upgrade.maxLevel,
    nextCost: getNextUpgradeCost(upgrade, current),
    canBuy: purchase?.ok === true,
    effectText: formatUpgradeEffect(data, upgrade, current),
  };
}

// ---------------------------------------------------------------------------
// 화면 상태
// ---------------------------------------------------------------------------

/** 출격 버튼 보조 문구 */
export function departHintFor(
  data: Readonly<GameData>,
  selectedId: string | null,
  keeperId: string | null,
  busy: boolean,
): string {
  if (busy) return UI_TEXT.departHintBusy;
  if (selectedId === null) return UI_TEXT.departHintNeedSelect;
  const selected = josa(characterName(data, selectedId), '이/가');
  if (keeperId === null) return formatText(UI_TEXT.departHintReadySolo, { selected });
  return formatText(UI_TEXT.departHintReadyWith, { selected, keeper: josa(characterName(data, keeperId), '이/가') });
}

/** HubView 가 그릴 전체 상태 */
export function buildHubViewState(
  data: Readonly<GameData>,
  snapshot: HubSnapshot,
  opts: HubViewBuildOptions,
): HubViewState {
  const characters = hubCharacters(data).map((def) =>
    buildCharacterCard(
      data,
      snapshot.preview,
      def,
      characterStatusOf(def.id, snapshot.selectedId, snapshot.keeperId),
      opts.portraitUrl(def.id),
    ),
  );
  const upgrades = data.upgrades.map((upgrade) =>
    buildUpgradeRow(data, upgrade, snapshot.levels[upgrade.id] ?? data.hub.economy.shop.levelStart, snapshot.purchase[upgrade.id]),
  );
  return {
    hubName: data.hub.name,
    location: data.hub.location,
    description: data.hub.description,
    dungeonName: data.dungeon.name,
    objective: data.dungeon.objective,
    currencyName: data.hub.economy.currency.name,
    currency: snapshot.wallet,
    characters,
    upgrades,
    canDepart: snapshot.selectedId !== null,
    departHint: departHintFor(data, snapshot.selectedId, snapshot.keeperId, opts.busy),
    busy: opts.busy,
  };
}

// ---------------------------------------------------------------------------
// 대화
// ---------------------------------------------------------------------------

/** 대화창 이름표 정보 (이름·강조색 = palette.accent·포트레이트) */
export function resolveSpeakerInfo(
  data: Readonly<GameData>,
  speakerId: string,
  portraitUrl: (characterId: string) => string | null,
): SpeakerInfo {
  const def = data.characters.find((c) => c.id === speakerId);
  if (def === undefined) return { id: speakerId, name: speakerId, color: UNKNOWN_SPEAKER_COLOR, portraitUrl: null };
  return { id: def.id, name: def.name, color: def.palette.accent, portraitUrl: portraitUrl(def.id) };
}

/** 화자 강조 대상 (허브에 서 있는 캐릭터면 그 id, 아니면 null = 포트레이트 모두 보통) */
export function speakerHighlightId(data: Readonly<GameData>, speakerId: string): string | null {
  return data.hub.selectableIds.includes(speakerId) ? speakerId : null;
}

// ---------------------------------------------------------------------------
// 알림
// ---------------------------------------------------------------------------

/** 구매 결과 알림. before = 구매 직전의 지갑·레벨 (실패 사유 문구에 부족분을 넣는다) */
export function buyResultToast(
  data: Readonly<GameData>,
  result: BuyResult,
  before: { wallet: number; level: number },
): HubToast {
  const upgrade = data.upgrades.find((u) => u.id === result.upgradeId);
  if (result.ok) {
    const name = upgrade?.name ?? result.upgradeId;
    const level = formatUpgradeLevel(result.newLevel, upgrade?.maxLevel ?? result.newLevel);
    return { text: formatText(UI_TEXT.toastBuySuccess, { name, level }), kind: 'reward' };
  }
  switch (result.reason) {
    case 'insufficientFunds': {
      const cost = upgrade === undefined ? null : getNextUpgradeCost(upgrade, before.level);
      if (cost === null) return { text: UI_TEXT.toastBuyUnavailable, kind: 'warn' };
      const currency = josa(data.hub.economy.currency.name, '이/가');
      return { text: formatText(UI_TEXT.toastBuyShort, { currency, amount: Math.max(1, cost - before.wallet) }), kind: 'warn' };
    }
    case 'maxLevel':
      return {
        text: formatText(UI_TEXT.toastBuyMaxed, { name: josa(upgrade?.name ?? result.upgradeId, '은/는') }),
        kind: 'info',
      };
    case 'unknownUpgrade':
    case 'noCost':
      return { text: UI_TEXT.toastBuyUnavailable, kind: 'warn' };
    default: {
      const unknownReason: never = result.reason;
      return { text: `${UI_TEXT.toastBuyUnavailable} (${String(unknownReason)})`, kind: 'warn' };
    }
  }
}

/** 귀환 정산 배너 (허브 입장 시 consumePendingReturn 결과) */
export function buildReturnBanner(data: Readonly<GameData>, summary: ReturnSummary): HubReturnBanner {
  const { result } = summary;
  const def = data.characters.find((c) => c.id === result.characterId);
  const name = josa(def?.name ?? result.characterId, '은/는');
  const hub = josa(data.hub.name, '으로/로');
  const clear = result.outcome === 'clear';
  return {
    outcome: result.outcome,
    label: UI_TEXT.returnBannerLabel,
    title: clear ? UI_TEXT.resultClearTitle : UI_TEXT.resultDefeatTitle,
    line: formatText(clear ? UI_TEXT.returnClearLine : UI_TEXT.returnDefeatLine, { name, hub }),
    currencyName: data.hub.economy.currency.name,
    granted: summary.granted,
    wallet: formatText(UI_TEXT.returnWallet, { wallet: summary.walletAfter }),
    rooms: formatText(UI_TEXT.returnRooms, { cleared: result.roomsCleared, total: result.roomsTotal }),
    accent: def?.palette.accent ?? null,
  };
}
