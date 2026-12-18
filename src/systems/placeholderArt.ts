/**
 * 플레이스홀더 픽셀아트 — Phaser 에 의존하지 않는 순수 그리기 모듈.
 *
 * - 모든 그림은 메모리 픽셀 버퍼(PixelCanvas)에 정수 픽셀 단위로 그린 뒤
 *   CanvasRenderingContext2D 에 putImageData 로 찍는다(최근접 확대, 안티앨리어싱 없음).
 * - 색은 JSON 의 palette / color / vfxColor 에서 파생한다. 던전 타일·문·허브 바닥/벽/물 같은 환경색도
 *   캐릭터 색에서 파생한다(deriveEnvironmentPalette — 색상·채도는 데이터, 명도 단계는 분위기 유지용 고정값).
 *   데이터에 대응하는 색이 없는 피부색·희귀도 테두리색 등만 아래 "시각 전용 상수"로 둔다(게임 규칙과 무관).
 * - 캐릭터 소품(여우 귀·꼬리·우산·붓·비녀·물고리·가면 등)은 appearance 묘사 문장의 키워드로 추론한다.
 *   묘사를 바꾸면 플레이스홀더도 따라 바뀌고, 실제 PNG 로 교체하면 이 추론은 쓰이지 않는다.
 * - 같은 입력이면 항상 같은 그림이 나오도록 장식 난수는 문자열 해시 시드의 PRNG 를 쓴다.
 *
 * 그림 방향: SD 캐릭터는 정면(살짝 오른쪽), 적/보스/마스코트는 오른쪽(+X), 투사체 진행 방향은 +X.
 */
import type {
  BossDef,
  CharacterDef,
  EnemyDef,
  GameData,
  Rarity,
  WeaponDef,
} from '../types/gameData';
import type { AssetEntry } from './AssetManifest';
import { SkillVfx, TextureKeys, WeaponVfx } from './textureKeys';

// ===========================================================================
// 1. 색
// ===========================================================================

export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export function rgba(r: number, g: number, b: number, a = 255): Rgba {
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a: clampByte(a) };
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** 데이터에 잘못된 색이 들어오면 눈에 띄는 자홍색으로 그린다 */
const INVALID_COLOR: Rgba = rgba(255, 0, 255);

/** '#RRGGBB' 또는 '#RGB' → Rgba */
export function hex(color: string, alpha = 255): Rgba {
  const m6 = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (m6) {
    const n = parseInt(m6[1], 16);
    return rgba((n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, alpha);
  }
  const m3 = /^#?([0-9a-f]{3})$/i.exec(color.trim());
  if (m3) {
    const s = m3[1];
    return rgba(parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16), alpha);
  }
  return withAlpha(INVALID_COLOR, alpha);
}

export const WHITE: Rgba = rgba(255, 255, 255);
export const BLACK: Rgba = rgba(0, 0, 0);

/** a→b 선형 보간 (알파 포함) */
export function mix(a: Rgba, b: Rgba, t: number): Rgba {
  const k = Math.max(0, Math.min(1, t));
  return rgba(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k, a.a + (b.a - a.a) * k);
}

export function withAlpha(c: Rgba, a: number): Rgba {
  return rgba(c.r, c.g, c.b, a);
}

export function lighten(c: Rgba, t: number): Rgba {
  return mix(c, withAlpha(WHITE, c.a), t);
}

export function darken(c: Rgba, t: number): Rgba {
  return mix(c, withAlpha(BLACK, c.a), t);
}

function sameColor(a: Rgba, b: Rgba): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

function rgbToHsl(c: Rgba): [number, number, number] {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number, a: number): Rgba {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return rgba(l * 255, l * 255, l * 255, a);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = (t0: number): number => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return rgba(conv(hue + 1 / 3) * 255, conv(hue) * 255, conv(hue - 1 / 3) * 255, a);
}

/** 색상환 회전 (데이터 색에서 보조색을 파생할 때 사용) */
export function hueShift(c: Rgba, deg: number): Rgba {
  const [h, s, l] = rgbToHsl(c);
  return hslToRgb(h + deg, s, l, c.a);
}

/** 재질 하나의 명암 단계: 하이라이트 / 기본 / 그림자 / 깊은 그림자 / 외곽선 */
export interface Ramp {
  hi: Rgba;
  base: Rgba;
  lo: Rgba;
  lo2: Rgba;
  line: Rgba;
}

/** base 를 shadow 쪽으로 섞어 2~3단 음영을 만든다 (그림자에 팔레트의 어두운 색을 섞어 색감 통일) */
export function makeRamp(base: Rgba, shadow: Rgba, hiAmount = 0.5): Ramp {
  return {
    hi: mix(base, WHITE, hiAmount),
    base,
    lo: mix(base, shadow, 0.26),
    lo2: mix(base, shadow, 0.5),
    line: mix(base, shadow, 0.8),
  };
}

// ---------------------------------------------------------------------------
// 시각 전용 상수 (데이터에 해당 색이 없음 — 플레이스홀더 그림에서만 사용)
// ---------------------------------------------------------------------------

/** 피부 3단 (데이터 palette 에 피부색이 없음) */
const SKIN = { base: hex('#FFE7DA'), lo: hex('#F6C6B8'), lo2: hex('#E2A09A'), hi: hex('#FFF6F0') } as const;
/** 볼터치 */
const BLUSH = hex('#F7948F');
/** 공용 잉크(적·환경 외곽선의 바탕색) */
const INK = hex('#141026');
/** 금빛(방울·금붕어·장식 못) */
const GOLD = hex('#FFCB57');
/** 연잎/수국 잎 초록 */
const LEAF = hex('#4FA36C');
/** 희귀도 테두리색 */
const RARITY_COLORS: Readonly<Record<Rarity, Rgba>> = {
  common: hex('#AEB9CF'),
  rare: hex('#4FA9FF'),
  epic: hex('#C67BFF'),
};
/** 무기 아이콘 바탕 */
const ICON_BG = hex('#1B1D35', 236);
/** 틴트용 무채색 텍스처의 가장자리 연회색 */
const TINT_EDGE = hex('#D2D2DA');
const TINT_EDGE2 = hex('#B9B9C4');

// ---------------------------------------------------------------------------
// 환경 팔레트 (수면 아래 거울 미궁 / 물거울 찻집) — 데이터 색에서 파생
// ---------------------------------------------------------------------------

/**
 * 환경 색의 원천. 데이터에 환경 전용 색 필드가 없으므로 캐릭터 색에서 고른다.
 *  - dark : characters[].palette.dark 평균 — 던전 돌(바닥·벽 테두리·문틀)
 *  - cool : characters[].palette.accent 중 가장 차가운 색(파랑 − 빨강이 가장 큰 색) — 물·거울·찻물·문 물빛
 *  - warm : characters[].palette.accent 중 가장 따뜻한 색(빨강 − 파랑이 가장 큰 색) — 찻집 나무·봉인·등불
 *  - light: characters[].palette.outfit 평균 — 창호지
 */
export interface EnvironmentSources {
  readonly dark: Rgba;
  readonly cool: Rgba;
  readonly warm: Rgba;
  readonly light: Rgba;
}

function averageColor(colors: readonly Rgba[], fallback: Rgba): Rgba {
  if (colors.length === 0) return fallback;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of colors) {
    r += c.r;
    g += c.g;
    b += c.b;
  }
  return rgba(r / colors.length, g / colors.length, b / colors.length);
}

/** score 가 가장 큰 색 (같으면 앞의 것) */
function pickColor(colors: readonly Rgba[], score: (c: Rgba) => number, fallback: Rgba): Rgba {
  let best: Rgba | null = null;
  for (const c of colors) if (best === null || score(c) > score(best)) best = c;
  return best ?? fallback;
}

export function environmentSources(data: Readonly<GameData>): EnvironmentSources {
  const chars = data.characters;
  const accents = chars.map((c) => hex(c.palette.accent));
  return {
    dark: averageColor(
      chars.map((c) => hex(c.palette.dark)),
      INK,
    ),
    cool: pickColor(accents, (c) => c.b - c.r, WHITE),
    warm: pickColor(accents, (c) => c.r - c.b, WHITE),
    light: averageColor(
      chars.map((c) => hex(c.palette.outfit)),
      WHITE,
    ),
  };
}

/**
 * 환경 색 한 칸: 원천 색(from)의 색상을 dh 도 돌리고 채도는 s 배(최대 1), 명도는 l 로 고정한다.
 * 명도를 고정해 어두운 미궁·밝은 찻집의 명암 대비를 지키고, 색감(색상·채도)은 데이터를 따른다.
 * 계수는 현재 데이터에서 기존 수작업 팔레트와 같은 색(채널 차 1 이하)이 나오도록 맞춘 시각 전용 값이다.
 */
interface EnvTone {
  readonly from: keyof EnvironmentSources;
  readonly l: number;
  readonly s: number;
  readonly dh: number;
}

const ENV_TONES = {
  // 던전 돌 — palette.dark 평균 (어두운 순)
  abyss: { from: 'dark', l: 0.124, s: 2.015, dh: -4 },
  stoneDeep: { from: 'dark', l: 0.194, s: 1.748, dh: -5 },
  stone: { from: 'dark', l: 0.263, s: 1.607, dh: -7 },
  stoneLight: { from: 'dark', l: 0.361, s: 1.505, dh: -8 },
  stoneEdge: { from: 'dark', l: 0.484, s: 1.23, dh: -8 },
  // 던전 물·거울 — 가장 차가운 accent
  waterDeep: { from: 'cool', l: 0.222, s: 0.835, dh: 28 },
  water: { from: 'cool', l: 0.333, s: 0.814, dh: 25 },
  waterLight: { from: 'cool', l: 0.553, s: 0.729, dh: 20 },
  mirror: { from: 'cool', l: 0.771, s: 1.065, dh: 1 },
  foam: { from: 'cool', l: 0.912, s: 1.258, dh: 5 },
  /** 열린 문 물빛 (문 빛 고리·방 정리 연출 틴트) */
  doorGlow: { from: 'cool', l: 0.763, s: 1.071, dh: 3 },
  // 찻물·청자 — 가장 차가운 accent
  teaWaterDeep: { from: 'cool', l: 0.267, s: 0.74, dh: 5 },
  teaWater: { from: 'cool', l: 0.392, s: 0.705, dh: 0 },
  teaWaterLight: { from: 'cool', l: 0.61, s: 0.601, dh: -8 },
  celadon: { from: 'cool', l: 0.675, s: 0.44, dh: -29 },
  /** 허브 연못에 비친 미궁 틴트 / 물무늬 / 거울 기본 빛 */
  reflectionTint: { from: 'cool', l: 0.771, s: 1.258, dh: 28 },
  ripple: { from: 'cool', l: 0.955, s: 1.258, dh: 2 },
  mirrorNeutral: { from: 'cool', l: 0.906, s: 1.258, dh: 18 },
  // 찻집 나무 — 가장 따뜻한 accent 를 나뭇결 쪽으로 돌린 색 (어두운 순)
  deckEdge: { from: 'warm', l: 0.116, s: 0.545, dh: 29 },
  frameDark: { from: 'warm', l: 0.125, s: 0.521, dh: 29 },
  baseboard: { from: 'warm', l: 0.161, s: 0.494, dh: 28 },
  woodDeep: { from: 'warm', l: 0.194, s: 0.469, dh: 24 },
  beam: { from: 'warm', l: 0.206, s: 0.488, dh: 30 },
  frame: { from: 'warm', l: 0.251, s: 0.484, dh: 30 },
  woodDark: { from: 'warm', l: 0.298, s: 0.47, dh: 28 },
  deckEdgeLight: { from: 'warm', l: 0.31, s: 0.468, dh: 32 },
  frameLight: { from: 'warm', l: 0.388, s: 0.469, dh: 33 },
  wood: { from: 'warm', l: 0.439, s: 0.447, dh: 30 },
  woodLight: { from: 'warm', l: 0.567, s: 0.545, dh: 35 },
  // 봉인·등불 — 가장 따뜻한 accent
  seal: { from: 'warm', l: 0.582, s: 0.867, dh: -2 },
  lanternGlow: { from: 'warm', l: 0.763, s: 1.192, dh: 43 },
  glow: { from: 'warm', l: 0.829, s: 1.192, dh: 52 },
  // 창호지 — palette.outfit 평균
  paperShade: { from: 'light', l: 0.802, s: 1.931, dh: 19 },
  paper: { from: 'light', l: 0.918, s: 2.683, dh: 22 },
} as const satisfies Record<string, EnvTone>;

export type EnvironmentColorKey = keyof typeof ENV_TONES;

/** 환경 팔레트 — 던전 타일·문·허브 바닥/벽/물 텍스처와 허브 배경(HubBackdrop) 구조물 색 */
export type EnvironmentPalette = { readonly [K in EnvironmentColorKey]: Rgba };

/** 원천 색의 명도를 l 로 고정하고 채도 s 배·색상 dh 도 회전한 색 */
export function toneColor(source: Rgba, l: number, s: number, dh: number): Rgba {
  const [h, sat] = rgbToHsl(source);
  return hslToRgb(h + dh, Math.min(1, sat * s), Math.max(0, Math.min(1, l)), 255);
}

/** 각 환경 색이 어떤 원천에서 오는지 (문서·테스트용) */
export function environmentColorSource(key: EnvironmentColorKey): keyof EnvironmentSources {
  return ENV_TONES[key].from;
}

export const ENVIRONMENT_COLOR_KEYS: readonly EnvironmentColorKey[] = Object.freeze(
  Object.keys(ENV_TONES) as EnvironmentColorKey[],
);

const environmentCache = new WeakMap<object, EnvironmentPalette>();

/** 데이터 색에서 환경 팔레트를 만든다 (같은 데이터 객체는 한 번만 계산) */
export function deriveEnvironmentPalette(data: Readonly<GameData>): EnvironmentPalette {
  const cached = environmentCache.get(data);
  if (cached !== undefined) return cached;
  const src = environmentSources(data);
  const out = {} as Record<EnvironmentColorKey, Rgba>;
  for (const key of ENVIRONMENT_COLOR_KEYS) {
    const t: EnvTone = ENV_TONES[key];
    out[key] = toneColor(src[t.from], t.l, t.s, t.dh);
  }
  const palette: EnvironmentPalette = Object.freeze(out);
  environmentCache.set(data, palette);
  return palette;
}

// ===========================================================================
// 2. 픽셀 버퍼와 도형 판정
// ===========================================================================

/** 픽셀 (x, y) 의 중심 (x+0.5, y+0.5) 이 도형 안인지 판정 */
export type ShapeTest = (x: number, y: number) => boolean;
export type Pt = readonly [number, number];

export function ellipseTest(cx: number, cy: number, rx: number, ry: number): ShapeTest {
  const irx = 1 / Math.max(0.0001, rx);
  const iry = 1 / Math.max(0.0001, ry);
  return (x, y) => {
    const dx = (x + 0.5 - cx) * irx;
    const dy = (y + 0.5 - cy) * iry;
    return dx * dx + dy * dy <= 1;
  };
}

export function circleTest(cx: number, cy: number, r: number): ShapeTest {
  return ellipseTest(cx, cy, r, r);
}

export function rectTest(x0: number, y0: number, w: number, h: number): ShapeTest {
  return (x, y) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
}

/** 짝홀 규칙 다각형 판정 */
export function polygonTest(points: readonly Pt[]): ShapeTest {
  return (x, y) => {
    const px = x + 0.5;
    const py = y + 0.5;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
}

/** 부채꼴(고리꼴) 판정. 각도는 +X 기준 시계 방향(화면 y 아래) 도 단위 */
export function sectorTest(cx: number, cy: number, r0: number, r1: number, startDeg: number, endDeg: number): ShapeTest {
  const full = endDeg - startDeg >= 360;
  const span = ((endDeg - startDeg) % 360 + 360) % 360;
  return (x, y) => {
    const dx = x + 0.5 - cx;
    const dy = y + 0.5 - cy;
    const d = Math.hypot(dx, dy);
    if (d < r0 || d > r1) return false;
    if (full) return true;
    const a = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const rel = ((a - startDeg) % 360 + 360) % 360;
    return rel <= span;
  };
}

export function andTest(...tests: ShapeTest[]): ShapeTest {
  return (x, y) => tests.every((t) => t(x, y));
}

export function orTest(...tests: ShapeTest[]): ShapeTest {
  return (x, y) => tests.some((t) => t(x, y));
}

export function notTest(test: ShapeTest): ShapeTest {
  return (x, y) => !test(x, y);
}

/** 점들을 (cx, cy) 기준 deg 만큼 회전 */
export function rotatePts(points: readonly Pt[], cx: number, cy: number, deg: number): Pt[] {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return points.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c] as const;
  });
}

