/**
 * 디버그 브리지 자동 조종 전용 입력 생성기.
 * DebugBridge.autopilot 이 켜졌을 때(개발 서버 또는 ?debug=1) DungeonScene 이 플레이어 입력 대신 사용한다.
 *
 * - 게임 규칙이 아니라 시연·회귀 확인용 결정론적 조작이다. 같은 뷰 → 같은 입력 (상태를 따로 기억하지 않는다).
 * - RunSimView(읽기 전용 뷰)만 읽고 시뮬레이션 상태를 바꾸지 않는다 (내부 상태 접근·테스트 보조 모듈 import 금지).
 * - 바닥 무기는 루팅 규칙상 시뮬레이션이 장착해 주고 그 장착이 한 번으로 끝날 때만 주우러 간다 (wantsFloorItem:
 *   dungeon.loot.equipOnInteract·maxLootWeapons·replaceDestroysOld). 그 밖에는 바닥 무기를 두고 문으로 간다.
 *
 * 알려진 한계 — 상호작용 안내(getInteraction)를 보지 않고 거리 상수(AUTOPILOT_TUNING, 동봉 수치에 맞춘 값)만으로 멈추고
 * 누르기 때문에 생긴다. 동봉 데이터에서는 생기지 않고, 디버그 도구라 드문 데이터 조합은 고치지 않고 적어 둔다
 * (재현: tests/sim.autopilotLimits.test.ts).
 * - 문 앞 교체 반복: 문에서 interactReachPx 안이면 상호작용을 누르는데, 시뮬레이션은 범위 안의 바닥 무기를 문보다 먼저
 *   처리한다 (rooms.ts tryInteract). replaceDestroysOld 가 false 이고 드롭 자리가 문 가까이인 데이터에서는, 루팅 무기를 든 채
 *   문 앞에 선 자리(문에서 doorStopPx 안)에서 바닥 무기가 loot.interactRangePx 안이면 누를 때마다 교체만 되풀이해 방을
 *   나가지 못한다.
 * - 범위 밖 정지: 대상(바닥 무기·문) 앞에 선 자리가 데이터의 상호작용 범위 밖이면 눌러도 아무 일이 없어 그 자리에 멈춘다.
 *   loot.interactRangePx 가 lootStopPx 보다 작거나 dungeon.doorInteractRangePx 가 doorStopPx 보다 작은 데이터에서 생길 수 있고,
 *   벽에 붙은 자리의 대상이라 정지 거리까지 다가가지 못할 때도 닿은 자리가 범위 밖이면 같다.
 *   닿은 자리가 자동 조종의 누르는 거리(interactReachPx) 밖이면 데이터의 범위 안이어도 누르지 않고 멈춘다 — meta.rules.playerRadiusPx 가
 *   커서 벽에 막혀 문 중심에 다가가지 못하는 데이터가 그렇다 (동봉 문 자리에서는 반지름이 문과 벽 사이 거리 + interactReachPx,
 *   곧 46 을 넘을 때. 사람은 그 자리에서 눌러 지나갈 수 있다).
 */
import { EMPTY_INPUT, type Combatant, type InputSnapshot, type RunSimView } from './simTypes';
import { dirFromDeg, pointSegmentDistance } from './geometry';

/**
 * 자동 조종 조작 상수 (게임 데이터가 아닌 디버그 조작 튜닝 값).
 * 멈추는 거리·누르는 거리는 동봉 데이터의 상호작용 범위(loot.interactRangePx·dungeon.doorInteractRangePx)에 맞춘 값이고,
 * 데이터의 범위를 읽어 맞추지는 않는다 (머리말의 「알려진 한계」).
 */
