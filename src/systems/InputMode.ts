/**
 * 입력 모드 — 지금 쓰는 입력이 터치인지 키보드·마우스인지 추적해 화면 안내(키캡·조작부·버튼 크기)를 맞춘다.
 *
 * - mode: 마지막으로 들어온 입력의 종류. 터치(pointerType touch·pen)의 pointerdown → 'touch',
 *   실제 마우스(pointerType mouse)의 pointerdown 과 게임이 쓰는 키의 keydown → 'keys'.
 *   마우스 이동, 터치 뒤에 브라우저가 만드는 호환 mousedown/click 은 보지 않는다(포인터 이벤트의 pointerType 만 본다).
 * - display: 화면 표시가 따르는 모드(#app 의 data-input 속성). 포인터로 바뀐 모드는 눌린 포인터가 모두 떨어지고
 *   DISPLAY_SETTLE_MS 가 지난 뒤에만 따라간다 — 손가락 아래에서 찻집 버튼 배치가 바뀌어 탭이 다른 곳에 떨어지지 않게.
 *   키로 바뀐 모드는 눌린 포인터가 없으면 곧바로 따라간다.
 * - 초기값: 터치 중심 기기(matchMedia('(pointer: coarse)'))면 'touch', 아니면 'keys'. 입력이 하나도 없던 동안
 *   기기 성격이 바뀌면(개발자 도구 기기 흉내 등) 초기값을 다시 정한다.
 * - 관찰만 한다: window capture 단계·passive 리스너에서 preventDefault·전파 중단을 하지 않는다(첫 입력이 그대로 동작해야 한다).
 *
 * 위쪽 순수 함수(전이)는 DOM 없이 node 테스트로 확인하고, 아래 InputMode 클래스가 DOM 이벤트를 이 전이에 잇는다.
 */
import { isEditableTarget } from './InputManager';

export type InputKind = 'touch' | 'keys';
export type PointerKind = 'touch' | 'mouse';

/** 포인터가 모두 떨어진 뒤 표시 모드가 바뀌기까지 기다리는 시간(ms) */
export const DISPLAY_SETTLE_MS = 400;

export interface InputModeState {
  /** 마지막 입력의 종류 */
  readonly mode: InputKind;
  /** 화면 표시가 따르는 모드 */
  readonly display: InputKind;
  /** 지금 눌려 있는 터치 포인터 수 */
  readonly touchDown: number;
  /** 지금 눌려 있는 마우스 포인터 수 (0 또는 1) */
  readonly mouseDown: number;
  /** 마지막으로 포인터가 떨어진 시각(ms). 아직 없으면 null */
  readonly lastPointerUpAt: number | null;
  /** 마지막 pointerdown 의 종류 (찻집이 탭에서 온 click 을 가릴 때 쓴다) */
  readonly lastPointerKind: PointerKind | null;
}

export function initialInputMode(touchCentric: boolean): InputModeState {
  const kind: InputKind = touchCentric ? 'touch' : 'keys';
  return { mode: kind, display: kind, touchDown: 0, mouseDown: 0, lastPointerUpAt: null, lastPointerKind: null };
}

/** pointerdown. 표시 모드는 바꾸지 않는다(포인터가 모두 떨어진 뒤 settleDisplay 가 맞춘다). 시각은 쓰지 않는다 */
export function onPointerDown(s: InputModeState, kind: PointerKind, _now: number): InputModeState {
  return {
    ...s,
    mode: kind === 'touch' ? 'touch' : 'keys',
    touchDown: kind === 'touch' ? s.touchDown + 1 : s.touchDown,
    mouseDown: kind === 'mouse' ? 1 : s.mouseDown,
    lastPointerKind: kind,
  };
}

/** pointerup·pointercancel 공통 — 눌린 수만 줄이고 떨어진 시각을 기록한다 */
export function onPointerEnd(s: InputModeState, kind: PointerKind, now: number): InputModeState {
  return {
    ...s,
    touchDown: kind === 'touch' ? Math.max(0, s.touchDown - 1) : s.touchDown,
    mouseDown: kind === 'mouse' ? 0 : s.mouseDown,
    lastPointerUpAt: now,
  };
}

/** 게임이 쓰는 키(자동 반복·조합 키·글자 입력 제외)의 keydown. 눌린 포인터가 없으면 표시도 곧바로 바꾼다 */
export function onValidKey(s: InputModeState, _now: number): InputModeState {
  const free = s.touchDown === 0 && s.mouseDown === 0;
  return { ...s, mode: 'keys', display: free ? 'keys' : s.display };
}

/**
 * 표시 모드를 맞출 수 있으면 맞춘다: 눌린 포인터가 없고, 마지막 포인터가 떨어진 지 DISPLAY_SETTLE_MS 가 지났으면 display = mode.
 * (키로 바뀐 경우는 onValidKey 가 이미 맞췄다.) 바뀌지 않으면 같은 객체를 돌려준다.
 */
