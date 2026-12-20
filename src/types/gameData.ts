/**
 * sunshower_mvp.json 스키마와 1:1 로 대응하는 엄격한 TypeScript 타입.
 *
 * - 열거형처럼 쓰이는 값(코드가 의미에 의존하는 값)은 문자열 리터럴 유니온으로 고정한다.
 * - 자유 텍스트(이름/설명/대사/텔레그래프 설명 등)는 string 으로 둔다.
 * - JSON import 는 리터럴이 넓혀진 타입으로 추론되므로 DataManager 에서 런타임 검증 후 GameData 로 단언한다.
 *
 * 이 파일은 "계약(Contract)" 파일이다. 모든 계층(sim / systems / render / ui / scenes)이 공유한다.
 */

// ---------------------------------------------------------------------------
// 공통 원시 타입
// ---------------------------------------------------------------------------

/** [x, y] 픽셀 좌표 (axes: rightDown → x 오른쪽 +, y 아래쪽 +) */
export type Px2 = [number, number];

/** 가중치 기반 추첨 항목 */
export interface WeightedId {
  id: string;
  weight: number;
}

/** #RRGGBB 형식의 색 문자열 */
export type HexColor = string;

// ---------------------------------------------------------------------------
// 루트
// ---------------------------------------------------------------------------

export interface GameData {
  meta: Meta;
  hub: Hub;
  characters: CharacterDef[];
  weapons: WeaponDef[];
  enemies: EnemyDef[];
  boss: BossDef;
  dungeon: DungeonDef;
  upgrades: UpgradeDef[];
  dialogues: Dialogues;
}

// ---------------------------------------------------------------------------
// meta
// ---------------------------------------------------------------------------

export interface Meta {
  id: string;
  version: string;
  title: string;
  titleEn: string;
  locale: string;
  units: MetaUnits;
  art: ArtSpec;
  rules: Rules;
}

export interface MetaUnits {
  cooldown: 'ms';
  duration: 'ms';
  timeSuffix: 'Ms';
  range: 'px';
  speed: 'px/s';
  projectileSpeed: 'px/s';
  fireRate: 'attacks/s';
  angle: 'deg';
  critRate: '0..1';
  damage: 'perHit';
  mpCost: 'perAttackOrCast';
}

export interface ArtSpec {
  /** SD 스프라이트 1프레임 크기 [w, h] */
  sdFramePx: Px2;
  /** LD 포트레이트 크기 [w, h] (3:4) */
  ldPortraitPx: Px2;
  pixelFilter: 'nearest';
}

/** meta.rules.tickOrder 에 등장하는 틱 단계 이름 */
export type TickPhase =
  | 'skill'
  | 'basic'
  | 'eraseProjectiles'
  | 'damageEnemies'
  | 'checkClear'
  | 'damagePlayer'
  | 'recoverIfAlive';

export interface Rules {
  tickHz: number;
  clock: 'simulation';
  timeInterval: 'startInclusiveEndExclusive';
  tickOrder: TickPhase[];
  roomSizePx: Px2;
  tilePx: number;
  axes: 'rightDown';
  bounds: 'keepBodyInside';
  interiorObstacles: boolean;
  playerRadiusPx: number;
  initialFacingDeg: number;
  defaultKeys: DefaultKeys;
  moveNormalized: boolean;
  dodge: DodgeRules;
  ultimate: UltimateRules;
  aim: AimRules;
  attacks: AttackRules;
  damage: DamageRules;
  run: RunRules;
}

/** KeyboardEvent.code 값들. move 는 [위, 왼쪽, 아래, 오른쪽] 순서 (KeyW, KeyA, KeyS, KeyD) */
export interface DefaultKeys {
  move: [string, string, string, string];
  attack: string;
  skill: string;
  dodge: string;
  ultimate: string;
  interact: string;
}

