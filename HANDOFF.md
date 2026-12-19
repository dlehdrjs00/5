# 《여우비가 그칠 때까지》 개발 인수인계 — HANDOFF

| 항목 | 값 |
|---|---|
| 기준 커밋 | `9420c4c6d285a38f684317c0c27ee45943059bc4` (짧은 해시 `9420c4c`) |
| 브랜치 | `claude/zen-dirac-7oqxkr` |
| 작성일 | 2026-12-19 |
| 저장소 상태 | 기준 커밋에서 작업 트리가 깨끗하다(추적 파일 151개). 이 문서 `HANDOFF.md` 한 파일만 새로 더했다 |
| 읽는 사람 | 다음 작업자 (Phase 2.0 정식 캐릭터 아트 연동과 그 뒤의 개발을 이어받는 사람) |

## 이 문서의 원칙

- 모든 `경로:줄` 은 기준 커밋 `9420c4c` 의 작업 트리 기준이다. 경로는 저장소 루트 기준 상대 경로다.
- 줄 번호는 코드가 바뀌면 어긋난다. 어긋나면 적힌 심볼 이름(함수·상수·클래스·CSS 선택자)으로 다시 찾는다.
- 심볼, 텍스처 키, 씬 키, 이벤트 이름, CSS 선택자, 저장 키는 코드 표기 그대로 적었다.
- 꼬리표
  - **[저장소 밖]**: 저장소 밖 자료(제공된 에셋 패키지 메타데이터)에서 온 사실. 이 자료는 `character_manifest.json`, 가공 스크립트 `process_characters.py`, LD 표정 검수 시트 이미지 세 가지다. 저장소에는 없다.
  - **[실행]**: 이 문서를 준비하면서 명령·브라우저로 직접 확인한 결과.
  - **[계산]**: 코드·CSS 의 식과 값을 옮겨 계산한 값. 화면으로 재지 않았다.
  - **미확인**: 직접 확인하지 못한 것.
  - "1차 구현 기록 기준 (재실행하지 않음)": C 1차 구현 때 남긴 검증 기록의 수치다. 이번에 다시 돌리지 않았다.
  - "저장소를 바꾸지 않고 임시 사본에서 확인": 저장소 밖 사본에서 값을 바꿔 돌려 본 결과다. 저장소는 바꾸지 않았다.
- 앞으로의 일은 '다음 작업자가 결정할 것' 목록으로만 적는다. 권장 설계는 적지 않는다.

## 먼저 알아야 할 것

1. `9420c4c` 는 Phase 1.2 C 1차 구현의 작업 중(WIP) 커밋이다. **휴대폰에서 던전을 터치로 조작할 수 없다.** `DungeonScene` 이 `InputManager` 를 터치 옵션 없이 만들고(`src/scenes/DungeonScene.ts:161`), 예전의 '캔버스 터치 = 공격'도 꺼졌다(`src/systems/InputManager.ts:268`, 실제 마우스만 받음).
2. **Phase 2.0 에셋 PNG 10개와 `character_manifest.json` 은 저장소에 없다.** `public/` 에는 `public/assets/README.md` 한 파일뿐이고, 매니페스트를 읽는 코드도 없다.
3. 기본 초상화(`portrait.<id>`)와 SD 시트(`sd.<id>`)는 `ASSET_FILE_MAP`(`src/systems/AssetManifest.ts:89-91`, 지금 비어 있음)에 한 줄씩 넣기만 하면 교체되는 구조다. **표정 키와 표정 전환 경로는 코드와 JSON 어디에도 없다**(초상화 키는 캐릭터당 하나, `src/systems/textureKeys.ts:21`).
4. 코드는 SD 시트의 [0][1] 을 대기(3fps), [2][3] 을 걷기(8fps)로 재생한다(`src/systems/textureKeys.ts:71`, `src/systems/AssetManifest.ts:98-104`). 제공 시트는 '4프레임 걷기 시트'로 설명되어 있어 뜻이 다르다. 프레임 의미·fps·원점은 어떤 테스트도 지켜 주지 않으므로 화면으로 확인해야 한다.
5. `src/data/sunshower_mvp.json` 은 게임 데이터의 단일 기준이다. 모든 객체가 모르는 키를 거부한다(`src/systems/DataManager.ts:536-543`). 그래서 필드를 더하려면 타입·스키마·JSON 세 곳을 함께 바꿔야 한다. JSON 만 바꾸면 부팅이 데이터 오류 화면에서 멈추고, 테스트 53개 파일 중 28개가 실패한다(저장소를 바꾸지 않고 임시 사본에서 확인).
6. 린트·포맷 도구는 없다. 검증 수단은 `npm run typecheck`, `npm test`(53개 파일, 1314개 테스트), 빌드다. `npm run build` 는 `dist/` 를 덮어쓴다(지금 `dist/` 는 C 이전의 옛 산출물이다).
7. README, `docs/IMPLEMENTATION_SPEC.md`, `docs/PLAYTEST_CHECKLIST.md` 는 아직 C 변경(터치·일시정지·기기 안전 영역)을 반영하지 않았다(4.9절).

## 목차

- 1. 프로젝트 개요 및 실행 환경
- 2. 디렉터리 구조 및 모듈별 역할
- 3. 데이터 및 세이브 규약
- 4. Phase 1.2 C(모바일 가로 양손 조작 & Safe Area) 진행 현황
- 5. Phase 2.0(캐릭터 에셋 연동) 진입 가이드
- 6. 회귀 위험 구역 및 수정 금지 주의사항
- 부록 A. 문서 작성 시점 검증 기록 / 부록 B. 함께 읽을 문서

---

## 1. 프로젝트 개요 및 실행 환경

### 1.1 프로젝트 정보

| 항목 | 값 | 근거 |
|---|---|---|
| 게임 | 「여우비가 그칠 때까지」(Until the Sunshower Ends). 허브 '물거울 찻집'(`HubScene`)에서 캐릭터 둘(소하 `soha`, 연하 `yeonha`) 가운데 하나를 골라 던전 '거울 미궁'(`DungeonScene`)에 출격하고, 결과를 들고 허브로 돌아온다 | `src/data/sunshower_mvp.json:5-6`, `:176`, `:181-184`; 커밋 `7f30a39` 제목 |
| 패키지 이름 | `sunshower-mvp`, `"private": true` | `package.json:2-3` |
| 버전 | `0.2.0` (JSON `meta.version` 도 `0.2.0`) | `package.json:4`, `src/data/sunshower_mvp.json:4` |
| 모듈 형식 | `"type": "module"` (ESM) | `package.json:6` |
| Node 엔진 | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` (README: 23·25 는 Vitest 5 미지원) | `package.json:7-9`, `README.md:14` |
| 게임 데이터 단일 원천 | `src/data/sunshower_mvp.json` | `README.md:7-8` |

### 1.2 스택과 핵심 라이브러리 버전

| 패키지 | 구분 | `package.json` 범위 | `package-lock.json` 고정값 | 설치된 값 [실행] |
|---|---|---|---|---|
| `phaser` | dependencies | `3.90.0` (정확히 고정, `^` 없음) `package.json:20` | 3.90.0 `package-lock.json:1107-1108` | 3.90.0 |
| `galmuri` (UI 글꼴) | dependencies | `^2.40.3` `package.json:19` | 2.40.3 `package-lock.json:1048-1049` | 2.40.3 |
| `typescript` | devDependencies | `~5.9.3` `package.json:23` | 5.9.3 `package-lock.json:1265-1266` | 5.9.3 |
| `vite` | devDependencies | `^7.3.8` `package.json:24` | 7.3.8 `package-lock.json:1279-1280` | 7.3.8 |
| `vitest` | devDependencies | `^5.1.2` `package.json:25` | 5.1.2 `package-lock.json:1354-1355` | 5.1.2 |
| `rollup` / `esbuild` | 간접 의존(vite) | — | 4.71.1 `package-lock.json:1165-1166` / 0.28.2 `:947-948` | 같음 |

- 언어는 TypeScript(strict)다(`tsconfig.json:12`). README 의 스택 소개는 「TypeScript(strict) + Phaser 3.90 + Vite 7, 테스트는 Vitest 5」다(`README.md:6`).
- `package-lock.json` 은 `lockfileVersion` 3 이다(`package-lock.json:4`).
- 문서를 준비한 환경 [실행]: `node -v` = v22.23.5, `npm -v` = 10.9.9.

### 1.3 명령어

| 목적 | 명령 | 실제 동작 (근거) | 이번에 돌린 결과 |
|---|---|---|---|
| 설치 (lock 그대로) | `npm ci` | `package-lock.json` 대로 설치 (npm 일반 동작) | 미확인 (실행하지 않음) |
| 설치 (README 표기) | `npm install` | README 빠른 시작이 쓰는 명령 (`README.md:19`) | 미확인 (실행하지 않음) |
| 개발 서버 | `npm run dev` | `vite` (`package.json:11`). 포트 5173, `host: true` (`vite.config.ts:6-9`). `strictPort` 가 없어 포트가 쓰이고 있으면 다음 빈 포트로 옮긴다 | [실행] 설정 해석과 HTTP 응답(`GET /` 200)까지만 확인 |
| 프로덕션 빌드 | `npm run build` | `tsc --noEmit && vite build` (`package.json:12`). 출력은 `dist/` (덮어씀) | 그대로는 실행하지 않음. 저장소 밖 폴더로 `npx vite build --outDir <폴더> --emptyOutDir` 를 돌려 성공 [실행] |
| 빌드 미리보기 | `npm run preview` | `vite preview` (`package.json:13`). 포트 4173 (`vite.config.ts:10-13`). 지금 있는 `dist/` 를 그대로 서빙한다 | 미확인 (실행하지 않음) |
| 타입 검사 | `npm run typecheck` | `tsc --noEmit` (`package.json:14`). `src`·`tests`·두 설정 파일이 대상 (`tsconfig.json:21`) | [실행] exit 0, 오류 0, 약 5.7초 |
| 전체 테스트 | `npm test` | `vitest run` (`package.json:15`) | [실행] 53개 파일, 1314개 통과, 약 9초 |
| 테스트 감시 | `npm run test:watch` | `vitest` (`package.json:16`) | 미확인 (실행하지 않음) |
| 파일 하나만 | `npx vitest run tests/contracts.imports.test.ts` | 경로로 걸러 실행 | [실행] 1개 파일 통과 |
| 린트·포맷 | **없음** | `scripts` 에 lint·format 이 없다(`package.json:10-17`). eslint·prettier·biome·editorconfig 설정 파일도 없다 | — |

### 1.4 설정 파일 요점

**`tsconfig.json` (22줄)**

- `target` ES2022, `module` ESNext, `moduleResolution` bundler, `resolveJsonModule` true, `strict` true, `noEmit` true, `noUnusedLocals`·`noUnusedParameters` true (`tsconfig.json:3-14`).
- `types: ["vite/client"]` (`@types/node` 없음, `:19`), `include: ["src", "tests", "vite.config.ts", "vitest.config.ts"]` (`:21`). `paths`·`baseUrl` 은 없다.

**`vite.config.ts` (25줄)**

- `base: './'` (`vite.config.ts:5`, 주석 `:3` 「dist/ 를 어떤 정적 호스팅 경로에 올려도 동작하게」). 빌드된 `index.html` 은 `./assets/…` 상대 경로를 쓴다 [실행].
- `server: { host: true, port: 5173 }` (`:6-9`), `preview: { host: true, port: 4173 }` (`:10-13`). 같은 네트워크의 휴대폰에서 `http://<PC의 LAN 주소>:5173/` 로 들어올 수 있는 설정이다. 실제 다른 기기 접속은 미확인.
- `build.target: 'es2022'` (`:15`), `chunkSizeWarningLimit: 2000` (`:16`), `manualChunks: { phaser: ['phaser'] }` (`:19-21`). 그래서 약 1.2 MB 인 Phaser 청크에도 크기 경고가 나지 않는다.
- `publicDir`·`assetsDir` 설정이 없다. 즉 Vite 기본값 `public/`·`assets` 를 쓴다(5.3절).

**`vitest.config.ts` (9줄)**

- `environment: 'node'` (`vitest.config.ts:6`), `include: ['tests/**/*.test.ts']` (`:7`). `setupFiles`·커버리지·`globals` 설정은 없다.
- node 환경에서는 `*.css` import 가 빈 문자열이 된다. 그래서 CSS 를 검사하는 테스트는 `node:fs` 로 원문을 직접 읽는다(예: `tests/ui.hubTouchCss.test.ts`, `tests/scene.dungeonHudCss.test.ts`).
- `vitest` 의 선택 peer 의존성(`jsdom`, `happy-dom`, 커버리지, 브라우저 모드)은 설치되어 있지 않다(`package-lock.json:1384-1418`). DOM 환경 테스트와 커버리지 측정은 지금 설정으로 쓸 수 없다.

**`index.html` (85줄)**

| 요소 | 내용 | 줄 |
|---|---|---|
| viewport | `width=device-width, initial-scale=1.0, viewport-fit=cover` | `index.html:5` |
| 기기 안전 영역 변수 | `:root` 의 `--ss-safe-top/right/bottom/left: env(safe-area-inset-*, 0px)`. 코드와 CSS 는 `env()` 대신 이 변수만 쓴다 | `index.html:11-17` |
| `html, body` | 100% 크기, `overflow: hidden`, 배경 `#070b16`, `overscroll-behavior: none` | `index.html:18-28` |
| `#app` | `position: fixed; inset: 0`, `touch-action: none`, `user-select: none`, `-webkit-touch-callout: none`, 탭 강조 투명 | `index.html:30-39` |
| `#app [data-touch-scroll]` | `touch-action: pan-y`, `overscroll-behavior: contain` (세로 스크롤 목록용) | `index.html:44-47` |
| `#game-container` | 네 변을 `var(--ss-safe-*)` 만큼 들인다. 캔버스는 이 상자 안에 맞춰진다 | `index.html:49-55` |
| `#game-container canvas` | `image-rendering: pixelated` | `index.html:56-59` |
| `#ui-layer` | 설계 좌표(1280×720) DOM UI. `transform-origin: 0 0`, `pointer-events: none` | `index.html:60-66` |
| `#screen-layer` | 크기 조정 없는 화면 좌표 레이어. `inset: 0`, `z-index: 1`, `pointer-events: none` | `index.html:68-73` |
| body 구조 | `#app` > `#game-container`, `#ui-layer`, `#screen-layer` | `index.html:77-81` |
| 진입 스크립트 | `<script type="module" src="/src/main.ts">` | `index.html:83` |

**`.gitignore`**: `node_modules/`, `dist/`, `coverage/`, `*.log`, `.DS_Store`, `.vite/`, `test-results/`, `playwright-report/` (`.gitignore:1-8`).

### 1.5 디버그 브리지 `window.__SUNSHOWER__`

- 켜지는 조건: `import.meta.env.DEV || debugRequestedByUrl()` (`src/systems/DebugBridge.ts:120`). 개발 서버에서는 항상 켜지고, 빌드 결과에서는 주소에 `?debug=1` 또는 `?debug=true` 가 있을 때만 켜진다(`:103-107`).
- 켜질 때 콘솔에 `[DebugBridge] window.__SUNSHOWER__ 디버그 API 활성화` 를 남긴다(`:123`).
- API `SunshowerDebugApi` (`:72-94`): `version`, `scenes()`, `state()`, `cmd(command)`, `quickStart(characterId?, seed?)`, `setAutopilot(on)`, `setSpeed(multiplier)`(1~16, `:30-31`), `save()`, `grantCurrency(amount)`, `resetSave()`, `session`.
- `resetSave()` 는 확인 창 없이 이 주소(포트 포함)의 실제 저장을 지운다(`docs/PLAYTEST_CHECKLIST.md:12`). 저장은 주소마다 따로라서 개발 서버(5173)와 미리보기(4173)의 저장이 다르다(`docs/PLAYTEST_CHECKLIST.md:8`).
- 레지스트리의 `assetReport` 를 읽는 멤버는 없다(5.5절).

### 1.6 현재 브랜치와 작업 상태

- 현재 브랜치 `claude/zen-dirac-7oqxkr`, upstream `origin/claude/zen-dirac-7oqxkr`.
- HEAD 와 원격 `origin` 의 같은 이름 브랜치가 둘 다 `9420c4c` 를 가리킨다(마지막 fetch 기준이다. 그 뒤의 원격 변화는 미확인).
- 추적 파일에는 변경이 없다(기준 커밋 `9420c4c` 그대로). 추적하지 않는 파일은 이 문서 `HANDOFF.md` 하나다. 무시 목록 때문에 `dist/` 와 `node_modules/` 는 로컬에만 있다.
- 추적 파일 151개(src 87, tests 53, 그 밖 11), 커밋 12개.

| 커밋 | 시각 (UTC) | 제목 |
|---|---|---|
| `9420c4c` | 2026-12-19 11:45:01 | 작업 중 — 스마트폰 가로 조작 기반(터치 입력·안전 영역·일시정지·찻집 터치 배치), 던전 연결 전 |
| `7afcc93` | 2026-12-19 05:14:52 | 강화 상점 구매 보호: 화면에 그린 조건과 구매 순간 최신 조건을 같은 거래에서 대조 |
| `f97b66e` | 2026-12-18 20:39:36 | 저장 원본 보호: 읽기 실패와 빈 저장 구별, 확인 전 자동 저장 보류, 원본 우선 복구 |
| `f7010b8` | 2026-12-18 16:40:33 | 3단계-E: 1차 플레이 테스트 체크리스트, 드롭 자리·텍스처 키 검증, 서랍 여닫기 즉시 동기화, 문서 정리 |
| `7e29fcb` | 2026-12-18 05:35:46 | 3단계-D: 예약 이름 id·일반 방 수 상한 검증, 숫자패드 키 라벨, 자동 조종·출격 키 표시 정리 |
| `3a009f2` | 2026-12-18 02:48:39 | 3단계-C: 데이터 검증 마무리와 문서 최신화 |
| `e7982a3` | 2026-12-18 00:59:25 | 3단계-B: 리뷰 발견 37건 수정과 3단계-C 일부(허브 키 모듈 분리·연타 출격 방지·autopilot import 정리) |
| `7f30a39` | 2026-12-17 18:38:56 | 2단계: 물거울 찻집(HubScene)·거울 미궁(DungeonScene) 구현과 E2E 통합 |
| `af018f1` | 2026-12-17 17:22:45 | README(한글) 추가와 Node 엔진 조건 명시 |
| `dda7dab` | 2026-12-17 17:19:42 | 씬 통합 계약 추가: main.ts, DebugBridge, 씬 전환 데이터 |
| `cbd6358` | 2026-12-17 17:14:33 | 1단계: sim/data/assets/ui/render 모듈 구현 |
| `488a351` | 2026-12-17 15:14:44 | 프로젝트 골격과 팀 공통 계약 추가 |

`9420c4c` 커밋 본문 첫 문단 (`git log -1 --format=%b 9420c4c`):

> Phase 1.2 C(스마트폰 가로 양손 조작)의 기반만 들어간 중간 커밋이다. 터치 조작부를 던전에 붙이는 일 (조작부 표시·HUD 재배치·안내의 [탭] 토큰·씬별 정지 처리), 찻집 탭 보호, 모바일·PC 통합 검증, 문서는 아직 하지 않았다. 그래서 이 커밋에서는 휴대폰으로 던전을 조작할 수 없다(예전의 '캔버스 터치 = 공격'도 꺼졌다). PC 플레이는 아래 허용된 차이 말고는 그대로다.

- 같은 본문은 「sunshower_mvp.json, 전투 시뮬레이션, ui.css, 던전·찻집 씬, 저장 형식 … 은 바꾸지 않았다」고 적는다.
- git 출력을 옮길 때는 제목만 `--format=%s` 로 옮긴다. 작성자 줄과 트레일러는 옮기지 않는다.

### 1.7 외부 의존성 주의사항

- **외부 네트워크 호출이 없다.** src 에 `fetch`·`XMLHttpRequest`·`WebSocket`·`sendBeacon`·동적 `import()` 가 없다. `http`/`https` 문자열은 SVG 네임스페이스 두 곳뿐이다(`src/ui/ui.css:2430`, `:2442`).
- **저장은 `localStorage` 만 쓴다.** 실제로 접근하는 파일은 `src/systems/SaveManager.ts` 하나다(3.7절).
- **글꼴은 번들에 들어간다.** `src/ui/fonts.ts:9-10` 이 `galmuri/dist/Galmuri11.woff2?url`(Bold 포함)을 import 해 `FontFace` 로 등록한다. CDN 은 쓰지 않는다. 실패해도 대체 글꼴로 계속된다(`src/ui/fonts.ts:5`).
- **`phaser` 는 3.90.0 으로 정확히 고정**되어 있다(`package.json:20`). 버전을 올리면 다음 둘을 다시 확인해야 한다.
  - `VfxLayer` 는 Phaser 3.60 이후 파티클 API 를 쓴다(`src/render/VfxLayer.ts:4`).
  - `main.ts` 가 회전 때의 Phaser 크기 경합을 보정한다(`src/main.ts:205-211`).
- **Playwright 는 저장소 의존성이 아니다**(`package.json:18-26`). 그런데 `DebugBridge` 머리말은 자동 플레이 테스트(Playwright)용이라고 적는다(`src/systems/DebugBridge.ts:5`). 브라우저 자동 확인 도구는 따로 준비해야 한다.
- **CI·배포 설정이 없다.** `.github/`, `Dockerfile`, 배포 설정, `.nvmrc`, `.npmrc` 가 추적 파일에 없다.
- **`dist/` 는 옛 빌드다**(git 무시 대상, `.gitignore:2`). 2026-12-19 05:14:37 UTC 에 만들어졌고, `dist/index.html` 에 `screen-layer`·`viewport-fit` 이 없다. 즉 C 이전 빌드다. 다시 빌드하지 않고 `npm run preview` 를 돌리면 이 옛 빌드가 서빙된다.

---

## 2. 디렉터리 구조 및 모듈별 역할

### 2.1 파일 트리 (`git ls-files` 기준 151개)

```
.gitignore  README.md  index.html  package.json  package-lock.json
tsconfig.json  vite.config.ts  vitest.config.ts
docs/
  IMPLEMENTATION_SPEC.md  PLAYTEST_CHECKLIST.md
public/
  assets/
    README.md                 ← public/ 의 유일한 파일 (PNG 없음)
src/
  main.ts  vite-env.d.ts
  config/   layout.ts
  core/     Rng.ts
  data/     sunshower_mvp.json
  render/   DungeonRenderer.ts  EntityLayer.ts  FloorItemLayer.ts  HubBackdrop.ts  MascotFollower.ts
            ProjectileLayer.ts  RoomLayer.ts  SwingLayer.ts  TelegraphLayer.ts  VfxLayer.ts
            colors.ts  depth.ts  renderMath.ts  textures.ts
  scenes/   BootScene.ts  HubScene.ts  DungeonScene.ts  dungeonViewModel.ts  hubViewModel.ts
            sceneData.ts  sceneKeys.ts
  sim/      DungeonPlanner.ts  RunSimulation.ts  autopilot.ts  bossAI.ts  combat.ts  enemyAI.ts
            geometry.ts  internalTypes.ts  lootSlots.ts  player.ts  projectiles.ts  rooms.ts
            simTypes.ts  targeting.ts  telegraphs.ts  testSupport.ts  time.ts
  systems/  AssetLoader.ts  AssetManifest.ts  AudioUnlock.ts  DataManager.ts  DebugBridge.ts
            DialogueManager.ts  Economy.ts  GameSession.ts  GestureGuard.ts  InputManager.ts
            InputMode.ts  PauseController.ts  PlaceholderTextureFactory.ts  SaveManager.ts
            TextureBridge.ts  UpgradeApplier.ts  hubKeys.ts  placeholderArt.ts  textureKeys.ts
    pause/  pauseState.ts
    touch/  TouchInputState.ts  mergeInputs.ts  stick.ts  touchLayout.ts
  types/    gameData.ts
  ui/       CutIn.ts  DialogueBox.ts  HubView.ts  HudView.ts  PauseOverlay.ts  PortraitFrame.ts
            ResultOverlay.ts  ScreenLayer.ts  Toasts.ts  TouchControlsView.ts  UIRoot.ts  dom.ts
            fonts.ts  strings.ts  uiTypes.ts  ui.css  screen.css  hubTouch.css  touchControls.css
tests/      *.test.ts 53개 (2.4절)
```

| 구역 | 파일 | 줄 |
|---|---|---|
| src 루트 (`main.ts`, `vite-env.d.ts`) | 2 | 276 |
| `src/config` | 1 | 47 |
| `src/core` | 1 | 78 |
| `src/data` | 1 | 1,193 |
| `src/render` | 14 | 5,004 |
| `src/scenes` | 7 | 2,638 |
| `src/sim` | 17 | 3,762 |
| `src/systems` (`pause/` 1개, `touch/` 4개 포함) | 24 | 10,650 |
| `src/types` | 1 | 737 |
| `src/ui` (`.ts` 15, `.css` 4) | 19 | 7,477 |
| `src` 합계 | 87 | 31,862 |
| `tests` | 53 | 20,585 |

- 저장소에 없는 것: 실제 PNG(`node_modules`·`dist` 를 빼면 PNG 파일이 하나도 없다), `character_manifest.json`, `src/assets/` 폴더.
- git 이 무시하는 로컬 폴더: `node_modules/`, `dist/`.

### 2.2 폴더별 역할

| 폴더 | 역할 | 근거 |
|---|---|---|
| src 루트 | 진입점 `main.ts`(데이터 검증 → Phaser 생성 → 화면·입력 기반 설치)와 Vite 타입 참조 | `src/main.ts:1-11`, `src/vite-env.d.ts:1` |
| `config/` | 화면 레이아웃 계약. 방 480×288 × `WORLD_ZOOM` 2 + HUD 여백 = 캔버스 1280×720 | `src/config/layout.ts:1-15` |
| `core/` | 결정론적 시드 RNG (mulberry32) | `src/core/Rng.ts:1-5` |
| `data/` | 게임 데이터 단일 원천 JSON | `README.md:7-8` |
| `render/` | Phaser 그리기(던전 렌더러와 레이어들, 허브 배경). Phaser 비의존 계산 파일(`colors.ts`·`depth.ts`·`renderMath.ts`)도 둔다 | `src/render/DungeonRenderer.ts:1-17`, `src/render/renderMath.ts:1-9` |
| `scenes/` | Phaser 씬 3개, 순수 뷰모델 2개, 씬 키·씬 전환 데이터 계약 | `src/scenes/sceneKeys.ts:1-6`, `src/scenes/sceneData.ts:1-10` |
| `sim/` | 결정론적 전투·던전 시뮬레이션. Phaser·DOM·`Math.random`·`Date` 에 의존하지 않는다고 명시 | `src/sim/simTypes.ts:1-7` |
| `systems/` | 데이터 검증, 저장, 세션, 경제, 대사, 에셋 로딩·플레이스홀더, 입력, 입력 모드, 일시정지, 제스처, 오디오, 디버그 | 각 파일 머리말 (2.3절) |
| `systems/pause/` | 일시정지 상태 기계 (순수 계산) | `src/systems/pause/pauseState.ts:1-11` |
| `systems/touch/` | 터치 입력 순수 계산 (포인터 역할, 플로팅 스틱, 조작부 배치, 입력 병합) | `src/systems/touch/touchLayout.ts:1-16`, `src/systems/touch/TouchInputState.ts:1-17` |
| `types/` | JSON 스키마와 1:1 로 대응하는 엄격한 TS 타입 | `src/types/gameData.ts:1-9` |
| `ui/` | DOM UI. `#ui-layer` 는 설계 좌표, `#screen-layer` 는 화면 CSS px 기준 | `src/ui/UIRoot.ts:1-11`, `src/ui/ScreenLayer.ts:1-18` |
| `public/assets/` | 실제 아트 PNG 를 둘 정적 경로. 지금은 교체 안내 문서만 있다 | `public/assets/README.md:12-13`, `src/systems/AssetManifest.ts:69-70` |