const BAYER4: readonly number[] = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** 4×4 Bayer 임계값 (0..1) — 디더 패턴 */
export function bayer(x: number, y: number): number {
  return (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
}

/** 정수 픽셀 RGBA 버퍼. 모든 그리기는 정수 좌표로 떨어진다 */
export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(width: number, height: number) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  get(x: number, y: number): Rgba | null {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return null;
    const i = (iy * this.width + ix) * 4;
    return { r: this.data[i], g: this.data[i + 1], b: this.data[i + 2], a: this.data[i + 3] };
  }

  alphaAt(x: number, y: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return 0;
    return this.data[(iy * this.width + ix) * 4 + 3];
  }

  /** 픽셀 덮어쓰기 (합성 없음) */
  px(x: number, y: number, c: Rgba): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return;
    const i = (iy * this.width + ix) * 4;
    this.data[i] = c.r;
    this.data[i + 1] = c.g;
    this.data[i + 2] = c.b;
    this.data[i + 3] = c.a;
  }

  /** 알파 합성(source-over) */
  blend(x: number, y: number, c: Rgba): void {
    if (c.a >= 255) {
      this.px(x, y, c);
      return;
    }
    if (c.a <= 0) return;
    const dst = this.get(x, y);
    if (dst === null) return;
    const sa = c.a / 255;
    const da = dst.a / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    this.px(
      x,
      y,
      rgba(
        (c.r * sa + dst.r * da * (1 - sa)) / oa,
        (c.g * sa + dst.g * da * (1 - sa)) / oa,
        (c.b * sa + dst.b * da * (1 - sa)) / oa,
        oa * 255,
      ),
    );
  }

  erase(x: number, y: number): void {
    this.px(x, y, rgba(0, 0, 0, 0));
  }

  fill(test: ShapeTest, c: Rgba, mode: 'set' | 'blend' = 'set'): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!test(x, y)) continue;
        if (mode === 'blend') this.blend(x, y, c);
        else this.px(x, y, c);
      }
    }
  }

  rect(x: number, y: number, w: number, h: number, c: Rgba): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    for (let yy = y0; yy < y0 + Math.round(h); yy++) {
      for (let xx = x0; xx < x0 + Math.round(w); xx++) this.px(xx, yy, c);
    }
  }

  circle(cx: number, cy: number, r: number, c: Rgba): void {
    this.fill(circleTest(cx, cy, r), c);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, c: Rgba): void {
    this.fill(ellipseTest(cx, cy, rx, ry), c);
  }

  /** 두께 thickness 의 타원 고리 */
  ring(cx: number, cy: number, rx: number, ry: number, thickness: number, c: Rgba): void {
    this.fill(
      andTest(ellipseTest(cx, cy, rx, ry), notTest(ellipseTest(cx, cy, rx - thickness, ry - thickness))),
      c,
    );
  }

  polygon(points: readonly Pt[], c: Rgba): void {
    this.fill(polygonTest(points), c);
  }

  /** 브레젠험 직선 (끝점 포함) */
  line(x0: number, y0: number, x1: number, y1: number, c: Rgba): void {
    let x = Math.round(x0);
    let y = Math.round(y0);
    const ex = Math.round(x1);
    const ey = Math.round(y1);
    const dx = Math.abs(ex - x);
    const dy = -Math.abs(ey - y);
    const sx = x < ex ? 1 : -1;
    const sy = y < ey ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 4096; guard++) {
      this.px(x, y, c);
      if (x === ex && y === ey) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  /** 꺾은선 */
  path(points: readonly Pt[], c: Rgba): void {
    for (let i = 1; i < points.length; i++) {
      this.line(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], c);
    }
  }

  /** Bayer 디더: 영역 안에서 level(0..1) 비율만큼 칠한다 */
  dither(test: ShapeTest, c: Rgba, level: number, mode: 'set' | 'blend' = 'set'): void {
    this.fill((x, y) => test(x, y) && bayer(x, y) < level, c, mode);
  }

  /** 영역 안의 불투명 픽셀(only 지정 시 해당 색만)을 다른 색으로 바꾼다 — 음영 넣기 */
  recolor(test: ShapeTest, to: Rgba, only?: Rgba | readonly Rgba[]): void {
    const list: readonly Rgba[] | null = only === undefined ? null : Array.isArray(only) ? only : [only as Rgba];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!test(x, y)) continue;
        const cur = this.get(x, y);
        if (cur === null || cur.a === 0) continue;
        if (list !== null && !list.some((c) => sameColor(c, cur))) continue;
        this.px(x, y, to);
      }
    }
  }

  /**
   * 외곽선 자동 패스: 투명 픽셀 중 불투명(알파 ≥ threshold) 이웃이 있는 곳을 칠한다.
   * color 가 함수면 이웃 색으로부터 외곽선 색을 정한다(셀렉티브 아웃라인).
   */
  outline(color: Rgba | ((neighbor: Rgba) => Rgba), opts: { diagonal?: boolean; threshold?: number } = {}): void {
    const snap = new Uint8ClampedArray(this.data);
    const th = opts.threshold ?? 128;
    const w = this.width;
    const dirs: readonly Pt[] = opts.diagonal
      ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
      : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < w; x++) {
        if (snap[(y * w + x) * 4 + 3] !== 0) continue;
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (!this.inBounds(nx, ny)) continue;
          const j = (ny * w + nx) * 4;
          if (snap[j + 3] < th) continue;
          const neighbor = rgba(snap[j], snap[j + 1], snap[j + 2], snap[j + 3]);
          this.px(x, y, typeof color === 'function' ? color(neighbor) : color);
          break;
        }
      }
    }
  }

  /** 다른 버퍼를 (dx, dy) 에 합성 */
  stamp(src: PixelCanvas, dx: number, dy: number, opts: { flipX?: boolean; blend?: boolean } = {}): void {
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const sx = opts.flipX ? src.width - 1 - x : x;
        const c = src.get(sx, y);
        if (c === null || c.a === 0) continue;
        if (opts.blend === false) this.px(dx + x, dy + y, c);
        else this.blend(dx + x, dy + y, c);
      }
    }
  }

  /** 최근접 표본화로 (dx, dy, tw, th) 영역에 찍는다. 정수 배율이면 픽셀이 정확히 확대된다 */
  blitTo(ctx: CanvasRenderingContext2D, dx: number, dy: number, tw: number = this.width, th: number = this.height): void {
    const w = Math.max(1, Math.round(tw));
    const h = Math.max(1, Math.round(th));
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(this.height - 1, Math.floor((y * this.height) / h));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(this.width - 1, Math.floor((x * this.width) / w));
        const si = (sy * this.width + sx) * 4;
        const di = (y * w + x) * 4;
        img.data[di] = this.data[si];
        img.data[di + 1] = this.data[si + 1];
        img.data[di + 2] = this.data[si + 2];
        img.data[di + 3] = this.data[si + 3];
      }
    }
    ctx.putImageData(img, Math.round(dx), Math.round(dy));
  }
}

/** 세로 그라데이션(밴드 사이를 Bayer 디더로 섞음) */
function gradientV(pc: PixelCanvas, test: ShapeTest, y0: number, y1: number, stops: readonly Rgba[]): void {
  const n = stops.length;
  if (n === 0) return;
  pc.fill(test, stops[0]);
  if (n === 1) return;
  for (let y = 0; y < pc.height; y++) {
    const t = Math.max(0, Math.min(0.9999, (y + 0.5 - y0) / Math.max(1, y1 - y0))) * (n - 1);
    const i = Math.floor(t);
    const f = t - i;
    for (let x = 0; x < pc.width; x++) {
      if (!test(x, y)) continue;
      const c = bayer(x, y) < f ? stops[Math.min(n - 1, i + 1)] : stops[i];
      pc.px(x, y, c);
    }
  }
}

/** 타원을 그리고 오른쪽 아래 그림자 / 왼쪽 위 하이라이트를 넣는다 */
function shadedEllipse(pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number, ramp: Ramp, hi = true): void {
  const body = ellipseTest(cx, cy, rx, ry);
  pc.fill(body, ramp.base);
  pc.fill(andTest(body, notTest(ellipseTest(cx - rx * 0.22, cy - ry * 0.26, rx * 0.96, ry * 0.94))), ramp.lo);
  if (hi) pc.fill(ellipseTest(cx - rx * 0.36, cy - ry * 0.42, Math.max(0.6, rx * 0.32), Math.max(0.6, ry * 0.26)), ramp.hi);
}

