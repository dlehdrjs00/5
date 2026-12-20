/**
 * 입력 관리자 — DOM 키보드(event.code)·실제 마우스·터치 입력을 InputSnapshot 으로 바꾼다.
 *
 * - Phaser 키보드 플러그인을 쓰지 않고 window 의 keydown/keyup 을 **버블 단계**에서 듣는다.
 *   대화창/결과창(ui/)은 capture 단계에서 키를 가로채(stopImmediatePropagation) 씬 입력과 겹치지 않게 한다.
 * - 기본 바인딩은 meta.rules.defaultKeys (move = [위, 왼쪽, 아래, 오른쪽], attack, skill, dodge, ultimate, interact).
 *   웹 테스트 편의용 보조 입력: Space·마우스 좌클릭 = 공격, ShiftLeft/ShiftRight = 스킬, KeyC = 회피, KeyU = 궁극기.
 * - event.repeat(자동 반복)는 엣지(새로 눌림)로 치지 않고, 이미 눌린 것으로 기록된 키의 유지에만 쓴다.
 *   reset 뒤(blur·숨김·비활성화·씬 시작)에는 새 keydown 이 올 때까지 그 키를 눌린 것으로 보지 않는다
 *   (누르던 키의 자동 반복이 다음 화면이나 재개 뒤로 넘어가지 않게). 바인딩된 코드만 preventDefault 한다.
 * - 창 blur / 문서 숨김(visibilitychange) 시 모든 입력을 해제한다(키가 눌린 채 남는 현상 방지).
 * - 엣지 입력(attack/skill/dodge/ultimate/interact 등)은 "직전 소비 이후 한 번이라도 눌렸는가"를 래치한다.
 *   sample() 과 consumePress() 는 같은 래치를 공유한다 — 한 번의 누름은 한 소비자에게만 전달된다.
 * - 마우스 공격은 pointerTarget(캔버스)의 pointerType 'mouse' · 왼쪽 단추 pointerdown 만 받는다. 홀드 해제도 마우스
 *   포인터의 pointerup(왼쪽 단추)·pointercancel 만 본다 — 다른 손가락을 떼도 마우스 홀드는 유지되고,
 *   터치와 터치가 만든 합성 클릭은 공격이 아니다.
 * - 터치(touchSurface 가 있을 때만, pointerType 'touch'·'pen'): 손가락이 닿은 순간의 화면 좌표로 역할을 정하고
 *   (touchLayout() 의 히트 테스트, 상호작용은 interactAvailable() 이 참일 때만) 떨어질 때까지 고정한다(TouchInputState).
 *   역할이 있으면 touchSurface 에 포인터 캡처를 건다(실패는 무시). 이동·해제·취소·캡처 잃음은 window 에서 듣는다.
 *   정상 pointerup 은 홀드만 풀고 미소비 누름은 남긴다. pointercancel 과 활성 포인터의 캡처 잃음은 미소비 누름까지 버린다.
 *   pointerdown 의 기본 동작은 막지 않는다(찻집·결과 화면의 click 이 사라지지 않게). 역할 없는 터치는 게임 입력이 아니다.
 * - 키·마우스·터치는 sample() 에서 mergeInputs 로 합친다(홀드 논리합, 누름 래치, 이동은 최근 유효 입력원 하나).
 * - node 테스트가 이 모듈을 값으로 싣는다: 최상위에서 window·document·PointerEvent 를 만지지 않는다(생성자에서 typeof 로 확인).
 */
import type { Rules } from '../types/gameData';
import { EMPTY_INPUT, type InputSnapshot } from '../sim/simTypes';
import { hitTestZone, type TouchLayout } from './touch/touchLayout';
import { TouchInputState, type TouchPressRole, type TouchRole } from './touch/TouchInputState';
import { mergeInputs, type KeyInputSample, type MouseInputSample } from './touch/mergeInputs';
import type { StickState } from './touch/stick';

export type InputAction = 'up' | 'left' | 'down' | 'right' | 'attack' | 'skill' | 'dodge' | 'ultimate' | 'interact';

