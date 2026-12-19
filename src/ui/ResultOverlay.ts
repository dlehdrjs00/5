/**
 * 런 결과 모달 — 제목/부제/포트레이트/획득 통화/정리한 전투 방 수/flavor/버튼.
 *
 * - 버튼 클릭 또는 확인 키로 닫히며 show() 의 Promise 가 resolve 된다.
 *   기본 확인 키는 UI 공용 키(Enter / NumpadEnter / Space)뿐이다. 게임 동작 키(데이터의 상호작용 키 등)는
 *   씬이 confirmCodes 로 넘기고, 버튼 키캡 문구도 confirmKeyLabel 로 맞춘다.
 * - 표시 중에는 window keydown 을 capture 단계에서 가로채 씬 입력으로 새지 않게 한다.
 * - 표시 직후 약 400ms 동안은 입력을 무시해, 전투 중 누르던 키(공격·상호작용·Space)로 바로 닫히는 오입력을 막는다.
 */
import { UiClock } from './UiClock';
import type { ResultInfo } from './uiTypes';
import { PortraitFrame } from './PortraitFrame';
import { button, h, keyCap, setStyle, shardIcon } from './dom';
import { UI_TEXT, formatText } from './strings';

export interface ResultOverlayOptions {
  /** 확인 키 (KeyboardEvent.code). 기본: RESULT_DEFAULT_CONFIRM_CODES (Enter, NumpadEnter, Space) */
  confirmCodes?: readonly string[];
  /** 확인 버튼 키캡 문구. 기본: UI_TEXT.resultConfirmKey */
  confirmKeyLabel?: string;
  /** 표시 직후 입력을 무시하는 시간(ms). 기본 400 */
  inputGuardMs?: number;
}

/** 기본 확인 키 — UI 공용 키만 (게임 동작 키는 씬이 데이터에서 만들어 넘긴다) */
export const RESULT_DEFAULT_CONFIRM_CODES: readonly string[] = Object.freeze(['Enter', 'NumpadEnter', 'Space']);
const DEFAULT_INPUT_GUARD_MS = 400;
/** 획득 통화 숫자 올라가는 연출 */
const COUNT_UP_DELAY_MS = 220;
const COUNT_UP_MS = 700;
/** 퇴장 전환 시간 (CSS 와 맞춤) */
const LEAVE_MS = 180;
/** 결과 화면 포트레이트 (192×256 원본 1배) */
const RESULT_PORTRAIT_WIDTH = 192;

interface ResultSession {
  readonly resolve: () => void;
  readonly shownAt: number;
  cancelFrame: (() => void) | null;
}

export class ResultOverlay {
  private readonly root: HTMLElement;
  private readonly confirmCodes: ReadonlySet<string>;
  private readonly confirmKeyLabel: string;
  private readonly inputGuardMs: number;
  private session: ResultSession | null = null;
  private portrait: PortraitFrame | null = null;
  private cancelLeave: (() => void) | null = null;
  private readonly clock = new UiClock();
  private destroyed = false;
  /** 정지 전부터 누르고 있던 손가락·마우스의 늦은 click 은 확인 입력이 아니다. */
  private needsFreshPointer = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const s = this.session;
    if (!s) return;
    if (!this.root.isConnected) {
      this.close();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const isConfirm = this.confirmCodes.has(event.code);
    event.stopImmediatePropagation();
    if (isConfirm) event.preventDefault();
    if (!isConfirm || event.repeat || !this.inputReady(s)) return;
    this.close();
  };

  constructor(parent: HTMLElement, opts: ResultOverlayOptions = {}) {
    this.confirmCodes = new Set(opts.confirmCodes ?? RESULT_DEFAULT_CONFIRM_CODES);
    this.confirmKeyLabel = opts.confirmKeyLabel ?? UI_TEXT.resultConfirmKey;
    this.inputGuardMs = Math.max(0, opts.inputGuardMs ?? DEFAULT_INPUT_GUARD_MS);
    this.root = h('div', { className: 'ss-result', attrs: { role: 'dialog', 'aria-modal': 'true' } });
    this.root.hidden = true;
    // 모달 위 클릭이 window 단계 입력 리스너(Phaser 마우스 매니저 등 → 마우스 공격)로 새지 않도록 여기서 멈춘다
    const stop = (event: Event): void => event.stopPropagation();
    this.root.addEventListener('pointerdown', stop);
    this.root.addEventListener('mousedown', stop);
    // 버튼의 click 리스너보다 먼저 거른다. 보조 기술 등 비포인터 활성화(detail 0)는 허용한다.
    this.root.addEventListener('click', (event) => {
      if (this.needsFreshPointer && event.detail > 0) event.stopImmediatePropagation();
    }, true);
    parent.appendChild(this.root);
  }

  /** 결과를 보여 주고, 확인되면 resolve 한다. 이미 표시 중이면 이전 것을 닫고 새로 연다. */
  show(info: ResultInfo): Promise<void> {
    this.close();
    if (this.destroyed) return Promise.resolve();
    this.cancelLeave?.();
    this.cancelLeave = null;
    this.render(info);
    this.root.hidden = false;
    this.root.classList.remove('is-leaving');
    // 다음 프레임에 등장 전환 시작
    void this.root.offsetWidth;
    this.root.classList.add('is-visible');

    return new Promise<void>((resolve) => {
      const session: ResultSession = { resolve, shownAt: this.clock.now(), cancelFrame: null };
      this.session = session;
      window.addEventListener('keydown', this.onKeyDown, true);
      this.startCountUp(session, Math.max(0, Math.floor(info.shardsEarned)));
    });
  }

