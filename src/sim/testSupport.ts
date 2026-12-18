/**
 * 테스트 전용 보조 함수 (게임 코드에서 import 금지).
 * 시나리오 구성을 위해 RunSimulation 의 내부 상태를 직접 조작한다.
 * src/ 의 다른 파일이 이 모듈을 어떤 형태로도 import 하지 않는다는 계약은 tests/contracts.imports.test.ts 가 검사한다.
 *
 * 디버그 브리지 자동 조종 입력(autopilotInput)은 ./autopilot 에 있다.
 * 기존 테스트의 import 가 그대로 동작하도록 여기서 다시 내보낼 뿐이며, 게임 코드는 ./autopilot 을 직접 import 한다.
 */
import type { EnemyDef, GameData, ProjectileAttackDef, RoomKindKey, TickPhase } from '../types/gameData';
import { allocUid, type ProjectileInternal, type SimState } from './internalTypes';
import { spawnEnemyBullet } from './projectiles';
import { createBoss, createEnemy, enterRoom } from './rooms';
import type { RunSimulation } from './RunSimulation';
import {
  EMPTY_INPUT,
  type BossState,
  type Combatant,
  type EnemyState,
  type InputSnapshot,
  type RunSimView,
  type SimEvent,
} from './simTypes';

/** 행동 정지용으로 쓰는 아주 먼 미래 틱 */
const FAR_FUTURE_TICK = 1_000_000_000;

/** 일부 필드만 지정한 입력 스냅샷 */
export function makeInput(partial: Partial<InputSnapshot> = {}): InputSnapshot {
  return { ...EMPTY_INPUT, ...partial };
}

/** 이벤트와 처리된 틱 번호 */
export interface TickedEvent {
  tick: number;
  ev: SimEvent;
}

/** 같은 입력으로 n 틱 진행하고, 처리된 틱 번호와 함께 이벤트를 모은다 */
export function stepN(sim: RunSimulation, n: number, input: InputSnapshot = EMPTY_INPUT): TickedEvent[] {
  const out: TickedEvent[] = [];
  for (let i = 0; i < n; i++) {
    const tick = sim.tick;
    for (const ev of sim.step(input)) out.push({ tick, ev });
  }
  return out;
}

/** 상태 전체의 JSON 스냅샷 (결정론 비교용) */
export function snapshotState(view: RunSimView): string {
  return JSON.stringify({
    tick: view.tick,
    roomIndex: view.roomIndex,
    room: { phase: view.room.phase, enterTick: view.room.enterTick, exitOpen: view.room.exitOpen, clearedTick: view.room.clearedTick },
    player: view.player,
    enemies: view.enemies,
    boss: view.boss,
    projectiles: view.projectiles,
    telegraphs: view.telegraphs,
    floorItems: view.floorItems,
    shardsEarned: view.shardsEarned,
    roomsCleared: view.roomsCleared,
    outcome: view.outcome,
    plan: view.plan,
  });
}

/** 디버그 브리지 자동 조종 입력 (구현은 ./autopilot — 기존 테스트 import 호환용 재수출) */
export { autopilotInput } from './autopilot';

/** 내부 상태 접근 */
export function simState(sim: RunSimulation): SimState {
  return sim.internals();
}

/** 이번 step 전에 쌓인 이벤트를 꺼낸다 (생성자/테스트 조작으로 발생한 이벤트) */
export function drainEvents(sim: RunSimulation): SimEvent[] {
  const s = sim.internals();
  const out = s.events;
  s.events = [];
  return out;
}

/** 특정 방으로 즉시 입장 (문 사용 없이). 발생한 이벤트를 반환 */
export function enterRoomForTest(sim: RunSimulation, index: number): SimEvent[] {
  const s = sim.internals();
  enterRoom(s, index, null);
  return drainEvents(sim);
}

/** 계획에서 kind 인 첫 방 인덱스 (없으면 -1) */
export function findRoomIndex(sim: RunSimulation, kind: RoomKindKey): number {
  return sim.plan.rooms.findIndex((r) => r.kind === kind);
}

/** 현재 방의 적/보스를 모두 제거 (방 정리는 일어나지 않음 — 전투 방이면 다음 step 에서 정리됨) */
export function clearCombatantsForTest(sim: RunSimulation): void {
  const s = sim.internals();
  s.enemies.length = 0;
  s.boss = null;
}

export interface SpawnEnemyOptions {
  /** true 면 grace 를 건너뛰고 즉시 move 상태로 시작 */
  active?: boolean;
  /** true 면 행동하지 않도록 정지 (grace 를 먼 미래까지 연장) */
  frozen?: boolean;
}

/** 현재 방에 일반 적을 추가 (spawnIndex 는 기존 최댓값 + 1) */
export function spawnEnemyForTest(
  sim: RunSimulation,
  defId: string,
  x: number,
  y: number,
  opts: SpawnEnemyOptions = {},
): EnemyState {
  const s = sim.internals();
  let spawnIndex = 0;
  for (const e of s.enemies) spawnIndex = Math.max(spawnIndex, e.spawnIndex + 1);
  const e = createEnemy(s, defId, x, y, spawnIndex);
  if (opts.active === true) {
    e.ai = 'move';
    e.stateStartTick = s.tick;
  }
  if (opts.frozen === true) freezeForTest(e);
  s.enemies.push(e);
  return e;
}

