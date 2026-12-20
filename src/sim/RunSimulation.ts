/**
 * 결정론적 런 시뮬레이션 오케스트레이터 (고정 tickHz, 시드 RNG).
 * 명세: IMPLEMENTATION_SPEC §2 전체 / 공개 API §2.19
 *
 * 한 틱(step) 처리 순서:
 *   0. outcome 이 정해졌으면 아무것도 하지 않고 [] 반환
 *   1. 대기 중 디버그 명령 적용
 *   2. PRE: 상호작용 → 회피·궁극기 시전·이동 → 폭우 둔화 갱신 → 일반 적 AI → 보스 AI → 투사체 이동
 *      (상호작용으로 방이 바뀌면 이번 step 은 즉시 종료)
 *   3. meta.rules.tickOrder 를 배열 순서대로 이름 디스패치
 *   4. POST: 종료된 투사체/swing/스킬/회피/궁극기 제거, 텔레그래프 재구성, tick++
 */
import { Rng } from '../core/Rng';
import type { TickPhase } from '../types/gameData';
import { clampCircleToRoom } from './geometry';
import { updateBoss } from './bossAI';
import { damageEnemiesPhase, damagePlayerPhase, eraseProjectilesPhase, killPlayer, recoverPhase } from './combat';
import { planDungeon } from './DungeonPlanner';
import { updateEnemies } from './enemyAI';
import {
  buildDefTables,
  buildRuleFlags,
  pushEnemyDamage,
  requireWeapon,
  type PlayerInternal,
  type SimState,
} from './internalTypes';
import { basicPhase, movePlayer, nextAttackWeaponId, skillPhase, updateMoveIntent } from './player';
import { compactProjectiles, moveProjectiles } from './projectiles';
import { checkClearPhase, enterRoom, getInteractionPrompt, tryInteract } from './rooms';
import {
  EMPTY_INPUT,
  type BossState,
  type DungeonPlan,
  type EnemyState,
  type FloorItemState,
  type InputSnapshot,
  type InteractionPrompt,
  type PlayerState,
  type ProjectileState,
  type RoomRuntimeState,
  type RunSimulationOptions,
  type RunSimView,
  type SimDebugCommand,
  type SimEvent,
  type TelegraphState,
} from './simTypes';
import { rebuildTelegraphs } from './telegraphs';
import { ticksToMs } from './time';
import { sustainRainSlow } from './ultimate';
import type { GameData, ReturnOutcome } from '../types/gameData';

/** tickOrder 이름 → 단계 함수 (순서는 데이터가 정한다) */
const TICK_PHASES: Readonly<Record<TickPhase, (s: SimState) => void>> = {
  skill: skillPhase,
  basic: basicPhase,
  eraseProjectiles: eraseProjectilesPhase,
  damageEnemies: damageEnemiesPhase,
  checkClear: checkClearPhase,
  damagePlayer: damagePlayerPhase,
  recoverIfAlive: recoverPhase,
};

