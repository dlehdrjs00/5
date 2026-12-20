/**
 * 결정론적 런 시뮬레이션의 공개 계약(Contract).
 *
 * - sim/ 계층은 Phaser·DOM·Math.random·Date 에 의존하지 않는다 (순수 TS, 시드 RNG 사용).
 * - 렌더러(render/)·UI(ui/)·씬(scenes/)은 RunSimView(읽기 전용 상태)와 SimEvent(틱 이벤트)만으로 시뮬레이션을 관찰한다.
 * - 모든 시간은 "시뮬레이션 틱"(meta.rules.tickHz) 기준이다. 실제 벽시계는 사용하지 않는다.
 */
import type {
  BossPatternKind,
  EnemyAttackKind,
  GameData,
  Px2,
  ReturnOutcome,
  RoomKindKey,
  SkillType,
  WeaponCategory,
} from '../types/gameData';

// ---------------------------------------------------------------------------
// 기본
// ---------------------------------------------------------------------------

export interface Vec2 {
  x: number;
  y: number;
}

/** InputManager.sample() 가 틱마다 만드는 입력 스냅샷 */
export interface InputSnapshot {
  /** 키 입력 원시 축값(-1/0/1). 정규화는 시뮬레이션이 rules.moveNormalized 에 따라 수행 */
  moveX: number;
  moveY: number;
  /** 공격 바인딩 중 하나라도 눌려 있음 (holdToRepeat) */
  attackHeld: boolean;
  /** 직전 sample 이후 새로 눌림 (엣지) */
  attackPressed: boolean;
  /** 스킬: 직전 sample 이후 새로 눌림 (엣지). 스킬은 엣지 입력으로만 시전 */
  skillPressed: boolean;
  skillHeld: boolean;
  /** 이번 틱 회피 입력 (누를 때만, 길게 눌러도 반복하지 않음) */
  dodgePressed: boolean;
  /** 게이지가 찬 상태의 새 입력만 소비한다. */
  ultimatePressed: boolean;
  /** 상호작용(E): 직전 sample 이후 새로 눌림 (엣지) */
  interactPressed: boolean;
}

export const EMPTY_INPUT: Readonly<InputSnapshot> = Object.freeze({
  moveX: 0,
  moveY: 0,
  attackHeld: false,
  attackPressed: false,
  skillPressed: false,
  skillHeld: false,
  dodgePressed: false,
  ultimatePressed: false,
  interactPressed: false,
});

// ---------------------------------------------------------------------------
// 던전 계획
// ---------------------------------------------------------------------------

export type RoomKind = RoomKindKey;

export interface RoomExitPlan {
  dir: string;
  doorPx: Px2;
}

export interface RoomPlan {
  /** 런 내 0 기반 순서 */
  index: number;
  kind: RoomKind;
  /** dungeon.roomNames[kind] */
  name: string;
  /** 일반 방들 중 0 기반 순번 (일반 방이 아니면 null) */
  normalIndex: number | null;
  /** 일반 방의 적 정의 id 목록 (rosterSelection = firstNInOrder) — 그 외 방은 [] */
  rosterIds: string[];
  /** 출구 (보스 방은 null). stepSelection = independent 로 방마다 가중치 추첨 */
  exit: RoomExitPlan | null;
  /** normal / boss → true */
  isCombat: boolean;
}

export interface DungeonPlan {
  seed: number;
  normalCount: number;
  rooms: RoomPlan[];
}

/** combat: 전투 중 / cleared: 전투 방 정리 완료 / peaceful: 비전투 방(start, treasure) */
export type RoomPhase = 'combat' | 'cleared' | 'peaceful';

export interface RoomRuntimeState {
  plan: RoomPlan;
  phase: RoomPhase;
  /** 이 방에 들어온 틱 */
  enterTick: number;
  exitOpen: boolean;
  clearedTick: number | null;
}