export interface DodgeRules {
  distancePx: number;
  durationMs: number;
  invulnerableMs: number;
  /** 회피를 시작한 시점부터 센다. */
  cooldownMs: number;
}

/** 충전량 단위는 %p. 공격 간격에 비례한 평타 충전은 공격 1회에 한 번만 지급한다. */
export interface UltimateRules {
  invulnerableMs: number;
  basicPerSecond: number;
  skillPerHit: number;
  skillCastCap: number;
  killBonus: number;
}

export type AimPriorityKey = 'edgeDistance' | 'spawnIndex';
export type NoMeleeTargetFallback = 'move' | 'facing';
export type FacingUpdateSource = 'move' | 'aimOnAttack';

export interface AimRules {
  metric: 'edgeDistance';
  includeBoundary: boolean;
  priority: AimPriorityKey[];
  retarget: 'onAttackStart';
  noMeleeTarget: NoMeleeTargetFallback[];
  noRangedTarget: 'noFire';
  facingUpdates: FacingUpdateSource[];
  zeroDirectionFallback: 'facingOrPositiveX';
  holdToRepeat: boolean;
  edgeDistance: EdgeDistanceRule;
}

export interface EdgeDistanceRule {
  from: 'attackerCenter';
  to: 'targetCenter';
  subtract: 'targetRadius';
  minPx: number;
}

export type ProjectileEndCause = 'wall' | 'range' | 'targetCap';

/** 평타가 지울 수 있는 적탄 종류. 참격은 부채꼴 안의 적탄을 종류와 무관하게 지운다. */
export type ClearableAttackKind = 'line' | 'fan' | 'radial';

export interface AttackRules {
  firstAttackDelayMs: number;
  intervalOrigin: 'attackStart';
  swingFollowsPosition: boolean;
  swingTurns: boolean;
  projectileRadiusPx: number;
  shotOrigin: 'bodyCenter';
  projectileEnd: ProjectileEndCause[];
  enemyOwnerDeathCancelsShots: boolean;
  contactDamage: number;
  allowBodyOverlap: boolean;
  weaponTiming: 'intervalMs';
  skillRange: SkillRangeRule;
  meleeRepeat: 'oncePerTargetPerSwing';
  areaTest: 'circleOverlap';
  canClearAttackKinds: ClearableAttackKind[];
  clearMode: 'destroyWithoutReflection';
}

/** 스킬 type 별 range 필드의 의미 */
export interface SkillRangeRule {
  slash: 'sectorRadius';
  targetPulse: 'targetSearchRadius';
}

export interface DamageRules {
  shieldFirst: boolean;
  overflowToHp: boolean;
  hitInvulnerableMs: number;
  shieldDelayMs: number;
  shieldTickMs: number;
  shieldPerTick: number;
  firstTickAtDelay: boolean;
  hpRegen: number;
  passiveMpRegen: number;
  playerAttacksBeforeEnemyDamage: boolean;
  simultaneousEnemyHits: 'highestDamageOnly';
  consumeEnemyShotOnTouch: boolean;
  resetShieldDelayOn: 'acceptedHit';
  ignoreHitDuringInvulnerability: boolean;
  critEnabled: boolean;
}

export type ResourceKey = 'hp' | 'shield' | 'mp';

export type CombatResetKey =
  | 'attackCooldown'
  | 'skillCooldown'
  | 'dodgeCooldown'
  | 'facing'
  | 'invulnerability'
  | 'shieldDelayClock';

export type ClearCancelKey = 'attacks' | 'skills' | 'projectiles' | 'telegraphs' | 'scheduledEffects';

export interface RunRules {
  fullAtStart: ResourceKey[];
  mpOnCombatClear: number;
  fullWhenEnteringBoss: ResourceKey[];
  resetEachCombat: CombatResetKey[];
  shieldDelayClockInitialMs: number;
  freezeResourcesOutsideCombat: boolean;
  enterCombatInvulnerableMs: number;
  clearRoomCancels: ClearCancelKey[];
  skillPriorityOverBasic: boolean;
  skillCooldownOrigin: 'cast';
  /** 데이터 키를 유지한다. 2.1-B부터는 궁극기 전용 컷인에 사용한다. */
  skillCutInMs: number;
  cutInPausesGame: boolean;
}

