/**
 * 시뮬레이션 내부 상태 타입과 공용 헬퍼 (sim 계층 전용).
 *
 * - 공개 계약(simTypes.ts)의 상태 타입을 확장해 내부 관리용 필드를 덧붙인다.
 * - RunSimulation 은 이 객체들을 그대로 RunSimView 의 readonly 타입으로 노출한다
 *   (구조적 하위 타입이므로 복사 없이 렌더러가 매 프레임 읽을 수 있다).
 * - 규칙 값은 항상 SimState.data(업그레이드가 적용된 런 사본)에서 읽는다.
 */
import type { ChargeBudget } from './gauge';
import type { Rng } from '../core/Rng';
import type {
  BossPatternDef,
  CharacterDef,
  EnemyDef,
  GameData,
  ReturnOutcome,
  Rules,
  WeaponDef,
} from '../types/gameData';
import type {
  BossState,
  Combatant,
  DungeonPlan,
  EnemyDamageSource,
  EnemyState,
  FloorItemState,
  InputSnapshot,
  PlayerState,
  ProjectileState,
  PulseActiveState,
  RoomRuntimeState,
  SimDebugCommand,
  SimEvent,
  SlashActiveState,
  SwingState,
  TelegraphState,
} from './simTypes';

// ---------------------------------------------------------------------------
// 내부 확장 상태
// ---------------------------------------------------------------------------

export interface PulseInternal extends PulseActiveState {
  charge: ChargeBudget;
  /** 시전 시점의 대상 uid (retargetEachPulse = false 일 때만 사용) */
  castTargetUid: number;
}

export type SlashInternal = SlashActiveState & { charge: ChargeBudget };
export type SwingInternal = SwingState & { charge: ChargeBudget };
export type ActiveSkillInternal = SlashInternal | PulseInternal;

export interface PlayerInternal extends PlayerState {
  skill: ActiveSkillInternal | null;
  swing: SwingInternal | null;
}

export interface ProjectileInternal extends ProjectileState {
  charge?: ChargeBudget;
  /** 소모·제거·목표 수 도달로 무효화됨 — 이후 단계에서 무시하고 POST 에서 제거 */
  dead: boolean;
}

/** 적/보스에게 들어갈 대기 피해 (damageEnemies 단계에서 삽입 순서대로 적용) */
export interface PendingEnemyDamage {
  charge?: ChargeBudget;
  targetUid: number;
  amount: number;
  source: EnemyDamageSource;
}

/** 플레이어에게 들어갈 대기 피격 (돌진 접촉·지면 폭발 — damagePlayer 단계에서 판정) */
export interface PendingPlayerHit {
  ownerUid: number;
  damage: number;
  sourceKind: string;
}

/** id → 정의 조회 테이블 (런 사본으로부터 구축) */
export interface DefTables {
  readonly characters: ReadonlyMap<string, CharacterDef>;
  readonly weapons: ReadonlyMap<string, WeaponDef>;
  readonly enemies: ReadonlyMap<string, EnemyDef>;
  readonly bossPatterns: ReadonlyMap<string, BossPatternDef>;
}

/** 규칙 배열에서 미리 계산해 둔 플래그 (틱마다 배열 탐색을 피한다) */
export interface RuleFlags {
  readonly projectileEndsAtWall: boolean;
  readonly projectileEndsAtRange: boolean;
  readonly projectileEndsAtTargetCap: boolean;
  readonly facingOnMove: boolean;
  readonly facingOnAttack: boolean;
}

/** 시뮬레이션 전체 가변 상태 */
export interface SimState {
  readonly data: GameData;
  readonly rules: Rules;
  readonly defs: DefTables;
  readonly flags: RuleFlags;
  readonly hz: number;
  readonly roomW: number;
  readonly roomH: number;
  readonly rng: Rng;
  readonly seed: number;
  readonly character: CharacterDef;
  readonly plan: DungeonPlan;
  /** 다음에 처리할 틱 번호 (step 처리 중에는 '현재 틱') */
  tick: number;
  roomIndex: number;
  room: RoomRuntimeState;
  readonly player: PlayerInternal;
  /** 살아 있는 일반 적 (spawnIndex 오름차순 유지) */
  readonly enemies: EnemyState[];
  boss: BossState | null;
  readonly projectiles: ProjectileInternal[];
  readonly telegraphs: TelegraphState[];
  readonly floorItems: FloorItemState[];
  shardsEarned: number;
  roomsCleared: number;
  outcome: ReturnOutcome | null;
  /** 이번 step 에서 발생한 이벤트 (step 종료 시 반환 후 교체) */
  events: SimEvent[];
  readonly pendingEnemyDamage: PendingEnemyDamage[];
  readonly pendingPlayerHits: PendingPlayerHit[];
  readonly debugQueue: SimDebugCommand[];
  nextUid: number;
  godMode: boolean;
  /** 이번 틱 checkClear 에서 방이 정리됨 → damagePlayer·recoverIfAlive 생략 */
  clearedThisTick: boolean;
  /** 초당 회복량 누산기 (hpRegen / passiveMpRegen) */
  hpRegenAcc: number;
  mpRegenAcc: number;
  /** 이번 틱 입력 */
  input: InputSnapshot;
  /** gatherCombatants 재사용 버퍼 (틱당 할당 방지) */
  readonly scratchCombatants: Combatant[];
}

