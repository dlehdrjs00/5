/**
 * 테스트·디버그 도구 전용 보조 함수 (게임 코드에서 사용 금지).
 * 시나리오 구성을 위해 RunSimulation 의 내부 상태를 직접 조작한다.
 */
import type { RoomKindKey } from '../types/gameData';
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

/**
 * 결정론적 자동 조종 입력 (뷰만 보고 결정).
 * 전투 중: 가장 가까운 적에게 접근(근접) / 거리 유지(원거리) + 공격 유지 + 주기적 스킬.
 * 비전투: 바닥 무기 → 문 순서로 이동해 상호작용.
 */
export function autopilotInput(view: RunSimView): InputSnapshot {
  const p = view.player;
  const inp = makeInput();
  const moveToward = (tx: number, ty: number, stopDist: number): number => {
    const dx = tx - p.x;
    const dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    if (d > stopDist) {
      inp.moveX = dx / d;
      inp.moveY = dy / d;
    }
    return d;
  };
  if (view.room.phase === 'combat') {
    let best: Combatant | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const e of view.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (e.alive && d < bestD) {
        best = e;
        bestD = d;
      }
    }
    if (view.boss !== null && view.boss.alive) {
      const d = Math.hypot(view.boss.x - p.x, view.boss.y - p.y);
      if (d < bestD) best = view.boss;
    }
    if (best !== null) {
      const weaponId = view.getNextAttackWeaponId();
      const melee = view.data.weapons.find((w) => w.id === weaponId)?.category === 'melee';
      moveToward(best.x, best.y, melee ? best.radius + 20 : 150);
    }
    inp.attackHeld = true;
    inp.skillPressed = view.tick % 90 === 0;
    return inp;
  }
  const item = view.floorItems[0];
  if (item !== undefined) {
    const d = moveToward(item.x, item.y, 6);
    inp.interactPressed = d <= 30 && view.tick % 2 === 0;
    return inp;
  }
  const exit = view.room.plan.exit;
  if (exit !== null) {
    const d = moveToward(exit.doorPx[0], exit.doorPx[1], 12);
    inp.interactPressed = d <= 30 && view.tick % 2 === 0;
  }
  return inp;
}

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

/** 바닥 무기를 직접 배치 */
export function placeFloorItemForTest(sim: RunSimulation, weaponId: string, x: number, y: number): number {
  const s = sim.internals();
  const uid = allocUid(s);
  s.floorItems.push({ uid, weaponId, x, y, source: 'normal' });
  return uid;
}
