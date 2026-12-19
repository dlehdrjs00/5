/**
 * 화면 좌표 레이어 — #screen-layer(크기 조정 없음, CSS px)와 뷰포트·안전 영역 측정.
 *
 * - #ui-layer(설계 좌표 1280×720, transform 으로 축소)와 달리 이 레이어는 뷰포트 그대로의 CSS px 다.
 *   가상 조작부·가운데 안내·일시정지/회전 안내처럼 손가락 크기(44 CSS px 이상)를 지켜야 하는 것을 여기에 둔다.
 *   #ui-layer 뒤 형제라 레이어 전체가 #ui-layer(토스트·결과 화면 포함) 위에 놓인다.
 * - 뷰포트 크기는 #app 의 사각형, 네 방향 안전 영역(safe-area-inset)은 --ss-safe-* 변수(index.html, env() 를 담는다)를
 *   padding 으로 준 측정용 요소의 계산값으로 잰다. 코드에서 env() 를 직접 읽지 않으므로, 자동 검증이 변수를 바꿔
 *   노치·하단 바를 흉내 낼 수 있다.
 * - 다시 재는 계기: window resize·orientationchange, visualViewport resize·scroll, screen.orientation change,
 *   (orientation: portrait) 미디어 변화, 측정용 요소·#app 의 크기 변화(ResizeObserver — 이벤트 없이 안전 영역만 바뀌는 경우).
 *   계기마다 바로 한 번, 다음 프레임에 한 번 더 잰다(브라우저가 크기를 늦게 반영하는 경우).
 * - 값이 바뀌면 version 을 올리고 조작부 배치(computeTouchLayout)를 다시 계산해 onChange 로 알린다.
 *   settled = 마지막 변화 뒤 두 프레임이 지났는가 ('계속하기' 버튼처럼 배치가 끝난 뒤에만 보일 것에 쓴다).
 * - 캔버스 크기 맞춤은 Phaser ScaleManager, #ui-layer 맞춤은 UIRoot 가 맡는다(main.ts 가 이 레이어의 변화에도 둘을 다시 맞춘다).
 *
 * 위쪽 순수 함수(길이 해석·비교)는 DOM 없이 node 테스트로 확인한다.
 */
import { computeTouchLayout, type Insets, type TouchLayout, type ViewportMetrics } from '../systems/touch/touchLayout';
import './screen.css';

// ---------------------------------------------------------------------------
// 순수 함수
// ---------------------------------------------------------------------------

/** 측정값을 비교할 때의 자릿수 (0.01 CSS px) */
const METRIC_PRECISION = 100;

/** CSS 길이 계산값('44px', '0px', '')을 CSS px 숫자로. 해석할 수 없거나 음수·무한대면 0 */
export function parseCssPx(value: string | null | undefined): number {
  if (typeof value !== 'string') return 0;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 측정값 하나를 0.01 px 단위로 맞춘다 (비정상 값은 0) */
export function roundMetric(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value * METRIC_PRECISION) / METRIC_PRECISION : 0;
}

/** 계산된 padding 네 값 → 안전 영역 */
export function insetsFromPadding(padding: {
  readonly paddingTop: string;
  readonly paddingRight: string;
  readonly paddingBottom: string;
  readonly paddingLeft: string;
}): Insets {
  return {
    top: roundMetric(parseCssPx(padding.paddingTop)),
    right: roundMetric(parseCssPx(padding.paddingRight)),
    bottom: roundMetric(parseCssPx(padding.paddingBottom)),
    left: roundMetric(parseCssPx(padding.paddingLeft)),
  };
}

/** 뷰포트 크기 + 안전 영역 → ViewportMetrics (값은 0.01 px 단위, 비정상 값은 0) */
export function makeViewportMetrics(width: number, height: number, insets: Insets): ViewportMetrics {
  return {
    width: roundMetric(width),
    height: roundMetric(height),
    insets: {
      top: roundMetric(insets.top),
      right: roundMetric(insets.right),
      bottom: roundMetric(insets.bottom),
      left: roundMetric(insets.left),
    },
  };
}

export function sameViewportMetrics(a: ViewportMetrics, b: ViewportMetrics): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.insets.top === b.insets.top &&
    a.insets.right === b.insets.right &&
    a.insets.bottom === b.insets.bottom &&
    a.insets.left === b.insets.left
  );
}

// ---------------------------------------------------------------------------
// DOM 레이어 (전역 하나)
// ---------------------------------------------------------------------------

const PORTRAIT_QUERY = '(orientation: portrait)';
/** 변마다 따로 두는 안전 영역 측정용 요소 (요소마다 한 변의 padding 만 준다 — 한 변만 바뀌어도 크기 변화로 잡히게) */
const PROBE_SIDES = ['top', 'right', 'bottom', 'left'] as const;
type ProbeSide = (typeof PROBE_SIDES)[number];

