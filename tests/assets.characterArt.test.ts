/** 정식 SD/LD 파일, 로더가 실제 채택한 시트별 애니메이션과 몸통 축을 검증한다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Phaser from 'phaser';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { AssetLoader, ASSET_REPORT_REGISTRY_KEY } from '../src/systems/AssetLoader';
import { ASSET_FILE_MAP, buildAssetManifest, sdAnimations, type AnimSpec } from '../src/systems/AssetManifest';
import { PlaceholderTextureFactory } from '../src/systems/PlaceholderTextureFactory';
import { AnimKeys, TextureKeys } from '../src/systems/textureKeys';
import { faceSd, loadedSdAxis } from '../src/render/textures';

vi.mock('phaser', () => ({
  Loader: { Events: { FILE_LOAD_ERROR: 'loaderror' } },
  Textures: { FilterMode: { NEAREST: 0 } },
}));
afterEach(() => vi.restoreAllMocks());

const data = raw as unknown as GameData;
const manifest = new Map(buildAssetManifest(data).map((entry) => [entry.key, entry]));
const nodeFs = 'node:fs';
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: URL): Uint8Array };
const files = {
  'sd.soha': 'sd/soha_sd.png',
  'sd.yeonha': 'sd/yeonha_sd.png',
  'portrait.soha': 'portraits/soha_ld_default.png',
  'portrait.yeonha': 'portraits/yeonha_ld_default.png',
};

describe('기본 캐릭터 아트', () => {
  it('정식 PNG는 두 캐릭터의 SD와 기본 LD 4장만 매핑한다', () => {
    expect(ASSET_FILE_MAP).toEqual(files);
  });

  it.each(Object.entries(files))('%s 파일이 존재하고 PNG IHDR과 매니페스트 규격이 일치한다', (key, file) => {
    const bytes = fs.readFileSync(new URL('../public/assets/' + file, import.meta.url));
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(String.fromCharCode(...bytes.subarray(12, 16))).toBe('IHDR');
    const sd = key.startsWith('sd.');
    const width = sd ? 128 : 192;
    const height = sd ? 32 : 256;
    // PNG 비트 깊이 8, 컬러 타입 6 = RGBA.
    expect([header.getUint32(16), header.getUint32(20), bytes[24], bytes[25]]).toEqual([width, height, 8, 6]);
    expect(manifest.get(key)).toMatchObject({
      file, width, height,
      ...(sd ? { kind: 'spritesheet', frameWidth: 32, frameHeight: 32, frameCount: 4 } : { kind: 'image' }),
    });
  });
});

/** 네트워크·캔버스만 대역으로 두고 실제 queue → finalize → 애니메이션 등록을 통과한다. */
function boot(missing: string[]) {
  const textures = new Set<string>();
  const anims = new Map<string, AnimSpec>();
  const receive = (key: string) => { if (!missing.includes(key)) textures.add(key); };
  const scene = {
    load: { on: vi.fn(), off: vi.fn(), image: receive, spritesheet: receive },
    textures: {
      exists: (key: string) => textures.has(key),
      get: (key: string) => ({ source: [manifest.get(key)], has: () => true, setFilter: vi.fn() }),
    },
    anims: {
      exists: (key: string) => anims.has(key),
      generateFrameNumbers: (_key: string, spec: { frames: number[] }) => spec.frames,
      create: (spec: AnimSpec) => anims.set(spec.key, spec),
    },
    registry: new Map(),
  } as unknown as Phaser.Scene;
  vi.spyOn(PlaceholderTextureFactory.prototype, 'generate').mockImplementation(({ key }) => { textures.add(key); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const loader = new AssetLoader(scene, data);
  loader.queue();
  const report = loader.finalize();
  scene.registry.set(ASSET_REPORT_REGISTRY_KEY, report);
  return { scene, report, anims };
}

describe('정식 시트와 절차적 시트의 재생 규약 분리', () => {
  it.each([[], ['sd.soha'], ['sd.yeonha'], ['sd.soha', 'sd.yeonha']].map(missing => ({ missing })))(
    '불러오지 못한 키만 임시 동작을 쓴다 ($missing)',
    ({ missing }) => {
      const { scene, report, anims } = boot(missing);
      expect(report.failed).toEqual(missing);
      for (const [id, axis] of [['soha', 19], ['yeonha', 18]] as const) {
        const key = TextureKeys.sd(id);
        const fallback = missing.includes(key);
        expect(anims.get(AnimKeys.sdIdle(id))).toMatchObject({
          frames: fallback ? [0, 1] : [0], frameRate: 3, repeat: -1,
        });
        expect(anims.get(AnimKeys.sdWalk(id))).toMatchObject({
          frames: fallback ? [2, 3] : [0, 1, 2, 3], frameRate: 8, repeat: -1,
        });
        expect(loadedSdAxis(scene, key)).toBe(fallback ? null : axis);
      }
    },
  );

  it('새 키는 PNG가 있어도 전용 시트로 지정하기 전에는 기존 규약을 쓴다', () => {
    expect(sdAnimations('other', true).map((a) => a.frames)).toEqual([[0, 1], [2, 3]]);
  });

  it.each([19, 18, null])('좌우 반전 후에도 몸통 축 %s와 세로 원점을 보존한다', (axis) => {
    const sprite = {
      width: 32, displayOriginX: 16, originY: 0.75, setFlipX: vi.fn(),
      setOrigin(x: number, y: number) { this.displayOriginX = 32 * x; this.originY = y; },
    };
    for (const left of [false, true, false]) {
      faceSd(sprite as unknown as Phaser.GameObjects.Sprite, left, axis);
      expect(sprite.setFlipX).toHaveBeenLastCalledWith(left);
      expect(left ? 32 - sprite.displayOriginX : sprite.displayOriginX).toBe(axis ?? 16);
      expect(sprite.originY).toBe(0.75);
    }
  });
});