// ===========================================================================
// 3. 결정론적 장식 난수
// ===========================================================================

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function seededRandom(seedText: string): () => number {
  let a = hashString(seedText) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===========================================================================
// 4. 3×5 픽셀 글꼴 (포트레이트 이름표용, 라틴 대문자/숫자)
// ===========================================================================

const FONT_3x5: Readonly<Record<string, readonly string[]>> = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  P: ['##.', '#.#', '##.', '#..', '#..'],
  Q: ['.#.', '#.#', '#.#', '##.', '.##'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.##', '#..', '.#.', '..#', '##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  Z: ['###', '..#', '.#.', '#..', '###'],
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['##.', '..#', '.#.', '#..', '###'],
  '3': ['##.', '..#', '.#.', '..#', '##.'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '##.', '..#', '##.'],
  '6': ['.##', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '##.'],
  '-': ['...', '...', '###', '...', '...'],
  '.': ['.', '.', '.', '.', '#'],
  "'": ['#', '#', '.', '.', '.'],
  ' ': ['..', '..', '..', '..', '..'],
};

function glyphFor(ch: string): readonly string[] | null {
  return FONT_3x5[ch.toUpperCase()] ?? null;
}

function measureText(text: string): number {
  let w = 0;
  let count = 0;
  for (const ch of text) {
    const g = glyphFor(ch);
    if (g === null) continue;
    w += g[0].length;
    count++;
  }
  return w + Math.max(0, count - 1);
}

function drawText(pc: PixelCanvas, text: string, x0: number, y0: number, c: Rgba): void {
  let x = x0;
  for (const ch of text) {
    const g = glyphFor(ch);
    if (g === null) continue;
    for (let row = 0; row < g.length; row++) {
      for (let col = 0; col < g[row].length; col++) {
        if (g[row][col] === '#') pc.px(x + col, y0 + row, c);
      }
    }
    x += g[0].length + 1;
  }
}

// ===========================================================================
// 5. 외형 묘사 → 소품 추론
// ===========================================================================

type LookFlag =
  | 'foxEars'
  | 'tail'
  | 'longHair'
  | 'waterRing'
  | 'hairpin'
  | 'bell'
  | 'umbrella'
  | 'brush'
  | 'foxMask'
  | 'wink'
  | 'petalEyes'
  | 'halfEyes'
  | 'longRibbon'
  | 'wideSleeves'
  | 'waves';

/** appearance 문장에서 소품을 추론하는 시각 전용 키워드 (게임 규칙과 무관) */
const LOOK_KEYWORDS: Readonly<Record<LookFlag, readonly string[]>> = {
  foxEars: ['여우 귀', '여우귀'],
  tail: ['꼬리'],
  longHair: ['긴 머리', '긴머리', '장발'],
  waterRing: ['물고리'],
  hairpin: ['비녀'],
  bell: ['방울'],
  umbrella: ['우산'],
  brush: ['붓'],
  foxMask: ['가면'],
  wink: ['윙크'],
  petalEyes: ['꽃잎 눈동자', '꽃잎 눈'],
  halfEyes: ['반눈'],
  longRibbon: ['끈', '고름'],
  wideSleeves: ['소매', '겉옷'],
  waves: ['물결'],
};

type LookFlags = Record<LookFlag, boolean>;

function detectLook(text: string): LookFlags {
  const out = {} as LookFlags;
  for (const key of Object.keys(LOOK_KEYWORDS) as LookFlag[]) {
    out[key] = LOOK_KEYWORDS[key].some((kw) => text.includes(kw));
  }
  return out;
}

type HeldProp = 'umbrella' | 'brush' | 'none';

interface CharacterLook {
  sd: LookFlags;
  ld: LookFlags;
  prop: HeldProp;
}

function characterLook(character: CharacterDef, startingWeapon: WeaponDef | undefined): CharacterLook {
  const sd = detectLook(character.appearance.sd);
  const ldOnly = detectLook(character.appearance.ld);
  // 포트레이트는 SD 묘사의 신체 특징(귀/머리/장신구)도 이어받는다
  const ld = { ...ldOnly };
  for (const key of ['foxEars', 'longHair', 'waterRing', 'hairpin'] as const) ld[key] = ldOnly[key] || sd[key];
  let prop: HeldProp = 'none';
  if (sd.umbrella) prop = 'umbrella';
  else if (sd.brush) prop = 'brush';
  else if (startingWeapon?.vfx === WeaponVfx.parasolSweep) prop = 'umbrella';
  else if (startingWeapon?.vfx === WeaponVfx.inkDroplet) prop = 'brush';
  return { sd, ld, prop };
}

interface CharacterColors {
  hair: Ramp;
  outfit: Ramp;
  accent: Ramp;
  skin: Ramp;
  /** 외곽선/눈 (palette.dark) */
  dark: Rgba;
  /** 소품 손잡이 등 어두운 재질 */
  handle: Ramp;
  /** 보조 꽃색(수국 등) — accent 를 색상환에서 돌려 파생 */
  flower2: Rgba;
  weapon: Ramp;
}

function characterColors(character: CharacterDef, startingWeapon: WeaponDef | undefined): CharacterColors {
  const dark = hex(character.palette.dark);
  const accent = hex(character.palette.accent);
  return {
    hair: makeRamp(hex(character.palette.hair), dark, 0.6),
    outfit: makeRamp(hex(character.palette.outfit), dark, 0.7),
    accent: makeRamp(accent, dark, 0.45),
    skin: { hi: SKIN.hi, base: SKIN.base, lo: SKIN.lo, lo2: SKIN.lo2, line: mix(SKIN.lo2, dark, 0.6) },
    dark,
    handle: makeRamp(mix(dark, hex(character.palette.outfit), 0.32), dark),
    flower2: hueShift(accent, 48),
    weapon: makeRamp(startingWeapon ? hex(startingWeapon.color) : accent, dark, 0.45),
  };
}

// ===========================================================================
// 6. SD 캐릭터 (설계 32×32, 4프레임: idleA, idleB, walkA, walkB)
// ===========================================================================

const SD_DESIGN = 32;

interface ChibiPose {
  /** 머리·몸통 숨쉬기/걸음 들썩임 오프셋 */
  bob: number;
  /** 0 = 서기, 1 = 왼발 앞, 2 = 오른발 앞 */
  step: 0 | 1 | 2;
  /** 꼬리/머리카락 흔들림 */
  sway: number;
}

/** 프레임 규약: [0] idle A, [1] idle B, [2] walk A, [3] walk B */
const SD_POSES: readonly ChibiPose[] = [
  { bob: 0, step: 0, sway: 0 },
  { bob: 1, step: 0, sway: 1 },
  { bob: 0, step: 1, sway: -1 },
  { bob: 1, step: 2, sway: 1 },
];

/** 앞머리 끝(뾰족한 가닥) 좌표 — bob 0 기준 */
const SD_BANG_TIPS: readonly Pt[] = [
  [11, 11], [14, 11], [15, 11], [15, 12], [18, 11], [21, 11],
];

function plusFlower(pc: PixelCanvas, x: number, y: number, petal: Rgba, center: Rgba): void {
  pc.px(x, y - 1, petal);
  pc.px(x - 1, y, petal);
  pc.px(x + 1, y, petal);
  pc.px(x, y + 1, petal);
  pc.px(x, y, center);
}

function drawChibiTail(pc: PixelCanvas, col: CharacterColors, pose: ChibiPose): void {
  const s = pose.sway;
  // 엉덩이에서 왼쪽 아래로 나와 위로 말려 올라가는 꼬리
  const tail = orTest(
    circleTest(11.4, 25, 2.2),
    circleTest(7.6, 24, 3.2),
    circleTest(4.8 + s * 0.4, 21, 3),
    circleTest(3.6 + s * 0.8, 17.4, 2.4),
  );
  pc.fill(tail, col.hair.base);
  pc.recolor(andTest(tail, (x, y) => x >= 7 && y >= 25), col.hair.lo);
  pc.recolor(andTest(tail, (x, y) => x <= 4 + s && y >= 20), col.hair.hi);
  // 주홍 꼬리 끝
  pc.recolor(andTest(tail, (_x, y) => y <= 18), col.accent.base);
  pc.recolor(andTest(tail, (x, y) => y <= 16 && x <= 3 + s), col.accent.hi);
}

function drawChibiLongHair(pc: PixelCanvas, col: CharacterColors, pose: ChibiPose): void {
  const b = pose.bob;
  const s = pose.sway;
  const back: Pt[] = [
    [7.4, 11 + b], [24.6, 11 + b], [25.8, 19 + b], [24.8 + s * 0.4, 26], [22, 25], [19, 27], [16, 25.6],
    [13, 27], [10, 25], [7.2 + s * 0.4, 26], [6.2, 19 + b],
  ];
  const t = polygonTest(back);
  pc.fill(t, col.hair.base);
  pc.recolor(andTest(t, (x, y) => y >= 22 || x >= 23), col.hair.lo);
  pc.recolor(andTest(t, (_x, y) => y >= 25), col.hair.lo2);
  pc.line(8, 14 + b, 8, 23, col.hair.hi);
}

function drawChibiBody(pc: PixelCanvas, col: CharacterColors, pose: ChibiPose): void {
  const b = pose.bob;
  // 신발 (걷기 시 번갈아 들림)
  const leftFootY = pose.step === 2 ? 27 : 28;
  const rightFootY = pose.step === 1 ? 27 : 28;
  pc.rect(12, leftFootY, 3, 2, col.handle.base);
  pc.rect(18, rightFootY, 3, 2, col.handle.base);
  pc.px(12, leftFootY, col.handle.hi);
  pc.px(18, rightFootY, col.handle.hi);
  // 치마 (밑단 강조색)
  const skirt = polygonTest([[12, 22 + b], [21, 22 + b], [22.6, 28], [9.4, 28]]);
  pc.fill(skirt, col.outfit.base);
  pc.recolor(andTest(skirt, (x) => x >= 21), col.outfit.lo);
  pc.recolor(andTest(skirt, (x, y) => x === 14 && y >= 25), col.outfit.lo);
  pc.recolor(andTest(skirt, (x, y) => x === 18 && y >= 25), col.outfit.lo);
  pc.recolor(andTest(skirt, (_x, y) => y === 27), col.accent.base);
  pc.recolor(andTest(skirt, (x, y) => y === 27 && x >= 20), col.accent.lo);
  // 저고리
  const torso = polygonTest([[12.6, 18 + b], [20.4, 18 + b], [21, 24 + b], [12, 24 + b]]);
  pc.fill(torso, col.outfit.base);
  pc.recolor(andTest(torso, (x) => x >= 20), col.outfit.lo);
  pc.recolor(andTest(torso, (_x, y) => y === 23 + b), col.outfit.lo);
  // 깃(V) + 고름
  pc.px(14, 18 + b, col.outfit.lo2);
  pc.px(15, 19 + b, col.outfit.lo2);
  pc.px(16, 20 + b, col.outfit.lo2);
  pc.px(17, 19 + b, col.outfit.lo2);
  pc.px(18, 18 + b, col.outfit.lo2);
  pc.px(17, 21 + b, col.accent.base);
  pc.px(18, 21 + b, col.accent.lo);
  pc.px(17, 22 + b, col.accent.base);
  pc.px(18, 23 + b, col.accent.lo);
}

function drawChibiHead(pc: PixelCanvas, look: CharacterLook, col: CharacterColors, b: number): void {
  const f = look.sd;
  const cy = 11.5 + b;
  const hair = ellipseTest(16, cy, 8.6, 7.6);
  pc.fill(hair, col.hair.base);
  // 얼굴 + 앞머리
  const face = andTest(ellipseTest(16.3, 14 + b, 6.3, 4.9), (_x, y) => y >= 9 + b);
  pc.fill(face, col.skin.base);
  pc.recolor(andTest(face, (_x, y) => y <= 10 + b), col.hair.base);
  for (const [x, y] of SD_BANG_TIPS) pc.px(x, y + b, col.hair.base);
  // 옆머리
  for (let y = 11; y <= 17; y++) {
    pc.px(9, y + b, col.hair.base);
    pc.px(23, y + b, col.hair.lo);
  }
  for (const y of [16, 17]) {
    pc.px(10, y + b, col.hair.base);
    pc.px(22, y + b, col.hair.lo);
  }
  // 앞머리 바로 아래 얼굴 그림자
  for (let x = 10; x <= 22; x++) {
    for (let y = 10 + b; y <= 14 + b; y++) {
      const cur = pc.get(x, y);
      const above = pc.get(x, y - 1);
      if (cur !== null && above !== null && sameColor(cur, col.skin.base) && sameColor(above, col.hair.base)) {
        pc.px(x, y, col.skin.lo);
        break;
      }
    }
  }
  pc.recolor(andTest(face, (x) => x >= 22), col.skin.lo, col.skin.base);
  // 머리 음영(오른쪽 아래) + 천사 링 하이라이트
  pc.recolor(andTest(hair, notTest(ellipseTest(15.2, cy - 1.2, 8.3, 7.5))), col.hair.lo, col.hair.base);
  pc.fill(andTest(ellipseTest(13.2, cy - 3.8, 3.6, 1.1), hair), col.hair.hi);
  // 여우 귀
  if (f.foxEars) {
    const earL = polygonTest([[8.2, 9 + b], [9.4, 1.2 + b], [14.2, 5.6 + b]]);
    const earR = polygonTest([[17.8, 5.6 + b], [22.6, 1.2 + b], [23.8, 9 + b]]);
    pc.fill(earL, col.hair.base);
    pc.fill(earR, col.hair.base);
    pc.recolor(andTest(earR, (x) => x >= 23), col.hair.lo);
    const inner = mix(col.skin.lo, col.accent.base, 0.35);
    pc.polygon([[10, 7 + b], [10.4, 3.6 + b], [12.6, 5.8 + b]], inner);
    pc.polygon([[19.4, 5.8 + b], [21.6, 3.6 + b], [22, 7 + b]], mix(inner, col.dark, 0.15));
  }
  // 눈 (2×3: 속눈썹 / 하이라이트 / 홍채)
  const eyeY = 13 + b;
  for (const ex of [12, 19]) {
    pc.px(ex, eyeY, col.dark);
    pc.px(ex + 1, eyeY, col.dark);
    pc.px(ex, eyeY + 1, WHITE);
    pc.px(ex + 1, eyeY + 1, col.dark);
    pc.px(ex, eyeY + 2, col.accent.lo);
    pc.px(ex + 1, eyeY + 2, col.accent.base);
  }
  pc.px(11, 16 + b, BLUSH);
  pc.px(21, 16 + b, BLUSH);
  pc.px(16, 16 + b, mix(col.dark, BLUSH, 0.35));
  // 수국 비녀
  if (f.hairpin) {
    plusFlower(pc, 21, 5 + b, col.accent.base, WHITE);
    plusFlower(pc, 23, 8 + b, col.flower2, mix(col.flower2, WHITE, 0.6));
    pc.px(22, 6 + b, col.accent.hi);
  }
}

function drawChibiArms(pc: PixelCanvas, col: CharacterColors, pose: ChibiPose, prop: HeldProp): void {
  const b = pose.bob;
  const swing = pose.step === 1 ? -1 : pose.step === 2 ? 1 : 0;
  // 왼팔 (화면 왼쪽) — 걸을 때 앞뒤로 흔든다
  pc.rect(10, 19 + b + swing, 2, 4, col.outfit.base);
  pc.px(10, 19 + b + swing, col.outfit.hi);
  pc.rect(10, 23 + b + swing, 2, 1, col.skin.base);
  if (prop === 'none') {
    pc.rect(21, 19 + b - swing, 2, 4, col.outfit.lo);
    pc.rect(21, 23 + b - swing, 2, 1, col.skin.base);
    return;
  }
  // 소품을 쥔 오른팔: 어깨에서 소품 대까지 뻗는다
  pc.rect(21, 19 + b, 2, 2, col.outfit.lo);
  pc.rect(22, 21 + b, 2, 1, col.outfit.lo);
  const handX = prop === 'umbrella' ? 25 : 24;
  pc.rect(handX - 1, 21 + b, 2, 2, col.skin.base);
  pc.px(handX, 21 + b, col.skin.hi);
}

function drawChibiUmbrella(pc: PixelCanvas, col: CharacterColors, b: number): void {
  // 접힌 흰 장우산 (오른손에 세워 듦)
  const canopy = polygonTest([[26, 3.4 + b], [28.6, 11 + b], [28, 19 + b], [24, 19 + b], [23.4, 11 + b]]);
  pc.fill(canopy, col.outfit.hi);
  pc.recolor(andTest(canopy, (x) => x >= 27), col.outfit.lo);
  pc.line(26, 6 + b, 26, 17 + b, col.outfit.lo);
  pc.recolor(andTest(canopy, (_x, y) => y === 15 + b || y === 16 + b), col.weapon.base);
  pc.recolor(andTest(canopy, (x, y) => (y === 15 + b || y === 16 + b) && x >= 27), col.weapon.lo);
  pc.px(26, 2 + b, col.handle.base);
  // 대 + J 손잡이
  pc.line(26, 19 + b, 26, 28, col.handle.base);
  pc.px(25, 29, col.handle.base);
  pc.px(24, 28, col.handle.base);
  // 방울 매듭
  pc.px(27, 20 + b, col.weapon.base);
  pc.px(28, 21 + b, col.weapon.base);
  pc.rect(27, 22 + b, 2, 2, GOLD);
  pc.px(27, 22 + b, WHITE);
}

function drawChibiBrush(pc: PixelCanvas, col: CharacterColors, b: number): void {
  // 푸른 붓 (오른손에서 오른쪽 위로)
  pc.line(23, 24 + b, 27, 15 + b, col.handle.base);
  pc.line(24, 24 + b, 28, 15 + b, col.handle.lo);
  pc.px(27, 14 + b, col.outfit.hi);
  pc.px(28, 14 + b, col.outfit.lo);
  const tip = polygonTest([[26.4, 14.4 + b], [29.6, 14.4 + b], [29.4, 11.4 + b], [28.6, 8.6 + b], [27, 11 + b]]);
  pc.fill(tip, col.weapon.base);
  pc.recolor(andTest(tip, (x) => x >= 29), col.weapon.lo);
  pc.px(27, 12 + b, col.weapon.hi);
  pc.px(28, 10 + b, col.weapon.hi);
}

function drawChibiGlow(pc: PixelCanvas, look: CharacterLook, col: CharacterColors, b: number): void {
  if (look.sd.waterRing) {
    // 머리 위 물고리 (외곽선 없이 빛나게)
    const ry = 1.9 + b * 0.5;
    const ring = andTest(ellipseTest(16, ry, 6.6, 1.9), notTest(ellipseTest(16, ry, 5.4, 0.9)));
    pc.fill(ring, withAlpha(col.accent.base, 235));
    pc.recolor(andTest(ring, (x) => x <= 13), col.accent.hi);
    pc.px(12, 1, WHITE);
    pc.px(21, 4 + b, withAlpha(col.accent.hi, 200));
  }
}

function drawChibiFrame(out: PixelCanvas, look: CharacterLook, col: CharacterColors, pose: ChibiPose): void {
  const S = SD_DESIGN;
  // 레이어별로 외곽선을 따로 두르면 겹치는 부분(꼬리↔머리, 팔↔몸)이 또렷하게 분리된다
  const back = new PixelCanvas(S, S);
  const prop = new PixelCanvas(S, S);
  const main = new PixelCanvas(S, S);
  const arms = new PixelCanvas(S, S);
  const glow = new PixelCanvas(S, S);

  if (look.sd.tail) drawChibiTail(back, col, pose);
  if (look.sd.longHair) drawChibiLongHair(back, col, pose);
  if (look.prop === 'umbrella') drawChibiUmbrella(prop, col, pose.bob);
  else if (look.prop === 'brush') drawChibiBrush(prop, col, pose.bob);
  drawChibiBody(main, col, pose);
  drawChibiHead(main, look, col, pose.bob);
  drawChibiArms(arms, col, pose, look.prop);
  drawChibiGlow(glow, look, col, pose.bob);

  for (const layer of [back, prop, main, arms]) {
    layer.outline(col.dark);
    out.stamp(layer, 0, 0);
  }
  out.stamp(glow, 0, 0);
}

export function paintSdSheet(
  ctx: CanvasRenderingContext2D,
  character: CharacterDef,
  startingWeapon: WeaponDef | undefined,
  frameW: number,
  frameH: number,
  frameCount: number,
): void {
  const look = characterLook(character, startingWeapon);
  const col = characterColors(character, startingWeapon);
  for (let i = 0; i < frameCount; i++) {
    const pc = new PixelCanvas(SD_DESIGN, SD_DESIGN);
    drawChibiFrame(pc, look, col, SD_POSES[i % SD_POSES.length]);
    pc.blitTo(ctx, i * frameW, 0, frameW, frameH);
  }
}

// ===========================================================================
// 7. 마스코트 (설계 16×16, 2프레임, 오른쪽을 봄)
// ===========================================================================

const MASCOT_DESIGN = 16;

type MascotShape = 'fox' | 'fish' | 'wisp';

function mascotShape(character: CharacterDef): { shape: MascotShape; bell: boolean; golden: boolean } {
  const m = character.mascot;
  const text = `${m.name} ${m.species} ${m.visual}`;
  const shape: MascotShape =
    text.includes('물고기') || text.includes('금붕어') ? 'fish' : text.includes('여우') ? 'fox' : 'wisp';
  return { shape, bell: text.includes('방울'), golden: text.includes('금') };
}

function drawCloudFox(out: PixelCanvas, character: CharacterDef, frame: number, bell: boolean): void {
  const dark = hex(character.palette.dark);
  const accent = makeRamp(hex(character.palette.accent), dark, 0.45);
  const fur = makeRamp(mix(hex(character.palette.outfit), hex(character.palette.hair), 0.5), dark, 0.8);
  const b = frame % 2;
  const s = frame % 2 === 0 ? 0 : 1;
  const tailLayer = new PixelCanvas(MASCOT_DESIGN, MASCOT_DESIGN);
  const bodyLayer = new PixelCanvas(MASCOT_DESIGN, MASCOT_DESIGN);

  // 구름 꼬리 (왼쪽 위로 솟음, 끝은 강조색)
  const tail = orTest(circleTest(3.6, 10.4, 2.3), circleTest(2.6 - s * 0.4, 7.2, 2.1), circleTest(3.2 - s * 0.6, 4.4, 1.7));
  tailLayer.fill(tail, fur.base);
  tailLayer.recolor(andTest(tail, (x) => x >= 4), fur.lo);
  tailLayer.recolor(andTest(tail, (_x, y) => y <= 4), accent.hi);
  tailLayer.recolor(andTest(tail, (_x, y) => y <= 3), accent.base);

  // 구름 몸통
  const cloud = orTest(
    circleTest(6.4, 12 + b * 0.5, 2.8),
    circleTest(9.8, 12.2 + b * 0.5, 2.6),
    circleTest(12.6, 12.8 + b * 0.5, 1.8),
    circleTest(4.2, 13 + b * 0.5, 1.8),
  );
  bodyLayer.fill(cloud, fur.base);
  bodyLayer.recolor(andTest(cloud, (_x, y) => y >= 14), fur.lo);
  // 머리 + 귀 + 주둥이
  const head = orTest(circleTest(10.4, 7 + b, 3.6), circleTest(13.6, 8.2 + b, 1.5));
  bodyLayer.fill(head, fur.base);
  bodyLayer.polygon([[7.6, 5.4 + b], [8, 1 + b], [10.6, 3.6 + b]], fur.base);
  bodyLayer.polygon([[11.4, 3.4 + b], [13.6, 0.8 + b], [14, 5.4 + b]], fur.base);
  bodyLayer.px(8, 3 + b, mix(fur.lo, accent.base, 0.5));
  bodyLayer.px(13, 3 + b, mix(fur.lo, accent.base, 0.5));
  bodyLayer.recolor(andTest(head, (x, y) => y >= 9 + b && x <= 12), fur.lo);
  bodyLayer.fill(andTest(ellipseTest(9, 5.4 + b, 1.6, 0.8), head), WHITE);
  // 콩 같은 눈, 코, 볼
  bodyLayer.px(10, 6 + b, dark);
  bodyLayer.px(10, 7 + b, dark);
  bodyLayer.px(12, 6 + b, dark);
  bodyLayer.px(12, 7 + b, dark);
  bodyLayer.px(15, 8 + b, dark);
  bodyLayer.px(9, 8 + b, BLUSH);
  bodyLayer.px(13, 9 + b, BLUSH);

  tailLayer.outline(dark);
  bodyLayer.outline(dark);
  out.stamp(tailLayer, 0, 0);
  out.stamp(bodyLayer, 0, 0);
  if (bell) {
    // 방울 (목 아래)
    out.px(9, 10 + b, accent.base);
    out.px(10, 10 + b, accent.base);
    out.rect(10, 11 + b, 2, 2, GOLD);
    out.px(10, 11 + b, WHITE);
    out.px(11, 12 + b, darken(GOLD, 0.3));
  }
}

function drawGoldfish(out: PixelCanvas, character: CharacterDef, frame: number, golden: boolean): void {
  const dark = hex(character.palette.dark);
  const accent = makeRamp(hex(character.palette.accent), dark, 0.45);
  const scale = golden ? makeRamp(mix(GOLD, hex(character.palette.hair), 0.15), dark, 0.55) : accent;
  const fin = makeRamp(hex(character.palette.hair), dark, 0.6);
  const b = frame % 2;
  const s = frame % 2 === 0 ? 0 : 1;
  const finLayer = new PixelCanvas(MASCOT_DESIGN, MASCOT_DESIGN);
  const bodyLayer = new PixelCanvas(MASCOT_DESIGN, MASCOT_DESIGN);

  // 하늘하늘한 두 갈래 꼬리지느러미
  const upper = polygonTest([[6, 7.6 + b], [1.4, 2.4 + s + b], [0.4, 5 + s + b], [2.4, 8 + b]]);
  const lower = polygonTest([[6, 8.6 + b], [2.4, 8 + b], [0.4, 11.4 - s + b], [1.6, 13.6 - s + b]]);
  finLayer.fill(orTest(upper, lower), fin.base);
  finLayer.recolor(lower, fin.lo);
  finLayer.line(2, 4 + s + b, 4, 7 + b, fin.hi);
  // 등지느러미 / 배지느러미
  finLayer.polygon([[7.6, 5.4 + b], [9.6, 2 + b], [11.6, 5 + b]], fin.base);
  finLayer.polygon([[8.4, 11 + b], [9.2, 13.4 + b], [10.6, 11 + b]], fin.lo);
  // 몸통
  const body = ellipseTest(9.6, 8.2 + b, 4.4, 3.6);
  bodyLayer.fill(body, scale.base);
  bodyLayer.recolor(andTest(body, (_x, y) => y >= 10 + b), scale.lo);
  bodyLayer.fill(andTest(ellipseTest(8.6, 6.6 + b, 2.2, 0.9), body), scale.hi);
  bodyLayer.px(7, 9 + b, scale.lo);
  bodyLayer.px(9, 10 + b, scale.lo2);
  // 큰 눈 + 입
  bodyLayer.rect(11, 7 + b, 2, 2, dark);
  bodyLayer.px(11, 7 + b, WHITE);
  bodyLayer.px(14, 9 + b, scale.lo2);

  const line = mix(scale.lo2, dark, 0.55);
  finLayer.outline(line);
  bodyLayer.outline(line);
  out.stamp(finLayer, 0, 0);
  out.stamp(bodyLayer, 0, 0);
  // 물방울 (외곽선 없이)
  out.px(14, 4 - s + b, withAlpha(accent.hi, 235));
  out.px(15, 2 - s + b, withAlpha(accent.base, 215));
}

function drawWisp(out: PixelCanvas, character: CharacterDef, frame: number): void {
  const dark = hex(character.palette.dark);
  const accent = makeRamp(hex(character.palette.accent), dark, 0.45);
  const b = frame % 2;
  const wisp = orTest(ellipseTest(8, 9 + b, 4, 4.4), polygonTest([[5, 7 + b], [8, 1 + b], [11, 7 + b]]));
  out.fill(wisp, accent.base);
  out.recolor(andTest(wisp, (x, y) => x >= 10 || y >= 12 + b), accent.lo);
  out.px(7, 9 + b, dark);
  out.px(10, 9 + b, dark);
  out.outline(dark);
  out.fill(circleTest(6.5, 7.5 + b, 1.2), withAlpha(WHITE, 200));
}

function drawMascotFrame(pc: PixelCanvas, character: CharacterDef, frame: number): void {
  const info = mascotShape(character);
  if (info.shape === 'fox') drawCloudFox(pc, character, frame, info.bell);
  else if (info.shape === 'fish') drawGoldfish(pc, character, frame, info.golden);
  else drawWisp(pc, character, frame);
}

export function paintMascotSheet(
  ctx: CanvasRenderingContext2D,
  character: CharacterDef,
  frameW: number,
  frameH: number,
  frameCount: number,
): void {
  for (let i = 0; i < frameCount; i++) {
    const pc = new PixelCanvas(MASCOT_DESIGN, MASCOT_DESIGN);
    drawMascotFrame(pc, character, i);
    pc.blitTo(ctx, i * frameW, 0, frameW, frameH);
  }
}

// ===========================================================================
// 8. LD 포트레이트 (논리 96×128 → 실제 ldPortraitPx 로 정수 확대)
// ===========================================================================

const PORTRAIT_W = 96;
const PORTRAIT_H = 128;

/**
 * 스킬 vfx 이름 → 포트레이트 배경 모티프. 알려진 이름(SkillVfx)은 표로 정하고,
 * 목록에 없는 새 이름은 이름 속 낱말(petal / ripple·water·droplet)로 짐작한다(부팅 때 경고는 따로 나간다).
 */
type PortraitMotif = 'petal' | 'ripple' | 'none';

const SKILL_MOTIF: ReadonlyMap<string, PortraitMotif> = new Map<string, PortraitMotif>([
  [SkillVfx.cherryPetalTrail, 'petal'],
  [SkillVfx.hydrangeaRipple, 'ripple'],
]);

function skillMotif(vfx: string): PortraitMotif {
  const known = SKILL_MOTIF.get(vfx);
  if (known !== undefined) return known;
  if (/petal/i.test(vfx)) return 'petal';
  if (/ripple|water|droplet/i.test(vfx)) return 'ripple';
  return 'none';
}

function drawPortraitBackground(pc: PixelCanvas, character: CharacterDef, col: CharacterColors): void {
  const accent = col.accent.base;
  const all = rectTest(0, 0, PORTRAIT_W, PORTRAIT_H);
  gradientV(pc, all, 0, PORTRAIT_H, [
    mix(accent, WHITE, 0.8),
    mix(accent, WHITE, 0.62),
    mix(accent, WHITE, 0.4),
    mix(accent, col.dark, 0.08),
    mix(accent, col.dark, 0.42),
  ]);
  // 머리 뒤 후광 (디더 고리)
  const halo = andTest(circleTest(48, 50, 41), notTest(circleTest(48, 50, 35)));
  pc.dither(halo, mix(accent, WHITE, 0.85), 0.5);
  pc.dither(circleTest(48, 50, 35), mix(accent, WHITE, 0.7), 0.25);
  // 여우비 빗줄기
  const rnd = seededRandom(`rain.${character.id}`);
  const rain = withAlpha(mix(WHITE, accent, 0.15), 200);
  for (let i = 0; i < 46; i++) {
    const x = Math.floor(rnd() * PORTRAIT_W);
    const y = Math.floor(rnd() * PORTRAIT_H);
    const len = 2 + Math.floor(rnd() * 4);
    for (let k = 0; k < len; k++) pc.blend(x - Math.floor(k / 2), y + k, rain);
  }
  // 스킬 연출 모티프: 꽃잎 / 물방울 고리
  const motif = skillMotif(character.skill.vfx);
  const motifPetal = motif === 'petal';
  const motifRipple = motif === 'ripple';
  const rnd2 = seededRandom(`motif.${character.id}`);
  for (let i = 0; i < 12; i++) {
    const x = 4 + Math.floor(rnd2() * (PORTRAIT_W - 8));
    const y = 4 + Math.floor(rnd2() * (PORTRAIT_H - 30));
    if (motifPetal) {
      const c = rnd2() < 0.5 ? col.accent.hi : mix(col.accent.hi, WHITE, 0.5);
      pc.px(x, y, c);
      pc.px(x + 1, y, c);
      pc.px(x, y + 1, c);
      pc.px(x + 1, y + 1, mix(c, col.accent.base, 0.4));
      pc.px(x + 2, y - 1, c);
    } else if (motifRipple) {
      const r = 1.6 + rnd2() * 1.8;
      pc.fill(andTest(circleTest(x, y, r), notTest(circleTest(x, y, r - 0.9))), withAlpha(WHITE, 170), 'blend');
      pc.px(x - 1, y - 1, withAlpha(WHITE, 230));
    }
  }
}

/** 큰 애니메 눈. kind: open / wink(감은 눈) / half(반눈) */
function drawAnimeEye(
  pc: PixelCanvas,
  cx: number,
  top: number,
  side: -1 | 1,
  kind: 'open' | 'wink' | 'half',
  col: CharacterColors,
  petal: boolean,
  waves: boolean,
): void {
  const lash = col.dark;
  const lashSoft = mix(col.dark, col.skin.lo2, 0.35);
  if (kind === 'wink') {
    // ∩ 모양으로 감은 눈 + 바깥 속눈썹
    const pts: Pt[] = [[cx - 5, top + 8], [cx - 3, top + 5], [cx, top + 4], [cx + 3, top + 5], [cx + 5, top + 8]];
    pc.path(pts, lash);
    pc.path(pts.map(([x, y]) => [x, y + 1] as const), lash);
    pc.line(cx + 5 * side, top + 8, cx + 7 * side, top + 9, lash);
    pc.px(cx - 4 * side, top + 9, lashSoft);
    return;
  }
  const lidTop = kind === 'half' ? top + 4 : top;
  const iris = ellipseTest(cx, top + 6.5, 4.6, 6);
  const visible = andTest(iris, (_x, y) => y > lidTop + 1 && y <= top + 11);
  // 흰자 (살짝)
  pc.fill(andTest(ellipseTest(cx, top + 6.5, 5.6, 5.6), (_x, y) => y > lidTop + 1 && y <= top + 10), WHITE);
  // 홍채 3단: 위 어둡게 → 아래 밝게
  pc.fill(visible, col.accent.lo);
  pc.recolor(andTest(visible, (_x, y) => y >= top + 6), col.accent.base);
  pc.recolor(andTest(visible, (_x, y) => y >= top + 9), col.accent.hi);
  // 동공
  if (petal) {
    // 꽃잎 동공: 4장 꽃잎
    const py = top + 6;
    pc.px(cx, py - 2, col.accent.hi);
    pc.px(cx - 2, py, col.accent.hi);
    pc.px(cx + 2, py, col.accent.hi);
    pc.px(cx, py + 2, col.accent.hi);
    pc.px(cx, py, WHITE);
    pc.px(cx - 1, py - 1, col.accent.lo2);
    pc.px(cx + 1, py + 1, col.accent.lo2);
  } else {
    pc.fill(andTest(ellipseTest(cx, top + 6.2, 1.6, 2.6), visible), col.accent.lo2);
  }
  // 물결 반사
  if (waves) {
    for (let x = cx - 3; x <= cx + 3; x++) {
      const y = top + 8 + ((x + 1) % 3 === 0 ? 0 : 1);
      if (visible(x, y)) pc.px(x, y, mix(col.accent.hi, WHITE, 0.5));
    }
  }
  // 하이라이트
  pc.rect(cx - 3, lidTop + 3, 2, 2, WHITE);
  pc.px(cx + 2, top + 9, WHITE);
  // 윗눈꺼풀(두꺼운 속눈썹) + 바깥 꼬리
  for (let x = cx - 5; x <= cx + 5; x++) {
    const dx = Math.abs(x - cx);
    const y = lidTop + (dx >= 4 ? 1 : 0) + (kind === 'half' ? 0 : dx >= 5 ? 1 : 0);
    pc.px(x, y, lash);
    pc.px(x, y + 1, lash);
  }
  pc.line(cx + 5 * side, lidTop + 1, cx + 7 * side, lidTop + 3, lash);
  pc.px(cx + 6 * side, lidTop, lash);
  // 아랫속눈썹
  pc.line(cx - 2, top + 12, cx + 2, top + 12, lashSoft);
}

function drawPortraitBody(pc: PixelCanvas, look: LookFlags, col: CharacterColors): void {
  // 어깨/저고리
  const shoulders: Pt[] = [[8, 128], [12, 110], [24, 100], [38, 95], [58, 95], [72, 100], [84, 110], [88, 128]];
  pc.polygon(shoulders, col.outfit.base);
  pc.recolor(andTest(polygonTest(shoulders), (x) => x >= 66), col.outfit.lo);
  pc.recolor(andTest(polygonTest(shoulders), (x, y) => x >= 78 && y >= 112), col.outfit.lo2);
  pc.recolor(andTest(polygonTest(shoulders), (x, y) => x <= 20 && y >= 116), col.outfit.lo);
  // 주름
  pc.line(24, 108, 22, 127, col.outfit.lo);
  pc.line(72, 108, 75, 127, col.outfit.lo2);
  // 목
  pc.rect(42, 84, 12, 14, col.skin.base);
  pc.rect(42, 84, 12, 4, col.skin.lo);
  pc.rect(51, 88, 3, 10, col.skin.lo);
  // 동정(흰 깃) V
  const collarL: Pt[] = [[37, 95], [42, 95], [52, 116], [48, 118]];
  const collarR: Pt[] = [[59, 95], [54, 95], [46, 110], [49, 113]];
  pc.polygon(collarR, col.outfit.lo);
  pc.polygon(collarL, col.outfit.hi);
  pc.path(collarL, col.outfit.lo2);
  pc.line(54, 95, 46, 110, col.outfit.lo2);
  // 가슴 안쪽 그림자(목 아래 삼각)
  pc.polygon([[42, 95], [54, 95], [48, 104]], col.skin.lo);
  // 고름 매듭
  const ribbon = col.accent;
  pc.fill(ellipseTest(55, 110, 3.6, 2.6), ribbon.base);
  pc.fill(ellipseTest(61, 108.5, 3.4, 2.4), ribbon.lo);
  pc.circle(58, 110, 1.6, ribbon.hi);
  pc.polygon([[56, 111], [59, 111], [56, 128], [52, 128]], ribbon.base);
  pc.polygon([[59, 111], [61, 111], [65, 128], [61, 128]], ribbon.lo);
  if (look.longRibbon) {
    // 한쪽으로 길게 흐르는 끈
    pc.polygon([[60, 112], [63, 112], [72, 124], [70, 128], [66, 128]], ribbon.base);
    pc.line(62, 114, 69, 126, ribbon.hi);
  }
  // 하늘빛 겉옷 + 넓은 소매(물결)
  if (look.wideSleeves) {
    const robe = makeRamp(mix(col.accent.base, WHITE, 0.55), col.dark, 0.6);
    const left: Pt[] = [[4, 128], [8, 108], [22, 98], [33, 96], [26, 112], [24, 128]];
    const right: Pt[] = [[92, 128], [88, 108], [74, 98], [63, 96], [70, 112], [72, 128]];
    pc.polygon(left, robe.base);
    pc.polygon(right, robe.lo);
    pc.recolor(andTest(polygonTest(left), (x) => x <= 12), robe.lo);
    pc.path([[33, 96], [26, 112], [24, 128]], robe.hi);
    pc.path([[63, 96], [70, 112], [72, 128]], robe.lo2);
    if (look.waves) {
      for (let x = 0; x < PORTRAIT_W; x++) {
        const y = 121 + Math.round(Math.sin(x / 2.4) * 1.5);
        for (const yy of [y, y + 1]) {
          const cur = pc.get(x, yy);
          if (cur !== null && (sameColor(cur, robe.base) || sameColor(cur, robe.lo))) pc.px(x, yy, col.accent.base);
        }
        const y2 = 116 + Math.round(Math.sin(x / 2.4 + 1.6) * 1.2);
        const cur2 = pc.get(x, y2);
        if (cur2 !== null && (sameColor(cur2, robe.base) || sameColor(cur2, robe.lo))) pc.px(x, y2, robe.hi);
      }
    }
  }
}

function drawPortraitHead(pc: PixelCanvas, look: LookFlags, col: CharacterColors): void {
  const hair = col.hair;
  // 긴 머리 뒤판
  if (look.longHair) {
    const backL: Pt[] = [[19, 52], [33, 52], [33, 112], [26, 122], [18, 124], [13, 112], [15, 80]];
    const backR: Pt[] = [[77, 52], [63, 52], [63, 112], [70, 122], [78, 124], [83, 112], [81, 80]];
    pc.polygon(backL, hair.base);
    pc.polygon(backR, hair.lo);
    pc.recolor(andTest(polygonTest(backL), (x) => x <= 19), hair.lo);
    pc.line(22, 70, 20, 118, hair.lo);
    pc.line(74, 70, 77, 118, hair.lo2);
  }
  // 머리 뒤 덩어리
  const mass = ellipseTest(48, 55, 30, 31);
  pc.fill(mass, hair.base);
  pc.recolor(andTest(mass, (x, y) => x >= 66 || y >= 74), hair.lo);
  // 여우 귀
  if (look.foxEars) {
    const earL: Pt[] = [[22, 42], [25, 9], [45, 29]];
    const earR: Pt[] = [[51, 29], [71, 9], [74, 42]];
    pc.polygon(earL, hair.base);
    pc.polygon(earR, hair.lo);
    pc.polygon([[27, 36], [28, 17], [40, 30]], mix(col.skin.lo, col.accent.base, 0.3));
    pc.polygon([[56, 30], [68, 17], [69, 36]], mix(col.skin.lo2, col.accent.base, 0.3));
    pc.polygon([[28, 34], [29, 24], [34, 31]], col.hair.hi);
    pc.line(25, 10, 30, 15, hair.hi);
  }
  // 얼굴
  const faceTop = ellipseTest(48, 60, 21, 22);
  const jaw = polygonTest([[27, 58], [69, 58], [67, 71], [57, 82], [48, 86], [39, 82], [29, 71]]);
  const face = orTest(andTest(faceTop, (_x, y) => y <= 62), jaw);
  pc.fill(face, col.skin.base);
  pc.recolor(andTest(face, (x, y) => x >= 62 && y >= 60), col.skin.lo);
  pc.recolor(andTest(face, (x, y) => y >= 80 && x >= 50), col.skin.lo);
  // 앞머리
  const bangsBase = andTest(ellipseTest(48, 55, 30.5, 31), (_x, y) => y <= 46);
  pc.fill(bangsBase, hair.base);
  const strands: Pt[][] = [
    [[25, 44], [33, 44], [28, 64]],
    [[31, 44], [41, 44], [36, 57]],
    [[38, 44], [47, 44], [43, 59]],
    [[45, 44], [53, 44], [49, 53]],
    [[51, 44], [60, 44], [56, 58]],
    [[58, 44], [65, 44], [62, 56]],
    [[63, 44], [71, 44], [68, 64]],
  ];
  strands.forEach((s, i) => pc.polygon(s, i >= 5 ? hair.lo : hair.base));
  // 옆머리
  const sideL: Pt[] = [[23, 48], [31, 48], [31, 70], [29, 84], [24, 88]];
  const sideR: Pt[] = [[73, 48], [65, 48], [65, 70], [67, 84], [72, 88]];
  pc.polygon(sideL, hair.base);
  pc.polygon(sideR, hair.lo);
  pc.line(27, 52, 27, 84, hair.lo);
  pc.line(69, 52, 69, 84, hair.lo2);
  // 앞머리 그림자 띠 + 천사 링
  for (let x = 28; x <= 68; x++) {
    for (let y = 46; y <= 66; y++) {
      const cur = pc.get(x, y);
      const above = pc.get(x, y - 1);
      if (cur !== null && above !== null && sameColor(cur, col.skin.base) && !sameColor(above, col.skin.base) && !sameColor(above, col.skin.lo)) {
        pc.px(x, y, col.skin.lo);
        const below = pc.get(x, y + 1);
        if (below !== null && sameColor(below, col.skin.base) && (x + y) % 2 === 0) pc.px(x, y + 1, col.skin.lo);
      }
    }
  }
  pc.fill(andTest(ringTestLocal(46, 46, 26, 22, 2), (_x, y) => y <= 34, mass), hair.hi);
  pc.recolor(andTest(mass, notTest(ellipseTest(46, 53, 29, 30))), hair.lo, hair.base);
  // 눈
  const leftKind = look.halfEyes ? 'half' : 'open';
  const rightKind = look.wink ? 'wink' : look.halfEyes ? 'half' : 'open';
  drawAnimeEye(pc, 38, 59, -1, leftKind, col, look.petalEyes, look.waves);
  drawAnimeEye(pc, 58, 59, 1, rightKind, col, look.petalEyes, look.waves);
  // 볼터치(사선 해칭)
  for (const bx of [32, 58]) {
    for (let k = 0; k < 3; k++) {
      pc.px(bx + k * 2, 75, BLUSH);
      pc.px(bx + k * 2 + 1, 74, BLUSH);
    }
  }
  // 코 / 입
  pc.px(49, 73, col.skin.lo2);
  const mouth = mix(col.dark, BLUSH, 0.45);
  if (look.wink || look.foxEars) {
    // 능청스러운 ω 입
    pc.path([[44, 78], [46, 80], [48, 78], [50, 80], [52, 78]], mouth);
  } else {
    pc.path([[45, 79], [47, 80], [50, 80], [52, 79]], mouth);
  }
}

/** 지역 헬퍼: 두께 있는 타원 고리 판정 */
function ringTestLocal(cx: number, cy: number, rx: number, ry: number, thickness: number): ShapeTest {
  return andTest(ellipseTest(cx, cy, rx, ry), notTest(ellipseTest(cx, cy, rx - thickness, ry - thickness)));
}

function drawPortraitAccessories(pc: PixelCanvas, look: LookFlags, col: CharacterColors): void {
  // 여우 가면 (머리 옆에 비스듬히)
  if (look.foxMask) {
    const cx = 75;
    const cy = 37;
    const angle = 24;
    const maskFace = rotatePts([[63, 34], [87, 34], [84, 44], [75, 52], [66, 44]], cx, cy, angle);
    const maskEarL = rotatePts([[63, 35], [65, 22], [71, 31]], cx, cy, angle);
    const maskEarR = rotatePts([[79, 31], [85, 22], [87, 35]], cx, cy, angle);
    const white = makeRamp(col.outfit.hi, col.dark, 0.8);
    pc.polygon(maskEarL, white.base);
    pc.polygon(maskEarR, white.lo);
    pc.polygon(maskFace, white.base);
    pc.recolor(andTest(polygonTest(maskFace), (x, y) => x + y * 0.4 >= cx + cy * 0.4 + 6), white.lo);
    // 붉은 무늬 / 눈매 / 코
    const markL = rotatePts([[68, 37], [72, 39], [69, 40]], cx, cy, angle);
    const markR = rotatePts([[82, 37], [78, 39], [81, 40]], cx, cy, angle);
    pc.polygon(markL, col.dark);
    pc.polygon(markR, col.dark);
    const brow = rotatePts([[73, 34], [77, 34], [75, 37]], cx, cy, angle);
    pc.polygon(brow, col.accent.base);
    for (const [ex, ey] of rotatePts([[66, 33], [84, 33]], cx, cy, angle)) {
      pc.rect(Math.round(ex), Math.round(ey), 2, 2, col.accent.base);
    }
    const nose = rotatePts([[75, 49]], cx, cy, angle)[0];
    pc.rect(Math.round(nose[0]) - 1, Math.round(nose[1]), 2, 2, col.dark);
    // 가면 끈
    pc.line(57, 30, 64, 40, col.accent.lo);
  }
  // 수국 비녀
  if (look.hairpin) {
    pc.line(66, 50, 82, 60, GOLD);
    pc.line(66, 51, 82, 61, darken(GOLD, 0.3));
    const florets: ReadonlyArray<readonly [number, number, Rgba]> = [
      [66, 40, col.accent.hi], [72, 38, col.accent.base], [69, 45, col.flower2],
      [75, 43, mix(col.accent.base, col.flower2, 0.5)], [63, 46, col.accent.base], [71, 50, col.accent.hi],
      [77, 48, col.flower2],
    ];
    for (const [fx, fy, c] of florets) {
      const shade = mix(c, col.dark, 0.3);
      pc.px(fx, fy - 2, c);
      pc.px(fx - 2, fy, c);
      pc.px(fx + 2, fy, shade);
      pc.px(fx, fy + 2, shade);
      pc.rect(fx - 1, fy - 1, 3, 3, c);
      pc.px(fx + 1, fy + 1, shade);
      pc.px(fx, fy, WHITE);
    }
  }
  // 머리 위 물고리
  if (look.waterRing) {
    const ring = ringTestLocal(48, 14, 22, 5, 2);
    pc.fill(ring, withAlpha(col.accent.base, 235), 'blend');
    pc.fill(andTest(ring, (x, y) => y <= 11 || x <= 34), withAlpha(col.accent.hi, 240), 'blend');
    pc.fill(andTest(ring, (x, y) => y >= 17 && x >= 56), col.accent.lo);
    for (const [sx, sy] of [[30, 12], [62, 10], [44, 19]] as const) {
      pc.px(sx, sy, WHITE);
    }
    // 떨어지는 물방울
    pc.px(36, 22, withAlpha(col.accent.hi, 220));
    pc.px(36, 23, withAlpha(col.accent.base, 200));
    pc.px(62, 24, withAlpha(col.accent.hi, 220));
  }
}

function drawNamePlate(pc: PixelCanvas, text: string, col: CharacterColors): void {
  const label = text.toUpperCase();
  const tw = measureText(label);
  if (tw <= 0) return;
  const w = tw + 8;
  const h = 9;
  const x0 = Math.round((PORTRAIT_W - w) / 2);
  const y0 = PORTRAIT_H - h - 3;
  const plate = mix(col.dark, col.accent.base, 0.12);
  pc.rect(x0 + 1, y0, w - 2, h, plate);
  pc.rect(x0, y0 + 1, w, h - 2, plate);
  pc.rect(x0 + 1, y0, w - 2, 1, col.accent.hi);
  pc.rect(x0 + 1, y0 + h - 1, w - 2, 1, col.accent.lo);
  pc.rect(x0, y0 + 1, 1, h - 2, col.accent.base);
  pc.rect(x0 + w - 1, y0 + 1, 1, h - 2, col.accent.base);
  drawText(pc, label, x0 + 4, y0 + 2, WHITE);
}

export function paintPortrait(
  ctx: CanvasRenderingContext2D,
  character: CharacterDef,
  startingWeapon: WeaponDef | undefined,
  width: number,
  height: number,
): void {
  const look = characterLook(character, startingWeapon);
  const col = characterColors(character, startingWeapon);
  const bg = new PixelCanvas(PORTRAIT_W, PORTRAIT_H);
  drawPortraitBackground(bg, character, col);

  const fig = new PixelCanvas(PORTRAIT_W, PORTRAIT_H);
  drawPortraitBody(fig, look.ld, col);
  drawPortraitHead(fig, look.ld, col);
  drawPortraitAccessories(fig, look.ld, col);
  fig.outline(col.dark);

  bg.stamp(fig, 0, 0);
  drawNamePlate(bg, character.nameEn, col);
  bg.blitTo(ctx, 0, 0, width, height);
}

// ===========================================================================
// 9. 일반 적 (설계 32×32, 2프레임, 오른쪽을 봄) — attack.kind 별 실루엣
// ===========================================================================

const ENEMY_DESIGN = 32;

function enemyRamp(color: string): Ramp {
  return makeRamp(hex(color), INK, 0.5);
}

function drawHaechi(pc: PixelCanvas, r: Ramp, frame: number): void {
  const b = frame % 2;
  // 꼬리 (물방울 끝)
  pc.circle(5.5, 12 + b, 2.4, r.base);
  pc.circle(4, 9 + b, 1.8, r.hi);
  pc.line(7, 15 + b, 6, 13 + b, r.base);
  // 다리
  for (const lx of [6, 10, 16, 20]) {
    pc.rect(lx, 24, 3, 5, lx === 10 || lx === 20 ? r.lo : r.base);
    pc.rect(lx, 28, 3, 1, r.lo2);
    pc.px(lx + 2, 28, r.hi);
  }
  // 몸통
  shadedEllipse(pc, 14, 20 + b, 9.2, 6, r, false);
  pc.fill(andTest(ellipseTest(15, 23 + b, 6, 2.4), ellipseTest(14, 20 + b, 9.2, 6)), r.hi);
  // 등의 비늘 기와 (아치 줄)
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 4; k++) {
      const ax = 7 + k * 4 + row * 2;
      const ay = 15 + row * 3 + b;
      if (ax > 21) continue;
      pc.px(ax + 1, ay, r.lo2);
      pc.px(ax + 2, ay, r.lo2);
      pc.px(ax, ay + 1, r.lo2);
      pc.px(ax + 3, ay + 1, r.lo2);
      pc.px(ax + 1, ay + 1, r.hi);
    }
  }
  // 갈기
  for (const [mx, my, mr] of [[18.5, 8, 3], [17.4, 12.6, 3.2], [19, 17, 2.6], [22, 5.6, 2.6], [26, 5.4, 2.2]] as const) {
    pc.circle(mx, my + b, mr, r.lo);
  }
  pc.px(18, 7 + b, r.base);
  pc.px(17, 12 + b, r.base);
  // 머리
  shadedEllipse(pc, 23.4, 12.4 + b, 6, 5.6, r);
  // 주둥이
  pc.fill(ellipseTest(27.4, 14.4 + b, 3.2, 2.4), r.hi);
  pc.px(30, 13 + b, INK);
  pc.line(26, 16 + b, 29, 16 + b, r.line);
  pc.px(27, 17 + b, WHITE);
  // 눈
  pc.rect(23, 10 + b, 2, 2, WHITE);
  pc.px(24, 11 + b, INK);
  pc.px(24, 10 + b, INK);
  pc.line(22, 9 + b, 25, 8 + b, r.lo2);
  // 뿔 하나
  pc.polygon([[21.6, 6.6 + b], [23.6, 1.4 + b], [25.6, 6.6 + b]], r.hi);
  pc.px(23, 3 + b, WHITE);
  // 어깨 물방울 무늬
  pc.px(18, 20 + b, r.hi);
  pc.px(18, 21 + b, WHITE);
  pc.outline(r.line);
}