### 2.3 src 파일별 책임 (87개)

- "책임" 칸 끝의 괄호는 그 파일 머리말 주석의 줄 범위다. "대표 export" 칸의 숫자는 선언 줄이다.

#### src 루트 (2)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `src/main.ts` (275) | 진입점. 데이터 검증(실패 시 DOM 오류 화면) → `new Phaser.Game` (씬 `[BootScene, HubScene, DungeonScene]`) → `UIRoot.init` → `DebugBridge.install` → 저장 flush 리스너 → 화면·입력 기반 설치 (`:1-11`) | export 없음. 내부 함수 `boot` 96, `installScreenFoundation` 146, `installScaleRefit` 212, `installSaveFlushOnLeave` 256 |
| `src/vite-env.d.ts` (1) | `/// <reference types="vite/client" />` 한 줄 (`:1`) | — |

#### `src/config/` (1)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `layout.ts` (47) | 화면 레이아웃 계약. 480×288 방 → 월드 뷰 960×576, 좌우 패널과 상하 바를 더해 캔버스 1280×720 (`:1-9`) | `WORLD_ZOOM` 12, `SIDE_PANEL_PX` 13, `TOP_BAR_PX` 14, `BOTTOM_BAR_PX` 15, `ScreenLayout` 25, `computeLayout` 36 |

#### `src/core/` (1)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `Rng.ts` (78) | mulberry32 시드 RNG. 시뮬레이션·던전 생성·루팅 추첨은 반드시 이것을 쓴다(`Math.random` 금지). 같은 시드와 같은 호출 순서면 결과가 같다 (`:1-5`) | `Rng` 6, `makeRandomSeed` 71 |

#### `src/data/` (1)

| 파일 (줄 수) | 책임 | 대표 키 (줄) |
|---|---|---|
| `sunshower_mvp.json` (1193) | 게임 데이터 단일 원천(캐릭터, 무기 8종, 적 4종, 보스 패턴, 던전 방 순서·좌표, 강화, 대사). SHA-256 `02c4dca810a6ae6d0b1410ae8bd3cd39e96a895520c3149f3a919436e9cc4d85` [실행] | `meta` 2, `hub` 174, `characters` 238, `weapons` 401, `enemies` 603, `boss` 705, `dungeon` 817, `upgrades` 996, `dialogues` 1043 |

#### `src/render/` (14)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `DungeonRenderer.ts` (549) | 던전 렌더러. `RunSimView` 와 `SimEvent` 만으로 방을 그린다. 카메라 뷰포트·줌, `buildRoom`·`render`·`handleEvents`(일회성 VFX), 상호작용 키 힌트 자리 (`:1-17`) | `DungeonRendererOptions` 45, `DungeonRenderer` 68 |
| `EntityLayer.ts` (552) | 플레이어·마스코트·적·보스 스프라이트를 uid 기준 풀로 동기화. idle/walk 애니, `flipX`, 피격 플래시, 무적 깜박임, 적 HP 바 (`:1-12`) | `EntityLayer` 84 |
| `FloorItemLayer.ts` (194) | 바닥 루팅 무기 아이콘(`TextureKeys.weaponIcon`) 동기화, 떨어지는 등장 연출, 상호작용 강조 (`:1-9`) | `FloorItemLayer` 42 |
| `HubBackdrop.ts` (1118) | 허브(물거울 찻집) 캔버스 배경. 창밖·뒷벽·마루·물거울·찻상·SD 캐릭터·연못·여우비 (`:1-19`) | `HubBackdrop` 200 |
| `MascotFollower.ts` (128) | 마스코트 장식 팔로워(충돌·공격 없음). 던전과 허브가 함께 쓴다 (`:1-11`) | `MascotFollower` 26 |
| `ProjectileLayer.ts` (162) | 투사체 스프라이트 풀. 플레이어 탄 `TextureKeys.projectile(sourceId)`, 적 탄 `TextureKeys.enemyBullet` (`:1-11`) | `ProjectileLayer` 43 |
| `RoomLayer.ts` (490) | 방 바닥(RenderTexture 합성), 테두리, 출구 문, 방 종류별 장식 (`:1-18`) | `RoomLayer` 64 |
| `SwingLayer.ts` (249) | 근접 휘두르기를 Graphics 부채꼴로 그린다. 무기 vfx 이름마다 모양이 다르다 (`:1-10`) | `SwingLayer` 54 |
| `TelegraphLayer.ts` (241) | 적·보스 선딜 예고(`chargePath`·`aimLine`·`fanRays`·`groundCircle`·`radialRays`)를 매 프레임 다시 그린다 (`:1-13`) | `TelegraphLayer` 28 |
| `VfxLayer.ts` (601) | 일회성 연출(파티클, 도형·스프라이트 효과, 데미지 숫자, 화면 플래시). 시뮬레이션 상태는 바꾸지 않는다 (`:1-11`) | `RingOptions` 58, `VfxLayer` 64 |
| `colors.ts` (165) | 색 유틸리티. 환경색은 데이터 색에서 파생하고 연출 전용 보조 색을 둔다 (`:1-10`) | `hexToNumber` 15, `environmentColors` 74, `RENDER_COLORS` 82, `FALLBACK_COLORS` 122, `HUB_COLORS` 144 |
| `depth.ts` (75) | 던전 렌더 깊이 상수. 바닥 0 ~ 데미지 숫자 90, 엔티티는 20 + y×0.01 (`:1-7`) | `DEPTH` 8, `entityDepth` 39, `HUB_DEPTH` 47, `hubPropDepth` 73 |
| `renderMath.ts` (371) | Phaser 비의존 연출 계산: 방 안전 영역 배치, HP 바, 마스코트, 힌트 자리, 플래시 우선순위, 정수 픽셀 배율 (`:1-9`) | `SPRITE_ORIGIN_Y` 31, `placeEnemyHpBar` 117, `mascotTarget` 157, `chooseHintAnchor` 298, `playerFlashState` 350, `snapPixelScale` 367 |
| `textures.ts` (109) | 텍스처가 없으면 단색 대체 도형 텍스처를 즉석에서 만든다. 애니메이션은 있는지 확인한 뒤에만 재생 (`:1-7`) | `ensureFallbackTexture` 31, `resolveTexture` 69, `playLoop` 96 |

#### `src/scenes/` (7)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `BootScene.ts` (126) | 에셋 준비 씬. preload 에서 로딩 화면과 `AssetLoader.queue()`, create 에서 `finalize()` → 레지스트리 `'assetReport'` 저장 → HubScene 시작 (`:1-8`) | `BootScene` 34 |
| `HubScene.ts` (583) | 허브 씬. `HubBackdrop` + `HubView`(DOM) + `DialogueBox` + `Toasts` 로 입장 정산·대사·선택·상점·출격 흐름을 진행 (`:1-56`) | `HUB_SCREEN` 99, `HubPhase` 102, `HubScene` 130 |
| `DungeonScene.ts` (390) | 던전 런 1회. `RunSimulation` → DebugBridge 등록 → `DungeonRenderer` → DOM 화면 `'dungeon'` → `InputManager` 순서로 만들고 고정 tickHz 누산기 루프로 돌린다 (`:1-30`) | `DungeonScene` 84 |
| `dungeonViewModel.ts` (698) | `RunSimView` 와 런 데이터로 `HudState`·`CutInInfo`·`ResultInfo`·토스트를 만드는 순수 모듈. 런 종료 기록도 맡는다 (`:1-13`) | `createDungeonViewContext` 126, `buildHudState` 289, `buildResultInfo` 378, `RunEndRecorder` 516, `DungeonToastPolicy` 580 |
| `hubViewModel.ts` (802) | 세션 상태를 `HubViewState`·화자·알림 문구로 바꾸는 순수 함수와 허브 키 입력 가드 (`:1-19`) | `readHubSnapshot` 100, `buildHubViewState` 286, `buyFromShop` 432, `resolveHubKey` 576, `pressHubKey` 620 |
| `sceneData.ts` (31) | 씬 전환 데이터 계약. Hub → Dungeon 은 `DungeonSceneData`, Dungeon → Hub 는 씬 데이터 없이 `GameSession` 의 보류 결과로 (`:1-10`) | `DungeonSceneData` 14, `isDungeonSceneData` 19 |
| `sceneKeys.ts` (8) | `SceneKeys = { Boot: 'BootScene', Hub: 'HubScene', Dungeon: 'DungeonScene' }` (`:1-6`) | `SceneKeys` 2, `SceneKey` 8 |

#### `src/sim/` (17)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `DungeonPlanner.ts` (86) | 던전 계획 생성(일반 방 수, 출구 추첨). RNG 소비 순서가 계약 (`:1-7`) | `planDungeon` 58 |
| `RunSimulation.ts` (336) | 결정론적 런 시뮬레이션 오케스트레이터(고정 tickHz, 시드 RNG). 한 틱의 처리 순서를 정의 (`:1-12`) | `RunSimulation` 232 |
| `autopilot.ts` (117) | 디버그 자동 조종 입력 생성기. `RunSimView` 만 읽고 상태를 바꾸지 않는다 (`:1-23`) | `autopilotInput` 68 |
| `bossAI.ts` (252) | 보스 AI. grace 뒤 패턴(windup → active → recovery) 순환 (`:1-10`) | `phaseParams` 29, `radialShotDeg` 82, `updateBoss` 246 |
| `combat.ts` (241) | 전투 판정 단계: 탄 지우기, 적 피해, 플레이어 피해, 회복 (`:1-4`) | `eraseProjectilesPhase` 18, `damageEnemiesPhase` 64, `killPlayer` 145, `damagePlayerPhase` 159, `recoverPhase` 213 |
| `enemyAI.ts` (287) | 일반 적 AI 상태 기계(grace → move → windup → charge → recovery) (`:1-7`) | `chargeMove` 27, `groundBlast` 50, `updateEnemies` 278 |
| `geometry.ts` (162) | 2D 기하 순수 함수. x 오른쪽 +, y 아래 +, 0° = +X, 시계 방향 +, 경계 포함 (`:1-4`) | `DEG2RAD` 7, `normalizeDeg` 12, `segmentCircleFirstContact` 86, `circleIntersectsSector` 116, `clampCircleToRoom` 149 |
| `internalTypes.ts` (238) | sim 내부 상태 타입과 공용 헬퍼 (`:1-8`) | `SimState` 97, `SIM_EPS` 146, `emit` 154, `buildDefTables` 158 |
| `lootSlots.ts` (20) | 바닥 무기 자리의 단일 출처. 시뮬레이션과 부팅 검증이 함께 쓴다 (`:1-8`) | `FLOOR_ITEM_SPREAD_PX` 12, `floorItemSlotPx` 18 |
| `player.ts` (421) | 플레이어 이동, 스킬, 기본 공격 (`:1-4`) | `movePlayer` 58, `chooseAttackWeapon` 81, `skillPhase` 109, `basicPhase` 319 |
| `projectiles.ts` (227) | 투사체 생성, 이동, 플레이어 탄 적중, 제거 (`:1-6`) | `spawnEnemyBullet` 39, `spawnPlayerShots` 79, `moveProjectiles` 120, `resolvePlayerProjectileHits` 189 |
| `rooms.ts` (400) | 방 진행: 입장, 적·보스 생성, 보물 방, 상호작용(바닥 무기·문), 방 정리 (`:1-6`) | `enterRoom` 215, `tryInteract` 296, `getInteractionPrompt` 316, `checkClearPhase` 371 |
| `simTypes.ts` (479) | 시뮬레이션 공개 계약. sim 은 Phaser·DOM·`Math.random`·`Date` 에 의존하지 않는다 (`:1-7`) | `InputSnapshot` 29, `EMPTY_INPUT` 44, `SimEvent` 359, `RunSimView` 432, `SimDebugCommand` 474 |
| `targeting.ts` (82) | 자동 조준 (`meta.rules.aim`) (`:1-7`) | `findTarget` 41, `facingDir` 66, `aimAt` 80 |
| `telegraphs.ts` (122) | 텔레그래프 재구성. POST 단계에서 매 틱 실행 (`:1-11`) | `rebuildTelegraphs` 108 |
| `testSupport.ts` (246) | 테스트 전용 보조 함수(게임 코드에서 import 금지) (`:1-8`) | `makeInput` 28, `stepN` 39, `spawnEnemyForTest` 110 |
| `time.ts` (46) | 시뮬레이션 시간 유틸. 경과 ms = 틱 차이 × 1000 / tickHz, 구간 [start, start + duration) (`:1-11`) | `elapsedMs` 14, `ticksToMs` 19, `msToTicksCeil` 27, `isWithin` 33, `hasReached` 39 |

#### `src/systems/` (24: 루트 19 + `pause/` 1 + `touch/` 4)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `AssetLoader.ts` (190) | 매니페스트에 실제 PNG 가 있으면 Phaser 로더로 불러오고, 없거나 실패하면 같은 키의 플레이스홀더로 채운 뒤 애니메이션을 등록 (`:1-11`) | `AssetReport` 18, `ASSET_REPORT_REGISTRY_KEY` 28 (`'assetReport'`), `AssetLoader` 30 |
| `AssetManifest.ts` (346) | 데이터에서 텍스처 키·크기·프레임을 계산. 실제 PNG 는 `ASSET_FILE_MAP` 에 한 줄을 추가해 연결 (`:1-13`) | `ASSET_BASE_PATH` 70, `ASSET_FILE_MAP` 89 (비어 있음, `:89-91`), `buildAssetManifest` 255 |
| `AudioUnlock.ts` (70) | 첫 사용자 제스처 때 Phaser 오디오 컨텍스트 `resume()` 시도(iOS Safari 등) (`:1-15`) | `installAudioUnlock` 34 |
| `DataManager.ts` (2422) | JSON 의 구조·참조를 검증한 뒤 깊이 동결해서 제공 (`:1-30`) | `DataError` 117, `formatDataProblems` 129, `MAX_NORMAL_ROOMS` 1488, `validateGameData` 2275, `deepFreeze` 2295, `DataManager` 2314 |
| `DebugBridge.ts` (272) | 개발 서버나 `?debug=1` 일 때만 `window.__SUNSHOWER__` 노출 (1.5절) (`:1-14`) | `DEBUG_EVENTS` 24, `SunshowerDebugApi` 72, `DebugBridge` 272 |
| `DialogueManager.ts` (226) | 대사 선택(`cycleMatching` 카테고리 커서, 허브 라인) (`:1-14`) | `linesOf` 52, `DialogueManager` 56 |
| `Economy.ts` (270) | 통화, 영구 강화 상점, 귀환 정산 규칙 (`:1-21`) | `getWallet` 84, `getNextUpgradeCost` 112, `tryBuyUpgrade` 207, `tryBuyShownUpgrade` 231, `computeReturnGrant` 265 |
| `GameSession.ts` (383) | 허브와 던전 사이의 진행 상태 싱글톤(선택, 출격, 귀환 정산, 저장 연동) (`:1-29`) | `RunLaunchInfo` 48, `RunResult` 56, `ReturnSummary` 65, `GameSession` 95 |
| `GestureGuard.ts` (91) | `#app` 안에서 CSS 로 막지 못하는 브라우저 제스처(터치 contextmenu, iOS 핀치 등)를 이벤트로 막는다 (`:1-14`) | `installGestureGuard` 28 |
| `InputManager.ts` (597) | DOM 키보드(`event.code`), 실제 마우스, 터치를 `InputSnapshot` 으로 바꾼다. 터치는 `touchSurface` 가 있을 때만 켜진다 (`:1-24`) | `INPUT_ACTIONS` 70, `buildBindings` 124, `keyLabel` 191, `InputManager` 213 |
| `InputMode.ts` (331) | 지금 입력이 터치인지 키보드·마우스인지 추적해 `#app` 의 `data-input` 을 갱신 (`:1-15`) | `DISPLAY_SETTLE_MS` 22 (400), `InputMode` 134 |
| `PauseController.ts` (303) | 정지 사유(세로 화면, 숨김, `pagehide`)를 감지해 씬을 멈추고 정지 화면을 띄우며 재개 입력을 받는다 (`:1-25`) | `PauseControllerDeps` 41, `PauseController` 51 |
| `PlaceholderTextureFactory.ts` (91) | 매니페스트 규격대로 오프스크린 캔버스에 플레이스홀더를 그려 Phaser 텍스처로 등록. 같은 키 텍스처가 있으면 건너뜀 (`:1-10`) | `PlaceholderTextureFactory` 55 |
| `SaveManager.ts` (1088) | `localStorage` 기반 계정 공용 저장(형식 버전 1) (`:1-53`) | `SAVE_FORMAT_VERSION` 140, `SAVE_BACKUP_SUFFIX` 143, `UNSAFE_KEYS` 151, `saveKeyFor` 154, `MemoryStorage` 164, `SaveManager` 605 |
| `TextureBridge.ts` (73) | Phaser 텍스처를 DOM `<img>` 용 data URL 로 바꾼다(포트레이트, 무기 아이콘) (`:1-13`) | `getTextureDataUrl` 24, `getPortraitDataUrl` 66, `getWeaponIconDataUrl` 71 |
| `UpgradeApplier.ts` (194) | 강화를 런 시작 사본에 적용(점 경로와 `*` 와일드카드) (`:1-14`) | `resolvePath` 55, `applyUpgrades` 149, `buildRunData` 190 |
| `hubKeys.ts` (164) | 허브 키 배치 순수 모듈 (`:1-10`) | `HUB_AUX_KEYS` 59, `buildHubKeyMap` 114, `findHubKeyGaps` 155 |
| `placeholderArt.ts` (2795) | Phaser 비의존 플레이스홀더 픽셀아트 그리기. 색은 JSON 에서 파생 (`:1-14`) | `PixelCanvas` 412, `paintSdSheet` 1119, `paintPortrait` 1663, `paintPlaceholder` 2735 |
| `textureKeys.ts` (122) | 텍스처·애니 키 계약, 스프라이트시트 프레임 배치, vfx 이름 목록 (`:1-17`) | `TextureKeys` 19, `AnimKeys` 61, `SpriteFrames` 70, `WeaponVfx` 84 |
| `pause/pauseState.ts` (88) | 일시정지 상태 기계. 사유 `'portrait'`·`'hidden'`, 시작 여부와 재개 대기. 순수 계산 (`:1-11`) | `PAUSE_REASONS` 26, `applyPauseReasons` 62, `resumePause` 80, `pausePhase` 85 |
| `touch/TouchInputState.ts` (182) | 터치 포인터 상태. 닿은 순간 역할이 고정되고 스틱은 한 손가락만 쓴다. 순수 로직 (`:1-17`) | `EMPTY_TOUCH_SAMPLE` 39, `TouchInputState` 53 |
| `touch/mergeInputs.ts` (69) | 키보드·실제 마우스·터치를 1틱용 `InputSnapshot` 하나로 합친다. 순수 함수 (`:1-12`) | `pickMoveSource` 43, `mergeInputs` 56 |
| `touch/stick.ts` (112) | 플로팅 스틱 계산. 8px 에서 이동 시작, 5px 에서 정지(히스테리시스) (`:1-13`) | `stickStart` 39, `stickMove` 51, `stickVector` 61 |
| `touch/touchLayout.ts` (171) | 터치 조작부 배치를 화면 CSS px 로 계산. 순수 계산 (`:1-16`) | `TOUCH_LAYOUT` 46, `computeTouchLayout` 98, `hitTestZone` 157 |

#### `src/types/` (1)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `gameData.ts` (737) | `sunshower_mvp.json` 스키마와 1:1 로 대응하는 엄격한 TS 타입. 런타임 검증은 `DataManager` (`:1-9`) | `GameData` 31, `Meta` 47, `Rules` 90, `CharacterDef` 298, `WeaponDef` 451, `DungeonDef` 660, `DIALOGUE_CATEGORIES` 732 |

#### `src/ui/` (19)

| 파일 (줄 수) | 책임 | 대표 export (줄) |
|---|---|---|
| `CutIn.ts` (84) | 스킬 컷인 띠(포트레이트, 이름, 스킬명) (`:1-7`) | `SkillCutIn` 15 |
| `DialogueBox.ts` (303) | 비주얼 노벨 대화창(이름표, 타자 효과, 진행 표시, 건너뛰기). 초상화는 그리지 않는다 (`:1-12`) | `DIALOGUE_DEFAULT_ADVANCE_CODES` 30, `DialogueBox` 57 |
| `HubView.ts` (775) | 허브 DOM 화면(포트레이트 두 열, 카드, 선택, 상점, 출격). `./hubTouch.css` 를 import (`:25`) (`:1-17`) | `formatUpgradeLevel` 94, `HubView` 387 |
| `HudView.ts` (519) | 던전 HUD(좌·우 패널, 상단 바, 보스 HP 바) (`:1-14`) | `HudView` 339 |
| `PauseOverlay.ts` (195) | `#screen-layer` 의 `'pause'` 화면(일시정지와 회전 안내) (`:1-12`) | `PauseOverlay` 35 |
| `PortraitFrame.ts` (399) | LD 포트레이트 프레임(3:4). 기기 픽셀 정수 배율로 맞춘다 (`:1-17`) | `PORTRAIT_PIXEL_SCALE` 31, `computePortraitFit` 56, `PortraitFrame` 137 |
| `ResultOverlay.ts` (223) | 런 결과 모달 (`:1-9`) | `RESULT_DEFAULT_CONFIRM_CODES` 25, `ResultOverlay` 41 |
| `ScreenLayer.ts` (328) | `#screen-layer`(크기 조정 없는 CSS px)와 뷰포트·기기 안전 영역 측정. `./screen.css` import (`:20`) (`:1-18`) | `makeViewportMetrics` 57, `ScreenLayer` 92 |
| `Toasts.ts` (159) | 토스트 알림. 최대 4개, 같은 알림은 ×N 으로 합친다 (`:1-11`) | `Toasts` 41 |
| `TouchControlsView.ts` (174) | 터치 조작부 그림(표시 전용). `./touchControls.css` import (`:15`). **지금 이 파일을 import 하는 src 파일이 없다** (`:1-14`) | `touchInteractLabel` 34, `touchStickDisplay` 41, `TouchControlsView` 92 |
| `UIRoot.ts` (282) | `#ui-layer` 루트. 설계 해상도로 고정하고 캔버스에 맞춰 `transform: scale()` 로 동기화, 화면 단위로 붙였다 뗀다. `./ui.css` import (`:15`) (`:1-11`) | `UiScaleInfo` 23, `UIRoot` 38 |
| `dom.ts` (270) | DOM 생성·갱신 유틸(`h`, `Memo`, `button`). Phaser 비의존 (`:1-7`) | `h` 95, `Memo` 146, `button` 223, `keyCap` 243 |
| `fonts.ts` (43) | Galmuri11 woff2 를 `?url` import 로 받아 `FontFace` 로 등록 (`:1-8`) | `UI_FONT_NAME` 12, `UI_FONT_STACK` 13, `loadUiFonts` 31 |
| `strings.ts` (283) | 화면 고정 문구. 게임 데이터는 두지 않는다 (`:1-8`) | `UI_TEXT` 9, `formatText` 235, `josa` 278 |
| `uiTypes.ts` (196) | DOM UI 뷰모델 계약. 씬이 만들고 UI 컴포넌트는 이것만 그린다 (`:1-5`) | `HubViewState` 61, `HudState` 138, `CutInInfo` 173, `ResultInfo` 182 |
| `ui.css` (2779) | DOM UI 스타일(테마 '물거울 찻집', 글자 크기 12px 배수) (`:1-10`) | — |
| `screen.css` (151) | `#screen-layer` 스타일(화면 CSS px, 터치 대상 44 CSS px 이상, 기기 안전 영역은 `--ss-safe-*` 로만) (`:1-8`) | — |
| `hubTouch.css` (204) | 터치 표시 모드의 찻집·대화·결과 배치. 모든 규칙이 `#app[data-input="touch"]` 아래에서만 걸린다 (`:1-15`) | — |
| `touchControls.css` (110) | 터치 조작부 스타일(표시 전용). `TouchControlsView` 가 import 되지 않아 빌드 CSS 에 들어가지 않는다 [실행] (`:1-9`) | — |

### 2.4 tests 파일별 한 줄 (53개)

- 모두 `tests/` 아래 `*.test.ts` 다. 괄호는 줄 수, 끝의 근거는 머리말 또는 `describe` 줄이다.