export interface InputBindings {
  /** 동작별 KeyboardEvent.code 목록 (첫 항목이 기본 키) */
  codes: Record<InputAction, string[]>;
  /** 마우스 좌클릭(pointerTarget)을 공격으로 쓸지 */
  mouseAttack: boolean;
}

export interface InputManagerOptions {
  /** 마우스 공격을 받을 요소(보통 Phaser 캔버스). 없으면 마우스 입력을 쓰지 않는다 */
  pointerTarget?: HTMLElement | null;
  /**
   * 터치 pointerdown 을 버블 단계에서 받을 요소(#app — 뷰포트 원점에 붙은 전체 화면 요소). 없으면 터치 입력을 쓰지 않는다.
   * 결과 화면·정지 화면처럼 pointerdown 전파를 막는 화면 위의 터치는 여기 닿지 않는다.
   */
  touchSurface?: HTMLElement | null;
  /** 지금의 화면 좌표 조작부 배치(없으면 터치에 역할을 주지 않는다) */
  touchLayout?: () => TouchLayout | null;
  /** 상호작용 버튼이 지금 누름을 받는가(대상이 없으면 역할·래치·예약 없음). 생략하면 받지 않는다 */
  interactAvailable?: () => boolean;
  /** 시험용: 전역 window 대신 키·포인터 이동/해제·blur 를 들을 대상. 생략하면 전역 window(없으면 듣지 않음) */
  windowTarget?: EventTarget | null;
  /** 시험용: 전역 document 대신 visibilitychange 를 들을 대상(visibilityState 를 읽는다) */
  documentTarget?: (EventTarget & { readonly visibilityState?: DocumentVisibilityState }) | null;
}

/** 조작부 그림에 넘길 터치 상태(표시 전용) */
export interface TouchView {
  /** 스틱 손가락이 있으면 그 상태(원점·현재 자리·이동 여부), 없으면 null */
  stick: StickState | null;
  /** 역할별로 지금 누르고 있는 손가락이 있는가 */
  held: Record<TouchRole, boolean>;
  /** 활성 터치 손가락 수(역할 없는 손가락 포함) */
  active: number;
}

/** 동작 순회 순서 */
export const INPUT_ACTIONS: readonly InputAction[] = Object.freeze([
  'up',
  'left',
  'down',
  'right',
  'attack',
  'skill',
  'dodge',
  'ultimate',
  'interact',
]);

/** 웹 테스트 편의용 보조 키 (기본 바인딩 뒤에 추가된다) */
const AUX_ATTACK_CODES: readonly string[] = ['Space'];
const AUX_SKILL_CODES: readonly string[] = ['ShiftLeft', 'ShiftRight'];
const AUX_DODGE_CODES: readonly string[] = ['KeyC'];
const AUX_ULTIMATE_CODES: readonly string[] = ['KeyU'];

/** 마우스 좌클릭 버튼 번호 (PointerEvent.button) */
const MOUSE_PRIMARY_BUTTON = 0;

/** 이동 동작(새로 누른 순간이 "키 이동이 유효해진 순간"이다) */
const MOVE_ACTIONS: readonly InputAction[] = ['up', 'left', 'down', 'right'];

/** 터치 역할 규칙을 따르는 포인터(손가락·펜). 마우스는 캔버스 공격 규칙을 따른다 */
function isTouchPointer(event: PointerEvent): boolean {
  return event.pointerType === 'touch' || event.pointerType === 'pen';
}

function isPressRole(action: InputAction): action is TouchPressRole {
  return action === 'attack' || action === 'skill' || action === 'dodge' || action === 'ultimate' || action === 'interact';
}

/**
 * DOM 버튼·링크·입력 요소 위의 터치는 그 요소의 click 몫이다 — 게임 터치 역할을 주지 않는다
 * (역할을 주면 포인터 캡처가 click 대상을 바꿀 수 있다).
 */
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('button, a[href], input, select, textarea, [contenteditable]:not([contenteditable="false"])') !== null;
}

