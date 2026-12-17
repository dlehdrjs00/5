# public/assets — 실제 아트 교체 가이드

지금 게임의 모든 그림(SD 캐릭터, 마스코트, 적, 보스, 무기, 타일, 허브 소품, VFX, LD 포트레이트)은
`PlaceholderTextureFactory`가 실행할 때 `src/data/sunshower_mvp.json`의 `palette` / `color` / `vfxColor`를 읽어 만든 **플레이스홀더**입니다.

이 폴더에 PNG를 넣고 **`src/systems/AssetManifest.ts`의 `ASSET_FILE_MAP`에 한 줄을 추가**하면 같은 텍스처 키의 플레이스홀더가 실제 아트로 바뀝니다.
키·크기·프레임 배치만 지키면 렌더러, 애니메이션, HUD/대화창(DOM UI) 코드는 고칠 필요가 없습니다.

---

## 1. 교체 방법 (3단계)

1. PNG를 아래 권장 폴더에 저장합니다. 예: `public/assets/portraits/soha.png`
2. `src/systems/AssetManifest.ts`의 `ASSET_FILE_MAP`에 한 줄을 추가합니다.

   ```ts
   export const ASSET_FILE_MAP: Readonly<Record<string, string>> = Object.freeze({
     'portrait.soha': 'portraits/soha.png',
   });
   ```

   - 왼쪽은 **텍스처 키**(아래 표), 오른쪽은 **`public/assets/` 기준 경로**입니다. (`ASSET_BASE_PATH = 'assets/'`)
   - 파일 이름은 자유지만 `<폴더>/<데이터 id>.png` 형식을 권장합니다.
3. 게임을 실행하고 브라우저 콘솔에서 다음 줄을 확인합니다.

   ```
   [AssetLoader] 텍스처 46개 준비 — PNG 1개, 플레이스홀더 45개
   ```

   같은 내용이 Phaser 레지스트리 `assetReport`에 `{ loaded, placeholders, failed }` 형태로 저장됩니다.

## 2. 로드 실패 · 규격 불일치 시 동작

| 상황 | 동작 |
| --- | --- |
| 파일이 없음(404) / 네트워크 오류 | 콘솔 경고 후 **같은 키의 플레이스홀더로 자동 대체**, `assetReport.failed`에 기록 |
| 받았지만 이미지가 아님(디코드 실패 — 예: 개발 서버가 없는 경로에 `index.html`을 돌려줌) | 위와 같음 (`이미지 처리 실패` 경고) |
| PNG 전체 크기가 규격과 다름 | 경고만 하고 그대로 사용 (배치는 규격 크기 기준이라 어긋날 수 있음) |
| 스프라이트시트 프레임 수가 모자람 (예: SD 시트에 2프레임만 있음) | 있는 프레임만으로 애니메이션 등록, 애니메이션 프레임이 하나도 없으면 0번 프레임으로 대체하고 경고 |
| 스프라이트시트가 프레임 한 장보다 작음 | 프레임을 잘라낼 수 없으므로 실패로 보고 플레이스홀더로 대체 |
| 표에 없는 키를 매핑 | 무시됨 (매니페스트에 있는 키만 로드) |

게임은 PNG가 하나도 없어도, 일부가 깨져 있어도 항상 실행됩니다.

## 3. 공통 규칙

- **형식**: PNG, RGBA(투명 배경). 픽셀아트이므로 안티에일리어싱 없이 그립니다.
- **필터**: `meta.art.pixelFilter = "nearest"` → 로드된 텍스처에도 nearest 필터가 적용되고, 화면에서는 정수배로 확대됩니다.
- **스프라이트시트**: **가로 1줄**, 프레임 사이 여백(margin/spacing) 없음, 프레임 순서 고정(아래 표).
- **방향 규약**
  - SD 캐릭터: 정면(살짝 오른쪽을 향한 3/4 정면)
  - 적 · 보스 · 마스코트: **오른쪽(+X)을 바라봄** → 왼쪽은 렌더러가 좌우 반전(flipX)
  - 투사체(`proj.*`): **진행 방향 = 오른쪽(+X, 0°)** → 렌더러가 진행 각도로 회전