/** 현재 방에 보스를 배치 (기존 보스 교체) */
export function spawnBossForTest(sim: RunSimulation, x?: number, y?: number): BossState {
  const s = sim.internals();
  const b = createBoss(s);
  if (x !== undefined) b.x = x;
  if (y !== undefined) b.y = y;
  s.boss = b;
  return b;
}

/** 개체를 행동 정지시킨다 (피격은 가능) */
export function freezeForTest(c: Combatant): void {
  if (c.isBoss) {
    c.stage = 'grace';
    c.stageStartTick = FAR_FUTURE_TICK;
  } else {
    c.ai = 'grace';
    c.stateStartTick = FAR_FUTURE_TICK;
  }
}

export interface TestBulletOptions {
  x: number;
  y: number;
  deg?: number;
  speedPxS?: number;
  rangePx?: number;
  damage?: number;
  erasable?: boolean;
  attackKind?: 'line' | 'fan' | 'radial';
  ownerUid?: number;
  color?: string;
}

/** 적 탄을 직접 생성 */
export function spawnEnemyBulletForTest(sim: RunSimulation, o: TestBulletOptions): ProjectileInternal {
  const s = sim.internals();
  return spawnEnemyBullet(s, {
    sourceId: 'test',
    ownerUid: o.ownerUid ?? -1,
    x: o.x,
    y: o.y,
    deg: o.deg ?? 0,
    speedPxS: o.speedPxS ?? 0,
    rangePx: o.rangePx ?? 400,
    damage: o.damage ?? 1,
    erasable: o.erasable ?? true,
    attackKind: o.attackKind ?? 'line',
    color: o.color ?? '#FFFFFF',
  });
}

/** 직선/부채꼴 탄을 쏘는 적 정의와 그 공격 (데이터 순서상 첫 번째) */
export interface ShooterDefForTest {
  def: EnemyDef;
  attack: ProjectileAttackDef;
}

/** 적 탄 시나리오의 수치(속도·사거리·피해·지우기 가능·종류·색)를 가져올 적 — 데이터에 없으면 예외 */
export function findShooterDefForTest(data: GameData): ShooterDefForTest {
  for (const def of data.enemies) {
    const attack = def.attack;
    if (attack.kind === 'line' || attack.kind === 'fan') return { def, attack };
  }
  throw new Error('[testSupport] 직선/부채꼴 탄을 쏘는 적 정의가 없습니다');
}

/**
 * 다음 step 의 탄 이동(PRE)에서 플레이어 몸에 닿는 적 탄을 만든다.
 * 플레이어 기준 fromDeg 방향, 접촉 거리(playerRadiusPx + projectileRadiusPx)보다 반 틱 이동만큼 먼 곳에서 플레이어 쪽으로 날린다.
 * 탄 수치는 shooter 공격 정의를 따른다.
 */
export function spawnIncomingShotForTest(
  sim: RunSimulation,
  shooter: ShooterDefForTest,
  fromDeg = 0,
  ownerUid = -1,
): ProjectileInternal {
  const s = sim.internals();
  const { def, attack } = shooter;
  const dist = s.rules.playerRadiusPx + s.rules.attacks.projectileRadiusPx + attack.speedPxS / s.hz / 2;
  const rad = (fromDeg * Math.PI) / 180;
  return spawnEnemyBulletForTest(sim, {
    x: s.player.x + Math.cos(rad) * dist,
    y: s.player.y + Math.sin(rad) * dist,
    deg: fromDeg + 180,
    speedPxS: attack.speedPxS,
    rangePx: attack.rangePx,
    damage: attack.damage,
    erasable: attack.erasable,
    attackKind: attack.kind,
    ownerUid,
    color: def.color,
  });
}

/** 바닥 무기를 직접 배치 */
export function placeFloorItemForTest(sim: RunSimulation, weaponId: string, x: number, y: number): number {
  const s = sim.internals();
  const uid = allocUid(s);
  s.floorItems.push({ uid, weaponId, x, y, source: 'normal' });
  return uid;
}

/**
 * tickOrder 에서 phase 를 anchor 바로 앞으로 옮긴 새 배열 (원본은 바꾸지 않는다).
 * 단계 실행 순서가 데이터를 따르는지 확인하는 테스트에서 런 사본의 meta.rules.tickOrder 에 넣어 쓴다.
 * 두 단계가 모두 들어 있어야 하며, 같은 단계를 넘기면 예외.
 */
export function moveTickPhaseBefore(order: readonly TickPhase[], phase: TickPhase, anchor: TickPhase): TickPhase[] {
  if (phase === anchor || !order.includes(phase) || !order.includes(anchor)) {
    throw new Error(`[testSupport] tickOrder 에 서로 다른 단계 '${phase}', '${anchor}' 가 모두 있어야 합니다: ${order.join(',')}`);
  }
  const rest = order.filter((p) => p !== phase);
  const at = rest.indexOf(anchor);
  return [...rest.slice(0, at), phase, ...rest.slice(at)];
}