// ---------------------------------------------------------------------------
// hub
// ---------------------------------------------------------------------------

export type ReturnOutcome = 'clear' | 'defeat';

export interface Hub {
  id: string;
  name: string;
  location: string;
  description: string;
  solo: boolean;
  partySize: number;
  selectableIds: string[];
  firstSelection: 'playerChoice';
  nextDefault: 'previousKeeper';
  allowReselect: boolean;
  keeper: 'unselectedCharacter';
  talkOrder: 'cyclePerCharacter';
  initialDialogueIndex: number;
  dialoguePolicy: DialoguePolicy;
  economy: Economy;
}

export interface DialoguePolicy {
  selection: 'cycleMatching';
  indexStart: number;
  match: 'allConditions';
  characterIdSource: 'selectedCharacterId';
  returnOutcomeByEvent: ReturnOutcomeByEvent;
  returnReplacesHubEnter: boolean;
  skipAllowed: boolean;
}

export interface ReturnOutcomeByEvent {
  bossDefeated: ReturnOutcome;
  playerHpZero: ReturnOutcome;
}

export interface Economy {
  currency: CurrencyDef;
  reward: RewardDef;
  accountWide: boolean;
  grantAt: 'returnOnce';
  shop: ShopRules;
  /** 저장 기본값. 통화 id 와 업그레이드 id 를 키로 하는 평면 숫자 레코드 */
  saveDefault: Record<string, number>;
}

export interface CurrencyDef {
  id: string;
  name: string;
}

export interface RewardDef {
  normalClear: number;
  bossClear: number;
  start: number;
  treasure: number;
  perKill: number;
  deathRetention: number;
  clearRetention: number;
}

export interface ShopRules {
  targetSyntax: 'dotPathWithArrayWildcard';
  levelStart: number;
  costIndex: 'currentLevel';
  buyLevelsAtOnce: number;
  requireFunds: boolean;
  rejectAtMaxLevel: boolean;
  applyAt: 'runStart';
  applyTo: 'freshRunCopy';
  applyBeforeRefill: boolean;
}

// ---------------------------------------------------------------------------
// characters
// ---------------------------------------------------------------------------

export type CharacterRole = 'melee' | 'ranged';

export interface CharacterDef {
  id: string;
  name: string;
  nameEn: string;
  title: string;
  role: CharacterRole;
  style: string;
  keywords: string[];
  palette: Palette;
  appearance: Appearance;
  stats: CharacterStats;
  startingWeaponId: string;
  skill: SkillDef;
  ultimate: UltimateDef;
  mascot: MascotDef;
  hubLines: string[];
}

export interface Palette {
  hair: HexColor;
  outfit: HexColor;
  dark: HexColor;
  accent: HexColor;
}

export interface Appearance {
  sd: string;
  ld: string;
}

export interface CharacterStats {
  hp: number;
  shield: number;
  mp: number;
  speed: number;
  critRate: number;
}

export type SkillType = 'slash' | 'targetPulse';

interface SkillBase {
  id: string;
  name: string;
  type: SkillType;
  cooldown: number;
  duration: number;
  damage: number;
  /** type 별 의미: rules.attacks.skillRange 참조 (slash=부채꼴 반경, targetPulse=대상 탐색 반경) */
  range: number;
  vfxColor: HexColor;
  mpCost: number;
  canClearBullets: boolean;
  locksMovement: boolean;
  locksBasic: boolean;
  vfx: string;
  description: string;
}