/** 터치 좌표 기준점: touchSurface 의 화면 위치(#app 은 보통 0,0). 측정할 수 없으면 0,0 */
function surfaceOrigin(el: HTMLElement | null): { x: number; y: number } {
  if (el === null || typeof el.getBoundingClientRect !== 'function') return { x: 0, y: 0 };
  const r = el.getBoundingClientRect();
  return { x: Number.isFinite(r.left) ? r.left : 0, y: Number.isFinite(r.top) ? r.top : 0 };
}

function uniqueCodes(codes: readonly string[]): string[] {
  const out: string[] = [];
  for (const code of codes) {
    if (code.length > 0 && !out.includes(code)) out.push(code);
  }
  return out;
}

/** rules.defaultKeys + 보조 입력으로 바인딩을 만든다 */
export function buildBindings(rules: Rules): InputBindings {
  const keys = rules.defaultKeys;
  const [up, left, down, right] = keys.move;
  return {
    codes: {
      up: uniqueCodes([up]),
      left: uniqueCodes([left]),
      down: uniqueCodes([down]),
      right: uniqueCodes([right]),
      attack: uniqueCodes([keys.attack, ...AUX_ATTACK_CODES]),
      skill: uniqueCodes([keys.skill, ...AUX_SKILL_CODES]),
      dodge: uniqueCodes([keys.dodge, ...AUX_DODGE_CODES]),
      ultimate: uniqueCodes([keys.ultimate, ...AUX_ULTIMATE_CODES]),
      interact: uniqueCodes([keys.interact]),
    },
    mouseAttack: true,
  };
}

/**
 * 특수 키 코드 → 표시 라벨.
 * - 숫자패드 키는 본체의 같은 글자 키와 구분되게 'Num' 을 앞에 붙인다 (Numpad0~9 → 'Num0'~'Num9' 는 keyLabel 이 만든다):
 *   연산 키는 'Num+'·'Num-'·'Num*'·'Num/'·'Num.', 숫자패드 Enter 는 'NumEnter' (본체 Enter 는 'Enter').
 * - 좌우 한 쌍인 수정 키(Shift·Ctrl·Alt·Meta)는 같은 라벨을 쓴다. 데이터 키로 쓸 수 있는 것은 Shift 뿐이고,
 *   ShiftLeft·ShiftRight 는 스킬 보조 키(AUX_SKILL_CODES)로 늘 함께 묶인다 — 다른 동작의 키로는 쓸 수 없다(DataManager 가 거부).
 */
const SPECIAL_KEY_LABELS: Readonly<Record<string, string>> = {
  Space: 'Space',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt',
  MetaLeft: 'Meta',
  MetaRight: 'Meta',
  Enter: 'Enter',
  NumpadEnter: 'NumEnter',
  NumpadAdd: 'Num+',
  NumpadSubtract: 'Num-',
  NumpadMultiply: 'Num*',
  NumpadDivide: 'Num/',
  NumpadDecimal: 'Num.',
  Escape: 'Esc',
  Tab: 'Tab',
  Backspace: 'Backspace',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
};

/**
 * KeyboardEvent.code → 사람이 읽는 키 이름.
 * 'KeyJ'→'J', 'Digit1'→'1', 'Numpad1'→'Num1', 'NumpadAdd'→'Num+', 'NumpadEnter'→'NumEnter', 'ShiftLeft'→'Shift', 'Space'→'Space'.
 * meta.rules.defaultKeys 로 쓸 수 있는 키(DataManager 허용 목록)는 모두 라벨이 있고, ShiftLeft·ShiftRight 를 빼면 서로 겹치지 않는다
 * (tests/systems.keyLabel.test.ts).
 */
