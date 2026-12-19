/**
 * 비주얼 노벨 대화창.
 *
 * - 이름표(화자 색) + 본문 타자 효과(글자당 약 28ms) + 진행 표시(▼) + 건너뛰기 버튼.
 * - 진행: 대화창 클릭 / 진행 키 — 타자 중이면 전체 표시, 아니면 다음 줄.
 *   기본 진행 키는 UI 공용 키(Space / Enter / NumpadEnter)뿐이다. 게임 동작 키(데이터의 상호작용·공격 키)는
 *   씬이 advanceCodes 로 넘긴다 (HubScene: UI 공용 키 + meta.rules.defaultKeys.interact·attack).
 * - 건너뛰기: 버튼 / Escape (skippable 일 때만).
 * - 재생 중에는 window keydown 을 capture 단계에서 가로채 전파를 막는다
 *   (씬 입력은 window bubble 단계 리스너이므로 대화 키가 게임 조작으로 새지 않는다).
 *   keyup 은 막지 않는다 — 대화 시작 전에 누르고 있던 이동 키가 "눌린 채"로 남지 않게.
 */
import { UiClock } from './UiClock';
import type { DialogueLine } from '../types/gameData';
import type { DialoguePlayOptions, SpeakerInfo } from './uiTypes';
import { button, h, keyCap, setStyle } from './dom';
import { UI_TEXT, formatText } from './strings';

export type DialogueResult = 'completed' | 'skipped';

export interface DialogueBoxOptions {
  /** 진행 키 (KeyboardEvent.code). 기본: DIALOGUE_DEFAULT_ADVANCE_CODES (Space, Enter, NumpadEnter) */
  advanceCodes?: readonly string[];
  /** 건너뛰기 키. 기본: Escape */
  skipCodes?: readonly string[];
  /** 글자당 표시 간격(ms). 기본 28 */
  charIntervalMs?: number;
}

/** 기본 진행 키 — UI 공용 키만 (게임 동작 키는 씬이 데이터에서 만들어 넘긴다) */
export const DIALOGUE_DEFAULT_ADVANCE_CODES: readonly string[] = Object.freeze(['Space', 'Enter', 'NumpadEnter']);
const DEFAULT_SKIP_CODES: readonly string[] = ['Escape'];
const DEFAULT_CHAR_INTERVAL_MS = 28;

/** 문장부호 뒤 잠깐 멈춤 (글자 간격의 배수) — 연출용 */
const PAUSE_AFTER: Readonly<Record<string, number>> = {
  '…': 6,
  '.': 5,
  '!': 5,
  '?': 5,
  ',': 3,
  '~': 2,
};

interface Session {
  readonly lines: readonly DialogueLine[];
  readonly opts: DialoguePlayOptions;
  readonly resolve: (result: DialogueResult) => void;
  index: number;
  chars: string[];
  revealTimes: number[];
  revealed: number;
  startTime: number;
  typing: boolean;
  cancelFrame: (() => void) | null;
}

