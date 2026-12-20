/**
 * 입력 병합 — 키보드·실제 마우스·터치를 시뮬레이션 1틱용 InputSnapshot 하나로 합치는 순수 함수
 * (DOM·Phaser 없음, node 테스트가 그대로 싣는다). 회피와 궁극기는 한 번 누를 때 한 번만 전달한다.
 *
 * 규칙
 * - 홀드는 논리합: attackHeld = 키 || 실제 마우스 || 터치. 이번 sample 에 새 누름이 있으면 held 도 참이다
 *   (holdToRepeat 공격이 짧은 탭에서도 한 번 나가게).
 * - 누름은 래치의 논리합: 어느 입력원이든 새 누름이 있으면 한 번. 같은 틱에 키와 터치가 겹쳐도 한 번(불리언)이다.
 * - 이동은 더하지 않는다. 키 축과 스틱 벡터가 둘 다 유효하면 가장 최근에 유효해진 입력원
 *   (키 = 이동 키를 새로 누른 순간, 스틱 = 정지에서 이동으로 바뀐 순간)을 쓰고, 하나만 유효하면 그쪽을 쓴다.
 *   순번이 같으면(실제로는 생기지 않는다) 키를 쓴다.
 */
import type { InputSnapshot } from '../../sim/simTypes';
import type { TouchSample } from './TouchInputState';

/** 키보드 쪽 한 틱 입력(래치 포함) */
export interface KeyInputSample {
  /** 이동 키 축값(-1/0/1). 이번 sample 에 눌렀다 뗀 키(래치)도 포함한다 */
  moveX: number;
  moveY: number;
  /** 이동 키를 마지막으로 새로 누른 이벤트 순번(없으면 null) */
  moveSinceSeq: number | null;
  attackHeld: boolean;
  attackPressed: boolean;
  skillHeld: boolean;
  skillPressed: boolean;
  dodgePressed: boolean;
  ultimatePressed: boolean;
  interactPressed: boolean;
}

/** 실제 마우스(pointerType 'mouse') 쪽 한 틱 입력 */
export interface MouseInputSample {
  attackHeld: boolean;
  attackPressed: boolean;
}

export type MoveSource = 'keys' | 'stick' | null;

function isFiniteNonZero(x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0);
}

/** 이번 틱에 이동을 맡을 입력원 */
export function pickMoveSource(keys: KeyInputSample, touch: TouchSample): MoveSource {
  const keysValid = isFiniteNonZero(keys.moveX, keys.moveY);
  const stickValid = touch.moving && isFiniteNonZero(touch.moveX, touch.moveY);
  if (keysValid && stickValid) {
    const keySeq = keys.moveSinceSeq ?? Number.NEGATIVE_INFINITY;
    const stickSeq = touch.movingSinceSeq ?? Number.NEGATIVE_INFINITY;
    return stickSeq > keySeq ? 'stick' : 'keys';
  }
  if (keysValid) return 'keys';
  if (stickValid) return 'stick';
  return null;
}

export function mergeInputs(keys: KeyInputSample, mouse: MouseInputSample, touch: TouchSample): InputSnapshot {
  const source = pickMoveSource(keys, touch);
  const attackPressed = keys.attackPressed || mouse.attackPressed || touch.attackPressed;
  const skillPressed = keys.skillPressed || touch.skillPressed;
  return {
    moveX: source === 'keys' ? keys.moveX : source === 'stick' ? touch.moveX : 0,
    moveY: source === 'keys' ? keys.moveY : source === 'stick' ? touch.moveY : 0,
    attackHeld: keys.attackHeld || mouse.attackHeld || touch.attackHeld || attackPressed,
    attackPressed,
    skillPressed,
    skillHeld: keys.skillHeld || touch.skillHeld || skillPressed,
    dodgePressed: keys.dodgePressed || touch.dodgePressed,
    ultimatePressed: keys.ultimatePressed || touch.ultimatePressed,
    interactPressed: keys.interactPressed || touch.interactPressed,
  };
}
