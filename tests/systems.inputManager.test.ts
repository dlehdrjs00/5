/**
 * InputManager 의 DOM 접착(키보드·실제 마우스·터치 → InputSnapshot)을 node 에서 가짜 이벤트 대상으로 시험한다.
 * - window·document 는 생성자 옵션(windowTarget·documentTarget)으로, 캔버스·#app 은 EventTarget 으로 흉내 낸다
 *   (node 에는 PointerEvent·KeyboardEvent 가 없어 Event 에 필요한 필드를 붙여 보낸다).
 * - PC 동작(키 매핑, 보조 키, 래치, 수정 키 무시, blur·숨김 reset)은 7afcc93 과 같고, 차이점은 다음과 같다.
 *   ① 자동 반복 keydown 은 이미 눌린 키의 유지에만 쓰인다(reset 뒤에는 새 keydown 이 와야 눌린다)
 *   ② 캔버스 공격은 pointerType 'mouse' · 왼쪽 단추만, 마우스 홀드 해제도 마우스 포인터의 up/cancel 만.
 *   ③ 공용 회피는 L·C, 궁극기는 Q·U이며 홀드 중 반복하지 않는다.
 * - 터치: 역할 고정, 짧은 탭, 정상 up/취소 구별, 캡처, 상호작용 대상 없을 때 래치 없음, 입력 병합, reset·비활성화·파괴.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager } from '../src/systems/DataManager';
import { InputManager, type InputManagerOptions } from '../src/systems/InputManager';
import { computeTouchLayout, type TouchLayout } from '../src/systems/touch/touchLayout';
import type { InputSnapshot } from '../src/sim/simTypes';

const rules = new DataManager(raw).rules;
const KEYS = rules.defaultKeys;
const [UP, LEFT, DOWN, RIGHT] = KEYS.move;

class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
}

/** #app 흉내: 포인터 캡처와 화면 위치 */
class FakeSurface extends EventTarget {
  readonly captures = new Set<number>();
  left = 0;
  top = 0;
  failCapture = false;
  setPointerCapture(id: number): void {
    if (this.failCapture) throw new Error('NotFoundError');
    this.captures.add(id);
  }
  releasePointerCapture(id: number): void {
    this.captures.delete(id);
  }
  hasPointerCapture(id: number): boolean {
    return this.captures.has(id);
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: this.left, top: this.top, width: 844, height: 390 };
  }
}

