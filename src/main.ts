/**
 * 진입점 — 데이터 검증 → 화면 레이아웃 → Phaser 게임 생성 → DOM UI 레이어 → 디버그 브리지.
 *
 * - 게임 데이터(SSOT: src/data/sunshower_mvp.json)가 검증에 실패하면 Phaser 를 만들지 않고
 *   문제 목록을 DOM 오류 화면으로 보여 준다 (기획자가 JSON 을 고치다 깨뜨린 경우를 바로 알 수 있도록).
 * - 캔버스 해상도 = 방 크기(meta.rules.roomSizePx) × 월드 배율 + HUD 여백 (src/config/layout.ts).
 * - SD/타일은 meta.art.pixelFilter('nearest') 에 따라 pixelArt 렌더링, LD 포트레이트·HUD 는 DOM 레이어에서 그린다.
 * - 페이지를 떠나기 직전(pagehide·숨김 전환)에 기록하지 못한 저장 변경을 SaveManager.flush 로 한 번 더 확인해 기록한다.
 * - 화면·입력 기반(installScreenFoundation): 화면 좌표 레이어(ScreenLayer) → 입력 모드(InputMode) → 일시정지(PauseController)
 *   → 게임 영역 제스처 보완(GestureGuard) → 오디오 잠금 해제 보완(AudioUnlock) → 크기·방향 변화 때 캔버스 다시 맞춤.
 */
import * as Phaser from 'phaser';
import { computeLayout } from './config/layout';
import { BootScene } from './scenes/BootScene';
import { DungeonScene } from './scenes/DungeonScene';
import { HubScene } from './scenes/HubScene';
import { buildHubKeyMap, hubDialogueAdvanceCodes, isHubKey } from './scenes/hubViewModel';
import type { Rules } from './types/gameData';
import { installAudioUnlock } from './systems/AudioUnlock';
import { DataError, DataManager, formatDataProblems } from './systems/DataManager';
import { DebugBridge } from './systems/DebugBridge';
import { GameSession } from './systems/GameSession';
import { installGestureGuard } from './systems/GestureGuard';
import { buildBindings } from './systems/InputManager';
import { InputMode } from './systems/InputMode';
import { PauseController } from './systems/PauseController';
import { DIALOGUE_DEFAULT_ADVANCE_CODES } from './ui/DialogueBox';
import { RESULT_DEFAULT_CONFIRM_CODES } from './ui/ResultOverlay';
import { ScreenLayer } from './ui/ScreenLayer';
import { UIRoot } from './ui/UIRoot';

/** 캔버스 바탕색 (렌더링 전용 값, index.html 배경과 같은 색) */
const CANVAS_BACKGROUND = '#070b16';

/** 화면 좌표 레이어 요소 id (index.html) */
const SCREEN_LAYER_ID = 'screen-layer';

/** 치명적 오류 화면 문구 (UI 라벨) */
const FATAL_TEXT = {
  dataTitle: '게임 데이터를 불러오지 못했습니다',
  bootTitle: '게임을 시작하지 못했습니다',
  hint: 'src/data/sunshower_mvp.json 을 확인한 뒤 새로고침하세요. 자세한 내용은 개발자 도구 콘솔에도 있습니다.',
} as const;

/** Phaser 없이 DOM 으로 오류 내용을 보여 준다 (탭 제목도 오류 제목으로 바꿔 로딩 중으로 보이지 않게 한다) */
function showFatalError(title: string, detail: string): void {
  document.title = title;
  const host = document.getElementById('app') ?? document.body;
  const panel = document.createElement('div');
  panel.setAttribute('role', 'alert');
  Object.assign(panel.style, {
    position: 'absolute',
    inset: '0',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '16px',
    padding: '32px',
    background: CANVAS_BACKGROUND,
    color: '#eaf6ff',
    font: '14px/1.6 "Galmuri11", monospace',
    zIndex: '10',
    // #app 의 게임 영역 제스처 방지(user-select: none)를 풀어 오류 내용을 선택·복사할 수 있게 한다
    userSelect: 'text',
    webkitUserSelect: 'text',
  } satisfies Partial<CSSStyleDeclaration>);

  const heading = document.createElement('h1');
  heading.textContent = title;
  Object.assign(heading.style, { margin: '0', fontSize: '20px', color: '#ff9aa8' });

  const hint = document.createElement('p');
  hint.textContent = FATAL_TEXT.hint;
  Object.assign(hint.style, { margin: '0', color: '#9fb7d8' });

  const pre = document.createElement('pre');
  pre.textContent = detail;
  // 터치 기기에서도 긴 문제 목록을 세로로 스크롤할 수 있게 한다 (index.html 의 [data-touch-scroll] 규칙)
  pre.dataset.touchScroll = '';
  Object.assign(pre.style, {
    margin: '0',
    maxWidth: 'min(960px, 100%)',
    maxHeight: '60vh',
    overflow: 'auto',
    padding: '12px 16px',
    background: '#10173a',
    border: '2px solid #2a3a6b',
    whiteSpace: 'pre-wrap',
  } satisfies Partial<CSSStyleDeclaration>);

  panel.append(heading, hint, pre);
  host.append(panel);
}