// ---------------------------------------------------------------------------
// 공용 상수/헬퍼
// ---------------------------------------------------------------------------

/** 경계 포함 비교용 허용 오차 (geometry.ts 와 같은 크기) */
export const SIM_EPS = 1e-9;

export function allocUid(s: SimState): number {
  const uid = s.nextUid;
  s.nextUid += 1;
  return uid;
}

export function emit(s: SimState, ev: SimEvent): void {
  s.events.push(ev);
}

export function buildDefTables(data: GameData): DefTables {
  const characters = new Map<string, CharacterDef>();
  for (const c of data.characters) characters.set(c.id, c);
  const weapons = new Map<string, WeaponDef>();
  for (const w of data.weapons) weapons.set(w.id, w);
  const enemies = new Map<string, EnemyDef>();
  for (const e of data.enemies) enemies.set(e.id, e);
  const bossPatterns = new Map<string, BossPatternDef>();
  for (const p of data.boss.patterns) bossPatterns.set(p.id, p);
  return { characters, weapons, enemies, bossPatterns };
}

export function buildRuleFlags(rules: Rules): RuleFlags {
  return {
    projectileEndsAtWall: rules.attacks.projectileEnd.includes('wall'),
    projectileEndsAtRange: rules.attacks.projectileEnd.includes('range'),
    projectileEndsAtTargetCap: rules.attacks.projectileEnd.includes('targetCap'),
    facingOnMove: rules.aim.facingUpdates.includes('move'),
    facingOnAttack: rules.aim.facingUpdates.includes('aimOnAttack'),
  };
}

export function requireWeapon(s: SimState, id: string): WeaponDef {
  const w = s.defs.weapons.get(id);
  if (!w) throw new Error(`[sim] 알 수 없는 무기 id: ${id}`);
  return w;
}

export function requireEnemyDef(s: SimState, id: string): EnemyDef {
  const e = s.defs.enemies.get(id);
  if (!e) throw new Error(`[sim] 알 수 없는 적 id: ${id}`);
  return e;
}

export function requireBossPattern(s: SimState, id: string): BossPatternDef {
  const p = s.defs.bossPatterns.get(id);
  if (!p) throw new Error(`[sim] 알 수 없는 보스 패턴 id: ${id}`);
  return p;
}

/**
 * 살아 있는 적+보스 목록 (재사용 버퍼에 채워 반환).
 * 주의: 반환 배열은 다음 gatherCombatants 호출 시 덮어써진다 — 중첩 호출 금지.
 */
export function gatherCombatants(s: SimState): readonly Combatant[] {
  const out = s.scratchCombatants;
  out.length = 0;
  for (const e of s.enemies) if (e.alive) out.push(e);
  if (s.boss !== null && s.boss.alive) out.push(s.boss);
  return out;
}

/** uid 로 살아 있는 적/보스 조회 */
export function findLiveCombatant(s: SimState, uid: number): Combatant | null {
  for (const e of s.enemies) if (e.uid === uid && e.alive) return e;
  if (s.boss !== null && s.boss.uid === uid && s.boss.alive) return s.boss;
  return null;
}

/**
 * 자원(HP·방어막·MP) 동결 여부: freezeResourcesOutsideCombat 이면 전투 중이 아닐 때
 * (시작·보물 방, 정리된 방) 회복도 소모도 일어나지 않는다.
 */
export function resourcesFrozen(s: SimState): boolean {
  return s.room.phase !== 'combat' && s.rules.run.freezeResourcesOutsideCombat;
}

export function pushEnemyDamage(
  s: SimState, targetUid: number, amount: number, source: EnemyDamageSource, charge?: ChargeBudget,
): void {
  s.pendingEnemyDamage.push({ targetUid, amount, source, charge });
}

/** 배열에서 값의 등장 횟수 (적당 접촉 횟수 판정용, 작은 배열 전용) */
export function countOf(arr: readonly number[], v: number): number {
  let n = 0;
  for (const x of arr) if (x === v) n += 1;
  return n;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
