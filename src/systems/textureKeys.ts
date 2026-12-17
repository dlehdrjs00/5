/**
 * 텍스처/애니메이션 키 계약 (AssetManifest·PlaceholderTextureFactory·렌더러가 공유).
 *
 * 키는 데이터 id 로부터 만들어진다. 실제 PNG 로 교체할 때도 키는 그대로이며
 * AssetManifest 의 파일 매핑만 바꾸면 된다.
 *
 * 스프라이트시트 프레임 배치 규약 (실제 PNG 도 동일한 배치를 따라야 한다):
 *  - SD 캐릭터 (sd.<characterId>): 프레임 = meta.art.sdFramePx (32×32), 가로 4프레임
 *      [0] idle A, [1] idle B, [2] walk A, [3] walk B
 *  - 적 (enemy.<enemyId>): 프레임 = sdFramePx, 가로 2프레임 [0] idle A, [1] idle B
 *  - 보스 (boss.<bossId>): 프레임 = sdFramePx × 2 (64×64), 가로 2프레임 [0] idle A, [1] idle B
 *  - 마스코트 (mascot.<mascotId>): 프레임 = sdFramePx ÷ 2 (16×16), 가로 2프레임
 *  - LD 포트레이트 (portrait.<characterId>): 단일 이미지 meta.art.ldPortraitPx (192×256)
 */

export const TextureKeys = {
  sd: (characterId: string): string => `sd.${characterId}`,
  portrait: (characterId: string): string => `portrait.${characterId}`,
  mascot: (mascotId: string): string => `mascot.${mascotId}`,
  enemy: (enemyId: string): string => `enemy.${enemyId}`,
  boss: (bossId: string): string => `boss.${bossId}`,
  /** 16×16 무기 아이콘 (HUD, 바닥 드롭) */
  weaponIcon: (weaponId: string): string => `weapon.${weaponId}`,
  /** 원거리 무기 투사체 (8×8 내외) */
  projectile: (weaponId: string): string => `proj.${weaponId}`,
  /** 적 탄 공용 (흰색 계열 — 런타임에 color 로 tint) */
  enemyBullet: 'proj.enemy',

  // 던전 타일/구조물 (16×16 타일, 문은 32×32)
  tileFloor: 'tile.floor',
  tileFloorAlt: 'tile.floor_alt',
  tileRim: 'tile.rim',
  tileWater: 'tile.water',
  doorClosed: 'door.closed',
  doorOpen: 'door.open',

  // 허브(물거울 찻집) 배경
  hubFloor: 'hub.floor',
  hubWall: 'hub.wall',
  hubWater: 'hub.water',
  hubHydrangea: 'hub.hydrangea',
  hubLantern: 'hub.lantern',
  hubTeaTable: 'hub.tea_table',
  hubMirror: 'hub.mirror',

  // VFX 파티클/스프라이트
  vfxPetal: 'vfx.petal',
  vfxDroplet: 'vfx.droplet',
  vfxRipple: 'vfx.ripple',
  vfxHydrangea: 'vfx.hydrangea',
  vfxSpark: 'vfx.spark',
  vfxSplash: 'vfx.splash',
  vfxShadow: 'vfx.shadow',
  vfxRain: 'vfx.rain',
  vfxPearl: 'vfx.pearl',
} as const;

export const AnimKeys = {
  sdIdle: (characterId: string): string => `anim.sd.${characterId}.idle`,
  sdWalk: (characterId: string): string => `anim.sd.${characterId}.walk`,
  enemyIdle: (enemyId: string): string => `anim.enemy.${enemyId}.idle`,
  bossIdle: (bossId: string): string => `anim.boss.${bossId}.idle`,
  mascotIdle: (mascotId: string): string => `anim.mascot.${mascotId}.idle`,
} as const;

/** 스프라이트시트 프레임 인덱스 규약 */
export const SpriteFrames = {
  sd: { count: 4, idle: [0, 1], walk: [2, 3] },
  enemy: { count: 2, idle: [0, 1] },
  boss: { count: 2, idle: [0, 1], scaleOfSd: 2 },
  mascot: { count: 2, idle: [0, 1], scaleOfSd: 0.5 },
} as const;
