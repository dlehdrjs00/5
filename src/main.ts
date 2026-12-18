/**
 * 진입점 — 데이터 검증 → 화면 레이아웃 → Phaser 게임 생성 → DOM UI 레이어 → 디버그 브리지.
 *
 * - 게임 데이터(SSOT: src/data/sunshower_mvp.json)가 검증에 실패하면 Phaser 를 만들지 않고
 *   문제 목록을 DOM 오류 화면으로 보여 준다 (기획자가 JSON 을 고치다 깨뜨린 경우를 바로 알 수 있도록).
 * - 캔버스 해상도 = 방 크기(meta.rules.roomSizePx) × 월드 배율 + HUD 여백 (src/config/layout.ts).
 * - SD/타일은 meta.art.pixelFilter('nearest') 에 따라 pixelArt 렌더링, LD 포트레이트·HUD 는 DOM 레이어에서 그린다.
 * - 페이지를 떠나기 직전(pagehide·숨김 전환)에 기록하지 못한 저장 변경을 SaveManager.flush 로 한 번 더 확인해 기록한다.
 */
import * as Phaser from 'phaser';
import { computeLayout } from './config/layout';
import { BootScene } from './scenes/BootScene';
import { DungeonScene } from './scenes/DungeonScene';
import { HubScene } from './scenes/HubScene';
import { DataError, DataManager, formatDataProblems } from './systems/DataManager';
import { DebugBridge } from './systems/DebugBridge';
import { GameSession } from './systems/GameSession';
import { UIRoot } from './ui/UIRoot';

/** 캔버스 바탕색 (렌더링 전용 값, index.html 배경과 같은 색) */
const CANVAS_BACKGROUND = '#070b16';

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
  } satisfies Partial<CSSStyleDeclaration>);

  const heading = document.createElement('h1');
  heading.textContent = title;
  Object.assign(heading.style, { margin: '0', fontSize: '20px', color: '#ff9aa8' });

  const hint = document.createElement('p');
  hint.textContent = FATAL_TEXT.hint;
  Object.assign(hint.style, { margin: '0', color: '#9fb7d8' });

  const pre = document.createElement('pre');
  pre.textContent = detail;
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
