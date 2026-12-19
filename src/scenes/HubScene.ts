/**
 * HubScene — 물거울 찻집 (허브).
 *
 * 화면: HubBackdrop(캔버스 배경: 창·물거울·찻상·SD 캐릭터·여우비) + HubView(DOM: LD 포트레이트·카드·상점·출격)
 *       + DialogueBox(하단 VN 대화창, hubView.dialogueHost) + Toasts(알림).
 *
 * 흐름
 *  1. 입장: session.applyDefaultSelection() (첫 방문은 선택 없음 = playerChoice / 이후 직전 지킴이 = previousKeeper)
 *     → session.consumePendingReturn() (귀환 정산 1회, grantAt = returnOnce) → 정산 배너
 *     → dialogue.pickHubArrival(arrivalDialogueContext): 귀환이면 이번 런 출격자(정산 결과의 characterId)의
 *       return 대사(returnReplacesHubEnter), 아니면 현재 선택으로 hubEnter 대사(cycleMatching).
 *  2. 대기(idle): 캐릭터 선택(바뀔 때 characterSelect 대사) · 대화(초상화 클릭·대화 키 — 허브 라인 한 줄, cyclePerCharacter)
 *     · 강화 구매(강화 상점 서랍 — 성공·재화 부족·최대 강화 알림) · 저장 초기화(서랍 아래, 허브 재시작).
 *     강화 구매는 마지막으로 그린 상점 행의 조건(강화·현재 단계·구매할 단계·비용·구매 가능)으로 산다(hubViewModel.buyFromShop).
 *     구매 순간 최신 저장(읽기 복구·다른 탭의 변경)과 조건이 다르거나, 그 구매 거래가 원본을 따르며 기록하지 못한 진행을
 *     버렸으면 사지 않고 '강화 정보가 바뀌었어요' 안내 뒤 최신 값으로 다시 그린다. 그 입력은 재시도하지 않는다 — 다시 사려면
 *     갱신된 상점을 보고 새로 눌러야 하고, 취소 뒤 HUB_INPUT_GUARD.buyChangedQuietMs 안의 구매 입력(더블클릭·연타의 다음 입력)은
 *     버린다(buyInputQuiet — 마우스·키보드·터치 공통). 조건이 같으면 입력 한 번에 산다.
 *  3. 출격: 상호작용 키(meta.rules.defaultKeys.interact) 또는 출격 버튼 → (상점 서랍 닫기) beforeDeparture 대사
 *     → 화면(캔버스·DOM) 어둡게 → session.startRun() → DungeonScene({ launch }).
 *  대사가 재생되는 동안은 busy(버튼 비활성) + 키 입력 차단. 대사가 0줄이면 바로 다음 단계로 넘어간다.
 *
 * 키보드 — 마우스 없이 모두 조작할 수 있다 (키 배치는 systems/hubKeys, 해석·가드는 hubViewModel 의 순수 함수,
 * 키캡은 HubView 가 그린다):
 *  - 서랍 닫힘: 이동 왼쪽/오른쪽 키·←/→ = 이전/다음 캐릭터 선택, 공격 키 = 선택한 캐릭터와 대화,
 *    상호작용 키 = 출격, Q = 강화 상점 서랍 열기.
 *  - 서랍 열림: 이동 위/아래 키·↑/↓ = 강화 항목 고르기, 상호작용 키·Enter = 고른 항목 강화(출격하지 않는다),
 *    Q·Esc = 서랍 닫기. 선택·대화 키는 그대로 받는다.
 *  - 가드: idle 에 들어온 뒤 HUB_INPUT_GUARD.settleMs 동안 확정 키(출격·대화·구매)를 버리고, 출격 키는 귀환 정산
 *    배너가 사라질 때까지 더 기다린다 (결과 화면·대사를 넘기던 연타가 곧바로 재출격으로 새지 않게).
 *  - 조용한 구간: idle 에서 누른 출격 키는 버려져도 시각을 기록하고(pressHubKey), 출격 키는 직전 기록에서
 *    HUB_INPUT_GUARD.departQuietMs 가 지난 뒤 새로 누른 것만 출격한다 — 가드·배너가 끝난 뒤에도 이어진 연타로는
 *    출격하지 않는다. 대사·연출 중 키와 자동 반복은 기록하지 않는다. 출격 버튼(마우스)·서랍 안 구매·대화 키는 대상이 아니다.
 *  - 터치·펜의 출격·대화·구매 탭도 같은 가드를 거친다. 출격 탭과 출격 키는 한 기록을 쓰고,
 *    정지한 시간은 idle·출격 가드에서 뺀다. 마우스 클릭은 기존처럼 바로 처리한다.
 *  - 구매 취소 뒤 조용한 구간: 구매 입력이 'changed' 로 취소되면 그 시각을 기록하고, HUB_INPUT_GUARD.buyChangedQuietMs 가
 *    지나기 전의 구매 입력(값 버튼 클릭·서랍 안 구매 키)은 버리며 시각을 갱신한다(handleBuy — buyInputQuiet).
 *  - 대사 진행: 대화창 기본 진행 키(Space·Enter·NumpadEnter)에 데이터의 상호작용·공격 키를 더한다 (hubDialogueAdvanceCodes).
 *  키는 window keydown 을 버블 단계에서 듣는다 — 대사 중에는 대화창이 capture 단계에서 먼저 가로챈다.
 *
 * 저장: 다른 탭이 저장을 바꾸면(SaveManager.onExternalChange — 다시 읽은 직후 동기 알림) 화면을 다시 그린다.
 *       저장소 읽기가 복구되어 SaveManager 가 원본을 다시 읽은 경우도 같은 알림으로 다시 그린다.
 *       저장할 수 없거나(canPersist = false — 메모리 저장소·쓰기 실패·저장소 읽기 실패(lastReadFailed: 원본은 건드리지 않고
 *       이번 세션에만 기록한다는 문구)) 저장 데이터를 복구했으면(loadIssues·backupKey) 페이지 세션당 한 번 알린다.
 * 디버그: game.events 의 DEBUG_EVENTS.saveChanged(지갑·강화 변경)를 받으면 화면을 다시 그린다.
 * E2E: 허브 화면 요소(.ss-screen[data-screen="hub"])의 data-phase 로 진행 단계를 노출한다
 *      (arriving | idle | dialogue | departing | leaving — idle 이 아니면 입력을 받지 않는다).
 *      data-depart-key(ready | wait)는 상호작용 키를 지금 한 번 누르면 출격 절차가 시작되는지 알려 준다 — idle 이고 서랍이 닫혀 있고
 *      가드·정산 배너·조용한 구간을 지났으며 선택한 캐릭터가 있을 때 ready, 그 밖에는 wait (첫 방문·저장 초기화 직후처럼
 *      선택이 없으면 출격 키는 선택 안내만 띄우므로 wait). 서랍을 여닫으면(키·[강화 상점]·닫기 버튼 어느 쪽이든) 같은 태스크
 *      안에 값이 따라 바뀐다 (HubView 의 onShopToggle 알림).
 *      강화 상점은 평소 닫혀 있다 — .ss-hub__shop-toggle 로 연 뒤 .ss-hub__upgrade[data-upgrade] .ss-hub__buy 를 누른다.
 *
 * 정리: SHUTDOWN(재시작·던전 전환)·DESTROY 에서 DOM 화면·대화창·알림·키 입력·이벤트 구독(저장 외부 변경 포함)을 모두
 * 해제한다. SaveManager 자체(dispose)는 세션 소유라 건드리지 않는다.
 * 씬 인스턴스는 재시작 때 재사용되므로 create() 가 상태를 새로 만들고, 비동기 후속 처리(대사 종료·페이드)는
 * 세대 번호(generation)로 무효화한다.
 */
