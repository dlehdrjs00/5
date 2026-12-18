# 여우비가 그칠 때까지 (Until the Sunshower Ends) — Phase 1 MVP

수상도시의 찻집 **물거울 찻집**을 거점으로, 두 소녀 **소하**(근접·돌파)와 **연하**(원거리·기동) 중 한 명이
수면 아래 **거울 미궁**으로 내려가 날씨의 조각을 모아 오는 탑다운 액션 로그라이트의 첫 플레이어블 빌드입니다.

- 스택: **TypeScript(strict) + Phaser 3.90 + Vite 7**, 테스트는 **Vitest 5**
- 단일 진실 원천(SSOT): [`src/data/sunshower_mvp.json`](src/data/sunshower_mvp.json)
  — 캐릭터 스탯, 무기 8종, 적 4종, 보스 패턴, 던전 방 순서·좌표, 강화, 대사가 모두 이 파일에서 나옵니다.

---

## 빠른 시작

요구 사항: **Node.js 22.12+ 또는 24+** (23·25 는 Vitest 5 미지원), npm.
`package.json` 의 `engines.node` 는 설치되는 Vite 7(`^20.19.0 || >=22.12.0`)과 Vitest 5(`^22.12.0 || ^24.0.0 || >=26.0.0`)가
함께 지원하는 범위인 `^22.12.0 || ^24.0.0 || >=26.0.0` 이고, 이 밖의 버전에서는 `npm install` 이 `EBADENGINE` 경고를 냅니다.

```bash
npm install        # 의존성 설치
npm run dev        # 개발 서버 (http://localhost:5173)
npm test           # 단위/시나리오 테스트 (vitest run)
npm run build      # 타입 검사 + 프로덕션 빌드 (dist/)
npm run preview    # 빌드 결과 미리보기 (http://localhost:4173)
npm run typecheck  # 타입 검사만
npm run test:watch # 테스트 감시 모드
```

## 플레이 테스트

