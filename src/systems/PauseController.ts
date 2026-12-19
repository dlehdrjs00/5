/**
 * 일시정지 관리자 — 정지 사유를 감지해 Phaser 씬을 멈추고 정지 화면을 띄우며, 재개 입력을 받는다.
 *
 * 사유(src/systems/pause/pauseState.ts)
 * - portrait: 터치 중심 기기(InputMode.touchCentric)이고 뷰포트 세로 > 가로 (PC 는 창 모양으로 정지하지 않는다).
 * - hidden: document.visibilityState === 'hidden' (탭 숨김·앱 전환).
 * - 순간 신호: pagehide (window blur 로는 정지하지 않는다 — 앱 전환은 visibilitychange 로 잡힌다).
 * - 사유는 계기(visibilitychange·pageshow·화면 배치 변화·기기 성격 변화)마다 현재 값을 다시 재서 맞춘다.
 *
 * 정지 중
 * - 씬: 정지에 들어가는 즉시, 정지 중 매 PRE_STEP, 각 씬의 CREATE 이벤트에서 상태가 RUNNING 인 씬만 sys.pause() 하고 키를 기억한다.
 *   (SceneManager.create 는 CREATE 를 쏘기 전에 RUNNING 으로 바꾸므로, 정지 중 새로 시작된 씬도 첫 step 전에 멈춘다.
 *   로딩·생성 중인 씬은 건드리지 않는다.) 재개 때는 기억한 씬 중 sys.isPaused() 인 것만 sys.resume() 한다.
 *   game.pause() 는 쓰지 않는다 — 렌더와 캔버스 크기 맞춤(ScaleManager)까지 멈추기 때문이다.
 *   씬이 멈추면 씬 update(고정 틱·배속·자동 조종)·씬 타이머·트윈·카메라 페이드가 함께 멈춘다. 씬은 자기 this.events 의
 *   Phaser PAUSE/RESUME 이벤트로 그 밖의 처리(입력 비우기·누산 버리기 등)를 할 수 있다.
 * - 키: window capture keydown 리스너를 설치 때 한 번 등록해(대화창·결과 화면이 나중에 등록하는 capture 리스너보다 먼저 불린다)
 *   정지 중에는 전파를 멈춘다(Ctrl/Meta/Alt 조합 제외). preventDefault 는 재개 키에만 한다. keyup 은 막지 않는다.
 * - 포인터: 정지 화면(PauseOverlay)이 화면 전체를 덮는다.
 * - 저장: 건드리지 않는다(main.ts 의 pagehide·visibilitychange flush 가 그대로 돈다. 정지·재개가 저장을 더 쓰지 않는다).
 *
 * 재개: 사유가 모두 풀리고(awaitingResume) 배치가 정착한 뒤 두 프레임이 지나면 '계속하기'가 나타나고,
 * 그 뒤의 새 입력 하나(버튼 click, 또는 재개 키 Enter·NumpadEnter·Space·상호작용 키의 새 keydown)로 재개한다.
 * 시작 전(첫 세로 진입·숨긴 탭에서 열기)의 사유는 풀리면 곧바로 시작한다.
 */
import * as Phaser from 'phaser';
import type { ScreenLayer } from '../ui/ScreenLayer';
import { PauseOverlay } from '../ui/PauseOverlay';
import type { InputMode } from './InputMode';
import {
  applyPauseReasons,
  initialPauseState,
  interruptPause,
  pausePhase,
  resumePause,
  type PausePhase,
  type PauseReason,
  type PauseState,
} from './pause/pauseState';

export interface PauseControllerDeps {
  screen: ScreenLayer;
  inputMode: InputMode;
  /** 재개 키 (KeyboardEvent.code) */
  resumeCodes: readonly string[];
}

/** 재개 버튼을 보이기 전 기다리는 프레임 수 (사유가 풀린 뒤) */
const RESUME_READY_FRAMES = 2;

export class PauseController {
  private static instance: PauseController | null = null;

  /** 설치한다. 이미 있으면 이전 것을 정리하고 새로 만든다 */
  static install(game: Phaser.Game, deps: PauseControllerDeps): PauseController {
    PauseController.instance?.destroy();
    const controller = new PauseController(game, deps);
    PauseController.instance = controller;
    return controller;
  }

