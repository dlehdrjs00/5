/**
 * LD 포트레이트 프레임 (3:4).
 *
 * - 이미지 영역(프레임)은 정확히 width × width·4/3 디자인 px 이다 (허브 기본 384×512 = 192×256 원본의 디자인 2배).
 *   픽셀 테두리는 영역 바깥으로 그려 프레임 안쪽 크기를 건드리지 않는다.
 * - 화면 배율: #ui-layer 는 캔버스(Scale.FIT)와 같은 연속 배율로 커지므로, 디자인 2배라도 화면에서는
 *   1280×720 과 그 정수배 창에서만 기기 픽셀 정수배다. 그래서 확대 표시(맞춤 배율 2 이상, 허브 LD)는
 *   원본 1텍셀 = 기기 픽셀 k 개 (k = floor(맞춤 배율 × UI 배율 × devicePixelRatio))로 그려 텍셀 폭을 고르게 하고,
 *   프레임 가운데에 두되 왼쪽 위 모서리를 기기 픽셀 경계에 맞춘다(경계가 픽셀 중심에 걸려 한 줄씩 밀리는 것 방지).
 *   남는 여백은 프레임 배경(.ss-portrait__backdrop)이 채운다. 말하는 중 들어 올림(--portrait-lift)도 기기 픽셀
 *   정수로 맞춰, 들어 올린 상태에서도 격자가 어긋나지 않는다.
 *   UIRoot.onLayerChange(창 크기·레이어 위치·devicePixelRatio 변경)와 transitionend 때 다시 맞춘다.
 * - <img> 는 image-rendering: pixelated (CSS). 1배·축소 표시(결과 192, HUD 96)는 기본값('auto')에서 예전처럼
 *   프레임을 꽉 채운다(object-fit: contain). 정수로 내리면 1920×1080 등에서 1배로 떨어져 2/3 크기가 되는 손해가
 *   커서다. HUD 축소의 부드러운 보간은 HUD 블록 CSS 가 맡는다. pixelScale 옵션으로 방식을 정할 수 있다.
 * - 상태 배지(출격 준비/찻집 지킴이/선택 대기), 이름표, 말하는 중 강조(setSpeaking)를 제공한다.
 */
import type { HubCharacterStatus } from './uiTypes';
import { h, setStyle } from './dom';
import { UIRoot, type UiScaleInfo } from './UIRoot';

/**
 * 이미지 배율 방식.
 * - 'integer': 기기 픽셀 기준 정수 배율로 그리고 프레임 가운데 정렬 (기기 픽셀 1배도 안 들어가면 'fill' 로 물러난다)
 * - 'fill': 프레임을 꽉 채운다 (연속 배율, object-fit: contain)
 * - 'auto': 맞춤 배율(프레임 ÷ 원본)이 PORTRAIT_PIXEL_SCALE.autoIntegerMinFit 이상이면 'integer', 아니면 'fill'
 */
export type PortraitPixelScale = 'auto' | 'integer' | 'fill';

/** 포트레이트 배율 계산 상수 (UI 표시 보조값) */
export const PORTRAIT_PIXEL_SCALE = {
  /** 'auto' 에서 정수 배율을 쓰는 최소 맞춤 배율. 허브 LD(2배)는 정수, 결과(1배)·HUD(0.5배)는 꽉 채움 */
  autoIntegerMinFit: 2,
  /** floor 직전 부동소수 오차 허용치 (2.4 × 1.25 = 2.9999… 같은 경우) */
  epsilon: 1e-6,
  /** 말하는 중 들어 올림 (디자인 px). ui.css 의 var(--portrait-lift, 4px) 기본값과 같아야 한다 */
  speakingLiftPx: 4,
} as const;

