/**
 * 입력 관리자 — DOM 키보드(event.code)·마우스 입력을 InputSnapshot 으로 바꾼다.
 *
 * - Phaser 키보드 플러그인을 쓰지 않고 window 의 keydown/keyup 을 **버블 단계**에서 듣는다.
 *   대화창/결과창(ui/)은 capture 단계에서 키를 가로채(stopImmediatePropagation) 씬 입력과 겹치지 않게 한다.
 * - 기본 바인딩은 meta.rules.defaultKeys (move = [위, 왼쪽, 아래, 오른쪽], attack, skill, interact).
 *   웹 테스트 편의용 보조 입력: Space·마우스 좌클릭 = 공격, ShiftLeft/ShiftRight = 스킬.
 * - event.repeat(자동 반복)는 엣지(새로 눌림)로 치지 않는다. 바인딩된 코드만 preventDefault 한다.
 * - 창 blur / 문서 숨김(visibilitychange) 시 모든 입력을 해제한다(키가 눌린 채 남는 현상 방지).
 * - 엣지 입력(attack/skill/interact 등)은 "직전 소비 이후 한 번이라도 눌렸는가"를 래치한다.
 *   sample() 과 consumePress() 는 같은 래치를 공유한다 — 한 번의 누름은 한 소비자에게만 전달된다.
 */
import type { Rules } from '../types/gameData';
import { EMPTY_INPUT, type InputSnapshot } from '../sim/simTypes';

export type InputAction = 'up' | 'left' | 'down' | 'right' | 'attack' | 'skill' | 'interact';

export interface InputBindings {
  /** 동작별 KeyboardEvent.code 목록 (첫 항목이 기본 키) */
  codes: Record<InputAction, string[]>;
  /** 마우스 좌클릭(pointerTarget)을 공격으로 쓸지 */
  mouseAttack: boolean;
}

export interface InputManagerOptions {
  /** 마우스 공격을 받을 요소(보통 Phaser 캔버스). 없으면 마우스 입력을 쓰지 않는다 */
  pointerTarget?: HTMLElement | null;
}

/** 동작 순회 순서 */
export const INPUT_ACTIONS: readonly InputAction[] = Object.freeze([
  'up',
  'left',
  'down',
  'right',
  'attack',
  'skill',
  'interact',
]);

/** 웹 테스트 편의용 보조 키 (기본 바인딩 뒤에 추가된다) */
const AUX_ATTACK_CODES: readonly string[] = ['Space'];
const AUX_SKILL_CODES: readonly string[] = ['ShiftLeft', 'ShiftRight'];

/** 마우스 좌클릭 버튼 번호 (PointerEvent.button) */
const MOUSE_PRIMARY_BUTTON = 0;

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
  return { up: false, left: false, down: false, right: false, attack: false, skill: false, interact: false };
}

export class InputManager {
  readonly bindings: InputBindings;