interface KeyInit {
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

function keyEvent(type: 'keydown' | 'keyup', code: string, init: KeyInit = {}): Event {
  return Object.assign(new Event(type, { cancelable: true }), {
    code,
    repeat: init.repeat ?? false,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    altKey: init.altKey ?? false,
  });
}

interface PointerInit {
  id: number;
  type?: string;
  button?: number;
  x?: number;
  y?: number;
}

function pointerEvent(type: string, init: PointerInit): Event {
  return Object.assign(new Event(type, { cancelable: true }), {
    pointerId: init.id,
    pointerType: init.type ?? 'touch',
    button: init.button ?? 0,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
  });
}

const LAYOUT: TouchLayout = computeTouchLayout({ width: 844, height: 390, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
const STICK = { x: LAYOUT.leftPad.x + 60, y: LAYOUT.leftPad.y + 60 };
const ATTACK = { x: LAYOUT.attack.cx, y: LAYOUT.attack.cy };
const SKILL = { x: LAYOUT.skill.cx, y: LAYOUT.skill.cy };
const DODGE = { x: LAYOUT.dodge.cx, y: LAYOUT.dodge.cy };
const ULTIMATE = { x: LAYOUT.ultimate.cx, y: LAYOUT.ultimate.cy };
const INTERACT = { x: LAYOUT.interact.cx, y: LAYOUT.interact.cy };
const CENTER = { x: 422, y: 195 };

interface Rig {
  im: InputManager;
  win: EventTarget;
  doc: FakeDocument;
  canvas: EventTarget;
  surface: FakeSurface;
  interact: { available: boolean };
  key(code: string, init?: KeyInit): void;
  keyUp(code: string): void;
  touchDown(id: number, at: { x: number; y: number }, type?: string): void;
  touchMove(id: number, at: { x: number; y: number }, type?: string): void;
  touchUp(id: number, type?: string): void;
  touchCancel(id: number): void;
  lost(id: number): void;
  mouseDown(button?: number): void;
  mouseUp(button?: number): void;
  sample(): InputSnapshot;
}

function rig(opts: Partial<InputManagerOptions> & { touch?: boolean } = {}): Rig {
  const win = new EventTarget();
  const doc = new FakeDocument();
  const canvas = new EventTarget();
  const surface = new FakeSurface();
  const interact = { available: false };
  const touchOn = opts.touch !== false;
  const im = new InputManager(rules, {
    pointerTarget: canvas as unknown as HTMLElement,
    touchSurface: touchOn ? (surface as unknown as HTMLElement) : null,
    touchLayout: () => LAYOUT,
    interactAvailable: () => interact.available,
    windowTarget: win,
    documentTarget: doc,
    ...opts,
  });
  return {
    im,
    win,
    doc,
    canvas,
    surface,
    interact,
    key: (code, init) => win.dispatchEvent(keyEvent('keydown', code, init)),
    keyUp: (code) => win.dispatchEvent(keyEvent('keyup', code)),
    touchDown: (id, at, type = 'touch') => surface.dispatchEvent(pointerEvent('pointerdown', { id, type, ...at })),
    touchMove: (id, at, type = 'touch') => win.dispatchEvent(pointerEvent('pointermove', { id, type, ...at })),
    // 브라우저 순서를 흉내 낸다: pointerup/pointercancel → 캡처 자동 해제 → lostpointercapture
    touchUp: (id, type = 'touch') => {
      win.dispatchEvent(pointerEvent('pointerup', { id, type }));
      if (surface.hasPointerCapture(id)) {
        surface.releasePointerCapture(id);
        win.dispatchEvent(pointerEvent('lostpointercapture', { id, type }));
      }
    },
    touchCancel: (id) => {
      win.dispatchEvent(pointerEvent('pointercancel', { id }));
      if (surface.hasPointerCapture(id)) {
        surface.releasePointerCapture(id);
        win.dispatchEvent(pointerEvent('lostpointercapture', { id }));
      }
    },
    lost: (id) => win.dispatchEvent(pointerEvent('lostpointercapture', { id })),
    mouseDown: (button = 0) => canvas.dispatchEvent(pointerEvent('pointerdown', { id: 1, type: 'mouse', button, x: 640, y: 360 })),
    mouseUp: (button = 0) => win.dispatchEvent(pointerEvent('pointerup', { id: 1, type: 'mouse', button })),
    sample: () => im.sample(),
  };
}

const atk = (s: InputSnapshot): string => `${s.attackPressed ? 'P' : '-'}${s.attackHeld ? 'H' : '-'}`;

describe('기존 호출 호환', () => {
  it('pointerTarget 만 주는 기존 생성(터치 꺼짐)도 키·마우스가 그대로 동작한다', () => {
    const r = rig({ touch: false });
    r.key(RIGHT);
    expect(r.sample().moveX).toBe(1);
    r.mouseDown();
    expect(atk(r.sample())).toBe('PH');
    // 터치는 꺼져 있다: 캔버스 위 터치는 공격이 아니고 역할도 없다
    r.mouseUp();
    r.canvas.dispatchEvent(pointerEvent('pointerdown', { id: 7, type: 'touch', ...ATTACK }));
    r.surface.dispatchEvent(pointerEvent('pointerdown', { id: 8, type: 'touch', ...ATTACK }));
    expect(atk(r.sample())).toBe('--');
    expect(r.im.touchView().active).toBe(0);
  });

  it('window·document 가 없는 환경(node 기본)에서도 생성·파괴가 예외 없이 된다', () => {
    const im = new InputManager(rules);
    expect(im.sample()).toEqual({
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
    im.destroy();
  });
});

describe('키보드(7afcc93 과 같음)', () => {
  it('이동 키 축, 짧은 탭 래치, 수정 키 조합 무시', () => {
    const r = rig();
    r.key(RIGHT);
    r.key(DOWN);
    expect([r.sample().moveX, r.sample().moveY]).toEqual([1, 1]);
    r.keyUp(RIGHT);
    r.keyUp(DOWN);
    expect([r.sample().moveX, r.sample().moveY]).toEqual([0, 0]);
    // 한 틱 안에 눌렀다 뗀 이동 키는 그 틱의 이동으로 한 번 나온다
    r.key(LEFT);
    r.keyUp(LEFT);
    expect(r.sample().moveX).toBe(-1);
    expect(r.sample().moveX).toBe(0);
    r.key(UP, { ctrlKey: true });
    r.key(UP, { metaKey: true });
    r.key(UP, { altKey: true });
    expect(r.sample().moveY).toBe(0);
  });

  it('공격·스킬·상호작용과 보조 키(Space·Shift)', () => {
    const r = rig();
    r.key(KEYS.attack);
    expect(atk(r.sample())).toBe('PH');
    expect(atk(r.sample())).toBe('-H');
    r.keyUp(KEYS.attack);
    expect(atk(r.sample())).toBe('--');
    r.key('Space');
    r.keyUp('Space');
    expect(atk(r.sample())).toBe('PH');
    r.key('ShiftLeft');
    let s = r.sample();
    expect(s.skillPressed).toBe(true);
    expect(s.skillHeld).toBe(true);
    s = r.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.skillHeld).toBe(true);
    r.keyUp('ShiftLeft');
    r.key(KEYS.interact);
    expect(r.sample().interactPressed).toBe(true);
    expect(r.sample().interactPressed).toBe(false);
  });

  it('바인딩된 키는 preventDefault, 바인딩 밖 키는 건드리지 않는다', () => {
    const r = rig();
    const bound = keyEvent('keydown', RIGHT);
    r.win.dispatchEvent(bound);
    expect(bound.defaultPrevented).toBe(true);
    const repeat = keyEvent('keydown', RIGHT, { repeat: true });
    r.win.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    const other = keyEvent('keydown', 'F5');
    r.win.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
  });

  it('자동 반복은 엣지가 아니고, 눌린 키의 유지에만 쓰인다', () => {
    const r = rig();
    r.key(KEYS.skill);
    expect(r.sample().skillPressed).toBe(true);
    r.key(KEYS.skill, { repeat: true });
    r.key(KEYS.skill, { repeat: true });
    const s = r.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.skillHeld).toBe(true);
  });

  it('reset 뒤에는 자동 반복만으로 다시 눌리지 않고, 새 keydown 은 받는다', () => {
    const r = rig();
    r.key(RIGHT);
    r.key(KEYS.attack);
    r.sample();
    r.im.reset();
    r.key(RIGHT, { repeat: true });
    r.key(KEYS.attack, { repeat: true });
    let s = r.sample();
    expect(s.moveX).toBe(0);
    expect(atk(s)).toBe('--');
    r.key(RIGHT);
    s = r.sample();
    expect(s.moveX).toBe(1);
    r.key(KEYS.attack);
    expect(atk(r.sample())).toBe('PH');
  });

  it('새로 만든 InputManager 도 이전부터 누르던 키의 자동 반복을 눌림으로 보지 않는다', () => {
    const r = rig();
    r.key(LEFT, { repeat: true });
    expect(r.sample().moveX).toBe(0);
    r.key(LEFT);
    expect(r.sample().moveX).toBe(-1);
  });

  it('blur 와 문서 숨김은 모든 입력을 비운다', () => {
    const r = rig();
    r.key(RIGHT);
    r.mouseDown();
    r.win.dispatchEvent(new Event('blur'));
    let s = r.sample();
    expect(s.moveX).toBe(0);
    expect(atk(s)).toBe('--');
    r.key(DOWN);
    r.doc.visibilityState = 'hidden';
    r.doc.dispatchEvent(new Event('visibilitychange'));
    s = r.sample();
    expect(s.moveY).toBe(0);
    // 보이는 상태의 visibilitychange 는 아무것도 비우지 않는다
    r.doc.visibilityState = 'visible';
    r.key(DOWN);
    r.doc.dispatchEvent(new Event('visibilitychange'));
    expect(r.sample().moveY).toBe(1);
  });

  it('비활성 중에는 EMPTY, 엣지도 쌓이지 않는다', () => {
    const r = rig();
    r.key(RIGHT);
    r.im.setEnabled(false);
    expect(r.im.isEnabled).toBe(false);
    r.key(KEYS.attack);
    expect(atk(r.sample())).toBe('--');
    expect(r.sample().moveX).toBe(0);
  });
});

describe('실제 마우스만 캔버스 공격', () => {
  it('왼쪽 단추 클릭은 1틱 pressed+held, 누르고 있으면 held, 떼면 끝', () => {
    const r = rig();
    r.mouseDown();
    expect(atk(r.sample())).toBe('PH');
    expect(atk(r.sample())).toBe('-H');
    r.mouseUp();
    expect(atk(r.sample())).toBe('--');
    r.mouseDown();
    r.mouseUp();
    expect(atk(r.sample())).toBe('PH');
    expect(atk(r.sample())).toBe('--');
  });

  it('오른쪽 단추는 공격이 아니고, 왼쪽 홀드 중 오른쪽 단추를 떼도 홀드 유지', () => {
    const r = rig();
    r.mouseDown(2);
    expect(atk(r.sample())).toBe('--');
    r.mouseDown(0);
    r.sample();
    r.mouseUp(2);
    expect(atk(r.sample())).toBe('-H');
  });

  it('캔버스 터치·펜·종류 없는 포인터는 공격이 아니다(합성 클릭 포함)', () => {
    const r = rig();
    for (const type of ['touch', 'pen', '']) {
      r.canvas.dispatchEvent(pointerEvent('pointerdown', { id: 30, type, ...CENTER }));
    }
    expect(atk(r.sample())).toBe('--');
  });

  it('다른 손가락을 떼거나 취소돼도 마우스 홀드는 유지, 마우스 취소는 해제', () => {
    const r = rig();
    r.mouseDown();
    r.sample();
    r.touchDown(5, CENTER);
    r.touchUp(5);
    r.win.dispatchEvent(pointerEvent('pointerup', { id: 6, type: 'touch', button: 0 }));
    r.win.dispatchEvent(pointerEvent('pointercancel', { id: 6, type: 'touch' }));
    expect(atk(r.sample())).toBe('-H');
    r.win.dispatchEvent(pointerEvent('pointercancel', { id: 1, type: 'mouse' }));
    expect(atk(r.sample())).toBe('--');
  });
});

describe('터치 역할과 래치', () => {
  it('화면 한가운데 탭은 게임 입력이 아니다', () => {
    const r = rig();
    r.touchDown(2, CENTER);
    r.touchUp(2);
    const s = r.sample();
    expect(atk(s)).toBe('--');
    expect(s.moveX).toBe(0);
    expect(r.surface.captures.size).toBe(0);
  });

  it('공격 버튼 아주 짧은 탭 → 다음 sample 에서 pressed+held 한 번', () => {
    const r = rig();
    r.touchDown(2, ATTACK);
    r.touchUp(2);
    r.lost(2); // pointerup 뒤에 따라오는 캡처 잃음은 무시
    expect(atk(r.sample())).toBe('PH');
    expect(atk(r.sample())).toBe('--');
  });

  it('공격 홀드: 누르는 동안 held, 첫 sample 만 pressed', () => {
    const r = rig();
    r.touchDown(2, ATTACK);
    expect(r.surface.captures.has(2)).toBe(true);
    expect(atk(r.sample())).toBe('PH');
    for (let i = 0; i < 10; i += 1) expect(atk(r.sample())).toBe('-H');
    r.touchUp(2);
    expect(atk(r.sample())).toBe('--');
  });

  it('펜도 터치 규칙을 따른다', () => {
    const r = rig();
    r.touchDown(3, SKILL, 'pen');
    r.touchUp(3, 'pen');
    expect(r.sample().skillPressed).toBe(true);
  });

  it('pointercancel 은 미소비 누름을 버린다(정상 up 은 보존)', () => {
    const r = rig();
    r.touchDown(2, SKILL);
    r.touchCancel(2);
    expect(r.sample().skillPressed).toBe(false);
    r.touchDown(3, SKILL);
    r.touchUp(3);
    expect(r.sample().skillPressed).toBe(true);
  });

  it('활성 손가락이 캡처를 잃으면 취소(미소비 누름 폐기), 캡처가 아직 있으면 그대로', () => {
    const r = rig();
    r.touchDown(2, ATTACK);
    // 암묵 캡처가 우리 캡처로 옮겨 오며 원래 요소가 잃은 경우: #app 은 여전히 캡처를 갖고 있다
    r.lost(2);
    expect(atk(r.sample())).toBe('PH');
    expect(r.im.touchView().held.attack).toBe(true);
    // 우리 캡처를 잃음 → 비정상 해제
    r.touchDown(4, SKILL);
    r.surface.releasePointerCapture(4);
    r.lost(4);
    const s = r.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.skillHeld).toBe(false);
    expect(r.im.touchView().active).toBe(1);
  });

  it('캡처에 실패해도 터치는 동작한다', () => {
    const r = rig();
    r.surface.failCapture = true;
    r.touchDown(2, ATTACK);
    expect(atk(r.sample())).toBe('PH');
    r.touchUp(2);
    expect(atk(r.sample())).toBe('--');
  });

  it('상호작용: 대상이 없으면 역할·래치·캡처가 없고 나중에 대상이 생겨도 예약되지 않는다', () => {
    const r = rig();
    r.interact.available = false;
    r.touchDown(2, INTERACT);
    expect(r.im.touchView().held.interact).toBe(false);
    expect(r.surface.captures.has(2)).toBe(false);
    expect(r.sample().interactPressed).toBe(false);
    r.interact.available = true; // 손가락을 누른 채로 대상이 생김
    r.touchMove(2, { x: INTERACT.x + 3, y: INTERACT.y });
    expect(r.sample().interactPressed).toBe(false);
    r.touchUp(2);
    expect(r.sample().interactPressed).toBe(false);
    // 대상이 있을 때 누르면 한 번
    r.touchDown(3, INTERACT);
    expect(r.sample().interactPressed).toBe(true);
    expect(r.sample().interactPressed).toBe(false);
    expect(r.im.touchView().held.interact).toBe(true);
  });

  it('상호작용 판정 함수가 예외를 던지면 대상 없음으로 본다', () => {
    const r = rig({
      interactAvailable: () => {
        throw new Error('boom');
      },
    });
    r.touchDown(2, INTERACT);
    expect(r.sample().interactPressed).toBe(false);
  });

  it('배치가 없으면(null) 터치에 역할을 주지 않는다', () => {
    const r = rig({ touchLayout: () => null });
    r.touchDown(2, ATTACK);
    expect(atk(r.sample())).toBe('--');
  });

  it('배치 계산이 예외를 던져도 그 터치는 역할 없음으로 넘어간다', () => {
    const r = rig({
      touchLayout: () => {
        throw new Error('boom');
      },
    });
    expect(() => r.touchDown(2, ATTACK)).not.toThrow();
    expect(atk(r.sample())).toBe('--');
    expect(r.im.touchView().active).toBe(1);
  });

  it('touchSurface 의 화면 위치를 빼서 배치 좌표로 판정한다', () => {
    const r = rig();
    r.surface.left = 100;
    r.surface.top = 50;
    r.touchDown(2, { x: ATTACK.x + 100, y: ATTACK.y + 50 });
    expect(atk(r.sample())).toBe('PH');
  });
});

describe('스틱과 이동 병합', () => {
  it('8px 에서 이동 시작, 5px 이하에서 정지(sample 단위)', () => {
    const r = rig();
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x + 7, y: STICK.y });
    expect(r.sample().moveX).toBe(0);
    r.touchMove(2, { x: STICK.x + 8, y: STICK.y });
    expect([r.sample().moveX, r.sample().moveY]).toEqual([1, 0]);
    r.touchMove(2, { x: STICK.x + 6, y: STICK.y });
    expect(r.sample().moveX).toBe(1);
    r.touchMove(2, { x: STICK.x + 5, y: STICK.y });
    expect(r.sample().moveX).toBe(0);
  });

  it('연속 방향 벡터(길이 1), 영역 밖으로 나가도 역할 유지', () => {
    const r = rig();
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x + 300, y: STICK.y - 400 }); // 스틱 영역 밖, 화면 가운데 쪽
    const s = r.sample();
    expect(s.moveX).toBeCloseTo(0.6, 12);
    expect(s.moveY).toBeCloseTo(-0.8, 12);
    expect(r.im.touchView().stick?.moving).toBe(true);
  });

  it('둘째 손가락은 스틱이 아니다', () => {
    const r = rig();
    r.touchDown(2, STICK);
    r.touchDown(3, { x: STICK.x + 20, y: STICK.y });
    r.touchMove(3, { x: STICK.x + 80, y: STICK.y });
    expect(r.sample().moveX).toBe(0);
    expect(r.surface.captures.has(3)).toBe(false);
  });

  it('키 뒤에 스틱 → 스틱, 스틱 뒤에 키 → 키, 키를 떼면 다시 스틱(더하지 않음)', () => {
    const r = rig();
    r.key(UP);
    expect([r.sample().moveX, r.sample().moveY]).toEqual([0, -1]);
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x + 20, y: STICK.y });
    expect([r.sample().moveX, r.sample().moveY]).toEqual([1, 0]);
    r.key(LEFT);
    let s = r.sample();
    expect([s.moveX, s.moveY]).toEqual([-1, -1]);
    r.keyUp(LEFT);
    r.keyUp(UP);
    s = r.sample();
    expect([s.moveX, s.moveY]).toEqual([1, 0]);
    // 스틱이 멈췄다 다시 움직이면 그 순간이 더 최근
    r.key(DOWN);
    expect(r.sample().moveY).toBe(1);
    r.touchMove(2, { x: STICK.x + 2, y: STICK.y });
    expect(r.sample().moveY).toBe(1);
    r.touchMove(2, { x: STICK.x, y: STICK.y - 30 });
    s = r.sample();
    expect([s.moveX, s.moveY]).toEqual([0, -1]);
  });

  it('이동 키 자동 반복은 "새로 누름"이 아니다(최근 입력원을 바꾸지 않는다)', () => {
    const r = rig();
    r.key(RIGHT);
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x, y: STICK.y + 30 });
    r.key(RIGHT, { repeat: true });
    const s = r.sample();
    expect([s.moveX, s.moveY]).toEqual([0, 1]);
  });
});

