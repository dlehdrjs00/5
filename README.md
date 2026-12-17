# 여우비가 그칠 때까지 (Until the Sunshower Ends) — Phase 1 MVP

수상도시의 찻집 **물거울 찻집**을 거점으로, 두 소녀 **소하**(근접·돌파)와 **연하**(원거리·기동) 중 한 명이
수면 아래 **거울 미궁**으로 내려가 날씨의 조각을 모아 오는 탑다운 액션 로그라이트의 첫 플레이어블 빌드입니다.

- 스택: **TypeScript(strict) + Phaser 3.90 + Vite 7**, 테스트는 **Vitest**
- 단일 진실 원천(SSOT): [`src/data/sunshower_mvp.json`](src/data/sunshower_mvp.json)
  — 캐릭터 스탯, 무기 8종, 적 4종, 보스 패턴, 던전 방 순서·좌표, 강화, 대사가 모두 이 파일에서 나옵니다.

---

## 빠른 시작

요구 사항: **Node.js 22.12 이상**(Vite 7 은 20.19+, 테스트용 Vitest 5 는 22.12+ 필요), npm.

```bash
npm install        # 의존성 설치
npm run dev        # 개발 서버 (http://localhost:5173)
npm run build      # 타입 검사 + 프로덕션 빌드 (dist/)
npm run preview    # 빌드 결과 미리보기 (http://localhost:4173)
npm test           # 단위/시나리오 테스트 (vitest)
npm run typecheck  # 타입 검사만
```

## 조작

| 동작 | 기본 키 (`meta.rules.defaultKeys`) | 보조 입력 |
| --- | --- | --- |
| 이동 | `W` `A` `S` `D` | — |
| 기본 공격 (누르고 있으면 연속) | `J` | `Space`, 마우스 왼쪽 클릭 |
| 스킬 | `K` | `Shift` |
| 상호작용 (문 / 무기 줍기 / 허브 출격) | `E` | — |
| 대화 진행 / 건너뛰기 | 클릭, `Space`, `Enter`, `E`, `J` / `Esc` | 건너뛰기 버튼 |

- 조준은 자동입니다. 가장 가까운 적(가장자리 거리 기준)을 노리고, 원거리 무기는 대상이 없으면 쏘지 않습니다.
- 무기는 **기본 무기(고정) + 루팅 무기 1개**입니다. 루팅 무기는 MP 가 충분할 때 쓰이고, 부족하면 그 공격만 기본 무기로 나갑니다.

## 게임 흐름

1. **물거울 찻집 (HubScene)** — 출격할 캐릭터를 고릅니다. 고르지 않은 쪽은 찻집 지킴이가 되어 다음 방문의 기본 선택이 됩니다.
   허브 입장·선택·출격 직전·귀환 때 상황에 맞는 대화가 VN 대화창으로 나오고, 초상화를 누르면 캐릭터가 말을 겁니다.
   **날씨의 조각**으로 영구 강화 3종(최대 HP, 방어막 회복 대기 단축, 최대 MP)을 살 수 있습니다.
2. **수면 아래 거울 미궁 (DungeonScene)** — `시작 → 전투 2 → 보물 → 남은 전투 → 보스` 순서(전투 방은 런마다 3~4개).
   각 방의 출구는 동쪽 또는 북쪽 중 하나이며 되돌아갈 수 없습니다. 방의 적을 모두 쓰러뜨리면 문이 열립니다.
3. **보스 '물거울 이무기 운슬'** — 3가지 패턴을 순환하고, HP 가 절반 이하가 되면 현재 패턴을 마친 뒤 2페이즈로 강해집니다.
4. **정산** — 클리어/패배 결과 화면 뒤 찻집으로 돌아오면 이번 탐험에서 얻은 조각이 한 번 지급되고 저장됩니다.

## 디렉토리 구조

```
index.html                 # #game-container(캔버스) + #ui-layer(DOM UI) 
src/
  main.ts                  # 진입점: 데이터 검증 → 레이아웃 → Phaser.Game → UIRoot → DebugBridge
  data/sunshower_mvp.json  # SSOT 게임 데이터
  types/gameData.ts        # JSON 과 1:1 대응하는 엄격한 타입
  config/layout.ts         # 화면 레이아웃 (1280×720 = 방 480×288 × 2배 + HUD 여백)
  core/Rng.ts              # 시드 난수 (mulberry32)
  sim/                     # 결정론적 60Hz 전투 시뮬레이션 (Phaser·DOM 의존 없음)
    RunSimulation.ts       #   한 런의 상태 + step(input) → SimEvent[]
    DungeonPlanner.ts      #   방 순서·출구 방향·로스터 계획
    player.ts enemyAI.ts bossAI.ts projectiles.ts combat.ts rooms.ts targeting.ts telegraphs.ts
    simTypes.ts time.ts geometry.ts
  systems/                 # 데이터·저장·에셋·입력
    DataManager.ts         #   JSON 검증(교차 참조 포함) + 동결
    SaveManager.ts         #   localStorage 저장 (hub.economy.saveDefault 구조)
    UpgradeApplier.ts      #   "characters.*.stats.hp" 같은 경로로 런 사본에 강화 적용
    Economy.ts DialogueManager.ts GameSession.ts
    AssetManifest.ts AssetLoader.ts PlaceholderTextureFactory.ts placeholderArt.ts TextureBridge.ts textureKeys.ts
    InputManager.ts        #   DOM 키보드(event.code)/마우스 입력 → InputSnapshot
    DebugBridge.ts         #   ?debug=1 디버그 API
  render/                  # Phaser 렌더링 (시뮬레이션 상태를 그리기만 함)
    DungeonRenderer.ts HubBackdrop.ts 와 레이어들
  scenes/                  # BootScene → HubScene ⇄ DungeonScene
  ui/                      # DOM UI: 허브 화면, HUD, VN 대화창, LD 포트레이트, 토스트, 스킬 컷인, 결과 화면
public/assets/README.md    # 실제 아트(PNG) 교체 가이드
docs/IMPLEMENTATION_SPEC.md# 규칙 해석·모듈 계약 명세
tests/                     # vitest: 계약, 데이터 계층, 시뮬레이션 시나리오
```

