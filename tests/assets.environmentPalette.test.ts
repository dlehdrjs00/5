/**
 * 환경 팔레트(R5-03) 회귀 테스트 — 던전 타일·문·허브 바닥/벽/물 텍스처와 허브 배경 구조물 색은
 * 데이터 색(characters[].palette)에서 파생된다.
 *  - 원천 색 고르기 규칙 (dark 평균 / 가장 차가운 accent / 가장 따뜻한 accent / outfit 평균)
 *  - 데이터 색을 바꾸면 해당 원천을 쓰는 환경 색과 텍스처 픽셀이 바뀌고, 다른 원천만 쓰는 텍스처는 그대로다
 *  - 지금 데이터에서는 예전 수작업 팔레트와 같은 분위기(채널 차 1 이하)
 *  - 명도 단계(어두운 → 밝은)는 데이터가 바뀌어도 유지된다
 *  - 실제 PNG 교체 경로(ASSET_FILE_MAP → 매니페스트 file)와 텍스처 크기는 그대로다
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import {
  ENVIRONMENT_COLOR_KEYS,
  deriveEnvironmentPalette,
  environmentColorSource,
  environmentSources,
  hex,
  paintCommonTexture,
  paintPlaceholder,
  type EnvironmentColorKey,
  type EnvironmentSources,
  type Rgba,
} from '../src/systems/placeholderArt';
import { ASSET_FILE_MAP, buildAssetManifest, commonTextureSize } from '../src/systems/AssetManifest';
import { TextureKeys } from '../src/systems/textureKeys';
import { environmentColors, rgbToNumber } from '../src/render/colors';

const base = raw as unknown as GameData;
const cloneData = (): GameData => structuredClone(raw) as unknown as GameData;

type SourceName = keyof EnvironmentSources;

/** 환경 텍스처 → 쓰는 원천 (placeholderArt 의 drawStoneTile/drawRimTile/drawWaterTile/drawGate/drawHubFloor/drawHubWall) */
const ENVIRONMENT_TEXTURES: ReadonlyArray<{ key: string; sources: readonly SourceName[] }> = [
  { key: TextureKeys.tileFloor, sources: ['dark', 'cool'] },
  { key: TextureKeys.tileFloorAlt, sources: ['dark', 'cool'] },
  { key: TextureKeys.tileRim, sources: ['dark'] },
  { key: TextureKeys.tileWater, sources: ['cool'] },
  // 닫힌 문 = 돌 + 봉인(warm), 열린 문 = 돌 + 물빛(cool)
  { key: TextureKeys.doorClosed, sources: ['dark', 'warm'] },
  { key: TextureKeys.doorOpen, sources: ['dark', 'cool'] },
  { key: TextureKeys.hubFloor, sources: ['warm'] },
  { key: TextureKeys.hubWall, sources: ['warm', 'light'] },
  { key: TextureKeys.hubWater, sources: ['cool'] },
];

/** 파생 전 수작업 팔레트 (기준 커밋의 placeholderArt ENV, colors.ts HUB_COLORS·RENDER_COLORS.doorGlow) */
const LEGACY_COLORS: Readonly<Record<EnvironmentColorKey, string>> = {
  abyss: '#0F1530',
  stoneDeep: '#1B2448',
  stone: '#27345F',
  stoneLight: '#384A80',
  stoneEdge: '#5468A3',
  waterDeep: '#13305E',
  water: '#1E4F8C',
  waterLight: '#4B90CF',
  mirror: '#93E6F6',
  foam: '#D2F5FF',
  doorGlow: '#8FE3F6',
  teaWaterDeep: '#1C5A6C',
  teaWater: '#2C8C9C',
  teaWaterLight: '#6CCBCB',
  celadon: '#8FC9B5',
  reflectionTint: '#8AB8FF',
  ripple: '#E8FBFF',
  mirrorNeutral: '#CFEAFF',
  deckEdge: '#2B1A10',
  frameDark: '#2E1C12',
  baseboard: '#3A2418',
  woodDeep: '#45291E',
  beam: '#4A2F1F',
  frame: '#5A3A26',
  woodDark: '#6A432E',
  deckEdgeLight: '#6E4A30',
  frameLight: '#8A5D3C',
  wood: '#9A6646',
  woodLight: '#C38D5E',
  seal: '#E2475E',
  lanternGlow: '#FFCF86',
  glow: '#FFE9A8',
  paperShade: '#E3D3B6',
  paper: '#F7EFDD',
};

/** 원천별 명도 단계 (어두운 → 밝은 순서로 적은 키) */
const LIGHTNESS_LADDERS: ReadonlyArray<readonly EnvironmentColorKey[]> = [
  ['abyss', 'stoneDeep', 'stone', 'stoneLight', 'stoneEdge'],
  ['waterDeep', 'water', 'waterLight', 'mirror', 'foam'],
  ['teaWaterDeep', 'teaWater', 'teaWaterLight', 'celadon'],
  ['deckEdge', 'frameDark', 'baseboard', 'woodDeep', 'beam', 'frame', 'woodDark', 'deckEdgeLight', 'frameLight', 'wood', 'woodLight'],
  ['seal', 'lanternGlow', 'glow'],
  ['paperShade', 'paper'],
];

