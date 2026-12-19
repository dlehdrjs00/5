/**
 * 연출 이름(vfx) 목록 회귀 테스트 (R4-06).
 *  - 지금 데이터의 weapons[].vfx / characters[].skill.vfx / 참격 스킬 clearVfx 값을 고정하고, 모두 렌더러 목록에 있다
 *  - 오타 하나는 부팅 경고(findUnknownVfxNames) 한 줄로 드러나고, 그림은 기본 연출로 물러난다
 *  - 목록의 이름마다 전용 그림 분기가 있다 (아이콘·투사체는 픽셀로, Phaser 레이어는 원문으로 확인)
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, WeaponDef } from '../src/types/gameData';
import { buildAssetManifest, findUnknownVfxNames, projectileTextureSize, WEAPON_ICON_PX } from '../src/systems/AssetManifest';
import { deriveEnvironmentPalette, paintProjectile, paintWeaponIcon } from '../src/systems/placeholderArt';
import {
  KNOWN_SKILL_CLEAR_VFX,
  KNOWN_SKILL_VFX,
  KNOWN_WEAPON_VFX,
  SkillClearVfx,
  SkillVfx,
  TextureKeys,
  WeaponVfx,
} from '../src/systems/textureKeys';

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;
const readSource = (path: string): string => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

const data = raw as unknown as GameData;
const cloneData = (): GameData => structuredClone(raw) as unknown as GameData;
const UNKNOWN_NAME = 'notARealVfxName';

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

function sameBytes(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function iconPixels(weapon: WeaponDef): Uint8ClampedArray {
  const [w, h] = WEAPON_ICON_PX;
  const ctx = new FakeCanvas2D(w, h);
  paintWeaponIcon(ctx as unknown as CanvasRenderingContext2D, weapon, w, h, deriveEnvironmentPalette(data));
  return ctx.pixels;
}

function projectilePixels(weapon: WeaponDef, w: number, h: number): Uint8ClampedArray {
  const ctx = new FakeCanvas2D(w, h);
  paintProjectile(ctx as unknown as CanvasRenderingContext2D, weapon, w, h, deriveEnvironmentPalette(data));
  return ctx.pixels;
}

describe('데이터 연출 이름 고정', () => {
  it('무기 vfx 값', () => {
    expect(data.weapons.map((w) => [w.id, w.kind, w.vfx])).toEqual([
      ['sunshower_parasol', 'sector', WeaponVfx.parasolSweep],
      ['crescent_hairpin', 'sector', WeaponVfx.crescentSlash],
      ['lotus_fans', 'sector', WeaponVfx.crossingFans],
      ['full_moon_jade', 'sector', WeaponVfx.jadeRing],
      ['crystal_brush', 'projectile', WeaponVfx.inkDroplet],
      ['willow_bow', 'projectile', WeaponVfx.willowArrow],
      ['paper_swallow', 'projectile', WeaponVfx.paperSwallows],
      ['rain_chime', 'projectile', WeaponVfx.rainbowSplash],
    ]);
  });

  it('스킬 vfx / 참격 스킬 clearVfx 값', () => {
    expect(
      data.characters.map((c) => [c.id, c.skill.type, c.skill.vfx, c.skill.type === 'slash' ? c.skill.clearVfx : null]),
    ).toEqual([
      ['soha', 'slash', SkillVfx.foxFireSlash, SkillClearVfx.cherryPetalBurst],
      ['yeonha', 'targetPulse', SkillVfx.hydrangeaRipple, null],
    ]);
  });

  it('지금 데이터의 이름은 모두 렌더러 목록에 있어 부팅 경고가 없다', () => {
    for (const w of data.weapons) expect(KNOWN_WEAPON_VFX).toContain(w.vfx);
    for (const c of data.characters) {
      expect(KNOWN_SKILL_VFX).toContain(c.skill.vfx);
      if (c.skill.type === 'slash') expect(KNOWN_SKILL_CLEAR_VFX).toContain(c.skill.clearVfx);
    }
    expect(findUnknownVfxNames(data)).toEqual([]);
  });
});

describe('모르는 이름 경고 (findUnknownVfxNames)', () => {
  it("무기 vfx 오타('crossingFan') 하나 → 경고 한 줄 (경로·이름 포함)", () => {
    const d = cloneData();
    const index = d.weapons.findIndex((w) => w.vfx === WeaponVfx.crossingFans);
    expect(index).toBeGreaterThanOrEqual(0);
    d.weapons[index].vfx = 'crossingFan';
    const warnings = findUnknownVfxNames(d);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`weapons[${index}].vfx`);
    expect(warnings[0]).toContain("'crossingFan'");
  });

  it('스킬 vfx 오타 → 경고 한 줄', () => {
    const d = cloneData();
    d.characters[1].skill.vfx = 'hydrangeaRiple';
    const warnings = findUnknownVfxNames(d);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('characters[1].skill.vfx');
  });

  it('참격 스킬 clearVfx 오타 → 경고 한 줄', () => {
    const d = cloneData();
    const index = d.characters.findIndex((c) => c.skill.type === 'slash');
    expect(index).toBeGreaterThanOrEqual(0);
    const skill = d.characters[index].skill;
    if (skill.type !== 'slash') return;
    skill.clearVfx = 'cherryPetalBust';
    const warnings = findUnknownVfxNames(d);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`characters[${index}].skill.clearVfx`);
  });

  it('부팅 때 AssetLoader 가 경고를 콘솔에 남긴다', () => {
    const loader = readSource('../src/systems/AssetLoader.ts');
    expect(loader).toContain('findUnknownVfxNames(');
    expect(loader).toMatch(/console\.warn\(/);
  });
});

describe('이름마다 전용 그림 분기', () => {
  it('무기 아이콘: 목록의 이름은 모르는 이름(기본 모양)과 다르게 그린다', () => {
    for (const weapon of data.weapons) {
      const fallback = iconPixels({ ...weapon, vfx: UNKNOWN_NAME });
      expect({ id: weapon.id, dedicated: !sameBytes(iconPixels(weapon), fallback) }).toEqual({ id: weapon.id, dedicated: true });
    }
  });

  it('원거리 투사체: 크기는 vfx 별 실루엣, 모르는 이름은 8×8 기본 탄', () => {
    expect(projectileTextureSize(WeaponVfx.willowArrow)).toEqual([12, 6]);
    expect(projectileTextureSize(WeaponVfx.paperSwallows)).toEqual([10, 8]);
    expect(projectileTextureSize(WeaponVfx.inkDroplet)).toEqual([8, 8]);
    expect(projectileTextureSize(WeaponVfx.rainbowSplash)).toEqual([8, 8]);
    expect(projectileTextureSize(UNKNOWN_NAME)).toEqual([8, 8]);
    const manifest = buildAssetManifest(data);
    for (const weapon of data.weapons.filter((w) => w.kind === 'projectile')) {
      const entry = manifest.find((e) => e.key === TextureKeys.projectile(weapon.id));
      expect(entry).toBeDefined();
      if (entry === undefined) continue;
      expect([entry.width, entry.height]).toEqual(projectileTextureSize(weapon.vfx));
      const fallback = projectilePixels({ ...weapon, vfx: UNKNOWN_NAME }, entry.width, entry.height);
      expect(sameBytes(projectilePixels(weapon, entry.width, entry.height), fallback)).toBe(false);
    }
  });

  it('오타가 나도 매니페스트는 만들어지고 투사체는 기본 크기로 물러난다', () => {
    const d = cloneData();
    const index = d.weapons.findIndex((w) => w.vfx === WeaponVfx.willowArrow);
    d.weapons[index].vfx = 'willowArow';
    const entry = buildAssetManifest(d).find((e) => e.key === TextureKeys.projectile(d.weapons[index].id));
    expect(entry).toMatchObject({ width: 8, height: 8 });
  });

  it('휘두르기(SwingLayer)와 적탄 지우기(DungeonRenderer)도 데이터의 이름마다 분기가 있다', () => {
    const swing = readSource('../src/render/SwingLayer.ts');
    for (const weapon of data.weapons.filter((w) => w.kind === 'sector')) {
      const key = Object.entries(WeaponVfx).find(([, v]) => v === weapon.vfx)?.[0];
      expect(key).toBeDefined();
      expect(swing).toContain(`WeaponVfx.${key}`);
    }
    const renderer = readSource('../src/render/DungeonRenderer.ts');
    for (const name of KNOWN_SKILL_CLEAR_VFX) {
      const key = Object.entries(SkillClearVfx).find(([, v]) => v === name)?.[0];
      expect(renderer).toContain(`SkillClearVfx.${key}`);
    }
  });
});