describe('멀티터치 시나리오', () => {
  function startMoveAndAttack(r: Rig): void {
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x + 30, y: STICK.y });
    r.touchDown(3, ATTACK);
    const s = r.sample();
    expect(s.moveX).toBe(1);
    expect(atk(s)).toBe('PH');
  }

  it('이동·공격 도중 세 번째 손가락의 회피를 다음 샘플에 한 번만 보내고, 드래그해도 역할을 바꾸지 않는다', () => {
    const r = rig();
    startMoveAndAttack(r);
    r.touchDown(4, DODGE);
    expect(r.im.touchView().held.dodge).toBe(true);
    expect(r.sample()).toMatchObject({ moveX: 1, attackHeld: true, dodgePressed: true });
    r.touchMove(4, SKILL);
    expect(r.sample()).toMatchObject({ moveX: 1, attackHeld: true, dodgePressed: false, skillPressed: false });
    r.touchUp(4);
    expect(r.im.touchView().held.dodge).toBe(false);
    expect(r.sample()).toMatchObject({ moveX: 1, attackHeld: true, dodgePressed: false });
  });

  it('이동·공격 중 궁극기 탭을 한 번 전달하고 회피·상호작용 영역을 지나도 역할이 바뀌지 않는다', () => {
    const r = rig();
    r.interact.available = true;
    startMoveAndAttack(r);
    r.touchDown(4, ULTIMATE);
    expect(r.surface.hasPointerCapture(4)).toBe(true);
    expect(r.im.touchView().held.ultimate).toBe(true);
    r.touchMove(4, DODGE);
    r.touchMove(4, INTERACT);
    r.touchUp(4);
    expect(r.im.touchView().held.ultimate).toBe(false);
    expect(r.sample()).toMatchObject({
      moveX: 1, attackHeld: true, ultimatePressed: true, dodgePressed: false, interactPressed: false,
    });
    expect(r.sample()).toMatchObject({ moveX: 1, attackHeld: true, ultimatePressed: false });
  });

  it('4점 동시 터치에서 이동·공격·스킬·궁극기를 분리하고 배치가 바뀌면 캡처와 대기 입력을 버린다', () => {
    const r = rig();
    startMoveAndAttack(r);
    r.touchDown(4, SKILL);
    r.touchDown(5, ULTIMATE);
    expect(r.im.touchView().active).toBe(4);
    expect(r.surface.captures.size).toBe(4);
    expect(r.sample()).toMatchObject({ moveX: 1, attackHeld: true, skillPressed: true, ultimatePressed: true });
    expect(r.sample()).toMatchObject({ moveX: 1, attackHeld: true, skillPressed: false, ultimatePressed: false });
    r.touchUp(5);
    r.touchDown(6, ULTIMATE);
    r.im.cancelTouches();
    expect(r.im.touchView().active).toBe(0);
    expect(r.surface.captures.size).toBe(0);
    for (const id of [2, 3, 4, 6]) r.touchUp(id);
    expect(r.sample()).toMatchObject({ moveX: 0, attackHeld: false, skillHeld: false, ultimatePressed: false });
  });

  it('스틱 드래그 + 공격 홀드 + 스킬 탭 → 스킬 한 번, 이동·공격 유지', () => {
    const r = rig();
    startMoveAndAttack(r);
    r.touchDown(4, SKILL);
    r.touchUp(4);
    let s = r.sample();
    expect(s.skillPressed).toBe(true);
    expect(s.moveX).toBe(1);
    expect(atk(s)).toBe('-H');
    s = r.sample();
    expect(s.skillPressed).toBe(false);
    expect(atk(s)).toBe('-H');
  });

  it('스틱 먼저 떼기 → 공격 유지 / 버튼 먼저 떼기 → 이동 유지', () => {
    const a = rig();
    startMoveAndAttack(a);
    a.touchUp(2);
    let s = a.sample();
    expect(s.moveX).toBe(0);
    expect(atk(s)).toBe('-H');
    a.touchUp(3);
    expect(atk(a.sample())).toBe('--');

    const b = rig();
    startMoveAndAttack(b);
    b.touchUp(3);
    s = b.sample();
    expect(atk(s)).toBe('--');
    expect(s.moveX).toBe(1);
    b.touchUp(2);
    expect(b.sample().moveX).toBe(0);
  });

  it('공격 손가락이 스킬 버튼 위로 흘러가도 스킬이 나가지 않는다', () => {
    const r = rig();
    r.touchDown(3, ATTACK);
    r.sample();
    r.touchMove(3, SKILL);
    r.touchMove(3, INTERACT);
    const s = r.sample();
    expect(s.skillPressed).toBe(false);
    expect(s.interactPressed).toBe(false);
    expect(atk(s)).toBe('-H');
  });

  it('키 공격과 터치 공격이 같은 틱에 겹쳐도 pressed 는 한 번', () => {
    const r = rig();
    r.key(KEYS.attack);
    r.touchDown(3, ATTACK);
    expect(atk(r.sample())).toBe('PH');
    expect(atk(r.sample())).toBe('-H');
    r.keyUp(KEYS.attack);
    expect(atk(r.sample())).toBe('-H');
    r.touchUp(3);
    expect(atk(r.sample())).toBe('--');
  });
});