function boot(): void {
  let dataManager: DataManager;
  try {
    dataManager = DataManager.get();
  } catch (error) {
    const detail =
      error instanceof DataError && error.problems.length > 0
        ? formatDataProblems(error.problems)
        : error instanceof Error
          ? error.message
          : String(error);
    console.error('[main] 게임 데이터 오류', error);
    showFatalError(FATAL_TEXT.dataTitle, detail);
    return;
  }

  const data = dataManager.data;
  document.title = `${data.meta.title} — ${data.meta.titleEn}`;
  document.documentElement.lang = data.meta.locale.split('-')[0] ?? data.meta.locale;

  const layout = computeLayout(data.meta.rules);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    width: layout.width,
    height: layout.height,
    backgroundColor: CANVAS_BACKGROUND,
    pixelArt: data.meta.art.pixelFilter === 'nearest',
    roundPixels: true,
    // 키보드는 InputManager 가 DOM keydown/keyup(event.code)으로 직접 처리한다
    input: { keyboard: false },
    disableContextMenu: true,
    banner: false,
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },
    scene: [BootScene, HubScene, DungeonScene],
  });

  UIRoot.init(game, layout);
  DebugBridge.install(game);
  installSaveFlushOnLeave();
  installScreenFoundation(game, data.meta.rules);
}

/**
 * 화면·입력 기반을 설치한다 (UIRoot 뒤, 저장 flush 리스너 등록 뒤).
 * 여기서 실패해도 게임 진행(키보드·마우스 플레이, 저장)은 막지 않도록 오류를 기록만 한다.
 */
function installScreenFoundation(game: Phaser.Game, rules: Readonly<Rules>): void {
  try {
    const app = document.getElementById('app');
    if (app === null) throw new Error('#app 요소가 없습니다.');
    const screenLayer = ScreenLayer.init(app, ensureScreenLayerElement(app));
    const inputMode = InputMode.install(app, { isGameKey: buildGameKeyFilter(rules) });
    PauseController.install(game, { screen: screenLayer, inputMode, resumeCodes: pauseResumeCodes(rules) });
    installGestureGuard(app);
    installAudioUnlock(game);
    installScaleRefit(game, screenLayer);
  } catch (error) {
    console.error('[main] 화면·입력 기반 설치 실패 (키보드·마우스 플레이는 계속된다)', error);
  }
}

/** #screen-layer 를 찾고, 없으면 #app 의 마지막 자식으로 만든다 (#ui-layer 뒤 형제) */
function ensureScreenLayerElement(app: HTMLElement): HTMLElement {
  const existing = document.getElementById(SCREEN_LAYER_ID);
  if (existing !== null) return existing;
  const el = document.createElement('div');
  el.id = SCREEN_LAYER_ID;
  app.appendChild(el);
  return el;
}

/** 중복 없이 순서대로 */
function uniqueCodes(codes: Iterable<string>): string[] {
  const out: string[] = [];
  for (const code of codes) {
    if (code.length > 0 && !out.includes(code)) out.push(code);
  }
  return out;
}

/** 일시정지 '계속하기' 키 = 결과 화면 확인 키(Enter·NumpadEnter·Space) + 데이터 상호작용 키 */
function pauseResumeCodes(rules: Readonly<Rules>): string[] {
  return uniqueCodes([...RESULT_DEFAULT_CONFIRM_CODES, rules.defaultKeys.interact]);
}