function drawKingfisher(pc: PixelCanvas, r: Ramp, frame: number): void {
  const b = frame % 2;
  const ink = mix(r.lo2, INK, 0.75);
  // 먹 꼬리 (마른 붓 자국)
  const tail = polygonTest([[10, 17 + b], [2, 23 + b], [1, 27 + b], [5, 26 + b], [12, 20 + b]]);
  pc.fill(tail, ink);
  pc.fill(andTest(tail, (x, y) => (x + y * 2) % 5 === 0), withAlpha(ink, 0));
  pc.px(1, 28 + b, ink);
  pc.px(4, 28 + b, ink);
  pc.px(0, 25 + b, ink);
  // 몸통
  shadedEllipse(pc, 14, 17 + b, 6.2, 5.2, r, false);
  pc.fill(andTest(ellipseTest(15.5, 19.5 + b, 4.4, 3), ellipseTest(14, 17 + b, 6.2, 5.2)), mix(r.base, WHITE, 0.55));
  // 다리
  pc.line(13, 22 + b, 13, 24 + b, ink);
  pc.line(16, 22 + b, 16, 24 + b, ink);
  // 날개 (프레임마다 퍼덕)
  const tipY = frame % 2 === 0 ? 20 : 15;
  const wing: Pt[] = [[8.4, 14 + b], [17, 13 + b], [19, 16.6 + b], [12, tipY + 1 + b], [6.6, tipY + b]];
  pc.polygon(wing, r.lo);
  pc.line(9, 15 + b, 17, 14 + b, r.hi);
  pc.line(10, 17 + b, 15, 16 + b, r.lo2);
  // 머리
  shadedEllipse(pc, 19.4, 10.6 + b, 5, 4.8, r);
  pc.fill(andTest(ellipseTest(19.4, 8.2 + b, 4.6, 2.6), ellipseTest(19.4, 10.6 + b, 5, 4.8)), r.lo2);
  pc.line(17, 12 + b, 21, 13 + b, mix(r.base, WHITE, 0.6));
  // 긴 부리
  pc.polygon([[23, 9.4 + b], [31.6, 11.6 + b], [23, 13 + b]], ink);
  pc.line(24, 10 + b, 29, 11 + b, mix(ink, WHITE, 0.35));
  // 눈
  pc.rect(20, 9 + b, 2, 2, WHITE);
  pc.px(21, 10 + b, INK);
  pc.outline(r.line);
}