## 아키텍처

```
sunshower_mvp.json ──▶ DataManager(검증·동결) ──▶ GameSession(선택·강화·대화·정산) ──▶ SaveManager(localStorage)
                                   │
                    startRun(): 원본의 깊은 복사본에 강화 적용(freshRunCopy)
                                   ▼
 InputManager ──InputSnapshot──▶ RunSimulation.step() ──SimEvent[]──▶ DungeonRenderer(Phaser)  ── 월드
   (DOM 입력)                    (고정 60Hz, 시드 RNG)   └─RunSimView─▶ 뷰모델 ──▶ HudView/Toasts/CutIn(DOM) ── UI
```

- **시뮬레이션과 표현의 분리**: `src/sim` 은 Phaser·DOM·`Math.random`·실제 시간을 쓰지 않습니다. 같은 시드와 입력이면 항상 같은 결과가 나오고,
  브라우저 없이 vitest 로 전투 규칙을 검증합니다. 씬은 고정 60Hz 누산기 루프로 `step()` 을 돌리고, 렌더러와 UI 는 읽기 전용 뷰(`RunSimView`)만 봅니다.
- **틱 순서**: `meta.rules.tickOrder` (`skill → basic → eraseProjectiles → damageEnemies → checkClear → damagePlayer → recoverIfAlive`)를 그대로 따릅니다.
- **UI 레이어**: 한글 텍스트와 LD 초상화를 선명하게 보이도록 DOM 오버레이로 그리고, 캔버스 크기에 맞춰 함께 확대/축소합니다(폰트: Galmuri11).
- **데이터 주도**: TS 코드에는 게임 수치·이름·대사가 없습니다. JSON 을 고치면 다음 실행부터 반영되고, 잘못된 값은 부팅 시 문제 목록으로 표시됩니다.

## 실제 아트로 교체하기

모든 그림은 지금 JSON 의 `palette` / `color` / `vfxColor` 로 만든 플레이스홀더 픽셀아트입니다.
`public/assets/` 에 PNG 를 넣고 `src/systems/AssetManifest.ts` 의 `ASSET_FILE_MAP` 에 `'portrait.soha': 'portraits/soha.png'` 처럼 한 줄을 추가하면
같은 키의 플레이스홀더가 즉시 대체됩니다. 키·크기·프레임 규격은 [`public/assets/README.md`](public/assets/README.md) 를 보세요.

## 저장 데이터

- 브라우저 `localStorage` 의 `sunshower_mvp.save.v1` 키에 지갑(날씨의 조각), 강화 단계, 직전 지킴이, 대사 순환 위치가 저장됩니다.
- 허브의 **저장 초기화** 버튼으로 지울 수 있습니다. 저장이 깨져 있으면 기본값으로 복구하고 콘솔에 경고를 남깁니다.

## 디버그

개발 서버(`npm run dev`)에서는 항상, 빌드 결과에서는 주소에 `?debug=1` 을 붙이면 브라우저 콘솔에 `window.__SUNSHOWER__` 가 생깁니다.

```js
__SUNSHOWER__.quickStart('soha')          // 허브를 건너뛰고 바로 출격 ('yeonha', 시드 지정 가능)
__SUNSHOWER__.state()                     // 현재 런 요약 (방, HP/방어막/MP, 적, 보스 …)
__SUNSHOWER__.cmd({ type: 'setGodMode', on: true })
__SUNSHOWER__.cmd({ type: 'killAllEnemies' })
__SUNSHOWER__.cmd({ type: 'damageBoss', amount: 300 })
__SUNSHOWER__.setAutopilot(true)          // 자동 조종 (결정론적 봇)
__SUNSHOWER__.setSpeed(8)                 // 시뮬레이션 배속 (1~16)
__SUNSHOWER__.grantCurrency(40)           // 상점 시험용 조각 지급
__SUNSHOWER__.resetSave()                 // 저장 초기화 후 허브로
```

## 테스트

`npm test` 는 다음을 검증합니다.

- 계약: 틱/시간 변환, 기하(가장자리 거리, 부채꼴 판정, 스윕 충돌), 시드 난수, 레이아웃
- 데이터 계층: JSON 검증, 와일드카드 경로 강화 적용, 상점 규칙, 저장 손상 복구, 대사 순환 매칭, 지킴이/기본 선택, 정산 1회 지급
- 시뮬레이션: 결정론, 던전 계획(방 순서·로스터·출구), 근접 1회 접촉, MP 부족 시 기본 무기, 사거리 내 대상 없음 → 발사 안 함,
  방어막 회복 타이밍, 피격 무적 650ms·동시 피격 최고 피해 1건, 대시(96px·무적·탄 제거), 펄스 재탐색, 적 AI, 보스 2페이즈 전환, 방 정리

## 라이선스 메모

- 한글 픽셀 폰트 [Galmuri](https://github.com/quiple/galmuri) 는 SIL Open Font License 1.1 을 따릅니다.