import * as Phaser from 'phaser';
import type { GameData } from '../types/gameData';
import { HubBackdrop } from '../render/HubBackdrop';
import { DEBUG_EVENTS } from '../systems/DebugBridge';
import { GameSession } from '../systems/GameSession';
import type { ReturnSummary, RunLaunchInfo } from '../systems/GameSession';
import { isEditableTarget, keyLabel } from '../systems/InputManager';
import { InputMode, pointerKindOf } from '../systems/InputMode';
import { getPortraitDataUrl } from '../systems/TextureBridge';
import { DialogueBox } from '../ui/DialogueBox';
import { eventLines, individualLines, type PresentedLine } from '../ui/dialogueExpressions';
import { HubView } from '../ui/HubView';
import { Toasts } from '../ui/Toasts';
import { UiClock } from '../ui/UiClock';
import { UIRoot } from '../ui/UIRoot';
import { UI_TEXT } from '../ui/strings';
import type { HubUpgradeRow } from '../ui/uiTypes';
import type { HubKeyAction, HubKeyMap, HubKeyState, HubToast, SaveNoticeLog } from './hubViewModel';
import {
  EMPTY_SAVE_NOTICE_LOG,
  arrivalDialogueContext,
  buildHubKeyMap,
  buildHubViewState,
  buildReturnBanner,
  buyFromShop,
  buyInputQuiet,
  departKeyReady,
  hubCharacters,
  hubDialogueAdvanceCodes,
  hubKeyCaps,
  isHubKey,
  nextSaveNotices,
  pressHubAction,
  pressHubKey,
  readHubSnapshot,
  readSaveStatus,
  resolveSpeakerInfo,
  speakerHighlightId,
  stepCharacterSelection,
  stepShopFocus,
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
  /** 저장 상태 알림 표시 시간 (놓치지 않게 일반 알림보다 길게) */
  saveNoticeMs: 5200,
} as const;