| 파일 (줄 수) | 무엇을 검사하나 |
|---|---|
| `assets.environmentPalette.test.ts` (308) | 던전 타일·문·허브 텍스처와 배경 구조물 색이 캐릭터 `palette` 에서 파생되는지 (`:1-3`) |
| `assets.vfxNames.test.ts` (207) | 데이터의 vfx 이름이 렌더러 목록에 있는지, 오타가 부팅 경고 한 줄과 기본 연출로 처리되는지 (`:1-3`) |
| `contracts.imports.test.ts` (155) | src 가 `testSupport` 를 참조하지 않는지, 확인할 수 없는 동적 import 가 없는지, src 코드가 모두 `.ts` 인지 (`:1-17`) |
| `contracts.test.ts` (100) | 기초 계약: `time` 구간 규칙, `geometry`, `Rng`(mulberry32), `layout` (`describe` `:20`, `:37`, `:76`, `:94`) |
| `data.dialogue.test.ts` (204) | `DialogueManager` 의 `cycleMatching`, 조건 매칭, `pickHubArrival`, 허브 라인 순환 (`describe` `:39`~`:197`) |
| `data.economy.test.ts` (732) | `Economy` 의 통화, 비용, 구매, 귀환 정산, 화면 구매 조건 대조 (`describe` `:103`~`:513`) |
| `data.keys.test.ts` (192) | `meta.rules.defaultKeys` 에 쓸 수 있는 키 코드와 허브 보조 키 가림 (`:1-3`) |
| `data.lootSlots.test.ts` (514) | 바닥 무기 자리 규칙과 `lootSlots.ts` 의 모듈 형태 (`:1-3`, `:103-129`) |
| `data.reservedIds.test.ts` (307) | 정의 id 의 예약 이름 거부(`UNSAFE_KEYS` ∪ `Object.prototype` 이름) (`:1-3`) |
| `data.roomCount.test.ts` (279) | `dungeon.normalCountOptions` 가 0..`MAX_NORMAL_ROOMS` 정수인지 (`:1-3`) |
| `data.safeIntegers.test.ts` (326) | 저장·정산 수량이 0 이상 안전 정수인지 (`:1-3`) |
| `data.save.readFailure.test.ts` (3010) | 저장소 읽기가 실패할 때 원본을 보호하는지(쓰기 보류, 복구). 실제 `localStorage` 는 쓰지 않는다 (`:1-3`) |
| `data.save.sync.test.ts` (425) | 여러 탭 동기화, `transact` 읽기-수정-쓰기, 손상된 원본 백업 (`:1-3`) |
| `data.save.test.ts` (503) | `SaveManager` 의 저장 키·기본값, 불러오기, 손상 복구, 저장 실패, 값 검증, `MemoryStorage` (`describe` `:30`~`:493`) |
| `data.session.persist.test.ts` (280) | 귀환 정산 대기 결과(`hub.pendingReturn`)가 영속되고 한 번만 정산되는지 (`:1-2`) |
| `data.session.test.ts` (249) | `GameSession` 의 선택·지킴이, 출격, 귀환 정산, 초기화 (`describe` `:43`~`:215`) |
| `data.supportedValues.test.ts` (212) | 0 또는 1 만 지원하는 규칙 값에서 0 이 실제로 '효과 없음'인지 (`:1-3`) |
| `data.textureKeyRules.test.ts` (94) | 텍스처 키 충돌 검사의 일반성(`vi.mock` 으로 키 규칙을 바꿔 끼움) (`:1-3`) |
| `data.textureKeys.test.ts` (405) | 데이터 id 로 만든 텍스처 키의 충돌 거부와 `DataManager` ↔ `AssetManifest` 의존 방향 (`:1-3`, `:335-405`) |
| `data.upgradeCopies.test.ts` (139) | 강화 적용 사본 검사와 설명용 사본 `weapons[].fireRate` (`:1-3`) |
| `data.upgrades.test.ts` (181) | `UpgradeApplier` 의 `resolvePath`, `clampUpgradeLevel`, `applyUpgrades`, `buildRunData` (`describe` `:19`~`:168`) |
| `data.validation.test.ts` (870) | `validateGameData` 와 `DataManager` 전반(규칙, 캐릭터, 던전, 허브, 지원 값) (`describe` `:32`~`:510`) |
| `integration.runFlow.test.ts` (208) | 허브 → 출격 → 던전 시뮬레이션 → 귀환 → 다시 출격 통합 흐름 (`:1-3`) |
| `render.portraitFit.test.ts` (206) | LD 포트레이트의 기기 픽셀 정수 배율 맞춤 (`:1-3`) |
| `render.renderMath.test.ts` (408) | `renderMath` 의 방 가장자리 배치, 문 힌트, 플래시 우선순위, 정수 픽셀 배율 (`:1-3`) |
| `scene.dungeonHudCss.test.ts` (113) | 던전 HUD CSS 규칙을 `ui.css` 원문으로 검사 (`:1-3`) |
| `scene.dungeonRunEnd.test.ts` (684) | `runEnded` 시점에 런 결과가 한 번 기록되는지(결과 화면 새로고침 포함) (`:1-3`) |
| `scene.dungeonViewModel.test.ts` (398) | `dungeonViewModel` 의 키 안내, HUD, 컷인·결과, 확인 키, 토스트 (`describe` `:38`~`:307`) |
| `scene.hubArrival.test.ts` (294) | 허브 입장, 귀환 대사 문맥, 저장 상태 알림 (`:1-3`) |
| `scene.hubKeys.test.ts` (784) | 허브 키 배치·해석과 확정 키 입력 가드 (`:1-3`) |
| `scene.hubShopTerms.test.ts` (1290) | 강화 상점에서 화면에 보인 구매 조건과 구매 순간의 최신 조건을 대조하는지 (`:1-3`) |
| `scene.hubViewModel.test.ts` (398) | `hubViewModel` 의 첫 방문, 선택, 상점, 화자, 구매 입력 (`describe` `:65`~`:274`) |
| `sim.autopilot.test.ts` (247) | `autopilot.ts` 의 import 경계(허용 모듈 3개, 금지 문자열)와 루팅 대응 (`:1-3`, `:30-40`) |
| `sim.autopilotLimits.test.ts` (472) | 자동 조종의 '알려진 한계' 재현 (`:1-3`) |
| `sim.boss.test.ts` (250) | 보스 `unseul` 패턴 (`describe` `:57`) |
| `sim.defense.test.ts` (229) | 방어막 회복 타이밍, 피격 무적, 피해 분배, 강화 반영 (`describe` `:39`~`:152`) |
| `sim.enemy.test.ts` (484) | 일반 적 AI 와 적 정의 수치 (`describe` `:40`, `:264`) |
| `sim.plan.test.ts` (167) | 결정론(같은 시드 + 같은 입력 → 같은 상태), 던전 계획, 생성자 초기 상태 (`describe` `:24`~`:147`) |
| `sim.player.test.ts` (442) | 근접·원거리 기본 공격, 루팅·MP, 자동 조준 우선순위, 자원 동결, 탄 지우기 (`describe` `:45`~`:324`) |
| `sim.room.test.ts` (494) | 방 정리, 일시 상태 취소, 상호작용 거리, 루팅 분포, RNG 소비 순서, 런 종료 (`describe` `:56`~`:437`) |
| `sim.skill.test.ts` (223) | 소하 `petal_step`(dash), 연하 `watercolor_garden`(targetPulse) (`describe` `:34`, `:156`) |
| `sim.tickOrder.test.ts` (152) | `meta.rules.tickOrder` 가 실제 단계 실행 순서를 정하는지 (`:1-3`) |
| `systems.hubKeys.test.ts` (167) | `systems/hubKeys` 의 모듈 분리(게임 데이터 타입만 import)와 `findHubKeyGaps` (`:1-3`, `:47-54`) |
| `systems.inputManager.test.ts` (716) | `InputManager` 의 DOM 접착(키·실제 마우스·터치 → `InputSnapshot`)을 가짜 이벤트 대상으로 검사 (`:1-3`) |
| `systems.inputMerge.test.ts` (152) | `mergeInputs` 병합 규칙(홀드 논리합, 누름 래치, 이동 입력원 선택) (`:1-3`) |
| `systems.inputMode.test.ts` (213) | `InputMode` 순수 함수의 모드 전이와 `DISPLAY_SETTLE_MS` 정착 (`:1-2`) |
| `systems.keyLabel.test.ts` (456) | `keyLabel` 과 그 라벨을 쓰는 곳의 불변식 (`:1-3`) |
| `systems.pauseState.test.ts` (165) | `pauseState` 의 사유, 시작 여부, 재개 대기 전이 (`:1-2`) |
| `systems.screenLayer.test.ts` (74) | `src/ui/ScreenLayer.ts` 의 순수 부분(안전 영역 길이 해석, 측정값 정리·비교). 접두사는 `systems` 지만 대상은 `ui` 파일 (`:1-2`) |
| `systems.touchInput.test.ts` (363) | `TouchInputState` 의 역할 고정과 멀티터치 (`:1-3`) |
| `systems.touchLayout.test.ts` (239) | `computeTouchLayout` 배치(대상 뷰포트 5종, 비대칭 inset) (`:1-3`) |
| `systems.touchStick.test.ts` (238) | 플로팅 스틱 계산(원점, 히스테리시스, 길이 1 방향 벡터) (`:1-3`) |
| `ui.hubTouchCss.test.ts` (167) | `hubTouch.css` 원문 검사. 모든 선택자가 `#app[data-input="touch"] ` 로 시작하고 `@media` 같은 규칙이 없어야 한다(`:61-63`). `ui.css` 에 `data-input` 이 없어야 한다(`:67-69`) (`:1-3`) |

### 2.5 부팅 순서 (`src/main.ts` 의 `boot()`, `:96-140`)

| # | 호출 | 하는 일 | 근거 |
|---|---|---|---|
| 1 | `DataManager.get()` | 번들 JSON 을 검증·복사·동결한 싱글턴을 만든다. 실패하면 `showFatalError(FATAL_TEXT.dataTitle, …)` 로 DOM 오류 화면을 그리고 `return` 한다(Phaser 를 만들지 않음) | `src/main.ts:99-110`, `src/systems/DataManager.ts:2318-2332` |
| 2 | 제목·언어 | `document.title` = `meta.title — meta.titleEn`, `document.documentElement.lang` = `data.meta.locale.split('-')[0] ?? data.meta.locale`(하이픈 앞 언어 부분만 쓴다. 동봉 데이터 `"locale": "ko-KR"`(`src/data/sunshower_mvp.json:7`) → `ko`) | `src/main.ts:113-114` |
| 3 | `computeLayout(rules)` | 1280×720 설계 크기와 월드 영역 (160, 72) 960×576 | `src/main.ts:116`, `src/config/layout.ts:36-47` |
| 4 | `new Phaser.Game({...})` | `type: Phaser.AUTO`, `parent: 'game-container'`, `pixelArt: meta.art.pixelFilter === 'nearest'`, `roundPixels: true`, `input: { keyboard: false }`(키는 DOM 으로 직접 받음), `disableContextMenu: true`, `scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH }`, `scene: [BootScene, HubScene, DungeonScene]` | `src/main.ts:117-134` |
| 5 | `UIRoot.init(game, layout)` | `#ui-layer` 를 캔버스 위치·크기에 맞추는 DOM UI 루트 | `src/main.ts:136` |
| 6 | `DebugBridge.install(game)` | 조건부로 `window.__SUNSHOWER__` 노출(1.5절) | `src/main.ts:137` |
| 7 | `installSaveFlushOnLeave()` | `pagehide`, `visibilitychange`(hidden) 때 `GameSession.get().save.flush()` | `src/main.ts:138`, `:256-268` |
| 8 | `installScreenFoundation(game, rules)` | try/catch 로 감싼 화면·입력 기반 설치: `ScreenLayer.init` → `InputMode.install` → `PauseController.install` → `installGestureGuard` → `installAudioUnlock` → `installScaleRefit`. 실패하면 `console.error('[main] 화면·입력 기반 설치 실패 (키보드·마우스 플레이는 계속된다)', …)` 만 남긴다 | `src/main.ts:139`, `:146-159` (설치 `:150-155`, 실패 로그 `:157`) |
| 9 | 최상위 try/catch | 1~8 에서 예외가 나면 `showFatalError(FATAL_TEXT.bootTitle, stack)` | `src/main.ts:270-275` |

- `GameSession`·`SaveManager` 는 `boot()` 가 만들지 않는다. 첫 `GameSession.get()` 때 만들어진다(`src/systems/GameSession.ts:99-110`). 디버그가 켜져 있으면 6단계의 `DebugBridge` 가 먼저 만들고(`src/systems/DebugBridge.ts:224`), 꺼져 있으면 보통 `HubScene.create` 가 만든다(`src/scenes/HubScene.ts:183`).
- `installScaleRefit`(`src/main.ts:212-249`)는 회전 때 캔버스가 옛 크기로 남는 Phaser 경합을 보정한다. `scale.getParentBounds()` → `scale.refresh()` → `UIRoot.tryGet()?.syncToCanvas()` 를 바로 한 번, 다음 rAF 에 한 번 더 한다(`:219-232`). 계기는 `resize`·`orientationchange`·`visualViewport` resize·`screen.orientation` change(`:234-237`)와 `screenLayer.onChange`(`:239`)다.

### 2.6 Phaser 씬 전환 흐름 (실제 구현)

- `Phaser.Scene` 을 상속한 클래스는 셋뿐이다(`src/scenes/BootScene.ts:34`, `src/scenes/HubScene.ts:130`, `src/scenes/DungeonScene.ts:84`). 타이틀·프리로드 전용 씬, 병렬 씬(`scene.launch`)은 없다.
- 대화창·결과 화면·컷인·토스트·HUD 는 씬이 아니라 씬이 만드는 DOM 오버레이다.

```
main.ts boot() ── new Phaser.Game({ scene: [BootScene, HubScene, DungeonScene] })

BootScene ──start(Hub)──▶ HubScene ──start(Dungeon, { launch })──▶ DungeonScene
 preload: AssetLoader.queue()   ▲   ↺ restart() (허브 [저장 초기화])          │
 create : finalize()            │                                             │
          registry 'assetReport'└────────────── start(Hub) ──────────────────┘
                                   (결과 확인 뒤. 런 결과는 씬 데이터가 아니라 저장의 hub.pendingReturn 으로 넘긴다)

DOM 오버레이 (#ui-layer, 설계 좌표)
  HubScene     → UIRoot.createScreen('hub')     : HubView(초상화 두 열·카드·상점·출격), DialogueBox, Toasts
  DungeonScene → UIRoot.createScreen('dungeon') : HudView, Toasts, SkillCutIn, ResultOverlay
화면 좌표 레이어 (#screen-layer, 씬과 무관)
  PauseController → PauseOverlay ('pause' 화면: 일시정지·회전 안내)
```

| 출발 → 도착 | 호출 | 언제 | 넘기는 데이터 | 근거 |
|---|---|---|---|---|
| Boot → Hub | `this.scene.start(SceneKeys.Hub)` | `create()` 에서 `assetLoader.finalize()` 와 `this.registry.set(ASSET_REPORT_REGISTRY_KEY, report)` 직후 | 없음 | `src/scenes/BootScene.ts:57-66` |
| Hub → Dungeon | `this.scene.start(SceneKeys.Dungeon, { launch } satisfies DungeonSceneData)` | 출격 요청 → 출격 전 대사 → 카메라 페이드 `FADE_OUT_COMPLETE` → `session.startRun()` 성공 | `DungeonSceneData { launch: RunLaunchInfo }` | `src/scenes/HubScene.ts:343-367` (`:366`), `src/scenes/sceneData.ts:14-16` |
| Hub → Hub | `this.scene.restart()` | 허브 [저장 초기화] → `session.resetSave()` 직후 | 없음 | `src/scenes/HubScene.ts:369-373` |
| Dungeon → Hub | `this.scene.start(SceneKeys.Hub)` | 결과 화면 확인 뒤(세대·단계가 바뀌지 않았을 때) | 없음. 런 결과는 `hub.pendingReturn` | `src/scenes/DungeonScene.ts:315-331` (`:330`) |
| Dungeon → Hub (방어) | 같은 호출 | `init(data)` 에서 `isDungeonSceneData(data)` 가 거짓이면 `create()` 첫머리에서 | 없음 | `src/scenes/DungeonScene.ts:113-123` |
| (디버그) → Dungeon | `host.scene.start(SceneKeys.Dungeon, data)` | `__SUNSHOWER__.quickStart()` | `DungeonSceneData` | `src/systems/DebugBridge.ts:200-217` |
| (디버그) → Hub | `host?.scene.start(SceneKeys.Hub)` | `__SUNSHOWER__.resetSave()` | 없음 | `src/systems/DebugBridge.ts:256-265` |

- `RunLaunchInfo` 는 `{ characterId, keeperId, seed, runData }` 다(`src/systems/GameSession.ts:48-54`).
- 귀환 흐름: `runEnded` → `beginEnding`(`controls.reset()`, `controls.setEnabled(false)`, `recordRunEnd` → `GameSession.finishRun` 이 `hub.pendingReturn` 을 즉시 기록) → `RESULT_DELAY_MS` 1000ms 뒤 `showResult` → 확인 → `start(Hub)` → 허브 입장에서 `consumePendingReturn()` 이 지갑 증가와 `pendingReturn: null` 을 한 번의 쓰기로 처리한다(`src/scenes/DungeonScene.ts:71`, `:282-298`, `:315-331`; `src/systems/GameSession.ts:287-294`, `:312-318`).
- 단계 값: `HubPhase = 'arriving' | 'idle' | 'dialogue' | 'departing' | 'leaving'`(`src/scenes/HubScene.ts:102`, 허브 화면 요소의 `data-phase` 로 노출 `:192`), `DungeonPhase = 'running' | 'ending' | 'result' | 'leaving'`(`src/scenes/DungeonScene.ts:82`).
- 정리: 두 씬 모두 `SHUTDOWN`·`DESTROY` 에 정리 함수를 `once` 로 건다(`src/scenes/HubScene.ts:215-216`, `src/scenes/DungeonScene.ts:129-130`). 지연 콜백·`await` 뒤에는 세대(`generation`) 값으로 같은 씬 인스턴스인지 확인한다.
- 일시정지와 씬: `PauseController` 는 `game.pause()` 를 쓰지 않고 상태가 RUNNING 인 씬만 `scene.sys.pause()` 한다(`src/systems/PauseController.ts:257-262`). 씬 코드에는 Phaser `PAUSE`/`RESUME` 이벤트 처리가 없다.

### 2.7 전역 상태·이벤트 버스·입력·저장

#### 2.7.1 싱글턴과 전역 상태

| 이름 | 만드는 곳 | 꺼내는 방법 | 가진 상태 | 근거 |
|---|---|---|---|---|
| `DataManager` | 첫 `DataManager.get()` (`src/main.ts:99`) | `get()` | 검증·동결된 `GameData` | `src/systems/DataManager.ts:2314-2332` |
| `GameSession` | 첫 `GameSession.get()` | `get()` | `save: SaveManager`, `dialogue: DialogueManager`, 비공개 `selectedId`·`launched`(메모리) | `src/systems/GameSession.ts:95-130` |
| `SaveManager` | `GameSession` 생성 때 `new SaveManager({ saveDefault, storageKey: saveKeyFor(data.meta.id) })` | `GameSession.get().save` | 동결 스냅샷 `data`, 읽기·쓰기 상태 | `src/systems/GameSession.ts:103-106` |
| `UIRoot` | `src/main.ts:136` | `get()` / `tryGet()` | `#ui-layer` 화면 컨테이너와 배율 | `src/ui/UIRoot.ts:38-57` |
| `DebugBridge` | 모듈 상수, 설치 `src/main.ts:137` | 모듈 import | `enabled`, 활성 런, autopilot, speed | `src/systems/DebugBridge.ts:272` |
| `ScreenLayer` | `src/main.ts:150` | `init()` / `get()` / `tryGet()` | 뷰포트·기기 안전 영역 측정값 | `src/ui/ScreenLayer.ts:92-110` |
| `InputMode` | `src/main.ts:151` | `install()` / `tryGet()` (`get()` 없음) | 입력 종류(keys/touch), `#app[data-input]` | `src/systems/InputMode.ts:134-147` |
| `PauseController` | `src/main.ts:152` | `install()` / `tryGet()` (`get()` 없음) | 정지 사유·단계, 멈춘 씬 키 | `src/systems/PauseController.ts:51-64` |

- `ScreenLayer`·`InputMode`·`PauseController` 를 꺼내 쓰는 곳은 `src/main.ts:150-152` 의 설치 호출뿐이다. 씬·UI 코드에는 호출이 없다.
- Phaser 레지스트리: 키 `ASSET_REPORT_REGISTRY_KEY = 'assetReport'`(`src/systems/AssetLoader.ts:28`)에 `BootScene` 이 `AssetReport { loaded, placeholders, failed }` 를 넣는다(`src/scenes/BootScene.ts:64`). **src 에서 레지스트리를 읽는 곳은 없다.**
- 페이지 세션 동안 남는 정적 상태: `HubScene.saveNoticeLog`(저장 경고·복구 안내를 세션당 한 번만 띄우는 기록, `src/scenes/HubScene.ts:132`).

#### 2.7.2 이벤트 버스

- **별도의 이벤트 버스 모듈은 없다.** 이름 있는 커스텀 이벤트는 하나뿐이고 Phaser `game.events` 로 보낸다. src 전체에서 `.emit(` 은 `src/systems/DebugBridge.ts:220` 한 곳이다. DOM `CustomEvent`·`dispatchEvent` 는 없다.

| 코드 표기 | 실제 이름 | 보내는 곳 | 받는 곳 |
|---|---|---|---|
| `DEBUG_EVENTS.saveChanged` | `'sunshower-debug:saveChanged'` | `DebugBridge` 의 `grantCurrency`·`resetSave` (`src/systems/DebugBridge.ts:24-27`, `:219-221`) | `HubScene` 이 구독해 `refresh()` (`src/scenes/HubScene.ts:217`, 해제 `:561`) |

나머지 연결은 객체별 콜백 구독(반환값이 해제 함수)이다.

| 제공자 | 구독 함수 | 알리는 때 | 구독하는 곳 |
|---|---|---|---|
| `SaveManager` | `onExternalChange(listener)` | 저장소 원본을 다시 읽었을 때(다른 탭 변경·읽기 복구) | `HubScene` → `refresh()` (`src/scenes/HubScene.ts:220`; `src/systems/SaveManager.ts:894-901`) |
| `ScreenLayer` | `onChange` / `onSettled` | 뷰포트·기기 안전 영역 변화 / 변화 뒤 두 프레임 | `src/main.ts:239`, `src/systems/PauseController.ts:135`, `:140` |
| `InputMode` | `onDisplayChange` / `onTouchCentricChange` | 표시 입력 종류 변화 / `(pointer: coarse)` 변화 | `src/systems/PauseController.ts:141-142` |
| `UIRoot` | `onLayerChange` | 레이어 배율·위치·devicePixelRatio 변화 | `src/ui/PortraitFrame.ts:232` |
| `PauseController` | `onChange` | 정지 단계 변화 | 구독하는 곳 없음 (`src/systems/PauseController.ts:165`) |

페이지 수명 DOM 이벤트: `pagehide`(저장 flush `src/main.ts:264` / 정지 판단 `src/systems/PauseController.ts:130`), `visibilitychange`(flush `src/main.ts:265-267` / 정지 `src/systems/PauseController.ts:132` / `InputManager.reset()`), `storage`(다른 탭 저장 변경, `src/systems/SaveManager.ts:662`), window `blur`(`InputManager.reset()`).

#### 2.7.3 입력 처리

- Phaser 키보드는 꺼져 있다(`src/main.ts:126`). 키 입력은 모두 DOM `KeyboardEvent.code` 로 받는다. 데이터 키: move `[KeyW, KeyA, KeyS, KeyD]`, attack `KeyJ`, skill `KeyK`, interact `KeyE`(`src/data/sunshower_mvp.json:55-65`).
- keydown 리스너 순서(같은 대상·단계는 등록 순):

| 순서 | 단계 | 리스너 | 하는 일 | 근거 |
|---|---|---|---|---|
| 1 | window capture (passive) | `InputMode` | 입력 종류만 관찰 | `src/systems/InputMode.ts:230-233` |
| 2 | window capture | `PauseController.onKeyDown` | 정지 중이면 `stopImmediatePropagation`, 재개 키만 처리 | `src/systems/PauseController.ts:107-118` |
| 3 | window capture (passive) | `AudioUnlock` | 제스처 관찰 | `src/systems/AudioUnlock.ts:31`, `:66` |
| 4 | window capture | `DialogueBox.onKeyDown` (`play()` 동안) | 대화 진행·건너뛰기 후 전파 중단 | `src/ui/DialogueBox.ts:83`, `:172`, `:288` |
| 5 | window capture | `ResultOverlay.onKeyDown` (`show()` 동안) | 결과 확인, 입력 가드 400ms | `src/ui/ResultOverlay.ts:26`, `:94` |
| 6 | window bubble | `HubScene.onKeyDown` | 허브 키 처리 | `src/scenes/HubScene.ts:219` |
| 7 | window bubble | `InputManager.onKeyDown` / `onKeyUp` | 던전 키 상태와 누름 래치 | `src/systems/InputManager.ts:243-264`, `:359` |

던전 입력 데이터 흐름:

```
window keydown/keyup (버블) ─▶ InputManager 눌린 키·누름 래치          (src/systems/InputManager.ts:243-264)
캔버스 pointerdown (실제 마우스 왼쪽 단추만) ─▶ 마우스 공격 상태       (src/systems/InputManager.ts:267-271)
터치 ─▶ touchSurface 옵션이 있을 때만 리스너를 단다                     (src/systems/InputManager.ts:365-368, :376-379)
        ※ DungeonScene 은 touchSurface 없이 만든다 → 던전 터치 미연결   (src/scenes/DungeonScene.ts:161)
DungeonScene.update(delta) → advanceSimulation                         (src/scenes/DungeonScene.ts:164-204)
  delta 를 0..100ms 로 자른 뒤 × DebugBridge.speed 로 누산, stepMs = 1000 / tickHz(60)
  프레임당 최대 MAX_STEPS_PER_FRAME(5) × speed 스텝, 스텝마다:
    controls.sample() → mergeInputs(keys, mouse, touch) = InputSnapshot   (:193, src/systems/InputManager.ts:393-417)
    DebugBridge.autopilot ? autopilotInput(sim) : 위 입력                  (:194-195)
    sim.step(input) → SimEvent[]                                           (:196, src/sim/RunSimulation.ts:311-321)
  상한에 걸려 남은 누산은 버린다                                           (:203)
```

- `InputSnapshot` 필드: `moveX`, `moveY`, `attackHeld`, `attackPressed`, `skillPressed`, `skillHeld`, `interactPressed`(`src/sim/simTypes.ts:29-42`).
- `event.repeat` 는 새 누름이 아니고 이미 눌린 키의 유지에만 쓴다(`src/systems/InputManager.ts:250-252`). window `blur`·문서 숨김·`setEnabled(false)` 는 `reset()` 한다(`:451-456`).
- 허브는 별도 키 배치(`buildHubKeyMap`, `src/systems/hubKeys.ts:114`)와 입력 가드 `HUB_INPUT_GUARD`(`settleMs` 700, `departQuietMs` 400, `buyChangedQuietMs` 400, `src/scenes/hubViewModel.ts:464-487`)를 쓴다.
- `InputMode` 는 `#app[data-input]`(`touch`/`keys`)만 공개한다(`src/systems/InputMode.ts:228`). 이 값을 쓰는 곳은 CSS `#app[data-input="touch"]`(`src/ui/hubTouch.css`) 뿐이다.

#### 2.7.4 저장과 전체 데이터 흐름

```
src/data/sunshower_mvp.json ──(번들 import)──▶ DataManager.get(): 검증 → structuredClone → deepFreeze
   │
   ├─ BootScene: new AssetLoader(scene, data) → buildAssetManifest(data) → Phaser 텍스처(sd.*, portrait.* …)
   │                                                                   → registry 'assetReport' (읽는 곳 없음)
   ▼
GameSession.get()  (첫 호출 때 생성)
   ├─ save: SaveManager ── transact / flush ──▶ localStorage['sunshower_mvp.save.v1']  (+ '.backup')
   ├─ dialogue: DialogueManager (커서는 저장의 hub.dialogueCursors / hub.hubLineCursors)
   └─ selectedId, launched (메모리만)
HubScene ── session.startRun() → { launch } ──▶ DungeonScene ── RunSimulation(seed, runData)
DungeonScene ── runEnded → GameSession.finishRun() → hub.pendingReturn 기록 → start(Hub)
HubScene 입장 ── consumePendingReturn() → 지갑 증가 + pendingReturn: null (한 번의 쓰기)
페이지 떠남 ── main.ts installSaveFlushOnLeave → save.flush() (기록하지 못한 변경만)
```

- src 에서 `localStorage` 에 손대는 곳은 `SaveManager` 뿐이다. `sessionStorage`·IndexedDB·쿠키는 쓰지 않는다. 저장 키·형식·하위 호환·정책은 3.7~3.10절에 있다.

---

## 3. 데이터 및 세이브 규약

### 3.1 JSON 최상위 키 (`src/data/sunshower_mvp.json`, 1193줄)

- 루트 타입은 `GameData`(`src/types/gameData.ts:31-41`), 루트 스키마는 `gameDataSchema`(`src/systems/DataManager.ts:1672-1682`)다. 최상위 키는 9개이고 루트에도 모르는 키를 허용하지 않는다(3.4절).
- `gameData.ts` 는 스스로를 "sunshower_mvp.json 스키마와 1:1 로 대응하는 엄격한 TypeScript 타입"이라고 소개한다(`src/types/gameData.ts:1-9`).