// ---------------------------------------------------------------------------
// 플레이어
// ---------------------------------------------------------------------------

export interface SwingState {
  weaponId: string;
  startTick: number;
  /** 배타적 종료 틱: startTick <= tick < endTick 동안 활성 (activeMs) */
  endTick: number;
  /** 시작 방향. swingTurns=false 면 최초 접촉의 작은 보정(aimAssistDeg) 외에는 고정 */
  dirDeg: number;
  arcDeg: number;
  rangePx: number;
  /** 현재 원점 (swingFollowsPosition = true → 매 틱 플레이어 중심) */
  x: number;
  y: number;
  color: string;
  canClearBullets: boolean;
  hitsPerContact: number;
  damage: number;
  /** 이번 휘두르기에서 이미 맞은 적 uid (maxContactsPerEnemyPerSwing) */
  hitUids: number[];
}

export interface DodgeState {
  startX: number;
  startY: number;
  startTick: number;
  /** 배타적 종료 틱. 무적 시간은 invulnEndTick 으로 별도 판정 */
  endTick: number;
  dirX: number;
  dirY: number;
  dirDeg: number;
}

export interface SlashActiveState {
  type: 'slash';
  skillId: string;
  startTick: number;
  endTick: number;
  /** 시전 원점과 방향은 참격이 끝날 때까지 고정 */
  x: number;
  y: number;
  dirDeg: number;
  arcDeg: number;
  rangePx: number;
  hitUids: number[];
}

export interface PulseRecord {
  index: number;
  tick: number;
  x: number;
  y: number;
  radiusPx: number;
  targetUid: number;
  hitUids: number[];
}

export interface PulseActiveState {
  type: 'targetPulse';
  skillId: string;
  startTick: number;
  /** 배타적 종료 틱 (duration) */
  endTick: number;
  /** 다음에 발동할 pulseTimesMs 인덱스 */
  nextPulseIndex: number;
  pulses: PulseRecord[];
}

export type ActiveSkillState = SlashActiveState | PulseActiveState;

/** 시전 때 확정한 중심과 범위를 유지한다. endTick 은 배타적이다. */
export interface UltimateState extends Vec2 {
  id: string;
  startTick: number;
  endTick: number;
  radiusPx: number;
  nextPulseIndex: number;
  /** 개화의 탄 소거는 파동을 발동한 틱에만 일어난다. */
  lastPulseTick: number;
}

export interface PlayerState {
  characterId: string;
  x: number;
  y: number;
  radius: number;
  speedPxS: number;
  facingDeg: number;
  /** 이번 틱 이동 입력이 있었는가 */
  moving: boolean;
  /** 이번 틱 정규화 이동 방향 (입력 없으면 0,0) */
  moveDirX: number;
  moveDirY: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  mp: number;
  maxMp: number;
  alive: boolean;
  /** tick < invulnEndTick 이면 무적 (피격·회피·궁극기·입장 무적 공통) */
  invulnEndTick: number;
  /** 방어막 지연 시계의 원점 틱 (마지막 '수락된' 피격 또는 전투 시작) */
  shieldClockStartTick: number;
  /** 시계 원점 이후 적용된 방어막 회복 횟수 */
  shieldRegenCount: number;
  starterWeaponId: string;
  /** 루팅 무기 (최대 1개, 수동 교체 없음) */
  lootWeaponId: string | null;
  /** tick >= attackReadyTick 이면 다음 기본 공격 가능 (intervalOrigin = attackStart) */
  attackReadyTick: number;
  lastAttackTick: number | null;
  swing: SwingState | null;
  /** tick >= skillReadyTick 이면 스킬 시전 가능 (skillCooldownOrigin = cast) */
  skillReadyTick: number;
  lastCastTick: number | null;
  skill: ActiveSkillState | null;
  dodgeReadyTick: number;
  dodge: DodgeState | null;
  /** 방이 바뀌어도 유지하는 충전율(0~100) */
  ultimateGauge: number;
  ultimate: UltimateState | null;
}