export interface SlashSkillDef extends SkillBase {
  type: 'slash';
  arcDeg: number;
  maxHitsPerEnemy: number;
  cancelActiveSwing: boolean;
  hitShape: 'sector';
  clearVfx: string;
}

export interface TargetPulseSkillDef extends SkillBase {
  type: 'targetPulse';
  requiresTargetOnCast: boolean;
  pulseTimesMs: number[];
  retargetEachPulse: boolean;
  missingTarget: 'skipPulse';
  areaRadiusPx: number;
  maxHitsPerEnemyPerPulse: number;
  targeting: 'nearest';
  hitShape: 'targetCenteredCircle';
}

export type SkillDef = SlashSkillDef | TargetPulseSkillDef;

export type UltimateType = 'bloom' | 'downpour';

export interface UltimateDef {
  id: string;
  name: string;
  description: string;
  type: UltimateType;
  /** 파동 1회당 피해량 */
  damage: number;
  radiusPx: number;
  /** 폭우는 가장 가까운 적을 찾는 반경. 개화는 시전자 중심이므로 0. */
  range: number;
  duration: number;
  pulseTimesMs: number[];
  vfxColor: HexColor;
  /** 이동 속도 감소율(%)과 영역 이탈 후 지속 시간. 개화는 모두 0. */
  slowPercent: number;
  slowLingerMs: number;
}

export interface MascotDef {
  id: string;
  name: string;
  species: string;
  mode: 'cosmeticFollow';
  cosmeticOnly: boolean;
  hasCollision: boolean;
  targetable: boolean;
  canAttack: boolean;
  /** 플레이어 중심 기준 오프셋 [dx, dy] */
  offsetPx: Px2;
  visual: string;
}

// ---------------------------------------------------------------------------
// weapons
// ---------------------------------------------------------------------------

export type WeaponCategory = 'melee' | 'ranged';
export type Rarity = 'common' | 'rare' | 'epic';
export type WeaponKind = 'sector' | 'projectile';

interface WeaponBase {
  id: string;
  name: string;
  category: WeaponCategory;
  rarity: Rarity;
  damage: number;
  /** 참고용(attacks/s). 실제 타이밍은 rules.attacks.weaponTiming = 'intervalMs' 에 따라 intervalMs 사용 */
  fireRate: number;
  intervalMs: number;
  range: number;
  projectileSpeed: number;
  canClearBullets: boolean;
  color: HexColor;
  description: string;
  mpCost: number;
  vfx: string;
  kind: WeaponKind;
  hitsPerContact: number;
}

export interface MeleeWeaponDef extends WeaponBase {
  category: 'melee';
  kind: 'sector';
  arcDeg: number;
  /** 첫 접촉 전, 최초 조준각에서 허용하는 최대 보정각. 생략 시 보정 없음. */
  aimAssistDeg?: number;
  activeMs: number;
  maxContactsPerEnemyPerSwing: number;
}

export interface ShotDef {
  /** 조준 방향 기준 회전각(deg) */
  angleDeg: number;
  /** 조준 방향의 수직(오른쪽 +) 오프셋(px) */
  lateralPx: number;
}

export interface RangedWeaponDef extends WeaponBase {
  category: 'ranged';
  kind: 'projectile';
  shots: ShotDef[];
  maxTargetsPerShot: number;
  impactRadiusPx: number;
  impactReplacesDirect: boolean;
}

export type WeaponDef = MeleeWeaponDef | RangedWeaponDef;

// ---------------------------------------------------------------------------
// enemies
// ---------------------------------------------------------------------------

export type EnemyAttackKind = 'charge' | 'line' | 'fan' | 'ground';

export interface ChargeAttackDef {
  kind: 'charge';
  damage: number;
  speedPxS: number;
  durationMs: number;
  hitRadiusPx: number;
  maxHits: number;
  name: string;
  telegraph: string;
  erasable: boolean;
}

