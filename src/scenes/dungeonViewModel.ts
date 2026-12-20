/**
 * 던전 씬 뷰모델 — RunSimView(읽기 전용 상태)와 런 데이터로부터 DOM UI 계약 객체(HudState / CutInInfo / ResultInfo)와
 * 토스트 알림을 만드는 순수 모듈. Phaser·DOM 에 의존하지 않으므로 node(vitest)에서 그대로 시험할 수 있다.
 *
 * - 게임 데이터(이름·색·수치)는 모두 런 데이터 사본(view.data)에서 읽는다. 화면 고정 문구는 UI_TEXT 만 쓴다.
 * - 텍스처 → data URL 변환(포트레이트·무기 아이콘)은 씬이 TextureBridge 로 해서 DungeonViewAssets 로 넘긴다.
 * - 런마다 한 번 createDungeonViewContext() 로 불변 맥락을 만들고, 매 프레임 buildHudState() 를 호출한다.
 *   (매 프레임 새 객체를 만들어도 HudView 가 값 단위로 비교하므로 같은 상태면 DOM 변경은 없다)
 * - 런 종료: RunEndRecorder 가 runEnded 시점(결과 화면 전)에 런 결과를 정산 대기로 1회 기록하고,
 *   결과 화면 확인 키는 buildResultConfirmKeys() 가 UI 공용 키 + 데이터의 상호작용 키로 만든다.
 *   결과를 저장소에 기록하지 못했으면 결과 화면이 기존 저장 경고를 띄운다 — 기록 직후의 상태(captureResultSave)를 기준으로
 *   결과 화면을 띄울 때 정한다(resultSaveWarningAtShow).
 */
import type { GameData, Rarity, ReturnOutcome, RoomKindKey, Rules, WeaponCategory } from '../types/gameData';
import type { DungeonPlan, InteractionPrompt, RunSimView, SimEvent } from '../sim/simTypes';
import { computeReturnGrant } from '../systems/Economy';
import type { RunResult } from '../systems/GameSession';
import { buildBindings, keyLabel } from '../systems/InputManager';
import type { SaveStorageKind } from '../systems/SaveManager';
import type {
  CutInInfo,
  HudBossInfo,
  HudRoomPip,
  HudState,
  HudWeaponSlot,
  ResultInfo,
  ToastKind,
} from '../ui/uiTypes';
import { UI_TEXT, formatText, josa } from '../ui/strings';

// ---------------------------------------------------------------------------
// 연출 상수 (렌더링 전용 값 — 게임 규칙이 아니다)
// ---------------------------------------------------------------------------

/** 전투 방 입장 후 '적을 모두 쓰러뜨리세요' 안내를 보여 주는 시간(시뮬레이션 ms) */
export const COMBAT_PROMPT_MS = 2400;
/** 같은 종류의 경고 토스트 최소 간격(시뮬레이션 ms) — 연타로 알림이 쌓이지 않게 */
export const TOAST_GATE_MS = {
  skillRejected: 700,
  doorLocked: 900,
} as const;
/** 보스 국면 전환 알림 표시 시간(ms) */
export const BOSS_TOAST_MS = 3200;

// ---------------------------------------------------------------------------
// 런 맥락 (런마다 1회 생성)
// ---------------------------------------------------------------------------

/** HUD 표시용 무기 정보 */
export interface WeaponView {
  id: string;
  name: string;
  color: string;
  rarity: Rarity;
  category: WeaponCategory;
  mpCost: number;
  iconUrl: string | null;
}

/** 씬이 텍스처에서 뽑아 넘겨주는 이미지 (없으면 null → UI 가 대체 표시) */
export interface DungeonViewAssets {
  portraitUrl: string | null;
  weaponIconUrl(weaponId: string): string | null;
}

/** 런 동안 변하지 않는 표시 정보 */
export interface DungeonViewContext {
  readonly characterId: string;
  readonly characterName: string;
  /** palette.accent */
  readonly characterColor: string;
  readonly portraitUrl: string | null;
  readonly skillName: string;
  readonly ultimateName: string;
  readonly ultimateColor: string;
  readonly ultimateKeyLabel: string;
  readonly cutInLine: string;
  readonly skillCooldownTotalMs: number;
  readonly skillKeyLabel: string;
  readonly dodgeCooldownTotalMs: number;
  readonly dodgeKeyLabel: string;
  readonly interactKeyLabel: string;
  readonly keyHints: string;
  readonly dungeonName: string;
  readonly hubName: string;
  readonly currencyName: string;
  readonly cutInMs: number;
  readonly bossName: string;
  readonly bossPhase2AtOrBelowHp: number;
  readonly bossClearVisual: string;
  /** 계획의 전투 방(isCombat) 수 = 결과 화면의 roomsTotal */
  readonly combatRoomCount: number;
  readonly weapons: ReadonlyMap<string, WeaponView>;
}