/** 생성자 옵션으로 초기 상태를 만든다 (계획 생성까지 — 0번 방 입장은 호출부에서) */
function createSimState(opts: RunSimulationOptions): SimState {
  const data = opts.data;
  const rules = data.meta.rules;
  const defs = buildDefTables(data);
  const character = defs.characters.get(opts.characterId);
  if (character === undefined) throw new Error(`[sim] 알 수 없는 캐릭터 id: ${opts.characterId}`);
  const rng = new Rng(opts.seed);
  const plan = planDungeon(data, rng, opts.seed);
  const [roomW, roomH] = rules.roomSizePx;
  const stats = character.stats;
  const full = rules.run.fullAtStart;
  const spawn = clampCircleToRoom(data.dungeon.spawnPx[0], data.dungeon.spawnPx[1], rules.playerRadiusPx, roomW, roomH);

  const player: PlayerInternal = {
    characterId: character.id,
    x: spawn.x,
    y: spawn.y,
    radius: rules.playerRadiusPx,
    speedPxS: stats.speed,
    facingDeg: rules.initialFacingDeg,
    moving: false,
    moveDirX: 0,
    moveDirY: 0,
    // HP 는 0 이면 사망이므로 fullAtStart 에 없어도 최대치로 시작한다
    hp: stats.hp,
    maxHp: stats.hp,
    shield: full.includes('shield') ? stats.shield : 0,
    maxShield: stats.shield,
    mp: full.includes('mp') ? stats.mp : 0,
    maxMp: stats.mp,
    alive: true,
    invulnEndTick: 0,
    shieldClockStartTick: 0,
    shieldRegenCount: 0,
    starterWeaponId: character.startingWeaponId,
    lootWeaponId: null,
    attackReadyTick: 0,
    lastAttackTick: null,
    swing: null,
    skillReadyTick: 0,
    lastCastTick: null,
    skill: null,
    dodgeReadyTick: 0,
    dodge: null,
    ultimateGauge: 0,
    ultimate: null,
  };

  const firstPlan = plan.rooms[0];
  if (firstPlan === undefined) throw new Error('[sim] 던전 계획에 방이 없습니다');

  const s: SimState = {
    data,
    rules,
    defs,
    flags: buildRuleFlags(rules),
    hz: rules.tickHz,
    roomW,
    roomH,
    rng,
    seed: opts.seed,
    character,
    plan,
    tick: 0,
    roomIndex: 0,
    room: { plan: firstPlan, phase: 'peaceful', enterTick: 0, exitOpen: false, clearedTick: null },
    player,
    enemies: [],
    boss: null,
    projectiles: [],
    telegraphs: [],
    floorItems: [],
    shardsEarned: data.hub.economy.reward.start,
    roomsCleared: 0,
    outcome: null,
    events: [],
    pendingEnemyDamage: [],
    pendingPlayerHits: [],
    debugQueue: [],
    nextUid: 1, // 0 = 플레이어
    godMode: false,
    clearedThisTick: false,
    hpRegenAcc: 0,
    mpRegenAcc: 0,
    input: EMPTY_INPUT,
    scratchCombatants: [],
  };
  requireWeapon(s, character.startingWeaponId); // 기본 무기 정의 검증
  return s;
}

/** 대기 중 디버그 명령 적용 (step 시작 시) */
function applyDebugCommands(s: SimState): void {
  if (s.debugQueue.length === 0) return;
  const cmds = s.debugQueue.splice(0, s.debugQueue.length);
  const p = s.player;
  for (const cmd of cmds) {
    switch (cmd.type) {
      case 'killAllEnemies':
        // HP 0 → 다음 damageEnemies 단계에서 사망 처리
        for (const e of s.enemies) if (e.alive) e.hp = 0;
        if (s.boss !== null && s.boss.alive) s.boss.hp = 0;
        break;
      case 'setGodMode':
        s.godMode = cmd.on;
        break;
      case 'teleportPlayer': {
        if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.y)) break;
        const c = clampCircleToRoom(cmd.x, cmd.y, p.radius, s.roomW, s.roomH);
        p.x = c.x;
        p.y = c.y;
        break;
      }
      case 'setPlayerHp':
        if (!Number.isFinite(cmd.hp) || !p.alive) break;
        p.hp = Math.min(p.maxHp, Math.max(0, cmd.hp));
        if (p.hp <= 0 && s.outcome === null) killPlayer(s);
        break;
      case 'damageBoss':
        // 디버그 피해는 대기 피해로 추가 (damageEnemies 단계에서 일반 피해와 같은 경로로 처리)
        if (s.boss !== null && s.boss.alive && Number.isFinite(cmd.amount) && cmd.amount > 0) {
          pushEnemyDamage(s, s.boss.uid, cmd.amount, 'debug');
        }
        break;
    }
  }
}

/** PRE 단계. 방 전환이 일어났으면 true */
function runPre(s: SimState): boolean {
  if (tryInteract(s)) return true;
  updateMoveIntent(s, s.input);
  movePlayer(s);
  if (s.room.phase === 'combat') {
    sustainRainSlow(s);
    updateEnemies(s);
    updateBoss(s);
  }
  moveProjectiles(s);
  return false;
}

