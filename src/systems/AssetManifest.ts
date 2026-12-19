/**
 * 에셋 매니페스트 — 게임 데이터(JSON)로부터 "어떤 텍스처가 어떤 크기/프레임으로 필요한가"를 계산한다.
 *
 * - 텍스처 키/애니 키/프레임 배치는 계약 파일 `textureKeys.ts` 를 따른다.
 * - 각 엔트리는 실제 PNG 경로(`file`)와 플레이스홀더 생성 규격(`placeholder`)을 함께 가진다.
 *   `file` 이 null 이거나 로드에 실패하면 PlaceholderTextureFactory 가 같은 키로 임시 텍스처를 만든다.
 * - 실제 아트로 교체할 때는 `ASSET_FILE_MAP` 에 "텍스처 키 → public/assets 기준 경로" 한 줄을 추가하면 된다.
 *   (키·크기·프레임 배치는 그대로 유지해야 렌더러/애니메이션이 수정 없이 동작한다)
 *
 * 그림 방향 규약 (실제 PNG 도 동일하게 맞춘다):
 *  - SD 캐릭터: 정면(살짝 오른쪽 3/4), 적·보스·마스코트: 오른쪽(+X)을 바라봄 → 렌더러가 flipX 로 좌우 반전
 *  - 투사체(proj.*): 진행 방향 = 오른쪽(+X, 0°) → 렌더러가 진행 각도로 회전
 */
import type { GameData } from '../types/gameData';
import {
  AnimKeys,
  KNOWN_SKILL_CLEAR_VFX,
  KNOWN_SKILL_VFX,
  KNOWN_WEAPON_VFX,
  SpriteFrames,
  TextureKeys,
  WeaponVfx,
} from './textureKeys';

// ---------------------------------------------------------------------------
// 타입
// ---------------------------------------------------------------------------

/** 플레이스홀더 생성 규격 — 어떤 데이터 항목을 어떤 그림으로 그릴지 */
export type PlaceholderSpec =
  | { type: 'sd'; characterId: string }
  | { type: 'portrait'; characterId: string }
  | { type: 'mascot'; characterId: string; mascotId: string }
  | { type: 'enemy'; enemyId: string }
  | { type: 'boss'; bossId: string }
  | { type: 'weaponIcon'; weaponId: string }
  | { type: 'projectile'; weaponId: string }
  | { type: 'common'; key: string };

/** 스프라이트시트 애니메이션 등록 규격 (Phaser AnimationManager.create 에 그대로 전달) */
export interface AnimSpec {
  key: string;
  frames: number[];
  frameRate: number;
  /** -1 = 무한 반복 */
  repeat: number;
}

export interface AssetEntry {
  /** 텍스처 키 (textureKeys.ts 규약) */
  key: string;
  kind: 'image' | 'spritesheet';
  /** 텍스처 전체 크기(px). 스프라이트시트는 frameWidth × frameCount (가로 1줄) */
  width: number;
  height: number;
  frameWidth?: number;
  frameHeight?: number;
  frameCount?: number;
  anims?: AnimSpec[];
  placeholder: PlaceholderSpec;
  /** public/assets 기준 상대 경로. null 이면 플레이스홀더만 사용 */
  file: string | null;
}

// ---------------------------------------------------------------------------
// 파일 매핑 (실제 PNG 교체 지점)
// ---------------------------------------------------------------------------

/** public/ 기준 에셋 루트. Vite 는 public/ 을 그대로 서빙하므로 'assets/...' 로 접근한다 (base: './' 호환) */
export const ASSET_BASE_PATH = 'assets/';

/**
 * 텍스처 키 → `public/assets/` 기준 PNG 경로.
 * 소하·연하 SD와 기본 LD만 실제 파일을 사용한다.
 *
 * 실제 아트로 교체하려면 아래처럼 한 줄씩 추가한다. 크기/프레임 규격은 public/assets/README.md 참고.
 *   'mascot.boseul': 'mascots/boseul.png',      // 16×16 × 2프레임
 *   'enemy.rain_haechi': 'enemies/rain_haechi.png', // 32×32 × 2프레임
 *   'boss.unseul': 'boss/unseul.png',           // 64×64 × 2프레임
 *   'weapon.sunshower_parasol': 'weapons/sunshower_parasol.png', // 16×16
 *   'proj.crystal_brush': 'projectiles/crystal_brush.png',       // 진행 방향 = 오른쪽
 *   'tile.floor': 'tiles/floor.png',            // 16×16
 *   'hub.mirror': 'hub/mirror.png',             // 64×48
 *   'vfx.petal': 'vfx/petal.png',               // 흰색 계열(틴트용)
 * 로드에 실패하면 경고 후 같은 키의 플레이스홀더로 자동 대체된다.
 */
