/**
 * DungeonScene — 던전 런 1회를 진행하는 씬.
 *
 * 흐름:
 *   init(data)  : 출격 정보(DungeonSceneData) 검증. 아니면 create 에서 허브로 돌아간다.
 *   create()    : RunSimulation → DebugBridge 등록 → DungeonRenderer(첫 방 구성) → DOM 화면 'dungeon'
 *                 (HudView · Toasts · UltimateCutIn · ResultOverlay) → 화면 좌표 조작부와 InputManager.
 *                 결과 화면 확인 키 = UI 공용 키(Enter·NumpadEnter·Space) + meta.rules.defaultKeys.interact (키캡도 그 라벨).
 *   update()    : 고정 tickHz(60Hz) 누산기 루프. 프레임 delta 를 상한(MAX_FRAME_DELTA_MS) 안에서 누산하고
 *                 1000/tickHz ms 마다 1스텝, 프레임당 최대 MAX_STEPS_PER_FRAME 스텝(상한에 걸리면 남은 누적은 버린다).
 *                 디버그 배속(DebugBridge.speed)은 누산 delta 와 프레임당 상한에 함께 곱한다.
 *                 스텝 입력 = 자동 조종(DebugBridge.autopilot) ? autopilotInput(sim) : InputManager.sample().
 *                 스텝이 0번인 프레임에서는 sample() 을 부르지 않아 짧은 누름(엣지)이 다음 스텝까지 보존된다.
 *                 스텝 이벤트: roomEntered 면 renderer.buildRoom → renderer.handleEvents → 토스트/컷인/결과.
 *                 매 프레임 renderer.render(sim, delta) + hud.update(buildHudState(...))
 *                 + 플레이어를 가리는 토스트만 흐리게(Toasts.setAvoidRect).
 *   runEnded    : 스텝 중단·입력 비활성 → 그 자리에서 GameSession.finishRun(결과)로 런 결과를 저장에 정산 대기로 기록
 *                 (RunEndRecorder, 런마다 정확히 1회) → RESULT_DELAY_MS 동안 연출(렌더는 계속) → ResultOverlay →
 *                 확인 시 HubScene 전환만 한다 (정산은 허브가 consumePendingReturn 으로 1회).
 *                 결과 화면에서 새로고침하거나 탭을 닫아도 기록이 남아 다음 허브 입장에서 정산된다.
 *                 저장할 수 없어 기록이 이번 세션의 메모리에만 있으면(canPersist = false: 저장소 읽기 실패로 보류·쓰기 실패·
 *                 메모리 저장소) 결과 화면 위에 허브와 같은 기존 저장 경고 토스트를 띄운다(Toasts.setRaised). 기준은 기록 직후의
 *                 저장 상태다(captureResultSave) — 결과 화면을 띄울 때(resultSaveWarningAtShow) 그 사이 버림 없이 기록됐으면 띄우지
 *                 않고, 기록 직후 저장했으면 그 뒤의 읽기 실패로 거짓 경고를 띄우지 않는다.
 *                 결과 화면 도중 디버그 재출격(startRun 이 대기 결과를 먼저 정산)이나 저장 초기화로 씬이 바뀌어도
 *                 확인 대기는 세대 번호로 무효가 되어 허브 전환·중복 기록이 일어나지 않는다.
 *   SHUTDOWN    : DebugBridge 해제, InputManager·렌더러·DOM 화면·타이머 정리 (씬을 몇 번 오가도 누수 없음).
 *
 * 씬은 시뮬레이션을 RunSimView(읽기 전용)·step(input)·queueDebug 로만 다룬다.
 */