| 최상위 키 | JSON 줄 | 형태·개수 | TS 타입 (`gameData.ts`) | 스키마 (`DataManager.ts`) |
|---|---|---|---|---|
| `meta` | 2-173 | 객체 (`id`, `version`, `title`, `titleEn`, `locale`, `units`, `art`, `rules`) | `Meta` 47-56 | `metaSchema` 944 |
| `hub` | 174-237 | 객체, 키 15개 | `Hub` 222-238 | `hubSchema` 1012-1043 |
| `characters` | 238-400 | 배열 2개: `soha` 239-319, `yeonha` 320-399 | `CharacterDef` 298-313 | `characterSchema` 1140-1155 |
| `weapons` | 401-602 | 배열 8개 (근접 4, 원거리 4) | `WeaponDef` 451 | `weaponSchema` 1212 |
| `enemies` | 603-704 | 배열 4개 | `EnemyDef` 495-510 | `enemySchema` 1291-1314 |
| `boss` | 705-816 | 객체 1개 (`id` `unseul`) | `BossDef` 591-608 | `bossSchema` 1427 |
| `dungeon` | 817-995 | 객체, 키 26개 (`id` `mirror_labyrinth`) | `DungeonDef` 660-687 | `dungeonSchema` 1562-1621 |
| `upgrades` | 996-1042 | 배열 3개 (`dew_tea`, `mirror_polish`, `hydrangea_tea`) | `UpgradeDef` 693-704 | `upgradeSchema` 1627-1647 |
| `dialogues` | 1043-1192 | 객체, 카테고리 4개 | `Dialogues` 729 | `dialoguesSchema` 1665-1670 |

아트와 관련된 하위 키:

- `meta.art`(21-31): `sdFramePx` [32, 32](22-25), `ldPortraitPx` [192, 256](26-29), `pixelFilter` "nearest"(30). 스키마는 `sdFramePx` 를 정수 ≥1 로(`src/systems/DataManager.ts:659`), `ldPortraitPx` 를 3:4 비율로 강제한다(`:664-668`, 문구 'LD 포트레이트는 3:4 비율이어야 합니다').
- `meta.rules`(32-172): `tickHz` 60(33), `tickOrder` 7단계(36-44), `roomSizePx` [480, 288](45-48), `tilePx` 16(49), `playerRadiusPx` 8(53), `defaultKeys`(55-65), `damage.hitInvulnerableMs` 650(125).
- `characters[]` 의 키 14개: `id`, `name`, `nameEn`, `title`, `role`, `style`, `keywords`, `palette`{hair, outfit, dark, accent}, `appearance`{sd, ld}(자유 문장), `stats`, `startingWeaponId`, `skill`, `mascot`, `hubLines`(문자열 3개).
  - 이미지 경로·아트 파일·표정 필드는 없다. `appearance` 문장은 플레이스홀더 그림의 생김새 키워드로만 쓰인다(`src/systems/placeholderArt.ts:819-831`).
  - 마스코트: 소하 `boseul`(`src/data/sunshower_mvp.json:300`), 연하 `goldfish`(`:380`).

### 3.2 참조 관계

참조 필드는 `nonEmptyText()` 로만 받고, 대상이 존재하는지는 `DataManager` 의 교차 검사가 본다.

| 참조 (JSON 줄) | 가리키는 대상 | 코드가 따라가는 곳 | 부팅 검증 (`src/systems/DataManager.ts`) |
|---|---|---|---|
| `hub.selectableIds[]` (181-184) | `characters[].id` | 허브 열 순서 `src/scenes/hubViewModel.ts:119-127`, 기본 선택 `src/systems/GameSession.ts:151-172`, 허브 SD `src/render/HubBackdrop.ts:976`, 화자 강조 `src/scenes/hubViewModel.ts:335-337` | 존재 1755-1759, 정확히 2명 1019-1034 |
| `characters[].startingWeaponId` (268, 349) | `weapons[].id` | `src/sim/RunSimulation.ts:99`, `:148`, 플레이스홀더 소품 `src/systems/placeholderArt.ts:825-829` | 1716-1734 |
| `dungeon.normalRosters[][]` (880-903) | `enemies[].id` | `src/sim/DungeonPlanner.ts:50-56`, `src/sim/rooms.ts:39-40` | 1838-1844 |
| `dungeon.loot.*Pool[].id` (948-987) | `weapons[].id` | `src/sim/rooms.ts:113-121` (런타임에 모르는 id 는 조용히 건너뜀 `:117`) | 1846-1854 |
| `dungeon.bossId` (920) | `boss.id` (706) | 실행 코드는 읽지 않는다(런은 `data.boss` 를 바로 씀, `src/sim/rooms.ts:69`) | 1832-1836 |
| `boss.cycle[]` (718-722) | `boss.patterns[].id` | `src/sim/bossAI.ts:45-56` | 1884-1891 |
| `upgrades[].target` (1000, 1016, 1032) | 데이터 경로 문자열(`*` = 배열 와일드카드) | `src/systems/UpgradeApplier.ts:55`, `:149-184` | 1893-1908, 적용 사본 재검사 2244-2268 |
| `hub.economy.saveDefault` 의 키 (230-235) | {통화 id} ∪ {`upgrades[].id`} | 저장 `economy` 레코드의 키 (3.8절) | 1761-1798, 1805-1823 |
| `dialogues.*[].when.characterId` / `lines[].speakerId` | `characters[].id` | `src/systems/DialogueManager.ts:160-187`, 화자 정보 `src/scenes/hubViewModel.ts:324-332` | 1910-1926 |
| `dialogues.*[].when.outcome` | `'clear'` \| `'defeat'` | `src/systems/DialogueManager.ts:156-177` | 리터럴 검사 959 |
| `meta.id` (3) | 저장 키 `sunshower_mvp.save.v1` | `src/systems/GameSession.ts:105`, `src/systems/SaveManager.ts:153-156` | 정의 id 규칙 |
| 정의 id(캐릭터·마스코트·적·보스·무기) | 텍스처 키 `sd.<id>`·`portrait.<id>` 등 (5.1·5.2절) | `src/systems/textureKeys.ts:19-59` | 키 충돌 `checkTextureKeys` 2201-2227 |

- 대사 화자는 `characters[].id` 만 된다. '지킴이' 같은 역할 이름은 화자 id 가 아니다. `hubLines` 는 문자열 배열이고 화자는 그 캐릭터로 고정된다(`src/systems/DialogueManager.ts:220`).
- 정의 id 에는 예약 이름 규칙(`UNSAFE_KEYS` ∪ `Object.prototype` 이름)이 붙는다(`src/systems/DataManager.ts:369-371`, `:382-389`).

### 3.3 텍스처 키가 데이터에서 나오는 방식 (요약)

- 키는 데이터 id 앞에 접두사를 그대로 붙인 꼴이다(`src/systems/textureKeys.ts:19-59`). 동봉 데이터의 매니페스트는 46개다(데이터 id 에서 23개, 공용 키 23개) [실행].
- 캐릭터 한 명이 만드는 키: `sd.<id>`(시트 128×32), `portrait.<id>`(192×256 한 장), `mascot.<mascotId>`(16×16 × 2). 표정·변형별 키 규칙은 없다. 자세한 내용은 5.1·5.2절에 있다.

### 3.4 `DataManager` 검증 요점

- 진입: `DataManager.get()`(`src/systems/DataManager.ts:2318-2332`) → 생성자가 `validateGameData`(`:2275-2288`)를 부르고, 문제가 1건이라도 있으면 `DataError(formatDataProblems(problems), problems)` 를 던진다. 통과하면 `structuredClone` → `deepFreeze`(`:2295-2306`).
- 검사 순서: 구조 `checkStructure`(`:2111-2114`) → 교차 참조 `checkCrossReferences`(`:2088-2108`) → 설명용 사본·텍스처 키 충돌(`:2126-2140`, `:2201-2227`) → 강화 적용 사본 재검사(`:2244-2268`).
- **모르는 키는 무시하지 않고 거부한다.** `obj()` 가 선언되지 않은 키마다 `알 수 없는 키입니다 (허용: …)` 를 보고한다(`src/systems/DataManager.ts:536-543`). `exact: false` 로 예외를 둔 스키마가 없으므로 JSON 의 모든 객체가 해당된다. 키 제한이 없는 `dict()` 는 `hub.economy.saveDefault` 한 곳뿐이고 그 키 집합도 `checkSaveDefaultKeys`(`:1805-1823`)가 묶는다.
- **컴파일 단계도 묶여 있다.** `Shape<T> = { readonly [K in keyof T]-?: Validator<T[K]> }`(`src/systems/DataManager.ts:198`)가 TS 타입의 모든 키에 검사기를 요구한다. 그래서 필드 하나를 더하려면 `src/types/gameData.ts`(타입), `src/systems/DataManager.ts`(스키마), JSON 세 곳이 함께 바뀌어야 한다. 생략 가능 필드는 타입의 `?` 와 스키마의 `optional()`(`:549-552`)로 쓴다. 지금 쓰는 예는 `DialogueCondition`(`src/types/gameData.ts:713-716`) 하나다.
- 저장소를 바꾸지 않고 임시 사본에서 `validateGameData` 를 직접 불러 본 결과(모두 문제 1건):

  | 바꾼 것 | 결과 |
  |---|---|
  | 대사 줄에 `expression` | `dialogues.hubEnter[0:tea_for_two].lines[0].expression: 알 수 없는 키입니다 (허용: speakerId, text)` |
  | `characters[0]` 에 `art` 또는 `ldExpressions` | `characters[0:soha].art: 알 수 없는 키입니다 (허용: id, name, …, hubLines)` |
  | `characters[0].appearance.ldExpressions` | 허용 목록 `sd, ld` |
  | `meta.art` 에 키 추가 | 허용 목록 `sdFramePx, ldPortraitPx, pixelFilter` |
  | 루트에 `characterArt` | 허용 목록에 최상위 키 9개 |

- 검증이 막지 않는 것: 빈 대사 카테고리, 빈 `hubLines`, 카테고리 사이 같은 대사 id, `selectableIds` 밖 세 번째 캐릭터, `appearance` 문장 내용. vfx 이름은 부팅 검증이 아니라 경고만 낸다(`src/systems/AssetLoader.ts:100`).
- 실패하면 `src/main.ts` 의 `boot()` 가 '게임 데이터를 불러오지 못했습니다' 오류 화면을 그리고 Phaser 를 만들지 않는다(`src/main.ts:96-110`). 오류 첫 줄은 `게임 데이터 검증 실패 (N건)`, 배열 원소 경로는 `characters[0:soha]` 꼴이다(`src/systems/DataManager.ts:129-131`, `:150-153`).
- Vite JSON import 는 섹션 안의 `"__proto__"` 키를 검증 전에 지운다(`docs/IMPLEMENTATION_SPEC.md:471`).

### 3.5 대화 데이터 흐름

| 카테고리 (JSON 줄) | id | `when` | 줄 수 | 화자(등장 순) |
|---|---|---|---|---|
| `hubEnter` (1044-1073) | `tea_for_two` / `fox_portrait` | {} / {} | 2 / 2 | soha, yeonha / yeonha, soha |
| `characterSelect` (1074-1111) | `select_soha` / `select_yeonha` | {characterId: soha} / {characterId: yeonha} | 2 / 3 | soha, yeonha / yeonha, soha |
| `beforeDeparture` (1112-1149) | `depart_soha` / `depart_yeonha` | {characterId: soha} / {characterId: yeonha} | 3 / 2 | soha, yeonha / yeonha, soha |
| `return` (1150-1191) | `clear_sunshower` / `defeat_tea` | {outcome: clear} / {outcome: defeat} | 3 / 3 | soha, yeonha / yeonha, soha |

- 대사 한 줄은 `DialogueLine = { speakerId: string; text: string }` 이다(`src/types/gameData.ts:718-721`, 스키마 `src/systems/DataManager.ts:1649`). 동봉 20줄 모두 이 두 키뿐이다. **표정·감정·포즈 필드는 없다.**
- 선택 규칙(`src/systems/DialogueManager.ts`): `cycleMatching` — 카테고리 커서(`hub.dialogueCursors[category]`)부터 순환해 `when` 이 모두 맞는 첫 항목을 고르고 커서를 저장한다(`find` `:189-207`, `pick` `:94-100`). 허브 라인은 `nextHubLine`(`:142-148`)이 캐릭터별 커서(`hub.hubLineCursors[id]`)로 고른다.
- 대사는 허브에서만 쓰인다. `DialogueBox` 를 만드는 곳은 `src/scenes/HubScene.ts:208` 하나다.

```
JSON dialogues ─▶ DataManager(동결) ─▶ DialogueManager.pick / pickHubArrival / nextHubLine
  ─▶ linesOf(entry) (src/systems/DialogueManager.ts:52-54)
  ─▶ HubScene.playDialogue (src/scenes/HubScene.ts:259-281)
       box.play([...lines], { skippable: hub.dialoguePolicy.skipAllowed, onLine })   (:267-271)
  ─▶ DialogueBox.showLine (src/ui/DialogueBox.ts:218-253)
       이름표 = speaker.name, CSS 변수 --speaker = palette.accent, 본문 타자 효과 (초상화 없음)
  ─▶ onLine → HubView.setSpeaker(speakerHighlightId(...))  (src/scenes/HubScene.ts:270)
       → 허브 초상화 두 열의 data-speaking 만 바뀐다 (5.2절)
```

### 3.6 JSON 을 고정하는 테스트

- 테스트 53개 파일 중 JSON 을 import 하는 파일은 43개다. 그중 28개가 `DataManager.get` / `new DataManager` / `validateGameData` 를 거치고, 15개는 검증 없이 `raw as unknown as GameData` 로 쓴다. 나머지 10개는 JSON 을 import 하지 않는다.
- **JSON 해시를 검사하는 코드나 테스트는 없다.** "JSON 을 건드리지 않는다"는 규칙은 자동으로 지켜지지 않는다.
- JSON 만 바꿨을 때 깨지는 테스트 (저장소를 바꾸지 않고 임시 사본에서 확인):

| 바꾼 것 (코드는 그대로) | 실패 파일 / 실패 테스트 | 어디가 깨지나 |
|---|---|---|
| 대사 줄에 `"expression": "smile"` | 28 / 153 | `DataManager` 를 거치는 28개 파일 전부(18개는 모듈 최상단에서 `DataError` 로 파일째 실패) |
| `characters[0]` 에 `"art": {…}` | 28 / 155 | 위와 같은 28개 파일 |
| soha `hubLines` 3 → 4줄 | 1 / 1 | `tests/data.dialogue.test.ts:168-173` |
| `hubEnter` 항목 2 → 3개 | 1 / 3 | `tests/data.dialogue.test.ts:43`, `:53`, `:60` |
| soha `appearance.ld` 문장 변경 | 0 | 플레이스홀더 그림만 달라진다 |
| `meta.art.ldPortraitPx` [384, 512] (3:4 유지) | 0 | — |
| `meta.art.sdFramePx` [64, 64] | 1 / 3 | `tests/render.renderMath.test.ts` 의 상호작용 힌트 자리 묶음(`describe` `:203`, `it` `:228`, `:272`, `:296`) |
| soha `palette.accent` 변경 | 1 / 1 | `tests/assets.environmentPalette.test.ts:209` |

- 값·id 를 코드에 적어 둔 테스트: `tests/data.validation.test.ts`(오류 경로 `[인덱스:id]` 하드코딩 `:95-288`), `tests/data.dialogue.test.ts`, `tests/scene.hubArrival.test.ts:36-44`, `tests/assets.vfxNames.test.ts:91-110`(무기 8개·캐릭터 vfx 순서 고정), `tests/contracts.test.ts:94-99`(1280×720 레이아웃), `tests/data.save.test.ts:32`(`'sunshower_mvp.save.v1'`).

### 3.7 저장 키·백업 키·형식 버전

| 항목 | 값 | 근거 |
|---|---|---|
| 저장소 | `localStorage` (없거나 접근 예외면 메모리 `MemoryStorage`, `canPersist: false`) | `src/systems/SaveManager.ts:326-337` |
| 저장 키 | `sunshower_mvp.save.v1` = `` `${metaId}.save.v${SAVE_FORMAT_VERSION}` `` (`saveKeyFor`) | `src/systems/SaveManager.ts:153-156`, `src/data/sunshower_mvp.json:3` |
| 백업 키 | `sunshower_mvp.save.v1.backup` (`backupKeyFor`, `SAVE_BACKUP_SUFFIX = '.backup'`) | `src/systems/SaveManager.ts:143`, `:158-161` |
| 형식 버전 | `SAVE_FORMAT_VERSION = 1`. 원문의 `version` 필드 값이자 키 접미사 `v1`. 타입 `SaveData.version` 은 리터럴 `1` | `src/systems/SaveManager.ts:140`, `:87-91` |
| 직렬화 | `JSON.stringify(snapshot)` 한 줄. 최상위 키 순서 `version, economy, hub` | `src/systems/SaveManager.ts:1043`, `:293` |
| 마이그레이션 | **없다** (src 에서 `migrat` 검색 0건) | — |

기본 저장 원문 [실행]:

```json
{"version":1,"economy":{"weather_shard":0,"dew_tea":0,"mirror_polish":0,"hydrangea_tea":0},"hub":{"lastKeeperId":null,"lastSelectedId":null,"dialogueCursors":{},"hubLineCursors":{},"pendingReturn":null}}
```

### 3.8 저장 형식 필드 (`SaveData`, 버전 1)

| 경로 | 타입 | 기본값 | 쓰는 곳 | 읽을 때 정리 규칙 (`src/systems/SaveManager.ts`) |
|---|---|---|---|---|
| `version` | 리터럴 `1` | 1 | 모든 쓰기 | `!== 1` 이면 원문 전체를 버리고 기본값(첫 쓰기 직전 백업 대상) `:478-484` |
| `economy.weather_shard` | 0 이상 안전 정수 | 0 | 귀환 정산, 구매 차감 | 없음·음수·비숫자 → 기본값, 소수 → 내림(복구 내역 남음) `:255-260`, `:355-385` |
| `economy.dew_tea` / `mirror_polish` / `hydrangea_tea` | 0 이상 안전 정수 (강화 단계) | 0 | 구매 | 위와 같다. 게임에서 읽을 때 0..maxLevel 로 클램프(`src/systems/Economy.ts:94-98`) |
| `economy.<saveDefault 에 없는 키>` | — | — | — | **복구 내역 없이 버린다** `:355` |
| `hub.lastKeeperId` / `hub.lastSelectedId` | `string \| null` | null | `startRun` / `selectCharacter` | 없음·빈 문자열·비문자열 → null `:389-399` |
| `hub.dialogueCursors` / `hub.hubLineCursors` | `Record<string, number>` | `{}` | `DialogueManager` | 예약 이름 키와 잘못된 값만 지움. 알 수 없는 키는 **남긴다** `:401-427` |
| `hub.pendingReturn` | `SavedRunResult \| null` | null | `finishRun` 기록, `consumePendingReturn`·`startRun`·`finishRun` 이 정산 | **필드가 없으면 복구 내역 없이 null**. 형태가 하나라도 틀리면 결과 전체 null `:429-453` |
| `pendingReturn` 의 6필드 | `outcome`, `characterId`, `keeperId`, `shardsEarned`, `roomsCleared`, `roomsTotal` | — | — | `SavedRunResult` `:65-72` |
| 그 밖의 최상위·`hub` 필드 | — | — | — | **복구 내역 없이 버리고 다음 쓰기에서 사라진다** `:455-467`, `:485-488` |

### 3.9 하위 호환 시 깨지면 안 되는 것

| # | 대상 | 바꾸면 생기는 일 | 근거 | 고정 테스트 |
|---|---|---|---|---|
| 1 | `meta.id` 값 `sunshower_mvp` | 저장 키가 바뀌어 기존 저장을 읽지 못한다(옛 키는 남음) | `src/systems/SaveManager.ts:154-156`, `src/systems/GameSession.ts:105` | `tests/data.save.test.ts:31-34` |
| 2 | `SAVE_FORMAT_VERSION`(=1) | 키 접미사도 바뀐다(`.save.v2`). **옛 `.save.v1` 은 읽지도 백업하지도 않고 그대로 남는다.** 같은 키 안의 '버전 불일치 → 백업 후 기본값' 경로는 이 경우 일어나지 않는다. `SaveData.version: 1` 리터럴 타입도 함께 바꿔야 컴파일된다 | `src/systems/SaveManager.ts:88`, `:140`, `:154-156`, `:478-484` | `tests/data.save.test.ts:31-34`, `:171-178`; `tests/data.save.sync.test.ts:304` |
| 3 | 최상위 필드 `version`·`economy`·`hub` | `version` 이 없거나 다르면 원문 전체를 버린다(덮어쓰기 직전 백업) | `src/systems/SaveManager.ts:470-489` | `tests/data.save.test.ts:171`, `:180`, `:191` |
| 4 | `economy` 키 = 통화 id `weather_shard` + 강화 id 3개 | id 를 바꾸면 옛 값은 복구 내역 없이 버려지고 새 키는 0 이 된다(백업 없음) | `src/systems/SaveManager.ts:349-387`, `src/data/sunshower_mvp.json:230-234` | `tests/data.save.test.ts:180-189`, `tests/data.economy.test.ts:108` |
| 5 | `hub` 5개 필드의 이름과 타입 | 이름이 바뀌면 옛 값을 잃는다 | `src/systems/SaveManager.ts:455-467` | `tests/data.save.test.ts:180-226` |
| 6 | `pendingReturn` 이 없는 버전 1 저장을 복구 내역 없이 null 로 읽는 동작 | 이 필드가 생기기 전 저장과의 호환 장치다 | `src/systems/SaveManager.ts:430-432` | `tests/data.save.test.ts:86-100` |
| 7 | `SavedRunResult` 6필드, `outcome` 값 `'clear'`·`'defeat'`, 캐릭터 id `soha`·`yeonha` | 하나라도 맞지 않으면 정산 대기 보상이 경고만 남기고 지워진다 | `src/systems/SaveManager.ts:65-72`, `:429-453`; `src/systems/GameSession.ts:352-375` | `tests/data.save.test.ts:268-301`, `tests/data.session.persist.test.ts:210` |
| 8 | 커서 키(`hubEnter`·`characterSelect`·`beforeDeparture`·`return`, 캐릭터 id) | 이름을 바꾸면 새 키는 처음부터 시작한다(옛 커서는 남음) | `src/systems/SaveManager.ts:416-425` | `tests/data.save.test.ts:200-226` |
| 9 | 직렬화 키 순서 | '같은 원본' 판단이 원문 **문자열 완전 일치**다(`:996`). 순서만 달라도 다른 원본으로 보고 기록하지 못한 변경을 버린다 | `src/systems/SaveManager.ts:280-286`, `:996`, `:1043` | `tests/data.save.readFailure.test.ts:186-194` (`saveText`, 파일 안 78회) |
| 10 | 백업 접미사 `.backup` | 기존 백업을 찾지 못한다 | `src/systems/SaveManager.ts:143`, `:159-161` | `tests/data.save.sync.test.ts:304-386` |
| 11 | 모르는 필드를 보존하지 않는 동작 | 버전 1 안에 새 필드를 더하면, 그 필드를 모르는 이전 코드(열린 다른 탭·이전 배포)가 다음 쓰기에서 지운다 | `src/systems/SaveManager.ts:460-466`, `:488` | 직접 고정하는 테스트는 찾지 못함(미확인) |

### 3.10 저장 정책 (`src/systems/SaveManager.ts` 머리말 `:1-53` 의 구현)

1. 저장소 읽기 결과를 셋으로 구별한다: 원문 / 저장 없음(`null`) / 읽기 실패(예외) (`readRaw` `:943-954`).
2. 첫 읽기가 실패하면 임시 기본값으로 시작하고, 이 임시 상태는 저장소에 쓰지 않는다(`:652-659`).
3. 모든 변경은 `transact(recipe)`(`:855-888`) 한 번의 읽기-수정-쓰기다. 쓰기 직전에 `syncFromStorage()`(`:989-1004`)가 최신 원문과 기준 원문을 문자열로 비교한다. 같으면 이어 쓰고, 다르면 원본을 따르며 기록하지 못한 변경을 버린다(`discardCount` 증가). recipe 안에서 저장을 다시 바꾸면 Error(재진입 금지).
4. 원문 **전체**를 버린 경우(JSON 파싱 실패, 객체 아님, 버전 불일치)에만 첫 쓰기 직전에 백업 키로 복사한다. 백업 키는 하나라서 덮어쓴다(`:1058-1072`).
5. 다른 탭의 변경은 `'storage'` 이벤트로 받아 다시 읽는다(저장소가 `localStorage` 일 때만, `:915-935`).
6. 페이지를 떠날 때 `flush()` 가 기록하지 못한 변경만 확인해 기록한다(`:751-754`, 호출 `src/main.ts:256-268`).
7. 강화 구매는 화면에 그린 조건(`PurchaseTerms`)과 구매 순간 최신 조건을 같은 거래 안에서 대조한다(`src/systems/Economy.ts:231-242`, 커밋 `7afcc93`).

저장 쓰기 경로 전체:

| 동작 | 함수 | 저장 변경 | 근거 |
|---|---|---|---|
| 귀환 정산 | `GameSession.consumePendingReturn` | `economy[통화]` 증가 + `hub.pendingReturn: null` | `src/systems/GameSession.ts:312-318`, `:368-382` |
| 캐릭터 선택 | `selectCharacter` → `updateHub({ lastSelectedId })` | `hub.lastSelectedId` | `src/systems/GameSession.ts:202-212` |
| 대사 커서 | `DialogueManager.pick` / `nextHubLine` | `hub.dialogueCursors` / `hub.hubLineCursors` | `src/systems/DialogueManager.ts:94-100`, `:142-148` |
| 강화 구매 | `buyFromShop` → `buyShownUpgrade` → `tryBuyShownUpgrade` | 지갑 차감 + 강화 단계 +1 | `src/scenes/hubViewModel.ts:432-437`, `src/systems/GameSession.ts:243-245`, `src/systems/Economy.ts:231-242` |
| 출격 | `startRun` | 남은 정산 처리 + `hub.lastKeeperId`, `hub.lastSelectedId` | `src/systems/GameSession.ts:253-280` |
| 런 종료 | `finishRun` (`RunEndRecorder` 가 부름) | `hub.pendingReturn = record` | `src/systems/GameSession.ts:287-294`, `src/scenes/dungeonViewModel.ts:516-542` |
| 저장 초기화 | `resetSave` → `save.reset()` | `removeItem(storageKey)` | `src/systems/GameSession.ts:321-325` |
| 디버그 | `grantCurrency`, `resetSave` | 지갑 / 초기화 | `src/systems/DebugBridge.ts:244-265` |

저장을 고정하는 테스트 (같은 커밋 전체 1314개 통과 기록 안의 파일별 수): `tests/data.save.test.ts`(32), `tests/data.save.sync.test.ts`(23), `tests/data.save.readFailure.test.ts`(90), `tests/data.session.test.ts`(17), `tests/data.session.persist.test.ts`(14), `tests/scene.hubShopTerms.test.ts`(33), `tests/scene.hubArrival.test.ts`(15), `tests/scene.dungeonRunEnd.test.ts`(50), `tests/data.reservedIds.test.ts`(50), `tests/data.safeIntegers.test.ts`(22), `tests/data.upgrades.test.ts`(16), `tests/data.economy.test.ts`(44).

---

## 4. Phase 1.2 C(모바일 가로 양손 조작 & Safe Area) 진행 현황

- 기준: 커밋 `9420c4c`(부모 `7afcc93`). 29개 파일, +5413/−54(`git show --stat 9420c4c`). 기존 파일 5개 수정 + 새 src 15개 + 새 테스트 9개이고, 기존 테스트 파일은 바뀌지 않았다.
- 이 장에서 '기기 안전 영역'은 노치·홈 바(`env(safe-area-inset-*)`, `--ss-safe-*`)를 말한다. 문서·코드의 '방 안전 영역'(`roomSafeArea`, `src/render/renderMath.ts:70`)과는 다른 개념이다.

### 4.1 수정·새 파일 목록

수정한 기존 파일 5개:

| 파일 | 추가/삭제 | 바뀐 내용 |
|---|---|---|
| `index.html` | +37/−2 | `viewport-fit=cover`, `--ss-safe-*` 변수, 제스처 CSS, `#game-container` 를 기기 안전 영역만큼 들임, `#screen-layer` (1.4절) |
| `src/main.ts` | +130/−0 | `installScreenFoundation`, `installScaleRefit`, `pauseResumeCodes`, `buildGameKeyFilter`, `ensureScreenLayerElement`, 오류 화면의 글자 선택 허용(`:65-66`)과 `<pre>` 의 `data-touch-scroll`(`:80`) |
| `src/systems/InputManager.ts` | +318/−51 | 터치 옵션(`touchSurface`·`touchLayout`·`interactAvailable`·`windowTarget`·`documentTarget`, `:41-57`), `cancelTouches`·`touchView`, 실제 마우스만 캔버스 공격, repeat 규칙 |
| `src/ui/HubView.ts` | +4/−1 | `import './hubTouch.css'` (`:25`), 강화 목록 `dataset: { touchScroll: '' }` (`:495`) |
| `src/ui/strings.ts` | +18/−0 | `UI_TEXT` 새 키: `keyTap` `:212`, `touchAttack` `:214`, `touchSkill` `:215`, `touchInteractPickup`·`touchInteractSwap`·`touchInteractDoor` `:216-218`, `pauseTitle` `:221`, `pauseResume` `:222`, `pauseResumeKey` `:224`, `rotateTitle` `:225`, `rotateBody` `:226` |

새 src 파일 15개 (줄 수):

| 파일 | 줄 | 파일 | 줄 |
|---|---|---|---|
| `src/systems/touch/touchLayout.ts` | 171 | `src/systems/AudioUnlock.ts` | 70 |
| `src/systems/touch/stick.ts` | 112 | `src/systems/pause/pauseState.ts` | 88 |
| `src/systems/touch/TouchInputState.ts` | 182 | `src/ui/ScreenLayer.ts` | 328 |
| `src/systems/touch/mergeInputs.ts` | 69 | `src/ui/PauseOverlay.ts` | 195 |
| `src/systems/InputMode.ts` | 331 | `src/ui/TouchControlsView.ts` | 174 |
| `src/systems/PauseController.ts` | 303 | `src/ui/screen.css` | 151 |
| `src/systems/GestureGuard.ts` | 91 | `src/ui/touchControls.css` | 110 |
| | | `src/ui/hubTouch.css` | 204 |

새 테스트 9개 (테스트 수 합계 198): `tests/systems.inputManager.test.ts`(41), `systems.inputMerge`(13), `systems.inputMode`(20), `systems.pauseState`(18), `systems.screenLayer`(7), `systems.touchInput`(25), `systems.touchLayout`(42), `systems.touchStick`(19), `ui.hubTouchCss`(13). 전체 1314개 중 1314 − 198 = 1116개가 C 이전부터 있던 테스트다.

### 4.2 완료된 항목

- [x] **터치 배치 계산** — `TOUCH_LAYOUT`(`src/systems/touch/touchLayout.ts:46`: `edgeMin` 8, `compactBelowW` 600, `pad` 128 / `padCompact` 116, `attackD` 64/60, `smallD` 52/48, `stickStartPx` 8, `stickStopPx` 5 등), `computeTouchLayout`(`:98`, 각 변 `max(inset, 8)` 안쪽 배치), `hitTestZone`(`:157`).
- [x] **플로팅 스틱** — `stickStart`·`stickMove`·`stickVector` 등(`src/systems/touch/stick.ts:39`, `:51`, `:61`). 처음 닿은 자리가 원점, 8px 에서 이동 시작, 5px 이하에서 정지.
- [x] **멀티터치 상태** — `TouchInputState`(`src/systems/touch/TouchInputState.ts:53`): `down` `:70`(역할 고정), `sample` `:121`, `consume` `:144`. 아주 짧은 탭도 다음 `sample` 에서 pressed + held 한 번으로 보존한다.
- [x] **입력 병합** — `mergeInputs`(`src/systems/touch/mergeInputs.ts:56`). `InputManager.sample()`(`src/systems/InputManager.ts:393`)이 `mergeInputs(keys, mouse, this.touch.sample())`(`:414`)로 합친다.
- [x] **InputManager 터치 확장** — `onTouchPointerDown`(`src/systems/InputManager.ts:292-307`, `hitTestZone` 판정 후 `touchSurface` 에 포인터 캡처), `cancelTouches()`(`:458-475`, 터치만 버림), `touchView()`(`:478`), `reset()` 이 `cancelTouches()` 를 부른다(`:444`), `setEnabled(false)` 는 reset 포함(`:451-456`). 기존 생성 호출(터치 옵션 없음)은 그대로 동작하고 이때 터치는 꺼진다.
- [x] **화면 좌표 레이어** — `ScreenLayer`(`src/ui/ScreenLayer.ts:92`, `init` `:96`, `onChange` `:222`, `onSettled` `:230`, `createScreen` `:238`). 기기 안전 영역은 `--ss-safe-*` 를 padding 으로 둔 측정 요소로 잰다(`:147`).
- [x] **입력 모드** — `InputMode`(`src/systems/InputMode.ts:134`)가 `#app` 의 `data-input`(`touch`/`keys`)을 갱신(`:228`). 터치 → touch 는 손가락을 모두 뗀 뒤 `DISPLAY_SETTLE_MS` 400ms(`:22`), 실제 마우스·유효한 키 → keys 즉시.
- [x] **일시정지** — 상태 기계 `src/systems/pause/pauseState.ts`(`PauseReason = 'portrait' | 'hidden'` `:13`, `PausePhase` `:14`), 제어 `PauseController`(`src/systems/PauseController.ts`: 리스너 `:129-133`, 사유 `currentReasons` `:197-203`(portrait = `touchCentric && height > width` `:200`), RUNNING 씬만 `sys.pause()` `:257-262`, `RESUME_READY_FRAMES = 2` `:49`), 정지 화면 `PauseOverlay`(`src/ui/PauseOverlay.ts:35`, `SCREEN_NAME = 'pause'` `:28`).
- [x] **제스처 방지** — `installGestureGuard`(`src/systems/GestureGuard.ts:28`, `#app` capture 리스너 `:69-77`: `contextmenu`, `gesturestart`, `gesturechange`, `touchmove`(단 `[data-touch-scroll]` 안은 예외), `dragstart`, `selectstart`; `TOUCH_GRACE_MS = 800` `:17`).
- [x] **오디오 잠금 해제** — `installAudioUnlock`(`src/systems/AudioUnlock.ts:34`, 제스처 이벤트 `:31`, `context.resume()` `:50`).
- [x] **부팅 연결과 회전 보정** — `installScreenFoundation`(`src/main.ts:146-159`), `installScaleRefit`(`:212-249`), 재개 키 `pauseResumeCodes` = Enter·NumpadEnter·Space + `interact`(`:180-183`).
- [x] **찻집 터치 표시 모드** — `src/ui/hubTouch.css`: 모든 선택자가 `#app[data-input="touch"]` 로 시작(`:1-15`), `--ss-touch-min: calc(45px / var(--ui-scale, 1) + 1px)`(`:17`), 키캡 감추기(`:23-31`), 초상화 위 배지·이름표 `pointer-events: none`(`:33-39`), [닫기]·[저장 초기화] 크기(`:104-114`), 대화 상자·건너뛰기 배치(`:176-198`).
- [x] **결정 반영** — `setEnabled(false)` 는 reset 포함, repeat 는 이미 눌린 키의 유지에만 씀(4.5절), 마우스 두 단추 결함은 그대로 둠(4.4절).

### 4.3 미완료 항목 (기준 커밋 작업 트리에서 grep 으로 '없음' 확인)

- [ ] **던전에 터치 조작부 연결** — `src/scenes/DungeonScene.ts` 에 `TouchControlsView`·`ScreenLayer`·`PauseController`·`cancelTouches`·`touchSurface`·`touchLayout`·`interactAvailable`·`InputMode` 가 0건. 생성은 `new InputManager(rules, { pointerTarget: this.game.canvas })`(`:161`)뿐이다.
- [ ] **`TouchControlsView` 생성** — `new TouchControlsView` 0건. 클래스(`src/ui/TouchControlsView.ts:92`)는 어디서도 만들지 않는다. 같은 파일의 순수 함수 `touchInteractLabel`(`:34`)·`touchStickDisplay`(`:41`)만 테스트가 import 한다.
- [ ] **HUD 터치 재배치** — `src/ui/HudView.ts` 에 `setTouchMode`·`is-touch` 0건. `.ss-hud.is-touch` 규칙도 없다.
- [ ] **안내 문구의 `[탭]` 토큰** — `UI_TEXT.keyTap`(`src/ui/strings.ts:212`)은 정의만 있고 쓰는 곳이 없다. 캔버스의 상호작용 배지는 여전히 키 라벨 'E' 다(`src/render/DungeonRenderer.ts:127`).
- [ ] **씬별 PAUSE/RESUME 처리** — `DungeonScene`·`HubScene` 에 Phaser `Events.PAUSE`·`Events.RESUME` 처리 0건. 재개 직후 첫 프레임 delta 처리는 미확인.
- [ ] **결과 화면 재시작 보호·대화 정지** — `ResultOverlay` 에는 기존 입력 가드(`DEFAULT_INPUT_GUARD_MS = 400`, `src/ui/ResultOverlay.ts:26`)뿐이고, `DialogueBox` 타자 효과는 `performance.now()` 기준 rAF 로 계속 돈다(`src/ui/DialogueBox.ts:235`).
- [ ] **찻집 탭 보호** — 허브 입력 가드는 키만 대상이다(주석 `src/scenes/HubScene.ts:29-33`, `HUB_INPUT_GUARD` `src/scenes/hubViewModel.ts:464`).
- [ ] **배치 변경 때 터치 취소 연결** — `cancelTouches(` 호출은 `src/systems/InputManager.ts:444`(reset 안) 한 곳뿐이다.
- [ ] **디버그 읽기 getter(선택)** — `DebugBridge` 에 입력 모드·정지 상태·터치 배치를 읽는 멤버가 없다.
- [ ] **모바일·PC 통합 검증과 문서 갱신** — 4.9절.

### 4.4 알려진 버그·문제

| 문제 | 코드 근거 | 확인 |
|---|---|---|
| 휴대폰에서 던전을 터치로 조작할 수 없다. `7afcc93` 의 '캔버스 터치 = 공격'도 꺼졌다 | `src/scenes/DungeonScene.ts:161`(터치 옵션 없음) + `src/systems/InputManager.ts:268`(`pointerType` 이 `'mouse'` 가 아니면 무시) | [실행] 844×390 터치 에뮬레이션에서 스틱 끌기·버튼 탭·캔버스 탭 뒤에도 플레이어 좌표 그대로 |
| 일시정지 중 `__SUNSHOWER__.scenes()` 가 `[]`, `quickStart` 는 false 와 `[DebugBridge] quickStart: 허브나 던전이 활성화된 뒤에 호출하세요 (부팅 중).` 경고. 문구의 '(부팅 중)'은 정지 상태를 가리키지 못한다 | `src/systems/DebugBridge.ts:148`(`getScenes(true)`), `:203-206`; `src/systems/PauseController.ts:260` | [실행] 숨김 흉내로 재현 |
| 일시정지 중에도 DOM 타이머가 돈다(Phaser 씬만 멈춤) | `src/systems/PauseController.ts:257-262`; `src/ui/DialogueBox.ts:235`, `src/ui/ResultOverlay.ts:92`, `:121`, `:133`, `src/ui/Toasts.ts:66`, `:78`, `:148` | 코드 |
| 마우스 두 단추 겹침: 왼쪽을 누른 채 오른쪽을 누르고 왼쪽을 먼저 떼면 공격 홀드가 남는다(`7afcc93` 부터) | `src/systems/InputManager.ts:273-280`(왼쪽 단추만 해제 `:278`), 마우스 `pointermove` 미처리(`:310` 은 터치만) | 코드 (고치지 않기로 한 결함) |
| 건너뛰기·알림 배치가 `:has()` 에 의존 | `src/ui/hubTouch.css:165`, `:171`, `:188` (기존 `src/ui/ui.css:1168` 도 `:has()` 사용) | 코드 |
| [닫기]·[저장 초기화]의 커진 누름 영역이 눈에 보이지 않는다 | 두 버튼은 `ss-btn--ghost`(`src/ui/HubView.ts:499`, `:502`, 테두리·배경 투명 `src/ui/ui.css:288-296`), 크기는 `src/ui/hubTouch.css:104-114` | 코드 |
| `AudioUnlock` 의 `resume()` 중복 호출(무해) | `src/systems/AudioUnlock.ts:4-10`(주석), `:50` | 코드 주석 |
| `TouchInputState.down` 의 순번 인자 미사용 | `src/systems/touch/TouchInputState.ts:70` (`_seq: number`) | 코드 |
| 테스트 묶음 이름과 실제 동작 차이: `tests/systems.inputManager.test.ts` 의 describe '키보드(7afcc93 과 같음)' 안에 `7afcc93` 과 다른 repeat 규칙 테스트가 있다 | 4.5절 2번 | 테스트 이름 |
| 터치 표시에서 대화창 이름표(`top: -18px`)가 왼쪽 초상화 아래 끝 7~9행과 겹친다. `src/ui/hubTouch.css:176-179` 주석은 상자 기준으로만 쓰였다 | `src/ui/hubTouch.css:184-186`, `src/ui/ui.css:559-573` | [계산] |

### 4.5 허용된 PC 동작 변화 (커밋 본문의 허용 목록)

| 변화 | `7afcc93` | `9420c4c` | 근거 |
|---|---|---|---|
| 1. 탭 숨김·`pagehide` 뒤에는 '계속하기'가 필요하다 | 자동 정지 없음 | 진행 중 숨김 → 복귀, `pagehide` → 복귀는 `awaitingResume`. 재개 키(Enter·NumpadEnter·Space·`interact`) 또는 버튼으로 재개. 창 blur 만으로는 정지하지 않는다 | `src/systems/PauseController.ts:197-203`, `src/systems/pause/pauseState.ts:8-9`. [실행] 숨김 → `.ss-pause[data-pause="blocked"]` → 복귀 → `awaitingResume` → Enter 로 해제 |
| 2. reset 뒤에는 자동 반복(repeat)만으로 키가 다시 눌리지 않는다 | repeat 도 눌림에 추가했다 | repeat 는 눌림에 넣기 전에 return. 새 keydown 이 와야 눌린다 | `src/systems/InputManager.ts:8-10`, `:250-252` |
| 3. 캔버스 공격은 실제 마우스만 받는다 | `pointerType` 무관 왼쪽 단추 | `pointerType === 'mouse'` 이고 왼쪽 단추일 때만. 해제도 마우스 `pointerup`·`pointercancel` 만 | `src/systems/InputManager.ts:14-16`, `:266-289` |

- 1차 구현 기록 기준 (재실행하지 않음): PC 결정론 기준선 5종(60틱 이동, 시드 4242 자동 조종, 드롭, 안내 문구, 대기 간격)이 `7afcc93` 과 같았다. 터치 입력은 `7afcc93` InputManager 와 이벤트 열 4000개·325012단계 차등 시험에서 불일치 0 이었다.

### 4.6 사용자 판단 대기 항목 (결정되지 않음)

| 항목 | 위치 |
|---|---|
| (a) 마우스 두 단추 결함을 고칠지 | `src/systems/InputManager.ts:273-280`, `:310` |
| (b) 상점 서랍이 열린 동안 찻집 알림을 왼쪽 열로 옮긴 배치를 유지할지 | `src/ui/hubTouch.css:161-174` |
| (c) [닫기]·[저장 초기화]의 보이지 않는 커진 누름 영역을 그대로 둘지 | `src/ui/hubTouch.css:104-114`, `src/ui/ui.css:288-296`, `src/ui/HubView.ts:499`, `:502` |
| (d) `:has()` 미지원 브라우저에 대응할지 | `src/ui/hubTouch.css:165`, `:171`, `:188`, `src/ui/ui.css:1168` |

### 4.7 기기별 미검증 항목

iOS Safari·Android Chrome 실기기에서는 아무것도 확인하지 않았다. 확인은 헤드리스 Chromium 에뮬레이션뿐이다. 아래 분류는 관련 코드가 겨냥하는 플랫폼 기준이다.

**iOS Safari**

- [ ] `gesturestart`·`gesturechange`(iOS 전용 이벤트) 차단으로 핀치 확대가 막히는가 (`src/systems/GestureGuard.ts:73-75`)
- [ ] 길게 누르기 말풍선이 뜨지 않는가 (`index.html:37` `-webkit-touch-callout: none`, `src/systems/GestureGuard.ts:72` `contextmenu`)
- [ ] 주소창 표시/숨김 때 재배치가 되는가 (`visualViewport` resize, `src/main.ts:236`, `src/ui/ScreenLayer.ts:166-167`)
- [ ] 노치·홈 바의 실제 기기 안전 영역 값이 반영되는가 (`index.html:13-16`)
- [ ] 오디오 잠금 해제(무음 스위치, 앱 전환 뒤 `interrupted` 상태) (`src/systems/AudioUnlock.ts:50`)
- [ ] bfcache 복귀(`pageshow`, `src/systems/PauseController.ts:131`) 뒤 정지 상태

**Android Chrome**

- [ ] 길게 누르기 메뉴가 뜨지 않는가 (`src/systems/GestureGuard.ts:72`)
- [ ] 더블탭·핀치 확대와 당겨서 새로고침이 막히는가 (`index.html:34` `touch-action: none`, `index.html:27` `overscroll-behavior: none`)
- [ ] 화면 회전 때 캔버스·DOM UI 가 다시 맞는가 (`src/main.ts:212-249`)

**공통 (두 플랫폼 모두)**

- [ ] 숨김 중 rAF 가 실제로 멈추는가
- [ ] 암시적 포인터 캡처 이전
- [ ] 펜 입력(`InputMode` 는 `pen` 을 터치로 본다)
- [ ] 하이브리드 기기(터치 + 마우스)의 터치 중심 판별(`touchCentric`, `src/systems/InputMode.ts:237`)
- [ ] 실제 44px 체감(CSS 는 화면 45px 이상, `src/ui/hubTouch.css:17`)
- [ ] `:has()` 미지원 브라우저의 배치
- [ ] 던전 터치 조작 전체 (아직 연결 전이라 어떤 기기에서도 확인 불가)
- [ ] `GPU stall due to ReadPixels` 경고가 실제 GPU 브라우저에서도 나오는지 (4.10절)

1차 구현 기록 기준 (재실행하지 않음, 참고): 브라우저 확인 24/24(844×390 터치 시험), 91/91(568×320·640×360·844×390·915×412·1180×820 과 inset 조합에서 버튼 44 이상, 겹침 0), 정지 9개 시나리오 34/34, 기기 안전 영역 흉내 41/41, 회전·창 크기 반복, 찻집 터치 대상 모두 45.44 CSS px 이상, 실제 탭 81회 모두 click 정확히 1회.

### 4.8 C 관련 코드 위치 요약 (다음 작업자가 이어서 손댈 곳)

| 다음 일 | 지금 코드가 멈춘 곳 |
|---|---|
| 던전 터치 연결 | `src/scenes/DungeonScene.ts:117-162` (`create`, `InputManager` 생성 `:161`), 옵션 정의 `src/systems/InputManager.ts:41-57` |
| 조작부 표시 | `src/ui/TouchControlsView.ts:92` (생성처 없음), `src/ui/touchControls.css` (빌드에 안 들어감) |
| HUD 터치 배치 | `src/ui/HudView.ts`, `src/ui/ui.css` 의 `.ss-hud` 규칙(`:1396` 부터, HUD 초상화 `:1459-1471`) |
| 안내 문구 `[탭]` | `src/ui/strings.ts:212`, `src/render/DungeonRenderer.ts:127` |
| 배치 변경 때 터치 취소 | `src/systems/InputManager.ts:458-475`, `ScreenLayer.onChange` 구독(`src/ui/ScreenLayer.ts:222`) |

### 4.9 문서가 C 를 아직 반영하지 않은 곳

| 문서 | 위치 | 현재 서술 | 코드 현실 |
|---|---|---|---|
| `README.md` | `:285` | `index.html` 줄에 `#screen-layer` 없음 | `index.html:80` |
| | `:287` | `main.ts` 흐름에 화면 기반 설치 없음 | `src/main.ts:138-139` |
| | `:301-334` | src 트리에 C 새 파일 없음 | 2.1절 |
| | `:311` | InputManager = 「DOM 키보드(event.code)/마우스 입력」 | 터치 포함 (`src/systems/InputManager.ts:1-24`) |
| | `:367` | 「`tests/` 의 44개 파일」 | 53개 |
| | `:432` | 「일시정지·설정 메뉴가 없습니다」 | 자동 일시정지 있음(설정 메뉴는 없음) |
| | `:433-434` | 「키보드와 마우스로만 조작합니다. 터치·게임패드용 조작은 없고 …」 | 찻집 터치 표시 모드 있음, 던전 터치 미연결 |
| | `:441` | 탭이 가려져도 스스로 일시정지하지 않는다 | 탭이 가려지면 정지(blur 만으로는 정지 안 함) |
| `docs/IMPLEMENTATION_SPEC.md` | §1 `:17-49` | 파일 소유권 표 | 새 파일 15개 없음 |
| | §5 `:582`, `:588-595`, `:634-635` | `InputManagerOptions`·API·repeat·마우스 규칙 | 터치 옵션, `cancelTouches`·`touchView`, 새 repeat 규칙, `pointerType` 'mouse' 만 |
| | §6 `:734`, §7 `:747`, §8 `:784-794` | `#ui-layer`·main 흐름·테스트 목록 | `#screen-layer`, `installScreenFoundation`, 새 테스트 9개 없음 |
| `docs/PLAYTEST_CHECKLIST.md` | `:6` | 111개 항목, 필수 88개 | C 항목 없음 |
| | `:13` | 일시정지가 없다 | 숨기면 멈춘다 |
| | `:18` | `npm run typecheck`·`npm test`·`npm run build` 확인 | C 테스트 안내 없음, `npm run build` 는 `dist/` 를 다시 만든다 |

- 세 문서와 `public/assets/README.md` 에서 C 심볼(`ScreenLayer`·`PauseController`·`InputMode`·`GestureGuard`·`AudioUnlock`·`touchLayout`·`TouchInputState`·`hubTouch`·`data-input`·`viewport-fit`·`screen-layer`)은 0건이다.

### 4.10 현재 빌드/실행 경고·에러

| 출력 | 성격 | 원인 위치 | 확인 방법 |
|---|---|---|---|
| `npx tsc --noEmit` | 없음 (exit 0, 출력 없음) | — | [실행] `npm run typecheck` |
| `npx vitest run` 의 `Isolate … faster with isolate: false` 두 줄 | Vitest 성능 안내. 경고·실패 아님 | 저장소 코드 아님(Vitest 기본 격리) | [실행] `npm test` |
| `vite build` | 경고 없음 (91 modules) | 청크 크기 경고는 `vite.config.ts:16` 이 억제 | [실행] 저장소 밖 `--outDir` 로 빌드 |
| 개발 서버 `[vite] (client) Re-optimizing dependencies because lockfile has changed` | Vite 사전 번들 캐시 안내 | 저장소 코드 아님(`node_modules/.vite` 캐시) | [실행] 개발 서버 시작 로그 |
| 브라우저 `GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels` ×4 | 브라우저 GL 성능 메시지. 새 브라우저 프로세스마다 처음 4회만 나온다 | 게임 코드에서 찾지 못함(src 에 `readPixels` 0건, `toDataURL` 을 막아도 그대로). 헤드리스 Chromium 소프트웨어 GL 에서만 확인 | [실행] 새 Playwright 컨텍스트 콘솔 수집 |
| `[DebugBridge] quickStart: 허브나 던전이 활성화된 뒤에 호출하세요 (부팅 중).` | 정지 중 디버그 API 사용 시 경고 | `src/systems/DebugBridge.ts:203-206` | [실행] 정지 상태에서 `quickStart` |
| 그 밖의 error·pageerror·요청 실패·4xx/5xx | **0건** | — | [실행] 데스크톱 1280×720, 휴대폰 가로 844×390 |

- 정상 info 줄: `[DebugBridge] window.__SUNSHOWER__ 디버그 API 활성화`, `[AssetLoader] 텍스처 46개 준비 — PNG 0개, 플레이스홀더 46개`.

---

## 5. Phase 2.0(캐릭터 에셋 연동) 진입 가이드

이 장은 정식 캐릭터 아트(SD 시트 2장, LD 초상화와 표정)를 붙이기 전에 알아야 할 **현재 코드의 사실**과 **제공 에셋과의 차이**만 적는다. 무엇을 어떻게 고칠지는 '다음 작업자가 결정할 것'으로만 남긴다.

### 5.0 에셋 패키지 현황

**저장소 상태 (기준 커밋)**

- `public/` 아래 추적 파일은 `public/assets/README.md` 하나다(`git ls-files public`). PNG 와 `character_manifest.json` 은 저장소 어디에도 없다.
- `ASSET_FILE_MAP` 은 비어 있다. 주석 예시 `// 'portrait.soha': 'portraits/soha.png',` 한 줄뿐이다(`src/systems/AssetManifest.ts:89-91`). 그래서 지금 46개 텍스처가 모두 부팅 때 그린 플레이스홀더다.
- `character_manifest.json`·`frameBboxes`·`ldExpressions` 를 읽는 코드는 없다(src grep 0건). 파일을 연결하는 수단은 TS 상수 `ASSET_FILE_MAP` 하나다.

**[저장소 밖] 제공된 에셋 패키지 메타데이터**

- 받은 것: `character_manifest.json`, 가공 스크립트(사용법 표기 `python process_characters.py`, 839줄), LD 표정 검수 시트 이미지 1장(가공 스크립트가 만드는 `qa_ld_expressions.png` 형식).
- 받지 못한 것: PNG 10개 — `soha_sd.png`, `yeonha_sd.png`, `soha_ld_default.png`, `soha_ld_wink.png`, `soha_ld_flustered.png`, `soha_ld.png`, `yeonha_ld_default.png`, `yeonha_ld_smile.png`, `yeonha_ld_shy.png`, `yeonha_ld.png`. 실물 그림은 아무도 게임에 넣어 보지 않았다.
- 매니페스트 최상위: `processedAt` `"2026-12-19T09:13:25+00:00"`, `bgTolerance` 24, `missing` `[]`, `errors` `{}`, 캐릭터 항목 `soha`·`yeonha`(각각 `sd`·`ld`·`ldExpressions`).
- bbox 규약(스크립트 문서 문자열): `[left, top, right, bottom]` 정수, 오른쪽·아래 끝은 포함하지 않는다. 그래서 아래 끝 31 은 마지막 불투명 행 y=30, 아래 끝 256 은 y=255 다.

[저장소 밖] SD 시트 (`sd`)

| 항목 | `soha` | `yeonha` |
|---|---|---|
| 파일 | `soha_sd.png` | `yeonha_sd.png` |
| 크기·프레임 | 128×32, `frameWidth`/`frameHeight` 32, `frames` 4, `layout` `"4x1"` | 같음 |
| `frameBboxes` | 네 프레임 모두 `[4,0,28,31]` | `[3,0,29,31]`, `[5,0,28,31]`, `[3,0,28,31]`, `[5,0,28,31]` |
| 좌/우 여백 [계산] | 4/4 | 3/3, 5/4, 3/4, 5/4 |
| 위 끝 / 마지막 불투명 행 | 0 / 30 | 0 / 30 |
| `distinctFrames` · `sharedGrid` · `resample` | 4 · `true` · `"nearest"` | 같음 |
| `scale` (가공 배율. 캐릭터마다 다르다. 소하 원본 시트는 1536×384, 출력은 둘 다 128×32 이지만 이 값은 시트 크기 비율 128/1536 ≈ 0.0833 이 아니다) | 0.09226… | 0.09779… |
| `processedAt` | `2026-12-19T08:56:00+00:00` | 같음 |

