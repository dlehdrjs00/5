/**
 * 렌더러 색 유틸리티.
 *
 * - 게임 색(캐릭터 palette, 무기/적 color, 스킬/패턴 vfxColor, 텔레그래프 color)은 항상 데이터에서 받아
 *   hexToNumber 로 변환해 쓴다.
 * - 환경 구조물 색(던전 돌·물·문 물빛, 찻집 나무·창호지·찻물 등)은 environmentColors(data) 로 데이터 색에서
 *   파생한다 (placeholderArt.deriveEnvironmentPalette 와 같은 팔레트 — 텍스처와 배경 그림이 같은 색을 쓴다).
 * - RENDER_COLORS / HUB_COLORS 는 데이터에 없는 "연출 전용" 보조 색(배경, 그림자, 숫자 외곽선, 피격 플래시,
 *   창밖 하늘·구름 등)이다.
 */
import type { GameData } from '../types/gameData';
import { deriveEnvironmentPalette, type EnvironmentColorKey } from '../systems/placeholderArt';

/** '#RRGGBB' / 'RRGGBB' / '#RGB' → 0xRRGGBB. 해석할 수 없으면 fallback */
export function hexToNumber(hex: string, fallback = 0xffffff): number {
  let s = hex.trim();
  if (s.startsWith('#')) s = s.slice(1);
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    s = s
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return fallback;
  return Number.parseInt(s, 16);
}

/** 0xRRGGBB → '#rrggbb' (Phaser Text 스타일 등 문자열 색이 필요할 때) */
export function numberToHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

function channel(color: number, shift: number): number {
  return (color >> shift) & 0xff;
}

/** 두 색의 선형 보간 (t=0 → a, t=1 → b) */
export function mixColor(a: number, b: number, t: number): number {
  const k = Math.min(1, Math.max(0, t));
  const r = Math.round(channel(a, 16) + (channel(b, 16) - channel(a, 16)) * k);
  const g = Math.round(channel(a, 8) + (channel(b, 8) - channel(a, 8)) * k);
  const bl = Math.round(channel(a, 0) + (channel(b, 0) - channel(a, 0)) * k);
  return (r << 16) | (g << 8) | bl;
}

/** 흰색 쪽으로 t 만큼 밝게 */
export function lightenColor(color: number, t: number): number {
  return mixColor(color, 0xffffff, t);
}

/** 검정 쪽으로 t 만큼 어둡게 */
export function darkenColor(color: number, t: number): number {
  return mixColor(color, 0x000000, t);
}

/** 0xRRGGBB → [r, g, b] (0..255) */
export function toRgb(color: number): [number, number, number] {
  return [channel(color, 16), channel(color, 8), channel(color, 0)];
}

/** {r, g, b} (0..255) → 0xRRGGBB */
export function rgbToNumber(c: { readonly r: number; readonly g: number; readonly b: number }): number {
  const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));
  return (byte(c.r) << 16) | (byte(c.g) << 8) | byte(c.b);
}

/** 데이터 색에서 파생한 환경 팔레트 (0xRRGGBB) */
export type EnvironmentColors = { readonly [K in EnvironmentColorKey]: number };

/**
 * 환경 팔레트를 Phaser 색 값으로. 원천 색과 단계는 placeholderArt.deriveEnvironmentPalette 와
 * public/assets/README.md 의 "환경 색 파생" 표를 따른다.
 */
export function environmentColors(data: Readonly<GameData>): EnvironmentColors {
  const palette = deriveEnvironmentPalette(data);
  const out = {} as Record<EnvironmentColorKey, number>;
  for (const key of Object.keys(palette) as EnvironmentColorKey[]) out[key] = rgbToNumber(palette[key]);
  return out;
}