/**
 * 구매 취소 가드 시계 (ms). 입력이 오는 순간의 실제 경과 시간으로 재도록 performance.now 를 쓴다
 * (씬 시계 time.now 는 마지막 프레임 시각이라 한 프레임만큼 어긋날 수 있다).
 */
function guardClockMs(): number {
  return performance.now();
}

export class HubScene extends Phaser.Scene {
  /** 이번 페이지 세션에 이미 띄운 저장 알림 (씬을 다시 시작해도 유지 — 같은 알림은 한 번만) */
  private static saveNoticeLog: SaveNoticeLog = EMPTY_SAVE_NOTICE_LOG;

  private session!: GameSession;
  private gameData!: Readonly<GameData>;
  private backdrop: HubBackdrop | null = null;
  private view: HubView | null = null;
  private dialogueBox: DialogueBox | null = null;
  private toasts: Toasts | null = null;
  private screen: HTMLElement | null = null;
  /** 서랍 상태별 키 배치 (입장마다 데이터 키로 새로 만든다) */
  private keyMap: HubKeyMap | null = null;
  /** 캐릭터 id → 포트레이트 data URL (입장마다 새로 채운다) */
  private readonly portraitUrls = new Map<string, string>();
  private phase: HubPhase = 'arriving';
  private readonly inputClock = new UiClock();
  /** 재개 첫 update 에 복원할 씬 타이머의 정지 여부. null 이면 복원할 값이 없다. */
  private clockBeforeResume: boolean | null = null;
  private needsFreshPointer = false;
  /** 이번 idle 에 들어온 시각 (inputClock, idle 이 아니면 null) — 확정 가드의 기준 */
  private idleSinceMs: number | null = null;
  /** idle 에서 마지막 출격 키·탭 시각 (inputClock, 버려진 입력 포함, 입장마다 null) — 조용한 구간의 기준 */
  private lastDepartKeyAtMs: number | null = null;
  /** 강화 상점 키보드 커서 (data.upgrades 순서의 위치, 항목이 없으면 null) */
  private shopFocusIndex: number | null = null;
  /** 마지막으로 화면에 그린 강화 상점 행 (refresh 마다 바뀐다) — 구매 입력은 이 행에 보인 조건으로 산다 */
  private shownUpgrades: readonly HubUpgradeRow[] = [];
  /**
   * 구매 입력이 마지막으로 'changed' 로 취소됐거나, 그 뒤 조용한 구간 안이라 버려진 시각 (guardClockMs, 입장마다 null).
   * 여기서 HUB_INPUT_GUARD.buyChangedQuietMs 가 지나기 전의 구매 입력은 버린다 (buyInputQuiet). 구매를 판단하면(취소 아님) null
   */
  private lastBuyChangedAtMs: number | null = null;
  /** create / SHUTDOWN 마다 늘어난다 — 지난 입장의 비동기 후속 처리를 무시하기 위한 번호 */
  private generation = 0;
  /** 입장 대사가 끝나면 감출 정산 배너가 떠 있는가 */
  private returnBannerPending = false;
  /** 화면 요소 data-depart-key 에 마지막으로 쓴 값 (바뀔 때만 쓴다) */
  private departKeyState = '';
  /** 다른 탭 저장 변경 구독 해제 */
  private offExternalChange: (() => void) | null = null;