export function keyLabel(code: string): string {
  // 자체 속성만 본다 ('constructor' 같은 이름이 Object.prototype 의 값을 돌려주지 않게)
  if (Object.hasOwn(SPECIAL_KEY_LABELS, code)) return SPECIAL_KEY_LABELS[code] ?? code;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num${code.slice(6)}`;
  // 그 외(F1 등 허용 목록 밖의 키)는 코드 그대로
  return code;
}

/** 텍스트 입력 중인 요소면 게임 입력으로 처리하지 않는다 (허브 키 처리도 같은 기준을 쓴다) */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function emptyLatch(): Record<InputAction, boolean> {
  return { up: false, left: false, down: false, right: false, attack: false, skill: false, dodge: false, ultimate: false, interact: false };
}

export class InputManager {
  readonly bindings: InputBindings;

  /** 키 코드 → 그 코드가 묶인 동작 목록 */
  private readonly codeActions = new Map<string, InputAction[]>();
  /** 현재 눌려 있는 (바인딩된) 키 코드 — 새 keydown(자동 반복 아님)으로만 들어온다 */
  private readonly downCodes = new Set<string>();
  /** 직전 소비 이후 키로 새로 눌린 동작 (엣지 래치) */
  private readonly pressLatch: Record<InputAction, boolean> = emptyLatch();
  private mouseDown = false;
  /** 직전 소비 이후 실제 마우스 왼쪽 단추가 새로 눌렸는가 */
  private mouseLatch = false;
  /** 이동 키를 마지막으로 새로 누른 이벤트 순번 */
  private keyMoveSeq: number | null = null;
  /** 입력 이벤트 순번(단조 증가) — 키 이동과 스틱 중 최근 입력원을 고른다 */
  private eventSeq = 0;
  private enabled = true;
  private destroyed = false;
  private readonly pointerTarget: HTMLElement | null;
  private readonly touchSurface: HTMLElement | null;
  private readonly touchLayoutOf: (() => TouchLayout | null) | null;
  private readonly interactAvailableOf: (() => boolean) | null;
  private readonly windowTarget: EventTarget | null;
  private readonly documentTarget: (EventTarget & { readonly visibilityState?: DocumentVisibilityState }) | null;
  private readonly touch = new TouchInputState();
  /** 터치 손가락별 좌표 기준점(닿은 순간의 touchSurface 화면 위치) */
  private readonly touchOrigins = new Map<number, { x: number; y: number }>();
  /** touchSurface 에 캡처를 건 터치 포인터 */
  private readonly captured = new Set<number>();

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const actions = this.codeActions.get(event.code);
    if (actions === undefined) return;
    // 브라우저 단축키(Ctrl+R, Ctrl+W 등)는 건드리지 않는다
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    // 자동 반복은 엣지가 아니고 새 눌림도 아니다: 이미 눌린 것으로 기록된 키의 유지에만 쓴다.
    // reset 뒤에는 새 keydown 이 와야 다시 눌린다 (누르던 키의 자동 반복이 다음 화면에 넘어가지 않게)
    if (event.repeat) return;
    this.downCodes.add(event.code);
    if (actions.some((action) => MOVE_ACTIONS.includes(action))) this.keyMoveSeq = this.nextSeq();
    if (!this.enabled) return;
    for (const action of actions) this.pressLatch[action] = true;
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.codeActions.has(event.code)) return;
    // 키를 뗄 때는 수정 키와 무관하게 항상 해제한다
    this.downCodes.delete(event.code);
    if (!isEditableTarget(event.target)) event.preventDefault();
  };

  /** 캔버스 pointerdown: 실제 마우스의 왼쪽 단추만 공격이다 (터치·펜은 touchSurface 쪽 규칙) */
  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.bindings.mouseAttack || event.pointerType !== 'mouse' || event.button !== MOUSE_PRIMARY_BUTTON) return;
    this.mouseDown = true;
    if (this.enabled) this.mouseLatch = true;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (isTouchPointer(event)) {
      this.endTouch(event.pointerId, false);
      return;
    }
    if (event.pointerType !== 'mouse' || event.button !== MOUSE_PRIMARY_BUTTON) return;
    this.mouseDown = false;
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (isTouchPointer(event)) {
      this.endTouch(event.pointerId, true);
      return;
    }
    if (event.pointerType !== 'mouse') return;
    this.mouseDown = false;
  };

  /** touchSurface 의 터치 pointerdown(버블 단계): 닿은 자리로 역할을 정해 고정한다 */
  private readonly onTouchPointerDown = (event: PointerEvent): void => {
    if (!isTouchPointer(event) || !this.enabled || this.destroyed) return;
    if (isInteractiveTarget(event.target)) return;
    const id = event.pointerId;
    const origin = surfaceOrigin(this.touchSurface);
    const x = event.clientX - origin.x;
    const y = event.clientY - origin.y;
    const layout = this.currentTouchLayout();
    let zone = layout !== null ? hitTestZone(layout, x, y) : null;
    // 상호작용 대상이 없으면 그 버튼 자리는 역할 없음 — 누름을 래치하지도, 대상이 생길 때를 기다리지도 않는다
    if (zone === 'interact' && !this.interactAvailableNow()) zone = null;
    if (this.touch.has(id)) this.forgetTouch(id);
    const role = this.touch.down(id, x, y, zone, this.nextSeq());
    this.touchOrigins.set(id, origin);
    if (role !== null) this.captureTouch(id);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!isTouchPointer(event)) return;
    const id = event.pointerId;
    if (!this.touch.has(id)) return;
    const origin = this.touchOrigins.get(id) ?? { x: 0, y: 0 };
    this.touch.move(id, event.clientX - origin.x, event.clientY - origin.y, this.nextSeq());
  };

  /**
   * 포인터 캡처를 잃음: pointerup·pointercancel 뒤에 오는 것은(이미 떨어진 손가락) 무시한다.
   * 아직 활성인 손가락이 우리 캡처를 잃었으면 비정상 해제로 본다. 다만 touchSurface 가 지금 캡처를 갖고 있으면
   * (브라우저의 암묵 캡처가 우리 캡처로 옮겨 오며 원래 요소가 잃은 경우) 손가락은 그대로다.
   */
  private readonly onLostPointerCapture = (event: PointerEvent): void => {
    if (!isTouchPointer(event)) return;
    const id = event.pointerId;
    if (!this.touch.has(id)) return;
    if (this.surfaceHasCapture(id)) return;
    this.endTouch(id, true);
  };

  private readonly onBlur = (): void => {
    this.reset();
  };

  private readonly onVisibilityChange = (): void => {
    if (this.documentTarget !== null && this.documentTarget.visibilityState === 'hidden') this.reset();
  };

  constructor(rules: Rules, opts: InputManagerOptions = {}) {
    this.bindings = buildBindings(rules);
    for (const action of INPUT_ACTIONS) {
      for (const code of this.bindings.codes[action]) {
        const list = this.codeActions.get(code);
        if (list === undefined) this.codeActions.set(code, [action]);
        else if (!list.includes(action)) list.push(action);
      }
    }
    this.pointerTarget = opts.pointerTarget ?? null;
    this.touchSurface = opts.touchSurface ?? null;
    this.touchLayoutOf = opts.touchLayout ?? null;
    this.interactAvailableOf = opts.interactAvailable ?? null;
    this.windowTarget =
      opts.windowTarget !== undefined ? opts.windowTarget : typeof window !== 'undefined' ? window : null;
    this.documentTarget =
      opts.documentTarget !== undefined ? opts.documentTarget : typeof document !== 'undefined' ? document : null;

    const win = this.windowTarget;
    if (win !== null) {
      // 버블 단계(capture=false): UI 가 capture 단계에서 가로챈 키는 여기 도달하지 않는다
      win.addEventListener('keydown', this.onKeyDown as EventListener, false);
      win.addEventListener('keyup', this.onKeyUp as EventListener, false);
      win.addEventListener('blur', this.onBlur);
      // 포인터 해제·취소는 window 한 곳에서만 듣는다(캔버스에도 걸면 한 이벤트가 두 번 들어온다)
      win.addEventListener('pointerup', this.onPointerUp as EventListener);
      win.addEventListener('pointercancel', this.onPointerCancel as EventListener);
      if (this.touchSurface !== null) {
        win.addEventListener('pointermove', this.onPointerMove as EventListener, { passive: true });
        win.addEventListener('lostpointercapture', this.onLostPointerCapture as EventListener);
      }
    }
    if (this.documentTarget !== null) {
      this.documentTarget.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.pointerTarget !== null) {
      this.pointerTarget.addEventListener('pointerdown', this.onPointerDown);
    }
    if (this.touchSurface !== null) {
      // 버블 단계, preventDefault 없음 (click 을 지운다)
      this.touchSurface.addEventListener('pointerdown', this.onTouchPointerDown);
    }
  }

  /** 입력이 활성 상태인가 */
  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 시뮬레이션 1틱용 입력 스냅샷. 엣지(attackPressed/skillPressed/dodgePressed/ultimatePressed/interactPressed)는 소비된다.
   * 짧게 눌렀다 뗀 입력도 래치되어 다음 sample 에서 한 번 true 가 되며,
   * 그 sample 에서는 held/이동 축에도 반영된다(holdToRepeat 공격이 짧은 탭에서도 1회 나가도록).
   * 키·실제 마우스·터치는 mergeInputs 로 합친다(이동은 더하지 않고 최근 유효 입력원 하나).
   */
  sample(): InputSnapshot {
    if (!this.enabled || this.destroyed) return { ...EMPTY_INPUT };
    const latch = this.pressLatch;
    const up = this.keyDown('up') || latch.up;
    const left = this.keyDown('left') || latch.left;
    const down = this.keyDown('down') || latch.down;
    const right = this.keyDown('right') || latch.right;
    const keys: KeyInputSample = {
      moveX: (right ? 1 : 0) - (left ? 1 : 0),
      moveY: (down ? 1 : 0) - (up ? 1 : 0),
      moveSinceSeq: this.keyMoveSeq,
      attackHeld: this.keyDown('attack'),
      attackPressed: latch.attack,
      skillHeld: this.keyDown('skill'),
      skillPressed: latch.skill,
      dodgePressed: latch.dodge,
      ultimatePressed: latch.ultimate,
      interactPressed: latch.interact,
    };
    const mouse: MouseInputSample = {
      attackHeld: this.bindings.mouseAttack && this.mouseDown,
      attackPressed: this.mouseLatch,
    };
    const snapshot = mergeInputs(keys, mouse, this.touch.sample());
    this.clearLatch();
    return snapshot;
  }

  /** 동작이 지금 눌려 있는가 (비활성이면 false) */
  isDown(action: InputAction): boolean {
    if (!this.enabled || this.destroyed) return false;
    return this.physicalDown(action);
  }

  /** UI 용 엣지 소비: 직전 소비 이후 새로 눌렸으면 true 를 반환하고 래치를 지운다 */
  consumePress(action: InputAction): boolean {
    if (!this.enabled || this.destroyed) return false;
    let pressed = this.pressLatch[action];
    this.pressLatch[action] = false;
    if (action === 'attack') {
      pressed = this.mouseLatch || pressed;
      this.mouseLatch = false;
    }
    if (isPressRole(action)) pressed = this.touch.consume(action) || pressed;
    return pressed;
  }

  /** 눌림 상태와 엣지 래치를 모두 해제한다 (터치 역할·홀드·미소비 누름·포인터 캡처 포함) */
  reset(): void {
    this.downCodes.clear();
    this.mouseDown = false;
    this.keyMoveSeq = null;
    this.clearLatch();
    this.cancelTouches();
  }

  /**
   * 입력 활성/비활성. 비활성 동안 sample() 은 EMPTY_INPUT, 엣지는 래치되지 않고 새 터치는 역할을 받지 않는다.
   * 비활성으로 바꾸는 순간 모든 입력(키·마우스·터치 역할·캡처)을 비운다 — 누르던 입력이 다음 화면으로 넘어가지 않게.
   */
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.clearLatch();
    if (!enabled) this.reset();
  }

  /** 터치 역할·홀드·미소비 누름·포인터 캡처를 버린다(배치 변경 등). 키·마우스는 그대로 */
  cancelTouches(): void {
    const surface = this.touchSurface;
    if (surface !== null && typeof surface.releasePointerCapture === 'function') {
      for (const id of this.captured) {
        try {
          if (typeof surface.hasPointerCapture !== 'function' || surface.hasPointerCapture(id)) {
            surface.releasePointerCapture(id);
          }
        } catch {
          // 이미 끝난 포인터 — 놓을 캡처가 없다
        }
      }
    }
    this.captured.clear();
    this.touchOrigins.clear();
    this.touch.cancelAll();
  }

  /** 조작부 그림용 터치 상태(표시 전용, 래치를 소비하지 않는다) */
  touchView(): TouchView {
    return {
      stick: this.touch.stick(),
      held: {
        stick: this.touch.isHeld('stick'),
        attack: this.touch.isHeld('attack'),
        skill: this.touch.isHeld('skill'),
        dodge: this.touch.isHeld('dodge'),
        ultimate: this.touch.isHeld('ultimate'),
        interact: this.touch.isHeld('interact'),
      },
      active: this.touch.activeCount,
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const win = this.windowTarget;
    if (win !== null) {
      win.removeEventListener('keydown', this.onKeyDown as EventListener, false);
      win.removeEventListener('keyup', this.onKeyUp as EventListener, false);
      win.removeEventListener('blur', this.onBlur);
      win.removeEventListener('pointerup', this.onPointerUp as EventListener);
      win.removeEventListener('pointercancel', this.onPointerCancel as EventListener);
      win.removeEventListener('pointermove', this.onPointerMove as EventListener);
      win.removeEventListener('lostpointercapture', this.onLostPointerCapture as EventListener);
    }
    if (this.documentTarget !== null) {
      this.documentTarget.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.pointerTarget !== null) {
      this.pointerTarget.removeEventListener('pointerdown', this.onPointerDown);
    }
    if (this.touchSurface !== null) {
      this.touchSurface.removeEventListener('pointerdown', this.onTouchPointerDown);
    }
    this.reset();
  }

  // -------------------------------------------------------------------------

  private nextSeq(): number {
    this.eventSeq += 1;
    return this.eventSeq;
  }

  /** 지금의 조작부 배치(없거나 계산에 실패하면 null — 그 터치는 역할 없음) */
  private currentTouchLayout(): TouchLayout | null {
    if (this.touchLayoutOf === null) return null;
    try {
      return this.touchLayoutOf() ?? null;
    } catch {
      return null;
    }
  }

  private interactAvailableNow(): boolean {
    if (this.interactAvailableOf === null) return false;
    try {
      return this.interactAvailableOf() === true;
    } catch {
      return false;
    }
  }

  /** 터치 손가락 끝: cancel 이면 미소비 누름까지 버리고, 아니면(정상 up) 홀드만 푼다 */
  private endTouch(id: number, cancelled: boolean): void {
    if (!this.touch.has(id)) return;
    if (cancelled) this.touch.cancel(id);
    else this.touch.up(id);
    this.touchOrigins.delete(id);
    this.captured.delete(id);
  }

  /** 같은 id 로 다시 닿은 손가락: 앞의 기록만 지운다(누름은 TouchInputState.down 이 정상 해제로 처리) */
  private forgetTouch(id: number): void {
    this.touchOrigins.delete(id);
    this.captured.delete(id);
  }

  private captureTouch(id: number): void {
    const surface = this.touchSurface;
    if (surface === null || typeof surface.setPointerCapture !== 'function') return;
    try {
      surface.setPointerCapture(id);
      this.captured.add(id);
    } catch {
      // 캡처는 선택 사항이다(이동·해제는 window 에서 듣는다)
    }
  }

  private surfaceHasCapture(id: number): boolean {
    const surface = this.touchSurface;
    if (surface === null || typeof surface.hasPointerCapture !== 'function') return false;
    try {
      return surface.hasPointerCapture(id);
    } catch {
      return false;
    }
  }

  /** 키만 본 눌림 */
  private keyDown(action: InputAction): boolean {
    for (const code of this.bindings.codes[action]) {
      if (this.downCodes.has(code)) return true;
    }
    return false;
  }

  /** 키·실제 마우스·터치 홀드를 합친 눌림 */
  private physicalDown(action: InputAction): boolean {
    if (this.keyDown(action)) return true;
    if (action === 'attack' && this.bindings.mouseAttack && this.mouseDown) return true;
    return isPressRole(action) && this.touch.isHeld(action);
  }

  private clearLatch(): void {
    for (const action of INPUT_ACTIONS) this.pressLatch[action] = false;
    this.mouseLatch = false;
  }
}