/** HSL 명도 (0..1) */
function lightness(c: Rgba): number {
  return (Math.max(c.r, c.g, c.b) + Math.min(c.r, c.g, c.b)) / 2 / 255;
}

interface FakeImageData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** placeholderArt 가 쓰는 2D 컨텍스트 기능(createImageData / putImageData)만 흉내 낸 캔버스 */
class FakeCanvas2D {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8ClampedArray(width * height * 4);
  }

  createImageData(w: number, h: number): FakeImageData {
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }

  putImageData(img: FakeImageData, dx: number, dy: number): void {
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const tx = dx + x;
        const ty = dy + y;
        if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) continue;
        const si = (y * img.width + x) * 4;
        const di = (ty * this.width + tx) * 4;
        for (let k = 0; k < 4; k++) this.pixels[di + k] = img.data[si + k];
      }
    }
  }
}

function paintKey(key: string, data: GameData): Uint8ClampedArray {
  const size = commonTextureSize(data, key);
  if (size === null) throw new Error(`크기를 모르는 텍스처: ${key}`);
  const ctx = new FakeCanvas2D(size[0], size[1]);
  paintCommonTexture(ctx as unknown as CanvasRenderingContext2D, key, size[0], size[1], data);
  return ctx.pixels;
}

function sameBytes(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 원천 하나만 바꾼 데이터 사본 (역할이 바뀌지 않도록: 바꾼 accent 도 계속 가장 차갑거나 가장 따뜻하다) */
function variant(source: SourceName): GameData {
  const d = cloneData();
  const soha = d.characters.find((c) => c.id === 'soha') ?? d.characters[0];
  const yeonha = d.characters.find((c) => c.id === 'yeonha') ?? d.characters[1];
  switch (source) {
    case 'dark':
      for (const c of d.characters) c.palette.dark = '#3B2A1E';
      break;
    case 'cool':
      yeonha.palette.accent = '#4A6BF0';
      break;
    case 'warm':
      soha.palette.accent = '#E89A3C';
      break;
    case 'light':
      for (const c of d.characters) c.palette.outfit = '#E8FFF0';
      break;
  }
  return d;
}

const SOURCES: readonly SourceName[] = ['dark', 'cool', 'warm', 'light'];

describe('환경 색 원천 고르기', () => {
  it('dark/light 는 캐릭터 palette.dark/outfit 평균, cool/warm 은 가장 차갑고 따뜻한 accent', () => {
    const src = environmentSources(base);
    const darks = base.characters.map((c) => hex(c.palette.dark));
    const outfits = base.characters.map((c) => hex(c.palette.outfit));
    const accents = base.characters.map((c) => hex(c.palette.accent));
    const avg = (cs: Rgba[], ch: 'r' | 'g' | 'b'): number => cs.reduce((s, c) => s + c[ch], 0) / cs.length;
    // 채널 값은 정수로 반올림된다
    for (const ch of ['r', 'g', 'b'] as const) {
      expect(Math.abs(src.dark[ch] - avg(darks, ch))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(src.light[ch] - avg(outfits, ch))).toBeLessThanOrEqual(0.5);
    }
    const coolest = accents.reduce((best, c) => (c.b - c.r > best.b - best.r ? c : best));
    const warmest = accents.reduce((best, c) => (c.r - c.b > best.r - best.b ? c : best));
    expect(src.cool).toEqual(coolest);
    expect(src.warm).toEqual(warmest);
  });

  it('모든 환경 색은 네 원천 가운데 하나에서 오고, 모든 키가 위 표(LEGACY_COLORS)에 있다', () => {
    expect([...ENVIRONMENT_COLOR_KEYS].sort()).toEqual(Object.keys(LEGACY_COLORS).sort());
    for (const key of ENVIRONMENT_COLOR_KEYS) expect(SOURCES).toContain(environmentColorSource(key));
  });

  it('바꾼 사본에서도 원천 역할이 유지된다 (테스트 전제)', () => {
    const cool = environmentSources(variant('cool'));
    expect(cool.cool).toEqual(hex('#4A6BF0'));
    expect(cool.warm).toEqual(environmentSources(base).warm);
    const warm = environmentSources(variant('warm'));
    expect(warm.warm).toEqual(hex('#E89A3C'));
    expect(warm.cool).toEqual(environmentSources(base).cool);
  });
});

describe('데이터 색 → 환경 팔레트', () => {
  it('지금 데이터에서는 예전 수작업 팔레트와 같은 분위기 (채널 차 1 이하)', () => {
    const palette = deriveEnvironmentPalette(base);
    for (const key of ENVIRONMENT_COLOR_KEYS) {
      const want = hex(LEGACY_COLORS[key]);
      const got = palette[key];
      const diff = Math.max(Math.abs(got.r - want.r), Math.abs(got.g - want.g), Math.abs(got.b - want.b));
      expect({ key, diff: diff <= 1 }).toEqual({ key, diff: true });
    }
  });

  it('원천 색을 바꾸면 그 원천의 환경 색만 바뀐다', () => {
    const before = deriveEnvironmentPalette(base);
    for (const source of SOURCES) {
      const after = deriveEnvironmentPalette(variant(source));
      for (const key of ENVIRONMENT_COLOR_KEYS) {
        const changed = rgbToNumber(after[key]) !== rgbToNumber(before[key]);
        expect({ source, key, changed }).toEqual({ source, key, changed: environmentColorSource(key) === source });
      }
    }
  });

  it('명도 단계(어두운 미궁 / 밝은 찻집)는 데이터가 바뀌어도 그대로', () => {
    for (const data of [base, ...SOURCES.map(variant)]) {
      const palette = deriveEnvironmentPalette(data);
      for (const ladder of LIGHTNESS_LADDERS) {
        for (let i = 1; i < ladder.length; i++) {
          expect(lightness(palette[ladder[i]])).toBeGreaterThan(lightness(palette[ladder[i - 1]]));
        }
      }
    }
  });

  it('렌더러용 0xRRGGBB 값(environmentColors)도 같은 팔레트를 따른다', () => {
    for (const data of [base, variant('warm')]) {
      const palette = deriveEnvironmentPalette(data);
      const colors = environmentColors(data);
      for (const key of ENVIRONMENT_COLOR_KEYS) expect(colors[key]).toBe(rgbToNumber(palette[key]));
    }
    expect(environmentColors(variant('warm')).frame).not.toBe(environmentColors(base).frame);
    expect(environmentColors(variant('cool')).doorGlow).not.toBe(environmentColors(base).doorGlow);
  });
});

describe('환경 텍스처 픽셀 (플레이스홀더)', () => {
  it('같은 데이터면 같은 픽셀 (결정론)', () => {
    for (const { key } of ENVIRONMENT_TEXTURES) expect(sameBytes(paintKey(key, base), paintKey(key, cloneData()))).toBe(true);
  });

  it('원천 색을 바꾸면 그 원천을 쓰는 텍스처만 다시 칠해진다', () => {
    for (const source of SOURCES) {
      const data = variant(source);
      for (const { key, sources } of ENVIRONMENT_TEXTURES) {
        const changed = !sameBytes(paintKey(key, base), paintKey(key, data));
        expect({ source, key, changed }).toEqual({ source, key, changed: sources.includes(source) });
      }
    }
  });

  it('매니페스트 디스패처(paintPlaceholder)로 그려도 같은 결과이고 성공을 돌려준다', () => {
    const manifest = buildAssetManifest(base);
    for (const { key } of ENVIRONMENT_TEXTURES) {
      const entry = manifest.find((e) => e.key === key);
      expect(entry).toBeDefined();
      if (entry === undefined) continue;
      const ctx = new FakeCanvas2D(entry.width, entry.height);
      expect(paintPlaceholder(ctx as unknown as CanvasRenderingContext2D, entry, base)).toBe(true);
      expect(sameBytes(ctx.pixels, paintKey(key, base))).toBe(true);
    }
  });
});

describe('실제 PNG 교체 경로 유지', () => {
  it('환경 텍스처는 공용 플레이스홀더 엔트리이고 파일 경로는 ASSET_FILE_MAP 을 따른다', () => {
    const manifest = buildAssetManifest(base);
    for (const { key } of ENVIRONMENT_TEXTURES) {
      const entry = manifest.find((e) => e.key === key);
      const size = commonTextureSize(base, key);
      expect(size).not.toBeNull();
      expect(entry).toMatchObject({ kind: 'image', placeholder: { type: 'common', key }, file: ASSET_FILE_MAP[key] ?? null });
      expect([entry?.width, entry?.height]).toEqual(size);
    }
  });

  it('던전 타일은 데이터 tilePx, 문은 32×32, 허브 바닥·벽·물은 16×16 그대로', () => {
    const tile = base.meta.rules.tilePx;
    for (const key of [TextureKeys.tileFloor, TextureKeys.tileFloorAlt, TextureKeys.tileRim, TextureKeys.tileWater]) {
      expect(commonTextureSize(base, key)).toEqual([tile, tile]);
    }
    expect(commonTextureSize(base, TextureKeys.doorClosed)).toEqual([32, 32]);
    expect(commonTextureSize(base, TextureKeys.doorOpen)).toEqual([32, 32]);
    for (const key of [TextureKeys.hubFloor, TextureKeys.hubWall, TextureKeys.hubWater]) {
      expect(commonTextureSize(base, key)).toEqual([16, 16]);
    }
  });

  it('여의주 탄(vfx.pearl)은 적 탄과 같은 8×8', () => {
    expect(commonTextureSize(base, TextureKeys.vfxPearl)).toEqual([8, 8]);
    expect(commonTextureSize(base, TextureKeys.vfxPearl)).toEqual(commonTextureSize(base, TextureKeys.enemyBullet));
  });
});