export type ScreenLayoutListener = (layout: TouchLayout) => void;

export class ScreenLayer {
  private static instance: ScreenLayer | null = null;

  /** 레이어를 초기화한다(el = #screen-layer). 이미 있으면 이전 인스턴스를 정리하고 새로 만든다 */
  static init(app: HTMLElement, el: HTMLElement): ScreenLayer {
    ScreenLayer.instance?.destroy();
    const layer = new ScreenLayer(app, el);
    ScreenLayer.instance = layer;
    return layer;
  }

  static tryGet(): ScreenLayer | null {
    return ScreenLayer.instance;
  }

  static get(): ScreenLayer {
    if (!ScreenLayer.instance) throw new Error('[ui] ScreenLayer.init(app, el) 이 먼저 호출되어야 합니다.');
    return ScreenLayer.instance;
  }

  readonly el: HTMLElement;

  /** 배치 측정과 터치 입력이 함께 쓰는 화면 원점 (#app). */
  readonly app: HTMLElement;
  /** 안전 영역 측정용 요소 (전체 padding 한 개 + 변마다 한 개) */
  private readonly probe: HTMLElement;
  private readonly sideProbes: Record<ProbeSide, HTMLElement>;
  private metricsValue: ViewportMetrics;
  private layoutValue: TouchLayout;
  private versionValue = 1;
  private settledValue = false;
  private settleFrame = 0;
  private remeasureFrame = 0;
  private destroyed = false;
  private resizeObserver: ResizeObserver | null = null;
  private portraitQuery: MediaQueryList | null = null;
  private readonly changeListeners = new Set<ScreenLayoutListener>();
  private readonly settleListeners = new Set<() => void>();

  /** 크기·방향 변화 계기: 바로 한 번 재고, 다음 프레임에 한 번 더 잰다 */
  private readonly onViewportEvent = (): void => {
    this.remeasure();
    this.scheduleRemeasure();
  };

  /** ResizeObserver 콜백 안에서는 배치를 바꾸지 않는다(관찰 루프 경고 방지) — 다음 프레임에 잰다 */
  private readonly onObservedResize = (): void => {
    this.scheduleRemeasure();
  };

