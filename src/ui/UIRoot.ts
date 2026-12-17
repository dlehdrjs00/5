/**
 * DOM UI 레이어 루트.
 *
 * - #ui-layer 를 디자인 해상도(layout.width × layout.height)로 고정하고,
 *   캔버스의 실제 표시 위치/크기에 맞춰 left/top + transform: scale() 로 동기화한다.
 * - 화면(screen) 단위로 UI 를 붙였다 뗀다: createScreen('hub'), createScreen('dungeon') …
 * - Phaser 는 이 파일에서만 사용한다(캔버스 위치·크기 추적용).
 */
import type Phaser from 'phaser';
import type { ScreenLayout } from '../config/layout';
import { loadUiFonts } from './fonts';
import './ui.css';

const LAYER_ID = 'ui-layer';
const APP_ID = 'app';
/** 부팅 전이라 캔버스가 없을 때 재시도할 최대 프레임 수 */
const MAX_CANVAS_RETRY_FRAMES = 600;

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

  private constructor(game: Phaser.Game, layout: ScreenLayout) {
    this.game = game;
    this.layout = layout;
    this.layer = UIRoot.ensureLayer();
    this.applyLayoutVariables();

    window.addEventListener('resize', this.onWindowResize);
    game.scale.on('resize', this.onScaleResize);
    game.events.once('destroy', this.onGameDestroy);

    this.attachCanvas();
    void loadUiFonts();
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

    const key = `${left}|${top}|${scale}`;
    if (key === this.lastSyncKey) return;
    this.lastSyncKey = key;
    this.layer.style.left = `${left}px`;
    this.layer.style.top = `${top}px`;
    this.layer.style.transform = `scale(${scale})`;
    this.layer.style.setProperty('--ui-scale', String(scale));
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
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.retryFrame) cancelAnimationFrame(this.retryFrame);
    if (this.settleFrame) cancelAnimationFrame(this.settleFrame);
    this.retryFrame = 0;
    this.settleFrame = 0;
    if (UIRoot.instance === this) UIRoot.instance = null;
  }
}
