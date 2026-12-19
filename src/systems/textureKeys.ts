/**
 * 텍스처/애니메이션 키 계약 (AssetManifest·PlaceholderTextureFactory·렌더러가 공유).
 *
 * 키는 데이터 id 로부터 만들어진다. 실제 PNG 로 교체할 때도 키는 그대로이며
 * AssetManifest 의 파일 매핑만 바꾸면 된다.
 *
 * 스프라이트시트 프레임 배치 규약 (실제 PNG 도 동일한 배치를 따라야 한다):
 *  - SD 캐릭터 (sd.<characterId>): 프레임 = meta.art.sdFramePx (32×32), 가로 4프레임
 *      소하·연하 원본 PNG는 [0] 대기, [0,1,2,3] 걷기
 *      그 밖의 시트와 플레이스홀더는 [0,1] 대기, [2,3] 걷기
 *  - 적 (enemy.<enemyId>): 프레임 = sdFramePx, 가로 2프레임 [0] idle A, [1] idle B
 *  - 보스 (boss.<bossId>): 프레임 = sdFramePx × 2 (64×64), 가로 2프레임 [0] idle A, [1] idle B
 *  - 마스코트 (mascot.<mascotId>): 프레임 = sdFramePx ÷ 2 (16×16), 가로 2프레임
 *  - LD 포트레이트 (portrait.<characterId>): 단일 이미지 meta.art.ldPortraitPx (192×256)
 *
 * 렌더러가 이름으로 알아보는 연출 이름(WeaponVfx·SkillVfx·SkillClearVfx)도 이 파일에서 한 번만 정의해
 * 휘두르기 모양·투사체 크기·플레이스홀더 그림 분기·부팅 경고가 같은 목록을 쓴다.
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
  sdWalkSheet: { idle: [0], walk: [0, 1, 2, 3] },
  enemy: { count: 2, idle: [0, 1] },
  boss: { count: 2, idle: [0, 1], scaleOfSd: 2 },
  mascot: { count: 2, idle: [0, 1], scaleOfSd: 0.5 },
} as const;

/**
 * 렌더러·플레이스홀더가 이름으로 알아보는 연출(vfx) 이름 — 데이터의 weapons[].vfx, characters[].skill.vfx,
 * 대시 스킬의 skill.clearVfx 값이 여기 있으면 전용 연출로 그린다.
 * 데이터 값은 자유 문자열이라 새 이름도 로드는 되지만, 목록에 없는 이름은 기본 연출로 그려진다
 * (휘두르기 = 기본 부채꼴, 투사체 = 8×8 탄, 아이콘 = 무기 분류 기본 모양, 적탄 지우기 = 기본 꽃잎).
 * 부팅 때 AssetLoader 가 목록에 없는 이름을 console.warn 으로 알린다 (AssetManifest.findUnknownVfxNames).
 */
export const WeaponVfx = {
  /** 장우산 휘두르기 (기본 부채꼴) */
  parasolSweep: 'parasolSweep',
  /** 초승달 띠 */
  crescentSlash: 'crescentSlash',
  /** 양쪽에서 교차하는 부채 */
  crossingFans: 'crossingFans',
  /** 360° 회전 고리 */
  jadeRing: 'jadeRing',
  /** 먹물 방울 탄 */
  inkDroplet: 'inkDroplet',
  /** 버들 화살 (12×6) */
  willowArrow: 'willowArrow',
  /** 종이제비 (10×8) */
  paperSwallows: 'paperSwallows',
  /** 무지개 물보라 탄 */
  rainbowSplash: 'rainbowSplash',
} as const;
export type WeaponVfxName = (typeof WeaponVfx)[keyof typeof WeaponVfx];

/** 스킬 연출 이름 (포트레이트 배경 모티프에 쓰인다) */
export const SkillVfx = {
  /** 벚꽃잎 자취 → 꽃잎 모티프 */
  cherryPetalTrail: 'cherryPetalTrail',
  /** 수국 물빛 파문 → 물방울 고리 모티프 */
  hydrangeaRipple: 'hydrangeaRipple',
} as const;
export type SkillVfxName = (typeof SkillVfx)[keyof typeof SkillVfx];

/** 대시 스킬이 적탄을 지울 때의 연출 이름 (SimEvent bulletErased, by 'dash') */
export const SkillClearVfx = {
  /** 지운 탄이 벚꽃잎 다발로 터진다 */
  cherryPetalBurst: 'cherryPetalBurst',
} as const;
export type SkillClearVfxName = (typeof SkillClearVfx)[keyof typeof SkillClearVfx];

export const KNOWN_WEAPON_VFX: readonly string[] = Object.freeze(Object.values(WeaponVfx));
export const KNOWN_SKILL_VFX: readonly string[] = Object.freeze(Object.values(SkillVfx));
export const KNOWN_SKILL_CLEAR_VFX: readonly string[] = Object.freeze(Object.values(SkillClearVfx));
