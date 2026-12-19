/**
 * 일시정지 / 회전 안내 화면 — #screen-layer 의 'pause' 화면(레이어 최상단, 화면 좌표 CSS px).
 *
 * - 세로 사유가 있으면 회전 안내(UI_TEXT.rotateTitle·rotateBody), 그 밖의 정지는 UI_TEXT.pauseTitle.
 * - '계속하기'(UI_TEXT.pauseResume) 버튼은 부르는 쪽이 showResume 을 켤 때만 보인다(재개 대기이고 배치가 정착한 뒤).
 *   keys 표시 모드에서는 키캡(UI_TEXT.pauseResumeKey)을 함께 보인다.
 * - 버튼이 나타난 뒤에 시작된 새 입력(그 뒤의 pointerdown)의 click 으로만 재개를 알린다 — 정지 전부터 누르고 있던 손가락이나
 *   버튼이 나타나기 전의 탭이 재개로 새지 않게. 키 재개는 PauseController 가 맡는다.
 * - 화면 전체를 덮어 아래 UI·캔버스로 포인터가 가지 않게 한다. 루트에서 pointerdown·mousedown·touchstart 의 전파를 멈춰
 *   #app·window 버블 단계 입력 리스너(터치 조작·마우스 공격·Phaser 입력)에 닿지 않게 하되, preventDefault 는 하지 않는다
 *   (탭의 click 이 살아 있어야 '계속하기'가 눌린다). window capture 단계 관찰자(입력 모드·오디오 잠금 해제)는 그대로 받는다.
 */
import type { PausePhase } from '../systems/pause/pauseState';
import type { ScreenLayer } from './ScreenLayer';
import { UI_TEXT } from './strings';

export interface PauseOverlayState {
  /** running 이면 화면을 뗀다 */
  readonly phase: PausePhase;
  /** 세로 사유가 있다 → 회전 안내 */
  readonly rotate: boolean;
  /** '계속하기' 버튼을 보인다 */
  readonly showResume: boolean;
  /** 버튼 옆 키캡을 보인다 (keys 표시 모드) */
  readonly showKeyCap: boolean;
}

const SCREEN_NAME = 'pause';

export interface PauseOverlayOptions {
  /** '계속하기' 버튼이 새 입력으로 눌렸다 */
  onResume(): void;
}

export class PauseOverlay {
  private readonly screen: ScreenLayer;
  private readonly onResume: () => void;
  private root: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private deviceEl: HTMLElement | null = null;
  private button: HTMLButtonElement | null = null;
  private keyEl: HTMLElement | null = null;
  /** 지금 상태 (같은 값이면 DOM 을 다시 쓰지 않는다) */
  private shown: PauseOverlayState | null = null;
  /** 버튼이 보이기 시작한 뒤에 pointerdown 이 있었는가 (그 click 만 재개로 받는다) */
  private armed = false;
  private destroyed = false;

  private readonly stopPropagation = (event: Event): void => {
    event.stopPropagation();
  };

  private readonly onRootPointerDown = (event: Event): void => {
    event.stopPropagation();
    // 버튼이 보이는 동안 시작된 입력만 재개 후보다 (보이기 전의 손가락은 버튼이 나타나도 후보가 아니다)
    this.armed = this.button !== null && !this.button.hidden;
  };

  private readonly onButtonClick = (event: MouseEvent): void => {
    event.stopPropagation();
    if (!this.armed || this.button === null || this.button.hidden) return;
    this.armed = false;
    this.onResume();
  };

  constructor(screen: ScreenLayer, opts: PauseOverlayOptions) {
    this.screen = screen;
    this.onResume = opts.onResume;
  }

  /** 화면에 '계속하기' 버튼이 보이는가 */
  get resumeVisible(): boolean {
    return this.button !== null && !this.button.hidden && this.root !== null;
  }

  update(state: PauseOverlayState): void {
    if (this.destroyed) return;
    if (state.phase === 'running') {
      this.close();
      return;
    }
    const previous = this.shown;
    if (
      previous !== null &&
      previous.phase === state.phase &&
      previous.rotate === state.rotate &&
      previous.showResume === state.showResume &&
      previous.showKeyCap === state.showKeyCap
    ) {
      return;
    }
    this.ensureDom();
    this.shown = { ...state };
    const root = this.root;
    if (!root || !this.titleEl || !this.bodyEl || !this.deviceEl || !this.button || !this.keyEl) return;
    root.dataset.pause = state.rotate ? 'rotate' : state.phase;
    this.deviceEl.hidden = !state.rotate;
    this.titleEl.textContent = state.rotate ? UI_TEXT.rotateTitle : UI_TEXT.pauseTitle;
    this.bodyEl.textContent = state.rotate ? UI_TEXT.rotateBody : '';
    this.bodyEl.hidden = !state.rotate;
    const showButton = state.showResume && !state.rotate;
    if (this.button.hidden === showButton) {
      // 버튼이 새로 나타나거나 사라지면 그 전의 입력은 재개 후보가 아니다
      this.armed = false;
    }
    this.button.hidden = !showButton;
    this.keyEl.hidden = !state.showKeyCap;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;
  }

  // -------------------------------------------------------------------------

  private ensureDom(): void {
    if (this.root !== null && this.root.isConnected) return;
    this.removeDom();
    const host = this.screen.createScreen(SCREEN_NAME);

    const root = document.createElement('div');
    root.className = 'ss-pause';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.addEventListener('pointerdown', this.onRootPointerDown);
    root.addEventListener('mousedown', this.stopPropagation);
    root.addEventListener('touchstart', this.stopPropagation, { passive: true });

    const panel = document.createElement('div');
    panel.className = 'ss-pause__panel';

    const device = document.createElement('div');
    device.className = 'ss-pause__device';
    device.setAttribute('aria-hidden', 'true');

    const title = document.createElement('h2');
    title.className = 'ss-pause__title';

    const body = document.createElement('p');
    body.className = 'ss-pause__body';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ss-pause__btn';
    button.tabIndex = -1;
    button.hidden = true;
    const label = document.createElement('span');
    label.className = 'ss-pause__btn-label';
    label.textContent = UI_TEXT.pauseResume;
    const key = document.createElement('kbd');
    key.className = 'ss-pause__key';
    key.textContent = UI_TEXT.pauseResumeKey;
    button.append(label, key);
    // 포커스를 남기지 않는다 (이후 Space/Enter 가 버튼을 다시 누르지 않게)
    button.addEventListener('focus', () => button.blur());
    button.addEventListener('click', this.onButtonClick);

    panel.append(device, title, body, button);
    root.append(panel);
    host.append(root);

    this.root = root;
    this.titleEl = title;
    this.bodyEl = body;
    this.deviceEl = device;
    this.button = button;
    this.keyEl = key;
    this.armed = false;
  }

  private close(): void {
    this.shown = null;
    this.armed = false;
    this.removeDom();
  }

  private removeDom(): void {
    if (this.root !== null) {
      this.root.removeEventListener('pointerdown', this.onRootPointerDown);
      this.root.removeEventListener('mousedown', this.stopPropagation);
      this.root.removeEventListener('touchstart', this.stopPropagation);
    }
    this.button?.removeEventListener('click', this.onButtonClick);
    this.root = null;
    this.titleEl = null;
    this.bodyEl = null;
    this.deviceEl = null;
    this.button = null;
    this.keyEl = null;
    this.screen.removeScreen(SCREEN_NAME);
  }
}