[저장소 밖] LD 초상화 (`ld` = 호환용 단일 파일, `ldExpressions` = 표정별 파일)

| 항목 | `soha` | `yeonha` |
|---|---|---|
| 호환 파일 `ld` | `soha_ld.png` 192×256, `lanczos`, scale 0.17307…, `processedAt` 08:56:00, `source.path` `soha_ld.png`, 원본 1152×1536, 1055580 바이트 | `yeonha_ld.png` 192×256, `lanczos`, scale 0.17610…, `processedAt` 08:56:00, 원본 1152×1536, 780948 바이트 |
| 표정 키 | `default`·`wink`·`flustered` → `soha_ld_<키>.png` | `default`·`smile`·`shy` → `yeonha_ld_<키>.png` |
| 표정 공통 값 (세 표정이 같음) | `bbox` `[18,4,174,256]`(열 18–173, 행 4–255), `canvasOffset` `[18,4]`, `targetSize` `[156,252]`, `commonSize` `[899,1456]`, `reference` `"default"`, `processedAt` 09:13:25 | `bbox` `[26,4,166,256]`(열 26–165, 행 4–255), `canvasOffset` `[26,4]`, `targetSize` `[140,252]`, `commonSize` `[795,1431]`, `reference` `"default"`, `processedAt` 09:13:25 |
| 표정별 원본 바이트 | `default` 1055580, `wink` 1068959, `flustered` 1069261 | `default` 780948, `smile` 780359, `shy` 787652 |
| 검수 시트 가이드 | EYE y=73, SHOULDER y=101, BASE y=255 | EYE y=68, SHOULDER y=100, BASE y=255 |
| 그림 구도 (검수 시트) | 허벅지·무릎 부근까지, 우산과 작은 흰 여우 | 같은 구도, 머리 위 물고리·금붕어와 붓 |

[저장소 밖] 가공 스크립트가 보장하는 규격 (스크립트 행 번호)

| 대상 | 보장 내용 | 스크립트 근거 |
|---|---|---|
| 실행 환경 | Python 3.9+, Pillow 9.1+, NumPy. 저장소의 빌드·테스트와 관계없는 외부 도구 | 2행 |
| SD 규격 | `CELL, COUNT = 32, 4` → 128×32 RGBA, 32×32 × 4 가로 1줄 | 42행, `process_sd` 191행 |
| SD 알파·필터 | `remove_background(cell, tolerance, binary=True)` 로 알파 0/255 이진, NEAREST 축소 | 204행 |
| SD 정렬 | 프레임마다 가로 가운데, 아래 끝 31(미포함)에 맞춤 → 발끝 마지막 불투명 행 y=30. 자체 검사 `"수평 중앙/발끝 y=30"` | 218행, 759행 |
| SD 프레임 의미 | 원본 칸 순서대로 놓을 뿐 idle/walk 같은 의미 필드는 없다 | 191-228행 (매니페스트에도 없음) |
| LD 규격 | `LD_SIZE = (192, 256)`. 같은 캐릭터의 표정들은 기본 컷의 몸통 중심과 발밑을 공통 좌표로 삼아 한 배율로 줄이고 아래 끝 y=255 에 붙인다. 좌·우·위 여백 최소 4 | 43행, `common_portraits` 275-300행(배율 284행, 가로 위치 288행), 자체 검사 696행 |
| LD 가장자리 | 기본 `lanczos` 라 가장자리가 반투명이다. 알파 5 이하이면서 바깥과 이어진 픽셀만 지운다 | 297행 |
| 호환 사본 | `default` 를 저장한 바이트를 `{name}_ld.png` 로도 쓴다 | `write_outputs` 515-524행 |
| 자체 시험 | `--self-test` 의 `[PASS] SD 128x32 발끝 y=30, LD 192x256 하단 y=255, …` | 4행, 802-805행 |

- **미확인 — 호환 파일과 `default` 의 바이트 동일성**: 이 스크립트 버전대로라면 `ld` 항목의 `processedAt` 은 표정과 같은 실행 시각이고 `source` 는 `default` 의 것이어야 한다(스크립트 637-643행). 받은 매니페스트는 `ld.processedAt` 08:56:00·`ld.source.path` `soha_ld.png` 로, 표정 항목(09:13:25, `soha_ld_default.png`)과 다르다. 원본 바이트 수와 scale 은 같다. 같은 실행의 산출물인지는 PNG 없이 확인할 수 없다.
- SD 항목의 `processedAt` 도 08:56:00 이다. 스크립트에는 직전 산출 SD 시트를 변환 없이 복사하는 `--reuse-sd` 옵션이 있다(8행, 14-15행). 실제로 어느 실행에서 나온 시트인지는 미확인.
- 제공 패키지에는 마스코트 시트가 없다(캐릭터 항목은 `sd`·`ld`·`ldExpressions` 뿐). 마스코트 키 `mascot.<id>` 는 계속 플레이스홀더다.
- 사용자는 SD 시트를 "4프레임 걷기 시트"라고 설명했다. 네 프레임이 실제로 어떤 자세인지는 PNG 가 없어 미확인이다.

### 5.1 SD 스프라이트: 생성·로드·애니메이션·렌더 위치

**키와 규격**

| 항목 | 값 | 근거 |
|---|---|---|
| 텍스처 키 | `TextureKeys.sd(characterId)` → `` `sd.${characterId}` `` (지금 `sd.soha`, `sd.yeonha`) | `src/systems/textureKeys.ts:20` |
| 애니메이션 키 | `AnimKeys.sdIdle(id)` → `anim.sd.<id>.idle`, `AnimKeys.sdWalk(id)` → `anim.sd.<id>.walk` | `src/systems/textureKeys.ts:62-63` |
| 프레임 규약 | `SpriteFrames.sd = { count: 4, idle: [0, 1], walk: [2, 3] }`. 머리 주석 "[0] idle A, [1] idle B, [2] walk A, [3] walk B", "실제 PNG 도 동일한 배치" | `src/systems/textureKeys.ts:71`, `:7-9` |
| 프레임 크기 | 데이터 `meta.art.sdFramePx` `[32, 32]` → 엔트리 128×32 (`frameWidth × frameCount`) | `src/systems/AssetManifest.ts:257`, `:236-237` |
| fps | `ANIM_FPS.sdIdle` 3, `ANIM_FPS.sdWalk` 8 (모듈 내부 `const`), 둘 다 `repeat: -1` | `src/systems/AssetManifest.ts:98-104`, `:247-249` |
| 그림 방향 규약 | SD 는 정면(살짝 오른쪽 3/4). 왼쪽은 렌더러가 `flipX` | `src/systems/AssetManifest.ts:10-11` |
| 매니페스트 엔트리 | `sheetEntry(TextureKeys.sd(id), 32, 32, 4, [loopAnim(idle…), loopAnim(walk…)], { type: 'sd', characterId })`, `file = fileFor(key)` = `ASSET_FILE_MAP[key] ?? null` | `src/systems/AssetManifest.ts:264-277`, `:217-219` |

**로드 경로 (호출 순서)**

| 순서 | 위치 | 하는 일 |
|---|---|---|
| ① | `BootScene.preload` (`src/scenes/BootScene.ts:43-55`) | 로딩 화면을 그리고 `new AssetLoader(this, data)` → `assetLoader.queue()` |
| ② | `AssetLoader` 생성자 (`src/systems/AssetLoader.ts:38-42`) | `buildAssetManifest(data)` (`src/systems/AssetManifest.ts:255`) |
| ③ | `AssetLoader.queue` (`src/systems/AssetLoader.ts:45-67`) | `file === null` 이면 건너뜀(`:52`). URL = `ASSET_BASE_PATH + entry.file`(`:55`). 시트는 `load.spritesheet(key, url, { frameWidth, frameHeight, endFrame: count − 1 })`(`:57-61`), 이미지는 `load.image`(`:63`) |
| ④ | `BootScene.create` (`src/scenes/BootScene.ts:57-66`) | `assetLoader.finalize()` → `registry.set(ASSET_REPORT_REGISTRY_KEY, report)`(`:64`) → 허브 시작 |
| ⑤ | `AssetLoader.finalize` (`src/systems/AssetLoader.ts:72-107`) | 엔트리마다 `classify` → 받은 것은 `checkLoadedSize`·`registerSheetFrames`·`applyPixelFilter`, 못 받은 것은 같은 키로 `factory.generate(entry)` → `registerAnims()` → 콘솔 요약(`:101-105`) |
| ⑥ | `AssetLoader.registerAnims` (`src/systems/AssetLoader.ts:165-189`) | 전역 애니메이션 매니저에 `anims.create`. 이미 있는 키는 건너뛰고, 시트에 없는 프레임 번호는 걸러 낸다. 하나도 남지 않으면 경고 후 `[0]`(`:174-180`) |

- 보고서 `AssetReport = { loaded, placeholders, failed }`(`src/systems/AssetLoader.ts:18-25`), 레지스트리 키 `ASSET_REPORT_REGISTRY_KEY = 'assetReport'`(`:28`). 실패한 키는 `failed` 와 `placeholders` 양쪽에 들어간다(`:91-96`). **src 안에서 `assetReport` 를 읽는 코드는 없다.**
- 콘솔 요약 형식: `[AssetLoader] 텍스처 ${manifest.length}개 준비 — PNG ${loaded}개, 플레이스홀더 ${placeholders}개` + 실패가 있으면 `, 로드 실패 ${n}개(${키 목록})`(`src/systems/AssetLoader.ts:101-105`). 지금은 `텍스처 46개 준비 — PNG 0개, 플레이스홀더 46개`.

**실패 처리 (`classify`, `src/systems/AssetLoader.ts:116-144`)**

| 상황 | 처리 | 콘솔 |
|---|---|---|
| 매핑 없음 | `'placeholder'`(`:118`) | 없음 |
| HTTP 실패(404·네트워크) | `onLoadError`(`:146-149`)가 실패 집합에 넣음 → 같은 키 플레이스홀더 | `[AssetLoader] '<key>' 로드 실패 (<src>) → 플레이스홀더로 대체합니다.` |
| 200 이지만 이미지가 아님 (개발 서버는 없는 경로에 `index.html` 을 200 으로 준다) | 텍스처가 없으면 `'failed'`(`:120-127`) → 플레이스홀더 | Phaser `Failed to process file: spritesheet "sd.<id>"` 다음에 `[AssetLoader] '<key>' 이미지 처리 실패 (<url>) → 플레이스홀더로 대체합니다.` |
| 프레임 한 장보다 작은 시트 | `'failed'`(`:128-134`) | `… 에서 32×32 프레임을 잘라낼 수 없어 플레이스홀더로 대체합니다.` |
| 전체 크기가 128×32 와 다름 | 경고만 하고 그대로 쓴다(`checkLoadedSize`, `:152-163`) | `[AssetLoader] '<key>' 크기 W×H 가 규격 128×32 와 다릅니다. …` |
| 매니페스트에 없는 키를 매핑(오타 포함) | 읽히지 않아 무시된다 | **없음** (`fileFor` 만 매핑을 읽는다, `src/systems/AssetManifest.ts:218`) |

**플레이스홀더 SD (지금 보이는 그림)**

- `PlaceholderTextureFactory.generate`(`src/systems/PlaceholderTextureFactory.ts:68-86`) → `paintPlaceholder`(`src/systems/placeholderArt.ts:2735`) → `paintSdSheet`(`:1119-1134`)가 프레임마다 `SD_POSES[i % SD_POSES.length]`(지금 `SD_POSES` 는 4개, `:877-883`, 주석 "프레임 규약: [0] idle A, [1] idle B, [2] walk A, [3] walk B")로 32×32 를 그린다. `generateAll`(`src/systems/PlaceholderTextureFactory.ts:88-90`)은 호출하는 곳이 없다.
- 플레이스홀더도 마지막 불투명 행이 y=30 이다(소하 프레임 0·2 bbox `[0,0,30,31]`, 1·3 `[1,1,30,31]`; 연하 `[5,0,31,31]`·`[5,1,31,31]`. [실행] 현재 데이터로 플레이스홀더를 그려서 잼).
- 키 텍스처 자체가 없을 때만 렌더러가 14×22 단색 사각형으로 대신한다(`src/render/EntityLayer.ts:241`, `src/render/HubBackdrop.ts:984`). 이때 세로 원점은 던전 0.5, 허브 1 이다(`EntityLayer.ts:245`, `HubBackdrop.ts:988`).

**렌더 위치**

| 항목 | 던전 (`src/render/EntityLayer.ts`) | 허브 (`src/render/HubBackdrop.ts`) |
|---|---|---|
| 생성 | `ensurePlayer`(`:225-268`): `resolveTexture(scene, TextureKeys.sd(id), {14×22}, SpriteFrames.sd.idle[0])`(`:237-243`) → `scene.add.sprite(x, y, key, frame)`(`:244`). 캐릭터가 바뀔 때만 다시 만든다(`:227`) | `buildCharacters`(`:972`): `hub.selectableIds` 마다 같은 방식(`:980-987`) |
| 원점 | `setOrigin(0.5, resolved.isFallback ? 0.5 : SPRITE_ORIGIN_Y.sd)`(`:245`), `SPRITE_ORIGIN_Y.sd = 0.75`(`src/render/renderMath.ts:32`, 주석 "발이 몸 원의 아래쪽에 오도록 (연출 값)" `:28`) | `setOrigin(0.5, resolved.isFallback ? 1 : SD_FEET_ORIGIN_Y)`(`:988`), `SD_FEET_ORIGIN_Y = 0.94`(`:151`, 주석 "SD 발끝 위치 (32px 프레임에서 30px 줄)" `:150`) |
| 위치 기준 | 매 프레임 `setPosition(p.x, p.y)`(`:276`). `p` 는 시뮬레이션 플레이어 몸 원의 중심(반지름 `rules.playerRadiusPx` = 8) | `setPosition(c.x, c.y)`(`:1100`). `c.x, c.y` 는 발끝 좌표(`Spot` 주석 "캐릭터가 서는 자리 (발끝 좌표)" `:53`) |
| 배율 | `setScale` 없음 → 1 | `setScale` 없음 → 1 |
| 재생 | `playLoop(sprite, p.moving \|\| dashing ? walkKey : idleKey, textureKey)`(`:295`), 대시 중 `setAnimSpeed(sprite, 2)`(`:296`) | `playLoop(c.sprite, moving ? walkKey : idleKey, textureKey)`(`:1103`) |
| 좌우 | `setFlipX(pv.facingLeft)`(`:277`, `facingLeftOf` 가 시뮬레이션 `facingDeg` 로 정함) | `setFlipX(c.facingLeft)`(`:1101`) |
| 깊이 | `entityDepth(p.y)`(`:278`) | `hubPropDepth(c.y)`(`:1099-1102`) |
| 그림자 | `(p.x, p.y + p.radius × 0.7)`(`:307`) | `(c.x, c.y + 1)`(`:1105`) |
| 그 밖 | 사망(`:282-292`), 피격·무적 표시(`:298-302`), 대시 잔상이 스프라이트의 텍스처·프레임·원점·`flipX` 를 복사 | 마스코트 기준점 `(c.x, c.y − BODY_ABOVE_FEET_PX)`(`:1116`), `BODY_ABOVE_FEET_PX = 6`(`:153`) |
| 카메라 | `cam.setZoom(world.zoom)`(`src/render/DungeonRenderer.ts:109`, `world` 는 `this.layout.world` `:106`), `setRoundPixels(true)`(`:111`) | `cam.setZoom(zoom)`(`src/render/HubBackdrop.ts:254`, `const zoom = layout.world.zoom > 0 ? layout.world.zoom : 1;` `:246`), `setRoundPixels(true)`(`:256`) |
| 줌 값 | `layout.world.zoom` = `WORLD_ZOOM` = 2(`src/config/layout.ts:12`, `computeLayout` 이 `world.zoom` 에 넣는다 `:43`) | 같음 |

- 마스코트(`src/render/MascotFollower.ts`)는 `mascot.<id>` 텍스처, 원점 `(0.5, 0.5)`(`:54`)를 쓴다. 던전에서는 플레이어 `(p.x, p.y)`(`src/render/EntityLayer.ts:329`)를 따라가고, 쓰러졌을 때(`if (!p.alive)` 분기 `:282-292`)는 `(p.x, p.y - 4)`(`:290`)를 쓴다.
- 상호작용 힌트가 피할 플레이어 영역은 상수가 아니라 **스프라이트의 실제 표시 크기·원점**을 읽는다: `hintAvoidBox` → `spriteAvoidBox(sprite.x, sprite.y, displayWidth, displayHeight, originX, originY)`(`src/render/DungeonRenderer.ts:546-548`). 좌우 투명 여백 가정은 `INTERACT_HINT_PLACEMENT.avoidInsetXPx: 4`(`src/render/renderMath.ts:203`, 주석 "SD 프레임 좌우의 투명 여백 (프레임 폭의 1/4 을 넘지 않는다)" `:202`).
- 화면 위치 [계산] (텍셀 1개 = 캔버스 2px):
  - 던전: 프레임 윗변 `p.y − 24`, 발끝 행 30 = `p.y + 6 ~ p.y + 7`, 프레임 아랫변 `p.y + 8`(몸 원 아래 끝), 그림자 중심 `p.y + 5.6`.
  - 허브: 프레임 윗변 `c.y − 30.08`, 발끝 행 30 = `c.y − 0.08 ~ c.y + 0.92`, 그림자 중심 `c.y + 1`.
  - 몸 중심은 두 화면이 같은 프레임 행을 가리킨다: 던전 원점 0.75 → y 24, 허브 30.08 − 6 = y 24.08.
  - 위쪽 벽에 붙으면(`p.y` = 8) 프레임 윗변 −16 → 행 0~15 는 방 밖, 행 16~19 는 위쪽 벽 앞단 띠(`WALL_FRONT_LIP_PX = 4`, `src/render/renderMath.ts:64`) 뒤, 행 20~31 만 보인다. 프레임 크기·원점이 같으므로 플레이스홀더와 제공 시트가 같다.

**저장소를 바꾸지 않고 임시 사본에서 확인한 결과** (`ASSET_FILE_MAP` 에 `'sd.soha': 'sd/soha_sd.png'`(같은 규격의 합성 시험 시트)와 `'sd.yeonha': 'sd/yeonha_sd.png'`(파일 없음) 두 줄만 추가, 개발 서버 + 헤드리스 브라우저)

- 요청: `/assets/sd/soha_sd.png` → 200 `image/png`, `/assets/sd/yeonha_sd.png` → 200 `text/html`(디코드 실패 경로).
- 콘솔: `Failed to process file: spritesheet "sd.yeonha"` → `[AssetLoader] 'sd.yeonha' 이미지 처리 실패 (assets/sd/yeonha_sd.png) → 플레이스홀더로 대체합니다.` → `[AssetLoader] 텍스처 46개 준비 — PNG 1개, 플레이스홀더 45개, 로드 실패 1개(sd.yeonha)`. `sd.soha` 크기 경고 없음.
- `sd.soha`: 이미지 텍스처, 프레임 `"0"`~`"3"`, NEAREST. `anim.sd.soha.idle` = 0·1 3fps, `anim.sd.soha.walk` = 2·3 8fps.
- 허브 원점 (0.5, 0.94)·배율 1·idle 재생, 던전 원점 (0.5, 0.75)·배율 1, 이동 중 walk·왼쪽 이동 때 `flipX` true 를 확인했다. 깜박임·잔상·사망 연출은 코드 근거만 있다.
- 같은 사본에서 전체 테스트 53개 파일 1314개 통과.

### 5.2 LD 초상화와 VN 대화: 로드·표시·배치·전환

**로드 경로 — Phaser 텍스처 → data URL → DOM `<img>`**

| 단계 | 내용 | 근거 |
|---|---|---|
| 키 | `TextureKeys.portrait(characterId)` → `portrait.<characterId>`. 인자는 캐릭터 id 하나뿐. 머리 주석 "단일 이미지 meta.art.ldPortraitPx (192×256)" | `src/systems/textureKeys.ts:21`, `:13` |
| 매니페스트 | 캐릭터마다 portrait 엔트리 1개, `kind: 'image'`, 192×256, placeholder `{ type: 'portrait', characterId }` | `src/systems/AssetManifest.ts:278-283` |
| 로드·마무리 | SD 와 같은 `queue`·`finalize` 경로. 매핑이 없으면 `paintPortrait`(`src/systems/placeholderArt.ts:1663`)로 그린다 | 5.1 |
| data URL | `getPortraitDataUrl(textures, characterId)` → `getTextureDataUrl(textures, TextureKeys.portrait(characterId))`. 텍스처 전체를 캔버스에 1:1 로 그려 `toDataURL('image/png')`(`:51`), 성공한 결과만 모듈 캐시 | `src/systems/TextureBridge.ts:66-68`, `:24-59` |
| 캐시 비우기 | `clearTextureDataUrlCache()`(`:61-63`)는 있지만 **src 안에서 부르는 곳이 없다** | grep |
| 허브 씬 | `HubScene.portraitUrl(id)`: 씬 캐시 `portraitUrls` 를 먼저 보고 없으면 `getPortraitDataUrl(...) ?? ''`(`src/scenes/HubScene.ts:541-547`). 캐시는 `create`·`shutdown` 때 비운다(`:181`, `:581`). 화면 상태(`:509`)와 대화창 화자 정보(`:210`)에 넘어간다 | 각 줄 |
| 던전 씬 | `create` 에서 `createDungeonViewContext(sim, { portraitUrl: getPortraitDataUrl(textures, launch.characterId), … })` 를 런마다 한 번 | `src/scenes/DungeonScene.ts:143-147` |
| Phaser 렌더 | 이 텍스처를 캔버스에 그리는 곳은 없다. `TextureKeys.portrait` 사용처는 `src/systems/AssetManifest.ts:279`, `src/systems/TextureBridge.ts:67` 두 곳 | grep |

**`PortraitFrame` (`src/ui/PortraitFrame.ts`, 399줄)**

- DOM: `div.ss-portrait.ss-portrait--{left|right}[.ss-portrait--compact]`(`data-character`, `data-speaking`, `--pw`/`--ph`) > `div.ss-portrait__frame`(클릭 대상) > `__backdrop`·`__fallback`·`img.ss-portrait__img`·`__overlay`·`__shine`, 그 밖에 `__status`(상태 배지)·`__name`(이름표). compact 조건 `opts.compact === true || width < 160`(`:221`). 프레임 크기 `width`(기본 384), `height = round(width × 4 / 3)`(`:186-187`).
- 공개 API: `setPortraitUrl(url)`(`:276-290`, 같은 값이면 바로 반환, `''`/`null` 이면 이름 첫 글자 대체), `setSpeaking(boolean | null)`(`:260-263`), `setStatus`·`setName`·`setSubtitle`·`setAccent`·`setHint`·`onClick`·`setClickable`·`destroy`. **표정을 받는 인자나 메서드는 없다.**
- 배율 정책 `PortraitPixelScale = 'auto' | 'integer' | 'fill'`(`:28`), 상수 `PORTRAIT_PIXEL_SCALE = { autoIntegerMinFit: 2, epsilon: 1e-6, speakingLiftPx: 4 }`(`:31-38`). 생성 옵션 `pixelScale` 을 넘기는 호출처는 없다(모두 `'auto'`).
- `computePortraitFit`(`:56-82`): `fit = min(프레임폭/원본폭, 프레임높이/원본높이)`(`:69`), `k = floor(fit × UI 배율 × devicePixelRatio + 1e-6)`(`:79`). `'auto'` 는 `fit ≥ 2` 일 때만 정수 배율(`:78`). **위치는 가로·세로 모두 가운데다**(`place`, `:71-75`; 가운데 계산은 `:74`). 아래 정렬 코드와 `object-position` 선언은 src 어디에도 없다.
- 원본 크기는 규격이 아니라 실제 `<img>` 의 `naturalWidth/naturalHeight` 로 계산한다(`:333-338`). 정수 배율이면 인라인 `left/top/width/height` 와 `data-pixel-scale="integer"`·`data-device-px="<k>"`, 아니면 인라인을 지우고 CSS `object-fit: contain` 에 맡긴다(`applyFit`, `:366-398`).
- 다시 맞추는 때: 이미지 `load`·`error`, `setPortraitUrl` 직후(이미 `complete` 일 때), `UIRoot.onLayerChange`(배율·위치·DPR 변화, 구독 `:232`), 들어 올림의 `transitionend`.
- CSS: `.ss-portrait__backdrop` 는 남색 그라데이션 배경(`src/ui/ui.css:346-354`)이고 그림의 투명 부분으로 비친다. `.ss-portrait__img` 는 `object-fit: contain; image-rendering: pixelated`(`ui.css:358-368`).

**화면별 배치** (1280×720 설계 좌표. 허브·HUD 좌표는 [실행] 브라우저 측정값)

| 화면 | 생성 위치 | 프레임(설계 px) | 정책 결과 | `image-rendering` | 설계 좌표 | URL 갱신 |
|---|---|---|---|---|---|---|
| 허브 왼쪽 열 | `src/ui/HubView.ts:168-175` (`HUB_PORTRAIT_WIDTH = 384`, `:88-89`) | 384×512 | fit 2 → 정수 k | `pixelated` | (24, 12)–(408, 524) | 허브 방문마다 고정(씬 캐시) |
| 허브 오른쪽 열 | 같음(`side` = 'right') | 384×512 | 같음 | `pixelated` | (872, 12)–(1256, 524) | 같음 |
| 던전 HUD | `src/ui/HudView.ts:374-382` (`HUD_PORTRAIT_WIDTH = 96` `:34-35`, `compact: true`, `characterId: 'hud'`) | 96×128 | fit 0.5 → `'fill'` | **`auto`** (`ui.css:1467-1471`) | (32, 90)–(128, 218) | 런 동안 고정. `Memo` 가 값이 바뀔 때만 `setPortraitUrl`(`HudView.ts:440`, `:462`) |
| 결과 화면 | `src/ui/ResultOverlay.ts:149-156` (`RESULT_PORTRAIT_WIDTH = 192` `:32-33`) | 192×256 | fit 1 → `'fill'` | `pixelated` | x 346–538 [계산], 세로는 내용 높이에 따름(미측정) | `render()` 마다 새로 만든다(`:141-149`) |
| 스킬 컷인 | `src/ui/CutIn.ts:32-35`. **`PortraitFrame` 이 아니라** 맨 `<img class="ss-cutin__img">` | 창 120×96(`.ss-cutin__face`, `overflow: hidden`, 바탕 `#0b1130`, `ui.css:2325-2336`) | 고정 1배 | `pixelated` (`ui.css:2354`) | 이미지 `left: 50%; margin-left: -96px; top: -56px; 192×256`(`ui.css:2347-2355`) → 원본 **x 36–155, y 56–151** 만 보인다 | `skillCast` 이벤트마다 새로 만든다(`src/scenes/DungeonScene.ts:230-233`) |

- 허브 열 순서는 `hub.selectableIds` 순서(지금 `["soha", "yeonha"]` → 소하 왼쪽, 연하 오른쪽)이고 앞의 두 명만 표시한다(`src/ui/HubView.ts:681-683`). 열은 id 목록이 바뀔 때만 다시 만든다(`:684-710`).
- URL 이 없으면 컷인은 `.ss-cutin__face.is-empty` 에 이름 첫 글자를 쓴다(`src/ui/CutIn.ts:36-39`).

