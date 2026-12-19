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
 * - 키보드 조작: 키 → 허브 동작 배치(buildHubKeyMap 등)는 순수 모듈 systems/hubKeys 에 있고 여기서 그대로 다시 내보낸다
 *   (데이터 검증도 같은 배치를 쓴다). 키 해석과 입력 가드(pressHubKey·resolveHubKey·departKeyAllowed·departKeyReady,
 *   구매 취소 뒤 조용한 구간 buyInputQuiet), 선택·상점 커서 이동(stepCharacterSelection·stepShopFocus), 키캡(hubKeyCaps),
 *   대사 진행 키(hubDialogueAdvanceCodes)는 이 파일의 순수 함수다.
 * - 저장 상태 알림(nextSaveNotices)은 페이지 세션당 한 번만 띄우도록 "이미 띄운 알림" 기록을 주고받는다.
 * - 강화 구매 입력(buyFromShop)만 세션을 통해 저장을 바꾼다 — 마우스·키보드 구매가 함께 쓰는 HubScene 의 구매 판단을
 *   씬 밖에서 테스트할 수 있게 여기에 둔다. 마지막으로 그린 상점 행의 조건(shownPurchaseTerms)으로 사고,
 *   구매 순간 최신 조건과 다르거나 그 거래가 기록하지 못한 진행을 버렸으면 사지 않고 안내한다 (GameSession.buyShownUpgrade).
 */
import type { CharacterDef, GameData, MetaUnits, Rules, UpgradeDef } from '../types/gameData';
import type { DialogueContext } from '../systems/DialogueManager';
import type { BuyResult, PurchaseTerms, ShownPurchaseResult } from '../systems/Economy';
import {
  evaluatePurchase,
  findUpgradeDef,
  getBuyLevelStep,
  getNextUpgradeCost,
  getNextUpgradeLevel,
} from '../systems/Economy';
import type { GameSession, ReturnSummary } from '../systems/GameSession';
import type { HubKeyAction, HubKeyBinding, HubKeyMap } from '../systems/hubKeys';
import { hubKeyActionFor, hubKeyCodesOf } from '../systems/hubKeys';
import { clampUpgradeLevel, upgradeBonusAt } from '../systems/UpgradeApplier';
import type {
  HubCharacterCard,
  HubCharacterStatus,
  HubUpgradeRow,
  HubViewState,
  SpeakerInfo,
  ToastKind,
} from '../ui/uiTypes';
import { DIALOGUE_DEFAULT_ADVANCE_CODES } from '../ui/DialogueBox';
import type { HubKeyCaps, HubReturnBanner } from '../ui/HubView';
import { formatUpgradeLevel } from '../ui/HubView';
import { UI_TEXT, formatText, josa } from '../ui/strings';

// 허브 키 배치 (systems/hubKeys) — 기존 import 경로(hubViewModel)를 그대로 쓸 수 있게 다시 내보낸다
export type {
  HubKeyAction,
  HubKeyBinding,
  HubKeyCodes,
  HubKeyGap,
  HubKeyLayoutName,
  HubKeyMap,
} from '../systems/hubKeys';
export {
  HUB_AUX_KEYS,
  buildHubKeyMap,
  findHubKeyGaps,
  hubDataKeys,
  hubKeyActionFor,
  hubKeyCodesOf,
  isHubKey,
} from '../systems/hubKeys';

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
  const next = amountAt(current + getBuyLevelStep(data));
  if (current <= 0) return formatText(UI_TEXT.upgradeEffectFirst, { label, next });
  return formatText(UI_TEXT.upgradeEffectNext, { label, current: amountAt(current), next });
}

/**
 * 화면에 그린 상점 한 줄이 보여 준 구매 조건 — 구매 입력 때 그대로 넘겨 구매 순간 최신 조건과 비교한다.
 * 현재 단계·비용·구매 가능 여부는 행에 그린 값이고, 구매할 단계는 그 단계에서 한 번 사면 오를 단계다
 * (Economy.quotePurchase 와 같은 계산 — 저장이 그대로면 구매 순간의 최신 조건과 같다).
 */