/** 같은 동작에 묶인 키들을 표시 라벨로 (중복 라벨 제거, '/' 로 연결) */
export function describeKeys(codes: readonly string[], extraLabels: readonly string[] = []): string {
  const labels: string[] = [];
  for (const code of codes) {
    const label = keyLabel(code);
    if (label !== '' && !labels.includes(label)) labels.push(label);
  }
  for (const label of extraLabels) {
    if (label !== '' && !labels.includes(label)) labels.push(label);
  }
  return labels.join(UI_TEXT.keyAltJoin);
}

/** 하단 키 안내 문구 (meta.rules.defaultKeys + 보조 입력) */
export function buildKeyHints(rules: Rules): string {
  const bindings = buildBindings(rules);
  const moveLabels = [bindings.codes.up, bindings.codes.left, bindings.codes.down, bindings.codes.right].map((codes) =>
    describeKeys(codes.slice(0, 1)),
  );
  // 한 글자 키(W A S D)는 'WASD' 로 붙이고, 그 밖(Num8 등)은 구분자로 잇는다
  const compact = moveLabels.every((label) => Array.from(label).length === 1);
  return formatText(UI_TEXT.keyHintsTemplate, {
    move: moveLabels.join(compact ? '' : UI_TEXT.keyAltJoin),
    attack: describeKeys(bindings.codes.attack, bindings.mouseAttack ? [UI_TEXT.keyMouse] : []),
    skill: describeKeys(bindings.codes.skill),
    dodge: describeKeys(bindings.codes.dodge),
    ultimate: describeKeys(bindings.codes.ultimate),
    interact: describeKeys(bindings.codes.interact),
  });
}

/** 계획의 전투 방 수 */
export function countCombatRooms(plan: DungeonPlan): number {
  return plan.rooms.reduce((n, room) => (room.isCombat ? n + 1 : n), 0);
}