export const ASSET_FILE_MAP: Readonly<Record<string, string>> = Object.freeze({
  [TextureKeys.sd('soha')]: 'sd/soha_sd.png',
  [TextureKeys.sd('yeonha')]: 'sd/yeonha_sd.png',
  [TextureKeys.portrait('soha')]: 'portraits/soha_ld_default.png',
  [TextureKeys.portrait('yeonha')]: 'portraits/yeonha_ld_default.png',
});

/** 네 칸 모두 걷기인 원본 시트의 몸통 축. 우산·붓을 포함한 bbox 대신 머리와 몸통 기준으로 실측했다. */
export const WALK_SHEET_AXIS_X: Readonly<Partial<Record<string, number>>> = Object.freeze({
  [TextureKeys.sd('soha')]: 19,
  [TextureKeys.sd('yeonha')]: 18,
});

// ---------------------------------------------------------------------------
// 공용 텍스처 규격
// ---------------------------------------------------------------------------

/** 애니메이션 프레임레이트 (연출 값) */
const ANIM_FPS = {
  sdIdle: 3,
  sdWalk: 8,
  mascotIdle: 4,
  enemyIdle: 3,
  bossIdle: 2,
} as const;

/** 고정 크기 공용 텍스처 규격(px). 던전 바닥 타일만 meta.rules.tilePx 를 따른다(아래 commonTextureSize) */
const FIXED_COMMON_SIZES: Readonly<Record<string, readonly [number, number]>> = {
  [TextureKeys.doorClosed]: [32, 32],
  [TextureKeys.doorOpen]: [32, 32],
  [TextureKeys.hubFloor]: [16, 16],
  [TextureKeys.hubWall]: [16, 16],
  [TextureKeys.hubWater]: [16, 16],
  [TextureKeys.hubHydrangea]: [32, 32],
  [TextureKeys.hubLantern]: [16, 32],
  [TextureKeys.hubTeaTable]: [48, 32],
  [TextureKeys.hubMirror]: [64, 48],
  [TextureKeys.vfxPetal]: [6, 6],
  [TextureKeys.vfxDroplet]: [6, 6],
  [TextureKeys.vfxRipple]: [32, 32],
  [TextureKeys.vfxHydrangea]: [24, 24],
  [TextureKeys.vfxSpark]: [4, 4],
  [TextureKeys.vfxSplash]: [16, 16],
  [TextureKeys.vfxShadow]: [16, 6],
  [TextureKeys.vfxRain]: [2, 8],
  // 적 탄 두 종은 표시 배율 1(텍셀 = 캔버스 2px)로 그려지도록 8×8 (ProjectileLayer 의 snapPixelScale)
  [TextureKeys.vfxPearl]: [8, 8],
  [TextureKeys.enemyBullet]: [8, 8],
};

/** 던전 바닥/테두리/물 타일 — 크기 = meta.rules.tilePx */
const TILE_KEYS: readonly string[] = [
  TextureKeys.tileFloor,
  TextureKeys.tileFloorAlt,
  TextureKeys.tileRim,
  TextureKeys.tileWater,
];

/**
 * 렌더러가 setTint 로 색을 입히는 흰/회색 텍스처 (중심 흰색, 가장자리 연회색).
 * 실제 PNG 로 교체할 때도 무채색으로 그려야 한다.
 */
export const TINTABLE_TEXTURE_KEYS: readonly string[] = Object.freeze([
  TextureKeys.enemyBullet,
  TextureKeys.vfxPetal,
  TextureKeys.vfxDroplet,
  TextureKeys.vfxRipple,
  TextureKeys.vfxHydrangea,
  TextureKeys.vfxSpark,
  TextureKeys.vfxSplash,
]);

