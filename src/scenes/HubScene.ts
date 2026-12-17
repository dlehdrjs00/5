/**
 * HubScene — 물거울 찻집 (허브).
 *
 * 화면: HubBackdrop(캔버스 배경: 창·물거울·찻상·SD 캐릭터·여우비) + HubView(DOM: LD 포트레이트·카드·상점·출격)
 *       + DialogueBox(하단 VN 대화창, hubView.dialogueHost) + Toasts(알림).
 *
 * 흐름
 *  1. 입장: session.applyDefaultSelection() (첫 방문은 선택 없음 = playerChoice / 이후 직전 지킴이 = previousKeeper)
 *     → session.consumePendingReturn() (귀환 정산 1회, grantAt = returnOnce) → 정산 배너
 *     → dialogue.pickHubArrival(): 귀환이면 return 대사(returnReplacesHubEnter), 아니면 hubEnter 대사(cycleMatching).
 *  2. 대기(idle): 캐릭터 선택(바뀔 때 characterSelect 대사) · 포트레이트 클릭(허브 라인 한 줄, cyclePerCharacter)
 *     · 강화 구매(강화 상점 서랍 — 성공·재화 부족·최대 강화 알림) · 저장 초기화(서랍 아래, 허브 재시작).
 *  3. 출격: E(meta.rules.defaultKeys.interact) 또는 출격 버튼 → (상점 서랍 닫기) beforeDeparture 대사
 *     → 화면(캔버스·DOM) 어둡게 → session.startRun() → DungeonScene({ launch }).
 *  대사가 재생되는 동안은 busy(버튼 비활성) + 키 입력 차단. 대사가 0줄이면 바로 다음 단계로 넘어간다.
 *
 * 디버그: game.events 의 DEBUG_EVENTS.saveChanged(지갑·강화 변경)를 받으면 화면을 다시 그린다.
 * E2E: 허브 화면 요소(.ss-screen[data-screen="hub"])의 data-phase 로 진행 단계를 노출한다
 *      (arriving | idle | dialogue | departing | leaving — idle 이 아니면 입력을 받지 않는다).
 *      강화 상점은 평소 닫혀 있다 — .ss-hub__shop-toggle 로 연 뒤 .ss-hub__upgrade[data-upgrade] .ss-hub__buy 를 누른다.
 *
 * 정리: SHUTDOWN(재시작·던전 전환)·DESTROY 에서 DOM 화면·대화창·알림·키 입력·이벤트 구독을 모두 해제한다.
 * 씬 인스턴스는 재시작 때 재사용되므로 create() 가 상태를 새로 만들고, 비동기 후속 처리(대사 종료·페이드)는
 * 세대 번호(generation)로 무효화한다.
 */
import * as Phaser from 'phaser';
import type { DialogueLine, GameData } from '../types/gameData';
import { HubBackdrop } from '../render/HubBackdrop';
import { DEBUG_EVENTS } from '../systems/DebugBridge';
import { linesOf } from '../systems/DialogueManager';
import { GameSession } from '../systems/GameSession';
import type { ReturnSummary, RunLaunchInfo } from '../systems/GameSession';
import { InputManager, keyLabel } from '../systems/InputManager';
import { getPortraitDataUrl } from '../systems/TextureBridge';
import { DialogueBox } from '../ui/DialogueBox';
import { HubView } from '../ui/HubView';
import { Toasts } from '../ui/Toasts';
import { UIRoot } from '../ui/UIRoot';
import { UI_TEXT } from '../ui/strings';
import type { HubToast } from './hubViewModel';
import {
  buildHubViewState,
  buildReturnBanner,
  buyResultToast,
  readHubSnapshot,
  resolveSpeakerInfo,
  speakerHighlightId,
} from './hubViewModel';
import type { DungeonSceneData } from './sceneData';
import { SceneKeys } from './sceneKeys';

/** UIRoot 화면 이름 */
export const HUB_SCREEN = 'hub';