function drawFanButterfly(pc: PixelCanvas, r: Ramp, frame: number): void {
  const open = frame % 2 === 0;
  const cy = 16;
  const radius = open ? 13.6 : 12.4;
  // 접부채 날개: 왼쪽은 180°(왼쪽)~270°(위). 접힐 때는 위쪽으로 모인다
  const spanL: readonly [number, number] = open ? [178, 268] : [208, 266];
  const spanR: readonly [number, number] = [540 - spanL[1], 540 - spanL[0]];
  const pleat = 11;
  const paintFan = (cx: number, span: readonly [number, number], even: Rgba, odd: Rgba): ShapeTest => {
    const t = sectorTest(cx, cy, 0, radius, span[0], span[1]);
    for (let y = 0; y < pc.height; y++) {
      for (let x = 0; x < pc.width; x++) {
        if (!t(x, y)) continue;
        const a = ((Math.atan2(y + 0.5 - cy, x + 0.5 - cx) * 180) / Math.PI + 360) % 360;
        const rel = (((a - span[0]) % 360) + 360) % 360;
        pc.px(x, y, Math.floor(rel / pleat) % 2 === 0 ? even : odd);
      }
    }
    return t;
  };
  // 아랫날개
  const lowL = sectorTest(15, 18, 0, 7.4, 108, 178);
  const lowR = sectorTest(17, 18, 0, 7.4, 2, 72);
  pc.fill(lowL, r.lo);
  pc.fill(lowR, r.lo2);
  // 윗날개
  const wingL = paintFan(15, spanL, r.base, r.hi);
  const wingR = paintFan(17, spanR, r.lo, r.base);
  // 부채 테두리
  pc.recolor(andTest(orTest(wingL, wingR), notTest(circleTest(16, cy, radius - 1.6))), r.lo2);
  // 눈무늬 (윗날개 넷 + 몸통 보석 하나 = 다섯)
  const spots = open ? [[200, 15], [244, 15], [296, 17], [340, 17]] : [[222, 15], [252, 15], [288, 17], [318, 17]];
  for (const [deg, cx] of spots) {
    const rad = (deg * Math.PI) / 180;
    const ex = cx + Math.cos(rad) * (radius * 0.6);
    const ey = cy + Math.sin(rad) * (radius * 0.6);
    pc.circle(ex, ey, 1.8, mix(r.hi, WHITE, 0.6));
    pc.px(Math.floor(ex), Math.floor(ey), r.lo2);
  }
  // 몸통 + 머리 + 더듬이
  pc.fill(ellipseTest(16, 18.6, 1.7, 6), r.line);
  pc.circle(16, 11.4, 2.1, r.line);
  pc.px(16, 18, mix(r.hi, WHITE, 0.7));
  pc.px(15, 11, mix(r.hi, WHITE, 0.5));
  pc.path([[15, 10], [13, 6], [11, 5], [11, 6]], r.line);
  pc.path([[17, 10], [19, 6], [21, 5], [21, 6]], r.line);
  pc.outline(mix(r.line, INK, 0.4));
}