export function settleDisplay(s: InputModeState, now: number): InputModeState {
  if (s.display === s.mode) return s;
  if (s.touchDown > 0 || s.mouseDown > 0) return s;
  if (s.lastPointerUpAt !== null && now - s.lastPointerUpAt < DISPLAY_SETTLE_MS) return s;
  return { ...s, display: s.mode };
}

/** settleDisplay 가 표시를 바꿀 시각. 기다릴 것이 없으면(이미 같거나 포인터가 눌려 있으면) null */
export function displaySettleAt(s: InputModeState): number | null {
  if (s.display === s.mode || s.touchDown > 0 || s.mouseDown > 0) return null;
  return s.lastPointerUpAt === null ? 0 : s.lastPointerUpAt + DISPLAY_SETTLE_MS;
}

/** 지금 실제로 쓰는 입력: 터치가 눌려 있으면 'touch', 아니면 mode */
export function liveMode(s: InputModeState): InputKind {
  return s.touchDown > 0 ? 'touch' : s.mode;
}

/** keydown 에서 모드 판단에 쓰는 값 (KeyboardEvent 의 일부) */
export interface ModeKeyEvent {
  readonly code: string;
  readonly repeat: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

/**
 * 모드를 keys 로 바꾸는 유효한 키인가: 게임이 쓰는 키이고, 자동 반복이 아니고, Ctrl/Meta/Alt 조합(브라우저 단축키)이 아니고,
 * 글자 입력 요소(editableTarget)에서 누른 키가 아니다.
 */
export function isValidModeKey(event: ModeKeyEvent, editableTarget: boolean, isGameKey: (code: string) => boolean): boolean {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || editableTarget) return false;
  return isGameKey(event.code);
}

/** PointerEvent.pointerType → 입력 종류 (모르는 종류는 null — 모드를 바꾸지 않는다) */
export function pointerKindOf(pointerType: string): PointerKind | null {
  if (pointerType === 'touch' || pointerType === 'pen') return 'touch';
  if (pointerType === 'mouse') return 'mouse';
  return null;
}

// ---------------------------------------------------------------------------
// DOM 접착 (전역 하나)
// ---------------------------------------------------------------------------

export interface InputModeOptions {
  /** 게임이 쓰는 키인가 (KeyboardEvent.code) — main.ts 가 데이터 키·찻집 키·대화/결과/정지 키의 합집합으로 만든다 */
  isGameKey(code: string): boolean;
}

const COARSE_POINTER_QUERY = '(pointer: coarse)';
const OBSERVE: AddEventListenerOptions = { capture: true, passive: true };

function now(): number {
  return performance.now();
}

export class InputMode {
  private static instance: InputMode | null = null;

  /** 설치한다. 이미 있으면 이전 것을 정리하고 새로 만든다 */
  static install(app: HTMLElement, opts: InputModeOptions): InputMode {
    InputMode.instance?.destroy();
    const inputMode = new InputMode(app, opts);
    InputMode.instance = inputMode;
    return inputMode;
  }

  static tryGet(): InputMode | null {
    return InputMode.instance;
  }

  private readonly app: HTMLElement;
  private readonly isGameKey: (code: string) => boolean;
  private state: InputModeState;
  private coarse: boolean;
  private coarseQuery: MediaQueryList | null = null;
  /** 지금 눌려 있는 터치 포인터 id (같은 포인터의 중복 down·짝 없는 up 을 거른다) */
  private readonly touchIds = new Set<number>();
  /** 지금 눌려 있는 마우스 포인터 id */
  private mouseId: number | null = null;
  /** 입력이 한 번이라도 들어왔는가 (들어오기 전에는 기기 성격 변화에 맞춰 초기값을 다시 정한다) */
  private sawInput = false;
  private settleTimer = 0;
  private destroyed = false;
  private readonly displayListeners = new Set<(kind: InputKind) => void>();
  private readonly touchCentricListeners = new Set<(touchCentric: boolean) => void>();

  private readonly onPointerDownEvent = (event: PointerEvent): void => {
    const kind = pointerKindOf(event.pointerType);
    if (kind === null) return;
    const t = now();
    this.sawInput = true;
    let next = this.state;
    if (kind === 'touch') {
      // 첫 손가락(isPrimary)인데 눌린 기록이 남아 있으면 놓친 up 이다 — 비우고 센다
      if (event.isPrimary && this.touchIds.size > 0) {
        for (let i = 0; i < this.touchIds.size; i++) next = onPointerEnd(next, 'touch', t);
        this.touchIds.clear();
      }
      if (this.touchIds.has(event.pointerId)) return;
      this.touchIds.add(event.pointerId);
    } else {
      this.mouseId = event.pointerId;
    }
    this.commit(onPointerDown(next, kind, t), t);
  };

  private readonly onPointerEndEvent = (event: PointerEvent): void => {
    const t = now();
    if (this.touchIds.delete(event.pointerId)) {
      this.commit(onPointerEnd(this.state, 'touch', t), t);
    } else if (this.mouseId !== null && this.mouseId === event.pointerId) {
      this.mouseId = null;
      this.commit(onPointerEnd(this.state, 'mouse', t), t);
    }
  };