  /** 키 코드 → 그 코드가 묶인 동작 목록 */
  private readonly codeActions = new Map<string, InputAction[]>();
  /** 현재 눌려 있는 (바인딩된) 키 코드 */
  private readonly downCodes = new Set<string>();
  /** 직전 소비 이후 새로 눌린 동작 (엣지 래치) */
  private readonly pressLatch: Record<InputAction, boolean> = emptyLatch();
  private mouseDown = false;
  private enabled = true;
  private destroyed = false;
  private readonly pointerTarget: HTMLElement | null;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const actions = this.codeActions.get(event.code);
    if (actions === undefined) return;
    // 브라우저 단축키(Ctrl+R, Ctrl+W 등)는 건드리지 않는다
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    this.downCodes.add(event.code);
    // 자동 반복은 엣지가 아니다 (눌림 상태만 유지)
    if (event.repeat || !this.enabled) return;
    for (const action of actions) this.pressLatch[action] = true;
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.codeActions.has(event.code)) return;
    // 키를 뗄 때는 수정 키와 무관하게 항상 해제한다
    this.downCodes.delete(event.code);
    if (!isEditableTarget(event.target)) event.preventDefault();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.bindings.mouseAttack || event.button !== MOUSE_PRIMARY_BUTTON) return;
    this.mouseDown = true;
    if (this.enabled) this.pressLatch.attack = true;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.button !== MOUSE_PRIMARY_BUTTON) return;
    this.mouseDown = false;
  };

  private readonly onPointerCancel = (): void => {
    this.mouseDown = false;
  };

  private readonly onBlur = (): void => {
    this.reset();
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') this.reset();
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

    if (typeof window !== 'undefined') {
      // 버블 단계(capture=false): UI 가 capture 단계에서 가로챈 키는 여기 도달하지 않는다
      window.addEventListener('keydown', this.onKeyDown, false);
      window.addEventListener('keyup', this.onKeyUp, false);
      window.addEventListener('blur', this.onBlur);
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('pointercancel', this.onPointerCancel);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.pointerTarget !== null) {
      this.pointerTarget.addEventListener('pointerdown', this.onPointerDown);
      this.pointerTarget.addEventListener('pointerup', this.onPointerUp);
      this.pointerTarget.addEventListener('pointercancel', this.onPointerCancel);
    }
  }

  /** 입력이 활성 상태인가 */
  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 시뮬레이션 1틱용 입력 스냅샷. 엣지(attackPressed/skillPressed/interactPressed)는 소비된다.
   * 짧게 눌렀다 뗀 입력도 래치되어 다음 sample 에서 한 번 true 가 되며,
   * 그 sample 에서는 held/이동 축에도 반영된다(holdToRepeat 공격이 짧은 탭에서도 1회 나가도록).
   */
  sample(): InputSnapshot {
    if (!this.enabled || this.destroyed) return { ...EMPTY_INPUT };
    const latch = this.pressLatch;
    const up = this.physicalDown('up') || latch.up;
    const left = this.physicalDown('left') || latch.left;
    const down = this.physicalDown('down') || latch.down;
    const right = this.physicalDown('right') || latch.right;
    const attackPressed = latch.attack;
    const skillPressed = latch.skill;
    const interactPressed = latch.interact;
    const snapshot: InputSnapshot = {
      moveX: (right ? 1 : 0) - (left ? 1 : 0),
      moveY: (down ? 1 : 0) - (up ? 1 : 0),
      attackHeld: this.physicalDown('attack') || attackPressed,
      attackPressed,
      skillPressed,
      skillHeld: this.physicalDown('skill') || skillPressed,
      interactPressed,
    };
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
    const pressed = this.pressLatch[action];
    this.pressLatch[action] = false;
    return pressed;
  }

  /** 눌림 상태와 엣지 래치를 모두 해제한다 */
  reset(): void {
    this.downCodes.clear();
    this.mouseDown = false;
    this.clearLatch();
  }

  /**
   * 입력 활성/비활성. 비활성 동안 sample() 은 EMPTY_INPUT, 엣지는 래치되지 않는다.
   * (키를 뗀 이벤트는 계속 추적하므로 다시 활성화했을 때 눌린 채 남는 키가 없다)
   */
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.clearLatch();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown, false);
      window.removeEventListener('keyup', this.onKeyUp, false);
      window.removeEventListener('blur', this.onBlur);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerCancel);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.pointerTarget !== null) {
      this.pointerTarget.removeEventListener('pointerdown', this.onPointerDown);
      this.pointerTarget.removeEventListener('pointerup', this.onPointerUp);
      this.pointerTarget.removeEventListener('pointercancel', this.onPointerCancel);
    }
    this.reset();
  }

  // -------------------------------------------------------------------------

  private physicalDown(action: InputAction): boolean {
    if (action === 'attack' && this.bindings.mouseAttack && this.mouseDown) return true;
    for (const code of this.bindings.codes[action]) {
      if (this.downCodes.has(code)) return true;
    }
    return false;
  }

  private clearLatch(): void {
    for (const action of INPUT_ACTIONS) this.pressLatch[action] = false;
  }
}