- **틴트용 흰색 텍스처**: 아래 7개는 런타임에 데이터 색(`color` / `vfxColor`)이 곱해집니다(Phaser `setTint`).
  **흰색~밝은 회색만으로** 명암을 그려야 원하는 색이 나옵니다.

  `proj.enemy`, `vfx.petal`, `vfx.droplet`, `vfx.ripple`, `vfx.hydrangea`, `vfx.spark`, `vfx.splash`

  (`vfx.shadow`는 틴트 없이 쓰는 **반투명 검정 타원**입니다.)
- **규격의 출처**: SD·적·보스·마스코트 프레임은 `meta.art.sdFramePx`(현재 32×32)에서, 포트레이트는 `meta.art.ldPortraitPx`(현재 192×256)에서,
  던전 타일은 `meta.rules.tilePx`(현재 16)에서 계산됩니다. JSON에 캐릭터·적·무기를 추가하면 해당 키와 플레이스홀더가 자동으로 생깁니다.

## 4. 권장 폴더 구조

```
public/assets/
├─ sd/           SD 캐릭터 스프라이트시트       sd.<characterId>
├─ portraits/    LD 포트레이트 192×256           portrait.<characterId>
├─ mascots/      마스코트 스프라이트시트         mascot.<mascotId>
├─ enemies/      적 스프라이트시트               enemy.<enemyId>
├─ boss/         보스 스프라이트시트             boss.<bossId>
├─ weapons/      무기 아이콘 16×16               weapon.<weaponId>
├─ projectiles/  원거리 무기 투사체 · 적 탄      proj.<weaponId>, proj.enemy
├─ tiles/        던전 타일 · 문                  tile.*, door.*
├─ hub/          허브(물거울 찻집) 배경 소품     hub.*
└─ vfx/          파티클 · 이펙트                 vfx.*
```

## 5. 텍스처 키 목록 (현재 데이터 기준 46개)

### 5-1. 캐릭터 · 마스코트

| 키 | 종류 | 전체 크기 | 프레임 | 애니메이션 | 권장 경로 |
| --- | --- | --- | --- | --- | --- |
| `sd.soha` (소하) | 스프라이트시트 | 128×32 | 32×32 × 4 — [0] idle A, [1] idle B, [2] walk A, [3] walk B | `anim.sd.soha.idle` [0,1] 3fps 반복 / `anim.sd.soha.walk` [2,3] 8fps 반복 | `sd/soha.png` |
| `sd.yeonha` (연하) | 스프라이트시트 | 128×32 | 32×32 × 4 — 위와 같음 | `anim.sd.yeonha.idle` / `anim.sd.yeonha.walk` (위와 같음) | `sd/yeonha.png` |
| `portrait.soha` | 이미지 | 192×256 (3:4) | — | — | `portraits/soha.png` |
| `portrait.yeonha` | 이미지 | 192×256 (3:4) | — | — | `portraits/yeonha.png` |
| `mascot.boseul` (보슬) | 스프라이트시트 | 32×16 | 16×16 × 2 — [0] idle A, [1] idle B | `anim.mascot.boseul.idle` [0,1] 4fps 반복 | `mascots/boseul.png` |
| `mascot.goldfish` (금붕어) | 스프라이트시트 | 32×16 | 16×16 × 2 — 위와 같음 | `anim.mascot.goldfish.idle` [0,1] 4fps 반복 | `mascots/goldfish.png` |

- 포트레이트는 DOM UI 레이어(3:4 프레임)에 표시됩니다. `TextureBridge`가 Phaser 텍스처를 data URL로 바꿔 쓰므로 PNG로 교체하면 UI에도 그대로 반영됩니다.
- 마스코트는 연출 전용(`cosmeticOnly`)이며 판정이 없습니다.