// ---------------------------------------------------------------------------
// 적 / 보스
// ---------------------------------------------------------------------------

interface CombatantBase {
  /** 런 전체에서 유일한 id */
  uid: number;
  defId: string;
  /** 조준 동률 판정용 (aim.priority: spawnIndex) — 방 로스터 순서 */
  spawnIndex: number;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  facingDeg: number;
  /** 마지막으로 피해를 받은 틱 (렌더러 히트 플래시용, 없으면 -1) */
  lastHitTick: number;
  /** tick < slowEndTick 이면 폭우 둔화가 적용된다. */
  slowEndTick: number;
}

/** grace: 입장 유예(entryGraceMs) / move: 밴드 이동·후퇴 / windup: 선딜(정지) / charge: 돌진 중 / recovery: 후딜(정지) */
export type EnemyAIStateName = 'grace' | 'move' | 'windup' | 'charge' | 'recovery';

export interface EnemyState extends CombatantBase {
  isBoss: false;
  ai: EnemyAIStateName;
  stateStartTick: number;
  /** 너무 가까워 후퇴를 시작한 틱 (maxRetreatMs 판정), 후퇴 중이 아니면 null */
  retreatStartTick: number | null;
  /** windupStart 에 고정된 조준 방향 */
  lockedDirX: number;
  lockedDirY: number;
  lockedDirDeg: number;
  /** windupStart 에 고정된 지면 공격 위치 (ground) */
  lockedX: number;
  lockedY: number;
  /** 이번 돌진에서 소모된 히트 수 (maxHits) */
  chargeHits: number;
}

/** grace: 입장 유예 / windup: 선딜 / active: 볼리·돌진·연속 폭발 / recovery: 후딜 */
export type BossStage = 'grace' | 'windup' | 'active' | 'recovery';

export interface BossState extends CombatantBase {
  isBoss: true;
  /** 현재 국면. phase2AtOrBelowHp 이하가 된 뒤 '패턴 시작' 시점에 1회 2로 전환 */
  phase: 1 | 2;
  /** boss.cycle 내 현재 패턴 인덱스 */
  cycleIndex: number;
  patternId: string | null;
  patternKind: BossPatternKind | null;
  /** 현재 패턴이 사용하는 국면 파라미터 (패턴 도중 전환 없음) */
  patternPhase: 1 | 2;
  stage: BossStage;
  stageStartTick: number;
  /** radial: 발사한 볼리 수 */
  volleysFired: number;
  /** ground: 현재 폭발 인덱스 (0 기반) */
  blastIndex: number;
  lockedDirX: number;
  lockedDirY: number;
  lockedDirDeg: number;
  lockedX: number;
  lockedY: number;
  chargeHits: number;
}

export type Combatant = EnemyState | BossState;

// ---------------------------------------------------------------------------
// 투사체 / 텔레그래프 / 바닥 아이템
// ---------------------------------------------------------------------------

export type ProjectileOwner = 'player' | 'enemy';

/** 플레이어 탄은 'projectile', 적 탄은 공격 종류(line/fan/radial) */
export type ProjectileAttackKind = 'projectile' | Extract<EnemyAttackKind, 'line' | 'fan'> | Extract<BossPatternKind, 'radial'>;

export interface ProjectileState {
  uid: number;
  owner: ProjectileOwner;
  /** 플레이어: 무기 id / 적: 적 정의 id / 보스: 패턴 id */
  sourceId: string;
  /** 발사자 uid (플레이어 = 0) */
  ownerUid: number;
  x: number;
  y: number;
  /** 이번 틱 이동 시작점 (스윕 판정용) */
  prevX: number;
  prevY: number;
  dirX: number;
  dirY: number;
  dirDeg: number;
  speedPxS: number;
  radius: number;
  traveledPx: number;
  maxRangePx: number;
  damage: number;
  hitsPerContact: number;
  maxTargets: number;
  hitUids: number[];
  impactRadiusPx: number;
  impactReplacesDirect: boolean;
  attackKind: ProjectileAttackKind;
  erasable: boolean;
  color: string;
  spawnTick: number;
  /** 벽/사거리 종료가 결정됨 — 이번 틱 판정 후 제거 */
  endPending: boolean;
}