  private constructor(app: HTMLElement, el: HTMLElement) {
    this.app = app;
    this.el = el;
    el.classList.add('ss-screen-layer');

    this.probe = ScreenLayer.createProbe('ss-screen-layer__probe');
    this.probe.style.padding = 'var(--ss-safe-top) var(--ss-safe-right) var(--ss-safe-bottom) var(--ss-safe-left)';
    el.appendChild(this.probe);
    const sideProbes = {} as Record<ProbeSide, HTMLElement>;
    for (const side of PROBE_SIDES) {
      const probe = ScreenLayer.createProbe(`ss-screen-layer__probe ss-screen-layer__probe--${side}`);
      // 변의 안전 영역 값을 내용 크기(왼·오른쪽은 너비, 위·아래는 높이)로 둔다.
      // ResizeObserver 는 기본으로 내용 상자 크기 변화만 알리므로 padding 으로 두면 값이 바뀌어도 알림이 오지 않는다.
      if (side === 'left' || side === 'right') probe.style.width = `var(--ss-safe-${side})`;
      else probe.style.height = `var(--ss-safe-${side})`;
      el.appendChild(probe);
      sideProbes[side] = probe;
    }
    this.sideProbes = sideProbes;

    this.metricsValue = this.measure();
    this.layoutValue = computeTouchLayout(this.metricsValue);

    window.addEventListener('resize', this.onViewportEvent);
    window.addEventListener('orientationchange', this.onViewportEvent);
    window.visualViewport?.addEventListener('resize', this.onViewportEvent);
    window.visualViewport?.addEventListener('scroll', this.onViewportEvent);
    if (typeof screen !== 'undefined') screen.orientation?.addEventListener('change', this.onViewportEvent);
    if (typeof window.matchMedia === 'function') {
      this.portraitQuery = window.matchMedia(PORTRAIT_QUERY);
      this.portraitQuery.addEventListener('change', this.onViewportEvent);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onObservedResize);
      this.resizeObserver.observe(app);
      for (const side of PROBE_SIDES) this.resizeObserver.observe(this.sideProbes[side]);
    }
    this.scheduleSettle();
  }

  /** 지금 뷰포트 크기와 안전 영역 (CSS px) */
  get metrics(): ViewportMetrics {
    return this.metricsValue;
  }

  /** 지금 화면 좌표 조작부 배치 */
  get layout(): TouchLayout {
    return this.layoutValue;
  }

  /** 측정값이 바뀔 때마다 1씩 오른다 */
  get version(): number {
    return this.versionValue;
  }

  /** 마지막 변화 뒤 두 프레임이 지났는가 */
  get settled(): boolean {
    return this.settledValue;
  }

  /** 지금 값을 다시 잰다. 바뀌었으면 배치를 다시 계산하고 onChange 리스너에 알린다 */
  remeasure(): void {
    if (this.destroyed) return;
    const next = this.measure();
    if (sameViewportMetrics(next, this.metricsValue)) return;
    this.metricsValue = next;
    this.layoutValue = computeTouchLayout(next);
    this.versionValue += 1;
    this.settledValue = false;
    this.scheduleSettle();
    const layout = this.layoutValue;
    for (const listener of Array.from(this.changeListeners)) {
      try {
        listener(layout);
      } catch (error) {
        console.error('[ui] 화면 배치 변경 리스너 오류', error);
      }
    }
  }

  /** 측정값(배치)이 바뀔 때마다 불린다(등록 즉시 부르지 않는다). 반환값은 해제 함수 */
  onChange(cb: ScreenLayoutListener): () => void {
    this.changeListeners.add(cb);
    return () => {
      this.changeListeners.delete(cb);
    };
  }

  /** 배치가 바뀐 뒤 두 프레임이 지나 settled 가 될 때마다 불린다. 반환값은 해제 함수 */
  onSettled(cb: () => void): () => void {
    this.settleListeners.add(cb);
    return () => {
      this.settleListeners.delete(cb);
    };
  }

  /** 레이어 안에 화면 전체 크기 컨테이너를 만든다 (같은 이름의 기존 화면은 제거) */
  createScreen(name: string): HTMLElement {
    this.removeScreen(name);
    const screenEl = document.createElement('div');
    screenEl.className = 'ss-screen-layer__screen';
    screenEl.dataset.layerScreen = name;
    this.el.appendChild(screenEl);
    return screenEl;
  }

  removeScreen(name: string): void {
    for (const child of Array.from(this.el.children)) {
      if (child instanceof HTMLElement && child.dataset.layerScreen === name) child.remove();
    }
  }

  /** 리스너·관찰자를 해제하고 측정용 요소를 뗀다 (레이어 요소 자체는 index.html 소유이므로 남긴다) */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('resize', this.onViewportEvent);
    window.removeEventListener('orientationchange', this.onViewportEvent);
    window.visualViewport?.removeEventListener('resize', this.onViewportEvent);
    window.visualViewport?.removeEventListener('scroll', this.onViewportEvent);
    if (typeof screen !== 'undefined') screen.orientation?.removeEventListener('change', this.onViewportEvent);
    this.portraitQuery?.removeEventListener('change', this.onViewportEvent);
    this.portraitQuery = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.settleFrame) cancelAnimationFrame(this.settleFrame);
    if (this.remeasureFrame) cancelAnimationFrame(this.remeasureFrame);
    this.settleFrame = 0;
    this.remeasureFrame = 0;
    this.probe.remove();
    for (const side of PROBE_SIDES) this.sideProbes[side].remove();
    this.changeListeners.clear();
    this.settleListeners.clear();
    if (ScreenLayer.instance === this) ScreenLayer.instance = null;
  }

  // -------------------------------------------------------------------------

  private static createProbe(className: string): HTMLElement {
    const probe = document.createElement('div');
    probe.className = className;
    probe.setAttribute('aria-hidden', 'true');
    // 스타일시트가 늦게 붙어도 측정이 맞도록 꼭 필요한 값은 인라인으로 둔다
    Object.assign(probe.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '0',
      height: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
      boxSizing: 'content-box',
    } satisfies Partial<CSSStyleDeclaration>);
    return probe;
  }

  private measure(): ViewportMetrics {
    const rect = this.app.getBoundingClientRect();
    return makeViewportMetrics(rect.width, rect.height, insetsFromPadding(getComputedStyle(this.probe)));
  }

  private scheduleRemeasure(): void {
    if (this.destroyed || this.remeasureFrame) return;
    this.remeasureFrame = requestAnimationFrame(() => {
      this.remeasureFrame = 0;
      this.remeasure();
    });
  }

  /** 두 프레임 뒤 settled 로 바꾼다 (그 사이 다시 바뀌면 처음부터) */
  private scheduleSettle(): void {
    if (this.settleFrame) cancelAnimationFrame(this.settleFrame);
    this.settleFrame = requestAnimationFrame(() => {
      this.settleFrame = requestAnimationFrame(() => {
        this.settleFrame = 0;
        if (this.destroyed) return;
        this.settledValue = true;
        for (const listener of Array.from(this.settleListeners)) {
          try {
            listener();
          } catch (error) {
            console.error('[ui] 화면 배치 정착 리스너 오류', error);
          }
        }
      });
    });
  }
}