### 5-2. 적 · 보스

| 키 | 종류 | 전체 크기 | 프레임 | 애니메이션 | 권장 경로 |
| --- | --- | --- | --- | --- | --- |
| `enemy.rain_haechi` (빗방울 해치) | 스프라이트시트 | 64×32 | 32×32 × 2 — [0] idle A, [1] idle B | `anim.enemy.rain_haechi.idle` [0,1] 3fps 반복 | `enemies/rain_haechi.png` |
| `enemy.ink_kingfisher` (먹빛 물총새) | 스프라이트시트 | 64×32 | 32×32 × 2 | `anim.enemy.ink_kingfisher.idle` [0,1] 3fps 반복 | `enemies/ink_kingfisher.png` |
| `enemy.fan_butterfly` (접부채 나비) | 스프라이트시트 | 64×32 | 32×32 × 2 | `anim.enemy.fan_butterfly.idle` [0,1] 3fps 반복 | `enemies/fan_butterfly.png` |
| `enemy.mist_lantern` (물안개 연등) | 스프라이트시트 | 64×32 | 32×32 × 2 | `anim.enemy.mist_lantern.idle` [0,1] 3fps 반복 | `enemies/mist_lantern.png` |
| `boss.unseul` (물거울 이무기 운슬) | 스프라이트시트 | 128×64 | 64×64 × 2 — [0] idle A, [1] idle B | `anim.boss.unseul.idle` [0,1] 2fps 반복 | `boss/unseul.png` |

### 5-3. 무기 아이콘 · 투사체

| 키 | 종류 | 크기 | 비고 | 권장 경로 |
| --- | --- | --- | --- | --- |
| `weapon.sunshower_parasol` | 이미지 | 16×16 | 여우비 장우산 (common) | `weapons/sunshower_parasol.png` |
| `weapon.crescent_hairpin` | 이미지 | 16×16 | 초승달 비녀 (rare) | `weapons/crescent_hairpin.png` |
| `weapon.lotus_fans` | 이미지 | 16×16 | 수련 쌍부채 (rare) | `weapons/lotus_fans.png` |
| `weapon.full_moon_jade` | 이미지 | 16×16 | 만월 옥고리 (epic) | `weapons/full_moon_jade.png` |
| `weapon.crystal_brush` | 이미지 | 16×16 | 청색 수정 붓 (common) | `weapons/crystal_brush.png` |
| `weapon.willow_bow` | 이미지 | 16×16 | 버들잎 각궁 (common) | `weapons/willow_bow.png` |
| `weapon.paper_swallow` | 이미지 | 16×16 | 종이제비 부적 (rare) | `weapons/paper_swallow.png` |
| `weapon.rain_chime` | 이미지 | 16×16 | 오색 유리 풍경 (epic) | `weapons/rain_chime.png` |
| `proj.crystal_brush` | 이미지 | 8×8 | 먹물 방울 (`inkDroplet`), 진행 방향 = 오른쪽 | `projectiles/crystal_brush.png` |
| `proj.willow_bow` | 이미지 | 12×6 | 버들잎 화살 (`willowArrow`), 진행 방향 = 오른쪽 | `projectiles/willow_bow.png` |
| `proj.paper_swallow` | 이미지 | 10×8 | 종이제비 (`paperSwallows`), 진행 방향 = 오른쪽 | `projectiles/paper_swallow.png` |
| `proj.rain_chime` | 이미지 | 8×8 | 오색 물보라 (`rainbowSplash`), 진행 방향 = 오른쪽 | `projectiles/rain_chime.png` |
| `proj.enemy` | 이미지 | 8×8 | 적 탄 공용 — **흰색(틴트용)** | `projectiles/enemy.png` |