export interface ProjectileAttackDef {
  kind: 'line' | 'fan';
  damage: number;
  speedPxS: number;
  rangePx: number;
  /** 고정(lock)된 조준 방향 기준 상대각(deg) */
  anglesDeg: number[];
  erasable: boolean;
  name: string;
  telegraph: string;
}

export interface GroundAttackDef {
  kind: 'ground';
  damage: number;
  radiusPx: number;
  maxHits: number;
  name: string;
  telegraph: string;
  erasable: boolean;
}

export type EnemyAttackDef = ChargeAttackDef | ProjectileAttackDef | GroundAttackDef;

export interface EnemyDef {
  id: string;
  name: string;
  hp: number;
  radiusPx: number;
  movePxS: number;
  /** 유지하려는 거리 밴드 하한 (enemyAI.distance = center 기준) */
  minPx: number;
  /** 유지하려는 거리 밴드 상한 */
  maxPx: number;
  windupMs: number;
  recoveryMs: number;
  attack: EnemyAttackDef;
  appearance: string;
  color: HexColor;
}

// ---------------------------------------------------------------------------
// boss
// ---------------------------------------------------------------------------

export type BossPatternKind = 'radial' | 'charge' | 'ground';

export interface RadialPatternPhase {
  windupMs: number;
  /** 첫 볼리(=선딜 종료 시점) 기준 각 볼리 발사 시각 */
  volleyTimesMs: number[];
  shotsPerVolley: number;
  /** 볼리별 각도 오프셋(deg). volleyTimesMs 와 같은 인덱스 */
  offsetsDeg: number[];
  speedPxS: number;
  recoveryMs: number;
}

export interface RadialPatternDef {
  id: string;
  name: string;
  kind: 'radial';
  damage: number;
  erasable: boolean;
  rangePx: number;
  baseDeg: number;
  volleyTimeOrigin: 'firstVolley';
  recoveryAfter: 'lastVolley';
  phase1: RadialPatternPhase;
  phase2: RadialPatternPhase;
  telegraph: string;
  vfxColor: HexColor;
}

export interface ChargePatternPhase {
  windupMs: number;
  speedPxS: number;
  durationMs: number;
  recoveryMs: number;
}

export interface ChargePatternDef {
  id: string;
  name: string;
  kind: 'charge';
  lockAt: 'windupStart';
  damage: number;
  hitRadiusPx: number;
  maxHits: number;
  phase1: ChargePatternPhase;
  phase2: ChargePatternPhase;
  telegraph: string;
  vfxColor: HexColor;
  erasable: boolean;
}

export interface GroundPatternPhase {
  windupPerBlastMs: number;
  radiusPx: number;
  blasts: number;
  recoveryMs: number;
}

export interface GroundPatternDef {
  id: string;
  name: string;
  kind: 'ground';
  lockAt: 'eachWindupStart';
  damage: number;
  maxHitsPerBlast: number;
  gapAfterBlastMs: number;
  phase1: GroundPatternPhase;
  phase2: GroundPatternPhase;
  telegraph: string;
  vfxColor: HexColor;
  erasable: boolean;
}

export type BossPatternDef = RadialPatternDef | ChargePatternDef | GroundPatternDef;

export interface BossDef {
  id: string;
  name: string;
  appearance: string;
  hp: number;
  radiusPx: number;
  spawnPx: Px2;
  baseMovePxS: number;
  phase2AtOrBelowHp: number;
  transition: 'finishCurrentThenUpgradeOnce';
  /** 패턴 id 순환 순서 */
  cycle: string[];
  patterns: BossPatternDef[];
  clearVisual: string;
  repeatCycle: boolean;
  phaseCheck: 'patternStart';
  onHpZero: 'clearImmediately';
}

// ---------------------------------------------------------------------------
// dungeon
// ---------------------------------------------------------------------------

export type RoomKindKey = 'start' | 'normal' | 'treasure' | 'boss';

