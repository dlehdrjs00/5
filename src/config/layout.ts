/**
 * 화면 레이아웃 계약.
 *
 * 캔버스(디자인 해상도) = 방 크기(meta.rules.roomSizePx) × WORLD_ZOOM + HUD 여백.
 * 480×288 방 → 월드 뷰 960×576, 캔버스 1280×720.
 *  - 좌/우 패널: SIDE_PANEL_PX, 상단 바: TOP_BAR_PX, 하단 바: BOTTOM_BAR_PX
 *  - DOM UI 레이어(#ui-layer)는 이 디자인 해상도로 배치되고 캔버스와 같은 배율로 CSS transform 된다.
 * (렌더링 배치용 표시 상수이며 게임 규칙 수치가 아니다)
 */
import type { Rules } from '../types/gameData';

export const WORLD_ZOOM = 2;
export const SIDE_PANEL_PX = 160;
export const TOP_BAR_PX = 72;
export const BOTTOM_BAR_PX = 72;

export interface WorldViewport {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

export interface ScreenLayout {
  /** 캔버스/디자인 해상도 */
  width: number;
  height: number;
  /** 던전 월드가 그려지는 영역(캔버스 좌표) */
  world: WorldViewport;
  /** 방 크기(월드 좌표) */
  roomWidth: number;
  roomHeight: number;
}

export function computeLayout(rules: Rules): ScreenLayout {
  const [roomWidth, roomHeight] = rules.roomSizePx;
  const worldW = roomWidth * WORLD_ZOOM;
  const worldH = roomHeight * WORLD_ZOOM;
  return {
    width: worldW + SIDE_PANEL_PX * 2,
    height: worldH + TOP_BAR_PX + BOTTOM_BAR_PX,
    world: { x: SIDE_PANEL_PX, y: TOP_BAR_PX, width: worldW, height: worldH, zoom: WORLD_ZOOM },
    roomWidth,
    roomHeight,
  };
}