  private readonly onKeyDownEvent = (event: KeyboardEvent): void => {
    if (!isValidModeKey(event, isEditableTarget(event.target), this.isGameKey)) return;
    const t = now();
    this.sawInput = true;
    this.commit(onValidKey(this.state, t), t);
  };

  private readonly onCoarseChange = (): void => {
    const coarse = this.coarseQuery?.matches === true;
    if (coarse === this.coarse) return;
    this.coarse = coarse;
    if (!this.sawInput) {
      const t = now();
      this.commit(initialInputMode(coarse), t);
    }
    for (const listener of Array.from(this.touchCentricListeners)) {
      try {
        listener(coarse);
      } catch (error) {
        console.error('[input] 터치 중심 기기 변경 리스너 오류', error);
      }
    }
  };

  private constructor(app: HTMLElement, opts: InputModeOptions) {
    this.app = app;
    this.isGameKey = opts.isGameKey;
    if (typeof window.matchMedia === 'function') {
      this.coarseQuery = window.matchMedia(COARSE_POINTER_QUERY);
      this.coarseQuery.addEventListener('change', this.onCoarseChange);
    }
    this.coarse = this.coarseQuery?.matches === true;
    this.state = initialInputMode(this.coarse);
    this.app.dataset.input = this.state.display;

    window.addEventListener('pointerdown', this.onPointerDownEvent, OBSERVE);
    window.addEventListener('pointerup', this.onPointerEndEvent, OBSERVE);
    window.addEventListener('pointercancel', this.onPointerEndEvent, OBSERVE);
    window.addEventListener('keydown', this.onKeyDownEvent, OBSERVE);
  }

  /** 터치 중심 기기인가 (matchMedia('(pointer: coarse)'), 변화도 따른다) */
  get touchCentric(): boolean {
    return this.coarse;
  }

  /** 마지막 입력의 종류 */
  get mode(): InputKind {
    return this.state.mode;
  }

  /** 지금 실제로 쓰는 입력 (터치가 눌려 있으면 'touch') */
  get live(): InputKind {
    return liveMode(this.state);
  }

  /** 화면 표시가 따르는 모드 (#app[data-input]) */
  get display(): InputKind {
    return this.state.display;
  }

  get lastPointerKind(): PointerKind | null {
    return this.state.lastPointerKind;
  }

  /** 현재 상태 사본 (디버그·검증용) */
  get snapshot(): InputModeState {
    return { ...this.state };
  }

  /** 표시 모드가 바뀔 때마다 불린다(등록 즉시 부르지 않는다). 반환값은 해제 함수 */
  onDisplayChange(cb: (kind: InputKind) => void): () => void {
    this.displayListeners.add(cb);
    return () => {
      this.displayListeners.delete(cb);
    };
  }

  /** 터치 중심 기기 여부가 바뀔 때마다 불린다(등록 즉시 부르지 않는다). 반환값은 해제 함수 */
  onTouchCentricChange(cb: (touchCentric: boolean) => void): () => void {
    this.touchCentricListeners.add(cb);
    return () => {
      this.touchCentricListeners.delete(cb);
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('pointerdown', this.onPointerDownEvent, OBSERVE);
    window.removeEventListener('pointerup', this.onPointerEndEvent, OBSERVE);
    window.removeEventListener('pointercancel', this.onPointerEndEvent, OBSERVE);
    window.removeEventListener('keydown', this.onKeyDownEvent, OBSERVE);
    this.coarseQuery?.removeEventListener('change', this.onCoarseChange);
    this.coarseQuery = null;
    if (this.settleTimer) window.clearTimeout(this.settleTimer);
    this.settleTimer = 0;
    this.displayListeners.clear();
    this.touchCentricListeners.clear();
    if (InputMode.instance === this) InputMode.instance = null;
  }

  // -------------------------------------------------------------------------

  /** 전이 결과를 반영한다: 표시를 맞출 수 있으면 맞추고, 기다려야 하면 타이머를 건다 */
  private commit(next: InputModeState, t: number): void {
    if (this.destroyed) return;
    const previousDisplay = this.state.display;
    this.state = settleDisplay(next, t);
    this.scheduleSettle(t);
    if (this.state.display !== previousDisplay) this.publishDisplay();
  }

  private scheduleSettle(t: number): void {
    if (this.settleTimer) window.clearTimeout(this.settleTimer);
    this.settleTimer = 0;
    const at = displaySettleAt(this.state);
    if (at === null) return;
    // 경계에서 아직 덜 지난 것으로 계산되지 않게 1ms 여유를 둔다
    this.settleTimer = window.setTimeout(() => {
      this.settleTimer = 0;
      this.commit(this.state, now());
    }, Math.max(0, at - t) + 1);
  }

  private publishDisplay(): void {
    const display = this.state.display;
    this.app.dataset.input = display;
    for (const listener of Array.from(this.displayListeners)) {
      try {
        listener(display);
      } catch (error) {
        console.error('[input] 표시 모드 변경 리스너 오류', error);
      }
    }
  }
}