function drawMistLantern(pc: PixelCanvas, r: Ramp, frame: number, env: EnvironmentPalette): void {
  const b = frame % 2;
  const leaf = makeRamp(LEAF, INK, 0.45);
  // 연잎
  const pad = andTest(ellipseTest(16, 26.6, 11.6, 3.6), notTest(polygonTest([[16, 26.6], [22, 31], [26, 31]])));
  pc.fill(pad, leaf.base);
  pc.recolor(andTest(pad, (_x, y) => y >= 28), leaf.lo);
  pc.recolor(andTest(pad, (x, y) => y <= 24 && x <= 14), leaf.hi);
  for (const [vx, vy] of [[8, 26], [12, 24], [20, 24], [24, 26]] as const) pc.line(16, 27, vx, vy, leaf.lo2);
  // 연등 몸통
  const by = 15.5 - b;
  const body = ellipseTest(16, by, 6.8, 7.6);
  pc.fill(body, r.base);
  pc.recolor(andTest(body, (x) => x >= 20), r.lo);
  pc.recolor(andTest(body, (x) => x <= 11), r.lo);
  // 등불 빛(프레임마다 깜박)
  const glowBase = mix(r.base, env.glow, frame % 2 === 0 ? 0.55 : 0.75);
  pc.fill(ellipseTest(16, by + 0.5, 3.6, 5), glowBase);
  pc.fill(ellipseTest(15.5, by, 1.8, 2.8), mix(glowBase, WHITE, 0.6));
  // 살대
  for (const rx of [12, 20]) pc.line(rx, by - 6, rx, by + 6, r.lo2);
  // 위/아래 덮개 + 고리 + 술
  pc.rect(12, Math.round(by - 8.5), 8, 2, r.lo2);
  pc.rect(12, Math.round(by + 7), 8, 2, r.lo2);
  pc.px(15, Math.round(by - 10), r.lo2);
  pc.px(16, Math.round(by - 10), r.lo2);
  pc.px(16, Math.round(by - 11), r.lo2);
  pc.line(16, Math.round(by + 9), 16, Math.round(by + 10), r.hi);
  pc.outline(r.line);
  // 물안개 (반투명)
  const mist = withAlpha(WHITE, 120);
  const shift = frame % 2 === 0 ? 0 : 1;
  for (const [mx, my] of [[3, 22], [5, 21], [27, 22], [29, 23], [9, 30], [22, 30]] as const) {
    pc.blend(mx + shift, my, mist);
    pc.blend(mx + 1 + shift, my, mist);
  }
}

export function paintEnemySheet(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyDef,
  frameW: number,
  frameH: number,
  frameCount: number,
  env: EnvironmentPalette,
): void {
  const r = enemyRamp(enemy.color);
  for (let i = 0; i < frameCount; i++) {
    const pc = new PixelCanvas(ENEMY_DESIGN, ENEMY_DESIGN);
    switch (enemy.attack.kind) {
      case 'charge':
        drawHaechi(pc, r, i);
        break;
      case 'line':
        drawKingfisher(pc, r, i);
        break;
      case 'fan':
        drawFanButterfly(pc, r, i);
        break;
      case 'ground':
        drawMistLantern(pc, r, i, env);
        break;
    }
    pc.blitTo(ctx, i * frameW, 0, frameW, frameH);
  }
}

// ===========================================================================
// 10. 보스 운슬 (설계 64×64, 2프레임) — 흰 이무기 + 구름 갈기 + 이마 위 여의주
// ===========================================================================

const BOSS_DESIGN = 64;

interface BossColors {
  body: Ramp;
  belly: Ramp;
  cloud: Ramp;
  pearl: Ramp;
  eye: Rgba;
  flame: Rgba;
  line: Rgba;
}

function bossColors(boss: BossDef): BossColors {
  const pick = (kind: string): Rgba => {
    const p = boss.patterns.find((pt) => pt.kind === kind) ?? boss.patterns[0];
    return p ? hex(p.vfxColor) : WHITE;
  };
  const pearl = pick('radial');
  const rush = pick('charge');
  const bloom = pick('ground');
  const shadow = mix(bloom, INK, 0.35);
  return {
    body: makeRamp(mix(WHITE, bloom, 0.07), shadow, 0.8),
    belly: makeRamp(mix(WHITE, pearl, 0.12), shadow, 0.8),
    cloud: makeRamp(mix(WHITE, pearl, 0.05), mix(pearl, bloom, 0.5), 0.9),
    pearl: makeRamp(pearl, mix(pearl, INK, 0.6), 0.55),
    eye: rush,
    flame: mix(rush, pearl, 0.3),
    line: mix(bloom, INK, 0.72),
  };
}

function drawBossFrame(out: PixelCanvas, col: BossColors, frame: number): void {
  const S = BOSS_DESIGN;
  const b = frame % 2;
  const body = col.body;
  // 레이어별 외곽선: 아래 똬리 → 위 똬리 → 구름 갈기 → 목 → 머리
  const lower = new PixelCanvas(S, S);
  const upper = new PixelCanvas(S, S);
  const mane = new PixelCanvas(S, S);
  const neck = new PixelCanvas(S, S);
  const head = new PixelCanvas(S, S);

  // 아래 똬리 (납작한 타원 + 위쪽 홈 그림자)
  const coilA = ellipseTest(32, 54.4, 27, 8.4);
  lower.fill(coilA, body.base);
  lower.recolor(andTest(coilA, (x) => x >= 47), body.lo);
  lower.recolor(andTest(coilA, (_x, y) => y >= 60), body.lo);
  lower.fill(andTest(coilA, ellipseTest(32, 51.8, 17, 3.4)), body.lo);
  lower.fill(andTest(coilA, ellipseTest(19, 57.6, 8, 1.3)), body.hi);
  for (const [sx, sy] of [[12, 55], [17, 60], [47, 59], [53, 55]] as const) lower.px(sx, sy, body.lo2);

  // 위 똬리
  const coilB = ellipseTest(32, 46.8, 19.6, 6.6);
  upper.fill(coilB, body.base);
  upper.recolor(andTest(coilB, (x) => x >= 43), body.lo);
  upper.fill(andTest(coilB, ellipseTest(32, 44.6, 10, 2.4)), body.lo);
  upper.fill(andTest(coilB, ellipseTest(23, 49.8, 6, 1.1)), body.hi);
  upper.px(19, 47, body.lo2);
  upper.px(45, 48, body.lo2);

  // 구름 갈기 (머리 뒤)
  const cloud = col.cloud;
  const grow = frame % 2 === 0 ? 0 : 0.4;
  const puffs: ReadonlyArray<readonly [number, number, number]> = [
    [19, 13, 5], [17, 20, 4.6], [20, 27, 4], [45, 13, 5], [47, 20, 4.6], [44, 27, 4],
    [25, 8, 4.4], [39, 8, 4.4], [24, 32, 3.4], [40, 32, 3.4],
  ];
  for (const [px0, py0, pr] of puffs) mane.circle(px0, py0 + b, pr + grow, cloud.base);
  for (const [px0, py0, pr] of puffs) {
    mane.fill(andTest(circleTest(px0, py0 + b, pr + grow), notTest(circleTest(px0 - 1.3, py0 - 1.5 + b, pr + grow))), cloud.lo);
    mane.px(px0 - 2, py0 - 2 + b, cloud.hi);
    mane.px(px0 - 1, py0 - 2 + b, cloud.hi);
  }

  // 목 (위 똬리 안에서 솟는 S 곡선) + 배 비늘
  const spine = (t: number): Pt => [32 + Math.sin(t * Math.PI * 1.3) * 3.6, 45 - t * 21 + b * t];
  for (let t = 0; t <= 1.0001; t += 0.03) {
    const [x, y] = spine(t);
    neck.circle(x, y, 6.6 - t * 0.8, body.base);
  }
  for (let t = 0; t <= 1.0001; t += 0.03) {
    const [x, y] = spine(t);
    neck.circle(x - 0.6, y, 3 - t * 0.5, col.belly.base);
    neck.px(Math.round(x + 4.4 - t), Math.round(y), body.lo);
  }
  for (let y = 27; y <= 44; y += 3) {
    for (let x = 24; x <= 40; x++) {
      const cur = neck.get(x, y + b);
      if (cur !== null && sameColor(cur, col.belly.base)) neck.px(x, y + b, col.belly.lo);
    }
  }

  // 머리 (정면) + 주둥이
  const skull = ellipseTest(32, 18 + b, 11, 7.8);
  head.fill(skull, body.base);
  head.recolor(andTest(skull, (x, y) => x >= 39 || y >= 22 + b), body.lo);
  head.fill(andTest(ellipseTest(28.6, 13.4 + b, 5, 1.8), skull), body.hi);
  const snout = ellipseTest(32, 24.4 + b, 8, 4.8);
  head.fill(snout, col.belly.base);
  head.recolor(andTest(snout, (x) => x >= 37), col.belly.lo);
  head.px(29, 23 + b, col.line);
  head.px(35, 23 + b, col.line);
  head.path([[27, 27 + b], [30, 28 + b], [34, 28 + b], [37, 27 + b]], col.line);
  // 주홍 눈 + 눈두덩
  for (const ex of [24, 37]) {
    head.rect(ex, 16 + b, 3, 2, col.eye);
    head.px(ex + 1, 16 + b, col.line);
    head.px(ex + 1, 17 + b, col.line);
    head.px(ex === 24 ? ex + 2 : ex, 16 + b, mix(col.eye, WHITE, 0.6));
    head.line(ex - 1, 14 + b, ex + 3, 14 + b, body.lo2);
  }

  for (const layer of [lower, upper, mane, neck, head]) {
    layer.outline(col.line);
    out.stamp(layer, 0, 0);
  }

  // 수염 (외곽선 없이 가늘게)
  out.path([[24, 24 + b], [19, 26 + b], [14, 25 + b], [10, 27 + b]], col.pearl.base);
  out.path([[40, 24 + b], [45, 26 + b], [50, 25 + b], [54, 27 + b]], col.pearl.base);
  // 이마 위 여의주 (프레임마다 위아래로 떠오름)
  const py = 5 - b;
  out.fill(circleTest(32, py, 5.6), withAlpha(col.pearl.hi, 90), 'blend');
  out.circle(32, py, 4, col.pearl.base);
  out.fill(andTest(circleTest(32, py, 4), notTest(circleTest(31, py - 1, 3.6))), col.pearl.lo);
  out.rect(30, py - 2, 2, 2, WHITE);
  out.px(33, py + 1, col.pearl.hi);
  out.fill(andTest(circleTest(32, py, 5), notTest(circleTest(32, py, 4))), withAlpha(col.pearl.line, 200), 'blend');
  // 여의주 불꽃
  out.px(26, py - 1, col.flame);
  out.px(38, py - 1 + b, col.flame);
  out.px(25, py + 1, withAlpha(col.flame, 180));
  out.px(39, py + 2, withAlpha(col.flame, 180));
}

export function paintBossSheet(
  ctx: CanvasRenderingContext2D,
  boss: BossDef,
  frameW: number,
  frameH: number,
  frameCount: number,
): void {
  const col = bossColors(boss);
  for (let i = 0; i < frameCount; i++) {
    const pc = new PixelCanvas(BOSS_DESIGN, BOSS_DESIGN);
    drawBossFrame(pc, col, i);
    pc.blitTo(ctx, i * frameW, 0, frameW, frameH);
  }
}

// ===========================================================================
// 11. 무기 아이콘 (16×16) — weapon.color + 희귀도 테두리, vfx 별 형태
// ===========================================================================

const ICON_DESIGN = 16;

function drawIconFrame(pc: PixelCanvas, rarity: Rarity): void {
  const rc = RARITY_COLORS[rarity] ?? RARITY_COLORS.common;
  const frame = rectTest(0, 0, ICON_DESIGN, ICON_DESIGN);
  const corners = orTest(rectTest(0, 0, 1, 1), rectTest(15, 0, 1, 1), rectTest(0, 15, 1, 1), rectTest(15, 15, 1, 1));
  pc.fill(andTest(frame, notTest(corners)), rc);
  pc.fill(andTest(rectTest(1, 1, 14, 14)), mix(ICON_BG, rc, 0.1));
  pc.rect(1, 1, 14, 1, lighten(rc, 0.45));
  pc.rect(1, 1, 1, 14, lighten(rc, 0.25));
  pc.rect(1, 14, 14, 1, darken(rc, 0.35));
  pc.rect(14, 1, 1, 14, darken(rc, 0.25));
  pc.rect(2, 2, 12, 12, ICON_BG);
  if (rarity === 'epic') {
    pc.px(2, 2, lighten(rc, 0.6));
    pc.px(13, 13, lighten(rc, 0.3));
  }
}

function drawWeaponGlyph(pc: PixelCanvas, weapon: WeaponDef, env: EnvironmentPalette): void {
  const r = makeRamp(hex(weapon.color), INK, 0.5);
  const wood = makeRamp(env.woodLight, INK, 0.4);
  switch (weapon.vfx) {
    case WeaponVfx.parasolSweep: {
      const canopy: Pt[] = [[3, 9], [4.6, 5], [8, 3.2], [11.4, 5], [13, 9]];
      pc.polygon(canopy, r.base);
      pc.recolor(andTest(polygonTest(canopy), (x) => x >= 10), r.lo);
      pc.line(8, 4, 8, 8, WHITE);
      pc.line(5, 8, 6, 5, r.hi);
      for (const sx of [4, 7, 10]) pc.px(sx, 9, r.lo2);
      pc.line(8, 9, 8, 13, wood.base);
      pc.px(7, 14, wood.base);
      pc.px(6, 13, wood.base);
      pc.px(9, 10, GOLD);
      break;
    }
    case WeaponVfx.crescentSlash: {
      // 비녀 대 + 끝의 초승달
      pc.line(3, 13, 8, 8, mix(GOLD, WHITE, 0.3));
      pc.line(4, 13, 8, 9, darken(GOLD, 0.25));
      const moon = andTest(circleTest(9.6, 6.4, 4.4), notTest(circleTest(11.6, 4.6, 3.8)));
      pc.fill(moon, r.base);
      pc.recolor(andTest(moon, (x, y) => x + y >= 17), r.lo);
      pc.recolor(andTest(moon, (x, y) => x + y <= 12), r.hi);
      pc.px(12, 9, WHITE);
      break;
    }
    case WeaponVfx.crossingFans: {
      // 주름진 두 부채를 엇갈려 펼친다
      const pleated = (cx: number, cy: number, start: number, end: number, even: Rgba, odd: Rgba): void => {
        const t = sectorTest(cx, cy, 0, 9.4, start, end);
        for (let y = 0; y < pc.height; y++) {
          for (let x = 0; x < pc.width; x++) {
            if (!t(x, y)) continue;
            const a = ((Math.atan2(y + 0.5 - cy, x + 0.5 - cx) * 180) / Math.PI + 360) % 360;
            const rel = (((a - start) % 360) + 360) % 360;
            pc.px(x, y, Math.floor(rel / 12) % 2 === 0 ? even : odd);
          }
        }
        pc.recolor(andTest(t, notTest(circleTest(cx, cy, 8))), mix(r.lo2, INK, 0.25));
      };
      pleated(13.5, 13.5, 192, 262, r.lo2, r.lo);
      pleated(2.5, 13.5, 278, 348, r.hi, r.base);
      pc.px(2, 13, GOLD);
      pc.px(13, 13, GOLD);
      break;
    }
    case WeaponVfx.jadeRing: {
      const ring = andTest(circleTest(8, 7, 4.8), notTest(circleTest(8, 7, 2.2)));
      pc.fill(ring, r.base);
      pc.recolor(andTest(ring, (x, y) => x + y >= 17), r.lo);
      pc.recolor(andTest(ring, (x, y) => x + y <= 11), r.hi);
      pc.line(8, 12, 8, 13, hueShift(r.base, 180));
      pc.rect(7, 13, 3, 2, hueShift(r.lo, 180));
      break;
    }
    case WeaponVfx.inkDroplet: {
      pc.line(12, 3, 7, 8, wood.base);
      pc.line(12, 4, 8, 8, wood.lo);
      pc.rect(6, 8, 2, 2, mix(WHITE, INK, 0.3));
      const tip: Pt[] = [[5, 9], [8, 10], [5, 14], [3, 13]];
      pc.polygon(tip, r.base);
      pc.px(4, 12, r.hi);
      pc.circle(11.5, 12, 1.6, r.base);
      pc.px(11, 9, r.base);
      pc.px(11, 11, WHITE);
      break;
    }
    case WeaponVfx.willowArrow: {
      const bowPts: Pt[] = [[4, 2], [7, 4], [8.6, 8], [7, 12], [4, 14]];
      pc.path(bowPts, r.lo);
      pc.path(bowPts.map(([x, y]) => [x + 1, y] as const), r.base);
      pc.line(4, 3, 4, 13, mix(WHITE, r.base, 0.3));
      pc.line(3, 12, 11, 5, wood.base);
      pc.polygon([[10, 6.6], [12, 3], [13.8, 2.2], [13, 4.2], [11.4, 7]], r.hi);
      pc.px(12, 4, r.base);
      pc.px(3, 13, WHITE);
      break;
    }
    case WeaponVfx.paperSwallows: {
      pc.rect(4, 4, 6, 10, r.base);
      pc.rect(8, 4, 2, 10, r.lo);
      pc.rect(4, 4, 6, 1, r.hi);
      const red = env.seal;
      pc.line(6, 6, 7, 6, red);
      pc.line(6, 8, 6, 11, red);
      pc.line(7, 9, 8, 10, red);
      // 종이제비
      pc.polygon([[9, 4], [14, 2], [12, 5], [14, 7]], mix(WHITE, r.base, 0.2));
      pc.px(13, 3, r.hi);
      break;
    }
    case WeaponVfx.rainbowSplash: {
      pc.line(8, 2, 8, 3, mix(WHITE, INK, 0.4));
      const bell = polygonTest([[4.4, 9], [5, 5], [8, 3.4], [11, 5], [11.6, 9]]);
      pc.fill(bell, r.base);
      pc.recolor(andTest(bell, (x) => x >= 10), r.lo);
      pc.px(6, 5, r.hi);
      pc.px(6, 6, r.hi);
      pc.line(4, 9, 12, 9, r.lo2);
      pc.px(8, 10, GOLD);
      for (let i = 0; i < 4; i++) {
        pc.px(7, 11 + i, hueShift(r.base, i * 72));
        pc.px(8, 11 + i, hueShift(r.base, i * 72 + 36));
      }
      break;
    }
    default: {
      if (weapon.category === 'melee') {
        pc.line(4, 12, 12, 4, r.base);
        pc.line(5, 12, 12, 5, r.lo);
        pc.line(3, 10, 6, 13, GOLD);
        pc.px(12, 4, WHITE);
      } else {
        pc.circle(8, 8, 4, r.base);
        pc.fill(andTest(circleTest(8, 8, 4), notTest(circleTest(7, 7, 3.6))), r.lo);
        pc.rect(6, 6, 2, 2, WHITE);
      }
    }
  }
}