  static tryGet(): PauseController | null {
    return PauseController.instance;
  }

  private readonly game: Phaser.Game;
  private readonly screen: ScreenLayer;
  private readonly inputMode: InputMode;
  private readonly resumeCodes: ReadonlySet<string>;
  private readonly overlay: PauseOverlay;
  private state: PauseState;
  private phaseValue: PausePhase;
  /** 정지시킨 씬 키 (재개 때 이 중 아직 멈춰 있는 것만 다시 돌린다) */
  private readonly pausedSceneKeys = new Set<string>();
  /** CREATE 리스너를 단 씬 */
  private readonly hookedScenes = new WeakSet<Phaser.Scene>();
  /** 재개 대기에 들어간 뒤 RESUME_READY_FRAMES 가 지났는가 */
  private awaitFramesDone = false;
  private awaitFrame = 0;
  private destroyed = false;
  private readonly listeners = new Set<(phase: PausePhase) => void>();
  private readonly unsubscribers: Array<() => void> = [];

  private readonly onVisibilityChange = (): void => {
    this.sync();
  };

  private readonly onPageShow = (): void => {
    this.sync();
  };

  private readonly onPageHide = (): void => {
    this.commit(interruptPause(this.state));
  };

  private readonly onPreStep = (): void => {
    if (this.phaseValue === 'running') return;
    this.hookScenes();
    this.pauseRunningScenes();
  };