  constructor() {
    super({ key: SceneKeys.Hub });
  }

  create(): void {
    this.generation += 1;
    this.phase = 'arriving';
    this.idleSinceMs = null;
    this.lastDepartKeyAtMs = null;
    this.returnBannerPending = false;
    this.departKeyState = '';
    this.shownUpgrades = [];
    this.lastBuyChangedAtMs = null;
    this.portraitUrls.clear();

    this.session = GameSession.get();
    this.gameData = this.session.data;
    const rules = this.gameData.meta.rules;
    const ui = UIRoot.get();
    const keyMap = buildHubKeyMap(rules);
    this.keyMap = keyMap;

    this.backdrop = new HubBackdrop(this, this.gameData, ui.layout);
    this.screen = ui.createScreen(HUB_SCREEN);
    this.screen.dataset.phase = this.phase;
    this.screen.addEventListener('pointerdown', this.onScreenPointerDown, true);
    this.screen.addEventListener('click', this.onScreenClick, true);
    this.view = new HubView(
      this.screen,
      {
        onSelect: (id) => this.handleSelect(id),
        onTalk: (id) => this.handleTalk(id),
        onBuy: (id) => this.handleBuy(id),
        onDepart: () => this.requestDepart(),
        onResetSave: () => this.handleResetSave(),
        // 서랍이 열리거나 닫힌 직후(버튼 클릭 포함) 같은 태스크 안에서 data-depart-key 를 다시 맞춘다
        onShopToggle: () => this.syncDepartKeyState(),
      },
      { departKeyLabel: keyLabel(rules.defaultKeys.interact), keyCaps: hubKeyCaps(keyMap, keyLabel) },
    );
    this.shopFocusIndex = stepShopFocus(null, 1, this.gameData.upgrades.length);
    this.view.setShopFocus(this.focusedUpgradeId());
    this.dialogueBox = new DialogueBox(
      this.view.dialogueHost,
      (speakerId) => resolveSpeakerInfo(this.gameData, speakerId, (id) => this.portraitUrl(id) || null),
      { advanceCodes: hubDialogueAdvanceCodes(rules) },
    );
    this.toasts = new Toasts(this.screen);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.handleShutdown, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.handleShutdown, this);
    this.events.on(Phaser.Scenes.Events.PAUSE, this.handlePause, this);
    this.events.on(Phaser.Scenes.Events.RESUME, this.handleResume, this);
    this.game.events.on(DEBUG_EVENTS.saveChanged, this.handleSaveChanged, this);
    // 버블 단계: 대사 재생 중에는 대화창이 capture 단계에서 키를 먼저 가로챈다
    window.addEventListener('keydown', this.onKeyDown);
    this.offExternalChange = this.session.save.onExternalChange(this.handleExternalSaveChange);

    // 입장 처리 순서(정책): 기본 선택 → 귀환 정산 1회
    this.session.applyDefaultSelection();
    const summary = this.session.consumePendingReturn();
    this.refresh();
    if (summary !== null) {
      this.view.showReturnBanner(buildReturnBanner(this.gameData, summary));
      this.returnBannerPending = true;
    }
    this.syncDepartKeyState();