export type TelegraphKind = 'chargePath' | 'aimLine' | 'fanRays' | 'groundCircle' | 'radialRays';

export interface TelegraphState {
  ownerUid: number;
  isBoss: boolean;
  kind: TelegraphKind;
  /** 원점(경로/광선) 또는 중심(원) */
  x: number;
  y: number;
  dirDeg: number;
  /** fanRays / radialRays: 절대 각도 목록(deg) */
  anglesDeg: number[];
  lengthPx: number;
  widthPx: number;
  radiusPx: number;
  /** 선딜 진행도 0..1 */
  progress: number;
  color: string;
}

export interface FloorItemState {
  uid: number;
  weaponId: string;
  x: number;
  y: number;
  source: 'normal' | 'treasure';
}

/** 지금 E 를 누르면 일어날 일 (UI 프롬프트용) */
export type InteractionPrompt =
  | { kind: 'loot'; floorUid: number; weaponId: string }
  | { kind: 'door'; dir: string; open: boolean };

// ---------------------------------------------------------------------------
// 이벤트
// ---------------------------------------------------------------------------

/** 적 피해 출처. 'debug' 는 디버그 명령(damageBoss) 전용 */
export type EnemyDamageSource = 'swing' | 'projectile' | 'impact' | 'slash' | 'pulse' | 'ultimate' | 'debug';

export type SimEvent =
  | { type: 'roomEntered'; roomIndex: number; kind: RoomKind; name: string }
  | { type: 'combatStarted'; roomIndex: number }
  | { type: 'doorUsed'; fromRoomIndex: number; dir: string }
  | { type: 'doorLocked'; dir: string }
  | {
      type: 'basicAttack';
      weaponId: string;
      usedLoot: boolean;
      category: WeaponCategory;
      dirDeg: number;
      x: number;
      y: number;
      targetUid: number | null;
    }
  | { type: 'starterFallback'; lootWeaponId: string; mp: number; cost: number }
  | {
      type: 'enemyDamaged';
      uid: number;
      defId: string;
      isBoss: boolean;
      amount: number;
      hpAfter: number;
      x: number;
      y: number;
      source: EnemyDamageSource;
    }
  | { type: 'enemyKilled'; uid: number; defId: string; isBoss: boolean; x: number; y: number }
  | { type: 'impact'; weaponId: string; x: number; y: number; radiusPx: number; color: string }
  | { type: 'bulletErased'; x: number; y: number; by: 'swing' | 'slash' | 'ultimate'; color: string }
  | { type: 'ultimateCast'; ultimateId: string; characterId: string; x: number; y: number; radiusPx: number }
  | { type: 'ultimatePulse'; ultimateId: string; index: number; x: number; y: number; radiusPx: number }
  | { type: 'ultimateReady'; characterId: string }
  | {
      type: 'skillCast';
      skillId: string;
      characterId: string;
      skillType: SkillType;
      x: number;
      y: number;
      dirDeg: number;
    }
  | { type: 'skillRejected'; skillId: string; reason: 'cooldown' | 'noTarget' | 'insufficientMp' | 'notInCombat' }
  | { type: 'dodgeStarted'; x: number; y: number; dirDeg: number }
  | { type: 'pulse'; skillId: string; index: number; x: number; y: number; radiusPx: number; targetUid: number; hitCount: number }
  | { type: 'pulseSkipped'; skillId: string; index: number }
  | { type: 'enemyWindup'; uid: number; defId: string; isBoss: boolean; attackKind: string }
  | { type: 'enemyAttack'; uid: number; defId: string; isBoss: boolean; attackKind: string; x: number; y: number; dirDeg: number }
  | { type: 'chargeEnded'; uid: number; isBoss: boolean; reason: 'duration' | 'wall' }
  | { type: 'groundBlast'; ownerUid: number; isBoss: boolean; x: number; y: number; radiusPx: number; color: string }
  | { type: 'bossPattern'; patternId: string; phase: 1 | 2 }
  | { type: 'bossPhaseChanged'; phase: 2 }
  | {
      type: 'playerDamaged';
      amount: number;
      shieldLost: number;
      hpLost: number;
      shieldAfter: number;
      hpAfter: number;
      sourceKind: string;
    }
  | { type: 'playerHitIgnored'; reason: 'invulnerable' }
  | { type: 'shieldRegen'; shieldAfter: number }
  | { type: 'roomCleared'; roomIndex: number; kind: RoomKind; shardsAwarded: number; mpRestored: number }
  | { type: 'lootDropped'; uid: number; weaponId: string; x: number; y: number; source: 'normal' | 'treasure' }
  | { type: 'lootEquipped'; weaponId: string; replacedWeaponId: string | null }
  | { type: 'playerDied' }
  | { type: 'runEnded'; outcome: ReturnOutcome };