const AUTOPILOT_TUNING = Object.freeze({
  /** 근접 무기: 대상 반지름에 이 거리(px)를 더한 곳까지 다가간다 */
  meleeApproachMarginPx: 20,
  /** 원거리 무기: 대상과 이 거리(px)까지만 다가간다 */
  rangedKeepDistancePx: 150,
  /** 스킬 입력 주기(틱): tick 이 이 값의 배수인 틱에 스킬 키를 누른다 */
  skillPeriodTicks: 90,
  /** 시연 중 적탄이 이 시간 안에 닿거나 지면·돌진 예고가 끝나갈 때 스텝 */
  bulletLookaheadS: 0.08,
  dodgeTelegraphProgress: 0.85,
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
 * 바닥 무기를 주우러 갈 것인가 — 루팅 규칙(dungeon.loot)상 상호작용이 장착으로 이어지고, 그 장착이 한 번으로 끝날 때만.
 * - dungeon.loot.equipOnInteract 가 false 이거나 maxLootWeapons 가 1 미만이면 시뮬레이션이 바닥 무기를 상호작용 대상으로
 *   보지 않는다 (rooms.ts nearestFloorItem 과 같은 조건). 그 앞에 서서 키를 눌러도 아무 일도 일어나지 않는다.
 * - replaceDestroysOld 가 false 면 바꾼 무기가 집은 자리에 다시 놓인다. 루팅 무기를 든 채로 주우면 내려놓은 무기를 다음
 *   입력에 다시 집어 교체가 끝나지 않으므로, 루팅 무기가 없을 때만 주우러 간다.
 * 어디로 갈지만 정한다 (거리·상호작용 범위는 보지 않는다). 주우러 가지 않기로 해도, 문 앞에서 누른 상호작용이 범위 안의
 * 바닥 무기에 먼저 닿는 것까지 막지는 못한다 — 머리말의 「알려진 한계」.
 */
function wantsFloorItem(view: RunSimView): boolean {
  const loot = view.data.dungeon.loot;
  if (!loot.equipOnInteract || loot.maxLootWeapons < 1) return false;
  return loot.replaceDestroysOld || view.player.lootWeaponId === null;
}

/** 화면에 보이는 위협만 이용한다. 좌우 중 방 중앙에 가까운 쪽으로 피한다. */
function evadeThreat(view: RunSimView, input: InputSnapshot): void {
  const p = view.player;
  if (view.isPlayerInvulnerable() || p.dodge || view.getDodgeCooldownRemainingMs() > 0) return;
  const [w, h] = view.data.meta.rules.roomSizePx;
  const sideStep = (dx: number, dy: number): void => {
    const sign = (h / 2 - p.y) * dx - (w / 2 - p.x) * dy < 0 ? -1 : 1;
    input.moveX = -dy * sign;
    input.moveY = dx * sign;
    input.dodgePressed = true;
    input.skillPressed = false;
  };
  for (const t of view.telegraphs) {
    if (t.progress < AUTOPILOT_TUNING.dodgeTelegraphProgress) continue;
    if (t.kind === 'groundCircle' && Math.hypot(p.x - t.x, p.y - t.y) <= p.radius + t.radiusPx) {
      return sideStep(1, 0);
    }
    if (t.kind === 'chargePath') {
      const { x, y } = dirFromDeg(t.dirDeg);
      const d = pointSegmentDistance(p.x, p.y, t.x, t.y, t.x + x * t.lengthPx, t.y + y * t.lengthPx);
      if (d <= p.radius + t.widthPx / 2) return sideStep(x, y);
    }
  }
  for (const b of view.projectiles) {
    if (b.owner !== 'enemy') continue;
    const ahead = b.speedPxS * AUTOPILOT_TUNING.bulletLookaheadS;
    const d = pointSegmentDistance(p.x, p.y, b.x, b.y, b.x + b.dirX * ahead, b.y + b.dirY * ahead);
    if (d <= p.radius + b.radius) return sideStep(b.dirX, b.dirY);
  }
}

/**
 * 결정론적 자동 조종 입력 (뷰만 보고 결정).
 * 전투 중: 가장 가까운 적에게 접근(근접) / 거리 유지(원거리) + 공격 유지 + 주기적 스킬 + 위험 시 회피.
 * 궁극기는 범위 안에 표적이 있을 때 쓴다. 진행 중인 회피·참격은 끊지 않는다.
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
    evadeThreat(view, inp);
    if (best && p.ultimateGauge >= 100 && !p.ultimate && !inp.dodgePressed && !p.dodge && p.skill?.type !== 'slash') {
      const ult = view.data.characters.find((c) => c.id === p.characterId)?.ultimate;
      if (ult) {
        const reach = ult.type === 'bloom' ? ult.radiusPx : ult.range;
        inp.ultimatePressed = Math.hypot(best.x - p.x, best.y - p.y) <= reach + best.radius;
      }
    }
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