    const [r, g, b] = HUB_FX.fadeRgb;
    this.cameras.main.fadeIn(HUB_FX.fadeInMs, r, g, b);
    const generation = this.generation;
    this.time.delayedCall(HUB_FX.arrivalDialogueDelayMs, () => {
      if (generation === this.generation) this.playArrivalDialogue(summary);
    });
  }

  override update(_time: number, delta: number): void {
    if (this.inputClock.paused) return;
    this.backdrop?.update(this.clockBeforeResume === null ? delta : 0);
    this.restoreSceneClock();
    this.syncDepartKeyState();
  }

  private handlePause(): void {
    this.inputClock.setPaused(true);
    this.needsFreshPointer = true;
    this.dialogueBox?.setPaused(true);
    this.toasts?.setPaused(true);
    this.syncDepartKeyState();
  }

  private handleResume(): void {
    // Phaser Clock.update 가 이 씬의 update 보다 먼저 실행된다. 복귀 첫 delta 가
    // 입장 대사·정산 배너의 남은 시간을 소진하지 않도록 한 프레임만 타이머를 막는다.
    this.clockBeforeResume ??= this.time.paused;
    this.time.paused = true;
    this.inputClock.setPaused(false);
    this.dialogueBox?.setPaused(false);
    this.toasts?.setPaused(false);
    this.syncDepartKeyState();
  }

  private restoreSceneClock(): void {
    if (this.clockBeforeResume === null) return;
    this.time.paused = this.clockBeforeResume;
    this.clockBeforeResume = null;
  }

  // -------------------------------------------------------------------------
  // 흐름
  // -------------------------------------------------------------------------

  /** 입장 대사: 귀환이면 이번 런 출격자의 return(정산 결과), 아니면 현재 선택의 hubEnter */
  private playArrivalDialogue(summary: ReturnSummary | null): void {
    const picked = this.session.dialogue.pickHubArrival(arrivalDialogueContext(summary, this.session.selectedCharacterId));
    this.playDialogue(picked.flatMap(({ entry }) => eventLines(entry)), 'dialogue', () => {
      this.setPhase('idle');
      if (this.returnBannerPending) this.scheduleReturnBannerHide();
    });
  }

  /** 대사를 재생하고 끝나면(완료·건너뛰기) onDone. 0줄이면 바로 onDone */
  private playDialogue(lines: readonly PresentedLine[], phase: 'dialogue' | 'departing', onDone: () => void): void {
    const box = this.dialogueBox;
    if (box === null || lines.length === 0) {
      onDone();
      return;
    }
    this.setPhase(phase);
    const generation = this.generation;
    box
      .play(lines.map(({ line }) => line), {
        skippable: this.gameData.hub.dialoguePolicy.skipAllowed,
        onLine: (line, index) => this.view?.setSpeaker(speakerHighlightId(this.gameData, line.speakerId), lines[index].expression),
      })
      .then(() => {
        if (generation !== this.generation) return;
        this.view?.setSpeaker(null);
        onDone();
      })
      .catch((error: unknown) => {
        console.error('[HubScene] 대사 종료 처리 중 오류', error);
        if (generation === this.generation) {
          this.view?.setSpeaker(null);
          this.setPhase('idle');
        }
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
    this.playDialogue(eventLines(entry), 'dialogue', () => this.setPhase('idle'));
  }

  private handleTalk(characterId: string): void {
    if (this.phase !== 'idle') return;
    const line = this.session.dialogue.nextHubLine(characterId);
    this.playDialogue(individualLines(this.gameData.characters, line), 'dialogue', () => this.setPhase('idle'));
  }

  private handleBuy(upgradeId: string): void {
    if (this.phase !== 'idle') return;
    // 직전 구매가 취소된 뒤 조용한 구간 안의 구매 입력(더블클릭·연타의 다음 입력 — 마우스·키보드·터치 공통, 어느 줄이든)은 버린다.
    // 다시 그린 상점을 사람이 아직 보지 못했을 수 있다. 버린 입력도 시각을 남겨, 연타가 이어지는 동안은 계속 버린다
    const now = guardClockMs();
    if (!buyInputQuiet(this.lastBuyChangedAtMs, now)) {
      this.lastBuyChangedAtMs = now;
      return;
    }
    const index = this.gameData.upgrades.findIndex((upgrade) => upgrade.id === upgradeId);
    // 마우스로 산 항목에도 키보드 커서를 옮겨 둔다 (이어서 키로 사면 같은 항목)
    if (index >= 0 && index !== this.shopFocusIndex) {
      this.shopFocusIndex = index;
      this.view?.setShopFocus(upgradeId);
    }
    // 마지막으로 그린 행의 조건으로 산다 — 구매 순간의 최신 조건(읽기 복구·다른 탭의 변경 반영)과 다르거나 그 거래가 기록하지 못한
    // 진행을 버렸으면 사지 않고 안내한다. 어느 쪽이든 곧바로 다시 그려 최신 잔액·단계·비용을 보여 준다.
    // 이 입력은 보관하거나 재시도하지 않는다 (다시 사려면 새 입력). 취소했으면 그 시각부터 조용한 구간을 재고, 판단했으면 푼다
    const { purchase, toast } = buyFromShop(this.session, this.shownUpgrades, upgradeId);
    this.lastBuyChangedAtMs = purchase?.kind === 'changed' ? now : null;
    this.showToast(toast);
    this.refresh();
  }

  /** 출격 요청 (상호작용 키 / 출격 버튼). 선택이 없으면 안내만 한다 */
  private requestDepart(): void {
    if (this.phase !== 'idle') return;
    const selectedId = this.session.selectedCharacterId;
    if (selectedId === null) {
      this.showToast({ text: UI_TEXT.departHintNeedSelect, kind: 'warn' });
      return;
    }
    this.view?.hideReturnBanner();
    this.returnBannerPending = false;
    const entry = this.session.dialogue.pick('beforeDeparture', { selectedCharacterId: selectedId, outcome: null });
    this.playDialogue(eventLines(entry), 'departing', () => this.leaveForDungeon());
    // 서랍은 단계가 idle 을 벗어난 뒤에 닫는다 (같은 태스크라 화면에는 함께 반영된다) — 닫힘 알림(onShopToggle)이
    // 아직 idle 인 상태를 보고 data-depart-key 를 잠깐 ready 로 쓰지 않게
    this.view?.setShopOpen(false);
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

  /** 다른 탭이 저장을 바꿨다 (SaveManager 가 저장소를 다시 읽은 직후 동기로 부른다) */
  private readonly handleExternalSaveChange = (): void => {
    this.refresh();
  };

  // -------------------------------------------------------------------------
  // 터치·키보드
  // -------------------------------------------------------------------------

  private readonly onScreenPointerDown = (event: PointerEvent): void => {
    // 정지 전부터 누른 손가락의 늦은 클릭을 두 번째 손가락이 허용하지 않도록 한다.
    if (!this.inputClock.paused && event.isPrimary && event.button === 0) this.needsFreshPointer = false;
  };

  /** 화면 전환 직전까지 누르던 손가락의 늦은 click 은 버린다. 동작은 기존 click 리스너에서만 한 번 실행한다. */
  private readonly onScreenClick = (event: PointerEvent): void => {
    if (this.inputClock.paused || (this.needsFreshPointer && event.detail > 0)) {
      event.stopImmediatePropagation();
      return;
    }
    // 표시 배치는 400ms 늦게 바뀔 수 있다. click 이 MouseEvent 인 환경에서는 직전 pointerdown 을 본다.
    const kind = pointerKindOf(event.pointerType) ?? InputMode.tryGet()?.lastPointerKind;
    if (kind !== 'touch' || !(event.target instanceof Element) || !this.view) return;
    const action = event.target.closest<HTMLElement>('[data-hub-confirm]')?.dataset.hubConfirm;
    if (action !== 'depart' && action !== 'talk' && action !== 'buy') return;
    const press = pressHubAction(action, this.keyState(this.view));
    this.lastDepartKeyAtMs = press.lastDepartKeyAtMs;
    if (press.action === null) event.stopImmediatePropagation();
    this.syncDepartKeyState();
  };

  /** 허브 키 입력 (window keydown, 버블 단계) */
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const keyMap = this.keyMap;
    const view = this.view;
    if (this.inputClock.paused || keyMap === null || view === null) return;
    // 브라우저 단축키(Ctrl+R 등)와 글자 입력 중인 요소는 건드리지 않는다
    if (event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) return;
    if (!isHubKey(keyMap, event.code)) return;
    event.preventDefault();
    // 자동 반복은 새 입력이 아니다 (꾹 누른 출격·구매 키가 연달아 실행되지 않게) — 출격 키 기록에도 넣지 않는다
    if (event.repeat) return;
    // 직전 기록으로 동작을 정한 뒤 이 입력을 기록한다 (idle 에서 누른 출격 키는 버려져도 기록 → 이어진 연타는 출격하지 않는다)
    const press = pressHubKey(keyMap, event.code, this.keyState(view));
    this.lastDepartKeyAtMs = press.lastDepartKeyAtMs;
    if (press.action !== null) this.runKeyAction(press.action);
    this.syncDepartKeyState();
  };

  /**
   * 키 해석에 쓰는 지금 허브 상태 (키 입력과 data-depart-key 표시가 같은 값을 본다).
   * 선택 여부(hasSelectedCharacter)는 표시(departKeyReady)만 본다 — 선택 없이 누른 출격 키는 requestDepart 가 선택 안내로 답한다.
   */
  private keyState(view: HubView): HubKeyState {
    return {
      idleSinceMs: this.phase === 'idle' && !this.inputClock.paused ? this.idleSinceMs : null,
      nowMs: this.inputClock.now(),
      shopOpen: view.isShopOpen,
      returnBannerVisible: view.isReturnBannerVisible,
      lastDepartKeyAtMs: this.lastDepartKeyAtMs,
      hasSelectedCharacter: this.session.selectedCharacterId !== null,
    };
  }

  /** 해석한 키 동작을 마우스와 같은 경로로 실행한다 */
  private runKeyAction(action: HubKeyAction): void {
    const view = this.view;
    if (view === null) return;
    switch (action) {
      case 'selectPrev':
      case 'selectNext': {
        const ids = hubCharacters(this.gameData).map((def) => def.id);
        const next = stepCharacterSelection(ids, this.session.selectedCharacterId, action === 'selectPrev' ? -1 : 1);
        if (next !== null) this.handleSelect(next);
        return;
      }
      case 'talk': {
        const selectedId = this.session.selectedCharacterId;
        if (selectedId === null) this.showToast({ text: UI_TEXT.talkNeedSelect, kind: 'warn' });
        else this.handleTalk(selectedId);
        return;
      }
      case 'depart':
        this.requestDepart();
        return;
      case 'openShop':
        view.setShopOpen(true);
        return;
      case 'closeShop':
        view.setShopOpen(false);
        return;
      case 'shopPrev':
      case 'shopNext':
        this.shopFocusIndex = stepShopFocus(this.shopFocusIndex, action === 'shopPrev' ? -1 : 1, this.gameData.upgrades.length);
        view.setShopFocus(this.focusedUpgradeId());
        return;
      case 'buy': {
        const upgradeId = this.focusedUpgradeId();
        if (upgradeId !== null) this.handleBuy(upgradeId);
        return;
      }
      default: {
        const unknownAction: never = action;
        console.warn('[HubScene] 처리하지 않는 허브 키 동작입니다', unknownAction);
      }
    }
  }

  /** 키보드 커서가 놓인 강화 id */
  private focusedUpgradeId(): string | null {
    const index = this.shopFocusIndex;
    return index === null ? null : (this.gameData.upgrades[index]?.id ?? null);
  }

  /**
   * 상호작용 키를 지금 한 번 누르면 출격 절차가 시작되는지 화면 요소 data-depart-key 로 노출한다 (ready | wait, 바뀔 때만 쓴다).
   * 매 프레임(update)과 키 입력·단계 전환·서랍 여닫기(HubView 의 onShopToggle — 버튼 클릭 포함) 직후에 맞춘다 —
   * 조용한 구간은 시간이 지나면 저절로 풀리고, 선택한 캐릭터는 씬 밖(디버그 브리지의 session)에서도 바뀔 수 있으므로
   * 매 프레임 확인한다. 화면이나 뷰가 없으면(뷰를 만드는 도중·정리 뒤에 온 알림) 아무것도 하지 않는다.
   */
  private syncDepartKeyState(): void {
    const screen = this.screen;
    const view = this.view;
    if (screen === null || view === null) return;
    const state = departKeyReady(this.keyState(view)) ? 'ready' : 'wait';
    if (state === this.departKeyState) return;
    this.departKeyState = state;
    screen.dataset.departKey = state;
  }

  // -------------------------------------------------------------------------
  // 화면
  // -------------------------------------------------------------------------

  private setPhase(phase: HubPhase): void {
    // 확정 키 가드의 기준 시각: idle 로 들어오는 순간 (idle 을 다시 설정해도 바뀌지 않는다)
    if (phase !== 'idle') this.idleSinceMs = null;
    else if (this.phase !== 'idle' || this.idleSinceMs === null) this.idleSinceMs = this.inputClock.now();
    this.phase = phase;
    if (this.screen !== null) this.screen.dataset.phase = phase;
    this.refresh();
    this.syncDepartKeyState();
  }

  /** 세션 상태로 화면(HubView)과 배경(SD 캐릭터 자리)을 다시 그리고, 저장 상태 알림을 확인한다 */
  private refresh(): void {
    const view = this.view;
    if (view === null) return;
    const snapshot = readHubSnapshot(this.session);
    const state = buildHubViewState(this.gameData, snapshot, {
      busy: this.phase !== 'idle',
      portraitUrl: (id) => this.portraitUrl(id),
    });
    view.update(state);
    // 구매 입력이 비교할 '화면에 보인 조건' — 방금 그린 행 그대로
    this.shownUpgrades = state.upgrades;
    this.backdrop?.setCharacters(snapshot.selectedId, snapshot.keeperId);
    // 입장 대사를 고르기(입장 후 첫 저장 쓰기) 전에는 원본 백업·쓰기 실패 여부를 아직 모른다
    if (this.phase !== 'arriving') this.showSaveNotices();
  }

  /** 저장할 수 없음·저장 데이터 복구 알림 (페이지 세션당 한 번) */
  private showSaveNotices(): void {
    const toasts = this.toasts;
    if (toasts === null) return;
    const next = nextSaveNotices(readSaveStatus(this.session.save), HubScene.saveNoticeLog);
    HubScene.saveNoticeLog = next.log;
    for (const toast of next.toasts) toasts.show(toast.text, toast.kind, HUB_FX.saveNoticeMs);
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
    this.idleSinceMs = null;
    this.lastDepartKeyAtMs = null;
    this.returnBannerPending = false;
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.handleShutdown, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.handleShutdown, this);
    this.events.off(Phaser.Scenes.Events.PAUSE, this.handlePause, this);
    this.events.off(Phaser.Scenes.Events.RESUME, this.handleResume, this);
    this.screen?.removeEventListener('pointerdown', this.onScreenPointerDown, true);
    this.screen?.removeEventListener('click', this.onScreenClick, true);
    this.inputClock.setPaused(false);
    this.needsFreshPointer = false;
    this.restoreSceneClock();
    this.game.events.off(DEBUG_EVENTS.saveChanged, this.handleSaveChanged, this);
    window.removeEventListener('keydown', this.onKeyDown);
    // 구독만 해제한다 — SaveManager(세션 소유)의 dispose 는 부르지 않는다
    this.offExternalChange?.();
    this.offExternalChange = null;
    this.keyMap = null;
    this.shopFocusIndex = null;
    this.shownUpgrades = [];
    this.lastBuyChangedAtMs = null;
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
    this.departKeyState = '';
    this.portraitUrls.clear();
  }
}
