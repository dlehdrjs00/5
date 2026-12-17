/**
 * LD 포트레이트 프레임 (3:4).
 *
 * - 이미지 영역은 정확히 width × width·4/3 (허브 기본 384×512 = 192×256 의 2배)이며,
 *   픽셀 테두리는 영역 바깥으로 그려 이미지 배율이 정수로 유지되게 한다.
 * - <img> 는 image-rendering: pixelated + object-fit: contain.
 * - 상태 배지(출격 준비/찻집 지킴이/선택 대기), 이름표, 말하는 중 강조(setSpeaking)를 제공한다.
 */
import type { HubCharacterStatus } from './uiTypes';
import { h, setStyle } from './dom';

export interface PortraitFrameOptions {
  characterId: string;
  name: string;
  /** 테두리·이름표 강조색 (palette.accent) */
  accent: string;
  /** 비어 있으면 이름 첫 글자 대체 표시 */
  portraitUrl: string;
  side: 'left' | 'right';
  /** 이미지 영역 가로(px). 세로는 3:4 로 계산. 기본 384 */
  width?: number;
  /** 작은 프레임: 이름표 숨김, 얇은 장식 */
  compact?: boolean;
}

const DEFAULT_WIDTH = 384;

export class PortraitFrame {
  readonly el: HTMLElement;
  /** 프레임 안쪽 장식/태그를 붙이는 레이어 (이미지 위, 배지 아래) */
  readonly overlay: HTMLElement;

  private readonly frame: HTMLElement;
  private readonly img: HTMLImageElement;
  private readonly fallback: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly nameTextEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly clickHandlers: Array<() => void> = [];
  private clickable = true;
  private currentUrl = '';
  private currentName = '';

  private readonly onFrameClick = (event: MouseEvent): void => {
    if (!this.clickable || this.clickHandlers.length === 0) return;
    event.stopPropagation();
    for (const cb of this.clickHandlers) cb();
  };

  constructor(parent: HTMLElement, opts: PortraitFrameOptions) {
    const width = Math.max(16, Math.round(opts.width ?? DEFAULT_WIDTH));
    const height = Math.round((width * 4) / 3);

    this.img = h('img', {
      className: 'ss-portrait__img',
      attrs: { alt: opts.name, draggable: 'false', decoding: 'async' },
    });
    this.img.addEventListener('error', () => this.showFallback(true));
    this.img.addEventListener('load', () => this.showFallback(false));

    this.fallback = h('div', { className: 'ss-portrait__fallback', attrs: { 'aria-hidden': 'true' } });
    this.overlay = h('div', { className: 'ss-portrait__overlay' });
    this.frame = h('div', { className: 'ss-portrait__frame' }, [
      h('div', { className: 'ss-portrait__backdrop' }),
      this.fallback,
      this.img,
      this.overlay,
      h('div', { className: 'ss-portrait__shine' }),
    ]);
    this.statusEl = h('div', { className: 'ss-portrait__status' });
    this.statusEl.hidden = true;
    this.nameTextEl = h('span', { className: 'ss-portrait__name-text' });
    this.subtitleEl = h('span', { className: 'ss-portrait__name-sub' });
    this.subtitleEl.hidden = true;
    this.nameEl = h('div', { className: 'ss-portrait__name' }, [this.nameTextEl, this.subtitleEl]);

    this.el = h(
      'div',
      {
        className: [
          'ss-portrait',
          `ss-portrait--${opts.side}`,
          opts.compact === true || width < 160 ? 'ss-portrait--compact' : '',
        ]
          .filter((c) => c !== '')
          .join(' '),
        dataset: { character: opts.characterId, speaking: 'none' },
        style: { '--pw': `${width}px`, '--ph': `${height}px` },
      },
      [this.frame, this.statusEl, this.nameEl],
    );
    this.frame.addEventListener('click', this.onFrameClick);

    this.setAccent(opts.accent);
    this.setName(opts.name);
    this.setPortraitUrl(opts.portraitUrl);
    parent.appendChild(this.el);
  }

  /** 상태 배지 표시 */
  setStatus(status: HubCharacterStatus, label: string): void {
    this.el.dataset.status = status;
    this.statusEl.dataset.status = status;
    if (this.statusEl.textContent !== label) this.statusEl.textContent = label;
    this.statusEl.hidden = label === '';
  }

  /** 상태 배지 숨김 */
  clearStatus(): void {
    delete this.el.dataset.status;
    this.statusEl.hidden = true;
  }

  /** true = 말하는 중(밝게 + 살짝 확대), false = 듣는 중(어둡게), null = 보통 */
  setSpeaking(speaking: boolean | null): void {
    const value = speaking === null ? 'none' : speaking ? 'true' : 'false';
    if (this.el.dataset.speaking !== value) this.el.dataset.speaking = value;
  }

  onClick(cb: () => void): void {
    this.clickHandlers.push(cb);
    this.el.classList.toggle('is-clickable', this.clickable);
  }

  /** 클릭 가능 여부 (대화 중 등) */
  setClickable(clickable: boolean): void {
    this.clickable = clickable;
    this.el.classList.toggle('is-clickable', clickable && this.clickHandlers.length > 0);
  }

  setPortraitUrl(url: string | null): void {
    const next = url ?? '';
    if (next === this.currentUrl) return;
    this.currentUrl = next;
    if (next === '') {
      this.img.removeAttribute('src');
      this.showFallback(true);
      return;
    }
    this.showFallback(false);
    this.img.src = next;
  }

  setName(name: string): void {
    if (name === this.currentName) return;
    this.currentName = name;
    this.nameTextEl.textContent = name;
    this.nameEl.hidden = name === '';
    this.img.alt = name;
    this.fallback.textContent = Array.from(name.trim())[0] ?? '?';
  }

  /** 이름표 아래 작은 글씨 (예: 영문 이름). 빈 문자열이면 숨김 */
  setSubtitle(text: string): void {
    if (this.subtitleEl.textContent !== text) this.subtitleEl.textContent = text;
    this.subtitleEl.hidden = text === '';
  }

  setAccent(accent: string): void {
    setStyle(this.el, '--accent', accent);
  }

  /** 툴팁 문구 */
  setHint(text: string): void {
    this.frame.title = text;
  }

  destroy(): void {
    this.frame.removeEventListener('click', this.onFrameClick);
    this.clickHandlers.length = 0;
    this.el.remove();
  }

  private showFallback(show: boolean): void {
    this.el.classList.toggle('is-fallback', show);
  }
}