/** 런 맥락 생성. 캐릭터가 런 데이터에 없으면 예외(시뮬레이션 생성 단계에서 이미 걸러진다) */
export function createDungeonViewContext(view: RunSimView, assets: DungeonViewAssets): DungeonViewContext {
  const data: Readonly<GameData> = view.data;
  const character = data.characters.find((c) => c.id === view.characterId);
  if (character === undefined) throw new Error(`[dungeonViewModel] 런 데이터에 캐릭터가 없습니다: ${view.characterId}`);
  const rules = data.meta.rules;
  const weapons = new Map<string, WeaponView>();
  for (const w of data.weapons) {
    weapons.set(w.id, {
      id: w.id,
      name: w.name,
      color: w.color,
      rarity: w.rarity,
      category: w.category,
      mpCost: w.mpCost,
      iconUrl: assets.weaponIconUrl(w.id),
    });
  }
  return {
    characterId: character.id,
    characterName: character.name,
    characterColor: character.palette.accent,
    portraitUrl: assets.portraitUrl,
    skillName: character.skill.name,
    ultimateName: character.ultimate.name,
    ultimateColor: character.ultimate.vfxColor,
    ultimateKeyLabel: describeKeys(buildBindings(rules).codes.ultimate),
    cutInLine: UI_TEXT.cutInLine[character.ultimate.type],
    skillCooldownTotalMs: character.skill.cooldown,
    skillKeyLabel: keyLabel(rules.defaultKeys.skill),
    dodgeCooldownTotalMs: rules.dodge.cooldownMs,
    dodgeKeyLabel: keyLabel(rules.defaultKeys.dodge),
    interactKeyLabel: keyLabel(rules.defaultKeys.interact),
    keyHints: buildKeyHints(rules),
    dungeonName: data.dungeon.name,
    hubName: data.hub.name,
    currencyName: data.hub.economy.currency.name,
    cutInMs: rules.run.skillCutInMs,
    bossName: data.boss.name,
    bossPhase2AtOrBelowHp: data.boss.phase2AtOrBelowHp,
    bossClearVisual: data.boss.clearVisual,
    combatRoomCount: countCombatRooms(view.plan),
    weapons,
  };
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

/** 시뮬레이션 경과 시간(ms) — 토스트 간격·안내 표시 시간 계산용 */
export function simTimeMs(view: RunSimView): number {
  return (view.tick * 1000) / view.tickHz;
}

function weaponViewOf(ctx: DungeonViewContext, weaponId: string): WeaponView {
  const known = ctx.weapons.get(weaponId);
  if (known !== undefined) return known;
  // 런 데이터에 없는 무기 id (시뮬레이션이 검증하므로 실제로는 오지 않는다): id 를 그대로 보여 준다
  return {
    id: weaponId,
    name: weaponId,
    color: ctx.characterColor,
    rarity: 'common',
    category: 'melee',
    mpCost: 0,
    iconUrl: null,
  };
}

/** 무기 슬롯 (usable = MP 충분, active = 다음 기본 공격에 쓰일 무기) */
export function buildWeaponSlot(ctx: DungeonViewContext, weaponId: string, mp: number, active: boolean): HudWeaponSlot {
  const w = weaponViewOf(ctx, weaponId);
  return {
    weaponId: w.id,
    name: w.name,
    iconUrl: w.iconUrl,
    color: w.color,
    rarity: w.rarity,
    category: w.category,
    mpCost: w.mpCost,
    usable: mp >= w.mpCost,
    active,
  };
}

/** 방 진행 핍 (지나옴 / 현재 / 예정) */
export function buildRoomPips(plan: DungeonPlan, roomIndex: number): HudRoomPip[] {
  return plan.rooms.map((room, i) => ({
    kind: room.kind,
    name: room.name,
    status: i < roomIndex ? 'done' : i === roomIndex ? 'current' : 'upcoming',
  }));
}

/** 보스 HP 바 정보 (보스가 없으면 null) */
export function buildBossInfo(view: RunSimView, ctx: DungeonViewContext): HudBossInfo | null {
  const boss = view.boss;
  if (boss === null) return null;
  const maxHp = Math.max(0, boss.maxHp);
  const ratio = maxHp > 0 ? ctx.bossPhase2AtOrBelowHp / maxHp : 0;
  return {
    name: ctx.bossName,
    hp: Math.max(0, boss.hp),
    maxHp,
    phase: boss.phase,
    thresholdRatio: Math.min(1, Math.max(0, ratio)),
  };
}

/** 남은 적 수 (일반 적 + 살아 있는 보스) */
export function countEnemiesRemaining(view: RunSimView): number {
  let n = 0;
  for (const e of view.enemies) if (e.alive) n += 1;
  if (view.boss !== null && view.boss.alive) n += 1;
  return n;
}

/** 키캡 표기 ([E]) */
function keyCapText(label: string): string {
  return formatText(UI_TEXT.keyCap, { key: label });
}

/** MP 비용 표기 (MP 4 / MP 소모 없음) */
function mpCostText(cost: number): string {
  return cost > 0 ? formatText(UI_TEXT.mpCostLabel, { cost }) : UI_TEXT.mpFree;
}

/** getInteraction() → 하단 안내 문구 (상호작용이 없으면 null) */
export function interactionPromptText(
  prompt: InteractionPrompt | null,
  ctx: DungeonViewContext,
  equippedLootId: string | null,
  touchMode = false,
): string | null {
  if (prompt === null) return null;
  const key = keyCapText(touchMode ? UI_TEXT.keyTap : ctx.interactKeyLabel);
  if (prompt.kind === 'loot') {
    const w = weaponViewOf(ctx, prompt.weaponId);
    const rarity = UI_TEXT.rarity[w.rarity];
    const cost = mpCostText(w.mpCost);
    if (equippedLootId !== null) {
      return formatText(UI_TEXT.promptSwapDetail, { key, weapon: josa(w.name, '으로/로'), rarity, cost });
    }
    return formatText(UI_TEXT.promptPickupDetail, { key, weapon: w.name, rarity, cost });
  }
  return prompt.open ? formatText(UI_TEXT.promptDoorOpen, { key }) : UI_TEXT.promptDoorLocked;
}

/** 하단 안내 문구: 상호작용 우선, 없으면 전투 시작 직후 잠깐 '적을 모두 쓰러뜨리세요' */
export function buildPrompt(view: RunSimView, ctx: DungeonViewContext, opts: HudBuildOptions = {}): string | null {
  if (view.outcome !== null || !view.player.alive) return null;
  const target = opts.interaction === undefined ? view.getInteraction() : opts.interaction;
  const interaction = interactionPromptText(target, ctx, view.player.lootWeaponId, opts.touchMode);
  if (interaction !== null) return interaction;
  if (view.room.phase === 'combat') {
    const sinceEnterMs = ((view.tick - view.room.enterTick) * 1000) / view.tickHz;
    if (sinceEnterMs < COMBAT_PROMPT_MS) return UI_TEXT.promptCombat;
  }
  return null;
}

export interface HudBuildOptions {
  /** 조작부와 하단 안내가 같은 대상을 쓴다. null은 대상 없음, 생략하면 직접 조회. */
  interaction?: InteractionPrompt | null;
  touchMode?: boolean;
  /**
   * 보스를 쓰러뜨린 뒤(뷰의 boss 가 null) 결과 화면까지 HP 0 으로 남겨 둘 보스 정보.
   * 보스 바가 갑자기 사라지지 않고 비워진 채로 끝나게 한다.
   */
  defeatedBoss?: HudBossInfo | null;
}

/** 매 프레임 HUD 상태 */
export function buildHudState(view: RunSimView, ctx: DungeonViewContext, opts: HudBuildOptions = {}): HudState {
  const p = view.player;
  const nextWeaponId = view.getNextAttackWeaponId();
  const lootActive = p.lootWeaponId !== null && nextWeaponId === p.lootWeaponId;
  const plan = view.plan;
  const boss = buildBossInfo(view, ctx) ?? (opts.defeatedBoss ? { ...opts.defeatedBoss, hp: 0 } : null);
  return {
    characterId: ctx.characterId,
    characterName: ctx.characterName,
    characterColor: ctx.characterColor,
    portraitUrl: ctx.portraitUrl,
    hp: p.hp,
    maxHp: p.maxHp,
    shield: p.shield,
    maxShield: p.maxShield,
    mp: p.mp,
    maxMp: p.maxMp,
    invulnerable: p.alive && view.isPlayerInvulnerable(),
    starter: buildWeaponSlot(ctx, p.starterWeaponId, p.mp, !lootActive),
    loot: p.lootWeaponId === null ? null : buildWeaponSlot(ctx, p.lootWeaponId, p.mp, lootActive),
    skillName: ctx.skillName,
    skillKeyLabel: ctx.skillKeyLabel,
    skillCooldownMs: view.getSkillCooldownRemainingMs(),
    skillCooldownTotalMs: ctx.skillCooldownTotalMs,
    skillActive: p.skill !== null,
    dodgeKeyLabel: ctx.dodgeKeyLabel,
    dodgeCooldownMs: view.getDodgeCooldownRemainingMs(),
    dodgeCooldownTotalMs: ctx.dodgeCooldownTotalMs,
    ultimateName: ctx.ultimateName,
    ultimateKeyLabel: ctx.ultimateKeyLabel,
    ultimateGauge: p.ultimateGauge,
    dungeonName: ctx.dungeonName,
    roomName: view.room.plan.name,
    roomIndex: view.roomIndex,
    roomCount: plan.rooms.length,
    pips: buildRoomPips(plan, view.roomIndex),
    currencyName: ctx.currencyName,
    shardsEarned: view.shardsEarned,
    enemiesRemaining: countEnemiesRemaining(view),
    roomPhase: view.room.phase,
    boss,
    prompt: buildPrompt(view, ctx, opts),
    keyHints: ctx.keyHints,
  };
}

// ---------------------------------------------------------------------------
// 컷인 / 결과
// ---------------------------------------------------------------------------

/** 궁극기 컷인. 기존 meta.rules.run.skillCutInMs 지속 시간을 그대로 사용한다. */
export function buildCutInInfo(ctx: DungeonViewContext): CutInInfo {
  return {
    portraitUrl: ctx.portraitUrl,
    characterName: ctx.characterName,
    ultimateName: ctx.ultimateName,
    line: ctx.cutInLine,
    color: ctx.ultimateColor,
    durationMs: ctx.cutInMs,
  };
}

/**
 * 귀환 정산 보존 안내. 정산액은 GameSession 정산과 같은 computeReturnGrant(얻은 조각 × 보존율, 내림)로 계산한다.
 * - 얻은 조각이 없으면 빈 문자열
 * - 전부 보존: 패배만 '하나도 잃지 않았다'를 알린다(클리어는 당연한 결과라 생략)
 * - 일부 보존 / 전부 잃음: 결과와 상관없이 알린다 (결과 화면의 '획득한 조각'과 실제 정산액이 다를 때)
 */
export function buildKeepLine(
  data: Readonly<GameData>,
  ctx: DungeonViewContext,
  shardsEarned: number,
  outcome: ReturnOutcome,
): string {
  if (!(shardsEarned > 0)) return '';
  const kept = computeReturnGrant(data, shardsEarned, outcome);
  if (kept >= shardsEarned) {
    return outcome === 'defeat' ? formatText(UI_TEXT.resultKeepAll, { currency: josa(ctx.currencyName, '은/는') }) : '';
  }
  if (kept > 0) return formatText(UI_TEXT.resultKeepSome, { currency: ctx.currencyName, kept });
  return formatText(UI_TEXT.resultKeepNone, { currency: josa(ctx.currencyName, '은/는') });
}

/**
 * 결과 화면 flavor — 클리어는 boss.clearVisual, 패배는 쓰러진 방 안내. 이어서 보존 안내(있을 때)를 줄바꿈으로 붙인다.
 * (패배 패널이 비어 보이지 않게 하고, 획득한 조각과 실제 정산액이 다르면 미리 알려 준다)
 */
export function buildResultFlavor(view: RunSimView, ctx: DungeonViewContext, outcome: ReturnOutcome): string {
  const story = outcome === 'clear' ? ctx.bossClearVisual : formatText(UI_TEXT.resultDefeatWhere, { room: view.room.plan.name });
  const keep = buildKeepLine(view.data, ctx, view.shardsEarned, outcome);
  return [story, keep]
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
}

/** 결과 화면 정보 */
export function buildResultInfo(view: RunSimView, ctx: DungeonViewContext, outcome: ReturnOutcome): ResultInfo {
  const clear = outcome === 'clear';
  const name = josa(ctx.characterName, '은/는');
  const hub = josa(ctx.hubName, '으로/로');
  return {
    outcome,
    title: clear ? UI_TEXT.resultClearTitle : UI_TEXT.resultDefeatTitle,
    subtitle: formatText(clear ? UI_TEXT.resultClearSubtitleNamed : UI_TEXT.resultDefeatSubtitleNamed, { name, hub }),
    characterName: ctx.characterName,
    characterColor: ctx.characterColor,
    portraitUrl: ctx.portraitUrl,
    shardsEarned: view.shardsEarned,
    currencyName: ctx.currencyName,
    roomsCleared: view.roomsCleared,
    roomsTotal: ctx.combatRoomCount,
    flavor: buildResultFlavor(view, ctx, outcome),
    buttonLabel: UI_TEXT.resultButton,
  };
}

/** GameSession.finishRun() 에 넘길 런 결과 */
export function buildRunResult(
  view: RunSimView,
  ctx: DungeonViewContext,
  outcome: ReturnOutcome,
  keeperId: string | null,
): RunResult {
  return {
    outcome,
    characterId: view.characterId,
    keeperId,
    shardsEarned: view.shardsEarned,
    roomsCleared: view.roomsCleared,
    roomsTotal: ctx.combatRoomCount,
  };
}

/** 결과 화면 확인 키 중 UI 공용 키 (게임 동작 키가 아니다 — 데이터 키는 buildResultConfirmKeys 가 더한다) */
export const RESULT_UI_CONFIRM_CODES: readonly string[] = Object.freeze(['Enter', 'NumpadEnter', 'Space']);

/** 결과 화면(ResultOverlay) 확인 키 구성 */
export interface ResultConfirmKeys {
  /** 확인 키 (KeyboardEvent.code, 중복 없음) */
  codes: string[];
  /** 확인 버튼 키캡 문구 (데이터의 상호작용 키 라벨) */
  keyLabel: string;
}

/**
 * 결과 화면 확인 키 = UI 공용 키(Enter·NumpadEnter·Space) + 데이터의 상호작용 키(meta.rules.defaultKeys.interact).
 * 던전에서 문을 여는 키로 결과 화면도 닫히게 하고, 키캡도 그 키의 라벨로 보여 준다 (허브 출격 키캡과 같은 기준).
 */
export function buildResultConfirmKeys(rules: Rules): ResultConfirmKeys {
  const interact = rules.defaultKeys.interact;
  const codes: string[] = [];
  for (const code of [...RESULT_UI_CONFIRM_CODES, interact]) {
    if (code !== '' && !codes.includes(code)) codes.push(code);
  }
  return { codes, keyLabel: keyLabel(interact) };
}

// ---------------------------------------------------------------------------
// 런 종료 기록 (귀환 정산 대기)
// ---------------------------------------------------------------------------

/** 런 결과를 정산 대기로 기록하는 곳 — GameSession(finishRun 이 저장의 hub.pendingReturn 에 즉시 기록한다) */
export interface RunResultSink {
  finishRun(result: RunResult): void;
}

/** resultSaveWarning 이 읽는 저장 상태 (SaveManager) */
export interface ResultSaveStatusSource {
  readonly canPersist: boolean;
  readonly lastReadFailed: boolean;
}

/**
 * 결과 화면에 띄울 저장 경고 — 런 결과를 기록한 직후 저장할 수 없는 상태(canPersist = false: 읽기 실패로 보류·쓰기 실패·
 * 메모리 저장소)면 허브와 같은 기존 경고 문구, 저장했으면 null.
 * 이번 결과가 이번 세션의 메모리에만 있다는 뜻이라 결과 화면에서 새로고침하거나 창을 닫으면 사라질 수 있다.
 */
export function resultSaveWarning(save: ResultSaveStatusSource): string | null {
  if (save.canPersist) return null;
  return save.lastReadFailed ? UI_TEXT.toastSaveReadFailed : UI_TEXT.toastSaveUnavailable;
}

/** captureResultSave · resultSaveWarningAtShow 가 읽는 저장 상태 (SaveManager) */
export interface ResultSaveTrackSource extends ResultSaveStatusSource {
  /** 원본을 따르며 기록하지 못한 변경을 버린 횟수 (SaveManager.discardCount — 줄지 않는다) */
  readonly discardCount: number;
  /** 저장소에 아직 기록하지 못한 변경이 있는가 (SaveManager.hasUnsavedChanges) */
  readonly hasUnsavedChanges: boolean;
  /** 실제 저장소 종류 ('memory' 면 기록해도 새로고침에 남지 않는다) */
  readonly storageKind: SaveStorageKind;
}

/** 런 결과를 기록한 직후의 저장 상태 (captureResultSave) */
export interface ResultSaveCapture {
  /** 기록 직후의 결과 화면 경고 (결과를 저장소에 기록했으면 null) */
  readonly warning: string | null;
  /** 기록 직후의 버림 횟수 */
  readonly discards: number;
}

/**
 * 런 결과를 기록한 직후(finishRun 바로 뒤)의 저장 상태를 붙잡는다.
 * 결과 화면은 RESULT_DELAY_MS 뒤에 뜨므로, 경고는 그때의 상태가 아니라 이 상태를 기준으로 정한다 (resultSaveWarningAtShow).
 */
export function captureResultSave(save: ResultSaveTrackSource): ResultSaveCapture {
  return { warning: resultSaveWarning(save), discards: save.discardCount };
}

/**
 * 결과 화면을 띄울 때의 저장 경고 — 기준은 결과를 기록한 직후의 상태다 (그 사이의 변화로 경고를 빠뜨리거나 거짓으로 띄우지 않는다).
 * - 기록 직후 저장했으면 null: 그 뒤 읽기가 실패해도 이번 결과는 저장소에 있다.
 * - 그 사이 원본을 따르며 보류 진행을 버렸으면(discardCount 증가 — 다른 탭의 변경 등) 기록 직후의 경고를 그대로 띄운다
 *   — 이번 결과는 저장소에 없고, 새로고침하지 않아도 이미 이 세션에서 버려졌다.
 * - 버림 없이 보류 진행이 모두 기록됐으면(미기록 없음, 메모리 저장소 아님 — 읽기 복구 뒤 이어 쓰기) null:
 *   그 뒤 다시 읽기가 실패해도 이번 결과는 저장소에 있다.
 * - 그 밖(아직 기록하지 못함·메모리 저장소)에는 지금 상태의 경고.
 */
export function resultSaveWarningAtShow(captured: ResultSaveCapture, save: ResultSaveTrackSource): string | null {
  if (captured.warning === null) return null;
  if (save.discardCount !== captured.discards) return captured.warning;
  if (save.storageKind !== 'memory' && !save.hasUnsavedChanges) return null;
  return resultSaveWarning(save) ?? captured.warning;
}

/**
 * 런 종료 기록기 (런마다 1개). runEnded 를 받은 순간, 결과 화면을 띄우기 전에 런 결과를 정확히 1회 기록한다.
 *
 * - 결과 화면에서 새로고침하거나 탭을 닫아도 보상이 저장에 남는다. 정산(지갑 지급)은 허브 입장이나 다음 출격에서 1회 이뤄진다.
 *   (저장소를 읽고 쓸 수 있을 때. 읽기·쓰기 실패나 메모리 저장소로 기록하지 못했으면 결과 화면이 기록 직후의 저장 상태로 알린다 —
 *   captureResultSave → resultSaveWarningAtShow)
 * - 결과 화면의 확인은 허브 전환만 맡는다.
 * - 같은 런을 두 번 기록하면 앞 기록이 먼저 정산된 뒤 다시 대기 결과가 되어 보상이 두 번 들어간다.
 *   그래서 두 번째 호출부터는 기록 대상을 부르지 않는다. 기록 대상이 예외를 던져도 다시 시도하지 않는다.
 */
export class RunEndRecorder {
  private readonly sink: RunResultSink;
  private result: RunResult | null = null;

  constructor(sink: RunResultSink) {
    this.sink = sink;
  }

  /** 이미 이 런의 결과를 기록했는가 */
  get recorded(): boolean {
    return this.result !== null;
  }

  /** 기록한 런 결과 (아직 기록하지 않았으면 null) */
  get recordedResult(): RunResult | null {
    return this.result === null ? null : { ...this.result };
  }

  /** 런 결과를 기록한다. 처음 기록하면 true, 이미 기록한 런이면 아무것도 하지 않고 false */
  record(view: RunSimView, ctx: DungeonViewContext, outcome: ReturnOutcome, keeperId: string | null): boolean {
    if (this.result !== null) return false;
    const result = buildRunResult(view, ctx, outcome, keeperId);
    this.result = result;
    this.sink.finishRun(result);
    return true;
  }
}

// ---------------------------------------------------------------------------
// 이벤트 → 토스트
// ---------------------------------------------------------------------------

export interface ToastSpec {
  text: string;
  kind: ToastKind;
  /** 생략하면 Toasts 기본 표시 시간 */
  durationMs?: number;
}

/** DungeonToastPolicy.collect 옵션 */
export interface ToastCollectOptions {
  /**
   * 이번 step 의 입력이 플레이어 조작인가 (기본 true).
   * false(디버그 자동 조종)면 입력 거부 피드백(skillRejected·doorLocked)은 띄우지 않는다.
   */
  readonly playerInput?: boolean;
}

/** 방 종류별 입장 알림 종류 */
const ROOM_TOAST_KIND: Readonly<Record<RoomKindKey, ToastKind>> = {
  start: 'info',
  normal: 'info',
  treasure: 'reward',
  boss: 'boss',
};

/**
 * 틱 이벤트를 토스트 알림으로 바꾸는 규칙 (런마다 1개).
 *
 * - starterFallback: 'MP 부족' 상황이 시작될 때 한 번만 알린다. 루팅 무기로 다시 공격하거나(MP 회복)
 *   새 무기를 장착하면 다음 부족 상황을 다시 알린다. (HUD 루팅 슬롯의 'MP 부족' 표시가 계속 상태를 보여 준다)
 * - skillRejected / doorLocked: 시뮬레이션 시간 기준 최소 간격(TOAST_GATE_MS)으로 거른다.
 *   (그 사이 같은 문구는 Toasts 가 ×N 으로 합친다) 플레이어 조작이 아닌 step(자동 조종)에서는 띄우지 않는다.
 */
export class DungeonToastPolicy {
  private readonly ctx: DungeonViewContext;
  private fallbackNotified = false;
  private readonly lastShownMs = new Map<string, number>();

  constructor(ctx: DungeonViewContext) {
    this.ctx = ctx;
  }

  /** 한 step 의 이벤트 → 보여 줄 토스트 목록 (이벤트 순서 유지) */
  collect(events: readonly SimEvent[], view: RunSimView, options: ToastCollectOptions = {}): ToastSpec[] {
    const out: ToastSpec[] = [];
    if (events.length === 0) return out;
    const nowMs = simTimeMs(view);
    const playerInput = options.playerInput ?? true;
    for (const ev of events) {
      const toast = this.toastFor(ev, view, nowMs, playerInput);
      if (toast !== null) out.push(toast);
    }
    return out;
  }

  /** 상태 초기화 (같은 정책 객체를 새 런에 다시 쓸 때) */
  reset(): void {
    this.fallbackNotified = false;
    this.lastShownMs.clear();
  }

  private gate(key: string, nowMs: number, minGapMs: number): boolean {
    const last = this.lastShownMs.get(key);
    if (last !== undefined && nowMs - last < minGapMs) return false;
    this.lastShownMs.set(key, nowMs);
    return true;
  }

  private weaponName(weaponId: string): string {
    return weaponViewOf(this.ctx, weaponId).name;
  }

  private toastFor(ev: SimEvent, view: RunSimView, nowMs: number, playerInput: boolean): ToastSpec | null {
    const ctx = this.ctx;
    switch (ev.type) {
      case 'roomEntered': {
        const note =
          ev.kind === 'start'
            ? ctx.dungeonName
            : ev.kind === 'treasure'
              ? UI_TEXT.toastTreasure
              : ev.kind === 'boss'
                ? ctx.bossName
                : formatText(UI_TEXT.roomKindNote, { kind: UI_TEXT.roomKind[ev.kind] });
        return { text: formatText(UI_TEXT.toastRoomEnter, { room: ev.name, note }), kind: ROOM_TOAST_KIND[ev.kind] };
      }
      case 'roomCleared': {
        const params = { currency: ctx.currencyName, amount: ev.shardsAwarded, mp: ev.mpRestored };
        if (ev.kind === 'boss') {
          return {
            text: formatText(UI_TEXT.toastBossCleared, { ...params, boss: josa(ctx.bossName, '을/를') }),
            kind: 'reward',
          };
        }
        const template =
          ev.shardsAwarded > 0
            ? ev.mpRestored > 0
              ? UI_TEXT.toastRoomClearedMp
              : UI_TEXT.toastRoomCleared
            : ev.mpRestored > 0
              ? UI_TEXT.toastRoomClearedMpOnly
              : UI_TEXT.toastRoomClearedPlain;
        return { text: formatText(template, params), kind: 'reward' };
      }
      case 'lootDropped':
        return { text: formatText(UI_TEXT.toastLootDropped, { weapon: this.weaponName(ev.weaponId) }), kind: 'info' };
      case 'lootEquipped': {
        this.fallbackNotified = false;
        const weapon = this.weaponName(ev.weaponId);
        const text =
          ev.replacedWeaponId !== null && ev.replacedWeaponId !== ev.weaponId
            ? formatText(UI_TEXT.toastLootSwapped, { old: this.weaponName(ev.replacedWeaponId), weapon })
            : formatText(UI_TEXT.toastLootEquipped, { weapon });
        return { text, kind: 'info' };
      }
      case 'basicAttack':
        // 루팅 무기로 다시 공격했다 = MP 부족 상황이 끝났다
        if (ev.usedLoot) this.fallbackNotified = false;
        return null;
      case 'starterFallback':
        if (this.fallbackNotified) return null;
        this.fallbackNotified = true;
        return { text: UI_TEXT.toastStarterFallback, kind: 'warn' };
      case 'skillRejected': {
        if (!playerInput || !this.gate('skillRejected', nowMs, TOAST_GATE_MS.skillRejected)) return null;
        let text: string;
        switch (ev.reason) {
          case 'cooldown':
            text = view.player.skill !== null ? UI_TEXT.toastSkillBusy : UI_TEXT.toastSkillCooldown;
            break;
          case 'noTarget':
            text = UI_TEXT.toastSkillNoTarget;
            break;
          case 'insufficientMp':
            text = UI_TEXT.toastSkillNoMp;
            break;
          case 'notInCombat':
            text = UI_TEXT.toastSkillNotInCombat;
            break;
        }
        return { text, kind: 'warn' };
      }
      case 'doorLocked':
        if (!playerInput || !this.gate('doorLocked', nowMs, TOAST_GATE_MS.doorLocked)) return null;
        return { text: UI_TEXT.toastDoorLocked, kind: 'warn' };
      case 'bossPhaseChanged':
        return { text: formatText(UI_TEXT.toastBossPhase, { boss: ctx.bossName }), kind: 'boss', durationMs: BOSS_TOAST_MS };
      default:
        return null;
    }
  }
}