export type DungeonOrderToken = 'start' | 'normalUntilTreasure' | 'treasure' | 'remainingNormals' | 'boss';

export interface RouteStepDef {
  /** 출구 방향 (예: 'E', 'N') */
  dir: string;
  weight: number;
  /** 출구 문 위치 */
  doorPx: Px2;
}

export interface EnemyAIRules {
  distance: 'center';
  freezeOnWindup: boolean;
  freezeOnRecovery: boolean;
  lockAt: 'windupStart';
  moveUntilInBand: boolean;
  ifTooClose: 'retreatIfPossibleElseWindup';
  maxRetreatMs: number;
  wallStop: 'stopChargeAndStartRecovery';
  zeroDirectionFallback: 'positiveX';
  noContactDamage: boolean;
}

export interface LootRules {
  starterLocked: boolean;
  maxLootWeapons: number;
  manualSwitch: boolean;
  insufficientMp: 'useStarterForThisAttack';
  mpCostPerAttack: boolean;
  equipOnInteract: boolean;
  replaceDestroysOld: boolean;
  interactRangePx: number;
  defaultFloorPositionPx: Px2;
  normalDropChance: number;
  normalPool: WeightedId[];
  treasurePool: WeightedId[];
  allowDuplicates: boolean;
  treasureDropChance: number;
  rollsPerRoom: number;
  discardFloorItemsOnRoomExit: boolean;
  keepEquippedAcrossRooms: boolean;
  discardEquippedLootOnReturn: boolean;
}

export interface DungeonDef {
  id: string;
  name: string;
  theme: string;
  normalCountOptions: number[];
  normalCountWeights: number[];
  treasureAfterNormal: number;
  routeSteps: RouteStepDef[];
  stepSelection: 'independent';
  returnAllowed: boolean;
  doorInteractRangePx: number;
  spawnPx: Px2;
  bossRoomPlayerPx: Px2;
  normalEnemySlotsPx: Px2[];
  slotOrder: 'shuffleWithoutReplacement';
  entryGraceMs: number;
  lockExitUntilAllDead: boolean;
  normalRosters: string[][];
  killAllForClear: boolean;
  zone: number;
  objective: string;
  roomNames: Record<RoomKindKey, string>;
  order: DungeonOrderToken[];
  bossId: string;
  rosterSelection: 'firstNInOrder';
  enemyAI: EnemyAIRules;
  loot: LootRules;
}

// ---------------------------------------------------------------------------
// upgrades
// ---------------------------------------------------------------------------

export interface UpgradeDef {
  id: string;
  name: string;
  /** dotPathWithArrayWildcard 문법. 예: 'characters.*.stats.hp', 'meta.rules.damage.shieldDelayMs' */
  target: string;
  mode: 'add';
  maxLevel: number;
  /** costIndex = currentLevel → costs[현재레벨] 이 다음 구매 비용 */
  costs: number[];
  perLevel: number;
  description: string;
}

// ---------------------------------------------------------------------------
// dialogues
// ---------------------------------------------------------------------------

export type DialogueCategory = 'hubEnter' | 'characterSelect' | 'beforeDeparture' | 'return';

/** when 조건. 존재하는 키가 모두 일치해야 매칭(match: allConditions). 빈 객체는 항상 매칭 */
export interface DialogueCondition {
  characterId?: string;
  outcome?: ReturnOutcome;
}

export interface DialogueLine {
  speakerId: string;
  text: string;
}

export interface DialogueEntry {
  id: string;
  when: DialogueCondition;
  lines: DialogueLine[];
}

export type Dialogues = Record<DialogueCategory, DialogueEntry[]>;

/** 모든 대사 카테고리 (순회용 상수 — 카테고리 키 목록은 스키마의 일부) */
export const DIALOGUE_CATEGORIES: readonly DialogueCategory[] = [
  'hubEnter',
  'characterSelect',
  'beforeDeparture',
  'return',
] as const;