export function paintWeaponIcon(
  ctx: CanvasRenderingContext2D,
  weapon: WeaponDef,
  width: number,
  height: number,
  env: EnvironmentPalette,
): void {
  const pc = new PixelCanvas(ICON_DESIGN, ICON_DESIGN);
  drawIconFrame(pc, weapon.rarity);
  const glyph = new PixelCanvas(ICON_DESIGN, ICON_DESIGN);
  drawWeaponGlyph(glyph, weapon, env);
  glyph.outline(withAlpha(INK, 255));
  pc.stamp(glyph, 0, 0);
  pc.blitTo(ctx, 0, 0, width, height);
}

// ===========================================================================
// 12. 원거리 투사체 (진행 방향 +X)
// ===========================================================================

function drawProjectileGlyph(pc: PixelCanvas, weapon: WeaponDef, env: EnvironmentPalette): void {
  const r = makeRamp(hex(weapon.color), INK, 0.6);
  const w = pc.width;
  const h = pc.height;
  const cy = h / 2;
  switch (weapon.vfx) {
    case WeaponVfx.inkDroplet: {
      const drop = orTest(circleTest(3.4, cy, 2.6), polygonTest([[3.4, cy - 2.4], [w - 0.6, cy], [3.4, cy + 2.4]]));
      pc.fill(drop, r.base);
      pc.recolor(andTest(drop, (_x, y) => y >= cy + 1), r.lo);
      pc.px(2, Math.floor(cy) - 1, WHITE);
      pc.px(3, Math.floor(cy) - 1, r.hi);
      pc.outline(r.line);
      break;
    }
    case WeaponVfx.willowArrow: {
      pc.line(1, Math.floor(cy), w - 4, Math.floor(cy), mix(env.woodLight, WHITE, 0.2));
      pc.polygon([[0, cy - 2.4], [2.6, cy - 0.6], [2.6, cy + 0.6], [0, cy + 2.4]], mix(WHITE, r.base, 0.3));
      const head = polygonTest([[w - 5.4, cy - 2.6], [w - 0.4, cy], [w - 5.4, cy + 2.6], [w - 6.4, cy]]);
      pc.fill(head, r.base);
      pc.recolor(andTest(head, (_x, y) => y >= cy), r.lo);
      pc.line(w - 6, Math.floor(cy), w - 2, Math.floor(cy), r.hi);
      break;
    }
    case WeaponVfx.paperSwallows: {
      // 종이제비: 뾰족한 부리(+X), 뒤로 젖힌 날개, 갈라진 꼬리
      const cyi = Math.floor(cy);
      const wing = polygonTest([[w - 3, cy], [w - 6, cy - 4], [w - 8, cy - 4], [w - 6.4, cy], [w - 8, cy + 4], [w - 6, cy + 4]]);
      const body = polygonTest([[w, cy], [w - 3, cy - 1.2], [2.4, cy - 1], [0, cy - 3], [1.4, cy], [0, cy + 3], [2.4, cy + 1], [w - 3, cy + 1.2]]);
      pc.fill(wing, r.base);
      pc.recolor(andTest(wing, (_x, y) => y >= cy), r.lo);
      pc.fill(body, mix(r.base, WHITE, 0.45));
      pc.line(2, cyi, w - 2, cyi, r.base);
      break;
    }
    case WeaponVfx.rainbowSplash: {
      const bead = circleTest(w / 2, cy, Math.min(w, h) / 2 - 0.8);
      pc.fill(bead, r.base);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!bead(x, y)) continue;
          const band = Math.floor((x + y) / 2.2) % 5;
          pc.px(x, y, hueShift(r.base, band * 72));
        }
      }
      pc.px(Math.floor(w / 2) - 2, Math.floor(cy) - 2, WHITE);
      pc.px(Math.floor(w / 2) - 1, Math.floor(cy) - 2, WHITE);
      pc.outline(withAlpha(mix(r.line, WHITE, 0.2), 255));
      break;
    }
    default: {
      const orb = circleTest(w / 2, cy, Math.min(w, h) / 2 - 0.8);
      pc.fill(orb, r.base);
      pc.recolor(andTest(orb, notTest(circleTest(w / 2 - 0.8, cy - 0.8, Math.min(w, h) / 2 - 1))), r.lo);
      pc.px(Math.floor(w / 2) - 1, Math.floor(cy) - 1, WHITE);
      pc.outline(r.line);
    }
  }
}

export function paintProjectile(
  ctx: CanvasRenderingContext2D,
  weapon: WeaponDef,
  width: number,
  height: number,
  env: EnvironmentPalette,
): void {
  const pc = new PixelCanvas(width, height);
  drawProjectileGlyph(pc, weapon, env);
  pc.blitTo(ctx, 0, 0, width, height);
}

// ===========================================================================
// 13. 공용 텍스처 (타일 / 문 / 허브 / VFX / 적 탄)
// ===========================================================================

function drawStoneTile(pc: PixelCanvas, seed: string, alt: boolean, env: EnvironmentPalette): void {
  const w = pc.width;
  const h = pc.height;
  pc.rect(0, 0, w, h, env.stone);
  pc.rect(0, 0, w, 1, env.stoneLight);
  pc.rect(0, 0, 1, h, env.stoneLight);
  pc.rect(0, h - 1, w, 1, env.stoneDeep);
  pc.rect(w - 1, 0, 1, h, env.stoneDeep);
  pc.px(0, 0, env.stoneEdge);
  const rnd = seededRandom(seed);
  for (let i = 0; i < 7; i++) {
    const x = 2 + Math.floor(rnd() * (w - 4));
    const y = 2 + Math.floor(rnd() * (h - 4));
    pc.px(x, y, rnd() < 0.5 ? env.stoneLight : env.stoneDeep);
  }
  // 거울 반사 사선
  pc.blend(3, h - 5, withAlpha(env.mirror, 70));
  pc.blend(4, h - 6, withAlpha(env.mirror, 90));
  pc.blend(5, h - 7, withAlpha(env.mirror, 70));
  if (alt) {
    // 거울 회랑 상감: 가운데 마름모 거울
    const cx = w / 2;
    const cy = h / 2;
    const dia = polygonTest([[cx, cy - 4.5], [cx + 4.5, cy], [cx, cy + 4.5], [cx - 4.5, cy]]);
    pc.fill(dia, env.stoneDeep);
    const inner = polygonTest([[cx, cy - 3.4], [cx + 3.4, cy], [cx, cy + 3.4], [cx - 3.4, cy]]);
    pc.fill(inner, mix(env.water, env.mirror, 0.35));
    pc.dither(andTest(inner, (x, y) => x + y < w), mix(env.mirror, WHITE, 0.2), 0.5);
    pc.px(Math.floor(cx) - 1, Math.floor(cy) - 1, WHITE);
  }
}

function drawRimTile(pc: PixelCanvas, env: EnvironmentPalette): void {
  const w = pc.width;
  const h = pc.height;
  pc.rect(0, 0, w, h, env.stoneDeep);
  pc.rect(0, 0, w, 3, env.stoneEdge);
  pc.rect(0, 0, w, 1, mix(env.stoneEdge, WHITE, 0.3));
  pc.rect(0, 3, w, 1, env.stone);
  // 물결 조각
  for (let x = 0; x < w; x++) {
    const y = 8 + Math.round(Math.sin((x / w) * Math.PI * 2) * 1.6);
    pc.px(x, y, env.stoneLight);
    pc.px(x, y + 1, env.abyss);
  }
  pc.rect(0, h - 2, w, 2, env.abyss);
  pc.px(Math.floor(w / 2), 1, WHITE);
}

function drawWaterTile(pc: PixelCanvas, deep: Rgba, mid: Rgba, light: Rgba, sparkle: Rgba, seed: string): void {
  const w = pc.width;
  const h = pc.height;
  gradientV(pc, rectTest(0, 0, w, h), 0, h, [mid, deep]);
  const rnd = seededRandom(seed);
  for (let i = 0; i < 4; i++) {
    const x = Math.floor(rnd() * w);
    const y = 2 + Math.floor(rnd() * (h - 3));
    const len = 3 + Math.floor(rnd() * 3);
    for (let k = 0; k < len; k++) pc.px((x + k) % w, y, light);
  }
  pc.px(Math.floor(rnd() * w), Math.floor(rnd() * h), sparkle);
}

function drawGate(pc: PixelCanvas, open: boolean, env: EnvironmentPalette): void {
  const outer = orTest(rectTest(3, 12, 26, 20), circleTest(16, 13, 13));
  const inner = orTest(rectTest(8, 14, 16, 18), circleTest(16, 14.5, 8.2));
  pc.fill(andTest(outer, notTest(inner)), env.stoneLight);
  pc.recolor(andTest(outer, notTest(inner), (x) => x >= 20), env.stone);
  pc.recolor(andTest(outer, notTest(inner), (_x, y) => y <= 4), env.stoneEdge);
  // 쐐기돌 줄눈
  for (const [x0, y0, x1, y1] of [[16, 0, 16, 6], [7, 4, 10, 8], [25, 4, 22, 8], [3, 18, 8, 18], [24, 18, 29, 18]] as const) {
    pc.line(x0, y0, x1, y1, env.stoneDeep);
  }
  if (open) {
    gradientV(pc, inner, 6, 32, [mix(env.mirror, WHITE, 0.5), env.mirror, env.waterLight, env.water]);
    // 빛나는 물길 줄기
    for (const lx of [12, 16, 20]) {
      for (let y = 10; y < 32; y++) {
        if (inner(lx, y) && (y + lx) % 3 !== 0) pc.px(lx, y, mix(env.foam, WHITE, 0.5));
      }
    }
    for (const [sx, sy] of [[10, 18], [22, 15], [14, 26], [19, 22]] as const) pc.px(sx, sy, WHITE);
  } else {
    pc.fill(inner, env.stoneDeep);
    pc.line(16, 7, 16, 31, env.abyss);
    for (const [rx, ry] of [[11, 17], [21, 17], [11, 27], [21, 27]] as const) pc.px(rx, ry, env.stoneEdge);
    // 잠긴 문양 (봉인)
    const seal = ringTestLocal(16, 21, 4.8, 4.8, 1.4);
    pc.fill(seal, env.seal);
    pc.line(13, 21, 19, 21, env.seal);
    pc.line(16, 18, 16, 24, env.seal);
    pc.px(16, 21, mix(env.seal, WHITE, 0.6));
    pc.dither(andTest(circleTest(16, 21, 7), notTest(circleTest(16, 21, 5))), withAlpha(env.seal, 120), 0.35, 'blend');
  }
  pc.outline(env.abyss);
}

function drawHubFloor(pc: PixelCanvas, env: EnvironmentPalette): void {
  const w = pc.width;
  const h = pc.height;
  const plank = h / 2;
  for (let row = 0; row < 2; row++) {
    const y0 = Math.round(row * plank);
    pc.rect(0, y0, w, Math.round(plank), row === 0 ? env.wood : mix(env.wood, env.woodLight, 0.25));
    pc.rect(0, y0, w, 1, env.woodLight);
    pc.rect(0, y0 + Math.round(plank) - 1, w, 1, env.woodDeep);
    const joint = row === 0 ? Math.floor(w * 0.7) : Math.floor(w * 0.25);
    pc.line(joint, y0, joint, y0 + Math.round(plank) - 1, env.woodDeep);
    pc.px(joint + 1, y0 + 2, env.woodLight);
    // 나뭇결
    pc.line(2, y0 + 3, 6, y0 + 3, env.woodDark);
    pc.line(9, y0 + 5, 13, y0 + 5, env.woodDark);
  }
}

function drawHubWall(pc: PixelCanvas, env: EnvironmentPalette): void {
  const w = pc.width;
  const h = pc.height;
  gradientV(pc, rectTest(0, 0, w, h), 0, h, [env.paper, mix(env.paper, env.paperShade, 0.6)]);
  // 창살 (8px 격자 — 이어 붙여도 맞물림)
  for (let x = 0; x < w; x += 8) pc.rect(x, 0, 1, h, env.woodDark);
  for (let y = 0; y < h; y += 8) pc.rect(0, y, w, 1, env.woodDark);
  pc.px(1, 1, WHITE);
  pc.px(9, 9, WHITE);
}

function drawHubHydrangea(pc: PixelCanvas, data: Readonly<GameData>): void {
  const leaf = makeRamp(LEAF, INK, 0.45);
  const accents = data.characters.map((c) => hex(c.palette.accent));
  const c0 = accents[0] ?? hex('#7FA8FF');
  const c1 = accents[1] ?? hueShift(c0, 160);
  // 셋째 송이: 두 강조색 사이의 보랏빛 (색상환 회전으로 파생)
  const c2 = hueShift(c1, 70);
  // 잎
  for (const [lx, ly, lr] of [[7, 24, 5], [25, 24, 5], [16, 27, 5.5], [5, 17, 3.6], [27, 17, 3.6]] as const) {
    pc.fill(ellipseTest(lx, ly, lr, lr * 0.7), leaf.base);
    pc.line(lx - lr + 1.5, ly, lx + lr - 1.5, ly, leaf.lo);
  }
  pc.recolor((_x, y) => y >= 27, leaf.lo2, leaf.base);
  // 꽃송이 3개
  const clusters: ReadonlyArray<readonly [number, number, number, Rgba]> = [
    [10, 14, 6.6, lighten(c0, 0.35)],
    [22, 13, 6.6, lighten(c1, 0.2)],
    [16, 20, 6, lighten(c2, 0.25)],
  ];
  for (const [cx, cy, cr, c] of clusters) {
    const ramp = makeRamp(c, INK, 0.6);
    pc.fill(circleTest(cx, cy, cr), ramp.base);
    pc.fill(andTest(circleTest(cx, cy, cr), notTest(circleTest(cx - 1, cy - 1, cr - 0.6))), ramp.lo);
    // 작은 네잎 꽃
    for (let y = Math.floor(cy - cr) + 1; y < cy + cr; y += 3) {
      for (let x = Math.floor(cx - cr) + 1 + (y % 2); x < cx + cr; x += 3) {
        if (!circleTest(cx, cy, cr - 0.8)(x, y)) continue;
        pc.px(x, y, ramp.hi);
        pc.px(x + 1, y + 1, ramp.lo2);
      }
    }
  }
  pc.outline(mix(leaf.line, INK, 0.3));
}