/** 연출 전용 보조 색 (데이터에 없는 렌더링 값) */
export const RENDER_COLORS = {
  /** 던전 카메라 배경 (방 밖 — 카메라 흔들림 때만 잠깐 보임) */
  dungeonBg: 0x070b16,
  /** 허브 카메라 배경 */
  hubBg: 0x0b1226,
  white: 0xffffff,
  ink: 0x120c1c,
  /** 적 탄 가독성용 어두운 테두리 */
  bulletHalo: 0x0d0a18,
  /** 적 HP 바 바탕 / 테두리 */
  hpBarBack: 0x1a1426,
  hpBarFrame: 0x07050c,
  /** 플레이어 피격 플래시 */
  playerHurt: 0xff4060,
  /** 방어막 흡수/회복 표시 */
  shield: 0x8fe3ff,
  /** 사망 시 회색 */
  deadTint: 0x7a7480,
  /** 데미지 숫자 외곽선 */
  numberStroke: '#140c1e',
  numberDefault: '#ffffff',
  /** 상호작용 키 힌트 */
  hintText: '#fff7e0',
  hintBack: '#1b1530',
  /** 잠긴 문 봉인 경고 */
  doorLocked: 0xff6070,
  /** 방 정리 반짝임 */
  clearSparkle: 0xfff4c8,
  /** 방 안을 거슬러 오르는 여우비 */
  ambientRain: 0xd8f4ff,
  /** 기본 무기 대체(starterFallback) 때 피어오르는 김 */
  starterPuff: 0x9aa4c8,
  /** 그림자 폴백 */
  shadow: 0x000000,
} as const;

/**
 * 텍스처가 없을 때(실제 PNG 교체 중 누락 등) 그리는 단색 도형 폴백의 색.
 * 정상 실행에서는 PlaceholderTextureFactory 가 모든 키를 만들어 두므로 보이지 않는다.
 */
export const FALLBACK_COLORS = {
  floor: 0x3a4466,
  floorAlt: 0x46527a,
  rim: 0x222a44,
  water: 0x2f6f9f,
  doorClosed: 0x5a4a6a,
  doorOpen: 0x8fe3f6,
  lantern: 0xff8a6a,
  hydrangea: 0x9a8cff,
  hubWall: 0xe8dcc4,
  hubFloor: 0x7a5236,
  hubWater: 0x3d7fb0,
  teaTable: 0x8a5d3c,
  mirror: 0xbfe4f4,
  /** 정의를 찾지 못한 적 (데이터 검증을 통과했다면 쓰이지 않는다) */
  enemy: 0x9aa0c0,
} as const;

/**
 * 허브(물거울 찻집) 연출 보조 색 — 창밖 하늘·해·구름·지붕·무지개·빗줄기와 그늘·유리 반사.
 * 찻집 구조물(들보·기둥·창틀·마루 끝)과 연못 물빛·초롱 불빛·거울 기본 빛은 environmentColors(data) 에서 온다.
 */
export const HUB_COLORS = {
  /** 창밖 하늘 띠 (위 → 아래) */
  sky: [0x7fc8f0, 0x92d2f2, 0xa6dbf3, 0xbbe3f2, 0xcfeaef, 0xe2efe6, 0xf2f0d8, 0xfaeec8] as readonly number[],
  sun: 0xfff6d0,
  sunGlow: 0xffe9a8,
  /** 창밖 수상도시 지붕 실루엣 */
  roofFar: 0x6d8fb8,
  roofNear: 0x4f6f9a,
  rain: 0xe8f8ff,
  sunbeam: 0xffe7a3,
  steam: 0xffffff,
  /** 창밖 무지개 (바깥 → 안쪽) */
  rainbow: [0xff9f9f, 0xffcf8f, 0xfff2a6, 0xaef0bf, 0x9fd8ff, 0xc6aeff] as readonly number[],
  cloud: 0xffffff,
  cloudShade: 0xdbe8f4,
  /** 창밖 수상도시 물길 */
  cityWater: 0x8cc6ea,
  /** 벽 밑·소품 밑 그늘 */
  occlusion: 0x1a1020,
  /** 유리창 반사 */
  glassSheen: 0xffffff,
} as const;