/** 허브 진행 단계 (idle 이 아니면 busy) */
export type HubPhase = 'arriving' | 'idle' | 'dialogue' | 'departing' | 'leaving';

/** 연출 값 (게임 규칙 수치가 아니다) */
const HUB_FX = {
  /** 입장 시 화면이 밝아지는 시간 */
  fadeInMs: 280,
  /** 입장 후 첫 대사까지 (화면이 밝아진 다음) */
  arrivalDialogueDelayMs: 360,
  /** 출격 직전 화면이 어두워지는 시간 */
  departFadeMs: 360,
  /** 페이드 색 (캔버스 바탕색 #070b16) */
  fadeRgb: [7, 11, 22],
  /** 입장 대사가 끝난 뒤 정산 배너를 더 보여 주는 시간 */
  returnBannerHoldMs: 2400,
  /** 알림 표시 시간 */
  toastMs: 2600,
} as const;

/** 대사 진행 키 — 대화창 기본 진행 키에 데이터의 상호작용·공격 키를 더한다 */
const DIALOGUE_BASE_ADVANCE_CODES: readonly string[] = ['Space', 'Enter', 'NumpadEnter'];

export class HubScene extends Phaser.Scene {
  private session!: GameSession;
  private gameData!: Readonly<GameData>;
  private backdrop: HubBackdrop | null = null;
  private view: HubView | null = null;
  private dialogueBox: DialogueBox | null = null;
  private toasts: Toasts | null = null;
  private keyInput: InputManager | null = null;
  private screen: HTMLElement | null = null;
  /** 캐릭터 id → 포트레이트 data URL (입장마다 새로 채운다) */
  private readonly portraitUrls = new Map<string, string>();
  private phase: HubPhase = 'arriving';
  /** create / SHUTDOWN 마다 늘어난다 — 지난 입장의 비동기 후속 처리를 무시하기 위한 번호 */
  private generation = 0;
  /** 입장 대사가 끝나면 감출 정산 배너가 떠 있는가 */
  private returnBannerPending = false;

  constructor() {
    super({ key: SceneKeys.Hub });
  }

  create(): void {
    this.generation += 1;
    this.phase = 'arriving';
    this.returnBannerPending = false;
    this.portraitUrls.clear();

    this.session = GameSession.get();
    this.gameData = this.session.data;
    const rules = this.gameData.meta.rules;
    const ui = UIRoot.get();

    this.backdrop = new HubBackdrop(this, this.gameData, ui.layout);
    this.screen = ui.createScreen(HUB_SCREEN);
    this.screen.dataset.phase = this.phase;
    this.view = new HubView(
      this.screen,
      {
        onSelect: (id) => this.handleSelect(id),
        onTalk: (id) => this.handleTalk(id),
        onBuy: (id) => this.handleBuy(id),
        onDepart: () => this.requestDepart(),
        onResetSave: () => this.handleResetSave(),
      },
      { departKeyLabel: keyLabel(rules.defaultKeys.interact) },
    );
    this.dialogueBox = new DialogueBox(
      this.view.dialogueHost,
      (speakerId) => resolveSpeakerInfo(this.gameData, speakerId, (id) => this.portraitUrl(id) || null),
      { advanceCodes: [...DIALOGUE_BASE_ADVANCE_CODES, rules.defaultKeys.interact, rules.defaultKeys.attack] },
    );
    this.toasts = new Toasts(this.screen);
    this.keyInput = new InputManager(rules);
    this.keyInput.setEnabled(false);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.handleShutdown, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.handleShutdown, this);
    this.game.events.on(DEBUG_EVENTS.saveChanged, this.handleSaveChanged, this);

    // 입장 처리 순서(정책): 기본 선택 → 귀환 정산 1회
    this.session.applyDefaultSelection();
    const summary = this.session.consumePendingReturn();
    this.refresh();
    if (summary !== null) {
      this.view.showReturnBanner(buildReturnBanner(this.gameData, summary));
      this.returnBannerPending = true;
    }

