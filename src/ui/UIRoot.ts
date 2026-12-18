/**
 * DOM UI 레이어 루트.
 *
 * - #ui-layer 를 디자인 해상도(layout.width × layout.height)로 고정하고,
 *   캔버스의 실제 표시 위치/크기에 맞춰 left/top + transform: scale() 로 동기화한다.
 * - 화면(screen) 단위로 UI 를 붙였다 뗀다: createScreen('hub'), createScreen('dungeon') …
 * - Phaser 는 이 파일에서만 사용한다(캔버스 위치·크기 추적용).
 * - 레이어 배율(scale)은 Scale.FIT 캔버스와 같은 연속값이라 1280×720 과 그 정수배 창에서만 정수다.
 *   기기 픽셀에 맞춰야 하는 요소(허브 LD 포트레이트)를 위해 레이어 배율·위치·devicePixelRatio 가 바뀌면
 *   onLayerChange 리스너에 알린다.
 */
import type Phaser from 'phaser';
import type { ScreenLayout } from '../config/layout';
import { loadUiFonts } from './fonts';
import './ui.css';

const LAYER_ID = 'ui-layer';
const APP_ID = 'app';
/** 부팅 전이라 캔버스가 없을 때 재시도할 최대 프레임 수 */
const MAX_CANVAS_RETRY_FRAMES = 600;

/** UI 레이어 배율 정보 */
export interface UiScaleInfo {
  /** 디자인 px 1 이 화면 CSS px 몇 개인지 (캔버스 표시 폭 ÷ layout.width, FIT 이라 연속값) */
  readonly scale: number;
  /** 화면 CSS px 1 이 기기 픽셀 몇 개인지 (window.devicePixelRatio) */
  readonly devicePixelRatio: number;
}

export type UiLayerListener = (info: UiScaleInfo) => void;