/** 프레임 안 이미지 배치 결과 (디자인 px, 프레임 왼쪽 위 기준) */
export interface PortraitFit {
  mode: 'integer' | 'fill';
  /** 원본 1텍셀이 차지하는 기기 픽셀 수 ('integer' 면 정수 k) */
  devicePxPerTexel: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 프레임 안 이미지 크기·위치를 계산한다 (순수 함수, 프레임 가운데 정렬).
 * 'integer' 면 원본 1텍셀 = 기기 픽셀 k 개, k = floor(맞춤 배율 × scale × devicePixelRatio) 이고
 * 디자인 px 크기는 원본 × k ÷ (scale × devicePixelRatio) 이다.
 */
export function computePortraitFit(
  frameWidth: number,
  frameHeight: number,
  naturalWidth: number,
  naturalHeight: number,
  screen: UiScaleInfo,
  policy: PortraitPixelScale = 'auto',
): PortraitFit {
  const valid = [frameWidth, frameHeight, naturalWidth, naturalHeight, screen.scale, screen.devicePixelRatio].every(
    (v) => Number.isFinite(v) && v > 0,
  );
  if (!valid) return { mode: 'fill', devicePxPerTexel: 0, x: 0, y: 0, width: frameWidth, height: frameHeight };

  const fit = Math.min(frameWidth / naturalWidth, frameHeight / naturalHeight);
  const deviceScale = screen.scale * screen.devicePixelRatio;
  const place = (mode: PortraitFit['mode'], texel: number, devicePxPerTexel: number): PortraitFit => {
    const width = naturalWidth * texel;
    const height = naturalHeight * texel;
    return { mode, devicePxPerTexel, x: (frameWidth - width) / 2, y: (frameHeight - height) / 2, width, height };
  };

  const { autoIntegerMinFit, epsilon } = PORTRAIT_PIXEL_SCALE;
  const wantInteger = policy === 'integer' || (policy === 'auto' && fit >= autoIntegerMinFit - epsilon);
  const k = Math.floor(fit * deviceScale + epsilon);
  if (!wantInteger || k < 1) return place('fill', fit, fit * deviceScale);
  return place('integer', k / deviceScale, k);
}

/**
 * 'integer' 배치의 왼쪽 위 모서리를 기기 픽셀 경계로 옮긴다 (순수 함수).
 * frameDeviceX/Y 는 프레임 왼쪽 위의 화면 위치(기기 픽셀, 소수 가능)다. 'fill' 은 그대로 돌려준다.
 */
export function snapPortraitFit(
  fit: PortraitFit,
  frameDeviceX: number,
  frameDeviceY: number,
  screen: UiScaleInfo,
): PortraitFit {
  const unit = screen.scale * screen.devicePixelRatio;
  if (fit.mode !== 'integer' || !Number.isFinite(frameDeviceX) || !Number.isFinite(frameDeviceY) || !(unit > 0)) {
    return fit;
  }
  const snap = (frameDevice: number, offset: number): number =>
    (Math.round(frameDevice + offset * unit) - frameDevice) / unit;
  return { ...fit, x: snap(frameDeviceX, fit.x), y: snap(frameDeviceY, fit.y) };
}

/** 디자인 px 길이를 기기 픽셀 정수(최소 1)에 맞춘 디자인 px 길이 (순수 함수) */
export function snapDesignLength(designPx: number, screen: UiScaleInfo): number {
  const unit = screen.scale * screen.devicePixelRatio;
  if (!(unit > 0) || !Number.isFinite(designPx)) return designPx;
  return Math.max(1, Math.round(designPx * unit)) / unit;
}

/** UIRoot 가 없을 때(단독 사용) 쓰는 배율: 레이어 변환이 없으므로 1 */
function currentScaleInfo(): UiScaleInfo {
  const root = UIRoot.tryGet();
  if (root) return root.scaleInfo;
  const ratio = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  return { scale: 1, devicePixelRatio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1 };
}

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
  /** 이미지 배율 방식. 기본 'auto' (확대 표시만 기기 픽셀 정수 배율) */
  pixelScale?: PortraitPixelScale;
}