  get visible(): boolean {
    return this.session !== null;
  }

  /** 즉시 닫고 대기 중인 show() 를 resolve 한다 */
  hide(): void {
    this.close();
  }

  /** 정지 시간은 확인 가드와 조각 수 연출에 포함하지 않는다. */
  setPaused(paused: boolean): void {
    if (this.destroyed) return;
    if (paused) this.needsFreshPointer = true;
    this.clock.setPaused(paused, this.root);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;
    this.cancelLeave?.();
    this.portrait?.destroy();
    this.portrait = null;
    this.root.remove();
  }

  // -------------------------------------------------------------------------

  private inputReady(s: ResultSession): boolean {
    return !this.clock.paused && this.clock.now() - s.shownAt >= this.inputGuardMs;
  }

  private close(): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.cancelFrame?.();
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.root.classList.remove('is-visible');
    this.root.classList.add('is-leaving');
    this.cancelLeave?.();
    this.cancelLeave = this.clock.after(LEAVE_MS, () => {
      this.cancelLeave = null;
      if (this.session) return; // 그 사이 다시 열렸으면 유지
      this.root.hidden = true;
      this.root.classList.remove('is-leaving');
    });
    s.resolve();
  }

  private render(info: ResultInfo): void {
    this.portrait?.destroy();
    this.portrait = null;
    this.root.replaceChildren();
    this.root.dataset.outcome = info.outcome;
    setStyle(this.root, '--accent', info.characterColor);

    const portraitHost = h('div', { className: 'ss-result__portrait' });
    this.portrait = new PortraitFrame(portraitHost, {
      characterId: 'result',
      name: info.characterName,
      accent: info.characterColor,
      portraitUrl: info.portraitUrl ?? '',
      side: 'left',
      width: RESULT_PORTRAIT_WIDTH,
    });

    const confirmBtn = button(
      [h('span', { text: info.buttonLabel }), this.confirmKeyLabel !== '' ? keyCap(this.confirmKeyLabel) : null],
      () => {
        const s = this.session;
        if (s && this.inputReady(s)) this.close();
      },
      { className: 'ss-btn--primary ss-result__btn' },
    );

    confirmBtn.addEventListener('pointerdown', (event) => {
      if (!this.clock.paused && event.isPrimary && event.button === 0) this.needsFreshPointer = false;
    });

    const flavor = info.flavor.trim();
    const panel = h('div', { className: 'ss-result__panel ss-px' }, [
      h('div', { className: 'ss-result__head' }, [
        h('div', { className: 'ss-result__title', text: info.title }),
        info.subtitle !== '' ? h('div', { className: 'ss-result__subtitle', text: info.subtitle }) : null,
      ]),
      h('div', { className: 'ss-result__body' }, [
        portraitHost,
        h('div', { className: 'ss-result__info' }, [
          h('div', { className: 'ss-result__stat ss-result__stat--shards' }, [
            h('span', { className: 'ss-label', text: formatText(UI_TEXT.resultEarned, { currency: info.currencyName }) }),
            h('span', { className: 'ss-result__value' }, [
              shardIcon('ss-shard--large'),
              h('b', { className: 'ss-result__shards', text: '0' }),
            ]),
          ]),
          h('div', { className: 'ss-result__stat' }, [
            h('span', { className: 'ss-label', text: UI_TEXT.resultRooms }),
            h('span', { className: 'ss-result__value' }, [
              h('b', { text: String(info.roomsCleared) }),
              h('span', { className: 'ss-result__of', text: `/ ${info.roomsTotal}` }),
            ]),
          ]),
          flavor !== '' ? h('p', { className: 'ss-result__flavor', text: flavor }) : null,
        ]),
      ]),
      h('div', { className: 'ss-result__foot' }, [confirmBtn]),
    ]);

    this.root.append(h('div', { className: 'ss-result__weather', attrs: { 'aria-hidden': 'true' } }), panel);
  }

  /** 획득 통화를 0 에서 목표값까지 올리는 연출 */
  private startCountUp(s: ResultSession, target: number): void {
    const el = this.root.querySelector<HTMLElement>('.ss-result__shards');
    if (!el) return;
    if (target <= 0) {
      el.textContent = '0';
      return;
    }
    const step = (now: number): void => {
      if (this.session !== s) return;
      const t = (now - s.shownAt - COUNT_UP_DELAY_MS) / COUNT_UP_MS;
      const eased = t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(1 - t, 3);
      const value = Math.round(target * eased);
      const text = String(value);
      if (el.textContent !== text) el.textContent = text;
      if (t < 1) {
        s.cancelFrame = this.clock.frame(step);
      } else {
        s.cancelFrame = null;
        el.classList.add('is-done');
      }
    };
    s.cancelFrame = this.clock.frame(step);
  }
}
