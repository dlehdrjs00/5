/**
 * 터치 포인터 상태 — 순수 로직(DOM·Phaser 없음, node 테스트가 그대로 싣는다).
 *
 * 규칙
 * - 역할 고정: 손가락이 닿은 순간(down)의 역할(stick|attack|skill|dodge|ultimate|interact|없음)을 그 손가락이 떨어질 때까지 바꾸지 않는다.
 *   다른 버튼 위로 흘러가거나 영역 밖으로 나가도 추가 발동·역할 변경이 없다.
 * - 스틱은 한 번에 손가락 하나만. 이미 스틱 손가락이 있으면 새 손가락은 역할이 없다(떨어질 때까지 계속 없음).
 *   버튼은 손가락마다 독립이다(두 손가락이 같은 버튼을 누르면 누름 두 번, 홀드는 하나라도 남아 있는 동안).
 * - 홀드: 그 역할을 가진 활성 손가락이 하나라도 있으면 held.
 * - 누름 래치: 역할별로 "아직 소비되지 않은 누름을 가진 손가락 id 집합"을 둔다. sample() 이 집합을 비우며 소비한다.
 *   짧은 탭(다운·업이 sample 사이에 끝남)도 다음 sample 에서 pressed 한 번이 된다. 공격·스킬은 held 에도 한 번 반영한다.
 * - 정상 해제(up): 홀드만 푼다. 미소비 누름은 남긴다(짧은 탭 보장).
 *   비정상 해제(cancel — pointercancel, 잃어버린 포인터 캡처): 그 손가락의 미소비 누름까지 버린다.
 * - 이미 떨어진 손가락에 대한 up·cancel 은 아무 일도 하지 않는다(pointerup 뒤에 오는 lostpointercapture 등).
 * - seq 는 입력 이벤트 순번(InputManager 가 매기는 단조 증가 값)이다. 스틱이 정지 → 이동으로 바뀐 순번을 기억해
 *   키 이동과 둘 다 유효할 때 "가장 최근에 유효해진 입력원"을 고르는 데 쓴다.
 */
import type { TouchZone } from './touchLayout';
import { stickMove, stickStart, stickVector, type StickState } from './stick';

export type TouchRole = TouchZone;

/** 누름(엣지)을 래치하는 역할 */
export type TouchPressRole = Exclude<TouchRole, 'stick'>;

export interface TouchSample {
  moveX: number;
  moveY: number;
  moving: boolean;
  /** 스틱이 정지에서 이동으로 바뀐 이벤트 순번(이동 중이 아니면 null) */
  movingSinceSeq: number | null;
  attackHeld: boolean;
  attackPressed: boolean;
  skillHeld: boolean;
  skillPressed: boolean;
  dodgePressed: boolean;
  ultimatePressed: boolean;
  interactPressed: boolean;
}

export const EMPTY_TOUCH_SAMPLE: Readonly<TouchSample> = Object.freeze({
  moveX: 0,
  moveY: 0,
  moving: false,
  movingSinceSeq: null,
  attackHeld: false,
  attackPressed: false,
  skillHeld: false,
  skillPressed: false,
  dodgePressed: false,
  ultimatePressed: false,
  interactPressed: false,
});

const PRESS_ROLES: readonly TouchPressRole[] = ['attack', 'skill', 'dodge', 'ultimate', 'interact'];

export class TouchInputState {
  /** 활성 손가락 id → 역할(null = 역할 없음) */
  private readonly roles = new Map<number, TouchRole | null>();
  private stickId: number | null = null;
  private stickState: StickState | null = null;
  private stickMovingSince: number | null = null;
  /** 역할별 미소비 누름을 가진 손가락 id */
  private readonly pending: Record<TouchPressRole, Set<number>> = {
    attack: new Set<number>(),
    skill: new Set<number>(),
    dodge: new Set<number>(),
    ultimate: new Set<number>(),
    interact: new Set<number>(),
  };