const DEFAULT_WIDTH = 384;
const LIFT_VAR = '--portrait-lift';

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
  private readonly frameWidth: number;
  private readonly frameHeight: number;
  private readonly pixelScale: PortraitPixelScale;
  private readonly unsubscribeLayer: (() => void) | null;
  /** 마지막으로 적용한 배치 (이미지가 없으면 null) */
  private appliedFit: PortraitFit | null = null;
  /** 마지막으로 쓴 스타일 (같으면 다시 쓰지 않는다) */
  private appliedFitKey = '';
  /** 아직 문서에 붙기 전이라 위치를 못 잰 경우 다음 프레임 재시도 */
  private refitFrame = 0;

  private readonly onFrameClick = (event: MouseEvent): void => {
    if (!this.clickable || this.clickHandlers.length === 0) return;
    event.stopPropagation();
    for (const cb of this.clickHandlers) cb();
  };

  private readonly onImageLoad = (): void => {
    this.showFallback(false);
    this.applyFit();
  };

  private readonly onImageError = (): void => {
    this.showFallback(true);
    this.applyFit();
  };

  /** 들어 올림 전환이 끝나면 최종 위치 기준으로 기기 픽셀 정렬을 다시 확인한다 */
  private readonly onTransitionEnd = (event: TransitionEvent): void => {
    if (event.target === this.el && event.propertyName === 'transform') this.applyFit();
  };

  constructor(parent: HTMLElement, opts: PortraitFrameOptions) {
    const width = Math.max(16, Math.round(opts.width ?? DEFAULT_WIDTH));
    const height = Math.round((width * 4) / 3);
    this.frameWidth = width;
    this.frameHeight = height;
    this.pixelScale = opts.pixelScale ?? 'auto';

    this.img = h('img', {
      className: 'ss-portrait__img',
      attrs: { alt: opts.name, draggable: 'false', decoding: 'async' },
    });
    this.img.addEventListener('error', this.onImageError);
    this.img.addEventListener('load', this.onImageLoad);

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
    this.el.addEventListener('transitionend', this.onTransitionEnd);
    this.unsubscribeLayer = UIRoot.tryGet()?.onLayerChange(() => this.applyFit()) ?? null;

    this.setAccent(opts.accent);
    this.setName(opts.name);
    this.setPortraitUrl(opts.portraitUrl);
    parent.appendChild(this.el);
  }

  /** 마지막으로 적용한 이미지 배치 (디자인 px, 프레임 기준). 이미지가 없으면 null. 테스트·디버그용 */
  get fit(): PortraitFit | null {
    return this.appliedFit;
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

  /** true = 말하는 중(밝게 + 살짝 들어 올림), false = 듣는 중(어둡게), null = 보통 */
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
      this.applyFit();
      return;
    }
    this.showFallback(false);
    this.img.src = next;
    // 이미 받아 둔 이미지는 load 이벤트 전에 complete 일 수 있다 (아니면 load 에서 맞춘다)
    if (this.img.complete) this.applyFit();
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
    this.el.removeEventListener('transitionend', this.onTransitionEnd);
    this.img.removeEventListener('load', this.onImageLoad);
    this.img.removeEventListener('error', this.onImageError);
    this.unsubscribeLayer?.();
    if (this.refitFrame) cancelAnimationFrame(this.refitFrame);
    this.refitFrame = 0;
    this.clickHandlers.length = 0;
    this.el.remove();
  }

  private showFallback(show: boolean): void {
    this.el.classList.toggle('is-fallback', show);
  }

  /** 지금 화면 배율로 프레임 가운데 배치를 계산한다 (이미지가 없으면 null) */
  private centeredFit(screen: UiScaleInfo): PortraitFit | null {
    const naturalWidth = this.img.naturalWidth;
    const naturalHeight = this.img.naturalHeight;
    if (this.currentUrl === '' || naturalWidth <= 0 || naturalHeight <= 0) return null;
    return computePortraitFit(this.frameWidth, this.frameHeight, naturalWidth, naturalHeight, screen, this.pixelScale);
  }

  /** 'integer' 배치를 프레임의 실제 화면 위치에 맞춰 기기 픽셀 경계로 옮긴다 */
  private snapToScreen(fit: PortraitFit, screen: UiScaleInfo): PortraitFit {
    if (fit.mode !== 'integer') return fit;
    const rect = this.frame.getBoundingClientRect();
    if (!this.el.isConnected || rect.width <= 0 || rect.height <= 0) {
      // 아직 화면에 없으면 가운데 정렬만 해 두고 다음 프레임에 위치를 재서 맞춘다
      this.scheduleRefit();
      return fit;
    }
    return snapPortraitFit(fit, rect.left * screen.devicePixelRatio, rect.top * screen.devicePixelRatio, screen);
  }

  private scheduleRefit(): void {
    if (this.refitFrame || typeof requestAnimationFrame !== 'function') return;
    this.refitFrame = requestAnimationFrame(() => {
      this.refitFrame = 0;
      if (this.el.isConnected) this.applyFit();
    });
  }

  /**
   * 이미지 배치를 적용한다. 'integer' 면 인라인 left/top/width/height 로 기기 픽셀 정수 배율 상자를 주고
   * 들어 올림(--portrait-lift)도 기기 픽셀 정수로 맞춘다. 'fill' 이면 인라인 값을 지워
   * CSS 기본(inset 0 + object-fit: contain, 들어 올림 4px)으로 되돌린다.
   * data-pixel-scale 에 현재 방식, data-device-px 에 텍셀당 기기 픽셀 수를 남긴다.
   */
  private applyFit(): void {
    const screen = currentScaleInfo();
    const centered = this.centeredFit(screen);
    // 들어 올림을 먼저 정한 뒤 위치를 잰다 (말하는 중이면 들어 올린 만큼 프레임 위치가 바뀐다)
    const lift =
      centered?.mode === 'integer' ? `${snapDesignLength(PORTRAIT_PIXEL_SCALE.speakingLiftPx, screen)}px` : '';
    if (this.el.style.getPropertyValue(LIFT_VAR) !== lift) setStyle(this.el, LIFT_VAR, lift === '' ? null : lift);
    const fit = centered === null ? null : this.snapToScreen(centered, screen);
    this.appliedFit = fit;

    const key =
      fit === null ? 'none' : `${fit.mode}|${fit.devicePxPerTexel}|${fit.x}|${fit.y}|${fit.width}|${fit.height}`;
    if (key === this.appliedFitKey) return;
    this.appliedFitKey = key;
    const img = this.img;
    if (fit === null || fit.mode === 'fill') {
      for (const prop of ['left', 'top', 'width', 'height'] as const) setStyle(img, prop, null);
      if (fit === null) {
        delete img.dataset.pixelScale;
        delete img.dataset.devicePx;
      } else {
        img.dataset.pixelScale = 'fill';
        img.dataset.devicePx = String(Math.round(fit.devicePxPerTexel * 1000) / 1000);
      }
      return;
    }
    setStyle(img, 'left', `${fit.x}px`);
    setStyle(img, 'top', `${fit.y}px`);
    setStyle(img, 'width', `${fit.width}px`);
    setStyle(img, 'height', `${fit.height}px`);
    img.dataset.pixelScale = 'integer';
    img.dataset.devicePx = String(fit.devicePxPerTexel);
  }
}