export function shownPurchaseTerms(data: Readonly<GameData>, row: Readonly<HubUpgradeRow>): PurchaseTerms {
  const upgrade = findUpgradeDef(data, row.id);
  return {
    upgradeId: row.id,
    level: row.level,
    nextLevel: upgrade === undefined ? null : getNextUpgradeLevel(data, upgrade, row.level),
    cost: row.nextCost,
    canBuy: row.canBuy,
  };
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

/**
 * 입장 대사 문맥 (DialogueManager.pickHubArrival 인자).
 * - 귀환이면 이번 런의 출격자(summary.result.characterId)와 결과로 고른다. 입장 때 applyDefaultSelection 이
 *   직전 지킴이를 선택해 두므로, 현재 선택으로 고르면 출격하지 않은 캐릭터의 귀환 대사가 나온다.
 * - 귀환이 아니면 현재 선택(첫 방문이면 null)으로 hubEnter 를 고른다.
 */
export function arrivalDialogueContext(summary: ReturnSummary | null, selectedId: string | null): DialogueContext {
  if (summary === null) return { selectedCharacterId: selectedId, outcome: null };
  return { selectedCharacterId: summary.result.characterId, outcome: summary.result.outcome };
}

/**
 * 허브 대사 진행 키 (DialogueBox 옵션 advanceCodes) — 대화창 기본 진행 키(DIALOGUE_DEFAULT_ADVANCE_CODES:
 * Space·Enter·NumpadEnter)에 데이터의 상호작용·공격 키(meta.rules.defaultKeys.interact·attack)를 중복 없이 더한다.
 */
export function hubDialogueAdvanceCodes(rules: Rules): string[] {
  const codes: string[] = [];
  for (const code of [...DIALOGUE_DEFAULT_ADVANCE_CODES, rules.defaultKeys.interact, rules.defaultKeys.attack]) {
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

// ---------------------------------------------------------------------------
// 알림
// ---------------------------------------------------------------------------

/**
 * 구매 결과 알림. before = 구매를 판단한 지갑·레벨 (재화 부족 문구의 부족분 = 그 레벨의 비용 − 그 지갑).
 * 상점 입력은 shownPurchaseToast 가 구매 거래 안에서 판단에 쓴 최신 값(latest)을 넘긴다 — 거래 밖에서 미리 읽은 값은
 * 읽기 복구·다른 탭의 변경 뒤에 낡을 수 있다.
 */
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

/**
 * 화면 조건 구매 결과 알림.
 * - changed(조건이 바뀌었거나 구매 거래가 기록하지 못한 진행을 버려 사지 않았다): '강화 정보가 바뀌었어요. 다시 확인해 주세요.'
 *   — 성공·재화 부족 알림은 띄우지 않는다.
 * - matched: buyResultToast. 재화 부족분은 판단에 쓴 최신 비용·잔액(latest)으로 계산한다 (구매 전에 따로 읽은 값이 아니다).
 */
export function shownPurchaseToast(data: Readonly<GameData>, purchase: ShownPurchaseResult): HubToast {
  if (purchase.kind === 'changed') return { text: UI_TEXT.toastBuyChanged, kind: 'warn' };
  return buyResultToast(data, purchase.result, { wallet: purchase.latest.wallet, level: purchase.latest.level });
}

/** 상점 구매 입력 한 번의 결과 (buyFromShop) */
export interface ShopBuyOutcome {
  /** 세션 구매 결과 (그린 행이 없어 사지 않았으면 null) */
  purchase: ShownPurchaseResult | null;
  /** 띄울 알림 */
  toast: HubToast;
}

/**
 * 강화 상점 구매 입력 한 번 — 마우스 값 버튼 클릭과 키보드 구매가 함께 쓰는 경로 (HubScene.handleBuy).
 * 마지막으로 화면에 그린 행(shownRows) 가운데 upgradeId 행의 조건으로 GameSession.buyShownUpgrade 를 부른다:
 * 같은 저장 거래 안에서 최신 원본을 반영한 조건과 비교해 같으면 기존처럼 한 번에 사고, 다르거나 그 거래의 원본 확인이
 * 기록하지 못한 이 세션의 진행을 버렸으면 사지 않는다('changed').
 * 호출한 쪽은 결과와 상관없이 곧바로 화면을 다시 그린다 — 취소했으면 갱신된 화면을 본 뒤 새로 누른 입력으로만 다시 산다
 * (이 함수와 씬은 취소한 입력을 보관하거나 재시도하지 않는다. 씬은 취소 뒤 HUB_INPUT_GUARD.buyChangedQuietMs 안의 구매 입력을
 * 버린다 — buyInputQuiet). 그린 행이 없으면 사지 않고 '지금은 강화할 수 없어요'.
 */
export function buyFromShop(session: GameSession, shownRows: readonly HubUpgradeRow[], upgradeId: string): ShopBuyOutcome {
  const row = shownRows.find((r) => r.id === upgradeId);
  if (row === undefined) return { purchase: null, toast: { text: UI_TEXT.toastBuyUnavailable, kind: 'warn' } };
  const purchase = session.buyShownUpgrade(shownPurchaseTerms(session.data, row));
  return { purchase, toast: shownPurchaseToast(session.data, purchase) };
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

// ---------------------------------------------------------------------------
// 키보드 조작 — 키 배치(HubKeyMap)는 systems/hubKeys, 여기서는 키 해석과 확정 키 가드
// ---------------------------------------------------------------------------

/** 키 및 터치 확정 입력 가드 (연출 값 — 게임 규칙 수치가 아니다) */
export const HUB_INPUT_GUARD = {
  /**
   * idle 에 들어온 뒤 확정 키(출격·대화·구매)를 받지 않는 시간.
   * 대사·결과 화면을 넘기던 연타(E·Enter·J)가 idle 이 되자마자 출격·대화·구매로 새지 않게 한다.
   */
  settleMs: 700,
  /**
   * 출격 키의 조용한 구간 — 출격 키(서랍이 닫혀 있을 때의 상호작용 키)는 직전 출격 키 입력에서 이만큼 지난 뒤에
   * 새로 누른 것만 출격한다. idle 에서 누른 출격 키는 가드·정산 배너·조용한 구간 때문에 버려져도 모두 기록하므로
   * (pressHubKey), 결과 화면·대사부터 이어진 연타는 가드와 배너가 끝난 뒤에도 출격으로 새지 않는다.
   * 400ms: 연타 간격(약 60~150ms)의 2.5배를 넘어 손이 잠깐 머뭇거린 연타도 이어진 연타로 보고, 반응을 보고 일부러
   * 다시 누르는 간격(시각 반응 약 250ms 에 다시 누르는 동작이 더해져 보통 0.5초 안팎)보다는 짧다.
   */
  departQuietMs: 400,
  /**
   * 구매 취소 뒤의 조용한 구간 — 상점 구매 입력이 'changed'(조건이 바뀌었거나 구매 거래가 기록하지 못한 진행을 버림)로
   * 취소되면, 그 뒤 이만큼 지나기 전에 들어온 구매 입력(마우스 값 버튼·키보드 구매 공통, 어느 줄이든)은 버린다.
   * 버린 입력도 시각을 남기므로(buyInputQuiet 를 쓰는 HubScene.handleBuy) 연타가 이어지는 동안은 계속 버리고, 손을 멈췄다가
   * 새로 누른 입력만 산다 — 더블클릭·연타의 다음 입력이 사람이 아직 보지 못한 갱신 조건으로 사지 않게.
   * 400ms: departQuietMs 와 같은 근거 — 연타 간격(약 60~150ms)의 2.5배를 넘고, 바뀐 값을 보고 일부러 다시 누르는 간격
   * (시각 반응 약 250ms 에 다시 누르는 동작이 더해져 보통 0.5초 안팎)보다는 짧다. 직전 취소가 없는 구매에는 걸지 않는다.
   */
  buyChangedQuietMs: 400,
} as const;

/** idle 에 들어온 뒤 가드 시간이 지났는가 (idle 이 아니면 false). 정확히 guardMs 가 지난 순간부터 true */
export function hubInputSettled(
  idleSinceMs: number | null,
  nowMs: number,
  guardMs: number = HUB_INPUT_GUARD.settleMs,
): boolean {
  if (idleSinceMs === null) return false;
  return nowMs - idleSinceMs >= guardMs;
}

/**
 * 직전 출격 키 입력에서 조용한 구간이 지났는가. 기록이 없으면(null) true, 정확히 quietMs 가 지난 순간부터 true.
 */
export function departKeyQuiet(
  lastDepartKeyAtMs: number | null,
  nowMs: number,
  quietMs: number = HUB_INPUT_GUARD.departQuietMs,
): boolean {
  if (lastDepartKeyAtMs === null) return true;
  return nowMs - lastDepartKeyAtMs >= quietMs;
}

/**
 * 구매 입력을 지금 받아도 되는가 — 직전 구매 취소('changed') 또는 그 뒤 버린 구매 입력의 시각(lastBuyChangedAtMs)에서
 * 조용한 구간(HUB_INPUT_GUARD.buyChangedQuietMs)이 지났을 때 true. 기록이 없으면(null — 직전 구매가 취소되지 않았다) true,
 * 정확히 quietMs 가 지난 순간부터 true.
 * 씬(HubScene.handleBuy — 마우스·키보드 공통)은 false 면 그 입력을 버리고 기록을 nowMs 로 갱신하며(연타가 이어지면 계속 버린다),
 * 구매를 판단한 뒤에는 취소면 그 시각을, 아니면 null 을 남긴다.
 */
export function buyInputQuiet(
  lastBuyChangedAtMs: number | null,
  nowMs: number,
  quietMs: number = HUB_INPUT_GUARD.buyChangedQuietMs,
): boolean {
  if (lastBuyChangedAtMs === null) return true;
  return nowMs - lastBuyChangedAtMs >= quietMs;
}

/**
 * 출격 키(상호작용 키)로 출격해도 되는가 — idle 진입 후 가드 시간이 지났고, 귀환 정산 배너가 떠 있지 않고,
 * 직전 출격 키 입력(lastDepartKeyAtMs)에서 조용한 구간이 지났을 때. 귀환 직후에는 배너가 사라질 때까지 가드가 늘어난다.
 * lastDepartKeyAtMs 를 넘기지 않으면(null) 조용한 구간은 따지지 않는다. 출격 버튼(마우스)에는 적용하지 않는다.
 */
export function departKeyAllowed(
  idleSinceMs: number | null,
  nowMs: number,
  returnBannerVisible: boolean,
  guardMs: number = HUB_INPUT_GUARD.settleMs,
  lastDepartKeyAtMs: number | null = null,
  quietMs: number = HUB_INPUT_GUARD.departQuietMs,
): boolean {
  return (
    !returnBannerVisible &&
    hubInputSettled(idleSinceMs, nowMs, guardMs) &&
    departKeyQuiet(lastDepartKeyAtMs, nowMs, quietMs)
  );
}

/** 키 해석에 쓰는 허브 상태 */
export interface HubKeyState {
  /** 이번 idle 에 들어온 시각(ms). idle 이 아니면(대사·연출 중) null — 어떤 키도 처리하지 않는다 */
  idleSinceMs: number | null;
  /** 지금 시각(ms, idleSinceMs 와 같은 시계) */
  nowMs: number;
  /** 강화 상점 서랍이 열려 있는가 */
  shopOpen: boolean;
  /** 귀환 정산 배너가 떠 있는가 */
  returnBannerVisible: boolean;
  /**
   * 마지막으로 출격 키를 누른 시각(ms, 같은 시계). idle 에서 출격으로 해석되는 키를 새로 누를 때마다 실행 여부와
   * 관계없이 기록한다 (pressHubKey 결과). 없거나 null 이면 조용한 구간을 따지지 않는다.
   */
  lastDepartKeyAtMs?: number | null;
  /**
   * 출격할 캐릭터를 선택해 두었는가 (씬: session.selectedCharacterId !== null). 화면 표시(departKeyReady)만 본다 —
   * 키 해석(resolveHubKey·pressHubKey)은 보지 않으므로, 선택 없이 누른 출격 키도 그대로 출격 요청이 되어 씬이 선택 안내를
   * 띄우고 누른 시각도 기록된다. 넘기지 않으면 선택 여부를 따지지 않는다.
   */
  hasSelectedCharacter?: boolean;
}

/**
 * 키 하나를 지금 실행할 허브 동작으로 해석한다 (실행하지 않을 키면 null).
 * - idle 이 아니면 모두 null (대사 중에는 대화창이 키를 먼저 가로챈다).
 * - 확정 동작은 가드를 거친다: 출격 = departKeyAllowed(가드·정산 배너·조용한 구간), 대화·구매 = hubInputSettled.
 * - 선택·서랍 열기/닫기·고르기는 바로 실행한다 (대사 진행 키와 겹치지 않는 이동·보조 키).
 */
export function resolveHubKey(
  map: HubKeyMap,
  code: string,
  state: HubKeyState,
  guardMs: number = HUB_INPUT_GUARD.settleMs,
  quietMs: number = HUB_INPUT_GUARD.departQuietMs,
): HubKeyAction | null {
  return pressHubKey(map, code, state, guardMs, quietMs).action;
}

/** 키는 현재 배치로, 탭은 실제 누른 버튼으로 동작을 정하고 같은 확정 가드를 적용한다. */
function guardedAction(
  action: HubKeyAction | null,
  state: HubKeyState,
  guardMs: number,
  quietMs: number,
): HubKeyAction | null {
  if (state.idleSinceMs === null) return null;
  switch (action) {
    case null:
      return null;
    case 'depart':
      return departKeyAllowed(
        state.idleSinceMs,
        state.nowMs,
        state.returnBannerVisible,
        guardMs,
        state.lastDepartKeyAtMs ?? null,
        quietMs,
      )
        ? action
        : null;
    case 'talk':
    case 'buy':
      return hubInputSettled(state.idleSinceMs, state.nowMs, guardMs) ? action : null;
    default:
      return action;
  }
}

/** 새로 누른 키 하나의 처리 결과 (pressHubKey) */
export interface HubKeyPress {
  /** 지금 실행할 동작 (실행하지 않을 키면 null) — resolveHubKey 와 같다 */
  readonly action: HubKeyAction | null;
  /** 이 입력까지 반영한 마지막 출격 키 시각 — 다음 입력의 HubKeyState.lastDepartKeyAtMs */
  readonly lastDepartKeyAtMs: number | null;
}

/**
 * 새로 누른 키 하나(자동 반복 제외 — 씬이 먼저 버린다)를 처리한다: 직전 기록이 담긴 state 로 동작을 정하고,
 * 출격 키 기록을 갱신한다. idle 에서 지금 배치의 출격 키(서랍이 닫혀 있을 때의 상호작용 키)면 실행 여부와 관계없이
 * nowMs 를 기록한다. idle 이 아니거나(대사·연출 중) 다른 키(서랍이 열렸을 때의 구매 포함)면 기록을 그대로 둔다.
 */
export function pressHubKey(
  map: HubKeyMap,
  code: string,
  state: HubKeyState,
  guardMs: number = HUB_INPUT_GUARD.settleMs,
  quietMs: number = HUB_INPUT_GUARD.departQuietMs,
): HubKeyPress {
  return pressHubAction(hubKeyActionFor(map, code, state.shopOpen), state, guardMs, quietMs);
}

/** 대사 종료 직후나 정산 배너 때문에 버린 출격 입력도 기록한다. 키와 탭을 번갈아도 연타가 이어진다. */
export function pressHubAction(
  action: HubKeyAction | null,
  state: HubKeyState,
  guardMs: number = HUB_INPUT_GUARD.settleMs,
  quietMs: number = HUB_INPUT_GUARD.departQuietMs,
): HubKeyPress {
  const previous = state.lastDepartKeyAtMs ?? null;
  const departKey = state.idleSinceMs !== null && action === 'depart';
  return {
    action: guardedAction(action, state, guardMs, quietMs),
    lastDepartKeyAtMs: departKey ? state.nowMs : previous,
  };
}

/**
 * 지금 출격 키를 한 번 누르면 출격 절차가 시작되는가 — 화면 요소 data-depart-key(ready | wait)와 출격 키캡 표시.
 * idle 이고 서랍이 닫혀 있으며 departKeyAllowed(가드·정산 배너·조용한 구간)를 통과하고, 출격할 캐릭터를 선택해 두었을 때 true.
 * 선택한 캐릭터가 없으면(state.hasSelectedCharacter = false — 첫 방문·저장 초기화 직후) 출격 키는 선택 안내만 띄우므로 false 다.
 * hasSelectedCharacter 를 넘기지 않으면 선택 여부는 따지지 않는다 (그때는 resolveHubKey 가 출격으로 해석하는지와 같다).
 */
export function departKeyReady(
  state: HubKeyState,
  guardMs: number = HUB_INPUT_GUARD.settleMs,
  quietMs: number = HUB_INPUT_GUARD.departQuietMs,
): boolean {
  if (state.shopOpen || state.hasSelectedCharacter === false) return false;
  return departKeyAllowed(
    state.idleSinceMs,
    state.nowMs,
    state.returnBannerVisible,
    guardMs,
    state.lastDepartKeyAtMs ?? null,
    quietMs,
  );
}

/**
 * 키로 고를 캐릭터. ids = hub.selectableIds 순서(왼쪽 → 오른쪽), step -1 = 이전(왼쪽), +1 = 다음(오른쪽).
 * - 선택이 없으면(첫 방문) 이전 = 맨 왼쪽, 다음 = 맨 오른쪽 캐릭터.
 * - 끝에서는 더 가지 않는다 (순환하지 않는다). 선택이 바뀌지 않으면 null.
 */
export function stepCharacterSelection(ids: readonly string[], selectedId: string | null, step: -1 | 1): string | null {
  if (ids.length === 0) return null;
  const current = selectedId === null ? -1 : ids.indexOf(selectedId);
  if (current < 0) return (step < 0 ? ids[0] : ids[ids.length - 1]) ?? null;
  const next = Math.min(ids.length - 1, Math.max(0, current + step));
  return next === current ? null : (ids[next] ?? null);
}

/**
 * 강화 상점 커서 이동 (위 = -1, 아래 = +1, 끝에서 반대쪽 끝으로 순환).
 * 항목이 없으면 null. 커서가 없거나 범위 밖이면 아래 = 첫 항목, 위 = 마지막 항목.
 */
export function stepShopFocus(index: number | null, step: -1 | 1, count: number): number | null {
  if (count <= 0) return null;
  if (index === null || index < 0 || index >= count) return step > 0 ? 0 : count - 1;
  return (index + step + count) % count;
}

/** 키캡 하나로 묶어 보여 주는 키 (HUB_KEYCAP_TWINS 한 줄) */
export interface HubKeycapTwin {
  /** 키캡으로 보이는 대표 키 (KeyboardEvent.code) */
  readonly primary: string;
  /** 대표 키와 같은 동작에 함께 묶여 있으면 키캡을 따로 그리지 않는 짝 키 */
  readonly twins: readonly string[];
}

/**
 * 키캡 묶음 표 — 대표 키와 같은 뜻으로 읽히는 짝 키 (본체 Enter 와 숫자패드 Enter).
 * - 한 동작에 대표 키와 짝이 함께 묶여 있으면 대표 키의 키캡 하나만 보인다 (어느 쪽을 눌러도 같은 동작이다.
 *   예: 서랍 구매 = 상호작용 키·Enter·NumpadEnter → [E]/[Enter]).
 * - 대표 키가 그 동작에 없으면(데이터 키가 본체 Enter 를 다른 동작으로 가져간 경우) 짝은 자기 라벨로 보인다
 *   (예: attack = Enter → 구매 [E]/[NumEnter], 대화 [Enter]) — 같은 라벨로 보이면 다른 동작에 묶인 키를 누르게 된다.
 */
export const HUB_KEYCAP_TWINS: readonly HubKeycapTwin[] = [{ primary: 'Enter', twins: ['NumpadEnter'] }];

/** 같은 동작에 대표 키가 함께 묶여 있어 대표 키의 키캡으로 갈음하는 짝 키인가 (codes = 그 동작에 묶인 키) */
function coveredByPrimaryKeycap(code: string, codes: readonly string[]): boolean {
  return HUB_KEYCAP_TWINS.some((pair) => pair.twins.includes(code) && codes.includes(pair.primary));
}

/**
 * 화면 키캡 라벨 (HubView 옵션 keyCaps). labelOf = KeyboardEvent.code → 표시 라벨 (InputManager.keyLabel).
 * 동작마다 그 배치(선택·대화·서랍 열기 = room, 서랍 닫기·고르기·구매 = shop)에 묶인 키를 라벨로 바꾼다. 같은 라벨은 한 번만 넣고,
 * 대표 키와 함께 묶인 짝 키(HUB_KEYCAP_TWINS)는 대표 키의 키캡으로 갈음한다.
 * 불변식: 키캡에 보이는 라벨의 키를 누르면 그 배치에서 그 동작이 실행된다 — 허브에 묶이는 키는 라벨이 서로 다르고(keyLabel),
 * 묶어 보이는 짝 키는 대표 키와 같은 동작이기 때문이다. tests/systems.keyLabel.test.ts 가 defaultKeys 의 한 칸을 쓸 수 있는 키
 * 전부로 하나씩 바꿔 가며(검증을 통과하는 데이터 전부) 확인한다.
 */
export function hubKeyCaps(map: HubKeyMap, labelOf: (code: string) => string): HubKeyCaps {
  const labels = (layout: readonly HubKeyBinding[], action: HubKeyAction): string[] => {
    const codes = hubKeyCodesOf(layout, action);
    const out: string[] = [];
    for (const code of codes) {
      if (coveredByPrimaryKeycap(code, codes)) continue;
      const label = labelOf(code);
      if (label.length > 0 && !out.includes(label)) out.push(label);
    }
    return out;
  };
  return {
    selectPrev: labels(map.room, 'selectPrev'),
    selectNext: labels(map.room, 'selectNext'),
    talk: labels(map.room, 'talk'),
    openShop: labels(map.room, 'openShop'),
    closeShop: labels(map.shop, 'closeShop'),
    shopPrev: labels(map.shop, 'shopPrev'),
    shopNext: labels(map.shop, 'shopNext'),
    buy: labels(map.shop, 'buy'),
  };
}

// ---------------------------------------------------------------------------
// 저장 상태 알림
// ---------------------------------------------------------------------------

/** 저장 상태 알림을 정하는 값 */
export interface HubSaveStatus {
  /**
   * 진행이 새로고침 뒤에도 남는가 (메모리 저장소로 대체했거나, 저장소를 읽지 못해 쓰기를 보류 중이거나,
   * 마지막 쓰기가 실패했거나, 기록하지 못한 변경이 있으면 false)
   */
  canPersist: boolean;
  /** 가장 최근의 저장소 읽기가 실패해 원본을 건드리지 않고 이번 세션에만 기록하는 중인가 */
  readFailed: boolean;
  /** 마지막 load 에서 복구한 항목 수 */
  loadIssueCount: number;
  /** 복구할 수 없는 저장 원본을 백업한 키 (없으면 null) */
  backupKey: string | null;
}

/** HubSaveStatus 를 읽어 올 저장 관리자 (SaveManager) */
export interface HubSaveStatusSource {
  readonly canPersist: boolean;
  readonly lastReadFailed: boolean;
  readonly loadIssues: readonly string[];
  readonly backupKey: string | null;
}

/** 저장 관리자의 현재 상태 (읽기만 한다) */
export function readSaveStatus(save: HubSaveStatusSource): HubSaveStatus {
  return {
    canPersist: save.canPersist,
    readFailed: save.lastReadFailed,
    loadIssueCount: save.loadIssues.length,
    backupKey: save.backupKey,
  };
}

/** 이번 페이지 세션에 이미 띄운 저장 알림 (허브를 다시 시작해도 유지한다) */
export interface SaveNoticeLog {
  /** 저장할 수 없다는 경고 */
  readonly unsaved: boolean;
  /** 저장 데이터 복구 안내 */
  readonly recovered: boolean;
}

export const EMPTY_SAVE_NOTICE_LOG: SaveNoticeLog = Object.freeze({ unsaved: false, recovered: false });

/**
 * 지금 띄울 저장 알림과 갱신한 기록. 같은 알림은 페이지 세션당 한 번만 띄운다.
 * - 저장할 수 없음(canPersist = false): 입장 때 이미 그렇거나, 이후 쓰기(구매 등)가 실패해 처음 그렇게 됐을 때 경고.
 *   그 원인이 저장소 읽기 실패(readFailed)면 원본을 건드리지 않고 이번 세션에만 기록한다는 문구로 알린다.
 * - 저장 데이터 복구(loadIssueCount > 0): 안내. 원본을 백업했으면(backupKey) 그 사실도 함께 알린다.
 */
export function nextSaveNotices(status: HubSaveStatus, log: SaveNoticeLog): { toasts: HubToast[]; log: SaveNoticeLog } {
  const toasts: HubToast[] = [];
  let { unsaved, recovered } = log;
  if (!status.canPersist && !unsaved) {
    toasts.push({ text: status.readFailed ? UI_TEXT.toastSaveReadFailed : UI_TEXT.toastSaveUnavailable, kind: 'warn' });
    unsaved = true;
  }
  if (status.loadIssueCount > 0 && !recovered) {
    toasts.push({
      text: status.backupKey === null ? UI_TEXT.toastSaveRecovered : UI_TEXT.toastSaveRecoveredBackup,
      kind: 'warn',
    });
    recovered = true;
  }
  if (toasts.length === 0) return { toasts, log };
  return { toasts, log: { unsaved, recovered } };
}