  /**
   * 손가락이 닿음. role 은 닿은 자리의 역할(없으면 null). 실제로 맡긴 역할을 돌려준다
   * (이미 스틱 손가락이 있으면 stick 은 null).
   */
  down(id: number, x: number, y: number, role: TouchRole | null, _seq: number): TouchRole | null {
    // 끝 이벤트를 놓친 같은 id 가 다시 닿으면 앞의 것을 정상 해제로 정리하고 새로 받는다
    if (this.roles.has(id)) this.up(id);
    let assigned: TouchRole | null = role;
    if (assigned === 'stick') {
      if (this.stickId !== null) {
        assigned = null;
      } else {
        this.stickId = id;
        this.stickState = stickStart(x, y);
        this.stickMovingSince = null;
      }
    } else if (assigned !== null) {
      this.pending[assigned].add(id);
    }
    this.roles.set(id, assigned);
    return assigned;
  }

  /** 손가락 이동. 스틱 손가락만 의미가 있다(버튼 역할은 움직여도 그대로) */
  move(id: number, x: number, y: number, seq: number): void {
    if (id !== this.stickId || this.stickState === null) return;
    const wasMoving = this.stickState.moving;
    this.stickState = stickMove(this.stickState, x, y);
    if (!wasMoving && this.stickState.moving) this.stickMovingSince = seq;
    else if (!this.stickState.moving) this.stickMovingSince = null;
  }

  /** 정상 해제: 홀드만 푼다(미소비 누름은 보존) */
  up(id: number): void {
    if (!this.roles.has(id)) return;
    this.roles.delete(id);
    if (id === this.stickId) this.clearStick();
  }

  /** 비정상 해제: 그 손가락의 미소비 누름까지 버린다 */
  cancel(id: number): void {
    if (!this.roles.has(id)) return;
    this.roles.delete(id);
    for (const role of PRESS_ROLES) this.pending[role].delete(id);
    if (id === this.stickId) this.clearStick();
  }

  /** 모든 손가락·홀드·미소비 누름을 버린다(배치 변경, reset, 비활성화) */
  cancelAll(): void {
    this.roles.clear();
    for (const role of PRESS_ROLES) this.pending[role].clear();
    this.clearStick();
  }

  /** 시뮬레이션 1틱용 터치 입력. 누름(엣지)은 소비된다 */
  sample(): TouchSample {
    const stick = this.stickState;
    const vector = stick !== null ? stickVector(stick) : { x: 0, y: 0 };
    const moving = stick !== null && stick.moving;
    const attackPressed = this.pending.attack.size > 0;
    const skillPressed = this.pending.skill.size > 0;
    const interactPressed = this.pending.interact.size > 0;
    const out: TouchSample = {
      moveX: vector.x,
      moveY: vector.y,
      moving,
      movingSinceSeq: moving ? this.stickMovingSince : null,
      attackHeld: this.isHeld('attack') || attackPressed,
      attackPressed,
      skillHeld: this.isHeld('skill') || skillPressed,
      skillPressed,
      dodgePressed: this.pending.dodge.size > 0,
      ultimatePressed: this.pending.ultimate.size > 0,
      interactPressed,
    };
    for (const role of PRESS_ROLES) this.pending[role].clear();
    return out;
  }

  /** UI 용 엣지 소비: 그 역할의 미소비 누름이 있었으면 true 를 돌려주고 비운다 */
  consume(role: TouchPressRole): boolean {
    const set = this.pending[role];
    const pressed = set.size > 0;
    set.clear();
    return pressed;
  }

  has(id: number): boolean {
    return this.roles.has(id);
  }

  roleOf(id: number): TouchRole | null {
    return this.roles.get(id) ?? null;
  }

  /** 활성 손가락 수(역할 없는 손가락 포함) */
  get activeCount(): number {
    return this.roles.size;
  }

  /** 표시용 스틱 상태(스틱 손가락이 없으면 null) */
  stick(): StickState | null {
    return this.stickState;
  }

  /** 그 역할을 가진 활성 손가락이 하나라도 있는가 */
  isHeld(role: TouchRole): boolean {
    for (const r of this.roles.values()) {
      if (r === role) return true;
    }
    return false;
  }

  private clearStick(): void {
    this.stickId = null;
    this.stickState = null;
    this.stickMovingSince = null;
  }
}
