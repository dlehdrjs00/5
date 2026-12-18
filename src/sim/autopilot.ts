/**
 * 디버그 브리지 자동 조종 전용 입력 생성기.
 * DebugBridge.autopilot 이 켜졌을 때(개발 서버 또는 ?debug=1) DungeonScene 이 플레이어 입력 대신 사용한다.
 *
 * - 게임 규칙이 아니라 시연·회귀 확인용 결정론적 조작이다. 같은 뷰 → 같은 입력.
 * - RunSimView(읽기 전용 뷰)만 읽고 시뮬레이션 상태를 바꾸지 않는다 (내부 상태 접근·테스트 보조 모듈 import 금지).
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
 * 결정론적 자동 조종 입력 (뷰만 보고 결정).
 * 전투 중: 가장 가까운 적에게 접근(근접) / 거리 유지(원거리) + 공격 유지 + 주기적 스킬.
 * 비전투: 바닥 무기 → 문 순서로 이동해 상호작용.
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
  const item = view.floorItems[0];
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
