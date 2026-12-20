/**
 * 터치 포인터 상태(src/systems/touch/TouchInputState.ts).
 * - 역할 고정: 닿은 순간의 역할을 떨어질 때까지 유지(다른 버튼 위로 흘러도 추가 발동 없음).
 * - 스틱은 한 번에 손가락 하나. 버튼은 손가락마다 독립. 홀드 = 그 역할의 활성 손가락이 하나라도 있음.
 * - 짧은 탭(sample 사이에 다운·업)은 다음 sample 에서 pressed + held 한 번.
 * - 정상 up 은 미소비 누름을 남기고, cancel 은 그 손가락의 미소비 누름까지 버린다. cancelAll 은 전부 버린다.
 * - 시간은 벽시계가 아니라 sample(틱) 단위로 판정한다.
 * - 상호작용 버튼 라벨(touchInteractLabel): 대상 없음 → 숨김, 무기 → 줍기/교체, 문(잠긴 문 포함) → 문.
 */
import { describe, expect, it } from 'vitest';
import { TouchInputState, type TouchSample } from '../src/systems/touch/TouchInputState';
import { UI_TEXT } from '../src/ui/strings';
import { touchInteractLabel } from '../src/ui/TouchControlsView';

let seq = 0;
const next = (): number => {
  seq += 1;
  return seq;
};

function pressedOf(s: TouchSample): string {
  return [s.attackPressed ? 'A' : '', s.skillPressed ? 'S' : '', s.dodgePressed ? 'D' : '', s.ultimatePressed ? 'U' : '', s.interactPressed ? 'I' : ''].join('');
}

function heldOf(s: TouchSample): string {
  return [s.attackHeld ? 'a' : '', s.skillHeld ? 's' : ''].join('');
}

describe('짧은 탭과 홀드', () => {
  it('아주 짧은 탭(한 sample 사이에 다운·업)은 다음 sample 에서 pressed + held 한 번', () => {
    const t = new TouchInputState();
    t.down(10, 800, 350, 'attack', next());
    t.up(10);
    const first = t.sample();
    expect(first.attackPressed).toBe(true);
    expect(first.attackHeld).toBe(true);
    const second = t.sample();
    expect(second.attackPressed).toBe(false);
    expect(second.attackHeld).toBe(false);
  });

  it('누르고 있으면 첫 sample 만 pressed, 그 뒤로는 held 만', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'attack', next());
    const rows = [t.sample(), t.sample(), t.sample()];
    expect(rows.map(pressedOf)).toEqual(['A', '', '']);
    expect(rows.map(heldOf)).toEqual(['a', 'a', 'a']);
    t.up(1);
    expect(heldOf(t.sample())).toBe('');
  });

  it('스킬·상호작용도 새 누름당 한 번(홀드 중 반복 없음)', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'skill', next());
    t.down(2, 0, 0, 'interact', next());
    const a = t.sample();
    expect(pressedOf(a)).toBe('SI');
    expect(a.skillHeld).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      const b = t.sample();
      expect(pressedOf(b)).toBe('');
      expect(b.skillHeld).toBe(true);
    }
    expect(t.isHeld('interact')).toBe(true);
  });

  it('궁극기를 누른 두 손가락 중 한 포인터가 취소되어도 다른 탭은 한 번 전달한다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'ultimate', next());
    t.down(2, 0, 0, 'ultimate', next());
    t.cancel(1);
    expect(pressedOf(t.sample())).toBe('U');
    expect(t.isHeld('ultimate')).toBe(true);
    expect(pressedOf(t.sample())).toBe('');
    t.up(2);
    expect(t.isHeld('ultimate')).toBe(false);
  });

  it('같은 버튼을 두 손가락이 누르면 누름 두 번(손가락마다 독립), 홀드는 하나라도 남아 있는 동안', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'skill', next());
    expect(t.sample().skillPressed).toBe(true);
    t.down(2, 0, 0, 'skill', next());
    expect(t.sample().skillPressed).toBe(true);
    t.up(1);
    const s = t.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.skillHeld).toBe(true);
    t.up(2);
    expect(t.sample().skillHeld).toBe(false);
  });

  it('한 sample 사이 같은 역할 누름이 여럿이어도 pressed 는 한 번(불리언)', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'attack', next());
    t.up(1);
    t.down(2, 0, 0, 'attack', next());
    t.up(2);
    expect(t.sample().attackPressed).toBe(true);
    expect(t.sample().attackPressed).toBe(false);
  });
});