import * as Phaser from 'phaser';
import { DungeonRenderer } from '../render/DungeonRenderer';
import { autopilotInput } from '../sim/autopilot';
import { RunSimulation } from '../sim/RunSimulation';
import type { SimEvent } from '../sim/simTypes';
import { DebugBridge } from '../systems/DebugBridge';
import { GameSession, type RunLaunchInfo } from '../systems/GameSession';
import { InputManager } from '../systems/InputManager';
import { InputMode, type InputKind } from '../systems/InputMode';
import type { TouchLayout } from '../systems/touch/touchLayout';
import { getPortraitDataUrl, getWeaponIconDataUrl } from '../systems/TextureBridge';
import { hudCue, withCombatPortrait } from '../ui/combatExpressions';
import { UltimateCutIn } from '../ui/CutIn';
import { HudView } from '../ui/HudView';
import { ResultOverlay } from '../ui/ResultOverlay';
import { ScreenLayer } from '../ui/ScreenLayer';
import { Toasts } from '../ui/Toasts';
import { TouchControlsView, touchInteractLabel, touchStickDisplay } from '../ui/TouchControlsView';
import { UIRoot } from '../ui/UIRoot';
import type { HudBossInfo } from '../ui/uiTypes';
import type { ReturnOutcome } from '../types/gameData';
import {
  DungeonToastPolicy,
  RunEndRecorder,
  captureResultSave,
  resultSaveWarning,
  resultSaveWarningAtShow,
  type ResultSaveCapture,
  buildCutInInfo,
  buildHudState,
  buildResultConfirmKeys,
  buildResultInfo,
  createDungeonViewContext,
  type DungeonViewContext,
} from './dungeonViewModel';
import { isDungeonSceneData } from './sceneData';
import { SceneKeys } from './sceneKeys';

/** DOM UI 화면 이름 (UIRoot.createScreen / removeScreen) */
const SCREEN_NAME = 'dungeon';
const TOUCH_SCREEN = 'dungeon-controls';
/** 프레임당 최대 시뮬레이션 스텝 수 (배속 1 기준) */
const MAX_STEPS_PER_FRAME = 5;
/** 한 프레임에서 누산할 delta 상한(ms) — 탭 복귀 등 큰 점프를 잘라낸다 */
const MAX_FRAME_DELTA_MS = 100;
/** 런 종료 후 결과 화면을 띄우기까지의 연출 시간(ms, 렌더는 계속된다) */
const RESULT_DELAY_MS = 1000;
/** 결과 화면의 저장 경고 표시 시간(ms) — 허브 저장 알림(HubScene HUB_FX.saveNoticeMs)과 같은 시간 */
const RESULT_SAVE_NOTICE_MS = 5200;
/**
 * 알림(토스트)이 가리지 않아야 할 플레이어 주변 영역 — 플레이어 위치(발 기준)에서 잰 월드 px.
 * SD 스프라이트(원점 y 0.75 라 대부분이 위쪽)와 곁을 떠다니는 마스코트를 덮는 표시 상수(게임 규칙 아님).
 * 이 영역과 겹치는 알림만 흐려진다 (예: 방 입장 직후 북쪽 문으로 곧장 걸어갈 때).
 */
const TOAST_AVOID_AROUND_PLAYER_PX = { side: 26, up: 28, down: 10 } as const;

/** running: 스텝 진행 / ending: 종료 연출 대기 / result: 결과 화면 / leaving: 허브로 전환 중 */
type DungeonPhase = 'running' | 'ending' | 'result' | 'leaving';

export class DungeonScene extends Phaser.Scene {
  private launch: RunLaunchInfo | null = null;
  private sim: RunSimulation | null = null;
  private viewContext: DungeonViewContext | null = null;
  private toastPolicy: DungeonToastPolicy | null = null;
  private dungeonRenderer: DungeonRenderer | null = null;
  private controls: InputManager | null = null;
  private touchControls: TouchControlsView | null = null;
  private touchLayout: TouchLayout | null = null;
  private touchMode = false;
  private detachTouch: (() => void) | null = null;
  private paused = false;
  private discardNextDelta = false;
  private hud: HudView | null = null;
  /** 실제 피격 직후의 무적 종료 틱만 기억한다. 궁극기·회피·방 입장의 무적은 피격이 아니다. */
  private hudHitEndTick = 0;
  private toasts: Toasts | null = null;
  private cutIn: UltimateCutIn | null = null;
  private resultOverlay: ResultOverlay | null = null;
  private resultTimer: Phaser.Time.TimerEvent | null = null;
  /** 이번 런 결과를 runEnded 시점에 정산 대기로 1회 기록한다 */
  private runEndRecorder: RunEndRecorder | null = null;
  /** 런 결과를 기록한 직후의 저장 상태 — 결과 화면 저장 경고의 기준 (아직 기록 전이면 null) */
  private resultSaveCapture: ResultSaveCapture | null = null;
  private phase: DungeonPhase = 'running';
  private accumulatorMs = 0;
  /** 렌더러에 마지막으로 buildRoom 한 방 (roomIndex:enterTick) — 같은 방을 두 번 짓지 않는다 */
  private builtRoomKey = '';
  /** 보스 방에서 마지막으로 본 보스 HP 정보 (쓰러진 뒤 결과 화면까지 0 으로 남겨 둔다) */
  private lastBossInfo: HudBossInfo | null = null;
  /** 씬 실행 세대 — SHUTDOWN 이후에 끝난 비동기 작업(결과 확인 등)을 무시하기 위한 표식 */
  private generation = 0;