**'말하는 중' 전환 경로 (허브 대화에서만)**

```text
HubScene.playDialogue (src/scenes/HubScene.ts:259-281)
  → DialogueBox.play(lines, { skippable, onLine })            (:267-271)
  → onLine(line): view.setSpeaker(speakerHighlightId(data, line.speakerId))   (:270)
       speakerHighlightId: hub.selectableIds 에 있으면 그 id, 아니면 null (src/scenes/hubViewModel.ts:335-337)
  → HubView.setSpeaker(id): 열마다 setSpeaking(id === null ? null : column.id === id)  (src/ui/HubView.ts:641-647)
  → CharacterColumn.setSpeaking → PortraitFrame.setSpeaking   (src/ui/HubView.ts:279-281, src/ui/PortraitFrame.ts:260-263)
  → data-speaking = 'true' | 'false' | 'none' → CSS (src/ui/ui.css:481-491)
       'true' : z-index 2, translateY(-var(--portrait-lift, 4px)), brightness(1.08)
       'false': brightness(0.55) saturate(0.7)
       전환은 transition 160ms steps(4) (src/ui/ui.css:316-325)
  → 재생이 끝나거나 건너뛰면 setSpeaker(null)                  (src/scenes/HubScene.ts:272-276)
```

- **그림(URL)은 바뀌지 않는다.** 바뀌는 것은 `data-speaking` 과 CSS 필터·들어 올림뿐이다.
- `DialogueBox` 는 초상화를 그리지 않는다. DOM 은 이름표·본문·진행 표시·건너뛰기뿐이고(`src/ui/DialogueBox.ts:127-149`), `showLine` 은 화자 정보에서 `name` 과 `color` 만 쓴다(`:225-228`). `resolveSpeakerInfo` 가 채운 `SpeakerInfo.portraitUrl`(`src/scenes/hubViewModel.ts:324-332`)은 읽는 곳이 없다.
- 던전에는 대화창이 없다. `new DialogueBox` 는 `src/scenes/HubScene.ts:208-212` 한 곳뿐이다.

**표정 키 참조 방식: 현재 없음**

| 단계 | 현재 상태 | 근거 |
|---|---|---|
| 데이터 | 대사 줄은 `{ speakerId, text }` 두 키뿐이고, 다른 키는 검증이 "알 수 없는 키"로 거부한다. JSON 에 표정 관련 키 0건 | `src/types/gameData.ts:718-721`, `src/systems/DataManager.ts:1649`, `:536-539` |
| 텍스처 키 | 캐릭터 id 하나로 만드는 `portrait.<characterId>` 뿐 | `src/systems/textureKeys.ts:21` |
| 매니페스트 | 캐릭터당 portrait 엔트리 1개. `PlaceholderSpec` 의 portrait 형은 `characterId` 만 가진다 | `src/systems/AssetManifest.ts:278-283`, `:30` |
| 파일 매핑 | 매니페스트에 없는 키(예: `portrait.soha.wink`)를 `ASSET_FILE_MAP` 에 적으면 조용히 무시된다 | `src/systems/AssetLoader.ts:51-52`, `public/assets/README.md:47` |
| data URL | `getPortraitDataUrl(textures, characterId)` 에 표정 인자가 없다 | `src/systems/TextureBridge.ts:66-68` |
| 씬 | 허브는 id 별 URL 하나를 캐시, 던전은 런 시작 때 URL 하나 | `src/scenes/HubScene.ts:541-547`, `src/scenes/DungeonScene.ts:145` |
| 표시 | `setPortraitUrl` 을 부르는 쪽(허브 `update`, HUD `Memo`)은 늘 같은 URL 을 넘긴다 | `src/ui/HubView.ts:253`, `src/ui/HudView.ts:440`, `:462` |
| 대화창 | 화자 정보의 `portraitUrl` 을 읽지 않는다 | `src/ui/DialogueBox.ts:225-228` |

- src·JSON 에서 `expression`·`emotion`·`표정` 은 0건이다.

**허브 정수 배율 결과** [계산, `computePortraitFit` 을 그대로 옮겨 계산; 프레임 384×512, 원본 192×256. 위 14개 창은 `tests/render.portraitFit.test.ts:45-60` 의 `SCREENS` 와 같고, 아래 3개 휴대폰 가로 예는 기기 안전 영역 0 을 가정]

| 창(CSS px)@DPR | UI 배율 | k | 그림 표시 비율 | 위·아래 여백 각각(설계 px) | 위·아래 여백 각각(기기 px) |
|---|---|---|---|---|---|
| 1280×720@1 | 1.0000 | 2 | 100% | 0 | 0 |
| 1366×768@1 | 1.0667 | 2 | 93.75% | 16 | 17.07 ([실행] 위 17.2 / 아래 16.93) |
| 1536×864@1 | 1.2 | 2 | 83.33% | 42.67 | 51.2 |
| 1600×900@1 | 1.25 | 2 | 80% | 51.2 | 64 |
| 1920×1080@1 | 1.5 | 3 | 100% | 0 | 0 |
| 1920×960@1 | 1.3333 | 2 | 75% | 64 | 85.33 ([실행] 위 85.0 / 아래 85.67) |
| 2560×1440@1 | 2 | 4 | 100% | 0 | 0 |
| 1024×576@1 | 0.8 | 1 | 62.5% | 96 | 76.8 |
| 800×600@1 | 0.625 | 1 | 80% | 51.2 | 32 |
| 1536×864@1.25 | 1.2 | 3 | 100% | 0 | 0 |
| 1366×768@1.5 | 1.0667 | 3 | 93.75% | 16 | 25.6 |
| 1280×720@2 | 1 | 4 | 100% | 0 | 0 |
| 1440×900@2 | 1.125 | 4 | 88.89% | 28.44 | 64 |
| 1536×864@2 | 1.2 | 4 | 83.33% | 42.67 | 102.4 |
| 844×390@3 | 0.5417 | 3 | 92.31% | 19.69 | 32 |
| 932×430@3 | 0.5972 | 3 | 83.72% | 41.67 | 74.67 |
| 568×320@2 | 0.4437 | 1 | 56.34% | 111.77 | 99.2 |

- 가로 여백도 같은 비율로 생긴다(예: 1366×768 은 좌우 각 12 설계 px).
- 결과(1배)·HUD(0.5배)는 `'fill'` 이라 창 크기와 관계없이 프레임을 꽉 채운다. 결과·컷인은 UI 배율이 정수가 아니면 `pixelated` 표본화 때문에 텍셀 폭이 고르지 않다(예: 1366×768 에서 1텍셀 = 1.0667 기기 px).

**초상화 위에 겹치는 요소** (1280×720 PC 표시, 원본 px 로 환산. 허브 행은 k = 2 에서 [실행] 측정값을 환산, HUD·결과 행은 [계산])

| 요소 | 겹치는 원본 영역 | 근거 |
|---|---|---|
| 상태 배지('선택 대기', 위 가운데) | x 76.8–115.2, y 5–17 (두 열) | `src/ui/ui.css:405-418` |
| 초상화 이름표(허브는 `bottom: 30px`) | 소하 x 5–43, 연하 x 148–187, y 214–241 | `src/ui/ui.css:434-455`, `:655-658` |
| 대화창 이름표(`.ss-dialogue__name`, `top: -18px`) | 왼쪽 열 x 12–54, y 245–255 (소하가 말해 4px 들어 올리면 247–255) | `src/ui/ui.css:559-573`, `:1177-1185` |
| 건너뛰기 | 오른쪽 열 x 128–183, y 246–255 | `src/ui/ui.css:613-617` |
| 대화 상자 위 끝(설계 y 520) | 듣는 쪽(들어 올리지 않음)의 254–255 행 2줄 | `src/ui/ui.css:515-524`, `:1177-1185` |
| HUD 무적 표시 `.ss-hud__invuln` | 무적일 때 원본 약 238–255 행 가로 가운데(폭 미측정) | `src/ui/ui.css:1473-1491` |
| 결과 이름표 | x 10–(10 + 이름표 폭), y 206–245 (폭 미측정) | `src/ui/ui.css:434-449` |

- 1366×768 에서는 대화창 이름표가 아래 끝 약 1~3행에 걸리고, 1920×960 에서는 그림이 작아져 대화창 요소와 겹치지 않는다([실행] PC 표시, DPR 1 에서 측정).
- 터치 표시(`#app[data-input="touch"]`)에서는 대화 상자가 `top: 4px` 로 내려가 초상화와 겹치지 않고 건너뛰기는 상자 바깥으로 옮겨진다(`src/ui/hubTouch.css:176-198`). 그러나 대화창 이름표는 `top: -18px` 그대로라 왼쪽 열 원본 y 247–255(들어 올리면 249–255)에 겹친다 [계산].

### 5.3 정적 경로와 Vite 규칙

| 사실 | 근거 |
|---|---|
| `vite.config.ts` 에 `publicDir`·`assetsDir` 설정이 없다 → Vite 기본값(`public/`, `assets`) | `vite.config.ts:1-25` |
| `base: './'` (주석 "상대 경로(base: './')로 빌드하여 dist/ 를 어떤 정적 호스팅 경로에 올려도 동작하게 한다") | `vite.config.ts:3-5` |
| `ASSET_BASE_PATH = 'assets/'` (주석 "public/ 기준 에셋 루트. Vite 는 public/ 을 그대로 서빙하므로 'assets/...' 로 접근한다 (base: './' 호환)") | `src/systems/AssetManifest.ts:69-70` |
| 요청 URL = `ASSET_BASE_PATH + entry.file`. 앞에 `/` 가 없는 상대 URL 이고, 로더에 `setPath`·`setBaseURL` 호출이 없다(grep) → 페이지 주소 기준으로 풀린다 | `src/systems/AssetLoader.ts:55` |
| 매핑 값은 `public/assets/` 기준 경로다(`AssetEntry.file` 주석). 문자열을 그대로 이어 붙이므로 값 앞에 `assets/`·`public/`·`/` 를 붙이면 `assets/assets/…`·`assets/public/…`·`assets//…` 가 된다 [계산] | `src/systems/AssetManifest.ts:61-62`, `:73` |
| src 에 PNG import 가 없다(`.png` 는 `AssetManifest.ts` 주석뿐). 번들러를 거치는 정적 파일은 글꼴 2개(`?url` import)뿐이다 | `src/ui/fonts.ts:4`, `:9-10` |
| [실행] 개발 서버는 `public/` 을 `/` 에 서빙한다(`GET /assets/README.md` → 200). 없는 파일은 `Accept: */*` 이면 200 `text/html`(index.html), `Accept: image/png` 만 보내면 404 였다. 브라우저 안 Phaser 요청은 200 `text/html` 을 받아 디코드 실패 경로로 갔다 | 저장소를 바꾸지 않고 임시 사본에서 확인 |
| [실행] 빌드는 `public/assets/README.md` 를 출력 폴더 `assets/README.md` 로 바이트 그대로 복사하고, Vite 번들(`index-*.js`, `phaser-*.js`, CSS, 글꼴)도 **같은 `assets/` 폴더**에 해시 이름으로 넣는다. 빌드된 `index.html` 은 `./assets/…` 를 쓴다 | 저장소 밖 출력 폴더 빌드 |

- 정리: `public/assets/sd/soha_sd.png` 에 두면 개발 중 `/assets/sd/soha_sd.png`, 빌드 뒤 `dist/assets/sd/soha_sd.png` 에 놓이고 둘 다 상대 URL `assets/sd/soha_sd.png` 로 요청된다. 빌드 쪽은 `public/` 복사 규칙에서 나온 것이고 PNG 로 빌드해 보지는 않았다(**미확인**).
- 배포 환경의 URL 풀림(하위 경로 배포, 끝 `/` 없는 주소)과 정적 호스팅이 없는 파일에 404 를 주는지 index.html 을 주는지는 **미확인**이다(저장소에 배포 설정 없음). 코드상 둘 다 플레이스홀더로 대체된다.

### 5.4 제공 에셋과 현재 코드의 차이

각 항목은 [저장소 밖] 제공 에셋의 사실, 지금 코드 그대로 붙이면 일어나는 일(코드 근거), 다음 작업자가 결정할 것만 적는다.

**5.4.1 SD 프레임 의미**

- 제공: 4×1, 네 프레임이 서로 다름(`distinctFrames` 4), idle/walk 의미 정보 없음. 사용자 설명은 "4프레임 걷기 시트".
- 그대로 붙이면: 정지 중에는 0·1번(3fps), 이동 중에는 2·3번(8fps)만 돈다(`src/systems/textureKeys.ts:71`, `src/systems/AssetManifest.ts:98-100`, `src/render/EntityLayer.ts:295`, `src/render/HubBackdrop.ts:1103`). 생성 직후 첫 프레임은 `idle[0]`(`EntityLayer.ts:242`, `HubBackdrop.ts:985`), 대시 중에는 walk 2배속이다(`EntityLayer.ts:296`). 던전의 `p.moving` 은 입력 기준이라 벽에 막혀도 walk 다.
- 다음 작업자가 결정할 것
  - [ ] 네 프레임의 실제 자세(정지 자세가 있는지)와 `idle`·`walk` 배열, fps
  - [ ] 정지 자세가 없을 때 정지 중 표시
  - [ ] 바꾼다면 함께 맞출 규약 문구: `src/systems/textureKeys.ts:7-9`, `src/systems/AssetManifest.ts:78`, `public/assets/README.md:137-138`, 플레이스홀더 `SD_POSES`(`src/systems/placeholderArt.ts:877-883`)

**5.4.2 SD 발끝 기준 (허브 0.94 / 던전 0.75)**

- 제공: 마지막 불투명 행 y=30, 위 끝 y=0, 32×32(배율 1 그대로).
- 그대로 붙이면: 발끝 행이 플레이스홀더와 같아(y=30) 발 높이는 지금과 같다 [계산]. 허브는 원점 0.94 × 32 = 30.08 이라 발끝 좌표가 발끝 행에 온다. 던전은 원점 0.75 → 프레임 y 24 가 몸 원 중심이고 프레임 아랫변(`p.y + 8`)이 몸 원 아래 끝이다. 원점 상수: `SPRITE_ORIGIN_Y.sd`(`src/render/renderMath.ts:32`, 적·보스 값과 같은 객체), `SD_FEET_ORIGIN_Y`(`src/render/HubBackdrop.ts:151`), `BODY_ABOVE_FEET_PX`(`:153`).
- 다음 작업자가 결정할 것
  - [ ] 던전 원점 0.75(주석상 '연출 값')를 유지할지, 허브와 던전의 발 기준을 맞출지
  - [ ] 그림자 위치(`src/render/EntityLayer.ts:307`, `src/render/HubBackdrop.ts:1105`)와 알림 회피 상수 `TOAST_AVOID_AROUND_PLAYER_PX`(`src/scenes/DungeonScene.ts:79`, 주석 "SD 스프라이트(원점 y 0.75 라 대부분이 위쪽)")를 함께 볼지

**5.4.3 SD 가로 여백과 힌트 회피 가정**

- 제공: 소하 좌/우 4/4. 연하 프레임 0 은 3/3, 프레임 2 는 3/4, 프레임 1·3 은 5/4.
- 그대로 붙이면: `avoidInsetXPx: 4`(`src/render/renderMath.ts:203`)보다 연하 프레임 0·2 의 왼쪽(프레임 0 은 오른쪽도) 여백이 1px 작아, 힌트 회피 영역이 그쪽 1px 열을 덜 덮는다 [계산]. 지금 플레이스홀더(소하 왼쪽 0·오른쪽 2, 연하 오른쪽 1)는 이미 더 많이 벗어나 있다.
- 다음 작업자가 결정할 것: [ ] 가정값 4 를 그대로 둘지

**5.4.4 LD 표정 경로 부재**

- 제공: 캐릭터마다 표정 3개(`soha`: `default`·`wink`·`flustered`, `yeonha`: `default`·`smile`·`shy`) + 호환 파일 1개.
- 그대로 붙이면: 호환 파일 2장만 `portrait.soha`·`portrait.yeonha` 로 연결되고 허브·HUD·결과·컷인 네 곳이 같은 그림으로 바뀐다. 표정 파일은 연결할 키가 없고, 키를 지어 `ASSET_FILE_MAP` 에 적어도 경고 없이 무시된다(5.2 '표정 키 참조 방식' 표).
- 다음 작업자가 결정할 것
  - [ ] 표정 텍스처 키의 형식과 매니페스트에 넣는 방식
  - [ ] 어느 데이터가 표정을 고르는지(대사 줄에 필드를 더하면 타입·스키마·JSON 세 곳, 3.4절)
  - [ ] 어느 화면에서 표정을 바꾸는지(허브 대화만인지, HUD·결과·컷인도인지)
  - [ ] 코드 접점은 5.5 ⑤

**5.4.5 매니페스트를 읽는 코드 없음**

- 제공: `frameBboxes`, `bbox`, `canvasOffset`, `targetSize` 등.
- 그대로 붙이면: 이 값들은 아무 데도 쓰이지 않는다. 파일 연결은 TS 상수 `ASSET_FILE_MAP` 뿐이다. `character_manifest.json` 자체도 저장소에 없다.
- 다음 작업자가 결정할 것: [ ] 매니페스트 값을 코드에서 쓸지. 쓴다면 의존 방향 제약이 있다 — `src/systems/AssetManifest.ts` 에서 따라가는 import 에 `src/systems/DataManager.ts` 가 들어가면 `tests/data.textureKeys.test.ts:395-404` 가 실패한다(`DataManager` 가 `buildAssetManifest` 를 텍스처 키 검사에 쓴다, `src/systems/DataManager.ts:2201-2203`).

**5.4.6 LD 하단 밀착 대 가운데 정렬·정수 배율**

- 제공: 192×256, 아래 끝 y=255 에 붙은 허벅지·무릎 부근까지의 구도(다리가 그림 아래 끝에서 잘림), 위 여백 4.
- 그대로 붙이면: 크기가 `meta.art.ldPortraitPx` 와 같아 크기 경고는 없다(`src/systems/AssetLoader.ts:155`). 허브는 정수 k 상자를 **세로 가운데**에 두므로(`src/ui/PortraitFrame.ts:74`) 정수배가 아닌 창에서는 그림 아래 끝(잘린 선)이 프레임 아래 끝보다 위로 뜨고 그 아래로 프레임 배경이 보인다 — 1366×768 에서 약 17 기기 px, 1920×960 에서 약 85 기기 px(5.2 표). 1280×720 처럼 정수배인 창에서는 0 이다. 결과·HUD 는 `'fill'` 이라 여백이 없다. `public/assets/README.md:146-149` 도 '프레임 가운데'를 적어 코드와 같다.
- 다음 작업자가 결정할 것: [ ] 허브 세로 정렬을 그대로 둘지. 바꾸면 `tests/render.portraitFit.test.ts:79`(세로 가운데 단언)가 실패한다.

**5.4.7 스킬 컷인 창**

- 제공: 눈 가이드 y=73(소하)/68(연하), 유효 영역 열 18–173 / 26–165, 행 4–255.
- 그대로 붙이면: 컷인은 원본 x 36–155, y 56–151 만 보인다(CSS 고정값 `src/ui/ui.css:2347-2355`). 창 위 끝 y 56 은 눈 가이드보다 17/12 행 위이고, 행 4–55 와 152–255 는 창 밖이다. 가로는 소하 열 18–35·156–173, 연하 열 26–35·156–165 가 창 밖이다 [계산].
- 테스트가 컷인 CSS 에서 고정하는 것은 `.ss-cutin__img` 의 `image-rendering: pixelated` 하나다(`tests/scene.dungeonHudCss.test.ts:73`, grep).
- 다음 작업자가 결정할 것: [ ] 컷인 창의 위치·크기를 새 구도에 맞출지

**5.4.8 알파·필터**

- 제공: SD 는 알파 0/255 이진·NEAREST. LD 는 투명 배경에 `lanczos` 축소라 가장자리가 반투명이다. 가공 스크립트 사용법에 `--ld-resample` 옵션이 있다(6행, 8행).
- 그대로 붙이면
  - 플레이스홀더 LD 는 배경을 칠한 불투명 그림이라(`drawPortraitBackground`, `src/systems/placeholderArt.ts:1310-1319`) 투명 부분이 화면에 드러난 적이 없다.
  - 새 LD 는 투명 부분으로 `.ss-portrait__backdrop` 그라데이션(`src/ui/ui.css:346-354`)이 비친다(허브·결과). 컷인은 창 바탕 `#0b1130`(`ui.css:2331`) 위에 그려진다.
  - 허브(`pixelated`, 정수 k)에서는 반투명 가장자리 텍셀도 k×k 블록으로 커진다. HUD 는 `image-rendering: auto` 로 부드럽게 줄인다(`ui.css:1467-1471`, 브라우저별 필터는 미확인).
  - `public/assets/README.md:54` 의 "픽셀아트이므로 안티에일리어싱 없이 그립니다" 와 다르다.
  - Phaser NEAREST(`applyPixelFilter`)는 DOM `<img>` 표시에 영향이 없다. `TextureBridge` 가 다시 인코딩할 때 반투명 픽셀의 RGB 가 그대로인지는 미확인.
- 다음 작업자가 결정할 것: [ ] 반투명 가장자리를 받아들일지(가공 옵션으로 다시 만들지), [ ] 초상화 배경 그라데이션을 유지할지

**5.4.9 그 밖의 차이·주의**

- `sd.scale`(0.092…/0.097…)은 원본에서 줄인 가공 배율이고 렌더 배율(1, `setScale` 없음)과 관계없다.
- SD 그림 방향이 '정면(살짝 오른쪽 3/4)' 규약(`src/systems/AssetManifest.ts:10-11`)과 맞는지는 PNG 가 없어 미확인이다.
- 마스코트 시트는 제공되지 않았다(5.0).
- 플레이스홀더 LD 에는 그림 안 아래쪽에 `nameEn` 글자 판이 있다(`src/systems/placeholderArt.ts:1645-1661`). 검수 시트 기준 제공 LD 에는 없다.
- 위쪽 벽에 붙었을 때 머리가 잘리는 행(5.1)은 프레임 크기·원점이 같아 플레이스홀더와 같다.

### 5.5 연동 작업 지점 체크리스트

순서대로 적었다. '결정' 표시는 5.4 의 결정이 먼저 필요한 단계다.

**① 파일 배치**

- [ ] PNG 를 `public/assets/` 아래에 둔다. 파일 이름은 자유이고 권장 폴더는 `sd/`·`portraits/` 다(`public/assets/README.md:115-129`, `:137-140`).
- [ ] 호환 파일과 `*_ld_default.png` 의 바이트가 같은지 직접 비교한다(5.0 미확인).

**② `ASSET_FILE_MAP` 매핑** — `src/systems/AssetManifest.ts:89-91`

- [ ] `'sd.soha'`, `'sd.yeonha'`, `'portrait.soha'`, `'portrait.yeonha'` 키에 `public/assets/` 기준 경로를 적는다(예: `'sd.soha': 'sd/soha_sd.png'`). 키 오타는 경고 없이 무시된다.
- [ ] 부팅 콘솔 요약 줄을 확인한다. 예상 [계산]: 네 키를 모두 매핑하면 `[AssetLoader] 텍스처 46개 준비 — PNG 4개, 플레이스홀더 42개`, 초상화 두 키만이면 `PNG 2개, 플레이스홀더 44개`. `로드 실패 n개(…)` 가 붙으면 경로·서버 응답을 본다(5.1 실패 처리 표).

**③ 프레임·애니메이션 (결정: 5.4.1)**

- [ ] `SpriteFrames.sd`(`src/systems/textureKeys.ts:71`) — `idle`·`walk`·`count`
- [ ] `ANIM_FPS.sdIdle`·`sdWalk`(`src/systems/AssetManifest.ts:98-104`)
- [ ] 첫 프레임 `SpriteFrames.sd.idle[0]`(`src/render/EntityLayer.ts:242`, `src/render/HubBackdrop.ts:985`), 재생 선택(`EntityLayer.ts:295-296`, `HubBackdrop.ts:1103`)
- [ ] `count` 를 바꾸면 엔트리 폭(`src/systems/AssetManifest.ts:236`)이 바뀌어 PNG 폭이 다르면 크기 경고가 난다. 플레이스홀더는 `SD_POSES[i % SD_POSES.length]`(지금 `SD_POSES` 는 4개)로 자세를 되풀이한다(`src/systems/placeholderArt.ts:1131`)
- [ ] 규약 문구(`src/systems/textureKeys.ts:7-9`, `src/systems/AssetManifest.ts:78`, `public/assets/README.md:137-138`)

**④ 원점·발 위치 (결정: 5.4.2)**

- [ ] 던전 `SPRITE_ORIGIN_Y.sd`(`src/render/renderMath.ts:31-35`), 허브 `SD_FEET_ORIGIN_Y`·`BODY_ABOVE_FEET_PX`(`src/render/HubBackdrop.ts:150-153`, 모듈 내부 `const`)
- [ ] 그림자(`src/render/EntityLayer.ts:307`, `src/render/HubBackdrop.ts:1105`), 알림 회피(`src/scenes/DungeonScene.ts:79`), 위쪽 벽 앞단(`WALL_FRONT_LIP_PX`, `src/render/renderMath.ts:64`)
- 상호작용 힌트 회피는 실행 중 스프라이트 원점·크기를 읽으므로 따로 고칠 곳이 없다(`src/render/DungeonRenderer.ts:546-548`).

**⑤ 표정 경로 (결정: 5.4.4) — 지금 코드의 접점 (사실만)**

| 접점 | 현재 | 바꿀 때 걸리는 것 |
|---|---|---|
| 텍스처 키 `TextureKeys`(`src/systems/textureKeys.ts:19-21`) | 초상화는 `portrait(characterId)` 하나 | 함수형 키를 더하면 `tests/data.textureKeys.test.ts:83`(규칙 이름 목록 고정) 실패. 기존 접두사와 앞부분이 겹치는 접두사(예: `portrait.` 로 시작)는 `:88-92` 에 걸린다 |
| 매니페스트 `buildAssetManifest`(`src/systems/AssetManifest.ts:278-283`), `PlaceholderSpec`(`:30`) | 캐릭터당 portrait 엔트리 1개 | `PlaceholderSpec` 에 새 type 을 더하면 `TEXTURE_KIND_LABELS`(`src/systems/DataManager.ts:2143`)·`textureKeySource`(`:2170`)가 그 type 을 다뤄야 컴파일된다 |
| 플레이스홀더 `paintPlaceholder`(`src/systems/placeholderArt.ts:2735`) | `'portrait'` 형은 `paintPortrait` | 새 엔트리 종류는 그리는 분기가 필요하다 |
| data URL `getPortraitDataUrl`(`src/systems/TextureBridge.ts:66-68`) | 표정 인자 없음. 캐시 비우기(`:61-63`)를 부르는 곳 없음 | 실행 중 같은 키 텍스처를 바꾸면 예전 data URL 이 계속 쓰인다 |
| 허브 `HubScene.portraitUrl`(`src/scenes/HubScene.ts:541-547`) | id 별 URL 하나를 씬 캐시 | — |
| 던전 `createDungeonViewContext`(`src/scenes/DungeonScene.ts:144-147`) | 런 시작 때 URL 하나 | — |
| 대사 데이터 `DialogueLine`(`src/types/gameData.ts:718-721`), 스키마 `dialogueLineSchema`(`src/systems/DataManager.ts:1649`), JSON | `{ speakerId, text }` | 세 곳을 함께 바꾸지 않으면 부팅이 데이터 오류로 멈춘다(3.4절, 3.6절) |
| 대화 진행 `onLine`(`src/scenes/HubScene.ts:270`) → `HubView.setSpeaker`(`src/ui/HubView.ts:641-647`) | 화자 강조(`data-speaking`)만 바꾼다 | — |
| `DialogueBox.showLine`(`src/ui/DialogueBox.ts:218-253`) | 화자 정보의 `portraitUrl` 을 읽지 않는다 | — |
| `SpeakerInfo`(`src/ui/uiTypes.ts:12-18`), `CutInInfo` | 필드 고정 | 필드를 더하면 `tests/scene.hubViewModel.test.ts:230-247`, `tests/scene.dungeonViewModel.test.ts:185-196` 의 `toEqual` 이 실패한다 |

