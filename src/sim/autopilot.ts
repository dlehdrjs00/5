/**
 * 디버그 브리지 자동 조종 전용 입력 생성기.
 * DebugBridge.autopilot 이 켜졌을 때(개발 서버 또는 ?debug=1) DungeonScene 이 플레이어 입력 대신 사용한다.
 *
 * - 게임 규칙이 아니라 시연·회귀 확인용 결정론적 조작이다. 같은 뷰 → 같은 입력 (상태를 따로 기억하지 않는다).
 * - RunSimView(읽기 전용 뷰)만 읽고 시뮬레이션 상태를 바꾸지 않는다 (내부 상태 접근·테스트 보조 모듈 import 금지).
 * - 바닥 무기는 시뮬레이션이 실제로 장착해 주고 그 장착이 한 번으로 끝날 때만 주우러 간다 (wantsFloorItem:
 *   dungeon.loot.equipOnInteract·maxLootWeapons·replaceDestroysOld). 그 밖에는 바닥 무기를 두고 문으로 간다 —
 *   집을 수 없는 무기 앞에 멈춰 서거나 내려놓은 무기를 끝없이 다시 집지 않는다.
 */
import { EMPTY_INPUT, type Combatant, type InputSnapshot, type RunSimView } from './simTypes';

/** 자동 조종 조작 상수 (게임 데이터가 아닌 디버그 조작 튜닝 값) */
const AUTOPILOT_TUNING = Object.freeze({
  /** 근접 무기: 대상 반지름에 이 거리(px)를 더한 곳까지 다가간다 */
  meleeApproachMarginPx: 20,
  /** 원거리 무기: 대상과 이 거리(px)까지만 다가간다 */
  rangedKeepDistancePx: 150,
  /** 스킬 입력 주기(틱): tick 이 이 값의 배수인 틱에 스킬 키를 누른다 */
  skillPeriodTicks: 90,
  /** 바닥 무기 앞에서 멈추는 거리(px) */
  lootStopPx: 6,
  /** 문 앞에서 멈추는 거리(px) */
  doorStopPx: 12,
  /** 대상까지 이 거리(px) 이하면 상호작용 키를 누른다 */
  interactReachPx: 30,
  /** 상호작용 입력 주기(틱): 엣지 입력이 되도록 이 주기마다 한 번만 누른다 */
  interactPeriodTicks: 2,
});

/**
 * 바닥 무기를 주우러 갈 것인가 — 상호작용 키가 실제로 장착으로 이어지고, 그 장착이 한 번으로 끝날 때만.
 * - dungeon.loot.equipOnInteract 가 false 이거나 maxLootWeapons 가 1 미만이면 시뮬레이션이 바닥 무기를 상호작용 대상으로
 *   보지 않는다 (rooms.ts nearestFloorItem 과 같은 조건). 그 앞에 서서 키를 눌러도 아무 일도 일어나지 않는다.
 * - replaceDestroysOld 가 false 면 바꾼 무기가 집은 자리에 다시 놓인다. 루팅 무기를 든 채로 주우면 내려놓은 무기를 다음
 *   입력에 다시 집어 교체가 끝나지 않으므로, 루팅 무기가 없을 때만 줍는다.
 */
function wantsFloorItem(view: RunSimView): boolean {
  const loot = view.data.dungeon.loot;
  if (!loot.equipOnInteract || loot.maxLootWeapons < 1) return false;
  return loot.replaceDestroysOld || view.player.lootWeaponId === null;
}

/**
 * 결정론적 자동 조종 입력 (뷰만 보고 결정).
 * 전투 중: 가장 가까운 적에게 접근(근접) / 거리 유지(원거리) + 공격 유지 + 주기적 스킬.
 * 비전투: 주울 바닥 무기가 있으면(wantsFloorItem) 첫 바닥 무기로, 없으면 문으로 이동해 상호작용.
 */
export function autopilotInput(view: RunSimView): InputSnapshot {
  const t = AUTOPILOT_TUNING;
  const p = view.player;
  const inp: InputSnapshot = { ...EMPTY_INPUT };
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
      moveToward(best.x, best.y, melee ? best.radius + t.meleeApproachMarginPx : t.rangedKeepDistancePx);
    }
    inp.attackHeld = true;
    inp.skillPressed = view.tick % t.skillPeriodTicks === 0;
    return inp;
  }
  const item = wantsFloorItem(view) ? view.floorItems[0] : undefined;
  if (item !== undefined) {
    const d = moveToward(item.x, item.y, t.lootStopPx);
    inp.interactPressed = d <= t.interactReachPx && view.tick % t.interactPeriodTicks === 0;
    return inp;
  }
  const exit = view.room.plan.exit;
  if (exit !== null) {
    const d = moveToward(exit.doorPx[0], exit.doorPx[1], t.doorStopPx);
    inp.interactPressed = d <= t.interactReachPx && view.tick % t.interactPeriodTicks === 0;
  }
  return inp;
}