export class DialogueBox {
  private readonly root: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly shownEl: HTMLElement;
  private readonly restEl: HTMLElement;
  private readonly counterEl: HTMLElement;
  private readonly skipBtn: HTMLButtonElement;
  private readonly advanceCodes: ReadonlySet<string>;
  private readonly skipCodes: ReadonlySet<string>;
  private readonly charIntervalMs: number;
  private session: Session | null = null;
  private readonly clock = new UiClock();
  private destroyed = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const s = this.session;
    if (!s) return;
    if (!this.root.isConnected) {
      // 화면이 destroy 없이 제거된 경우: 전역 리스너를 남기지 않도록 정리
      this.finish('skipped');
      return;
    }
    // 브라우저 단축키(새로고침·개발자 도구 등)는 건드리지 않는다
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const isAdvance = this.advanceCodes.has(event.code);
    const isSkip = this.skipCodes.has(event.code);
    event.stopImmediatePropagation();
    if (isAdvance || isSkip) event.preventDefault();
    if (event.repeat || this.clock.paused) return;
    if (isSkip) {
      if (s.opts.skippable) this.finish('skipped');
      return;
    }
    if (isAdvance) this.advance();
  };

  private readonly onPanelClick = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    this.advance();
  };

  private readonly tick = (now: number): void => {
    const s = this.session;
    if (!s) return;
    s.cancelFrame = null;
    if (!s.typing) return;
    const elapsed = now - s.startTime;
    let count = s.revealed;
    while (count < s.chars.length && (s.revealTimes[count] ?? 0) <= elapsed) count += 1;
    if (count !== s.revealed) {
      s.revealed = count;
      this.renderText(s);
    }
    if (count >= s.chars.length) {
      this.endTyping(s);
      return;
    }
    s.cancelFrame = this.clock.frame(this.tick);
  };

  constructor(
    parent: HTMLElement,
    private readonly resolveSpeaker: (speakerId: string) => SpeakerInfo,
    opts: DialogueBoxOptions = {},
  ) {
    this.advanceCodes = new Set(opts.advanceCodes ?? DIALOGUE_DEFAULT_ADVANCE_CODES);
    this.skipCodes = new Set(opts.skipCodes ?? DEFAULT_SKIP_CODES);
    this.charIntervalMs = Math.max(1, opts.charIntervalMs ?? DEFAULT_CHAR_INTERVAL_MS);

    this.nameEl = h('div', { className: 'ss-dialogue__name' });
    this.shownEl = h('span', { className: 'ss-dialogue__shown' });
    this.restEl = h('span', { className: 'ss-dialogue__rest', attrs: { 'aria-hidden': 'true' } });
    this.counterEl = h('span', { className: 'ss-dialogue__count' });
    this.skipBtn = button(
      [h('span', { text: UI_TEXT.dialogueSkip }), keyCap(UI_TEXT.dialogueSkipKey, 'ss-key--small')],
      () => this.skip(),
      { className: 'ss-btn--small ss-dialogue__skip' },
    );

    this.panel = h('div', { className: 'ss-dialogue__panel ss-px', attrs: { role: 'dialog' } }, [
      this.nameEl,
      h('div', { className: 'ss-dialogue__text' }, [this.shownEl, this.restEl]),
      h('div', { className: 'ss-dialogue__foot' }, [
        this.counterEl,
        h('span', { className: 'ss-dialogue__next', text: UI_TEXT.dialogueNext, attrs: { 'aria-hidden': 'true' } }),
      ]),
      this.skipBtn,
    ]);
    this.panel.addEventListener('click', this.onPanelClick);

    this.root = h('div', { className: 'ss-dialogue' }, [this.panel]);
    parent.appendChild(this.root);
  }

  /** 대사를 순서대로 재생한다. 이전 재생이 있으면 'skipped' 로 정리한 뒤 시작한다. */
  play(lines: DialogueLine[], opts: DialoguePlayOptions): Promise<DialogueResult> {
    this.finish('skipped');
    if (this.destroyed || lines.length === 0) return Promise.resolve<DialogueResult>('completed');
    return new Promise<DialogueResult>((resolve) => {
      const session: Session = {
        lines: lines.slice(),
        opts,
        resolve,
        index: -1,
        chars: [],
        revealTimes: [],
        revealed: 0,
        startTime: 0,
        typing: false,
        cancelFrame: null,
      };
      this.session = session;
      this.skipBtn.hidden = !opts.skippable;
      this.root.classList.add('is-active');
      window.addEventListener('keydown', this.onKeyDown, true);
      // 첫 줄의 onLine 은 마이크로태스크로 미뤄, 직전 재생의 종료 처리(then)가 먼저 실행되게 한다
      this.showLine(session, 0, true);
    });
  }

  get active(): boolean {
    return this.session !== null;
  }

  /** 타자 중이면 전체 표시, 아니면 다음 줄(마지막이면 완료) */
  advance(): void {
    const s = this.session;
    if (!s || s.index < 0 || this.clock.paused) return;
    if (s.typing) {
      this.endTyping(s);
      return;
    }
    if (s.index + 1 < s.lines.length) {
      this.showLine(s, s.index + 1, false);
    } else {
      this.finish('completed');
    }
  }

  /** 건너뛰기 (skippable 일 때만) */
  skip(): void {
    const s = this.session;
    if (!this.clock.paused && s && s.opts.skippable) this.finish('skipped');
  }

  /** skippable 여부와 무관하게 즉시 종료 ('skipped') — 화면 전환 등 강제 정리용 */
  cancel(): void {
    this.finish('skipped');
  }

  /** 타자 효과와 진행·건너뛰기 입력을 멈춘다. 강제 종료는 정지 중에도 가능하다. */
  setPaused(paused: boolean): void {
    if (!this.destroyed) this.clock.setPaused(paused, this.root);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.finish('skipped');
    this.destroyed = true;
    this.panel.removeEventListener('click', this.onPanelClick);
    this.root.remove();
  }

  // -------------------------------------------------------------------------

  private showLine(s: Session, index: number, deferOnLine: boolean): void {
    const line = s.lines[index];
    if (!line) {
      this.finish('completed');
      return;
    }
    s.index = index;
    const speaker = this.speakerFor(line.speakerId);
    this.nameEl.textContent = speaker.name;
    this.nameEl.hidden = speaker.name === '';
    setStyle(this.root, '--speaker', speaker.color);

    s.cancelFrame?.();
    s.cancelFrame = null;
    s.chars = Array.from(line.text);
    s.revealTimes = this.computeRevealTimes(s.chars);
    s.revealed = s.chars.length > 0 ? 1 : 0;
    s.startTime = this.clock.now();
    s.typing = s.revealed < s.chars.length;
    this.renderText(s);
    this.counterEl.textContent = formatText(UI_TEXT.dialogueCounter, { index: index + 1, count: s.lines.length });
    this.root.classList.toggle('is-typing', s.typing);
    this.root.classList.toggle('is-last', index === s.lines.length - 1);
    if (s.typing) s.cancelFrame = this.clock.frame(this.tick);

    const onLine = s.opts.onLine;
    if (onLine) {
      if (deferOnLine) {
        queueMicrotask(() => {
          if (this.session === s && s.index === index) onLine(line, index);
        });
      } else {
        onLine(line, index);
      }
    }
  }

  private computeRevealTimes(chars: readonly string[]): number[] {
    const times: number[] = [];
    let t = 0;
    for (let i = 0; i < chars.length; i += 1) {
      times.push(t);
      const ch = chars[i] ?? '';
      const next = chars[i + 1] ?? '';
      // 같은 문장부호가 이어지면(예: '...') 마지막에서만 멈춘다
      const pause = PAUSE_AFTER[ch] !== undefined && next !== ch ? (PAUSE_AFTER[ch] ?? 1) : 1;
      t += this.charIntervalMs * pause;
    }
    return times;
  }

  private renderText(s: Session): void {
    this.shownEl.textContent = s.chars.slice(0, s.revealed).join('');
    this.restEl.textContent = s.chars.slice(s.revealed).join('');
  }

  private endTyping(s: Session): void {
    s.cancelFrame?.();
    s.cancelFrame = null;
    s.typing = false;
    s.revealed = s.chars.length;
    this.renderText(s);
    this.root.classList.remove('is-typing');
  }

  private finish(result: DialogueResult): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.cancelFrame?.();
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.root.classList.remove('is-active', 'is-typing', 'is-last');
    this.shownEl.textContent = '';
    this.restEl.textContent = '';
    s.resolve(result);
  }

  private speakerFor(speakerId: string): SpeakerInfo {
    try {
      return this.resolveSpeaker(speakerId);
    } catch (err) {
      console.warn(`[ui] 화자 정보를 찾지 못했습니다: ${speakerId}`, err);
      return { id: speakerId, name: speakerId, color: 'var(--ss-ink)', portraitUrl: null };
    }
  }
}
