/**
 * 입력 병합(src/systems/touch/mergeInputs.ts) — 키보드·실제 마우스·터치 → InputSnapshot.
 * - 홀드 논리합, 누름 래치 논리합(같은 틱 겹침은 한 번), 새 누름이 있으면 held 도 참.
 * - 이동은 더하지 않는다: 둘 다 유효하면 가장 최근에 유효해진 입력원, 하나만 유효하면 그쪽.
 * - 키보드만 있으면 7afcc93 의 sample() 과 같은 값(정수 축, 같은 held/pressed).
 */
import { describe, expect, it } from 'vitest';
import {
  mergeInputs,
  pickMoveSource,
  type KeyInputSample,
  type MouseInputSample,
} from '../src/systems/touch/mergeInputs';
import { EMPTY_TOUCH_SAMPLE, type TouchSample } from '../src/systems/touch/TouchInputState';

const NO_KEYS: KeyInputSample = {
  moveX: 0,
  moveY: 0,
  moveSinceSeq: null,
  attackHeld: false,
  attackPressed: false,
  skillHeld: false,
  skillPressed: false,
  dodgePressed: false,
  ultimatePressed: false,
  interactPressed: false,
};
const NO_MOUSE: MouseInputSample = { attackHeld: false, attackPressed: false };

const keys = (p: Partial<KeyInputSample>): KeyInputSample => ({ ...NO_KEYS, ...p });
const mouse = (p: Partial<MouseInputSample>): MouseInputSample => ({ ...NO_MOUSE, ...p });
const touch = (p: Partial<TouchSample>): TouchSample => ({ ...EMPTY_TOUCH_SAMPLE, ...p });

describe('이동 입력원 선택', () => {
  const stickRight = touch({ moveX: 1, moveY: 0, moving: true, movingSinceSeq: 10 });
  const SQ = Math.SQRT1_2;

  it('키 뒤에 스틱이 움직이기 시작하면 스틱', () => {
    const k = keys({ moveX: 0, moveY: -1, moveSinceSeq: 5 });
    expect(pickMoveSource(k, stickRight)).toBe('stick');
    const out = mergeInputs(k, NO_MOUSE, stickRight);
    expect([out.moveX, out.moveY]).toEqual([1, 0]);
  });

  it('스틱 이동 중에 이동 키를 새로 누르면 키', () => {
    const k = keys({ moveX: -1, moveY: 0, moveSinceSeq: 11 });
    expect(pickMoveSource(k, stickRight)).toBe('keys');
    const out = mergeInputs(k, NO_MOUSE, stickRight);
    expect([out.moveX, out.moveY]).toEqual([-1, 0]);
  });

  it('벡터를 더하지 않는다(대각선으로 섞이지 않음)', () => {
    const k = keys({ moveX: 0, moveY: 1, moveSinceSeq: 3 });
    const st = touch({ moveX: SQ, moveY: -SQ, moving: true, movingSinceSeq: 4 });
    const out = mergeInputs(k, NO_MOUSE, st);
    expect([out.moveX, out.moveY]).toEqual([SQ, -SQ]);
  });

  it('키만 유효하면 키, 스틱만 유효하면 스틱(순번과 무관)', () => {
    const k = keys({ moveX: 1, moveY: 1, moveSinceSeq: 1 });
    expect(pickMoveSource(k, touch({ moving: false, movingSinceSeq: null }))).toBe('keys');
    expect(pickMoveSource(NO_KEYS, stickRight)).toBe('stick');
    // 스틱이 정지(moving=false)면 벡터가 남아 있어도 무효
    expect(pickMoveSource(NO_KEYS, touch({ moveX: 1, moving: false }))).toBeNull();
    // 반대 방향 키를 함께 눌러 축이 0 이면 키는 무효 → 스틱
    expect(pickMoveSource(keys({ moveX: 0, moveY: 0, moveSinceSeq: 99 }), stickRight)).toBe('stick');
  });

  it('스틱이 멈추면(다시 무효) 계속 눌린 키로 돌아간다', () => {
    const k = keys({ moveX: 0, moveY: -1, moveSinceSeq: 5 });
    const out = mergeInputs(k, NO_MOUSE, touch({ moving: false }));
    expect([out.moveX, out.moveY]).toEqual([0, -1]);
  });

  it('순번이 없는 쪽은 가장 오래된 것으로 본다, 같으면 키', () => {
    expect(pickMoveSource(keys({ moveX: 1, moveSinceSeq: null }), stickRight)).toBe('stick');
    expect(pickMoveSource(keys({ moveX: 1, moveSinceSeq: 10 }), stickRight)).toBe('keys');
  });

  it('비정상 벡터(NaN)는 무효로 본다', () => {
    expect(pickMoveSource(NO_KEYS, touch({ moveX: Number.NaN, moveY: 0, moving: true, movingSinceSeq: 1 }))).toBeNull();
    const out = mergeInputs(NO_KEYS, NO_MOUSE, touch({ moveX: Number.NaN, moving: true }));
    expect([out.moveX, out.moveY]).toEqual([0, 0]);
  });
});