describe.each([
  { action: 'dodge', field: 'dodgePressed', button: DODGE, primary: 'KeyL', aux: 'KeyC' },
  { action: 'ultimate', field: 'ultimatePressed', button: ULTIMATE, primary: 'KeyQ', aux: 'KeyU' },
] as const)('$action 단발 입력', ({ action, field, button, primary, aux }) => {
  it.each([primary, aux])('%s 기본·보조 키가 겹치지 않고, 자동 반복은 새 입력이 아니다', (code) => {
    const r = rig();
    const { codes } = r.im.bindings;
    expect(codes[action]).toEqual([primary, aux]);
    expect(Object.values(codes).flat().filter((key) => key === code)).toHaveLength(1);
    r.key(code, { ctrlKey: true });
    expect(r.sample()[field]).toBe(false);
    r.key(code);
    expect(r.sample()[field]).toBe(true);
    r.key(code, { repeat: true });
    expect(r.im.isDown(action)).toBe(true);
    expect(r.sample()[field]).toBe(false);
    r.keyUp(code);
    expect(r.im.isDown(action)).toBe(false);
  });

  it('짧은 키·터치가 겹쳐도 한 번만 전달하고 UI가 소비한 입력은 재사용하지 않는다', () => {
    const r = rig();
    r.touchDown(4, button);
    r.touchUp(4);
    expect(r.sample()[field]).toBe(true);
    expect(r.sample()[field]).toBe(false);
    r.touchDown(5, button);
    r.key(KEYS[action]);
    expect(r.im.consumePress(action)).toBe(true);
    expect(r.sample()[field]).toBe(false);
    expect(r.im.consumePress(action)).toBe(false);
  });

  it.each(['터치 취소', '포커스 해제', '문서 숨김', '배치 변경', '일시정지'])('%s 시 대기 중인 누름과 홀드가 남지 않는다', (reason) => {
    const r = rig();
    r.touchDown(4, button);
    switch (reason) {
      case '터치 취소':
        r.touchCancel(4);
        break;
      case '포커스 해제':
        r.key(KEYS[action]);
        r.win.dispatchEvent(new Event('blur'));
        break;
      case '문서 숨김':
        r.key(aux);
        r.doc.visibilityState = 'hidden';
        r.doc.dispatchEvent(new Event('visibilitychange'));
        break;
      case '배치 변경':
        r.im.cancelTouches();
        break;
      case '일시정지':
        r.im.setEnabled(false);
        r.im.setEnabled(true);
        break;
    }
    expect(r.im.touchView().active).toBe(0);
    expect(r.surface.captures.size).toBe(0);
    expect(r.im.isDown(action)).toBe(false);
    expect(r.sample()[field]).toBe(false);
    r.touchUp(4);
    expect(r.sample()[field]).toBe(false);
  });
});