**⑥ 테스트와 화면 확인**

- [ ] `npm run typecheck`, `npm test`(기준 53개 파일 1314개 통과).
- [ ] 브라우저 콘솔의 `[AssetLoader]` 요약 줄과 경고 줄(②).
- [ ] `assetReport` 는 레지스트리에 저장되지만(`src/scenes/BootScene.ts:64`) **읽는 코드도 디버그 API 도 없다**. 보고 내용은 콘솔 요약 줄로 확인한다.
- [ ] `window.__SUNSHOWER__`(개발 서버, 빌드는 `?debug=1`): `quickStart('soha', seed)` 로 던전을 바로 시작해 idle/walk·`flipX`·발 위치를 본다(1.5절).
- [ ] 허브는 1280×720(정수배)과 1366×768·1920×960(정수배 아님)을 모두 본다(5.2 표). 말하는 중 강조·대화창 이름표 겹침도 본다.
- [ ] 휴대폰은 가로 화면으로 본다. 터치 중심 기기의 세로 화면은 정지 화면이 덮고, 던전 터치 조작은 아직 없다(4장).
- [ ] 수동 점검 `docs/PLAYTEST_CHECKLIST.md:279`(21-1, 초상화 한 장 교체 → `PNG 1개, 플레이스홀더 45개`).

**바꾸면 깨지는 테스트**

| 바꾸는 것 | 깨지는 테스트 |
|---|---|
| `TextureKeys` 에 함수형 키 추가 / 접두사가 겹치는 규칙 | `tests/data.textureKeys.test.ts:83` / `:88-92` |
| `AssetManifest.ts` 에서 `DataManager.ts` 로 이어지는 import | `tests/data.textureKeys.test.ts:395-404` |
| `AssetLoader.ts` 원문에서 `findUnknownVfxNames(`·`console.warn(` 제거 | `tests/assets.vfxNames.test.ts:154-158` |
| 허브 초상화 세로 정렬 | `tests/render.portraitFit.test.ts:79` |
| `PORTRAIT_PIXEL_SCALE.speakingLiftPx` 와 `ui.css` 의 `var(--portrait-lift, 4px)` 불일치 | `tests/render.portraitFit.test.ts:194-205` |
| 초상화 `image-rendering`(HUD `auto`, 공용·컷인 `pixelated`) | `tests/scene.dungeonHudCss.test.ts:66-75` |
| `SpeakerInfo`·`CutInInfo` 필드 추가 | `tests/scene.hubViewModel.test.ts:230-247`, `tests/scene.dungeonViewModel.test.ts:185-196` |
| `meta.art.ldPortraitPx` 비율(3:4 검사) | `tests/data.validation.test.ts:84-88` |
| 대사 줄 JSON 에만 새 키 추가 | 데이터 검증 실패로 28개 파일 153개 테스트 실패(3.6절) |

**테스트가 지켜 주지 않는 값** — 저장소를 바꾸지 않고 임시 사본에서 확인: 아래처럼 바꿔도 전체 1314개가 통과했다. 화면으로 확인해야 한다.

- `ASSET_FILE_MAP` 에 `'sd.soha': 'sd/soha_sd.png'` 추가
- `SpriteFrames.sd` → `{ count: 4, idle: [0], walk: [0, 1, 2, 3] }` + `ANIM_FPS.sdWalk` 10 (`tsc --noEmit` 도 통과)
- `SPRITE_ORIGIN_Y.sd` 0.94 / 0.97
- `SpriteFrames.sd.count` 8
- `SD_FEET_ORIGIN_Y`·`BODY_ABOVE_FEET_PX` 는 어떤 테스트도 import 하지 않는다(grep). `SPRITE_ORIGIN_Y.sd` 는 `tests/render.renderMath.test.ts:214-305` 가 상수 이름으로만 쓴다(값이 바뀌면 기대값도 같이 바뀐다).

---

## 6. 회귀 위험 구역 및 수정 금지 주의사항

아래 5개 구역은 건드리면 PC 플레이·저장·모바일 입력이 조용히 깨질 수 있는 곳이다. 괄호 안 숫자는 그 테스트 파일의 테스트 수다([실행] 기준 커밋 전체 1314개 통과).

### 6.1 전투 판정(히트박스·투사체·무적 시간)과 고정 틱 결정론

- **구간**
  - `src/sim/combat.ts`: `eraseProjectilesPhase` `:18`, `damageEnemiesPhase` `:64`, `applyPlayerHit` `:109`(무적 끝 틱 `Math.max(p.invulnEndTick, s.tick + msToTicksCeil(rules.hitInvulnerableMs, s.hz))` `:127`), `killPlayer` `:145`, `damagePlayerPhase` `:159`(탄 이동 선분 스윕 `:173`, 무적 중 무시 `:194`, `highestDamageOnly` `:198`), `recoverPhase` `:213`.
  - `src/sim/player.ts`: `skillPhase` `:109`, `castDash` `:160`(스킬 무적 `:164`), `castPulse` `:198`, `basicPhase` `:319`, `applySwingHits` `:412`(`maxContactsPerEnemyPerSwing` `:414`). `src/sim/projectiles.ts`: `OUT_OF_ROOM_MARGIN_PX` `:22`, `resolvePlayerProjectileHits` `:189`. `src/sim/geometry.ts`: `segmentCircleFirstContact` `:86`, `circleIntersectsSector` `:116`, `clampCircleToRoom` `:149`. `src/sim/time.ts`: `msToTicksCeil` `:27`.
  - 결정론: `src/sim/RunSimulation.ts`(`TICK_PHASES` `:54-62`, `new Rng(opts.seed)` `:71`, 판정 반지름 `radius: rules.playerRadiusPx` `:82`, `runTickOrder` `:203-210`, `step` `:311-321`), `src/core/Rng.ts`(mulberry32, `chance` 는 항상 난수 1개 소비 `:31-32`), `src/scenes/DungeonScene.ts` 고정 스텝 누산기(`MAX_STEPS_PER_FRAME = 5` `:67`, `MAX_FRAME_DELTA_MS = 100` `:69`, `advanceSimulation` `:179-204`).
  - 데이터: `meta.rules.tickHz` 60(`src/data/sunshower_mvp.json:33`), `tickOrder`(`:36-44`), `playerRadiusPx` 8(`:53`), `hitInvulnerableMs` 650(`:125`), `simultaneousEnemyHits` `"highestDamageOnly"`(`:133`).
- **건드리면 안 되는 이유**: 판정은 원·선분·부채꼴 기하와 ms→틱 올림 변환, 같은 틱 안의 단계 순서로 정해진다(무적 650ms = 39틱, 근접 활성 9틱 동안 적마다 1회 접촉 등). 반지름·비교 연산·올림/내림·스윕·단계 순서·난수 소비 순서 중 하나만 바뀌어도 같은 시드의 던전 구성과 전투 결과가 달라진다. `sim/` 계층은 Phaser·DOM·`Math.random`·`Date` 에 의존하지 않는다(`src/sim/simTypes.ts:4`).
- **지키는 테스트**: `tests/sim.defense.test.ts`(8), `sim.player`(24), `sim.skill`(10), `sim.enemy`(28), `sim.boss`(9), `sim.room`(18), `sim.plan`(8, 같은 시드 + 같은 입력 → 같은 상태), `sim.tickOrder`(4), `sim.autopilot`(12), `sim.autopilotLimits`(26), `integration.runFlow`(4), `contracts.test.ts`(11, ms→틱·`Rng`), `contracts.imports`(27).
- **테스트 공백**: `advanceSimulation` 의 상수·누산기를 단언하는 테스트는 없다(`MAX_STEPS_PER_FRAME`·`MAX_FRAME_DELTA_MS`·`accumulatorMs` grep 0건). 일시정지 재개 직후 첫 프레임 delta 처리도 미확인(4.3).
- **Phase 2.0 과의 경계**: 렌더는 sim 상태를 읽기만 한다(`EntityLayer.syncPlayer` `src/render/EntityLayer.ts:270-307`, 애니 선택 `:295`). [저장소 밖] 새 SD 의 불투명 폭(소하 24px)은 판정 지름 16px 과 다르지만, 판정을 그림에 맞추려면 JSON(수정 금지)이나 sim 을 고쳐야 한다. 무적 표시는 `view.isPlayerInvulnerable()`(`src/sim/RunSimulation.ts:304`) → `playerFlashState`(`src/render/renderMath.ts:350`)로 표시만 바꿀 수 있는 자리다. PNG 로딩은 sim 이 시작되기 전 `BootScene` 에서 끝난다.

### 6.2 모바일 멀티터치 입력 영역

- **구간**: `src/systems/touch/touchLayout.ts`(`TOUCH_LAYOUT` `:46`, `computeTouchLayout` `:98`, `hitTestZone` `:157`), `src/systems/touch/stick.ts`(`stickMove` `:51`), `src/systems/touch/TouchInputState.ts`(`down` `:70`, `sample` `:121`, `consume` `:144`), `src/systems/touch/mergeInputs.ts`(`mergeInputs` `:56`), `src/systems/InputManager.ts`(`onPointerDown` `:267-271`, `onPointerUp` `:273-280`, `onPointerCancel` `:282-289`, `onTouchPointerDown` `:292-307`, `onPointerMove` `:310`, `sample` `:393-417`, `reset` `:439-445`, `setEnabled` `:451-456`, `cancelTouches` `:458-475`), `src/systems/GestureGuard.ts`(`:28`, 리스너 `:69-77`), `index.html`(`#app` `touch-action: none` `:34`, `[data-touch-scroll]` `:44-47`).
- **건드리면 안 되는 이유**: 손가락마다 역할(스틱·공격·스킬·상호작용)이 닿는 순간 정해져 뗄 때까지 바뀌지 않고, 아주 짧은 탭도 다음 `sample` 에서 pressed + held 한 번으로 보존된다. 배치 상수·스틱 히스테리시스(8px 시작/5px 정지)·래치 소비·포인터 캡처·`touch-action`·제스처 차단 중 하나만 바뀌어도 '스틱 + 공격 홀드 + 스킬 탭' 동시 입력이 깨지거나 짧은 탭이 사라지거나, 확대·스크롤·길게 누르기 메뉴 같은 브라우저 기본 동작이 되살아난다. 키보드도 같은 `sample()` 을 지나므로 PC 조작에 번진다.
- **지키는 테스트**: `tests/systems.touchLayout.test.ts`(42), `systems.touchStick`(19), `systems.touchInput`(25), `systems.inputMerge`(13), `systems.inputManager`(41), `systems.inputMode`(20).
- **테스트 공백**: `GestureGuard`, `index.html` 의 `touch-action`·`[data-touch-scroll]` 규칙, `TouchControlsView` 클래스, `touchControls.css` 는 테스트가 참조하지 않는다(`TouchControlsView.ts` 의 순수 함수 2개만 import). 던전 터치 연결이 없어 실제 던전 흐름을 지키는 테스트도 없다. 실기기 확인은 전혀 없다(4.7).
- **Phase 2.0 과의 경계**: `DungeonScene.create`(`src/scenes/DungeonScene.ts:117-162`) 한 메서드에 초상화 data URL 준비(`:145`), `HudView` 생성(`:154`), `InputManager` 생성(`:161`)이 붙어 있다. 미완료인 터치 연결과 초상화 작업이 같은 곳을 지나가므로 한쪽을 고칠 때 다른 쪽을 같이 확인한다. 캔버스 상호작용 배지 'E'(`src/render/DungeonRenderer.ts:127`)의 자리 고르기는 SD 표시 사각형을 피하므로 SD 크기·원점을 바꾸면 함께 움직인다.

### 6.3 저장 로직

- **구간**: `src/systems/SaveManager.ts` 전체 — 머리말 정책 `:1-53`, `SAVE_FORMAT_VERSION = 1` `:140`, `SAVE_BACKUP_SUFFIX` `:143`, `saveKeyFor` `:154-156`, `backupKeyFor` `:159`, `HubProgress` `:74-85`, `SaveData` `:87-91`, `sanitizeHub` `:455-467`, `sanitizeSave` `:470`, `applyHubPatch` `:582`, `SaveManager` 클래스 `:605`(`load` `:724`, `save` `:741`, `flush` `:751`, `transact` `:855`, `syncFromStorage` `:989`, `persist` `:1037`, `backupDiscardedOriginal` `:1058`). `src/systems/GameSession.ts`(`buyShownUpgrade` `:243` → `tryBuyShownUpgrade` `src/systems/Economy.ts:231`, `startRun` `:253`, `finishRun` `:287`, `consumePendingReturn` `:312`, `settle` `:368`). `src/main.ts` `installSaveFlushOnLeave` `:256-268`.
- **건드리면 안 되는 이유**: 이 경로는 (1) 읽기 실패와 빈 저장을 구별해 확인하지 못한 원본을 덮지 않고, (2) 런 보상을 정확히 한 번 정산하고, (3) 다른 탭의 변경과 구매 순간의 조건 변화를 같은 거래(`transact`) 안에서 대조한다. 키·버전·필드 모양이나 `transact`/`flush` 순서를 바꾸면 원본 손실·보상 이중 지급·낡은 화면으로 산 구매가 생길 수 있다. `SAVE_FORMAT_VERSION` 을 올리면 저장 키가 `.save.v2` 로 바뀌어 기존 `.save.v1` 은 읽지도 백업하지도 않는다(마이그레이션 없음, 3.7절·3.9절). `hub` 에 새 필드를 써도 `sanitizeHub` 가 알려진 5개 필드만 남겨 읽을 때 버린다.
- **지키는 테스트**: `tests/data.save.readFailure.test.ts`(90), `data.save.sync`(23), `data.save`(32), `data.session`(17), `data.session.persist`(14), `scene.hubShopTerms`(33) 외 3.10절 목록.
- **테스트 공백**: 테스트는 `environment: 'node'`(`vitest.config.ts:6`)에서 테스트 대역 `MemoryStorage` 로 돈다. 저장 테스트 머리말도 "실제 사용자 저장(localStorage)에는 접근하지 않는다"고 적는다(`tests/data.save.readFailure.test.ts:2-4`). `installSaveFlushOnLeave` 는 테스트 참조 0건이다. 모르는 필드를 보존하지 않는 동작을 직접 고정하는 테스트는 찾지 못했다(3.9절 11번).
- **Phase 2.0 과의 경계**: 아트 연결 경로(`src/render/` 전체, `AssetLoader`·`AssetManifest`·`TextureBridge`·`PlaceholderTextureFactory`·`textureKeys`·`placeholderArt`, `PortraitFrame`)는 `SaveManager`·`GameSession` 을 import 하지 않는다(grep 0건). 텍스처 교체만으로는 저장 코드를 지나가지 않는다. 표정·의상 같은 선택을 저장하려면 `HubProgress`·`SaveData`(`version: 1` 리터럴 타입 `:88`)·`sanitizeHub`·`defaultHub`(`:288`)·`applyHubPatch`·`SAVE_FORMAT_VERSION` 을 함께 바꿔야 한다.

### 6.4 텍스처 키·프레임·원점 계약

- **구간**: `src/systems/textureKeys.ts`(머리 주석 `:1-17`, `TextureKeys` `:19-21`, `AnimKeys` `:61-67`, `SpriteFrames` `:70-75`), `src/systems/AssetManifest.ts`(`ASSET_BASE_PATH` `:70`, `ASSET_FILE_MAP` `:89-91`, `ANIM_FPS` `:98-104`, `buildAssetManifest` `:255-283`), `src/systems/AssetLoader.ts`(`queue` `:45-67`, `finalize` `:72-107`, `checkLoadedSize` `:152-163`, `registerAnims` `:165-189`), `src/render/renderMath.ts`(`SPRITE_ORIGIN_Y` `:31-35`, `WALL_FRONT_LIP_PX` `:64`, `INTERACT_HINT_PLACEMENT` `:195-204`, `spriteAvoidBox` `:210-215`), `src/render/EntityLayer.ts:237-245`, `:295`, `src/render/HubBackdrop.ts:150-153`, `:988`, `:1103`, `src/scenes/DungeonScene.ts:79`(`TOAST_AVOID_AROUND_PLAYER_PX`), `src/systems/DataManager.ts:2201`(`checkTextureKeys`).
- **건드리면 안 되는 이유**: 텍스처 키는 데이터 id 에서 만들고 PNG 로 바꿔도 그대로여야 한다(`src/systems/textureKeys.ts:3-5`). 시트의 크기·프레임이 규격과 달라도 `AssetLoader` 는 경고만 하고 계속 돈다(`:155`, `:174-180`) — 잘못된 시트가 조용히 들어갈 수 있다. SD 기준점은 던전(0.75)과 허브(0.94) 두 곳에 따로 있고, 힌트 회피·알림 회피·위쪽 벽 앞단이 SD 표시 크기와 기준점에 기댄다. 키가 서로 겹치면 부팅 검증이 거부한다(`checkTextureKeys`).
- **지키는 테스트**: `tests/data.textureKeys.test.ts`(37), `data.textureKeyRules`(5), `render.renderMath`(25), `assets.environmentPalette`(13), `assets.vfxNames`(11).
- **테스트 공백**: SD 프레임 의미·fps·원점 값·프레임 수는 바꿔도 전체 테스트가 통과한다(5.5 '테스트가 지켜 주지 않는 값'). `AssetLoader` 의 `queue`/`finalize` 를 실행하는 테스트는 없고 원문 검사만 있다(`tests/assets.vfxNames.test.ts:154-158`). `EntityLayer`·`HubBackdrop`·`RoomLayer`·`TextureBridge` 는 테스트 참조 0건.
- **Phase 2.0 과의 경계**: Phase 2.0 의 중심 구역이다. 5.5 의 ②~⑤ 단계가 모두 여기를 지난다. 키·접두사·의존 방향을 바꾸면 깨지는 테스트는 5.5 표에 있다.

### 6.5 DOM UI 배율·초상화 표시·화면 기반

- **구간**: `src/config/layout.ts`(`WORLD_ZOOM = 2` `:12`, `computeLayout` `:36`), `src/ui/UIRoot.ts`(`syncToCanvas` `:208-241`), `src/render/DungeonRenderer.ts:108-111`(월드 뷰포트·줌), `index.html`(`--ss-safe-*` `:11-17`, `#game-container` `:49-55`, `#screen-layer` `:68-73`), `src/main.ts`(`installScreenFoundation` `:146-159`, `installScaleRefit` `:212-249`), `src/ui/PortraitFrame.ts`(`PORTRAIT_PIXEL_SCALE` `:31-38`, `computePortraitFit` `:56-82`, `snapPortraitFit` `:88-101`), `src/ui/ui.css`(`.ss-hud` 규칙 `:1396` 부터, HUD 초상화 `:1459-1471`, 컷인 `:2325-2355`), `src/ui/hubTouch.css`(`--ss-touch-min` `:17`), `src/systems/PauseController.ts`(`pauseScene` `:257-262`).
- **건드리면 안 되는 이유**: 좌표계가 셋이다 — 캔버스(설계 1280×720, `Scale.FIT`), `#ui-layer`(설계 px × `--ui-scale`), `#screen-layer`(화면 CSS px, 기기 안전 영역 반영). 캔버스는 기기 안전 영역만큼 들인 `#game-container` 안에서 맞춰지고, `UIRoot` 가 캔버스 사각형을 다시 읽어 `#ui-layer` 를 맞춘다(회전 때는 `installScaleRefit` 가 보정). 하나가 어긋나면 HUD 가 월드를 덮거나, 회전 뒤 DOM UI 와 캔버스가 어긋나거나, 손가락 대상이 화면 45px 아래로 줄어든다. 초상화 배율 규칙(허브 = 기기 픽셀 정수 배율, 결과·HUD = 꽉 채움)도 `--ui-scale`·`devicePixelRatio` 에 묶여 있다. `ui.css` 원문을 읽는 테스트가 5개 파일이고, `ui.css` 에 `data-input` 선택자를 넣지 않는 규칙이 테스트로 묶여 있다(`tests/ui.hubTouchCss.test.ts:67`). 일시정지는 Phaser 씬만 멈추고 DOM 타이머는 계속 돈다(4.4).
- **지키는 테스트**: `tests/render.portraitFit.test.ts`(12), `scene.dungeonHudCss`(6), `ui.hubTouchCss`(13), `systems.screenLayer`(7), `systems.pauseState`(18), `data.roomCount`(17, `ui.css`·`computeLayout` 으로 HUD 치수 재계산), `scene.hubKeys`(46, `ui.css` 를 읽는 검사 `:722`), `contracts.test.ts`(layout), `render.renderMath`(월드 뷰포트).
- **테스트 공백**: `UIRoot.syncToCanvas`(테스트는 `UiScaleInfo` 타입만 import), `installScaleRefit`, `installScreenFoundation`, `index.html`(어떤 테스트도 읽지 않음), `PauseController`·`PauseOverlay`·`GestureGuard`·`AudioUnlock`·`screen.css` 는 테스트 참조 0건. 회전·창 크기 반복은 1차 구현 기록 기준 브라우저 확인뿐이다.
- **Phase 2.0 과의 경계**: 초상화는 이 구역에서 그려진다(5.2). 세로 정렬·`image-rendering`·들어 올림 값은 테스트가 묶고 있다(5.5 '바꾸면 깨지는 테스트'). 미완료인 HUD 터치 배치도 `HudView`·`ui.css` HUD 규칙을 고친다. 휴대폰에서 새 아트를 볼 때는 가로 화면을 쓴다. 터치 중심 기기의 세로 화면에서는 회전 안내에서 멈추고 `quickStart` 가 '(부팅 중)' 경고와 함께 실패한다(4.4).

---

## 부록 A. 문서 작성 시점 검증 기록 (2026-12-19, 기준 커밋 `9420c4c`)

| 검증 | 명령 | 결과 |
|---|---|---|
| 기준 커밋 | `git rev-parse HEAD` | `9420c4c6d285a38f684317c0c27ee45943059bc4` |
| 작업 트리 (작성 전) | `git status --short` | 출력 없음(깨끗함) |
| 데이터 원본 | `sha256sum src/data/sunshower_mvp.json` | `02c4dca810a6ae6d0b1410ae8bd3cd39e96a895520c3149f3a919436e9cc4d85` (작성 전후 같음) |
| 타입 검사 | `npm run typecheck` (`tsc --noEmit`) | [실행] exit 0, 출력 없음, 약 5.7초 |
| 전체 테스트 | `npm test` (`vitest run`, vitest 5.1.2) | [실행] Test Files 53 passed (53), Tests 1314 passed (1314), Duration 8.90s. JSON 보고 형식으로 다시 돌려도 묶음 320개, 테스트 1314개 통과 |
| 빌드 | `npx vite build --outDir <저장소 밖 폴더> --emptyOutDir` (저장소 `dist/` 는 건드리지 않음) | [실행] vite v7.3.8, 91 modules transformed, built in 5.33s, exit 0, 경고 없음 |
| 작업 트리 (작성 후) | `git status --short` | `?? HANDOFF.md` 한 줄 |

빌드 산출물 크기 [실행]:

| 파일 | 크기 | gzip |
|---|---|---|
| `index.html` | 3.27 kB | 1.56 kB |
| `assets/Galmuri11-Bold-*.woff2` | 166.63 kB | — |
| `assets/Galmuri11-*.woff2` | 504.74 kB | — |
| `assets/index-*.css` | 47.41 kB | 10.06 kB |
| `assets/index-*.js` | 388.69 kB | 128.95 kB |
| `assets/phaser-*.js` | 1,207.94 kB | 332.12 kB |

경고·안내 목록 (자세한 원인은 4.10절):

- 타입 검사: 없음.
- 테스트: 실패·경고 0. Vitest 성능 안내 두 줄 `Isolate  53 workers spawned · ~100ms startup each …`, `at least ~1.67s faster with isolate: false …` 만 나온다.
- 빌드: 없음. 청크 크기 경고는 `chunkSizeWarningLimit: 2000`(`vite.config.ts:16`)으로 억제되어 있다.
- 개발 서버: `[vite] (client) Re-optimizing dependencies because lockfile has changed` 안내.
- 브라우저(헤드리스 Chromium): `GPU stall due to ReadPixels` GL 성능 메시지 4회(게임 코드 원인 아님, 실기기 미확인), 정지 중 `quickStart` 경고. 그 밖의 오류·요청 실패 0건.
- 정상 info 줄: `[DebugBridge] window.__SUNSHOWER__ 디버그 API 활성화`, `[AssetLoader] 텍스처 46개 준비 — PNG 0개, 플레이스홀더 46개`.

다시 확인하는 방법:

```bash
git status --short                      # 이 문서만 더했다면 '?? HANDOFF.md' 한 줄
sha256sum src/data/sunshower_mvp.json   # 02c4dca8… 이면 데이터 원본 그대로
npm run typecheck                       # 출력 없이 끝나면 정상
npm test                                # 53 files / 1314 tests passed
npx vite build --outDir <저장소 밖 폴더> --emptyOutDir   # npm run build 는 dist/ 를 덮어쓴다
```

## 부록 B. 함께 읽을 문서

| 문서 | 줄 수 | 읽을 곳 | 주의 |
|---|---|---|---|
| `README.md` | 550 | 빠른 시작 `:12`, 플레이 테스트 `:28`, 조작 `:33`, 게임 흐름 `:108`, 저장 데이터 `:129`, 데이터 검증 `:203`, **실제 아트로 교체하기 `:226`**, 디버그 `:242`, 디렉토리 구조 `:282`, 아키텍처 `:334`, 테스트 `:365`, 알려진 한계 `:425` | C 변경이 반영되지 않았다(4.9절) |
| `docs/IMPLEMENTATION_SPEC.md` | 794 | §0 공통 원칙 `:6`, §1 파일 소유권 `:17`, §2 시뮬레이션 규칙 `:53`, §3 데이터 계층 `:261`, **§4 에셋 계층 `:532`**, §5 입력·렌더 `:575`, §6 UI `:647`, §7 씬·통합 `:745`, §8 테스트 `:784` | §1·§5·§6·§7·§8 이 C 이전 상태다(4.9절) |
| `docs/PLAYTEST_CHECKLIST.md` | 284 | 0. 준비 `:15` ~ 20. 데이터 주도 확인 `:257`, **21. 실제 아트로 교체 `:275`**(21-1 `:279`) | 111개 항목(필수 88개) 중 C 항목은 없다. 머리말의 '일시정지 없음' 서술(`:13`)은 지금 코드와 다르다 |
| `public/assets/README.md` | 268 | **§1 교체 방법 `:17`, §2 로드 실패 동작 `:38`, §3 공통 규칙 `:52`, §4 권장 폴더 `:115`, §5 텍스처 키 목록(46개) `:131`**, §6 전체 교체 예시 `:230`, §7 연출 이름 목록 `:249` | §3 의 "안티에일리어싱 없이"(`:54`)는 제공 LD 의 반투명 가장자리와 다르다(5.4.8) |