function drawHubLantern(pc: PixelCanvas, data: Readonly<GameData>, env: EnvironmentPalette): void {
  const w = pc.width;
  const accents = data.characters.map((c) => hex(c.palette.accent));
  // 청사초롱: 위는 첫째 캐릭터 강조색, 아래는 둘째 캐릭터 강조색
  const top = makeRamp(accents[0] ?? env.seal, INK, 0.5);
  const bottom = makeRamp(accents[1] ?? env.waterLight, INK, 0.5);
  const cx = w / 2;
  pc.line(Math.floor(cx), 0, Math.floor(cx), 4, env.woodDark);
  pc.rect(Math.floor(cx) - 3, 5, 6, 2, env.woodDark);
  const body = ellipseTest(cx, 15, 5.8, 8.4);
  pc.fill(body, top.base);
  pc.recolor(andTest(body, (_x, y) => y >= 19), bottom.base);
  pc.recolor(andTest(body, (x) => x >= cx + 3), top.lo, top.base);
  pc.recolor(andTest(body, (x) => x >= cx + 3), bottom.lo, bottom.base);
  pc.fill(andTest(ellipseTest(cx - 0.5, 14, 2.4, 4.2)), mix(env.glow, top.base, 0.25));
  pc.px(Math.floor(cx) - 1, 12, WHITE);
  pc.rect(Math.floor(cx) - 3, 23, 6, 2, env.woodDark);
  pc.line(Math.floor(cx), 25, Math.floor(cx), 29, bottom.hi);
  pc.px(Math.floor(cx) - 1, 29, bottom.base);
  pc.px(Math.floor(cx) + 1, 29, bottom.base);
  pc.outline(env.woodDeep);
}

function drawHubTeaTable(pc: PixelCanvas, data: Readonly<GameData>, env: EnvironmentPalette): void {
  const w = pc.width;
  // 다리
  pc.rect(4, 22, 4, 9, env.woodDark);
  pc.rect(w - 8, 22, 4, 9, env.woodDark);
  pc.rect(4, 22, 1, 9, env.wood);
  // 상판 앞면 / 윗면
  pc.rect(1, 18, w - 2, 5, env.woodDark);
  pc.rect(1, 18, w - 2, 1, env.wood);
  pc.rect(1, 11, w - 2, 7, env.woodLight);
  pc.rect(1, 11, w - 2, 1, mix(env.woodLight, WHITE, 0.3));
  pc.line(6, 14, 16, 14, env.wood);
  pc.line(28, 16, 40, 16, env.wood);
  // 청자 찻주전자
  const pot = makeRamp(env.celadon, INK, 0.5);
  const potX = Math.floor(w / 2);
  pc.fill(ellipseTest(potX, 9, 4.6, 3.6), pot.base);
  pc.fill(andTest(ellipseTest(potX, 9, 4.6, 3.6), (x) => x >= potX + 2), pot.lo);
  pc.rect(potX - 1, 4, 3, 2, pot.lo);
  pc.line(potX + 4, 8, potX + 7, 6, pot.base);
  pc.path([[potX - 4, 7], [potX - 6, 9], [potX - 4, 11]], pot.lo2);
  pc.px(potX - 2, 7, pot.hi);
  // 찻잔 둘 (캐릭터 강조색 띠)
  const cupColors = data.characters.slice(0, 2).map((c) => ({ body: hex(c.palette.outfit), band: hex(c.palette.accent) }));
  const cupXs = [10, w - 14];
  cupXs.forEach((cx, i) => {
    const cc = cupColors[i] ?? { body: WHITE, band: env.seal };
    pc.rect(cx, 9, 5, 4, cc.body);
    pc.rect(cx, 10, 5, 1, cc.band);
    pc.rect(cx + 4, 9, 1, 4, mix(cc.body, INK, 0.2));
    pc.rect(cx + 1, 9, 3, 1, env.teaWater);
  });
  pc.outline(env.woodDeep);
  // 김 (반투명)
  for (const cx of cupXs) {
    pc.blend(cx + 2, 6, withAlpha(WHITE, 140));
    pc.blend(cx + 1, 4, withAlpha(WHITE, 110));
    pc.blend(cx + 2, 2, withAlpha(WHITE, 80));
  }
}

function drawHubMirror(pc: PixelCanvas, data: Readonly<GameData>, env: EnvironmentPalette): void {
  const w = pc.width;
  const h = pc.height;
  const cx = w / 2;
  const cy = h / 2;
  // 테두리 (나무 + 금 장식)
  pc.fill(ellipseTest(cx, cy, w / 2 - 1, h / 2 - 1), env.woodDark);
  pc.fill(andTest(ellipseTest(cx, cy, w / 2 - 1, h / 2 - 1), (_x, y) => y <= cy - 6), env.wood);
  const surface = ellipseTest(cx, cy, w / 2 - 5, h / 2 - 5);
  gradientV(pc, surface, 4, h - 4, [mix(env.teaWaterLight, WHITE, 0.4), env.teaWaterLight, env.teaWater, env.teaWaterDeep]);
  // 비친 하늘: 강조색 꽃잎/구름 띠
  const tint = environmentSources(data).cool;
  pc.dither(andTest(surface, ellipseTest(cx - 6, cy - 4, 14, 4)), mix(tint, WHITE, 0.5), 0.5);
  // 반사 사선
  for (const off of [-14, -10, 8]) {
    pc.line(cx + off, cy + 8, cx + off + 8, cy - 8, withAlpha(WHITE, 255));
  }
  pc.recolor(notTest(surface), env.woodDark, WHITE);
  pc.recolor(andTest(notTest(surface), (_x, y) => y <= cy - 6), env.wood, WHITE);
  // 물결 고리
  pc.fill(ringTestLocal(cx + 8, cy + 6, 6, 2.4, 1), withAlpha(WHITE, 150), 'blend');
  // 금 장식 못
  for (const a of [0, 60, 120, 180, 240, 300]) {
    const rad = (a * Math.PI) / 180;
    pc.px(Math.round(cx + Math.cos(rad) * (w / 2 - 3) - 0.5), Math.round(cy + Math.sin(rad) * (h / 2 - 3) - 0.5), GOLD);
  }
  pc.outline(env.woodDeep);
}

/** 틴트용: 중심 흰색, 가장자리 연회색 */
function tintShape(pc: PixelCanvas, shape: ShapeTest, core: ShapeTest): void {
  pc.fill(shape, TINT_EDGE);
  pc.fill(andTest(shape, core), WHITE);
}

function drawCommon(pc: PixelCanvas, key: string, data: Readonly<GameData>): boolean {
  const env = deriveEnvironmentPalette(data);
  const w = pc.width;
  const h = pc.height;
  const cx = w / 2;
  const cy = h / 2;
  switch (key) {
    case TextureKeys.tileFloor:
      drawStoneTile(pc, 'tile.floor', false, env);
      return true;
    case TextureKeys.tileFloorAlt:
      drawStoneTile(pc, 'tile.floor_alt', true, env);
      return true;
    case TextureKeys.tileRim:
      drawRimTile(pc, env);
      return true;
    case TextureKeys.tileWater:
      drawWaterTile(pc, env.waterDeep, env.water, env.waterLight, env.foam, 'tile.water');
      return true;
    case TextureKeys.doorClosed:
      drawGate(pc, false, env);
      return true;
    case TextureKeys.doorOpen:
      drawGate(pc, true, env);
      return true;
    case TextureKeys.hubFloor:
      drawHubFloor(pc, env);
      return true;
    case TextureKeys.hubWall:
      drawHubWall(pc, env);
      return true;
    case TextureKeys.hubWater:
      drawWaterTile(pc, env.teaWaterDeep, env.teaWater, env.teaWaterLight, WHITE, 'hub.water');
      return true;
    case TextureKeys.hubHydrangea:
      drawHubHydrangea(pc, data);
      return true;
    case TextureKeys.hubLantern:
      drawHubLantern(pc, data, env);
      return true;
    case TextureKeys.hubTeaTable:
      drawHubTeaTable(pc, data, env);
      return true;
    case TextureKeys.hubMirror:
      drawHubMirror(pc, data, env);
      return true;
    case TextureKeys.vfxPetal: {
      const petal = polygonTest([[0.4, cy + 1], [cx - 0.6, 0.4], [w - 0.4, 1.4], [w - 1.2, cy + 1.4], [cx, h - 0.4]]);
      tintShape(pc, petal, ellipseTest(cx - 0.4, cy - 0.2, 1.6, 1.4));
      pc.erase(w - 1, 0);
      return true;
    }
    case TextureKeys.vfxDroplet: {
      const drop = orTest(circleTest(cx, h - 2.4, 2.4), polygonTest([[cx, 0], [cx + 2.2, h - 2.6], [cx - 2.2, h - 2.6]]));
      tintShape(pc, drop, circleTest(cx - 0.4, h - 2.8, 1.2));
      return true;
    }
    case TextureKeys.vfxRipple: {
      pc.fill(ringTestLocal(cx, cy, cx - 0.5, cy - 0.5, 2), WHITE);
      pc.fill(ringTestLocal(cx, cy, cx - 2.5, cy - 2.5, 1), TINT_EDGE);
      pc.fill(ringTestLocal(cx, cy, cx * 0.62, cy * 0.62, 1), TINT_EDGE2);
      for (const a of [30, 150, 260]) {
        const rad = (a * Math.PI) / 180;
        pc.px(Math.round(cx + Math.cos(rad) * (cx * 0.8)), Math.round(cy + Math.sin(rad) * (cy * 0.8)), WHITE);
      }
      return true;
    }
    case TextureKeys.vfxHydrangea: {
      pc.fill(circleTest(cx, cy, Math.min(cx, cy) - 1), TINT_EDGE2);
      const step = 5;
      for (let y = 3; y < h - 2; y += step) {
        for (let x = 3 + ((y / step) % 2) * 2; x < w - 2; x += step) {
          if (!circleTest(cx, cy, Math.min(cx, cy) - 2.4)(x, y)) continue;
          pc.px(x, y - 1, WHITE);
          pc.px(x - 1, y, WHITE);
          pc.px(x + 1, y, TINT_EDGE);
          pc.px(x, y + 1, TINT_EDGE);
          pc.px(x, y, TINT_EDGE2);
        }
      }
      return true;
    }
    case TextureKeys.vfxSpark: {
      pc.px(Math.floor(cx), 0, TINT_EDGE);
      pc.px(Math.floor(cx) - 1, Math.floor(cy), TINT_EDGE);
      pc.px(0, Math.floor(cy) - 1, TINT_EDGE);
      pc.rect(Math.floor(cx) - 1, Math.floor(cy) - 1, 2, 2, WHITE);
      pc.px(w - 1, Math.floor(cy), TINT_EDGE);
      pc.px(Math.floor(cx) - 1, h - 1, TINT_EDGE);
      return true;
    }
    case TextureKeys.vfxSplash: {
      tintShape(pc, ringTestLocal(cx, cy, 3.6, 3.6, 1.4), circleTest(cx, cy, 3));
      for (let i = 0; i < 8; i++) {
        const rad = ((i * 45 + 22.5) * Math.PI) / 180;
        const dx = Math.cos(rad);
        const dy = Math.sin(rad);
        pc.px(Math.floor(cx + dx * 5.6), Math.floor(cy + dy * 5.6), WHITE);
        pc.px(Math.floor(cx + dx * 7), Math.floor(cy + dy * 7), TINT_EDGE);
      }
      return true;
    }
    case TextureKeys.vfxShadow: {
      pc.fill(ellipseTest(cx, cy, cx, cy), withAlpha(BLACK, 46));
      pc.fill(ellipseTest(cx, cy, cx - 1.6, cy - 0.8), withAlpha(BLACK, 92));
      return true;
    }
    case TextureKeys.vfxRain: {
      for (let y = 0; y < h; y++) {
        const a = Math.round(40 + (y / Math.max(1, h - 1)) * 190);
        for (let x = 0; x < w; x++) pc.px(x, y, withAlpha(x === 0 ? env.foam : mix(env.foam, env.mirror, 0.5), a));
      }
      return true;
    }
    case TextureKeys.vfxPearl: {
      const radial = data.boss.patterns.find((p) => p.kind === 'radial') ?? data.boss.patterns[0];
      const r = makeRamp(radial ? hex(radial.vfxColor) : WHITE, INK, 0.6);
      const ball = circleTest(cx, cy, Math.min(cx, cy) - 1);
      pc.fill(ball, r.base);
      pc.fill(andTest(ball, notTest(circleTest(cx - 1, cy - 1, Math.min(cx, cy) - 1.6))), r.lo);
      pc.rect(Math.floor(cx) - 2, Math.floor(cy) - 2, 2, 2, WHITE);
      pc.px(Math.floor(cx) + 1, Math.floor(cy) + 1, r.hi);
      pc.outline(r.line);
      return true;
    }
    case TextureKeys.enemyBullet: {
      const ball = circleTest(cx, cy, Math.min(cx, cy) - 0.4);
      pc.fill(ball, TINT_EDGE2);
      pc.fill(circleTest(cx, cy, Math.min(cx, cy) - 1.4), TINT_EDGE);
      pc.fill(circleTest(cx - 0.4, cy - 0.4, Math.min(cx, cy) - 2.2), WHITE);
      return true;
    }
    default:
      return false;
  }
}

export function paintCommonTexture(
  ctx: CanvasRenderingContext2D,
  key: string,
  width: number,
  height: number,
  data: Readonly<GameData>,
): void {
  const pc = new PixelCanvas(width, height);
  if (!drawCommon(pc, key, data)) {
    drawMissing(pc);
  }
  pc.blitTo(ctx, 0, 0, width, height);
}

/** 알 수 없는 텍스처: 자홍/검정 체크무늬 */
function drawMissing(pc: PixelCanvas): void {
  const cell = Math.max(2, Math.floor(Math.min(pc.width, pc.height) / 4));
  for (let y = 0; y < pc.height; y++) {
    for (let x = 0; x < pc.width; x++) {
      const odd = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 1;
      pc.px(x, y, odd ? INVALID_COLOR : BLACK);
    }
  }
}

export function paintMissing(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const pc = new PixelCanvas(width, height);
  drawMissing(pc);
  pc.blitTo(ctx, 0, 0, width, height);
}

// ===========================================================================
// 14. 매니페스트 엔트리 디스패처
// ===========================================================================

/**
 * 매니페스트 엔트리 하나를 ctx(엔트리 크기의 캔버스)에 그린다.
 * 참조 데이터가 없으면 체크무늬를 그리고 false 를 반환한다.
 */
export function paintPlaceholder(ctx: CanvasRenderingContext2D, entry: AssetEntry, data: Readonly<GameData>): boolean {
  const spec = entry.placeholder;
  const fw = entry.frameWidth ?? entry.width;
  const fh = entry.frameHeight ?? entry.height;
  const count = Math.max(1, entry.frameCount ?? 1);
  const findCharacter = (id: string): CharacterDef | undefined => data.characters.find((c) => c.id === id);
  const findWeapon = (id: string): WeaponDef | undefined => data.weapons.find((w) => w.id === id);

  switch (spec.type) {
    case 'sd': {
      const character = findCharacter(spec.characterId);
      if (!character) break;
      paintSdSheet(ctx, character, findWeapon(character.startingWeaponId), fw, fh, count);
      return true;
    }
    case 'portrait': {
      const character = findCharacter(spec.characterId);
      if (!character) break;
      paintPortrait(ctx, character, findWeapon(character.startingWeaponId), entry.width, entry.height);
      return true;
    }
    case 'mascot': {
      const character = findCharacter(spec.characterId);
      if (!character) break;
      paintMascotSheet(ctx, character, fw, fh, count);
      return true;
    }
    case 'enemy': {
      const enemy = data.enemies.find((e) => e.id === spec.enemyId);
      if (!enemy) break;
      paintEnemySheet(ctx, enemy, fw, fh, count, deriveEnvironmentPalette(data));
      return true;
    }
    case 'boss': {
      if (data.boss.id !== spec.bossId) break;
      paintBossSheet(ctx, data.boss, fw, fh, count);
      return true;
    }
    case 'weaponIcon': {
      const weapon = findWeapon(spec.weaponId);
      if (!weapon) break;
      paintWeaponIcon(ctx, weapon, entry.width, entry.height, deriveEnvironmentPalette(data));
      return true;
    }
    case 'projectile': {
      const weapon = findWeapon(spec.weaponId);
      if (!weapon) break;
      paintProjectile(ctx, weapon, entry.width, entry.height, deriveEnvironmentPalette(data));
      return true;
    }
    case 'common': {
      const pc = new PixelCanvas(entry.width, entry.height);
      const ok = drawCommon(pc, spec.key, data);
      if (!ok) drawMissing(pc);
      pc.blitTo(ctx, 0, 0, entry.width, entry.height);
      return ok;
    }
  }
  paintMissing(ctx, entry.width, entry.height);
  return false;
}