/** tickOrder 를 데이터 순서대로 실행. 런 결과가 정해지면 남은 단계는 건너뛴다 */
function runTickOrder(s: SimState): void {
  for (const name of s.rules.tickOrder) {
    const phase = TICK_PHASES[name];
    if (phase === undefined) continue;
    phase(s);
    if (s.outcome !== null) break;
  }
}

/** POST 단계 */
function runPost(s: SimState): void {
  compactProjectiles(s);
  const p = s.player;
  if (p.swing !== null && s.tick + 1 >= p.swing.endTick) p.swing = null;
  if (p.skill !== null && s.tick + 1 >= p.skill.endTick) p.skill = null;
  if (p.dodge !== null && s.tick + 1 >= p.dodge.endTick) p.dodge = null;
  if (p.ultimate !== null && s.tick + 1 >= p.ultimate.endTick) p.ultimate = null;
  rebuildTelegraphs(s);
  s.tick += 1;
}

export class RunSimulation implements RunSimView {
  private readonly s: SimState;

  constructor(opts: RunSimulationOptions) {
    // 자원은 createSimState 에서 fullAtStart 에 따라 업그레이드 반영 최대치로 채워진다 (applyBeforeRefill)
    this.s = createSimState(opts);
    // 0번 방 입장 — roomEntered 등은 첫 step() 결과에 포함된다
    enterRoom(this.s, 0, null);
  }

  // ----- RunSimView -----
  get data(): GameData {
    return this.s.data;
  }
  get characterId(): string {
    return this.s.player.characterId;
  }
  get tick(): number {
    return this.s.tick;
  }
  get tickHz(): number {
    return this.s.hz;
  }
  get plan(): DungeonPlan {
    return this.s.plan;
  }
  get roomIndex(): number {
    return this.s.roomIndex;
  }
  get room(): RoomRuntimeState {
    return this.s.room;
  }
  get player(): PlayerState {
    return this.s.player;
  }
  get enemies(): readonly EnemyState[] {
    return this.s.enemies;
  }
  get boss(): BossState | null {
    return this.s.boss;
  }
  get projectiles(): readonly ProjectileState[] {
    return this.s.projectiles;
  }
  get telegraphs(): readonly TelegraphState[] {
    return this.s.telegraphs;
  }
  get floorItems(): readonly FloorItemState[] {
    return this.s.floorItems;
  }
  get shardsEarned(): number {
    return this.s.shardsEarned;
  }
  get roomsCleared(): number {
    return this.s.roomsCleared;
  }
  get outcome(): ReturnOutcome | null {
    return this.s.outcome;
  }

  getInteraction(): InteractionPrompt | null {
    return getInteractionPrompt(this.s);
  }

  getSkillCooldownRemainingMs(): number {
    return Math.max(0, ticksToMs(this.s.player.skillReadyTick - this.s.tick, this.s.hz));
  }

  getDodgeCooldownRemainingMs(): number {
    return Math.max(0, ticksToMs(this.s.player.dodgeReadyTick - this.s.tick, this.s.hz));
  }

  getNextAttackWeaponId(): string {
    return nextAttackWeaponId(this.s);
  }

  isPlayerInvulnerable(): boolean {
    return this.s.tick < this.s.player.invulnEndTick;
  }

  // ----- 진행 -----

  /** 1틱 진행. 이번 틱에 발생한 이벤트를 반환한다 (생성자 이벤트는 첫 호출에 포함) */
  step(input: InputSnapshot): SimEvent[] {
    const s = this.s;
    if (s.outcome !== null) return [];
    s.input = input;
    s.clearedThisTick = false;
    applyDebugCommands(s);
    if (s.outcome === null && !runPre(s)) runTickOrder(s);
    runPost(s);
    const out = s.events;
    s.events = [];
    return out;
  }

  /** 디버그 명령 — 다음 step() 시작 시 적용 (결정론 유지) */
  queueDebug(cmd: SimDebugCommand): void {
    this.s.debugQueue.push(cmd);
  }

  /**
   * 내부 가변 상태 (테스트·디버그 도구 전용). 게임 코드(렌더러/UI/씬)는 RunSimView 만 사용할 것.
   * @internal
   */
  internals(): SimState {
    return this.s;
  }
}