  private readonly onSceneCreate = (scene: Phaser.Scene): void => {
    if (this.phaseValue === 'running') return;
    this.pauseScene(scene);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.phaseValue === 'running') return;
    // 브라우저 단축키(새로고침·개발자 도구 등)는 건드리지 않는다
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // 정지 중에는 대화창·결과 화면·씬 입력에 키가 닿지 않게 한다 (keyup 은 막지 않아 눌린 키 해제는 계속된다)
    event.stopImmediatePropagation();
    const isResume = this.resumeCodes.has(event.code);
    if (!isResume) return;
    event.preventDefault();
    if (event.repeat) return;
    if (this.resumeReady) this.resume();
  };

  private constructor(game: Phaser.Game, deps: PauseControllerDeps) {
    this.game = game;
    this.screen = deps.screen;
    this.inputMode = deps.inputMode;
    this.resumeCodes = new Set(deps.resumeCodes);
    this.overlay = new PauseOverlay(deps.screen, { onResume: () => this.resume() });
    this.state = initialPauseState(this.currentReasons());
    this.phaseValue = pausePhase(this.state);

    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('pageshow', this.onPageShow);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    game.events.on(Phaser.Core.Events.PRE_STEP, this.onPreStep);
    this.unsubscribers.push(
      this.screen.onChange(() => {
        // 배치가 바뀌면 재개 버튼은 정착할 때까지 숨긴다
        this.sync();
        this.refreshOverlay();
      }),
      this.screen.onSettled(() => this.refreshOverlay()),
      this.inputMode.onDisplayChange(() => this.refreshOverlay()),
      this.inputMode.onTouchCentricChange(() => this.sync()),
    );

    if (this.phaseValue !== 'running') this.enterPause();
    this.refreshOverlay();
  }

  /** 지금 단계 */
  get phase(): PausePhase {
    return this.phaseValue;
  }

  /** running 이 아니면 true */
  get paused(): boolean {
    return this.phaseValue !== 'running';
  }

  /** 현재 상태 사본 (디버그·검증용) */
  get snapshot(): { phase: PausePhase; reasons: readonly PauseReason[]; started: boolean; needsResume: boolean; resumeReady: boolean } {
    return { phase: this.phaseValue, ...this.state, reasons: [...this.state.reasons], resumeReady: this.resumeReady };
  }

  /** 단계가 바뀔 때마다 불린다(등록 즉시 부르지 않는다). 반환값은 해제 함수 */
  onChange(cb: (phase: PausePhase) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    if (this.phaseValue !== 'running') this.resumeScenes();
    this.destroyed = true;
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onPageShow);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.game.events?.off(Phaser.Core.Events.PRE_STEP, this.onPreStep);
    for (const scene of this.game.scene?.scenes ?? []) scene.sys.events.off(Phaser.Scenes.Events.CREATE, this.onSceneCreate);
    for (const off of this.unsubscribers.splice(0)) off();
    if (this.awaitFrame) cancelAnimationFrame(this.awaitFrame);
    this.awaitFrame = 0;
    this.overlay.destroy();
    this.listeners.clear();
    if (PauseController.instance === this) PauseController.instance = null;
  }

  // -------------------------------------------------------------------------

  /** '계속하기'를 받을 수 있는가: 재개 대기이고, 대기에 들어간 뒤 두 프레임이 지났고, 배치가 정착했다 */
  private get resumeReady(): boolean {
    return this.phaseValue === 'awaitingResume' && this.awaitFramesDone && this.screen.settled;
  }

  private currentReasons(): PauseReason[] {
    const reasons: PauseReason[] = [];
    const { width, height } = this.screen.metrics;
    if (this.inputMode.touchCentric && height > width) reasons.push('portrait');
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') reasons.push('hidden');
    return reasons;
  }

  /** 사유를 현재 값으로 다시 맞춘다 */
  private sync(): void {
    if (this.destroyed) return;
    this.screen.remeasure();
    this.commit(applyPauseReasons(this.state, this.currentReasons()));
  }

  private resume(): void {
    if (!this.resumeReady) return;
    this.commit(resumePause(this.state));
  }

  private commit(next: PauseState): void {
    if (this.destroyed || next === this.state) return;
    this.state = next;
    const previous = this.phaseValue;
    const phase = pausePhase(next);
    if (phase === previous) return;
    this.phaseValue = phase;
    if (previous === 'running') this.enterPause();
    if (phase === 'running') this.resumeScenes();
    if (phase === 'awaitingResume') this.startAwaitFrames();
    else this.cancelAwaitFrames();
    this.refreshOverlay();
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(phase);
      } catch (error) {
        console.error('[pause] 정지 상태 리스너 오류', error);
      }
    }
  }

  private enterPause(): void {
    this.hookScenes();
    this.pauseRunningScenes();
  }

  /** 아직 CREATE 리스너가 없는 씬에 단다 (씬 목록은 게임 준비 뒤에 채워진다) */
  private hookScenes(): void {
    for (const scene of this.game.scene?.scenes ?? []) {
      if (this.hookedScenes.has(scene)) continue;
      this.hookedScenes.add(scene);
      scene.sys.events.on(Phaser.Scenes.Events.CREATE, this.onSceneCreate);
    }
  }

  private pauseRunningScenes(): void {
    for (const scene of this.game.scene?.scenes ?? []) this.pauseScene(scene);
  }

  /** 상태가 RUNNING 인 씬만 멈춘다 (로딩·생성 중·이미 멈춘 씬은 그대로) */
  private pauseScene(scene: Phaser.Scene): void {
    const sys = scene.sys;
    if (sys.getStatus() !== Phaser.Scenes.RUNNING) return;
    sys.pause();
    this.pausedSceneKeys.add(sys.settings.key);
  }

  private resumeScenes(): void {
    for (const key of this.pausedSceneKeys) {
      const scene = this.game.scene?.getScene(key);
      if (scene && scene.sys.isPaused()) scene.sys.resume();
    }
    this.pausedSceneKeys.clear();
  }

  private startAwaitFrames(): void {
    this.cancelAwaitFrames();
    let left = RESUME_READY_FRAMES;
    const tick = (): void => {
      left -= 1;
      if (left > 0) {
        this.awaitFrame = requestAnimationFrame(tick);
        return;
      }
      this.awaitFrame = 0;
      this.awaitFramesDone = true;
      this.refreshOverlay();
    };
    this.awaitFrame = requestAnimationFrame(tick);
  }

  private cancelAwaitFrames(): void {
    if (this.awaitFrame) cancelAnimationFrame(this.awaitFrame);
    this.awaitFrame = 0;
    this.awaitFramesDone = false;
  }

  private refreshOverlay(): void {
    if (this.destroyed) return;
    this.overlay.update({
      phase: this.phaseValue,
      rotate: this.state.reasons.includes('portrait'),
      showResume: this.resumeReady,
      showKeyCap: this.inputMode.display === 'keys',
    });
  }
}