describe('역할 고정', () => {
  it('버튼 손가락은 움직여도 역할이 그대로이고 추가 누름이 없다', () => {
    const t = new TouchInputState();
    t.down(5, 820, 360, 'attack', next());
    expect(pressedOf(t.sample())).toBe('A');
    // 스킬·상호작용 버튼 위, 스틱 영역 위로 흘러가도
    t.move(5, 760, 360, next());
    t.move(5, 820, 300, next());
    t.move(5, 40, 340, next());
    const s = t.sample();
    expect(pressedOf(s)).toBe('');
    expect(s.attackHeld).toBe(true);
    expect(s.skillHeld).toBe(false);
    expect(s.moving).toBe(false);
    expect(t.roleOf(5)).toBe('attack');
  });

  it('역할 없는 손가락은 아무 입력도 만들지 않는다', () => {
    const t = new TouchInputState();
    expect(t.down(9, 400, 200, null, next())).toBeNull();
    t.move(9, 420, 200, next());
    const s = t.sample();
    expect(s).toEqual({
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
    expect(t.has(9)).toBe(true);
    expect(t.roleOf(9)).toBeNull();
    expect(t.activeCount).toBe(1);
    t.up(9);
    expect(t.has(9)).toBe(false);
  });

  it('스틱은 한 번에 손가락 하나: 둘째 손가락은 역할 없음이고 첫째가 떨어져도 계속 없음', () => {
    const t = new TouchInputState();
    expect(t.down(1, 50, 300, 'stick', next())).toBe('stick');
    expect(t.down(2, 60, 310, 'stick', next())).toBeNull();
    // 둘째 손가락을 움직여도 스틱은 첫째 기준
    t.move(2, 160, 310, next());
    expect(t.sample().moving).toBe(false);
    t.move(1, 50, 250, next());
    let s = t.sample();
    expect(s.moving).toBe(true);
    expect(s.moveX).toBeCloseTo(0, 12);
    expect(s.moveY).toBeCloseTo(-1, 12);
    t.up(1);
    t.move(2, 200, 310, next());
    s = t.sample();
    expect(s.moving).toBe(false);
    expect(t.stick()).toBeNull();
    expect(t.roleOf(2)).toBeNull();
    // 셋째 손가락은 비어 있는 스틱을 맡는다
    expect(t.down(3, 40, 320, 'stick', next())).toBe('stick');
  });
});

describe('스틱 이동과 movingSinceSeq', () => {
  it('8px 에서 이동 시작(그 이벤트 순번 기록), 5px 이하에서 정지', () => {
    const t = new TouchInputState();
    t.down(1, 100, 300, 'stick', next());
    t.move(1, 107, 300, next());
    expect(t.sample().moving).toBe(false);
    const startSeq = next();
    t.move(1, 108, 300, startSeq);
    let s = t.sample();
    expect(s.moving).toBe(true);
    expect(s.movingSinceSeq).toBe(startSeq);
    expect(s.moveX).toBe(1);
    expect(s.moveY).toBe(0);
    // 이동 중 계속 움직여도 시작 순번은 그대로
    t.move(1, 140, 330, next());
    s = t.sample();
    expect(s.movingSinceSeq).toBe(startSeq);
    t.move(1, 105, 300, next());
    s = t.sample();
    expect(s.moving).toBe(false);
    expect(s.movingSinceSeq).toBeNull();
    expect(s.moveX).toBe(0);
    // 다시 움직이면 새 순번
    const restart = next();
    t.move(1, 100, 290, restart);
    expect(t.sample().movingSinceSeq).toBe(restart);
  });

  it('스틱을 떼면 즉시 정지(래치 없음)', () => {
    const t = new TouchInputState();
    t.down(1, 100, 300, 'stick', next());
    t.move(1, 130, 300, next());
    t.up(1);
    const s = t.sample();
    expect(s.moving).toBe(false);
    expect(s.moveX).toBe(0);
  });
});

describe('멀티터치 해제 순서', () => {
  function setup(): TouchInputState {
    const t = new TouchInputState();
    t.down(1, 60, 300, 'stick', next());
    t.move(1, 100, 300, next());
    t.down(2, 800, 340, 'attack', next());
    const s = t.sample();
    expect(s.moving).toBe(true);
    expect(s.attackPressed).toBe(true);
    expect(s.attackHeld).toBe(true);
    return t;
  }

  it('스틱 먼저 떼기: 이동만 멈추고 공격 홀드는 유지', () => {
    const t = setup();
    t.up(1);
    let s = t.sample();
    expect(s.moving).toBe(false);
    expect(s.attackHeld).toBe(true);
    expect(s.attackPressed).toBe(false);
    t.up(2);
    s = t.sample();
    expect(s.attackHeld).toBe(false);
    expect(t.activeCount).toBe(0);
  });

  it('버튼 먼저 떼기: 공격만 끝나고 이동은 유지', () => {
    const t = setup();
    t.up(2);
    let s = t.sample();
    expect(s.attackHeld).toBe(false);
    expect(s.moving).toBe(true);
    expect(s.moveX).toBe(1);
    t.up(1);
    s = t.sample();
    expect(s.moving).toBe(false);
  });

  it('이동 + 공격 홀드 중 셋째 손가락 스킬 탭 → 스킬 한 번, 이동·공격 유지', () => {
    const t = setup();
    t.down(3, 740, 340, 'skill', next());
    t.up(3);
    let s = t.sample();
    expect(s.skillPressed).toBe(true);
    expect(s.skillHeld).toBe(true);
    expect(s.moving).toBe(true);
    expect(s.attackHeld).toBe(true);
    s = t.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.skillHeld).toBe(false);
    expect(s.attackHeld).toBe(true);
  });
});

describe('정상 해제와 취소', () => {
  it('up 은 미소비 누름을 남긴다(짧은 탭 보장)', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'skill', next());
    t.up(1);
    expect(t.sample().skillPressed).toBe(true);
  });

  it('cancel 은 그 손가락의 미소비 누름까지 버린다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'skill', next());
    t.cancel(1);
    const s = t.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.skillHeld).toBe(false);
  });

  it('cancel 은 다른 손가락의 미소비 누름은 남긴다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'attack', next());
    t.down(2, 0, 0, 'attack', next());
    t.up(2);
    t.cancel(1);
    const s = t.sample();
    expect(s.attackPressed).toBe(true);
    expect(s.attackHeld).toBe(true);
    expect(t.sample().attackHeld).toBe(false);
  });

  it('이미 소비된 누름은 cancel 과 무관하다(홀드만 끝난다)', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'attack', next());
    expect(t.sample().attackPressed).toBe(true);
    t.cancel(1);
    const s = t.sample();
    expect(s.attackPressed).toBe(false);
    expect(s.attackHeld).toBe(false);
  });

  it('떨어진 손가락의 cancel(pointerup 뒤 lostpointercapture)은 아무 일도 하지 않는다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'interact', next());
    t.up(1);
    t.cancel(1);
    expect(t.sample().interactPressed).toBe(true);
  });

  it('스틱 취소는 이동을 멈춘다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 300, 'stick', next());
    t.move(1, 30, 300, next());
    t.cancel(1);
    expect(t.sample().moving).toBe(false);
    expect(t.stick()).toBeNull();
  });

  it('cancelAll 은 모든 손가락·홀드·미소비 누름을 버린다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 300, 'stick', next());
    t.move(1, 30, 300, next());
    t.down(2, 0, 0, 'attack', next());
    t.down(3, 0, 0, 'skill', next());
    t.up(3);
    t.cancelAll();
    const s = t.sample();
    expect(s.moving).toBe(false);
    expect(pressedOf(s)).toBe('');
    expect(heldOf(s)).toBe('');
    expect(t.activeCount).toBe(0);
    // 취소된 손가락의 이후 이벤트는 무시된다
    t.move(1, 80, 300, next());
    t.up(2);
    expect(t.sample().moving).toBe(false);
  });

  it('같은 id 로 다시 닿으면 앞의 손가락은 정상 해제로 정리된다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'attack', next());
    expect(t.down(1, 0, 0, 'skill', next())).toBe('skill');
    const s = t.sample();
    expect(s.attackPressed).toBe(true);
    expect(s.skillPressed).toBe(true);
    expect(t.sample().attackHeld).toBe(false);
    expect(t.activeCount).toBe(1);
  });

  it('consume 은 그 역할의 미소비 누름만 소비한다', () => {
    const t = new TouchInputState();
    t.down(1, 0, 0, 'attack', next());
    t.down(2, 0, 0, 'skill', next());
    expect(t.consume('attack')).toBe(true);
    expect(t.consume('attack')).toBe(false);
    const s = t.sample();
    expect(s.attackPressed).toBe(false);
    expect(s.attackHeld).toBe(true);
    expect(s.skillPressed).toBe(true);
  });
});

describe('상호작용 버튼 라벨(touchInteractLabel) — 안내와 같은 getInteraction() 결과에서 만든다', () => {
  it('대상 없음 → null(버튼 숨김)', () => {
    expect(touchInteractLabel(null, null)).toBeNull();
    expect(touchInteractLabel(null, 'w_any')).toBeNull();
  });

  it('무기: 줍는 무기가 없으면 줍기, 이미 있으면 교체', () => {
    const loot = { kind: 'loot', floorUid: 3, weaponId: 'w_any' } as const;
    expect(touchInteractLabel(loot, null)).toBe(UI_TEXT.touchInteractPickup);
    expect(touchInteractLabel(loot, 'w_other')).toBe(UI_TEXT.touchInteractSwap);
  });

  it('문: 열린 문·잠긴 문 모두 문', () => {
    expect(touchInteractLabel({ kind: 'door', dir: 'n', open: true }, null)).toBe(UI_TEXT.touchInteractDoor);
    expect(touchInteractLabel({ kind: 'door', dir: 'e', open: false }, 'w_any')).toBe(UI_TEXT.touchInteractDoor);
  });
});