- 투사체 키는 `kind: "projectile"` 무기마다 하나씩 생깁니다. 위 4종 외의 새 투사체 연출은 기본 8×8입니다.
- 플레이스홀더 아이콘의 테두리 색은 무기 희귀도(common / rare / epic)를 나타냅니다.

### 5-4. 던전 타일 · 문

| 키 | 크기 | 용도 | 권장 경로 |
| --- | --- | --- | --- |
| `tile.floor` | 16×16 | 방 바닥 | `tiles/floor.png` |
| `tile.floor_alt` | 16×16 | 방 바닥 변형(무늬 섞기용) | `tiles/floor_alt.png` |
| `tile.rim` | 16×16 | 방 테두리(벽) | `tiles/rim.png` |
| `tile.water` | 16×16 | 물 타일 | `tiles/water.png` |
| `door.closed` | 32×32 | 닫힌 문 | `tiles/door_closed.png` |
| `door.open` | 32×32 | 열린 문 | `tiles/door_open.png` |

### 5-5. 허브(물거울 찻집)

| 키 | 크기 | 용도 | 권장 경로 |
| --- | --- | --- | --- |
| `hub.floor` | 16×16 | 마루 바닥 타일 | `hub/floor.png` |
| `hub.wall` | 16×16 | 벽 타일 | `hub/wall.png` |
| `hub.water` | 16×16 | 물 타일 | `hub/water.png` |
| `hub.hydrangea` | 32×32 | 수국 덤불 | `hub/hydrangea.png` |
| `hub.lantern` | 16×32 | 청사초롱 | `hub/lantern.png` |
| `hub.tea_table` | 48×32 | 찻상 | `hub/tea_table.png` |
| `hub.mirror` | 64×48 | 물거울 | `hub/mirror.png` |

### 5-6. VFX

| 키 | 크기 | 틴트 | 용도 | 권장 경로 |
| --- | --- | --- | --- | --- |
| `vfx.petal` | 6×6 | **흰색** | 꽃잎 파티클 | `vfx/petal.png` |
| `vfx.droplet` | 6×6 | **흰색** | 물방울 파티클 | `vfx/droplet.png` |
| `vfx.ripple` | 32×32 | **흰색** | 물결 고리 | `vfx/ripple.png` |
| `vfx.hydrangea` | 24×24 | **흰색** | 수국 꽃송이 | `vfx/hydrangea.png` |
| `vfx.spark` | 4×4 | **흰색** | 반짝임 · 피격 불꽃 | `vfx/spark.png` |
| `vfx.splash` | 16×16 | **흰색** | 물보라 | `vfx/splash.png` |
| `vfx.shadow` | 16×6 | 없음 | 발밑 그림자 (반투명 검정 타원) | `vfx/shadow.png` |
| `vfx.rain` | 2×8 | 없음 | 빗줄기 (위는 옅고 아래로 진해지는 반투명) | `vfx/rain.png` |
| `vfx.pearl` | 10×10 | 없음 | 보스 여의주 탄 (플레이스홀더는 보스 `radial` 패턴의 `vfxColor` 사용) | `vfx/pearl.png` |

## 6. 전체 교체 예시

```ts
export const ASSET_FILE_MAP: Readonly<Record<string, string>> = Object.freeze({
  'sd.soha': 'sd/soha.png',
  'portrait.soha': 'portraits/soha.png',
  'mascot.boseul': 'mascots/boseul.png',
  'enemy.rain_haechi': 'enemies/rain_haechi.png',
  'boss.unseul': 'boss/unseul.png',
  'weapon.sunshower_parasol': 'weapons/sunshower_parasol.png',
  'proj.crystal_brush': 'projectiles/crystal_brush.png',
  'tile.floor': 'tiles/floor.png',
  'hub.mirror': 'hub/mirror.png',
  'vfx.petal': 'vfx/petal.png',
});
```

매핑하지 않은 키는 계속 플레이스홀더로 그려지므로, 한 장씩 점진적으로 교체해도 됩니다.