  constructor() {
    super({ key: SceneKeys.Dungeon });
  }

  init(data: unknown): void {
    this.launch = isDungeonSceneData(data) ? data.launch : null;
  }

  create(): void {
    const launch = this.launch;
    if (launch === null) {
      console.warn('[DungeonScene] 출격 정보(DungeonSceneData)가 없어 허브로 돌아갑니다.');
      this.scene.start(SceneKeys.Hub);
      return;
    }
    this.generation += 1;
    this.phase = 'running';
    this.accumulatorMs = 0;
    this.builtRoomKey = '';
    this.lastBossInfo = null;
    this.hudHitEndTick = 0;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.teardown, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.teardown, this);
    this.events.on(Phaser.Scenes.Events.PAUSE, this.onPause, this);
    this.events.on(Phaser.Scenes.Events.RESUME, this.onResume, this);

    const runData = launch.runData;
    const rules = runData.meta.rules;
    // 생성자가 0번 방에 입장한다 — roomEntered 등은 첫 step() 결과로 나온다
    const sim = new RunSimulation({ data: runData, characterId: launch.characterId, seed: launch.seed });
    this.sim = sim;
    DebugBridge.setActiveRun(sim);

    const ui = UIRoot.get();
    this.dungeonRenderer = new DungeonRenderer(this, runData, { layout: ui.layout });
    this.buildRoomIfNeeded(sim);

    const textures = this.textures;
    const context = createDungeonViewContext(sim, {
      portraitUrl: getPortraitDataUrl(textures, launch.characterId),
      weaponIconUrl: (weaponId) => getWeaponIconDataUrl(textures, weaponId),
    });
    this.viewContext = context;
    this.toastPolicy = new DungeonToastPolicy(context);
    this.runEndRecorder = new RunEndRecorder(GameSession.get());
    this.resultSaveCapture = null;

