# public/assets — 실제 아트 교체 가이드

지금 게임의 모든 그림(SD 캐릭터, 마스코트, 적, 보스, 무기, 타일, 허브 소품, VFX, LD 포트레이트)은
`PlaceholderTextureFactory`가 실행할 때 `src/data/sunshower_mvp.json`의 색을 읽어 만든 **플레이스홀더**입니다.

- 캐릭터·마스코트·적·보스·무기·투사체·VFX·포트레이트는 각 항목의 `palette` / `color` / `vfxColor`를 그대로 씁니다.
- 던전 타일·문, 허브 바닥·벽·물·소품, 허브 배경(창틀·들보·툇마루·연못 반사)은 데이터에 환경 전용 색 필드가 없으므로
  **캐릭터 색에서 파생한 환경 팔레트**를 씁니다. 어떤 데이터 색이 어디로 가는지는 [3-1. 환경 색 파생 표](#3-1-환경-색-파생-표)에 있습니다.
- 데이터에 해당 색이 없는 것만 시각 전용 상수입니다: 피부·볼터치, 외곽선 잉크, 금빛 장식, 잎 초록, 무기 희귀도 테두리·아이콘 바탕,
  허브 창밖 풍경(하늘·해·무지개·구름·지붕·물길, `src/render/colors.ts`의 `HUB_COLORS`).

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
| 데이터의 연출 이름(`vfx`·`clearVfx`)이 렌더러 목록에 없음 | 부팅 때 `[AssetLoader] … 렌더러가 모르는 연출 이름` 경고, 기본 연출로 그림 (§7) |

게임은 PNG가 하나도 없어도, 일부가 깨져 있어도 항상 실행됩니다.

## 3. 공통 규칙

- **형식**: PNG, RGBA(투명 배경). 픽셀아트이므로 안티에일리어싱 없이 그립니다.
- **필터**: `meta.art.pixelFilter = "nearest"` → 로드된 텍스처에도 nearest 필터가 적용됩니다(흐려지지 않음).
- **화면 배율**: 던전은 카메라 줌 2(텍스처 1텍셀 = 캔버스 2px), 허브 소품은 캔버스 기준 정수배로 그립니다.
  캔버스(1280×720)는 `Scale.FIT`으로 창에 맞춰 연속 배율로 늘어나므로, **1280×720 과 그 정수배 창에서만 화면 픽셀까지 정수배**입니다.
  그 밖의 창 크기(예: 1366×768 = 1.067배)에서는 텍셀 폭이 1~3px로 섞여 보일 수 있습니다(색이 번지지는 않음).
  허브 LD 포트레이트만 예외로 기기 픽셀 정수 배율에 맞춥니다(§5-1).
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

### 3-1. 환경 색 파생 표

환경 색 하나 = `hsl(원천 색상 + dh, min(1, 원천 채도 × s), 고정 명도 l)` 입니다
(`src/systems/placeholderArt.ts`의 `environmentSources` / `ENV_TONES` / `deriveEnvironmentPalette`, DOM·Phaser 색 숫자는 `src/render/colors.ts`의 `environmentColors`).
명도 단계는 고정해 "어두운 수면 아래 미궁 / 밝은 물거울 찻집"의 명암 대비를 지키고, 색상·채도는 데이터를 따릅니다.
지금 데이터에서는 예전 고정 팔레트와 채널 차 1 이하로 같은 색이 나옵니다. 데이터 색을 바꾸면 환경 색이 함께 바뀝니다
(`tests/assets.environmentPalette.test.ts`).

| 원천 | 데이터 | 고르는 법 (지금 값) | 환경 색 키 | 쓰는 곳 |
| --- | --- | --- | --- | --- |
| `dark` | `characters[].palette.dark` | 평균 (`#25283F`) | `abyss` `stoneDeep` `stone` `stoneLight` `stoneEdge` | `tile.floor`·`tile.floor_alt` 돌 바닥, `tile.rim` 벽, `door.*` 문틀 |
| `cool` | `characters[].palette.accent` | 파랑 − 빨강이 가장 큰 색 (연하 `#36CFE8`) | `waterDeep` `water` `waterLight` `mirror` `foam` | `tile.water`, 바닥 돌 틈 물빛·거울 조각, `door.open` 물빛 |
| `cool` | 〃 | 〃 | `doorGlow` | 열린 문 빛 고리, 방 정리 연출 틴트 (RoomLayer · DungeonRenderer) |
| `cool` | 〃 | 〃 | `teaWaterDeep` `teaWater` `teaWaterLight` `celadon` | `hub.water`, `hub.mirror` 거울면, `hub.tea_table` 찻잔(청자)·찻물 |
| `cool` | 〃 | 〃 | `reflectionTint` `ripple` `mirrorNeutral` | 허브 배경: 연못에 비친 미궁 틴트, 물무늬, 거울 기본 빛 |
| `warm` | `characters[].palette.accent` | 빨강 − 파랑이 가장 큰 색 (소하 `#EF485C`) | `deckEdge` `frameDark` `baseboard` `woodDeep` `beam` `frame` `woodDark` `deckEdgeLight` `frameLight` `wood` `woodLight` | `hub.floor` 마루, `hub.wall` 나무 기둥, 찻상·거울·초롱 나무, 허브 배경 창틀·들보·걸레받이·툇마루 끝, 무기 아이콘·투사체의 나무 자루 |
| `warm` | 〃 | 〃 | `seal` `lanternGlow` `glow` | `door.closed` 봉인, `hub.lantern`·`enemy.mist_lantern` 불빛, 무기 아이콘 붉은 장식, 허브 배경 등불 빛 |
| `light` | `characters[].palette.outfit` | 평균 | `paperShade` `paper` | `hub.wall` 창호지 |

- `hub.hydrangea` 꽃송이는 캐릭터 `palette.accent`(셋째 송이는 색상환 회전)로, 보스 여의주(`vfx.pearl`)는 보스 `radial` 패턴 `vfxColor`로 칠합니다.
- PNG로 교체한 텍스처는 PNG 색 그대로 나옵니다. 코드로 그리는 것(문 빛 고리, 허브 배경 창틀·연못 반사)은 계속 환경 팔레트를 씁니다.

### 3-2. 표시 배율 (텍스처 → 캔버스)

판정·게임 수치는 바꾸지 않고, 픽셀아트가 캔버스에서 텍셀 = 정수 픽셀이 되도록 맞춘 것과 연출 때문에 남겨 둔 것입니다.

| 정수(텍셀 = 캔버스 정수 px) | 비고 |
| --- | --- |
| SD · 적 · 보스 · 마스코트 스프라이트, 타일 · 문, 바닥 무기 아이콘 | 배율 1 (타일 · 벽은 90° 단위 회전만) |
| 적 탄 `proj.enemy` · 보스 여의주 `vfx.pearl` | 판정 지름(`meta.rules.attacks.projectileRadiusPx` × 2) × 1.25 에 가장 가까운 0.5배 단위 (줌 2 → 캔버스 정수 px). 지금 7.5 → 8px = 배율 1 |
| 바닥 무기 강조 | 확대하지 않고 모서리 괄호로 표시 |

| 연속 배율로 남긴 것 (연출) | 까닭 |
| --- | --- |
| 발밑 그림자 `vfx.shadow` | 몸 크기에 맞춘 반투명 타원 (계단이 거의 보이지 않음) |
| 적 · 보스 등장(0.6 → 1배), 문 열림 튕김(1.3 → 1배), 피해 숫자 팝(1.35 → 1배) | 짧은 트윈 |
| 보스 2페이즈 · 플레이어 기운 고리, 문 빛 고리, 바닥 아이템 빛 고리 맥동 | 반투명 빛 |
| 파티클(꽃잎 · 물방울 · 불꽃 · 물보라), 물결 고리 · 수국 지름 보간 | 시작 → 끝 배율 보간 |
| 원거리 무기 투사체 | 진행 각도로 회전 (배율은 1) |
| 허브: 연못에 비친 문 흔들림, 선택 고리 타원, 빗줄기 | 물 반사 · 연출 |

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
  원본은 192×256 그대로 그리면 됩니다. 화면별 표시는 다음과 같습니다.
  - 허브: 프레임 384×512(디자인 px, 원본의 2배). UI 레이어도 캔버스처럼 연속 배율이라, `PortraitFrame`이 원본 1텍셀 = 기기 픽셀
    k개(k = floor(2 × UI 배율 × devicePixelRatio))로 다시 맞춰 프레임 가운데에 그립니다. 텍셀 폭이 고르게 나오는 대신
    1280×720 · 2560×1440 처럼 딱 맞는 창이 아니면 그림이 프레임보다 조금 작아지고 남는 여백은 프레임 배경이 보입니다
    (예: 1366×768 → 94%, 1920×960 → 75%).
  - 결과 화면 192×256(1배)은 프레임을 꽉 채우고, HUD 96×128(0.5배)은 부드럽게 축소합니다(최근접 축소는 1px 선을 버리므로).
- 마스코트는 연출 전용(`cosmeticOnly`)이며 판정이 없습니다.

### 5-2. 적 · 보스

| 키 | 종류 | 전체 크기 | 프레임 | 애니메이션 | 권장 경로 |
| --- | --- | --- | --- | --- | --- |
| `enemy.rain_haechi` (빗방울 해치) | 스프라이트시트 | 64×32 | 32×32 × 2 — [0] idle A, [1] idle B | `anim.enemy.rain_haechi.idle` [0,1] 3fps 반복 | `enemies/rain_haechi.png` |
| `enemy.ink_kingfisher` (먹빛 물총새) | 스프라이트시트 | 64×32 | 32×32 × 2 | `anim.enemy.ink_kingfisher.idle` [0,1] 3fps 반복 | `enemies/ink_kingfisher.png` |
| `enemy.fan_butterfly` (접부채 나비) | 스프라이트시트 | 64×32 | 32×32 × 2 | `anim.enemy.fan_butterfly.idle` [0,1] 3fps 반복 | `enemies/fan_butterfly.png` |
| `enemy.mist_lantern` (물안개 연등) | 스프라이트시트 | 64×32 | 32×32 × 2 | `anim.enemy.mist_lantern.idle` [0,1] 3fps 반복 | `enemies/mist_lantern.png` |
| `boss.unseul` (물거울 이무기 운슬) | 스프라이트시트 | 128×64 | 64×64 × 2 — [0] idle A, [1] idle B | `anim.boss.unseul.idle` [0,1] 2fps 반복 | `boss/unseul.png` |

- 적 HP 바는 머리 위에 그리고, 위쪽 벽에 붙어 자리가 없으면 몸 아래로 옮깁니다. 위쪽 벽에 붙은 캐릭터 머리는 벽 앞단 띠(§5-4 `tile.rim`)가 가립니다.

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
| `proj.enemy` | 이미지 | 8×8 | 적 탄 공용 — **흰색(틴트용)**. 표시 크기는 §3-2 (지금 배율 1 = 8px) | `projectiles/enemy.png` |

- 투사체 키는 `kind: "projectile"` 무기마다 하나씩 생깁니다. 위 4종 외의 새 투사체 연출은 기본 8×8입니다.
- 플레이스홀더 아이콘의 테두리 색은 무기 희귀도(common / rare / epic)를 나타냅니다.

### 5-4. 던전 타일 · 문

| 키 | 크기 | 용도 | 권장 경로 |
| --- | --- | --- | --- |
| `tile.floor` | 16×16 | 방 바닥 | `tiles/floor.png` |
| `tile.floor_alt` | 16×16 | 방 바닥 변형(무늬 섞기용) | `tiles/floor_alt.png` |
| `tile.rim` | 16×16 | 방 테두리(벽). **위쪽 4px 줄 = 벽 윗면(갓돌)** — 아래 참고 | `tiles/rim.png` |
| `tile.water` | 16×16 | 물 타일 | `tiles/water.png` |
| `door.closed` | 32×32 | 닫힌 문 | `tiles/door_closed.png` |
| `door.open` | 32×32 | 열린 문 | `tiles/door_open.png` |

- `tile.rim`은 바깥쪽(위)이 방 밖을 향하도록 그립니다. 오른쪽 · 아래 · 왼쪽 벽은 렌더러가 90° 단위로 돌려 씁니다.
- 위쪽 벽은 이 타일의 **위 4px 줄**을 벽 앞단 띠로 한 번 더, 캐릭터보다 앞에 그려서 위쪽 벽에 붙은 캐릭터 · 적 · 보스의 머리를 자연스럽게 가립니다
  (카메라 뷰포트 960×576 은 HUD 레이아웃 계약이라 넓히지 않음). 교체 PNG도 위 4px에 벽 윗면을 그려 주세요.
  보스 방처럼 위쪽 벽이 물이면 `tile.water`의 위 4px 줄을 씁니다.
- 좌우 · 아래 벽에는 앞단 띠를 그리지 않습니다. 판정 반지름보다 넓은 그림은 그 벽에 붙으면 바깥쪽이 화면(방) 가장자리에서 잘립니다
  (지금 데이터에서는 보스 64×64 의 반폭 32 − 반지름 24 = 8px, 같은 뷰포트 계약 때문에 남겨 둔 표시 한계). HP 바 · 마스코트 · 상호작용 힌트는 방 안으로 들여 그립니다.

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
| `vfx.pearl` | 8×8 | 없음 | 보스 여의주 탄 (플레이스홀더는 보스 `radial` 패턴의 `vfxColor` 사용). 표시 크기는 §3-2 (지금 배율 1 = 8px) | `vfx/pearl.png` |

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

## 7. 연출 이름(vfx) 목록

데이터의 연출 이름은 자유 문자열이지만, 렌더러와 플레이스홀더는 아래 이름만 알아보고 전용 연출로 그립니다
(목록: `src/systems/textureKeys.ts`의 `WeaponVfx` / `SkillVfx` / `SkillClearVfx`). 목록에 없는 이름은 부팅 때 콘솔 경고를 남기고
기본 연출(휘두르기 = 기본 부채꼴, 투사체 = 8×8 탄, 아이콘 = 무기 분류 기본 모양, 포트레이트 배경 = 이름 속 단어로 고른 모티프,
적탄 지우기 = 기본 꽃잎)로 그립니다. 새 연출을 넣으려면 목록과 해당 그리기 분기를 함께 늘립니다(`tests/assets.vfxNames.test.ts`가 데이터 값을 고정).

| 데이터 필드 | 이름 | 연출 |
| --- | --- | --- |
| `weapons[].vfx` | `parasolSweep` | 장우산 부채꼴 휘두르기 |
| 〃 | `crescentSlash` | 초승달 띠 휘두르기 |
| 〃 | `crossingFans` | 양쪽에서 교차하는 부채 |
| 〃 | `jadeRing` | 360° 회전 고리 |
| 〃 | `inkDroplet` | 먹물 방울 탄 (`proj.*` 8×8) |
| 〃 | `willowArrow` | 버들 화살 (`proj.*` 12×6) |
| 〃 | `paperSwallows` | 종이제비 (`proj.*` 10×8) |
| 〃 | `rainbowSplash` | 무지개 물보라 탄 (`proj.*` 8×8) |
| `characters[].skill.vfx` | `cherryPetalTrail` | 포트레이트 배경 꽃잎 모티프 (스킬 연출 자체는 스킬 종류 `dash`가 정함) |
| 〃 | `hydrangeaRipple` | 포트레이트 배경 물방울 고리 모티프 (스킬 연출 자체는 스킬 종류 `targetPulse`가 정함) |
| `characters[].skill.clearVfx` (대시 스킬) | `cherryPetalBurst` | 대시로 지운 적탄이 벚꽃잎 다발 + 빛 고리로 터짐 (무기로 베어 낸 적탄은 기본 꽃잎) |