사람이 직접 플레이하며 확인할 항목은 [1차 플레이 테스트 체크리스트](docs/PLAYTEST_CHECKLIST.md)에 정리되어 있습니다.
이미 알고 있는 제약은 아래 [알려진 한계](#알려진-한계)에 모아 두었으니, 플레이 중 이상해 보이는 동작은 먼저 그 목록과 견줘 보세요.

## 조작

### 던전

| 동작 | 기본 키 (`meta.rules.defaultKeys`) | 보조 입력 |
| --- | --- | --- |
| 이동 | `W` `A` `S` `D` | — |
| 기본 공격 (누르고 있으면 연속) | `J` | `Space`, 마우스 왼쪽 클릭 |
| 스킬 | `K` | `Shift` |
| 상호작용 (문 / 무기 줍기) | `E` | — |

- 조준은 자동입니다. 가장 가까운 적(가장자리 거리 기준)을 노리고, 원거리 무기는 대상이 없으면 쏘지 않습니다.
- 무기는 **기본 무기(고정) + 루팅 무기 1개**(`dungeon.loot.maxLootWeapons`)입니다. 루팅 무기는 MP 가 충분할 때 쓰이고,
  부족하면 그 공격만 기본 무기로 나갑니다. `maxLootWeapons` 를 0 으로 두면 바닥 무기를 집을 수 없습니다.

### 물거울 찻집 (허브)

마우스 없이 키보드만으로도 모두 조작할 수 있고, 키는 화면에 키캡으로 표시됩니다.

| 동작 | 키 | 언제 |
| --- | --- | --- |
| 이전 / 다음 캐릭터 선택 | `A` / `D`, `←` / `→` | 항상 (끝에서 멈춤, 선택이 바뀌면 선택 대사) |
| 선택한 캐릭터와 대화 | `J` | 항상 (초상화 클릭과 같은 허브 대사 한 줄) |
| 강화 상점 서랍 열기 | `Q` | 서랍이 닫혀 있을 때 |
| 출격 | `E` | 서랍이 닫혀 있을 때 (아래 출격 키 규칙). 출격 버튼 클릭은 즉시 |
| 서랍 안 항목 고르기 | `W` / `S`, `↑` / `↓` | 서랍이 열려 있을 때 (끝에서 반대쪽으로 순환) |
| 고른 항목 강화 | `E`, `Enter` | 서랍이 열려 있을 때 (출격하지 않음) |
| 서랍 닫기 | `Q`, `Esc` | 서랍이 열려 있을 때 |

- 서랍 상태(닫힘·열림)마다 데이터 키(`defaultKeys` 의 이동·공격·상호작용 키)를 먼저 묶고, 허브 보조 키
  (`src/systems/hubKeys.ts` 의 `HUB_AUX_KEYS`: `←`/`→`, `Q`, `Esc`, `↑`/`↓`, `Enter`·`NumpadEnter`)는 데이터 키와 겹치지 않는 것만 더합니다.
- 숫자패드 `Enter` 도 강화 확정 키입니다. 본체 `Enter` 와 같은 동작에 함께 묶여 있는 동안에는 키캡을 `Enter` 하나로 보여 줍니다
  (`src/scenes/hubViewModel.ts` 의 `HUB_KEYCAP_TWINS`).
- 대사가 나오는 동안에는 대화창이 키를 먼저 받으므로 허브 키는 동작하지 않습니다.
- 대화(`J`)와 강화(`E`·`Enter`) 확정은 허브가 조작 가능해진 뒤 0.7초(`HUB_INPUT_GUARD.settleMs`) 동안 받지 않습니다.
  선택·서랍 열기/닫기·고르기는 바로 동작합니다.

**출격 키 규칙** — `E` 로 출격하려면 다음을 모두 만족해야 합니다 (결과 화면·대사를 넘기던 연타가 곧바로 재출격으로 새지 않게).

1. 강화 상점 서랍이 닫혀 있다. 열려 있으면 `E` 는 강화입니다.
2. 허브가 조작 가능해진 뒤(입장 대사·연출이 끝난 뒤) 0.7초(`HUB_INPUT_GUARD.settleMs`)가 지났다.
3. 귀환 정산 배너가 사라졌다. 배너는 입장 대사가 끝나고 약 2.4초(`HubScene` 의 `HUB_FX.returnBannerHoldMs`) 뒤에 사라집니다.
4. 연타가 멈췄다. 마지막으로 누른 출격 키에서 0.4초(`HUB_INPUT_GUARD.departQuietMs`) 이상 지난 뒤 새로 누른 입력만 받습니다.
   위 조건 때문에 버려진 입력도 시각을 남기므로 `E` 를 계속 누르면 출격하지 않고, 손을 멈췄다가 다시 누르면 출격합니다.
   키를 누르고 있을 때의 자동 반복은 입력으로 치지 않습니다.

출격 버튼 클릭은 이 규칙 없이 바로 출격합니다. 출격 키캡이 흐리면 위 조건 때문에 아직 `E` 출격을 받지 않는 상태입니다.
선택한 캐릭터가 없으면(첫 방문·저장 초기화 직후) 출격 버튼이 비활성이고(키캡도 비활성 색) `E` 는 선택 안내만 띄웁니다.

### 대화창 · 결과 화면

| 동작 | 키 | 마우스 |
| --- | --- | --- |
| 대사 진행 (타자 중이면 전체 표시) | `Space`, `Enter`, `E`, `J` | 대화창 클릭 |
| 대사 건너뛰기 (`hub.dialoguePolicy.skipAllowed` 일 때) | `Esc` | 건너뛰기 버튼 |
| 결과 화면 확인 → 찻집으로 | `Enter`, `Space`, `E` | 확인 버튼 |

- 대화창 기본 진행 키는 `Space`·`Enter`·`NumpadEnter`(`DIALOGUE_DEFAULT_ADVANCE_CODES`)이고, 허브가 데이터의 상호작용·공격 키
  (`defaultKeys.interact`·`attack`)를 더합니다(`hubDialogueAdvanceCodes`).
- 결과 화면 확인 키는 UI 공용 키 `Enter`·`NumpadEnter`·`Space` 에 상호작용 키를 더한 것이고(`buildResultConfirmKeys`),
  버튼 키캡도 상호작용 키 라벨입니다. 결과 화면이 뜬 직후 0.4초(`ResultOverlay` 의 `inputGuardMs` 기본값)는 입력을 받지 않습니다.

**키 바꾸기** — `meta.rules.defaultKeys` 를 고치면 던전·허브·대화창·결과 화면의 키가 함께 바뀝니다.
쓸 수 있는 키(`KeyboardEvent.code` 허용 목록)와 제외 키, 허브 보조 키를 가리는 조합(예: `interact`·`attack`·`move[1]`·`move[3]` 을
`KeyQ` 로 두면 허브에서 상점을 열 키가 없어 부팅 검증에서 거부)은 [명세 §3.1](docs/IMPLEMENTATION_SPEC.md) 에 있습니다.
숫자패드 키도 쓸 수 있고, 키캡·힌트에는 본체의 같은 글자 키와 구분되게 `Num` 으로 시작하는 라벨로 표시됩니다(`src/systems/InputManager.ts` 의 `keyLabel`):
`Num0`~`Num9`, `Num+`(`NumpadAdd`), `Num-`(`NumpadSubtract`), `Num*`(`NumpadMultiply`), `Num/`(`NumpadDivide`), `Num.`(`NumpadDecimal`),
`NumEnter`(`NumpadEnter`). 본체 `Enter` 는 `Enter` 입니다. 데이터 키가 본체 `Enter` 를 다른 동작에 쓰면(예: `attack` 을 `Enter` 로) 허브 서랍의 강화 키캡은
남은 숫자패드 `Enter` 를 `NumEnter` 로 보여 줍니다(강화 `E`·`NumEnter`, 대화 `Enter`).

## 게임 흐름

1. **물거울 찻집 (HubScene)** — 출격할 캐릭터를 고릅니다. 고르지 않은 쪽은 찻집 지킴이가 되어 다음 방문의 기본 선택이 됩니다(첫 방문은 선택 없음).
   허브 입장·선택·출격 직전·귀환 때 상황에 맞는 대화가 VN 대화창으로 나오고, 초상화를 누르면(키보드는 `J`, 선택한 캐릭터) 캐릭터가 말을 겁니다.
   **날씨의 조각**으로 영구 강화 3종(최대 HP, 방어막 회복 대기 단축, 최대 MP)을 살 수 있습니다.
2. **수면 아래 거울 미궁 (DungeonScene)** — `시작 → 일반 전투 → 보물 → 남은 일반 전투 → 보스` 순서입니다(`dungeon.order`).
   일반 전투 방 수는 런마다 `dungeon.normalCountOptions` 에서 `normalCountWeights` 가중치로 뽑고, 보물 방은 일반 전투 방
   `dungeon.treasureAfterNormal` 개 뒤에 옵니다. 각 방의 출구는 동쪽 또는 북쪽 중 하나(`dungeon.routeSteps`)이며 되돌아갈 수 없습니다.
   방의 적을 모두 쓰러뜨리면 문이 열립니다. HUD 의 방 번호는 시작·보물·보스 방을 포함한 전체 방 기준입니다.
3. **보스 '물거울 이무기 운슬'** — `boss.cycle` 의 패턴을 순환하고, HP 가 `boss.phase2AtOrBelowHp` 이하가 되면 현재 패턴을 마친 뒤 2페이즈로 강해집니다.
4. **결과와 정산** — 보스를 쓰러뜨리면 클리어, HP 가 0 이 되면 패배입니다. 런이 끝나는 순간 결과가 저장에 기록되고(`hub.pendingReturn`),
   잠깐의 연출 뒤 결과 화면이 뜹니다. 확인하면 찻집으로 돌아가고, 이번 탐험에서 얻은 조각 × 보존율
   (`hub.economy.reward.clearRetention`·`deathRetention`, 내림)이 **한 번** 지급되며 귀환 정산 배너가 보입니다.
   - 결과 화면과 귀환 배너의 **'정리한 전투 방 n / m'** 에서 m 은 이번 런의 전투 방 수 = 일반 전투 방 수 + 보스 방 1 입니다(시작·보물 방 제외).
   - 결과 화면에서(또는 결과 화면이 뜨기 전 연출 중에) 새로고침하거나 탭을 닫아도 결과는 남아 있어, 다음 찻집 입장(또는 다음 출격) 때 한 번 지급됩니다.
     저장소를 읽고 쓸 수 있을 때의 이야기입니다. 결과를 기록한 순간 저장하지 못했고 결과 화면이 뜰 때까지도 저장되지 않았으면 결과 화면 위에 찻집과 같은
     저장 경고 토스트가 뜨고, 그 결과는 새로고침하면 사라질 수 있습니다(아래 '저장 데이터'의 **결과 화면의 저장 경고**와 **페이지를 떠날 때**).
   - 런 도중(결과가 정해지기 전) 새로고침하거나 탭을 닫으면 그 런은 버려집니다(보상 없음). 지킴이 기록은 출격할 때 이미 저장되므로
     다음 방문의 기본 선택은 그 런의 지킴이입니다.
   - 루팅 무기는 런 밖으로 가져오지 않습니다(`dungeon.loot.discardEquippedLootOnReturn`).

## 저장 데이터

- 브라우저 `localStorage` 의 `sunshower_mvp.save.v1` 키(`meta.id` + `.save.v1`)에 저장합니다. 항목은 지갑(날씨의 조각)과 강화 단계
  (`hub.economy.saveDefault` 의 키), 직전 지킴이·마지막 선택, 대사 순환 위치, **정산을 기다리는 귀환 결과**(`hub.pendingReturn`)입니다.
- 허브 강화 상점 서랍 아래의 **저장 초기화** 버튼으로 지울 수 있습니다(확인 후 허브 재시작).
- **손상 복구**: 값 일부가 비정상이면 그 값만 고치고(지갑·강화 단계의 소수는 내림, 나머지는 기본값), 저장 전체를 해석할 수 없으면
  (JSON 파싱 실패·버전 불일치 등) 기본값으로 시작하되 덮어쓰기 전에 원본을 `sunshower_mvp.save.v1.backup` 키에 보관합니다.
  복구했으면 허브에 안내 토스트를 한 번 띄웁니다(원본을 보관했으면 그 사실도 알립니다). 고친 내용은 콘솔 경고에도 남습니다.
- **저장할 수 없을 때**: `localStorage` 에 접근할 수 없거나(접근이 예외를 던지거나 `localStorage` 가 없는 환경) 저장 쓰기가 예외로
  실패하면 「진행을 저장할 수 없어요 — 이번 세션에만 기록돼요」 경고 토스트를 띄웁니다. 원인이 저장소 읽기 실패면 아래 원본 보호 문구로 뜹니다.
  경고는 찻집에서는 원인과 관계없이 페이지당 한 번이고, 결과 화면에서는 아래 **결과 화면의 저장 경고**대로 런마다 한 번입니다.
  이때 진행은 이번 세션의 메모리에만 있어 새로고침하면 사라질 수 있습니다. `localStorage` 를 쓸 수 없는 환경(메모리 저장소)의 진행은 새로고침하면 사라지고,
  쓰기가 실패한 진행은 다음 저장 확인이나 페이지를 떠날 때 다시 써 보아 그때 쓰이면 남습니다(그사이 다른 탭이 저장을 바꿨으면 그 저장을 따릅니다).
  [저장 초기화] 에서 기록 지우기만 실패하면 다음 저장 확인(다시 열린 찻집에 들어올 때)에서 초기화한 상태를 써 보고, 그 쓰기가 성공하면 토스트 없이
  콘솔 경고만 남습니다. 다만 그 확인에서 원본이 그사이 바뀌었거나, 처음부터 저장을 읽지 못했는데 남아 있는 저장이 있으면(또는 그동안 다른 탭의
  저장 알림을 받았으면) 아래 '복구는 원본 우선'처럼 초기화 대신 원본을 따릅니다. 게임은 실제 접근·읽기·쓰기 결과만 보고 판단합니다 — 어떤 브라우저
  설정(저장소 차단, 시크릿 창 등)이 여기에 해당하는지는 브라우저마다 다르고, 저장소가 정상으로 동작하면 경고는 뜨지 않습니다.
- **저장을 읽지 못할 때(원본 보호)**: 저장이 아직 없는 것(`getItem` 이 `null` — 처음 시작. 규격 밖 저장소가 돌려준 `undefined` 도 같이 봅니다)과
  저장소에서 읽기 자체가 실패한 것(`getItem` 이 예외를 던짐. 규격 밖 저장소가 글자로 바꿀 수 없는 값을 돌려준 것도 같이 봅니다)을 구별합니다.
  앞의 것은 정상이라 기본값으로 시작하고 첫 변경 때 새 저장을 씁니다.
  뒤의 것이면 남아 있는 저장(원본)을 덮어쓰거나 지우지 않고, 진행은 이번 세션의 메모리에서만 이어 가며(읽기가 돌아오지 않은 채 새로고침하면 사라집니다),
  찻집에 「저장된 진행을 읽을 수 없어요 — 원본은 건드리지 않고 이번 세션에만 기록돼요」 경고 토스트를 띄웁니다. 시작할 때부터 읽지 못했으면
  임시 기본값(첫 방문 상태)으로 보이지만, 그 값이 원본을 덮지는 않습니다.
  - **복구는 원본 우선**: 저장소를 확인할 때마다(저장할 때, 찻집에 들어올 때, 다른 탭의 저장 알림, 페이지를 떠날 때) 읽기가 다시 되면 원본부터 확인합니다.
    원본이 이 세션이 마지막으로 읽거나 쓴(저장 초기화로 지운 것 포함) 그대로면 그동안의 진행을 그 원본 위에 이어 그 자리에서 한 번에 기록합니다.
    그렇게 확인한 뒤 이번 변경이 오류로 취소되더라도 그동안의 진행은 그 자리에서 기록합니다.
    처음부터 읽지 못했어도 남아 있는 저장이 없으면(새로 시작한 경우) 덮을 원본도 두 번 정산할 결과도 없으므로 똑같이 이어 기록합니다.
    다만 그동안 다른 탭의 저장 알림(같은 저장이 바뀌었거나 저장소 전체를 비움)을 한 번이라도 받았으면, 그 '저장 없음'은 다른 탭이 저장을 초기화한
    결과일 수 있으므로 이어 기록하지 않고 원본(저장 없음)을 따릅니다 — 다른 탭의 초기화를 이 세션의 진행으로 되돌리지 않습니다.
    그 밖에 그사이 원본이 바뀌었거나(다른 탭) 처음부터 읽지 못했는데 남아 있는 저장이 있으면 원본을 따르고, 기록하지 못한 이 세션의 진행은 버립니다(콘솔 경고).
    찻집의 기본 선택(지난 지킴이)과 대사 순서도 이렇게 확인한 원본을 기준으로 정하고, 원본을 다시 읽어 찻집 화면을 다시 그릴 때도 그 기본 선택이 보입니다.
    버려지는 범위는 아래 [알려진 한계](#알려진-한계)에 있습니다.
  - **이중 지급 없음**: 정산을 기다리던 귀환 결과는 저장에 기록되는 쪽에서만 정산됩니다. 이 세션의 진행이 버려지면 원본에 남은 결과가
    다음 입장·출격에서 한 번 정산되므로, 같은 결과의 조각이 두 번 들어가지 않습니다.
  - **저장 초기화는 지웁니다**: 확인 창에서 승인한 [저장 초기화] 는 자동 저장이 아니라 사용자가 고른 동작이므로, 읽기 실패 중에도 저장을 지웁니다.
    이 세션이 읽지 못한 손상 원본은 백업하지 못한 채 지웁니다(아래 [알려진 한계](#알려진-한계)).
- **결과 화면의 저장 경고**: 런이 끝나면 결과를 곧바로 저장에 기록하고(`hub.pendingReturn`) 약 1초 뒤 결과 화면이 뜹니다. 결과를 기록한 순간
  저장하지 못했으면(위의 메모리 저장소·쓰기 실패·읽기 실패로 보류) 결과 화면 위에 찻집과 같은 경고 토스트를 같은 문구로 5.2초 띄웁니다(결과 화면마다 한 번).
  다만 그 1초 사이에 결과가 저장소에 기록되면(읽기가 돌아와 이어 기록하는 등) 띄우지 않습니다. 기록한 순간이든 그 1초 사이든 결과가 저장소에
  기록됐으면, 그 뒤 읽기가 다시 실패한 것만으로는 띄우지 않습니다. 기록되기 전에 원본을 따르며 결과가 버려졌으면(위 '복구는 원본 우선') 기록한 순간의 경고를
  그대로 띄웁니다. 경고가 뜨면 그 런의 결과가 저장되지 않았다는 뜻이라, 결과 화면에서 새로고침하거나 창을 닫으면 그 결과는 사라질 수 있습니다.
  이 토스트는 결과 패널의 제목을 가리지 않게 던전의 평소 알림 자리보다 위에 뜹니다.
- **페이지를 떠날 때**: 새로고침·탭 닫기·다른 탭이나 앱으로 전환할 때(`pagehide`, 탭이 가려지는 `visibilitychange`) 아직 기록하지 못한 진행이 있으면
  저장소를 한 번 더 확인해 위 '복구는 원본 우선'대로 처리합니다 — 읽기가 돌아왔고 원본이 그대로면(처음부터 저장이 없었던 경우 포함 — 그동안
  다른 탭의 저장 알림을 받았으면 제외) 기록하고, 그 밖에는 원본을 따르며, 읽기가 아직 실패하면 쓰지 않습니다. 쓰기가 실패했던 진행도 이때
  다시 써 봅니다. 기록할 것이 없으면 저장소를 읽지도 않습니다.
- **여러 탭**: 같은 브라우저의 탭들은 같은 저장을 공유하고, 다른 탭에서 바뀐 지갑·강화는 허브 화면에 바로 반영됩니다.
  모든 저장은 그 순간의 최신 저장 위에 고쳐 쓰므로 번갈아 저장해도 값이 되돌아가지 않습니다. 다만 브라우저가 다른 탭의 변경을
  조금 늦게 전하기 때문에 **두 탭이 거의 동시에(수십 ms 안) 저장하면 한쪽 변경이 사라질 수 있습니다.** 여러 탭에서 동시에 플레이하는 것은 권장하지 않습니다.

## 데이터 검증

부팅할 때 `validateGameData`(`src/systems/DataManager.ts`)가 JSON 전체를 검사합니다. 문제가 있으면 게임을 시작하지 않고
'게임 데이터를 불러오지 못했습니다' 화면에 `경로: 설명` 목록을 보여 줍니다(개발자 도구 콘솔에도 출력).

- 구조: 필수 키, 알 수 없는 키(오타 포함), 타입, 범위
- 정의 id: 객체 키로 쓸 수 없는 예약 이름은 id 로 받지 않음 — `__proto__`·`prototype`·`constructor` 와 `toString`·`valueOf` 처럼
  `Object.prototype` 이 물려주는 이름(통화·강화·캐릭터 id 는 저장 데이터의 키가 됩니다)
- 교차 참조: 캐릭터·무기·적·보스 패턴·강화·대사의 id 와 규칙 간 일치(`tickOrder` ↔ 플래그, 공격 한 주기 > 0 등)
- 지원 값 고정: 구현되지 않은 값은 '지원하지 않는 값' 오류(예: `dungeon.returnAllowed`, 0 또는 1 만 받는 횟수·칸 수)
- 일반 전투 방 수: `dungeon.normalCountOptions` 의 각 값은 0 이상 `MAX_NORMAL_ROOMS`(`src/systems/DataManager.ts`, 지금 10) 이하 정수.
  게임 수치가 아니라 HUD 상단 바(방마다 진행 핍 + 보스 HP 바)가 감당하는 범위이고, 근거는 명세 §3.1 '일반 방 수 상한'에 있습니다
- 바닥 무기 자리: `dungeon.loot.rollsPerRoom` 은 일반 방을 정리했을 때 떨어지는 무기가 모두 방 안에 놓이는 횟수까지만 받습니다.
  고정 숫자가 아니라 방 폭·`defaultFloorPositionPx`·간격(`src/sim/lootSlots.ts` 의 `FLOOR_ITEM_SPREAD_PX`)에서 계산합니다(동봉 수치에서는 0~11)
- 저장·정산 수량: 0 이상 안전 정수와 한 런 보상 누계 상한
- 텍스처 키: 데이터 id 로 만든 텍스처 키가 다른 텍스처 키와 겹치면 거부합니다. 지금 생길 수 있는 경우는 원거리 무기의 id 가 `enemy` 일 때
  (`proj.enemy` = 적 탄 공용 키) 하나이고, 원본 데이터에 다른 구조·교차 참조 문제가 없을 때만 검사합니다
- 강화 적용 사본: 업그레이드마다 단독 레벨 1~최대, 그리고 전부 최대로 적용한 런 데이터도 구조·교차 참조 규칙으로 다시 검사
  (그 밖의 구매 조합은 아래 '알려진 한계')
- 키: `defaultKeys` 허용 목록·중복·보조 키 충돌, 허브 보조 키 가림

전체 목록과 이유는 [docs/IMPLEMENTATION_SPEC.md](docs/IMPLEMENTATION_SPEC.md) §3.1 에 있습니다.

## 실제 아트로 교체하기

모든 그림은 지금 JSON 의 `palette` / `color` / `vfxColor` 로 만든 플레이스홀더 픽셀아트입니다. 던전 타일·문·허브 구조물 색도
캐릭터 `palette`(dark 평균, 가장 차가운/따뜻한 accent, outfit 평균)에서 파생합니다(`deriveEnvironmentPalette`,
[`public/assets/README.md`](public/assets/README.md) §3-1).
`public/assets/` 에 PNG 를 넣고 `src/systems/AssetManifest.ts` 의 `ASSET_FILE_MAP` 에 `'portrait.soha': 'portraits/soha.png'` 처럼 한 줄을 추가하면
같은 키의 플레이스홀더가 즉시 대체됩니다. 키·크기·프레임 규격과 연출 이름(`vfx`) 목록은 [`public/assets/README.md`](public/assets/README.md) 를 보세요.

- **화면 배율**: 캔버스(1280×720)는 `Scale.FIT` 으로 창에 맞춰 연속 배율로 늘어나므로 **1280×720 과 그 정수배 창에서만 화면 픽셀까지 정수배**입니다.
  그 밖의 창 크기(예: 1366×768)에서는 텍셀 폭이 1~3px 로 섞여 보일 수 있습니다. 허브 LD 초상화만 예외로 기기 픽셀 정수 배율에 맞춰 그리므로,
  창 크기에 따라 프레임보다 조금 작게 가운데에 놓일 수 있습니다(`public/assets/README.md` §3·§5-1).
- **연출 이름**: `weapons[].vfx`·`skill.vfx`·대시 스킬 `clearVfx` 는 `src/systems/textureKeys.ts` 의 목록에 있는 이름만 전용 연출로 그리고,
  모르는 이름은 부팅 때 콘솔 경고를 남긴 뒤 기본 연출로 그립니다.
- **빌드 산출물**: Vite 는 `public/` 을 그대로 복사하므로 교체 안내 문서 `public/assets/README.md` 도 `npm run build` 때
  `dist/assets/README.md` 로 함께 나갑니다. 게임은 이 파일을 읽지 않으므로 해롭지 않고, 배포물에서 빼려면 빌드 뒤 `dist/assets/README.md` 만 지우면 됩니다.

## 디버그

개발 서버(`npm run dev`)에서는 항상, 빌드 결과에서는 주소에 `?debug=1`(또는 `?debug=true`)을 붙이면 브라우저 콘솔에 `window.__SUNSHOWER__` 가 생깁니다.

```js
__SUNSHOWER__.quickStart('soha')          // 허브를 건너뛰고 바로 출격 ('yeonha', 시드 지정 가능)
__SUNSHOWER__.state()                     // 현재 런 요약 (방, HP/방어막/MP, 적, 보스 …)
__SUNSHOWER__.cmd({ type: 'setGodMode', on: true })
__SUNSHOWER__.cmd({ type: 'killAllEnemies' })
__SUNSHOWER__.cmd({ type: 'damageBoss', amount: 300 })
__SUNSHOWER__.setAutopilot(true)          // 자동 조종 (결정론적 봇, src/sim/autopilot.ts)
__SUNSHOWER__.setSpeed(8)                 // 시뮬레이션 배속 (1~16)
__SUNSHOWER__.save()                      // 저장 데이터 사본 (정산 대기 결과 hub.pendingReturn 포함)
__SUNSHOWER__.grantCurrency(40)           // 상점 시험용 조각 지급, 반환값은 잔액
__SUNSHOWER__.resetSave()                 // 저장 초기화 후 허브로
```

- `cmd` 는 `teleportPlayer`·`setPlayerHp` 도 받습니다(`src/sim/simTypes.ts` 의 `SimDebugCommand`).
- `grantCurrency` 는 소수를 내림하고 음수·비정상 값은 0 으로 보며, 잔액은 안전 정수 상한(`Number.MAX_SAFE_INTEGER` = 2^53 − 1)에서 멈춥니다.
- 자동 조종은 장착할 수 있는 바닥 무기만 주우러 갑니다. `dungeon.loot.equipOnInteract` 가 false 이거나 `maxLootWeapons` 가 0 이면
  바닥 무기를 지나쳐 문으로 가고, `replaceDestroysOld` 가 false(바꾼 무기를 그 자리에 내려놓음)면 루팅 무기가 없을 때만 주우러 갑니다.
  동봉 데이터에서는 떨어진 무기를 줍고 런을 끝까지 진행합니다. 멈추는 거리와 상호작용을 누르는 거리가 동봉 수치에 맞춘 코드 상수
  (`src/sim/autopilot.ts` 의 `AUTOPILOT_TUNING`)라서 데이터를 바꾸면 아래 두 한계가 생길 수 있습니다. 둘 다 동봉 데이터에서는 생기지 않습니다
  (같은 파일 머리말의 '알려진 한계', 재현 `tests/sim.autopilotLimits.test.ts`).
  - **문 앞 교체 반복**: 문 앞에서 누른 상호작용은 게임 규칙대로(바닥 무기 → 문 순서) 범위 안의 바닥 무기를 먼저 집습니다. `replaceDestroysOld` 가 false 이고
    드롭 자리(`defaultFloorPositionPx`)를 문 가까이 둔 데이터에서는, 루팅 무기를 든 채 문 앞에서 무기 교체만 되풀이해 방을 나가지 못할 수 있습니다.
  - **범위 밖 정지**: 줍기 범위(`dungeon.loot.interactRangePx`)나 문 범위(`dungeon.doorInteractRangePx`)를 자동 조종이 멈추는 거리
    (`lootStopPx`·`doorStopPx`)보다 좁힌 데이터에서는 대상 앞에 서서 누르기만 하며 멈출 수 있습니다. 벽에 붙은 자리의 무기라 그 거리까지
    다가가지 못할 때도, 닿은 자리가 줍기 범위 밖이면 같습니다. 플레이어 반지름(`meta.rules.playerRadiusPx`)을 키워 벽에 막힌 자리가 문 중심에서
    상호작용을 누르는 거리(`interactReachPx`)보다 멀어지면, 문 범위 안이어도 누르지 않고 멈춥니다(동봉 문 자리에서는 반지름 46 초과.
    사람은 그 자리에서 `E` 로 지나갈 수 있습니다).
- E2E 자동화: 허브 화면 `.ss-screen[data-screen="hub"]` 의 `data-phase`(`arriving` | `idle` | `dialogue` | `departing` | `leaving`)로
  진행 단계를, `data-depart-key`(`ready` | `wait`)로 지금 `E` 를 한 번 누르면 출격 절차가 시작되는지를 알 수 있습니다.
  `ready` 는 위 '출격 키 규칙'을 모두 만족하고 **선택한 캐릭터가 있을 때만** 됩니다. 한 번도 출격하지 않은 저장(첫 방문·저장 초기화 직후)은
  허브에 들어올 때 선택이 없어 계속 `wait` 이므로 먼저 캐릭터를 고르세요(`.ss-hub__col[data-character="<id>"] .ss-hub__select` 클릭 또는 `A`/`D`).
  `E` 로 출격하려면 `ready` 를 기다린 뒤 `E` 를 한 번 누르세요. 이미 `E` 를 눌렀다면 마지막 입력 뒤 0.4초가 지나야 `ready` 가 되므로,
  `E` 를 계속 누르면서 기다리면 `ready` 가 오지 않습니다(의도한 동작). 강화 상점 서랍을 여닫으면(키, `.ss-hub__shop-toggle`·`.ss-hub__shop-close`
  버튼 모두) 값이 그 자리에서 따라 바뀌므로 — 열리면 `wait`, 닫히면 나머지 조건에 따라 `ready` — 버튼을 누른 바로 다음에 읽어도 됩니다.
  출격 버튼 `.ss-hub__depart-btn` 클릭에는 가드가 없습니다(선택한 캐릭터가 없으면 버튼이 비활성입니다).

## 디렉토리 구조

```
index.html                   # #app > #game-container(캔버스) + #ui-layer(DOM UI)
src/
  main.ts                    # 진입점: 데이터 검증 → 레이아웃 → Phaser.Game → UIRoot → DebugBridge (검증 실패 시 DOM 오류 화면)
                             # 페이지를 떠날 때(pagehide·숨김 전환)는 기록하지 못한 저장 변경을 한 번 더 확인(SaveManager.flush)
  data/sunshower_mvp.json    # SSOT 게임 데이터
  types/gameData.ts          # JSON 과 1:1 대응하는 엄격한 타입
  config/layout.ts           # 화면 레이아웃 (1280×720 = 방 480×288 × 2배 + HUD 여백)
  core/Rng.ts                # 시드 난수 (mulberry32)
  sim/                       # 결정론적 60Hz 전투 시뮬레이션 (Phaser·DOM·Math.random·실제 시간 없음)
    RunSimulation.ts         #   한 런의 상태 + step(input) → SimEvent[]
    DungeonPlanner.ts        #   방 순서·출구 방향·로스터 계획
    player.ts enemyAI.ts bossAI.ts projectiles.ts combat.ts rooms.ts targeting.ts telegraphs.ts
    simTypes.ts time.ts geometry.ts internalTypes.ts
    lootSlots.ts             #   바닥 무기 자리 계산 (rooms.ts 와 DataManager 검증이 함께 쓰는 순수 모듈)
    autopilot.ts             #   디버그 자동 조종 입력 (DebugBridge.autopilot 일 때 DungeonScene 이 사용)
    testSupport.ts           #   테스트 전용 보조 (게임 코드는 import 금지 — tests/contracts.imports.test.ts)
  systems/                   # 데이터·저장·세션·에셋·입력
    DataManager.ts           #   JSON 검증(교차 참조·지원 값 고정·안전 정수·예약 이름 id·바닥 무기 자리·텍스처 키 중복·
                             #   강화 적용 사본·조작 키 충돌) + 동결
    SaveManager.ts           #   localStorage 저장 (읽기-수정-쓰기 transact, 정산 대기 결과, 손상 백업, 다른 탭 변경 알림,
                             #   읽기 실패 때 원본 보호·원본 우선 복구, 페이지 이탈 flush)
    GameSession.ts           #   선택·지킴이·강화·출격·런 결과 기록·귀환 정산 (싱글톤)
    UpgradeApplier.ts        #   "characters.*.stats.hp" 같은 경로로 런 사본에 강화 적용
    Economy.ts DialogueManager.ts
    hubKeys.ts               #   허브 키 배치 순수 모듈 (데이터 키 + 허브 UI 보조 키 → 서랍 닫힘(room)/열림(shop) 배치,
                             #   키가 빈 동작 찾기 findHubKeyGaps). 게임 데이터 타입만 가져와 DataManager·hubViewModel 이 함께 씀
    InputManager.ts          #   DOM 키보드(event.code)/마우스 입력 → InputSnapshot, 키 표시 라벨(keyLabel)
    AssetManifest.ts AssetLoader.ts PlaceholderTextureFactory.ts placeholderArt.ts TextureBridge.ts textureKeys.ts
    DebugBridge.ts           #   ?debug=1 디버그 API (window.__SUNSHOWER__)
  render/                    # Phaser 렌더링 (시뮬레이션 상태를 그리기만 함)
    DungeonRenderer.ts       #   던전 렌더러 (아래 레이어 조립, 이벤트 → 연출)
    RoomLayer.ts EntityLayer.ts FloorItemLayer.ts ProjectileLayer.ts SwingLayer.ts TelegraphLayer.ts VfxLayer.ts MascotFollower.ts
    HubBackdrop.ts           #   허브 캔버스 배경
    renderMath.ts            #   순수 배치 계산 (안전 영역, HP 바·마스코트·힌트 자리, 피격 플래시·깜박임, 정수 배율)
    colors.ts depth.ts textures.ts
  scenes/                    # BootScene → HubScene ⇄ DungeonScene
    BootScene.ts HubScene.ts DungeonScene.ts sceneKeys.ts sceneData.ts
    hubViewModel.ts          #   세션 상태 → 허브 화면 상태, 키 해석·출격 가드·키캡, 입장 대사 문맥, 저장 알림 (순수 함수)
    dungeonViewModel.ts      #   시뮬레이션 상태 → HUD·토스트·컷인·결과, 결과 확인 키, 런 결과 1회 기록, 결과 화면 저장 경고 (순수 함수)
  ui/                        # DOM UI: 허브 화면, HUD, VN 대화창, LD 포트레이트, 토스트, 스킬 컷인, 결과 화면
    UIRoot.ts HubView.ts HudView.ts DialogueBox.ts PortraitFrame.ts Toasts.ts CutIn.ts ResultOverlay.ts
    strings.ts dom.ts fonts.ts uiTypes.ts ui.css
public/assets/README.md      # 실제 아트(PNG) 교체 가이드
docs/IMPLEMENTATION_SPEC.md  # 규칙 해석·모듈 계약 명세
docs/PLAYTEST_CHECKLIST.md   # 1차 플레이 테스트 체크리스트 (위 '플레이 테스트' 절)
tests/                       # vitest (node 환경) — 아래 '테스트' 절
```

## 아키텍처

```
sunshower_mvp.json ──▶ DataManager(검증·동결) ──▶ GameSession(선택·강화·대화·정산) ◀──▶ SaveManager(localStorage)
                                   │
                    startRun(): 원본의 깊은 복사본에 강화 적용(freshRunCopy)
                                   ▼
 InputManager ──InputSnapshot──▶ RunSimulation.step() ──SimEvent[]──▶ DungeonRenderer(Phaser)  ── 월드
   (DOM 입력, 또는 autopilot)    (고정 60Hz, 시드 RNG)   └─RunSimView─▶ dungeonViewModel ──▶ HudView/Toasts/CutIn/ResultOverlay(DOM) ── UI
```

- **계층**: `src/sim`(규칙) → `src/systems`(데이터·저장·세션·에셋·입력) → `src/scenes`(Phaser 씬이 흐름을 잇고, 순수 뷰모델이 상태를 화면 상태로 바꿈)
  → `src/ui`(DOM 화면) · `src/render`(Phaser 그리기). 뷰모델(`hubViewModel.ts`·`dungeonViewModel.ts`), 렌더 배치 계산(`renderMath.ts`),
  허브 키 배치(`hubKeys.ts`)는 Phaser·DOM 없이 돌아가는 순수 모듈이라 vitest 로 직접 검증합니다.
- **시뮬레이션과 표현의 분리**: `src/sim` 은 Phaser·DOM·`Math.random`·실제 시간을 쓰지 않습니다. 같은 시드와 입력이면 항상 같은 결과가 나오고,
  브라우저 없이 vitest 로 전투 규칙을 검증합니다. 씬은 고정 60Hz 누산기 루프로 `step()` 을 돌리고, 렌더러와 UI 는 읽기 전용 뷰(`RunSimView`)만 봅니다.
  디버그 자동 조종(`src/sim/autopilot.ts`)도 같은 `InputSnapshot` 을 만들어 넣을 뿐입니다.
- **틱 순서**: `meta.rules.tickOrder` (`skill → basic → eraseProjectiles → damageEnemies → checkClear → damagePlayer → recoverIfAlive`)를 그대로 따릅니다.
  순서를 바꾸면 결과가 달라지는 쌍 테스트(`tests/sim.tickOrder.test.ts`)로 데이터 주도 실행을 확인합니다.
- **UI 레이어**: 한글 텍스트와 LD 초상화를 선명하게 보이도록 DOM 오버레이로 그리고, 캔버스 크기에 맞춰 함께 확대/축소합니다(폰트: Galmuri11).
  캔버스와 UI 는 `Scale.FIT` 연속 배율이라 1280×720 과 그 정수배 창에서만 픽셀 폭이 고릅니다(위 '화면 배율').
- **데이터 주도**: TS 코드에는 게임 수치·이름·대사가 없습니다. JSON 을 고치면 다음 실행부터 반영되고, 잘못되거나 구현되지 않은 값은
  부팅 시 문제 목록으로 표시됩니다(위 '데이터 검증').
- **저장과 정산**: 런 결과는 `runEnded` 순간 `GameSession.finishRun` 이 저장의 `hub.pendingReturn` 에 기록하고, 허브 입장 때
  `consumePendingReturn` 이 지갑 반영과 기록 비우기를 한 번의 저장 쓰기로 처리합니다(한 번만 지급). 모든 자동 저장은 `SaveManager.transact` 가
  쓰기 직전에 저장소를 다시 읽어 확인하고, 읽지 못하면 원본을 건드리지 않고 이번 세션의 메모리에만 둡니다(위 '저장 데이터'). 결과를 기록한 순간
  저장하지 못했으면(결과 화면이 뜨기 전에 기록되지 않는 한) 결과 화면이 저장 경고를 띄우고(판정은 `dungeonViewModel` 의 `captureResultSave`·
  `resultSaveWarningAtShow`), `main.ts` 는 페이지를 떠날 때 `SaveManager.flush` 로 기록하지 못한 변경을 한 번 더 확인합니다.

## 테스트

`npm test` 는 `tests/` 의 43개 파일을 node 환경에서 실행합니다.

- **계약·코드 경계**: `contracts`(틱/시간 변환, 기하, 시드 난수, 레이아웃), `contracts.imports`(게임 코드(src/)는 테스트 보조 모듈
  `src/sim/testSupport.ts` 를 어떤 형태로도 import 하지 않음 — 정적 검사)
- **데이터 검증**: `data.validation`(동봉 JSON, 구조·교차 참조·지원 값 고정·규칙 간 일치), `data.keys`(`defaultKeys` 허용 목록, 허브 보조 키 가림),
  `data.safeIntegers`(0 이상 안전 정수 경계와 SaveManager·Economy 기준 일치, 한 런 보상 누계 상한), `data.supportedValues`(0/1 지원 값의 실제 동작),
  `data.upgradeCopies`(강화 적용 사본 — 공격 간격 강화는 통과, `fireRate` 는 원본만 검사),
  `data.reservedIds`(정의 id 의 예약 이름 거부, SaveManager 기준과 직접 비교, 자기 속성 `__proto__` 키 거부),
  `data.roomCount`(일반 방 수 0~`MAX_NORMAL_ROOMS` 경계, 일반 방 0개·상한 런 완주, 상한의 근거인 HUD 치수 산식 감시),
  `data.lootSlots`(바닥 무기 자리 — `rollsPerRoom` 지원 범위의 경계·오류 문구, 검증과 시뮬레이션이 같은 자리 계산을 쓰는지, 강화 적용 사본),
  `data.textureKeys`(텍스처 키 충돌 — 검증이 거부하는 id = 매니페스트에 중복 키를 만드는 id),
  `data.textureKeyRules`(키 규칙을 바꿔 끼워도 같은 검사가 중복을 잡음)
- **데이터 계층**: `data.upgrades`(와일드카드 경로 강화 적용), `data.economy`(상점 규칙·귀환 지급액), `data.dialogue`(대사 순환 매칭·허브 라인),
  `data.save`(저장 키·손상 복구·저장 실패·읽기 예외는 임시 기본값·값 검증), `data.save.sync`(여러 탭 읽기-수정-쓰기, storage 이벤트 알림, transact, 원본 백업,
  외부 변경 알림 안에서 저장을 바꿔도 오류가 아님),
  `data.save.readFailure`(저장소 읽기 실패 — 수정 전 원본 손실 재현, 원본 보호·복구 정책 사례별: 원본이 그대로면 확인한 자리에서 이어 쓰기
  (변경 없는 확인·storage 이벤트 포함, 확인 뒤 이번 변경이 오류로 취소돼도), 처음부터 읽지 못한 새 저장의 이어 쓰기(`flush`·`transact`)와 그동안
  다른 탭의 저장 알림(같은 키·저장소 비우기)을 받았으면 원본을 따름(두 탭 초기화, 알림이 오기 전의 짧은 틈), 원본 우선 버림과 버림 횟수 `discardCount`,
  `flush`(페이지 이탈), 규격 밖 `getItem` 값(글자로 바꿀 수 없는 값은 읽기 실패), 바뀐 것 없는 저장, 기본 선택(알림 구독자가 보는 새 선택)·대사 순서,
  저장 초기화, `load` 경고 문구, 이벤트 처리·초기화 도중 다시 들어온 이벤트 무시(동기로 알리는 두 탭 대역)),
  `data.session`(지킴이/기본 선택, 출격, 정산 1회 지급),
  `data.session.persist`(정산 대기 결과의 영속과 새로고침 뒤 정산), `systems.hubKeys`(허브 키 배치 모듈의 순수성·재수출, `findHubKeyGaps`)
- **시뮬레이션**: `sim.plan`(결정론, 던전 계획), `sim.player`(근접 1회 접촉, MP 부족 시 기본 무기, 대상 없음 → 발사 안 함,
  조준 우선순위 — 가장자리 거리 → spawnIndex, 휘두르기 탄 제거),
  `sim.skill`(대시·펄스 재탐색), `sim.defense`(방어막 회복 타이밍, 피격 무적·동시 피격 최고 피해 1건), `sim.enemy`(적 AI), `sim.boss`(보스 패턴·2페이즈 전환),
  `sim.room`(방 정리·취소, 상호작용 거리, 루팅 추첨, RNG 소비 순서), `sim.tickOrder`(단계 순서를 바꾸면 결과가 달라짐),
  `sim.autopilot`(자동 조종 모듈 경계, 동봉 드롭 자리에서 `dungeon.loot` 규칙만 바꾼 데이터의 런 완주 — `maxLootWeapons` 0·`equipOnInteract` false·
  `replaceDestroysOld` false), `sim.autopilotLimits`(자동 조종의 알려진 한계 재현 — 문 앞 교체 반복, 범위 밖 정지, 동봉 데이터는 조건 밖)
- **통합 흐름**: `integration.runFlow`(강화 구매 → 출격 런, 귀환 뒤 루팅 무기 폐기)
- **뷰모델·씬**: `scene.hubViewModel`(허브 화면 상태·상점 표기·대사 화자·귀환 정산), `scene.hubKeys`(허브 키 배치, 키캡 묶음(Enter/NumpadEnter),
  확정 키 가드 경계, 출격 키 조용한 구간, `data-depart-key` 와 선택한 캐릭터, 서랍을 여닫은 같은 시각의 `data-depart-key`, 허브 대사 진행 키,
  HubScene 연결(서랍 알림 `onShopToggle`, 출격 요청 때 서랍을 닫는 순서 포함)·출격 키캡 CSS 원문 검사),
  `systems.keyLabel`(허용 키의 표시 라벨 — 숫자패드 `Num` 라벨, 겹치는 라벨은 Shift 한 쌍뿐, 허브 키캡에 보이는 키 = 그 동작의 키, 던전 키 안내),
  `scene.hubArrival`(귀환 대사 문맥, '정리한 전투 방' 라벨, 저장 알림 — 읽기 실패 문구 구별, 다른 탭 변경),
  `scene.dungeonViewModel`(HUD 상태·토스트·컷인·결과, 결과 확인 키), `scene.dungeonRunEnd`(런 결과를 결과 화면 전에 정확히 1회 기록,
  결과 화면 저장 경고 `resultSaveWarning` — 정상 기록·읽기 실패·쓰기 실패·메모리 저장소·읽기가 돌아온 뒤 `flush`, 기록 직후 상태 기준의 판정
  `captureResultSave`·`resultSaveWarningAtShow`(명세 §7 의 규칙 (1)~(4)) — 결과 화면 전 1초 사이의 읽기 실패·이어 기록·원본을 따른 버림, `DungeonScene` 연결 원문 검사),
  `scene.dungeonHudCss`(보스 HP 바 위치, HUD 초상화 축소 렌더링, 결과 화면 위 저장 경고 층의 z-index 와 자리)
- **렌더·에셋**: `render.renderMath`(안전 영역, 적 HP 바·마스코트·힌트 자리, 피격 플래시 > 무적 깜박임과 깜박임 위상, 픽셀아트 배율),
  `render.portraitFit`(LD 포트레이트 기기 픽셀 정수 배율), `assets.environmentPalette`(데이터 색 → 환경 팔레트), `assets.vfxNames`(연출 이름 목록·모르는 이름 경고)

## 알려진 한계

지금 빌드에서 확인해 둔 제약입니다. 다른 절에 자세히 적은 것은 한 줄로 줄이고 그 절을 가리킵니다.

**구현하지 않은 것 (MVP 범위 밖)**

- 사운드(효과음·배경음)가 없습니다.
- 일시정지·설정 메뉴가 없습니다. 조작 키는 JSON 의 `meta.rules.defaultKeys` 를 고쳐서만 바꿉니다(위 '키 바꾸기').
- 키보드와 마우스로만 조작합니다. 터치·게임패드용 조작은 없고, 마우스는 UI 버튼과 던전의 기본 공격(왼쪽 클릭)에만 쓰이므로
  던전의 이동·스킬·상호작용에는 키보드가 필요합니다.
- 무기 수동 전환(`dungeon.loot.manualSwitch`), 루팅 무기 2칸 이상(`dungeon.loot.maxLootWeapons`), 되돌아가는 문(`dungeon.returnAllowed`),
  던전 2구역 이상(`dungeon.zone`), 방 안 장애물(`meta.rules.interiorObstacles`), 치명타(`meta.rules.damage.critEnabled`)는 만들지 않았습니다.
  데이터에서 켜면 부팅 검증이 '지원하지 않는 값'으로 거부합니다(위 '데이터 검증', 명세 §3.1 '지원 값 고정').

**플레이**

- 창이 포커스를 잃거나 탭이 가려져도 게임이 스스로 일시정지하지 않습니다. 누르고 있던 키와 마우스 버튼만 뗀 것으로 처리합니다.
  가려진 탭에서 게임이 흐르는지는 브라우저가 화면 갱신(`requestAnimationFrame`)을 계속 불러 주는지에 달렸고, 오래 멈췄다 돌아와도
  밀린 시간을 따라잡지 않습니다(`src/scenes/DungeonScene.ts` 의 `MAX_FRAME_DELTA_MS`·`MAX_STEPS_PER_FRAME`).
- 런 도중 새로고침하거나 탭을 닫으면 그 런은 버려집니다(위 '게임 흐름' 4).
- 두 탭이 거의 동시에 저장하면 한쪽 변경이 사라질 수 있습니다(위 '저장 데이터'의 여러 탭).
- 저장소를 읽지 못하는 동안의 진행은 원본에 바로 쓰이지 않습니다(위 '저장 데이터'의 원본 보호). 원본을 지키는 쪽을 택한 결과로 다음 한계가 남습니다.
  - 읽기가 돌아왔을 때 원본을 따르게 되면(그사이 다른 탭이 저장을 바꾸거나 초기화했을 때, 처음부터 읽지 못했는데 남아 있는 저장이 있을 때) 그동안의 진행
    (그사이 끝낸 런의 보상 포함)은 원본에 반영되지 않습니다. 그 순간 이 세션의 화면도 원본 상태로 바뀝니다 — 보유 조각·강화가 원본 값으로 돌아가고,
    결과 화면에서 '이번 세션에만 기록'으로 알린 런 결과도 같은 세션에서 사라집니다(화면 안내 없이 콘솔 경고만).
  - 읽기가 끝내 돌아오지 않은 채 새로고침하거나 창을 닫으면 그동안의 진행(결과 화면의 런 결과 포함)은 사라집니다. 찻집과 결과 화면의
    경고 토스트가 '이번 세션에만 기록'을 알립니다. 읽기가 돌아왔다면 다음 확인(저장할 때·찻집에 들어올 때·다른 탭의 저장 알림·페이지를 떠날 때)에서
    위 규칙대로 기록되거나 원본을 따릅니다.
  - 버려진 진행에서 이미 정산한 귀환 결과가 원본에 아직 남아 있으면(다른 탭이 정산하지 않았으면) 다시 정산됩니다. 다음 찻집 입장에서
    정산되면 귀환 배너가 한 번 더 뜨고, 다음 출격 때 먼저 정산되면 배너 없이 보유 조각에 더해집니다. 어느 쪽이든 조각은 한 번만 들어갑니다.
  - 저장할 수 없다는 경고 토스트는 찻집에서 페이지당 한 번, 결과 화면에서 런마다 한 번이고, 읽기가 돌아온 것은 화면에 따로 알리지 않습니다(콘솔 경고만).
  - 처음부터 저장을 읽지 못한 세션에서 [저장 초기화] 의 지우기까지 실패하면, 읽기가 돌아왔을 때 남아 있는 원본을 따르므로 초기화가 적용되지 않습니다
    (다시 초기화해야 합니다).
  - 읽기 실패 중의 [저장 초기화] 는 이 세션이 읽지 못한 손상 원본을 `sunshower_mvp.save.v1.backup` 키에 백업하지 못한 채 지웁니다(원본을 확인할 수 없으므로).
  - 원본이 그대로인지는 원문 글자를 비교해 판단하므로, 읽기 실패 동안 다른 탭이 저장을 바꿨다가 같은 원문으로 되돌리면(예: 저장 없음 → 새 저장 →
    저장 초기화로 다시 없음) 바뀐 것을 알아채지 못하고 이 세션의 진행을 이어 씁니다(이 때문에 조각이 두 번 들어가는 경우는 찾지 못했습니다).
    처음부터 저장을 읽지 못한 세션은 그사이 다른 탭의 저장 알림을 받았으면 이어 쓰지 않으므로 이 예에서도 원본(저장 없음)을 따릅니다 — 원본을 한 번이라도
    확인한(읽었거나 쓰거나 지운) 세션에만 남는 한계입니다.
  - 처음부터 저장을 읽지 못한 탭에서, 다른 탭이 [저장 초기화] 로 저장을 지운 직후 그 알림이 이 탭에 닿기 전에 이 탭이 먼저 저장소를 확인하면
    (저장할 때·찻집에 들어올 때·페이지를 떠날 때) 다른 탭의 초기화를 알 수 없어 이 탭의 임시 진행을 새 저장으로 기록합니다(초기화 전 원본이 돌아오지는 않지만,
    초기화한 저장 위에 이 탭의 임시 진행이 남습니다).
    브라우저는 알림을 곧바로 보내므로 아주 짧은 틈이고, 두 탭이 거의 동시에 저장할 때의 한계(위 '저장 데이터'의 여러 탭)와 같은 종류입니다.
    가려진 탭이 브라우저에 의해 동결됐다가 깨어날 때는 그동안 밀린 알림이 깨어난 직후 먼저 전달되는 것을 확인했습니다(Chromium, 개발자 도구의 동결 흉내).
    뒤로 가기 캐시(bfcache)에서 페이지가 복원될 때의 전달 순서는 확인하지 못했습니다(자동화 브라우저가 bfcache 를 쓰지 않음).
  - 처음부터 저장을 읽지 못한 세션은 다른 탭의 저장 알림을 한 번이라도 받으면, 읽기가 돌아왔을 때 저장이 없어도 이번 세션의 진행을 새 저장으로
    기록하지 않고 버립니다(다른 탭의 초기화를 되돌리지 않기 위한 보수적 선택 — 버려지는 것은 '이번 세션에만 기록'을 알린 진행뿐입니다).
    알림만으로는 초기화와 구별할 수 없어서, 같은 출처(포트까지 같은 주소)의 다른 페이지가 저장소 전체를 비운 경우(`localStorage.clear()`)나 이 탭이 저장을
    처음 읽기 전에 끝난 변경의 알림이 늦게 닿은 경우에도 같이 버립니다. 같은 탭에 함께 띄운 같은 출처 페이지의 세션 저장소(`sessionStorage`)
    알림도 가리지 않습니다(이 게임은 세션 저장소를 쓰지 않습니다).
  - 결과를 기록한 순간 저장하지 못한 런 결과가 결과 화면이 뜨기 전 1초 안에 원본을 따르며 버려지면, 결과 화면에는 기록한 순간의 경고
    (「…이번 세션에만 기록돼요」)가 그대로 뜹니다. 실제로는 그 결과가 이 세션에서도 이미 버려진 상태입니다(콘솔 경고). 이 경우를 위한 문구는 따로 만들지 않았습니다.
  - 결과 화면의 저장 경고는 결과를 기록한 순간과 결과 화면이 뜨는 순간의 저장 상태로 정합니다. 그 1초 사이에 디버그 도구(개발 서버나 `?debug=1` 의
    `grantCurrency` 등)로 저장을 바꾸면 경고가 실제와 다를 수 있습니다(예: 결과는 이미 기록됐는데 경고가 뜸). 일반 플레이에서는 그 1초 동안 이 탭이
    기록하지 못한 새 변경을 만들지 않으므로 이 어긋남은 디버그 도구를 쓸 때만 생깁니다(그 사이 저장이 바뀌는 것은 탭을 가리거나 떠날 때의 확인과
    다른 탭의 변경뿐이고, 다른 탭의 변경으로 결과가 버려지는 경우는 바로 위 항목입니다).
    또 런 결과 기록 자체가 오류로 실패하면(데이터와 맞지 않는 결과 — 부팅 검증을 통과한 데이터에서는 생기지 않습니다) 결과 화면은 그 실패를 알리지 않습니다(콘솔 오류만).
  - 찻집에 들어올 때는 기본 선택 → 귀환 정산 → 입장 대사 순서로 저장소를 확인합니다. 앞쪽 확인에서 읽기가 실패하고 뒤쪽 확인에서 읽기가 돌아와 원본을
    따르면, 앞쪽에서 정한 것은 다시 정하지 않습니다. 기본 선택은 원본을 다시 읽기 전의 이 세션 상태로 정한 채 남고(처음부터 읽지 못한 세션의 첫 입장이면
    임시 기본값이라 지난 지킴이 기록이 없어 선택 없음 — 캐릭터를 다시 골라야 합니다), 귀환 정산 확인까지 실패하고 입장 대사에서 읽기가 돌아왔으면
    원본에 남은 정산 대기 결과는 이번 입장에서 정산되지 않고 다음 출격 때 배너·귀환 대사 없이 한 번 정산됩니다(그 전에 새로고침하면 다음 입장에서
    배너와 함께 정산). 어느 쪽이든 조각은 한 번만 들어가고, 다음 찻집 입장부터는 원본 기준입니다.
  - 쓰기가 실패해 기록하지 못한 진행을 원본을 따르며 버린 뒤에도, 다음 쓰기가 성공할 때까지는 계속 저장할 수 없는 상태로 봅니다(저장소가 여전히 쓰기를
    거부할 수 있으므로 보수적으로 둡니다). 찻집의 경고 토스트는 페이지당 한 번입니다.
- JSON 의 설명 문구 가운데 화면에 나오지 않는 것이 있습니다: `weapons[].description`, `enemies[]` 의 `name`·`appearance`·`attack.name`·`attack.telegraph`,
  `boss.appearance`, `boss.patterns[]` 의 `name`·`telegraph`, `dungeon.theme`. `characters[].appearance` 와 `mascot.species`·`mascot.visual` 은
  플레이스홀더 그림의 생김새를 정하는 데만 쓰이고, `characters[].skill.description` 은 허브 카드 스킬 이름의 툴팁으로만 보입니다.

**화면**

- 1280×720 과 그 정수배가 아닌 창에서는 픽셀 폭이 고르지 않게 보일 수 있습니다(위 '화면 배율').
- 보스 그림은 판정 원(`boss.radiusPx`)보다 커서, 보스가 좌우 벽에 붙으면 그림의 바깥쪽이, 위쪽 벽에 붙으면 머리 쪽이 방 가장자리에서 잘려 보입니다.
  판정에는 영향이 없습니다(`public/assets/README.md` §5-4).
- 결과 화면의 저장 경고 토스트는 결과 대화 상자(`role="dialog"`, `aria-modal="true"`) 밖의 알림 영역(`aria-live="polite"`)에 있어,
  `aria-modal` 을 따르는 일부 스크린리더는 이 경고를 읽지 않을 수 있습니다(보조 기술로는 확인하지 않았습니다).

**데이터를 바꿀 때** — 동봉 데이터에는 해당하지 않습니다. 따로 적지 않은 한 아래 값들은 부팅 검증을 통과합니다.

- 일반 방 수 상한(`MAX_NORMAL_ROOMS`)은 동봉 방 폭(`meta.rules.roomSizePx`)과 동봉 보스의 이름 길이·HP 자릿수가 전제입니다. 방 폭을 줄이거나
  `boss.name`·`boss.hp` 의 글자가 길어지면 상한 안에서도 보스 HP 바의 글자가 넘칠 수 있습니다(명세 §3.1 '일반 방 수 상한').
- 강화 적용 사본 검사는 업그레이드별 단독 레벨과 전부 최대만 봅니다. 같은 값을 서로 반대 방향으로 바꾸는 강화들을 일부만 산 런에서는
  일반 방 수 상한·바닥 무기 자리 범위가 지켜지지 않을 수 있습니다(명세 §3.1 '강화 적용 사본').
- `dungeon.loot.rollsPerRoom` 의 지원 범위는 고정 숫자가 아니라 방 폭·`defaultFloorPositionPx` 를 바꾸면 함께 달라지고, 텍스처 키 충돌은
  다른 구조·교차 참조 문제를 모두 고친 뒤에야 보고됩니다(위 '데이터 검증').
- `rollsPerRoom` 을 지원 범위의 최댓값 가까이 두면 바닥 무기가 오른쪽 벽까지 늘어서, 벽에 가까운 무기는 벽 타일 위에 겹쳐 그려지고
  마지막 자리가 방 가장자리 선 위면(동봉 수치에서 11개일 때 x 480) 그 무기 그림의 절반이 방 밖으로 잘립니다. 집을 수는 있습니다.
- 보스 패턴의 `shotsPerVolley`·`blasts`, 무기의 `hitsPerContact`, `meta.rules.tickHz` 같은 횟수·속도 값에는 상한이 없습니다.
  지나치게 큰 `shotsPerVolley`·`hitsPerContact` 는 틱을 느리게 하고, 지나치게 큰 `blasts` 는 그 패턴이 끝나지 않게 하며, `tickHz` 를 크게 올리면
  한 프레임에 돌리는 틱 수 상한(`MAX_STEPS_PER_FRAME`) 때문에 게임이 느리게 흐릅니다. 방 크기(`meta.rules.roomSizePx`)에도 상한이 없어,
  방 폭을 아주 크게 하면 `rollsPerRoom` 의 지원 범위도 그만큼 넓어지고 일반 방을 정리하는 한 틱의 추첨도 그만큼 길어집니다(명세 §3.1 '바닥 무기 자리').
- 이동·공격·스킬·상호작용을 모두 숫자패드 키로 바꾸면 던전 하단의 키 안내가 길어져, 가운데 상호작용 안내가 뜰 때 끝부분이 그 밑에 가려집니다.
  `NumpadDivide` 의 라벨 `Num/` 는 구분자 `/` 와 붙어 `Num//Space` 처럼 보입니다.
- 허브에서 서랍이 닫혔을 때의 키캡(카드의 선택 키, 강화 상점 버튼의 `Q`)은 서랍이 열려도 그대로 보입니다. `defaultKeys.move` 의 위·아래 키
  (`move[0]`·`move[2]`)를 `ArrowLeft`·`ArrowRight`·`KeyQ` 로 두면, 서랍이 열린 동안 그 키는 그 키캡과 달리 서랍 안 항목을 고릅니다
  (서랍 안의 고르기 키캡은 실제 동작과 같습니다).
- `interact` 가 `NumpadEnter` 면 서랍의 강화 키캡은 `Enter` 하나로 보입니다(출격 키캡과 던전 키 안내는 `NumEnter`). 두 키 모두 강화합니다.
- `dungeon.loot.replaceDestroysOld` 를 false 로 두고 드롭 자리(`defaultFloorPositionPx`)를 문 가까이 옮기면, 루팅 무기를 들고 있을 때 문과
  바닥 무기가 함께 범위에 드는 자리의 상호작용은 문 대신 무기 교체가 됩니다. 문만 범위에 드는 자리에서 누르면 지나갑니다. 드롭 자리가 그 방 출구의
  문 좌표(`dungeon.routeSteps[].doorPx`)와 같으면(범위 값은 동봉 그대로) 그런 자리가 없어, 루팅 무기를 든 채 그 방에 무기가 떨어지면 나갈 수 없습니다.
- 상호작용 범위(`dungeon.doorInteractRangePx`·`dungeon.loot.interactRangePx`)는 0 이상이면 통과합니다. 문 범위가 0 이면 문을 사실상 열 수 없고,
  줍기 범위가 플레이어 반지름(`meta.rules.playerRadiusPx`)보다 작으면 방 가장자리 선 위에 둔 드롭 자리의 무기를 집을 수 없습니다.

**디버그·자동화**

- 자동 조종에는 데이터를 바꿨을 때 생기는 한계 둘(문 앞 교체 반복, 범위 밖 정지)이 있습니다(위 '디버그').
- `__SUNSHOWER__.cmd` 는 던전 안이면 모르는 `type` 도 받아 `true` 를 돌려주고 아무 일도 하지 않습니다(명령 이름의 오타를 알려 주지 않습니다).
- 출격 키 가드에 걸려 버려진 `E` 도 시각을 남기므로, 그 뒤 `HUB_INPUT_GUARD.departQuietMs` 안에 다시 누른 `E` 도 버려집니다(위 '출격 키 규칙' 4).
  자동화는 `data-depart-key` 가 `ready` 가 된 뒤 한 번만 누르세요.

## 라이선스 메모

- 한글 픽셀 폰트 [Galmuri](https://github.com/quiple/galmuri) 는 SIL Open Font License 1.1 을 따릅니다.