export function isTintableTexture(key: string): boolean {
  return TINTABLE_TEXTURE_KEYS.includes(key);
}

/** textureKeys.ts 의 문자열 상수 키 전부 (함수형 키 제외) = 공용 텍스처 목록 */
export function listCommonTextureKeys(): string[] {
  const keys: string[] = [];
  for (const value of Object.values(TextureKeys)) {
    if (typeof value === 'string') keys.push(value);
  }
  return keys;
}

/** 공용 텍스처 크기 [w, h]. 알 수 없는 키면 null */
export function commonTextureSize(data: Readonly<GameData>, key: string): [number, number] | null {
  if (TILE_KEYS.includes(key)) {
    const tile = data.meta.rules.tilePx;
    return [tile, tile];
  }
  const fixed = FIXED_COMMON_SIZES[key];
  return fixed ? [fixed[0], fixed[1]] : null;
}

/** 원거리 투사체 텍스처 크기 — 무기 vfx 별 실루엣 (진행 방향 = +X). 목록에 없는 이름은 8×8 */
export function projectileTextureSize(vfx: string): [number, number] {
  switch (vfx) {
    case WeaponVfx.willowArrow:
      return [12, 6];
    case WeaponVfx.paperSwallows:
      return [10, 8];
    case WeaponVfx.inkDroplet:
    case WeaponVfx.rainbowSplash:
    default:
      return [8, 8];
  }
}

/**
 * 데이터의 연출 이름(weapons[].vfx, characters[].skill.vfx, 참격 스킬 clearVfx) 가운데
 * 렌더러가 모르는 이름을 찾아 경고 문장 목록으로 돌려준다 (없으면 빈 배열).
 * 모르는 이름도 실행은 되지만 기본 연출로 그려지므로, 오타를 부팅 때 알아차리게 하려는 것이다.
 */
export function findUnknownVfxNames(data: Readonly<GameData>): string[] {
  const out: string[] = [];
  const check = (path: string, name: string, known: readonly string[], fallback: string): void => {
    if (known.includes(name)) return;
    out.push(`${path} '${name}' — 렌더러가 모르는 연출 이름이라 ${fallback}으로 그립니다 (알려진 이름: ${known.join(', ')})`);
  };
  data.weapons.forEach((w, i) => check(`weapons[${i}].vfx`, w.vfx, KNOWN_WEAPON_VFX, '무기 분류 기본 연출'));
  data.characters.forEach((c, i) => {
    check(`characters[${i}].skill.vfx`, c.skill.vfx, KNOWN_SKILL_VFX, '기본 포트레이트 모티프');
    if (c.skill.type === 'slash') {
      check(`characters[${i}].skill.clearVfx`, c.skill.clearVfx, KNOWN_SKILL_CLEAR_VFX, '기본 적탄 지우기 연출');
    }
  });
  return out;
}

/** 무기 아이콘 크기 (HUD·바닥 드롭 공용) */
export const WEAPON_ICON_PX: readonly [number, number] = [16, 16];

// ---------------------------------------------------------------------------
// 매니페스트 생성
// ---------------------------------------------------------------------------

function fileFor(key: string): string | null {
  return ASSET_FILE_MAP[key] ?? null;
}

function imageEntry(key: string, width: number, height: number, placeholder: PlaceholderSpec): AssetEntry {
  return { key, kind: 'image', width, height, placeholder, file: fileFor(key) };
}

function sheetEntry(
  key: string,
  frameWidth: number,
  frameHeight: number,
  frameCount: number,
  anims: AnimSpec[],
  placeholder: PlaceholderSpec,
): AssetEntry {
  return {
    key,
    kind: 'spritesheet',
    width: frameWidth * frameCount,
    height: frameHeight,
    frameWidth,
    frameHeight,
    frameCount,
    anims,
    placeholder,
    file: fileFor(key),
  };
}

function loopAnim(key: string, frames: readonly number[], frameRate: number): AnimSpec {
  return { key, frames: [...frames], frameRate, repeat: -1 };
}

