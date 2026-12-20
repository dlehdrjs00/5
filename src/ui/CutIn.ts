/**
 * 궁극기 컷인 — 월드 영역을 가로지르는 띠 + 포트레이트 + 캐릭터명·한마디 + 궁극기명.
 *
 * - durationMs(meta.rules.run.skillCutInMs) 안에 등장 20% / 유지 60% / 퇴장 20%.
 * - cutInPausesGame: false → 클릭을 가로채지 않고(pointer-events: none) 게임 진행을 막지 않는다.
 * - 연달아 호출되면 이전 컷인을 즉시 치우고 새로 시작한다.
 */
import { UiClock } from './UiClock';
import type { CutInInfo } from './uiTypes';
import { h } from './dom';
import { UI_TEXT } from './strings';

/** 애니메이션 종료 후 요소를 치우기까지의 여유(ms) */
const CLEANUP_SLACK_MS = 40;

export class UltimateCutIn {
  private readonly root: HTMLElement;
  private current: { el: HTMLElement; cancelTimer: () => void } | null = null;
  private readonly clock = new UiClock();
  private destroyed = false;

  constructor(parent: HTMLElement) {
    this.root = h('div', { className: 'ss-cutin-layer', attrs: { 'aria-hidden': 'true' } });
    parent.appendChild(this.root);
  }

  play(info: CutInInfo): void {
    if (this.destroyed) return;
    this.stop();
    const duration = Math.max(0, Math.round(info.durationMs));
    if (duration <= 0) return;

    const face = h('div', { className: 'ss-cutin__face' });
    if (info.portraitUrl) {
      face.appendChild(
        h('img', { className: 'ss-cutin__img', attrs: { src: info.portraitUrl, alt: '', draggable: 'false' } }),
      );
    } else {
      face.classList.add('is-empty');
      face.textContent = Array.from(info.characterName.trim())[0] ?? '';
    }

    const el = h(
      'div',
      { className: 'ss-cutin', style: { '--cut-color': info.color, '--cut-ms': `${duration}ms` } },
      [
        h('div', { className: 'ss-cutin__band' }),
        h('div', { className: 'ss-cutin__streaks' }),
        h('div', { className: 'ss-cutin__content' }, [
          face,
          h('div', { className: 'ss-cutin__text' }, [
            h('div', { className: 'ss-cutin__who' }, [
              h('span', { className: 'ss-cutin__tag', text: UI_TEXT.cutInTag }),
              h('span', { className: 'ss-cutin__name', text: info.characterName }),
              h('span', { className: 'ss-cutin__line', text: info.line }),
            ]),
            h('div', { className: 'ss-cutin__skill', text: info.ultimateName }),
          ]),
        ]),
      ],
    );
    this.root.appendChild(el);
    const cancelTimer = this.clock.after(duration + CLEANUP_SLACK_MS, () => {
      if (this.current && this.current.el === el) this.stop();
    });
    this.current = { el, cancelTimer };
  }

  /** 재생 중인 컷인을 즉시 치운다 */
  stop(): void {
    if (!this.current) return;
    this.current.cancelTimer();
    this.current.el.remove();
    this.current = null;
  }

  get playing(): boolean {
    return this.current !== null;
  }

  /** 컷인의 재생과 정리 예약을 함께 멈춘다. */
  setPaused(paused: boolean): void {
    if (!this.destroyed) this.clock.setPaused(paused, this.root);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.stop();
    this.destroyed = true;
    this.root.remove();
  }
}