describe('reset · 비활성화 · 파괴 · 배치 변경', () => {
  it('reset 은 터치 역할·홀드·미소비 누름·캡처를 비우고, 그 손가락의 이후 이벤트는 무시된다', () => {
    const r = rig();
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x + 30, y: STICK.y });
    r.touchDown(3, ATTACK);
    r.touchDown(4, SKILL);
    r.touchUp(4);
    r.im.reset();
    expect(r.surface.captures.size).toBe(0);
    expect(r.im.touchView()).toEqual({
      stick: null,
      held: { stick: false, attack: false, skill: false, dodge: false, ultimate: false, interact: false },
      active: 0,
    });
    r.touchMove(2, { x: STICK.x + 60, y: STICK.y });
    let s = r.sample();
    expect(s.moveX).toBe(0);
    expect(atk(s)).toBe('--');
    expect(s.skillPressed).toBe(false);
    r.touchUp(2);
    r.touchUp(3);
    s = r.sample();
    expect(atk(s)).toBe('--');
  });

  it('cancelTouches 는 터치만 버리고 키·마우스는 그대로', () => {
    const r = rig();
    r.key(RIGHT);
    r.mouseDown();
    r.touchDown(3, ATTACK);
    r.im.cancelTouches();
    const s = r.sample();
    expect(s.moveX).toBe(1);
    expect(atk(s)).toBe('PH'); // 마우스 누름은 남는다
    expect(r.im.touchView().active).toBe(0);
  });

  it('setEnabled(false) 는 모든 입력을 비우고 새 터치에 역할을 주지 않는다', () => {
    const r = rig();
    r.touchDown(3, ATTACK);
    r.key(RIGHT);
    r.im.setEnabled(false);
    expect(r.surface.captures.size).toBe(0);
    r.touchDown(4, SKILL);
    expect(r.im.touchView().active).toBe(0);
    expect(r.sample().skillPressed).toBe(false);
    r.im.setEnabled(true);
    const s = r.sample();
    expect(s.moveX).toBe(0); // 비활성화 순간 키도 비웠다
    expect(atk(s)).toBe('--');
    expect(s.skillPressed).toBe(false);
  });

  it('destroy 뒤에는 리스너가 떨어져 어떤 이벤트도 상태를 만들지 않는다', () => {
    const r = rig();
    r.touchDown(3, ATTACK);
    r.im.destroy();
    expect(r.surface.captures.size).toBe(0);
    r.touchDown(4, SKILL);
    r.key(RIGHT);
    r.mouseDown();
    expect(r.im.touchView().active).toBe(0);
    expect(r.im.isDown('right')).toBe(false);
    expect(r.sample().moveX).toBe(0);
    r.im.destroy(); // 두 번 불러도 안전
  });

  it('consumePress 는 키·마우스·터치 누름을 함께 소비한다(한 누름은 한 소비자에게)', () => {
    const r = rig();
    r.touchDown(3, ATTACK);
    expect(r.im.consumePress('attack')).toBe(true);
    expect(r.im.consumePress('attack')).toBe(false);
    expect(atk(r.sample())).toBe('-H');
    r.mouseDown();
    expect(r.im.consumePress('attack')).toBe(true);
    r.touchDown(4, SKILL);
    expect(r.im.isDown('skill')).toBe(true);
    expect(r.im.consumePress('skill')).toBe(true);
    expect(r.sample().skillPressed).toBe(false);
  });

  it('touchView 는 래치를 소비하지 않는다', () => {
    const r = rig();
    r.touchDown(3, ATTACK);
    r.touchDown(2, STICK);
    r.touchMove(2, { x: STICK.x + 10, y: STICK.y });
    const v = r.im.touchView();
    expect(v.held).toEqual({ stick: true, attack: true, skill: false, dodge: false, ultimate: false, interact: false });
    expect(v.active).toBe(2);
    expect(v.stick).toMatchObject({ originX: STICK.x, originY: STICK.y, moving: true });
    expect(atk(r.sample())).toBe('PH');
  });
});