    const [r, g, b] = HUB_FX.fadeRgb;
    this.cameras.main.fadeIn(HUB_FX.fadeInMs, r, g, b);
    const generation = this.generation;
    this.time.delayedCall(HUB_FX.arrivalDialogueDelayMs, () => {
      if (generation === this.generation) this.playArrivalDialogue(summary);
    });
  }

  override update(_time: number, delta: number): void {
    this.backdrop?.update(delta);
    if (this.phase === 'idle' && this.keyInput?.consumePress('interact') === true) this.requestDepart();
  }

  // -------------------------------------------------------------------------
  // 흐름
  // -------------------------------------------------------------------------

  /** 입장 대사: 귀환이면 return(정산 결과), 아니면 hubEnter */
  private playArrivalDialogue(summary: ReturnSummary | null): void {
    const picked = this.session.dialogue.pickHubArrival({
      selectedCharacterId: this.session.selectedCharacterId,
      outcome: summary === null ? null : summary.result.outcome,
    });
    this.playDialogue(linesOf(picked), 'dialogue', () => {
      this.setPhase('idle');
      if (this.returnBannerPending) this.scheduleReturnBannerHide();
    });
  }

  /** 대사를 재생하고 끝나면(완료·건너뛰기) onDone. 0줄이면 바로 onDone */
  private playDialogue(lines: readonly DialogueLine[], phase: 'dialogue' | 'departing', onDone: () => void): void {
    const box = this.dialogueBox;
    if (box === null || lines.length === 0) {
      onDone();
      return;
    }
    this.setPhase(phase);
    const generation = this.generation;
    box
      .play([...lines], {
        skippable: this.gameData.hub.dialoguePolicy.skipAllowed,
        onLine: (line) => this.view?.setSpeaker(speakerHighlightId(this.gameData, line.speakerId)),
      })
      .then(() => {
        if (generation !== this.generation) return;
        this.view?.setSpeaker(null);
        onDone();
      })
      .catch((error: unknown) => {
        console.error('[HubScene] 대사 종료 처리 중 오류', error);
        if (generation === this.generation) this.setPhase('idle');
      });
  }

  private handleSelect(characterId: string): void {
    if (this.phase !== 'idle' || this.session.selectedCharacterId === characterId) return;
    try {
      this.session.selectCharacter(characterId);
    } catch (error) {
      console.warn('[HubScene] 캐릭터를 선택하지 못했습니다', error);
      return;
    }
    const entry = this.session.dialogue.pick('characterSelect', { selectedCharacterId: characterId, outcome: null });
    this.playDialogue(entry === null ? [] : entry.lines, 'dialogue', () => this.setPhase('idle'));
  }

  private handleTalk(characterId: string): void {
    if (this.phase !== 'idle') return;
    const line = this.session.dialogue.nextHubLine(characterId);
    this.playDialogue(line === null ? [] : [line], 'dialogue', () => this.setPhase('idle'));
  }

  private handleBuy(upgradeId: string): void {
    if (this.phase !== 'idle') return;
    const known = this.gameData.upgrades.some((upgrade) => upgrade.id === upgradeId);
    const before = { wallet: this.session.getCurrency(), level: known ? this.session.getUpgradeLevel(upgradeId) : 0 };
    const result = this.session.buyUpgrade(upgradeId);
    this.showToast(buyResultToast(this.gameData, result, before));
    this.refresh();
  }

  /** 출격 요청 (E 키 / 출격 버튼). 선택이 없으면 안내만 한다 */
  private requestDepart(): void {
    if (this.phase !== 'idle') return;
    const selectedId = this.session.selectedCharacterId;
    if (selectedId === null) {
      this.showToast({ text: UI_TEXT.departHintNeedSelect, kind: 'warn' });
      return;
    }
    this.view?.hideReturnBanner();
    this.view?.setShopOpen(false);
    this.returnBannerPending = false;
    const entry = this.session.dialogue.pick('beforeDeparture', { selectedCharacterId: selectedId, outcome: null });
    this.playDialogue(entry === null ? [] : entry.lines, 'departing', () => this.leaveForDungeon());
  }

  /** 화면을 어둡게 한 뒤 출격한다 */
  private leaveForDungeon(): void {
    this.setPhase('leaving');
    this.screen?.classList.add('is-leaving');
    const generation = this.generation;
    const camera = this.cameras.main;
    camera.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      if (generation === this.generation) this.startDungeon();
    });
    const [r, g, b] = HUB_FX.fadeRgb;
    camera.fade(HUB_FX.departFadeMs, r, g, b, true);
  }

  private startDungeon(): void {
    let launch: RunLaunchInfo;
    try {
      launch = this.session.startRun();
    } catch (error) {
      console.error('[HubScene] 출격하지 못했습니다', error);
      this.screen?.classList.remove('is-leaving');
      this.cameras.main.resetFX();
      this.setPhase('idle');
      return;
    }
    this.scene.start(SceneKeys.Dungeon, { launch } satisfies DungeonSceneData);
  }

  private handleResetSave(): void {
    if (this.phase !== 'idle') return;
    this.session.resetSave();
    this.scene.restart();
  }

  /** 디버그 명령(지갑·강화·저장 초기화)으로 저장이 바뀌었다 */
  private handleSaveChanged(): void {
    this.refresh();
  }

  // -------------------------------------------------------------------------
  // 화면
  // -------------------------------------------------------------------------

  private setPhase(phase: HubPhase): void {
    this.phase = phase;
    this.keyInput?.setEnabled(phase === 'idle');
    if (this.screen !== null) this.screen.dataset.phase = phase;
    this.refresh();
  }

  /** 세션 상태로 화면(HubView)과 배경(SD 캐릭터 자리)을 다시 그린다 */
  private refresh(): void {
    const view = this.view;
    if (view === null) return;
    const snapshot = readHubSnapshot(this.session);
    view.update(
      buildHubViewState(this.gameData, snapshot, {
        busy: this.phase !== 'idle',
        portraitUrl: (id) => this.portraitUrl(id),
      }),
    );
    this.backdrop?.setCharacters(snapshot.selectedId, snapshot.keeperId);
  }

  private scheduleReturnBannerHide(): void {
    this.returnBannerPending = false;
    const generation = this.generation;
    this.time.delayedCall(HUB_FX.returnBannerHoldMs, () => {
      if (generation === this.generation) this.view?.hideReturnBanner();
    });
  }

  private showToast(toast: HubToast): void {
    this.toasts?.show(toast.text, toast.kind, HUB_FX.toastMs);
  }

  /** LD 포트레이트 data URL (텍스처가 없으면 빈 문자열 → 이름 첫 글자 대체 표시) */
  private portraitUrl(characterId: string): string {
    const cached = this.portraitUrls.get(characterId);
    if (cached !== undefined) return cached;
    const url = getPortraitDataUrl(this.textures, characterId) ?? '';
    this.portraitUrls.set(characterId, url);
    return url;
  }

  // -------------------------------------------------------------------------
  // 정리
  // -------------------------------------------------------------------------

  private handleShutdown(): void {
    this.generation += 1;
    this.phase = 'arriving';
    this.returnBannerPending = false;
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.handleShutdown, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.handleShutdown, this);
    this.game.events.off(DEBUG_EVENTS.saveChanged, this.handleSaveChanged, this);
    this.keyInput?.destroy();
    this.keyInput = null;
    this.dialogueBox?.destroy();
    this.dialogueBox = null;
    this.toasts?.destroy();
    this.toasts = null;
    this.view?.destroy();
    this.view = null;
    this.backdrop?.destroy();
    this.backdrop = null;
    UIRoot.tryGet()?.removeScreen(HUB_SCREEN);
    this.screen = null;
    this.portraitUrls.clear();
  }
}