/**
 * 게임이 쓰는 키인가 (입력 모드를 keys 로 바꾸는 키) — 던전 키 바인딩(데이터 키 + 보조 키), 찻집 키 배치(데이터 키 + 허브 보조 키,
 * 서랍 닫기 Escape 포함), 대화 진행 키, 결과 확인 키, 일시정지 재개 키의 합집합. 대화 건너뛰기 키(DialogueBox 기본 Escape)는
 * 찻집 서랍 닫기 보조 키와 같아 찻집 키 배치에 이미 들어 있다.
 */
function buildGameKeyFilter(rules: Readonly<Rules>): (code: string) => boolean {
  const bindings = buildBindings(rules);
  const hubKeys = buildHubKeyMap(rules);
  const codes = new Set<string>(
    uniqueCodes([
      ...Object.values(bindings.codes).flat(),
      ...hubDialogueAdvanceCodes(rules),
      ...DIALOGUE_DEFAULT_ADVANCE_CODES,
      ...RESULT_DEFAULT_CONFIRM_CODES,
      ...pauseResumeCodes(rules),
    ]),
  );
  return (code) => codes.has(code) || isHubKey(hubKeys, code);
}

/**
 * 크기·방향 변화 때 캔버스와 #ui-layer 를 다시 맞춘다 (회전 경합 보정).
 * 모바일에서 screen.orientation 의 change 가 window resize 보다 먼저 오면 Phaser ScaleManager 가 옛 부모 크기로 맞춘 뒤
 * 스스로 복구하지 못한다(부모 크기를 먼저 갱신해 버려 이후 검사가 '바뀐 것 없음'이 된다). 그래서 계기마다, 그리고 다음 프레임에
 * 한 번 더 부모 크기를 먼저 다시 읽고(getParentBounds) 다시 맞춘다(refresh). refresh 만 부르면 옛 부모 크기로 맞추므로
 * PC 창 크기 변경이 매번 어긋난다 — getParentBounds 를 반드시 먼저 부른다. 맞춘 뒤 UIRoot 도 캔버스에 다시 맞춘다.
 */
function installScaleRefit(game: Phaser.Game, screenLayer: ScreenLayer): () => void {
  let frame = 0;
  const refit = (): void => {
    const scale = game.scale;
    // 부팅 전(캔버스·부모가 없을 때)에는 ScaleManager 가 스스로 맞춘다
    if (!game.isBooted || scale === undefined || scale.parent === null || scale.parent === undefined) return;
    try {
      scale.getParentBounds();
      scale.refresh();
    } catch (error) {
      console.warn('[main] 캔버스 크기 다시 맞추기 실패', error);
    }
    UIRoot.tryGet()?.syncToCanvas();
  };
  const onViewportChange = (): void => {
    refit();
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      refit();
    });
  };
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('orientationchange', onViewportChange);
  window.visualViewport?.addEventListener('resize', onViewportChange);
  screen.orientation?.addEventListener('change', onViewportChange);
  // 이벤트 없이 안전 영역만 바뀐 경우(측정 레이어가 잡는다)도 같이 맞춘다
  const offLayer = screenLayer.onChange(onViewportChange);
  return () => {
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('orientationchange', onViewportChange);
    window.visualViewport?.removeEventListener('resize', onViewportChange);
    screen.orientation?.removeEventListener('change', onViewportChange);
    offLayer();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
}

/**
 * 페이지를 떠나기 직전(새로고침·탭 닫기·다른 탭이나 앱으로 전환)에 저장소에 기록하지 못한 변경을 한 번 더 확인해 기록한다.
 * SaveManager.flush 의 원본 보호 규칙 그대로 — 읽기가 회복되어 이어 쓸 수 있을 때만 쓰고(원본이 기준 원문과 같거나, 처음부터 읽지 못한
 * 세션에서 원본이 '저장 없음'이고 그동안 다른 탭의 저장 알림을 받지 않았을 때), 그 밖에는 원본을 따르며, 기록할 것이 없으면 읽지도 않는다.
 */
function installSaveFlushOnLeave(): void {
  const flush = (): void => {
    try {
      GameSession.get().save.flush();
    } catch (error) {
      console.warn('[main] 페이지를 떠나기 전 저장 확인에 실패했습니다.', error);
    }
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

try {
  boot();
} catch (error) {
  console.error('[main] 부팅 실패', error);
  showFatalError(FATAL_TEXT.bootTitle, error instanceof Error ? (error.stack ?? error.message) : String(error));
}