/** 같은 텍스처 키라도 파일 로드 실패 시 절차적으로 그린 시트의 자세 순서를 쓴다. */
export function sdAnimations(id: string, loaded: boolean): AnimSpec[] {
  const frames = loaded && WALK_SHEET_AXIS_X[TextureKeys.sd(id)] !== undefined
    ? SpriteFrames.sdWalkSheet
    : SpriteFrames.sd;
  return [
    loopAnim(AnimKeys.sdIdle(id), frames.idle, ANIM_FPS.sdIdle),
    loopAnim(AnimKeys.sdWalk(id), frames.walk, ANIM_FPS.sdWalk),
  ];
}

/**
 * 데이터의 모든 캐릭터·마스코트·적·보스·무기(아이콘 + 원거리 투사체)·공용 텍스처 엔트리를 만든다.
 * 순서: 캐릭터(sd, portrait, mascot) → 적 → 보스 → 무기(아이콘, 투사체) → 공용.
 */
export function buildAssetManifest(data: Readonly<GameData>): AssetEntry[] {
  const entries: AssetEntry[] = [];
  const [sdW, sdH] = data.meta.art.sdFramePx;
  const [portraitW, portraitH] = data.meta.art.ldPortraitPx;
  const mascotW = Math.max(1, Math.round(sdW * SpriteFrames.mascot.scaleOfSd));
  const mascotH = Math.max(1, Math.round(sdH * SpriteFrames.mascot.scaleOfSd));
  const bossW = sdW * SpriteFrames.boss.scaleOfSd;
  const bossH = sdH * SpriteFrames.boss.scaleOfSd;

  for (const character of data.characters) {
    entries.push(
      sheetEntry(
        TextureKeys.sd(character.id),
        sdW,
        sdH,
        SpriteFrames.sd.count,
        sdAnimations(character.id, fileFor(TextureKeys.sd(character.id)) !== null),
        { type: 'sd', characterId: character.id },
      ),
    );
    entries.push(
      imageEntry(TextureKeys.portrait(character.id), portraitW, portraitH, {
        type: 'portrait',
        characterId: character.id,
      }),
    );
    entries.push(
      sheetEntry(
        TextureKeys.mascot(character.mascot.id),
        mascotW,
        mascotH,
        SpriteFrames.mascot.count,
        [loopAnim(AnimKeys.mascotIdle(character.mascot.id), SpriteFrames.mascot.idle, ANIM_FPS.mascotIdle)],
        { type: 'mascot', characterId: character.id, mascotId: character.mascot.id },
      ),
    );
  }

  for (const enemy of data.enemies) {
    entries.push(
      sheetEntry(
        TextureKeys.enemy(enemy.id),
        sdW,
        sdH,
        SpriteFrames.enemy.count,
        [loopAnim(AnimKeys.enemyIdle(enemy.id), SpriteFrames.enemy.idle, ANIM_FPS.enemyIdle)],
        { type: 'enemy', enemyId: enemy.id },
      ),
    );
  }

  entries.push(
    sheetEntry(
      TextureKeys.boss(data.boss.id),
      bossW,
      bossH,
      SpriteFrames.boss.count,
      [loopAnim(AnimKeys.bossIdle(data.boss.id), SpriteFrames.boss.idle, ANIM_FPS.bossIdle)],
      { type: 'boss', bossId: data.boss.id },
    ),
  );

  for (const weapon of data.weapons) {
    entries.push(
      imageEntry(TextureKeys.weaponIcon(weapon.id), WEAPON_ICON_PX[0], WEAPON_ICON_PX[1], {
        type: 'weaponIcon',
        weaponId: weapon.id,
      }),
    );
    if (weapon.kind === 'projectile') {
      const [pw, ph] = projectileTextureSize(weapon.vfx);
      entries.push(imageEntry(TextureKeys.projectile(weapon.id), pw, ph, { type: 'projectile', weaponId: weapon.id }));
    }
  }

  for (const key of listCommonTextureKeys()) {
    const size = commonTextureSize(data, key);
    if (size === null) {
      // textureKeys.ts 에 새 공용 키가 추가되었는데 규격이 없으면 타일 크기로 대체하고 알린다
      console.warn(`[AssetManifest] 공용 텍스처 '${key}' 의 크기 규격이 없어 타일 크기로 생성합니다.`);
      const tile = data.meta.rules.tilePx;
      entries.push(imageEntry(key, tile, tile, { type: 'common', key }));
      continue;
    }
    entries.push(imageEntry(key, size[0], size[1], { type: 'common', key }));
  }

  return entries;
}