describe('공격·스킬·궁극기·상호작용 병합', () => {
  it('궁극기 입력을 키와 터치에서 독립적으로 받으며 동시에 눌러도 한 번만 전달한다', () => {
    for (const fromKey of [false, true]) {
      for (const fromTouch of [false, true]) {
        const out = mergeInputs(keys({ ultimatePressed: fromKey }), NO_MOUSE, touch({ ultimatePressed: fromTouch }));
        expect(out.ultimatePressed).toBe(fromKey || fromTouch);
      }
    }
  });

  it('키 공격 누름과 터치 공격 누름이 같은 틱에 겹쳐도 pressed 는 한 번(불리언)', () => {
    const out = mergeInputs(
      keys({ attackPressed: true, attackHeld: true }),
      NO_MOUSE,
      touch({ attackPressed: true, attackHeld: true }),
    );
    expect(out.attackPressed).toBe(true);
    expect(out.attackHeld).toBe(true);
  });

  it('홀드는 논리합: 어느 하나만 눌려 있어도 held', () => {
    expect(mergeInputs(keys({ attackHeld: true }), NO_MOUSE, EMPTY_TOUCH_SAMPLE).attackHeld).toBe(true);
    expect(mergeInputs(NO_KEYS, mouse({ attackHeld: true }), EMPTY_TOUCH_SAMPLE).attackHeld).toBe(true);
    expect(mergeInputs(NO_KEYS, NO_MOUSE, touch({ attackHeld: true })).attackHeld).toBe(true);
    expect(mergeInputs(NO_KEYS, NO_MOUSE, touch({ skillHeld: true })).skillHeld).toBe(true);
    expect(mergeInputs(NO_KEYS, NO_MOUSE, EMPTY_TOUCH_SAMPLE).attackHeld).toBe(false);
  });

  it('새 누름이 있으면 held 도 참(짧은 탭이 holdToRepeat 공격을 한 번 낸다)', () => {
    const fromMouse = mergeInputs(NO_KEYS, mouse({ attackPressed: true }), EMPTY_TOUCH_SAMPLE);
    expect(fromMouse.attackHeld).toBe(true);
    const fromKey = mergeInputs(keys({ skillPressed: true }), NO_MOUSE, EMPTY_TOUCH_SAMPLE);
    expect(fromKey.skillHeld).toBe(true);
  });

  it('상호작용·스킬 누름은 어느 입력원이든 한 번', () => {
    const out = mergeInputs(keys({ interactPressed: true }), NO_MOUSE, touch({ interactPressed: true, skillPressed: true }));
    expect(out.interactPressed).toBe(true);
    expect(out.skillPressed).toBe(true);
  });
});

describe('키보드만 있을 때는 이전 sample() 과 같다', () => {
  it('정수 축과 held/pressed 를 그대로 옮긴다', () => {
    const k = keys({
      moveX: -1,
      moveY: 1,
      moveSinceSeq: 2,
      attackHeld: true,
      attackPressed: false,
      skillHeld: false,
      skillPressed: false,
      dodgePressed: true,
      ultimatePressed: true,
      interactPressed: true,
    });
    expect(mergeInputs(k, NO_MOUSE, EMPTY_TOUCH_SAMPLE)).toEqual({
      moveX: -1,
      moveY: 1,
      attackHeld: true,
      attackPressed: false,
      skillPressed: false,
      skillHeld: false,
      dodgePressed: true,
      ultimatePressed: true,
      interactPressed: true,
    });
  });

  it('아무 입력도 없으면 EMPTY_INPUT 과 같은 값', () => {
    expect(mergeInputs(NO_KEYS, NO_MOUSE, EMPTY_TOUCH_SAMPLE)).toEqual({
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
  });
});