    const screen = ui.createScreen(SCREEN_NAME);
    this.hud = new HudView(screen);
    // 좁은 화면에서 컷인 유무에 따라 뒤따르는 일반 토스트의 가시성을 제어한다.
    this.cutIn = new UltimateCutIn(screen);
    this.toasts = new Toasts(screen);
    const resultKeys = buildResultConfirmKeys(rules);
    this.resultOverlay = new ResultOverlay(screen, { confirmCodes: resultKeys.codes, confirmKeyLabel: resultKeys.keyLabel });
    this.connectControls(sim);
  }

  private connectControls(sim: RunSimulation): void {
    const layer = ScreenLayer.tryGet();
    const mode = InputMode.tryGet();
    const rules = sim.data.meta.rules;
    if (!layer || !mode) {
      // 화면 기반 설치에 실패해도 기존 PC 경로는 유지한다.
      this.controls = new InputManager(rules, { pointerTarget: this.game.canvas });
      this.refreshHud(sim);
      return;
    }
    this.touchLayout = layer.layout;
    this.touchControls = new TouchControlsView(layer.createScreen(TOUCH_SCREEN));
    // 표시 모드가 정착하기 전에도 첫 터치는 받는다. 표시는 입력을 소비하지 않는다.
    this.controls = new InputManager(rules, {
      pointerTarget: this.game.canvas,
      touchSurface: layer.app,
      touchLayout: () => this.touchLayout,
      interactAvailable: () => sim.getInteraction() !== null,
    });
    const offLayout = layer.onChange((layout) => {
      // ScreenLayer가 안전 영역까지 반영해 다시 계산한 동일 배치를 판정과 그림에 쓴다.
      this.controls?.cancelTouches();
      this.touchLayout = layout;
      this.refreshHud(sim);
    });
    const display = (kind: InputKind): void => {
      this.touchMode = kind === 'touch';
      this.hud?.setTouchMode(this.touchMode);
      this.dungeonRenderer?.setTouchMode(this.touchMode);
      this.refreshHud(sim);
    };
    const offMode = mode.onDisplayChange(display);
    this.detachTouch = () => {
      offMode();
      offLayout();
      this.touchControls?.destroy();
      layer.removeScreen(TOUCH_SCREEN);
    };
    display(mode.display);
  }

  private onPause(): void {
    this.paused = true;
    this.dungeonRenderer?.pauseFeedback();
    this.accumulatorMs = 0;
    this.controls?.setEnabled(false);
    this.touchControls?.hide();
    this.setUiPaused(true);
  }

  private onResume(): void {
    this.paused = false;
    this.discardNextDelta = true;
    // Phaser Clock은 씬 update보다 먼저 돈다. 결과 대기 시간도 첫 delta를 건너뛴다.
    if (this.resultTimer) this.resultTimer.paused = true;
    this.controls?.reset();
    this.controls?.setEnabled(this.phase === 'running');
    this.setUiPaused(false);
    if (this.sim) this.refreshHud(this.sim);
  }

  private setUiPaused(paused: boolean): void {
    this.hud?.setPaused(paused);
    this.toasts?.setPaused(paused);
    this.cutIn?.setPaused(paused);
    this.resultOverlay?.setPaused(paused);
  }

  override update(_time: number, delta: number): void {
    const sim = this.sim;
    const renderer = this.dungeonRenderer;
    if (sim === null || renderer === null || this.paused) return;
    if (this.discardNextDelta) {
      this.discardNextDelta = false;
      delta = 0;
      if (this.resultTimer) this.resultTimer.paused = false;
    }
    const availableMs = renderer.beginFrame(delta);
    if (this.phase === 'running') this.advanceSimulation(sim, availableMs);
    // 시뮬레이션이 멈춘 뒤(종료 연출·결과 화면)에도 연출은 계속 그린다
    renderer.render(sim, delta);
    this.refreshHud(sim);
    this.updateToastAvoidance(sim);
  }

  // -------------------------------------------------------------------------
  // 고정 스텝 루프
  // -------------------------------------------------------------------------

  private advanceSimulation(sim: RunSimulation, frameDeltaMs: number): void {
    const controls = this.controls;
    if (controls === null) return;
    const speed = DebugBridge.speed;
    const stepMs = 1000 / sim.tickHz;
    const maxSteps = MAX_STEPS_PER_FRAME * speed;
    const delta = Number.isFinite(frameDeltaMs) ? Math.min(Math.max(0, frameDeltaMs), MAX_FRAME_DELTA_MS) : 0;
    this.accumulatorMs += delta * speed;

    let steps = 0;
    while (this.accumulatorMs >= stepMs && steps < maxSteps) {
      this.accumulatorMs -= stepMs;
      steps += 1;
      // 자동 조종 중에도 키 입력 래치는 소비해 둔다 (조종을 끈 순간 묵은 누름이 튀어나오지 않게)
      const manual = controls.sample();
      const autopilot = DebugBridge.autopilot;
      const input = autopilot ? autopilotInput(sim) : manual;
      this.handleStepEvents(sim, sim.step(input), !autopilot);
      if (this.dungeonRenderer?.inHitStop && this.phase === 'running') {
        // 지금 맞은 틱에서 멈춘다. 배속·저프레임에서 남은 온전한 스텝을 복귀 직후 몰아 돌리지 않는다.
        this.accumulatorMs %= stepMs;
        return;
      }
      if (this.phase !== 'running') {
        this.accumulatorMs = 0;
        return;
      }
    }
    // 프레임당 상한에 걸렸다면 따라잡지 못한 시간은 버린다 (느린 기기에서 연쇄 지연 방지)
    if (this.accumulatorMs >= stepMs) this.accumulatorMs = 0;
  }

  /** 현재 방을 아직 짓지 않았으면 렌더러에 새로 짓게 한다 */
  private buildRoomIfNeeded(sim: RunSimulation): void {
    const renderer = this.dungeonRenderer;
    if (renderer === null) return;
    const key = `${sim.roomIndex}:${sim.room.enterTick}`;
    if (key === this.builtRoomKey) return;
    this.builtRoomKey = key;
    renderer.buildRoom(sim);
  }

  /** playerInput: 이번 step 입력이 플레이어 조작인가 (자동 조종이면 입력 거부 토스트를 띄우지 않는다) */
  private handleStepEvents(sim: RunSimulation, events: readonly SimEvent[], playerInput: boolean): void {
    if (events.length === 0) return;
    // 방이 바뀌었으면 일회성 연출보다 먼저 새 방을 짓는다 (렌더러도 키 변경 시 스스로 다시 짓는다)
    if (events.some((ev) => ev.type === 'roomEntered')) this.buildRoomIfNeeded(sim);
    this.dungeonRenderer?.handleEvents(events, sim);

    const context = this.viewContext;
    const toasts = this.toasts;
    if (context !== null && toasts !== null && this.toastPolicy !== null) {
      for (const toast of this.toastPolicy.collect(events, sim, { playerInput })) {
        toasts.show(toast.text, toast.kind, toast.durationMs);
      }
    }
    for (const ev of events) {
      if (ev.type === 'roomEntered') {
        this.hudHitEndTick = 0;
        this.cutIn?.stop();
      } else if (ev.type === 'playerDamaged') {
        this.hudHitEndTick = sim.player.invulnEndTick;
      } else if (ev.type === 'ultimateCast' && context !== null) {
        // cutInPausesGame = false: 컷인은 클릭을 막지 않고 게임도 멈추지 않는다
        this.cutIn?.play(withCombatPortrait(buildCutInInfo(context), context.characterId, 'ultimate'));
      } else if (ev.type === 'runEnded') {
        this.beginEnding(ev.outcome);
      }
    }
  }

  // -------------------------------------------------------------------------
  // HUD
  // -------------------------------------------------------------------------

  private refreshHud(sim: RunSimulation): void {
    const hud = this.hud;
    const context = this.viewContext;
    if (hud === null || context === null) return;
    // 보스를 쓰러뜨리면 뷰의 boss 가 null 이 된다 → 결과 화면까지 마지막 정보를 HP 0 으로 유지
    const defeatedBoss = sim.boss === null && sim.room.plan.kind === 'boss' ? this.lastBossInfo : null;
    const interaction = sim.getInteraction();
    const state = buildHudState(sim, context, { defeatedBoss, interaction, touchMode: this.touchMode });
    if (sim.boss !== null) this.lastBossInfo = state.boss;
    hud.update(withCombatPortrait(state, context.characterId, hudCue(state, sim.tick < this.hudHitEndTick)));
    const layout = this.touchLayout;
    const view = this.touchControls;
    if (!view || !layout || !this.controls) return;
    if (!this.touchMode || this.paused || this.phase !== 'running') {
      view.hide();
      return;
    }
    const touch = this.controls.touchView();
    view.update({
      visible: true,
      layout,
      stick: touchStickDisplay(touch.stick, layout),
      held: touch.held,
      cooldowns: state,
      interactLabel: touchInteractLabel(interaction, sim.player.lootWeaponId),
      prompt: state.prompt,
    });
  }

  /**
   * 플레이어를 가리는 알림만 흐리게 한다. 방 좌표 → UI 디자인 좌표 = 월드 뷰 원점 + 좌표 × 배율
   * (카메라가 방 중심에 맞춰져 있어 방 (0,0) 이 월드 뷰 왼쪽 위다). 진행 중이 아니면 모두 원래대로.
   */
  private updateToastAvoidance(sim: RunSimulation): void {
    const toasts = this.toasts;
    const ui = UIRoot.tryGet();
    if (toasts === null || ui === null) return;
    const p = sim.player;
    if (this.phase !== 'running' || !p.alive) {
      toasts.setAvoidRect(null);
      return;
    }
    const world = ui.layout.world;
    const box = TOAST_AVOID_AROUND_PLAYER_PX;
    toasts.setAvoidRect({
      x: world.x + (p.x - box.side) * world.zoom,
      y: world.y + (p.y - box.up) * world.zoom,
      width: box.side * 2 * world.zoom,
      height: (box.up + box.down) * world.zoom,
    });
  }

  // -------------------------------------------------------------------------
  // 런 종료 → 결과 → 허브
  // -------------------------------------------------------------------------

  private beginEnding(outcome: ReturnOutcome): void {
    if (this.phase !== 'running') return;
    this.phase = 'ending';
    // 결과를 기다리는 동안 게임 입력은 받지 않는다 (누르던 키도 해제)
    this.controls?.reset();
    this.controls?.setEnabled(false);
    // 결과 화면을 띄우기 전에 런 결과를 저장에 남긴다 (결과 화면에서 새로고침·탭 닫기를 해도 보상이 사라지지 않는다)
    this.recordRunEnd(outcome);
    // 기록 직후의 저장 상태가 결과 화면 저장 경고의 기준이다 (결과 화면은 RESULT_DELAY_MS 뒤에 뜬다)
    this.resultSaveCapture = captureResultSave(GameSession.get().save);
    const generation = this.generation;
    this.resultTimer = this.time.delayedCall(RESULT_DELAY_MS, () => {
      this.resultTimer = null;
      if (generation !== this.generation) return;
      void this.showResult(outcome, generation);
    });
  }

  /** 런 결과를 정산 대기로 기록한다 (GameSession.finishRun → 저장의 hub.pendingReturn, 런마다 정확히 1회) */
  private recordRunEnd(outcome: ReturnOutcome): void {
    const sim = this.sim;
    const context = this.viewContext;
    const launch = this.launch;
    const recorder = this.runEndRecorder;
    if (sim === null || context === null || launch === null || recorder === null) return;
    try {
      recorder.record(sim, context, outcome, launch.keeperId);
    } catch (error) {
      // 기록이 실패해도(데이터와 맞지 않는 결과 등) 게임 루프를 멈추지 않고 결과 화면은 그대로 보여 준다
      console.error('[DungeonScene] 런 결과를 정산 대기로 기록하지 못했습니다.', error);
    }
  }

  private async showResult(outcome: ReturnOutcome, generation: number): Promise<void> {
    const sim = this.sim;
    const context = this.viewContext;
    const overlay = this.resultOverlay;
    if (sim === null || context === null || overlay === null) return;
    this.phase = 'result';
    this.toasts?.clear();
    this.cutIn?.stop();
    const closed = overlay.show(withCombatPortrait(buildResultInfo(sim, context, outcome), context.characterId, outcome));
    this.showResultSaveWarning();
    await closed;
    // 결과 화면이 떠 있는 동안 씬이 다른 이유(디버그 재출격·저장 초기화 등)로 종료되었으면 아무것도 하지 않는다
    if (generation !== this.generation || this.phase !== 'result') return;
    // 런 결과는 runEnded 때 이미 기록했다 — 확인은 허브 전환만 맡는다 (정산은 허브 입장에서 1회)
    this.phase = 'leaving';
    this.scene.start(SceneKeys.Hub);
  }

  /**
   * 런 결과를 저장소에 기록하지 못했으면(저장 불가 — 이번 세션의 메모리에만 있다) 결과 화면 위에 기존 저장 경고를 띄운다.
   * 결과 화면에서 새로고침하거나 창을 닫으면 그 결과가 사라질 수 있다는 것을 허브와 같은 문구로 알린다.
   * 기준은 기록 직후의 저장 상태다 (resultSaveWarningAtShow — 그 사이 버림 없이 기록됐으면 띄우지 않는다).
   */
  private showResultSaveWarning(): void {
    const toasts = this.toasts;
    if (toasts === null) return;
    const save = GameSession.get().save;
    const captured = this.resultSaveCapture;
    const text = captured === null ? resultSaveWarning(save) : resultSaveWarningAtShow(captured, save);
    if (text === null) return;
    toasts.setRaised(true);
    toasts.show(text, 'warn', RESULT_SAVE_NOTICE_MS);
  }

  // -------------------------------------------------------------------------
  // 정리
  // -------------------------------------------------------------------------

  /** SHUTDOWN / DESTROY 공통 정리 (한 번만 실행되도록 두 리스너를 함께 떼어 낸다) */
  private teardown(): void {
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.teardown, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.teardown, this);
    this.events.off(Phaser.Scenes.Events.PAUSE, this.onPause, this);
    this.events.off(Phaser.Scenes.Events.RESUME, this.onResume, this);
    this.generation += 1;
    this.phase = 'leaving';
    this.paused = false;
    this.discardNextDelta = false;

    if (DebugBridge.activeRun === this.sim) DebugBridge.setActiveRun(null);
    this.resultTimer?.remove(false);
    this.resultTimer = null;

    this.controls?.destroy();
    this.controls = null;
    this.detachTouch?.();
    this.detachTouch = null;
    this.touchControls = null;
    this.touchLayout = null;
    this.touchMode = false;
    this.dungeonRenderer?.destroy();
    this.dungeonRenderer = null;

    this.cutIn?.destroy();
    this.cutIn = null;
    this.toasts?.destroy();
    this.toasts = null;
    // 결과 대기 중이던 show() 는 여기서 resolve 되지만 세대가 바뀌었으므로 허브 전환은 일어나지 않는다
    this.resultOverlay?.destroy();
    this.resultOverlay = null;
    this.hud?.destroy();
    this.hud = null;
    UIRoot.tryGet()?.removeScreen(SCREEN_NAME);

    this.sim = null;
    this.viewContext = null;
    this.toastPolicy = null;
    this.runEndRecorder = null;
    this.resultSaveCapture = null;
    this.lastBossInfo = null;
    this.builtRoomKey = '';
    this.accumulatorMs = 0;
    this.launch = null;
  }
}
