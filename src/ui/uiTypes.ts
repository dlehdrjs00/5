/**
 * DOM UI 계층의 뷰모델 계약.
 * 씬(scenes/)이 세션·시뮬레이션 상태로부터 이 객체들을 만들어 UI 컴포넌트(ui/)에 전달한다.
 * UI 컴포넌트는 게임 데이터를 직접 읽지 않고 이 뷰모델만 렌더링한다.
 */
import type { DialogueLine, Rarity, ReturnOutcome, RoomKindKey, WeaponCategory } from '../types/gameData';

// ---------------------------------------------------------------------------
// 공통
// ---------------------------------------------------------------------------

export interface SpeakerInfo {
  id: string;
  name: string;
  /** 이름표 강조색 (palette.accent) */
  color: string;
  portraitUrl: string | null;
}

export type ToastKind = 'info' | 'reward' | 'warn' | 'boss';

// ---------------------------------------------------------------------------
// 허브
// ---------------------------------------------------------------------------

/** selected: 출격 선택 / keeper: 찻집 지킴이 / candidate: 아직 미선택(firstSelection = playerChoice) */
export type HubCharacterStatus = 'selected' | 'keeper' | 'candidate';

export interface HubCharacterCard {
  id: string;
  name: string;
  nameEn: string;
  title: string;
  style: string;
  role: 'melee' | 'ranged';
  keywords: string[];
  accent: string;
  portraitUrl: string;
  status: HubCharacterStatus;
  /** 업그레이드 적용 후 미리보기 스탯 */
  stats: { hp: number; shield: number; mp: number; speed: number };
  weaponName: string;
  skillName: string;
  skillDescription: string;
  mascotName: string;
}

export interface HubUpgradeRow {
  id: string;
  name: string;
  description: string;
  level: number;
  maxLevel: number;
  /** 다음 구매 비용 (최대 레벨이면 null) */
  nextCost: number | null;
  canBuy: boolean;
  /** 예: "최대 HP +2 (다음 +3)" — 씬이 데이터로부터 구성 */
  effectText: string;
}

export interface HubViewState {
  hubName: string;
  location: string;
  description: string;
  dungeonName: string;
  objective: string;
  currencyName: string;
  currency: number;
  characters: HubCharacterCard[];
  upgrades: HubUpgradeRow[];
  canDepart: boolean;
  /** 출격 버튼 보조 문구 (예: "캐릭터를 선택하세요") */
  departHint: string;
  /** 대화 진행 중이면 버튼 입력을 막는다 */
  busy: boolean;
}

export interface HubViewCallbacks {
  onSelect(characterId: string): void;
  onTalk(characterId: string): void;
  onBuy(upgradeId: string): void;
  onDepart(): void;
  onResetSave(): void;
  /**
   * 강화 상점 서랍이 열리거나 닫힌 직후 (선택 — 없으면 알리지 않는다). 토글·닫기 버튼 클릭이든 setShopOpen 호출이든,
   * HubView 가 서랍 상태(isShopOpen)와 귀환 정산 배너(isReturnBannerVisible)를 모두 바꾼 뒤 같은 호출 안에서 부른다.
   * 상태가 바뀌지 않았거나 뷰가 파괴된 뒤에는 부르지 않는다.
   */
  onShopToggle?(open: boolean): void;
}

// ---------------------------------------------------------------------------
// 대화창
// ---------------------------------------------------------------------------

export interface DialoguePlayOptions {
  /** hub.dialoguePolicy.skipAllowed */
  skippable: boolean;
  /** 대사 한 줄 시작 시 호출 (포트레이트 강조 등) */
  onLine?: (line: DialogueLine, index: number) => void;
}

// ---------------------------------------------------------------------------
// 던전 HUD
// ---------------------------------------------------------------------------

export interface HudWeaponSlot {
  weaponId: string;
  name: string;
  iconUrl: string | null;
  color: string;
  rarity: Rarity;
  category: WeaponCategory;
  mpCost: number;
  /** MP 가 충분하여 사용 가능한가 */
  usable: boolean;
  /** 다음 기본 공격에 사용될 무기인가 */
  active: boolean;
}

export type HudRoomPipStatus = 'done' | 'current' | 'upcoming';

export interface HudRoomPip {
  kind: RoomKindKey;
  name: string;
  status: HudRoomPipStatus;
}

export interface HudBossInfo {
  name: string;
  hp: number;
  maxHp: number;
  phase: 1 | 2;
  /** 2페이즈 전환 HP 비율 (phase2AtOrBelowHp / hp) */
  thresholdRatio: number;
}

export interface HudState {
  characterId: string;
  characterName: string;
  characterColor: string;
  portraitUrl: string | null;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  mp: number;
  maxMp: number;
  invulnerable: boolean;
  starter: HudWeaponSlot;
  loot: HudWeaponSlot | null;
  skillName: string;
  skillKeyLabel: string;
  skillCooldownMs: number;
  skillCooldownTotalMs: number;
  skillActive: boolean;
  dodgeKeyLabel: string;
  dodgeCooldownMs: number;
  dodgeCooldownTotalMs: number;
  ultimateName: string;
  ultimateKeyLabel: string;
  /** 실제 충전량(0~100). 정수 표시는 아이콘에서만 한다. */
  ultimateGauge: number;
  dungeonName: string;
  roomName: string;
  /** 현재 방 인덱스 (0 기반, RunSimView.roomIndex 와 같음) */
  roomIndex: number;
  /** 전체 방 수 (시작·보물·보스 포함) */
  roomCount: number;
  pips: HudRoomPip[];
  currencyName: string;
  shardsEarned: number;
  enemiesRemaining: number;
  roomPhase: 'combat' | 'cleared' | 'peaceful';
  boss: HudBossInfo | null;
  /** 상호작용/안내 문구 (없으면 null) */
  prompt: string | null;
  keyHints: string;
}

export interface CutInInfo {
  portraitUrl: string | null;
  characterName: string;
  ultimateName: string;
  line: string;
  color: string;
  /** meta.rules.run.skillCutInMs */
  durationMs: number;
}

export interface ResultInfo {
  outcome: ReturnOutcome;
  title: string;
  subtitle: string;
  characterName: string;
  characterColor: string;
  portraitUrl: string | null;
  shardsEarned: number;
  currencyName: string;
  roomsCleared: number;
  roomsTotal: number;
  /** 보스 클리어 시 boss.clearVisual 등 */
  flavor: string;
  buttonLabel: string;
}