/** 현재 devicePixelRatio (없거나 비정상이면 1) */
function readDevicePixelRatio(): number {
  const ratio = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

export class UIRoot {
  private static instance: UIRoot | null = null;

  /** UI 레이어를 초기화한다. 이미 초기화되어 있으면 이전 인스턴스를 정리하고 새로 만든다. */
  static init(game: Phaser.Game, layout: ScreenLayout): UIRoot {
    if (UIRoot.instance) UIRoot.instance.destroy();
    const root = new UIRoot(game, layout);
    UIRoot.instance = root;
    return root;
  }

  static get(): UIRoot {
    if (!UIRoot.instance) throw new Error('[ui] UIRoot.init(game, layout) 이 먼저 호출되어야 합니다.');
    return UIRoot.instance;
  }

  /** 초기화 여부를 확인할 때 사용 (없으면 null) */
  static tryGet(): UIRoot | null {
    return UIRoot.instance;
  }

  readonly layer: HTMLElement;
  readonly layout: ScreenLayout;

  private readonly game: Phaser.Game;
  private canvas: HTMLCanvasElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private retryFrame = 0;
  private retryCount = 0;
  private settleFrame = 0;
  private lastSyncKey = '';
  private destroyed = false;
  private scaleState: UiScaleInfo = { scale: 1, devicePixelRatio: readDevicePixelRatio() };
  private readonly layerListeners = new Set<UiLayerListener>();
  /** 현재 devicePixelRatio 에서 벗어나면 알려 주는 미디어 쿼리 (창을 다른 모니터로 옮길 때 등) */
  private resolutionQuery: MediaQueryList | null = null;

  private readonly onWindowResize = (): void => {
    this.syncToCanvas();
    // Phaser 스케일 매니저가 캔버스 여백을 다음 프레임에 갱신하므로 한 번 더 맞춘다
    this.scheduleSettle();
  };

  private readonly onScaleResize = (): void => {
    this.syncToCanvas();
  };

  private readonly onGameDestroy = (): void => {
    this.destroy();
  };

  /** devicePixelRatio 가 바뀌면 다시 맞추고, 새 값 기준으로 쿼리를 다시 건다 (창 크기는 그대로일 수 있다) */
  private readonly onResolutionChange = (): void => {
    this.watchResolution();
    this.syncToCanvas();
  };

  private constructor(game: Phaser.Game, layout: ScreenLayout) {
    this.game = game;
    this.layout = layout;
    this.layer = UIRoot.ensureLayer();
    this.applyLayoutVariables();

    window.addEventListener('resize', this.onWindowResize);
    game.scale.on('resize', this.onScaleResize);
    game.events.once('destroy', this.onGameDestroy);
    this.watchResolution();

    this.attachCanvas();
    void loadUiFonts();
  }

  /** 현재 레이어 배율과 devicePixelRatio (첫 동기화 전에는 배율 1) */
  get scaleInfo(): UiScaleInfo {
    return this.scaleState;
  }

  /**
   * 레이어 배율·위치(left/top)나 devicePixelRatio 가 바뀔 때마다 불린다 (등록 즉시 한 번 부르지는 않는다).
   * 위치도 알리는 까닭: 배율이 같아도 레이어가 소수 px 만큼 옮겨지면 기기 픽셀 정렬이 달라진다.
   * 반환값은 해제 함수다. 리스너를 붙인 쪽이 정리할 때 반드시 부른다.
   */
  onLayerChange(listener: UiLayerListener): () => void {
    this.layerListeners.add(listener);
    return () => {
      this.layerListeners.delete(listener);
    };
  }

  private watchResolution(): void {
    this.resolutionQuery?.removeEventListener('change', this.onResolutionChange);
    this.resolutionQuery = null;
    if (this.destroyed || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(`(resolution: ${readDevicePixelRatio()}dppx)`);
    query.addEventListener('change', this.onResolutionChange);
    this.resolutionQuery = query;
  }

  private notifyLayerChange(info: UiScaleInfo): void {
    for (const listener of Array.from(this.layerListeners)) {
      try {
        listener(info);
      } catch (error) {
        console.error('[ui] 레이어 변경 리스너 오류', error);
      }
    }
  }

  /** #ui-layer 를 찾고, 없으면 #app(없으면 body) 아래에 만든다 */
  private static ensureLayer(): HTMLElement {
    const existing = document.getElementById(LAYER_ID);
    if (existing) return existing;
    const layer = document.createElement('div');
    layer.id = LAYER_ID;
    const host = document.getElementById(APP_ID) ?? document.body;
    host.appendChild(layer);
    return layer;
  }

  private applyLayoutVariables(): void {
    const { width, height, world } = this.layout;
    const layer = this.layer;
    layer.classList.add('ss-layer');
    layer.style.position = 'absolute';
    layer.style.left = '0px';
    layer.style.top = '0px';
    layer.style.width = `${width}px`;
    layer.style.height = `${height}px`;
    layer.style.transformOrigin = '0 0';
    layer.style.setProperty('--ui-w', `${width}px`);
    layer.style.setProperty('--ui-h', `${height}px`);
    layer.style.setProperty('--world-x', `${world.x}px`);
    layer.style.setProperty('--world-y', `${world.y}px`);
    layer.style.setProperty('--world-w', `${world.width}px`);
    layer.style.setProperty('--world-h', `${world.height}px`);
    layer.style.setProperty('--world-zoom', String(world.zoom));
  }

  /** 캔버스를 찾아 관찰을 시작한다. 부팅 전이면 다음 프레임에 재시도한다. */
  private attachCanvas(): void {
    if (this.destroyed) return;
    // 부팅 전에는 game.canvas 가 아직 없다 (타입은 non-null 이지만 런타임에는 undefined 일 수 있음)
    const canvas = (this.game.canvas as HTMLCanvasElement | null | undefined) ?? null;
    if (!canvas) {
      if (this.retryCount++ < MAX_CANVAS_RETRY_FRAMES) {
        this.retryFrame = requestAnimationFrame(() => this.attachCanvas());
      }
      return;
    }
    this.canvas = canvas;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncToCanvas());
      this.resizeObserver.observe(canvas);
    }
    this.syncToCanvas();
    this.scheduleSettle();
  }

  private scheduleSettle(): void {
    if (this.settleFrame) cancelAnimationFrame(this.settleFrame);
    // 두 프레임 뒤(스케일 매니저 갱신 후)에 다시 동기화
    this.settleFrame = requestAnimationFrame(() => {
      this.settleFrame = requestAnimationFrame(() => {
        this.settleFrame = 0;
        this.syncToCanvas();
      });
    });
  }

  /** 캔버스의 표시 위치/크기에 레이어를 맞춘다 */
  syncToCanvas(): void {
    const canvas = this.canvas;
    if (this.destroyed || !canvas || !canvas.isConnected) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // 레이어의 위치 기준(#app 등 positioned 조상) 대비 캔버스 위치
    const host: Element | null = this.layer.offsetParent ?? this.layer.parentElement;
    let originX = 0;
    let originY = 0;
    if (host) {
      const hostRect = host.getBoundingClientRect();
      originX = hostRect.left + host.clientLeft - host.scrollLeft;
      originY = hostRect.top + host.clientTop - host.scrollTop;
    }
    const left = Math.round((rect.left - originX) * 100) / 100;
    const top = Math.round((rect.top - originY) * 100) / 100;
    const scale = rect.width / this.layout.width;
    const devicePixelRatio = readDevicePixelRatio();

    const key = `${left}|${top}|${scale}|${devicePixelRatio}`;
    if (key === this.lastSyncKey) return;
    this.lastSyncKey = key;
    this.layer.style.left = `${left}px`;
    this.layer.style.top = `${top}px`;
    this.layer.style.transform = `scale(${scale})`;
    this.layer.style.setProperty('--ui-scale', String(scale));

    const previous = this.scaleState;
    if (previous.scale !== scale || previous.devicePixelRatio !== devicePixelRatio) {
      this.scaleState = { scale, devicePixelRatio };
    }
    this.notifyLayerChange(this.scaleState);
  }

  /** 레이어 안에 전체 크기 화면 컨테이너를 만든다 (같은 이름의 기존 화면은 제거) */
  createScreen(name: string): HTMLElement {
    this.removeScreen(name);
    const screen = document.createElement('div');
    screen.className = 'ss-screen';
    screen.dataset.screen = name;
    this.layer.appendChild(screen);
    return screen;
  }

  removeScreen(name: string): void {
    for (const child of Array.from(this.layer.children)) {
      if (child instanceof HTMLElement && child.dataset.screen === name) child.remove();
    }
  }

  /** 모든 화면 제거 */
  clearAll(): void {
    this.layer.replaceChildren();
  }

  /** 리스너/관찰자를 해제한다 (레이어 요소 자체는 index.html 소유이므로 남긴다) */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('resize', this.onWindowResize);
    this.game.scale?.off('resize', this.onScaleResize);
    this.game.events?.off('destroy', this.onGameDestroy);
    this.resolutionQuery?.removeEventListener('change', this.onResolutionChange);
    this.resolutionQuery = null;
    this.layerListeners.clear();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.retryFrame) cancelAnimationFrame(this.retryFrame);
    if (this.settleFrame) cancelAnimationFrame(this.settleFrame);
    this.retryFrame = 0;
    this.settleFrame = 0;
    if (UIRoot.instance === this) UIRoot.instance = null;
  }
}