export type SimEventType = SimEvent['type'];

// ---------------------------------------------------------------------------
// 시뮬레이션 공개 인터페이스
// ---------------------------------------------------------------------------

/** 렌더러/UI/씬이 읽는 읽기 전용 뷰 */
export interface RunSimView {
  /** 업그레이드가 적용된 런 전용 데이터 사본 (freshRunCopy) */
  readonly data: GameData;
  readonly characterId: string;
  /** 현재(다음에 처리할) 틱 번호. step() 1회마다 +1 */
  readonly tick: number;
  readonly tickHz: number;
  readonly plan: DungeonPlan;
  readonly roomIndex: number;
  readonly room: RoomRuntimeState;
  readonly player: PlayerState;
  /** 살아 있는 일반 적 (사망 시 즉시 제거) */
  readonly enemies: readonly EnemyState[];
  /** 보스 방이고 보스가 살아 있으면 non-null */
  readonly boss: BossState | null;
  readonly projectiles: readonly ProjectileState[];
  readonly telegraphs: readonly TelegraphState[];
  readonly floorItems: readonly FloorItemState[];
  /** 이번 런에서 얻은(아직 지급 전) 통화 */
  readonly shardsEarned: number;
  /** 정리한 전투 방 수 */
  readonly roomsCleared: number;
  readonly outcome: ReturnOutcome | null;

  /** 지금 상호작용 키를 누르면 일어날 일 */
  getInteraction(): InteractionPrompt | null;
  /** 남은 스킬 쿨타임(ms). 준비되었으면 0 */
  getSkillCooldownRemainingMs(): number;
  getDodgeCooldownRemainingMs(): number;
  /** 다음 기본 공격이 사용할 무기 id (루팅 무기 + MP 충분 → 루팅, 아니면 기본 무기) */
  getNextAttackWeaponId(): string;
  /** 플레이어 무적 여부 */
  isPlayerInvulnerable(): boolean;
}

export interface RunSimulationOptions {
  /** 업그레이드가 이미 적용된 런 전용 데이터 사본 */
  data: GameData;
  characterId: string;
  seed: number;
}

/** 디버그/테스트 명령 — 다음 step() 시작 시 적용된다 (결정론 유지) */
export type SimDebugCommand =
  | { type: 'killAllEnemies' }
  | { type: 'setGodMode'; on: boolean }
  | { type: 'teleportPlayer'; x: number; y: number }
  | { type: 'setPlayerHp'; hp: number }
  | { type: 'damageBoss'; amount: number };
