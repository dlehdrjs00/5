# 《여우비가 그칠 때까지》 Phase 1 MVP — 구현 명세서 (팀 공통 계약)

> 단일 진실 원천(SSOT): `src/data/sunshower_mvp.json`
> 이 문서는 JSON 규칙의 **해석**과 모듈 간 **API 계약**을 확정한다. 구현은 이 문서와 계약 파일을 따른다.

## 0. 공통 원칙

1. **100% 데이터 주도**: 수치·이름·대사·색·좌표는 JSON 에서 읽는다. TS 에 게임 수치/이름/대사를 하드코딩하지 않는다.
   - 허용되는 상수: 화면 레이아웃(`src/config/layout.ts`), UI 라벨 문자열(`src/ui/strings.ts`), 렌더링 전용 연출 값(파티클 수, 트윈 시간 등), 플레이스홀더 그림의 보조 색(데이터 색에서 파생 권장).
2. **결정론**: `src/sim/**` 은 Phaser/DOM/`Math.random`/`Date`/`performance` 를 쓰지 않는다. 난수는 `src/core/Rng.ts`, 시간은 틱(`src/sim/time.ts`).
3. **계약 파일은 수정 금지** (팀장 소유): `src/types/gameData.ts`, `src/sim/simTypes.ts`, `src/sim/geometry.ts`, `src/sim/time.ts`, `src/core/Rng.ts`, `src/systems/textureKeys.ts`, `src/config/layout.ts`, `src/scenes/sceneKeys.ts`, `src/ui/uiTypes.ts`. 계약 변경이 꼭 필요하면 최종 보고에 "계약 변경 요청"으로 적는다.
4. TypeScript `strict` + `noUnusedLocals/Parameters`. `any` 금지(불가피하면 `unknown` + 좁히기). 주석은 **한글**.
5. 생략/`// TODO` 금지. 모든 파일은 즉시 실행 가능해야 한다.
6. import 경로는 상대 경로 (`../types/gameData` 등). JSON import: `import raw from '../data/sunshower_mvp.json'`.
7. `src/sim/testSupport.ts` 는 **테스트 전용**이다(시나리오 구성을 위해 RunSimulation 내부 상태를 직접 조작). 게임 코드(`src/` 의 다른 파일)는 어떤 형태로도 참조하지 않는다 — 자동 조종 입력은 `src/sim/autopilot.ts` 를 직접 import 한다(testSupport 의 `autopilotInput` 재수출은 기존 테스트 호환용). `src/` 의 코드 파일은 `.ts` 만 쓰고, 대상을 정적으로 알 수 없는 동적 import(문자열 리터럴이 아닌 `import()`·`require()` 인자, `import.meta.glob`)는 쓰지 않는다. `tests/contracts.imports.test.ts` 가 강제한다.

## 1. 디렉토리 & 파일 소유권

```
index.html, package.json, tsconfig.json, vite.config.ts, vitest.config.ts   (팀장)
public/assets/README.md                                  (assets)
src/main.ts                                              (integration)
src/data/sunshower_mvp.json                              (SSOT)
src/types/gameData.ts                                    (계약)
src/config/layout.ts                                     (계약)
src/core/Rng.ts                                          (계약)
src/sim/simTypes.ts, geometry.ts, time.ts                (계약)
src/sim/DungeonPlanner.ts, RunSimulation.ts, ...         (sim)  — 내부 분할은 sim 담당 재량
src/sim/autopilot.ts                                     (sim)  — 디버그 자동 조종 입력 (DungeonScene 이 직접 import)
src/sim/lootSlots.ts                                     (sim)  — 바닥 무기 자리 계산 순수 모듈 (rooms.ts 와 DataManager 검증이 함께 import, §2.10·§3.1)
src/sim/testSupport.ts                                   (sim)  — 테스트 전용 (§0-7)
src/systems/DataManager.ts, SaveManager.ts, UpgradeApplier.ts, Economy.ts,
            DialogueManager.ts, GameSession.ts           (data)
src/systems/AssetManifest.ts, AssetLoader.ts, PlaceholderTextureFactory.ts,
            placeholderArt.ts, TextureBridge.ts          (assets)
src/systems/textureKeys.ts                               (계약)
src/systems/InputManager.ts, InputMode.ts                 (입력)
src/systems/touch/touchLayout.ts, stick.ts,
                  TouchInputState.ts, mergeInputs.ts     (입력) — 화면 좌표·손가락별 상태·틱 입력 병합
src/systems/PauseController.ts, pause/pauseState.ts,
            GestureGuard.ts, AudioUnlock.ts              (integration)
src/systems/hubKeys.ts                                   (integration) — 허브 키 배치 순수 모듈 (DataManager 검증도 import)
src/systems/DebugBridge.ts                               (integration)
src/render/DungeonRenderer.ts, HubBackdrop.ts, ...       (render) — 내부 분할 재량
src/render/renderMath.ts                                 (render) — 배치·깜박임·배율 순수 계산 (§5)
src/ui/uiTypes.ts                                        (계약)
src/ui/UIRoot.ts, ui.css, fonts.ts, strings.ts, dom.ts,
       DialogueBox.ts, PortraitFrame.ts, HubView.ts, HudView.ts,
       Toasts.ts, CutIn.ts, ResultOverlay.ts             (ui)
src/ui/ScreenLayer.ts, PauseOverlay.ts, TouchControlsView.ts,
       UiClock.ts, screen.css, hubTouch.css,
       touchControls.css, hudTouch.css                   (ui) — 화면 좌표, 일시정지, 터치 배치
src/scenes/sceneKeys.ts                                  (계약)
src/scenes/BootScene.ts                                  (assets)
src/scenes/HubScene.ts, DungeonScene.ts, sceneData.ts,
           hubViewModel.ts, dungeonViewModel.ts          (integration) — 뷰모델은 Phaser·DOM 없는 순수 함수 (§7)
tests/*.test.ts                                          (각 담당 — 목록은 §8)
```

## 2. 시뮬레이션 규칙 해석 (sim 담당 필독)

### 2.1 시간 / 틱
- `tickHz = 60`. `RunSimulation.tick` 은 "다음에 처리할 틱 번호"이며 0 에서 시작, `step()` 1회 처리 후 +1.
- 구간은 `[start, start+duration)` (startInclusiveEndExclusive). 판정은 `time.ts` 의 `elapsedMs/isWithin/hasReached/msToTicksCeil` 만 사용.
  - 종료 틱 = `startTick + msToTicksCeil(durationMs)` (배타). 예) 650ms 무적 = 39틱.
  - 예약 이벤트(오프셋 O ms)는 `elapsedMs >= O` 가 되는 첫 틱에 발동. O=0 이면 같은 틱.
- 이동량/틱 = `speedPxS / tickHz`.
- 모든 판정은 경계 포함(`<=`). 데이터의 ms 는 모두 1/60s 의 배수이므로 정확히 떨어진다.

### 2.2 방/좌표
- 방 크기 `roomSizePx = [480, 288]`, 좌표 rightDown. 내부 장애물 없음.
- `bounds: keepBodyInside`: 원형 몸체(반지름 r)의 중심을 `[r, W−r] × [r, H−r]` 로 클램프 (`geometry.clampCircleToRoom`). 벽은 방 경계 자체다.
- 플레이어 반지름 `playerRadiusPx = 8`. 적은 `radiusPx`, 보스는 `boss.radiusPx`.
- 몸체 겹침 허용(`allowBodyOverlap`), 접촉 피해 0(`contactDamage`, `noContactDamage`). 분리/밀어내기 없음.
- 플레이어 입장 위치: 보스 방 = `dungeon.bossRoomPlayerPx`, 그 외 모든 방 = `dungeon.spawnPx`.
- 문: 출구가 있는 방은 `exit.doorPx` 에 문이 있다. 상호작용 = 플레이어 중심 ↔ doorPx 거리 `<= doorInteractRangePx`.

### 2.3 한 틱의 처리 순서 (`step(input)`)
```
0. outcome 이 정해졌으면 아무것도 하지 않고 [] 반환
1. 대기 중 디버그 명령 적용
2. PRE 단계 (meta.rules.tickOrder 이전의 준비 단계 — 이동/AI)
   a. 상호작용(input.interactPressed): ① 사거리 내 가장 가까운 바닥 무기 장착 우선
      ② 없으면 열린 문 사거리 내 → 다음 방 전환(전환 후 이번 step 즉시 종료, 이벤트 반환)
      ③ 닫힌 문 사거리 내 → doorLocked 이벤트
   b. 플레이어 이동 (활성 dash 가 locksMovement 이면 생략)
   c. 일반 적 AI (spawnIndex 순)  d. 보스 AI   — 전투 중(room.phase==='combat')일 때만
   e. 모든 투사체 이동(prev 저장 → 이동 → 벽/사거리 종료는 endPending 표시만)
3. meta.rules.tickOrder 를 **배열 순서대로** 실행 (이름으로 디스패치):
   skill → basic → eraseProjectiles → damageEnemies → checkClear → damagePlayer → recoverIfAlive
4. POST: endPending/소모된 투사체 제거, 종료된 swing/skill 제거, 텔레그래프 재구성, tick++
```
- tickOrder 를 하드코딩하지 말고 `data.meta.rules.tickOrder` 를 순회한다.
- 적의 돌진 접촉·지면 폭발은 AI 단계에서 "대기 피격(pending hit)"으로 등록되고 `damagePlayer` 에서 판정된다. 같은 틱에 `damageEnemies` 로 죽은 적의 대기 피격은 버린다(적 탄은 `enemyOwnerDeathCancelsShots:false` 이므로 유지).
- `checkClear` 에서 방이 정리되면 같은 틱의 `damagePlayer`·`recoverIfAlive` 는 건너뛴다(정리 시 투사체·예약효과 취소).

### 2.4 플레이어 이동/방향
- 입력 `(moveX, moveY)`; `moveNormalized` 이면 길이>0 일 때 정규화. 위치 += dir × speed / tickHz → 클램프.
- `facingUpdates`: `'move'` 포함 → 이동 중이면 facing = 이동각. `'aimOnAttack'` → 공격 시작 시 facing = 조준각.
- 초기 facing = `initialFacingDeg`(0°=+X).

### 2.5 조준 (aim)
- `findTarget(fromX, fromY, rangePx)`: 살아있는 적+보스 중 `edge = max(minPx, dist − targetRadius)`.
  `includeBoundary` 이면 `edge <= range`, 아니면 `< range`. 정렬은 `aim.priority` 순서(edgeDistance 오름차순 → spawnIndex 오름차순).
- `retarget: onAttackStart` — 공격/스킬 시작 시점에 1회 탐색.
- 조준 방향 = 대상 중심 − 공격자 중심. 영벡터면 `zeroDirectionFallback: facingOrPositiveX` → facing (정의되지 않았다면 +X).
- 근접 무기: 대상(무기 range 내)이 있으면 대상 방향, 없으면 `noMeleeTarget` 순서대로: 이동 중이면 이동 방향, 아니면 facing.
- 원거리 무기: 대상이 없으면 `noFire` — 공격 자체가 일어나지 않음(MP·쿨타임 소모 없음).

### 2.6 기본 공격 (`basic` 단계)
1. 활성 swing 갱신: `swingFollowsPosition` → 원점 = 현재 플레이어 중심. 방향 고정(`swingTurns:false`).
2. 새 공격 시작 조건: `holdToRepeat` 이면 `attackHeld`(아니면 `attackPressed`) && 기본공격 잠금 없음(활성 스킬의 `locksBasic`) && `tick >= attackReadyTick`.
   - `firstAttackDelayMs = 0`: 전투 시작 시 `attackReadyTick = 현재틱 + msToTicksCeil(firstAttackDelayMs)`.
3. 무기 선택(`dungeon.loot`): 루팅 무기가 있고 `mp >= loot.mpCost` → 루팅 무기. 아니면 기본 무기(`useStarterForThisAttack`, 이벤트 starterFallback — 루팅 무기가 있을 때만).
4. 대상 탐색(무기 range) → 근접은 swing 생성, 원거리는 대상 없으면 종료(noFire).
5. 공격 성립 시: MP 차감(`mpCostPerAttack`), `attackReadyTick = tick + msToTicksCeil(weapon.intervalMs)` (`weaponTiming:intervalMs`, `intervalOrigin:attackStart`), facing 갱신, `basicAttack` 이벤트.
6. **근접(sector)**: `SwingState{startTick=tick, endTick=tick+msToTicksCeil(activeMs), dirDeg, arcDeg, rangePx=weapon.range, ...}`.
   매 활성 틱(시작 틱 포함): 아직 맞지 않은 적 중 `circleIntersectsSector(적 원, swing)` → `hitsPerContact` 회 × `damage` 대기 피해(source 'swing'). 적당 휘두르기 1회 접촉(`maxContactsPerEnemyPerSwing`, `meleeRepeat`).
7. **원거리(projectile)**: `shots[]` 마다 투사체 생성. 방향 = 조준각 + `angleDeg`, 원점 = 몸 중심 + 조준 방향의 수직(시계방향 90°, 즉 (−dirY, dirX)) × `lateralPx`.
   반지름 = `rules.attacks.projectileRadiusPx`, 속도 = `projectileSpeed`, 최대 사거리 = `weapon.range`, `maxTargets = maxTargetsPerShot`.
8. 플레이어 투사체 적중(같은 `basic` 단계, 막 생성된 탄은 prev=현재 위치): 스윕 판정 `segmentCircleFirstContact(prev, cur, 적중심, 적r+탄r)`. 접촉 t 오름차순(동률 spawnIndex) 으로 `hitUids` 에 없는 적 처리.
   - `impactRadiusPx > 0`: 접촉점(prev + t·(cur−prev))에서 폭발 — 중심거리 `<= impactRadiusPx + 적r` 인 모든 적에게 1회 피해(source 'impact'). `impactReplacesDirect:true` 면 직격 대상도 폭발 피해만. false 면 직격 대상은 직격 피해, 폭발은 나머지 적. `impact` 이벤트.
   - 아니면 직격 피해 `hitsPerContact × damage` (source 'projectile').
   - `hitUids.length >= maxTargets` → 종료(targetCap). 서로 다른 적만 카운트.
   - 벽(`circleTouchesWall`)·사거리(누적 이동 `traveledPx` >= `maxRangePx`) 종료는 PRE 이동에서 endPending 으로 표시되며, 그 틱의 적중 판정 후 제거.
   - 이동은 남은 사거리를 넘지 않게 `min(step, maxRangePx − traveledPx)`.

### 2.7 스킬 (`skill` 단계)
- 시전은 **엣지 입력**(`skillPressed`). 조건: `tick >= skillReadyTick` && `mp >= mpCost` && 활성 스킬 없음. 실패 시 `skillRejected`.
- 시전 성립: MP 차감, `skillReadyTick = tick + msToTicksCeil(cooldown)` (`skillCooldownOrigin:cast`), `skillCast` 이벤트. 그 뒤 **같은 틱에** 활성 스킬을 1틱 진행한다.
- 스킬은 비전투 방에서도 시전 가능(대상이 필요한 스킬은 대상이 없어 거부됨).
- `skillPriorityOverBasic`: 스킬이 basic 보다 먼저 처리된다(tickOrder). 이번 틱 시전된 스킬이 `locksBasic` 이면 이번 틱 기본 공격 시작 불가.

**petal_step (type: dash)**
- 방향 `aimOrder`: `move`(이번 틱 이동 입력이 있으면 그 방향) → `nearest`(`findTarget(player, targetRangePx)` 대상 방향, 영벡터면 건너뜀) → `facing`.
- `cancelActiveSwing` → swing 즉시 제거. 무적: `invulnEndTick = max(invulnEndTick, tick + msToTicksCeil(invulnerableFromCastMs))`. facing = 대시 방향.
- 활성: `endTick = tick + msToTicksCeil(duration)`. 매 활성 틱: `step = min(speedPxS/tickHz, maxTravelPx − traveledPx)` (`skillRange.dash = travelDistance` → `maxTravelPx = skill.range`) 이동 후 클램프.
  이번 틱 구간 `[from, to]` 로 스윕 판정: `pointSegmentDistance(적중심, from, to) <= hitRadiusPx + 적r` → 적당 최대 `maxHitsPerEnemy` 회 피해 `damage`(source 'dash').
- 종료(`stopAt: wallOrDuration`): 벽에 막힘(클램프 발생) / 이동거리 도달 / `tick+1 >= endTick` → `finished=true`, 그 틱의 `eraseProjectiles` 까지 구간 유지 후 POST 에서 제거 + `dashEnded`.
- 이동 잠금(`locksMovement`), 기본공격 잠금(`locksBasic`).

**watercolor_garden (type: targetPulse)**
- `requiresTargetOnCast`: 시전 시 `findTarget(player, range)` (range = targetSearchRadius) 가 없으면 거부('noTarget', 쿨타임 소모 없음).
- 펄스 i 는 `elapsedMs(startTick) >= pulseTimesMs[i]` 인 첫 틱에 발동(0ms 는 시전 틱).
- `retargetEachPulse` → 펄스마다 현재 플레이어 위치에서 다시 `findTarget(range)`; 없으면 `skipPulse`(`pulseSkipped`).
- 범위: 대상 중심 원(`areaRadiusPx`) — 중심거리 `<= areaRadiusPx + 적r` 인 모든 적에게 펄스당 1회 `damage`(source 'pulse'). `pulse` 이벤트.
  - 위는 `maxHitsPerEnemyPerPulse` = 1 일 때다. 0 이면 대상 탐색·`pulse` 이벤트(`hitCount` 0)·연출만 있고 피해는 없다(`src/sim/player.ts` `firePulse` 의 `maxHitsPerEnemyPerPulse > 0`). 값은 0 또는 1 만 허용된다(§3.1).
- 스킬 상태는 `duration`(2000ms) 동안 유지(연출용), 그 뒤 제거. 이동/기본공격 잠금 없음.

### 2.8 탄 제거 (`eraseProjectiles` 단계)
- 대상: 적 투사체 중 `erasable === true` && `attackKind ∈ rules.attacks.canClearAttackKinds`(line/fan/radial).
- 제거원: 활성 swing 중 `canClearBullets` 무기 — `circleIntersectsSector(탄 원, swing)`; 활성 dash 중 스킬 `canClearBullets` — `pointSegmentDistance(탄중심, from, to) <= hitRadiusPx + 탄r`.
- `clearMode: destroyWithoutReflection` → 즉시 제거, `bulletErased{by:'swing'|'dash', color}` (swing=무기색, dash=스킬 vfxColor).

### 2.9 적 피해 (`damageEnemies`)
- 대기 피해를 삽입 순서대로 적용(이미 죽은 대상은 무시). `critEnabled:false` → 치명타 없음.
- `enemyDamaged` 이벤트, `lastHitTick` 갱신. HP<=0 → 사망(`enemyKilled`), `reward.perKill` 적립, 목록에서 제거.
- 보스 HP<=0 → `onHpZero: clearImmediately` (같은 틱 checkClear 에서 정리).

### 2.10 방 정리 (`checkClear`)
- 조건: `room.phase==='combat'` && `killAllForClear` && 살아있는 적 0 && 보스 없음/사망.
- `clearRoomCancels`: attacks(swing) / skills(활성 스킬, dash 면 `dashEnded{reason:'canceled'}`) / projectiles(전부) / telegraphs / scheduledEffects(대기 피격·펄스 예약) 취소.
- phase='cleared', 출구 개방(`lockExitUntilAllDead`), `roomsCleared++`.
- 보상: 일반 방 `reward.normalClear`, 보스 방 `reward.bossClear` → `shardsEarned` 적립.
- MP: `mp = min(maxMp, mp + run.mpOnCombatClear)` (전투 방 공통). `roomCleared` 이벤트.
- 일반 방 루팅: `rollsPerRoom` 회 `rng.chance(normalDropChance)` → `normalPool` 가중 추첨 → 바닥 아이템 → `lootDropped`.
  `allowDuplicates:false` 일 때만 현재 장착 무기/기본 무기를 풀에서 제외.
  자리는 `floorItemSlotPx(defaultFloorPositionPx, k)`(`src/sim/lootSlots.ts`) — k 는 이 방에서 실제로 떨어진 순서(0부터, 추첨이 빗나간 회차는 세지 않는다)이고,
  0번은 `defaultFloorPositionPx` 그대로, 하나 늘 때마다 +x 로 `FLOOR_ITEM_SPREAD_PX` 씩 옮긴다(y 는 그대로). 시뮬레이션은 자리를 방 범위로 자르지 않는다 —
  부팅 검증이 같은 함수로 `rollsPerRoom` 개의 자리가 모두 방 범위 안인 데이터만 받는다(§3.1 '바닥 무기 자리').
- 보스 방: `outcome = hub.dialoguePolicy.returnOutcomeByEvent.bossDefeated` → `runEnded`.
- 해석(동작 노트): 정리 틱에는 `damagePlayer`·`recoverIfAlive` 를 건너뛰고(§2.3), 정리 뒤 남은 탄은 피해를 주지 않는다(`room.phase ≠ combat`). `clearRoomCancels` 의 `telegraphs` 는 POST 텔레그래프 재구성(§2.17) 때문에 관찰되는 효과가 없고, `scheduledEffects` 는 `skills` 가 목록에 없을 때만(남은 펄스 예약) 관찰된다.

### 2.11 플레이어 피해 (`damagePlayer`)
- 전투 중 & 생존 시에만. 후보 수집:
  a. 적 투사체: 스윕 `segmentCircleFirstContact(prev, cur, 플레이어, playerR + 탄r)` → 후보. `consumeEnemyShotOnTouch` → 닿은 탄은 (무적이어도) 소모·제거.
  b. 돌진 대기 피격(살아있는 소유자) c. 지면 폭발 대기 피격(살아있는 소유자).
- 후보가 없으면 끝. 디버그 god mode 면 무시.
- 무적(`tick < invulnEndTick`) && `ignoreHitDuringInvulnerability` → 모두 무시, `playerHitIgnored`. (방어막 시계 리셋 없음)
- 아니면 `simultaneousEnemyHits: highestDamageOnly` → 최대 피해 1건만 적용:
  `shieldFirst` → 방어막 먼저, `overflowToHp` → 남은 피해를 HP 로. `invulnEndTick = max(invulnEndTick, tick + msToTicksCeil(hitInvulnerableMs))`.
  `resetShieldDelayOn: acceptedHit` → `shieldClockStartTick = tick`, `shieldRegenCount = 0`. `playerDamaged` 이벤트.
- HP<=0 → `alive=false`, `playerDied`, `outcome = returnOutcomeByEvent.playerHpZero` → `runEnded`.
- "접촉 = 1회 시도" 규칙: 돌진의 `maxHits`, 폭발의 `maxHits/maxHitsPerBlast` 는 **등록 시점**에 소모된다(수락/무시/최대값 탈락 여부와 무관). 따라서 무적 대시로 돌진을 통과하면 그 돌진은 다시 맞히지 못한다.

### 2.12 회복 (`recoverIfAlive`)
- 생존 && (전투 중 || `!freezeResourcesOutsideCombat`) 일 때만.
- 방어막: `shield < maxShield` 이면 다음 회복 시각 `due = shieldDelayMs + shieldRegenCount × shieldTickMs` (`firstTickAtDelay:true`; false 면 `+ (count+1) × tickMs`).
  `elapsedMs(shieldClockStartTick) >= due` → `shield = min(max, shield + shieldPerTick)`, `shieldRegenCount++`, `shieldRegen` 이벤트 (틱당 최대 1회).
- `hpRegen`, `passiveMpRegen` 은 초당 회복량으로 해석(누산기). 현재 데이터는 0 → 효과 없음.
- `shieldDelayMs` 는 런 데이터 사본(업그레이드 `mirror_polish` 적용)에서 읽는다.

### 2.13 방 입장/전투 시작
- 바닥 아이템 폐기(`discardFloorItemsOnRoomExit`), 루팅 무기 유지(`keepEquippedAcrossRooms`), 투사체·swing·스킬·텔레그래프·대기 피격 초기화.
- 플레이어 위치 = 입장 위치(2.2).
- 전투 방이면 `resetEachCombat`: attackCooldown(attackReadyTick=현재틱+firstAttackDelay), skillCooldown(skillReadyTick=현재틱), facing(initialFacingDeg), invulnerability(`invulnEndTick = tick + msToTicksCeil(enterCombatInvulnerableMs)`), shieldDelayClock(`shieldClockStartTick = tick − (shieldDelayClockInitialMs → 틱)`, `shieldRegenCount=0`).
- 보스 방: `fullWhenEnteringBoss` 의 자원(mp, shield)을 최대로.
- 일반 방: `rosterIds` 순서 = spawnIndex. 슬롯 `normalEnemySlotsPx` 를 `rng.shuffle`(shuffleWithoutReplacement) 후 i번째 적 → i번째 슬롯(슬롯 부족 시 i % 슬롯수).
- 보스 방: 보스 1체(spawnIndex 0) at `boss.spawnPx`.
- 모든 적/보스는 `entryGraceMs` 동안 'grace'(행동 없음, 피격은 가능).
- 보물 방(treasure): 비전투. `reward.treasure` 적립, `treasureDropChance` → `treasurePool` 가중 추첨 → 바닥 아이템(0번 자리 = `defaultFloorPositionPx`, §2.10).
- 시작/보물 방: phase='peaceful', 출구 즉시 개방. 이벤트: `doorUsed`(이전 방에서 나올 때), `roomEntered`, (전투 방) `combatStarted`.
- 생성자: 계획 생성 → 0번 방 입장 처리 → `roomEntered` 이벤트를 큐에 넣어 **첫 step() 결과에 포함**. 자원은 `fullAtStart` 로 가득(업그레이드 적용 후 최대치, `applyBeforeRefill`; HP 는 목록에 없어도 항상 최대 — §3.1). `shardsEarned = reward.start`.

### 2.14 바닥 아이템 장착
- 사거리: 플레이어 중심 ↔ 아이템 거리 `<= loot.interactRangePx`, 가장 가까운 것.
- `equipOnInteract` → `lootWeaponId = item.weaponId`. 기존 루팅 무기는 `replaceDestroysOld` 가 true 면 파괴하고(바닥에 떨구지 않음), false 면 집은 자리에 바닥 아이템으로 내려놓는다(`src/sim/rooms.ts` `equipFloorItem` — 그 자리에서 다시 상호작용하면 내려놓은 무기와 다시 바뀐다). 기본 무기 고정(`starterLocked`), 수동 교체 없음. `lootEquipped` 이벤트.
- `maxLootWeapons` 는 0 또는 1 이다(§3.1). 1 = 루팅 무기 슬롯 1칸(위 동작). 0(또는 `equipOnInteract` false)이면 `src/sim/rooms.ts` 의 `nearestFloorItem` 이 바닥 무기를 돌려주지 않아 `getInteraction` 에 줍기 안내가 없고, 상호작용으로 장착되지 않으며, 문 상호작용을 막지 않는다. 드롭은 드롭 확률대로 일어나고 HUD 루팅 슬롯은 비어 있다.

### 2.15 일반 적 AI (`dungeon.enemyAI`)
상태: grace → move → windup → (charge) → recovery → move …
- grace: 방 입장 후 `entryGraceMs` 경과 시 move.
- move (거리 = 중심 거리, `distance:center`):
  - `minPx <= d <= maxPx` → windup 시작(같은 틱).
  - `d > maxPx` → 플레이어 쪽으로 `movePxS` 이동(클램프). 이동 불가(movePxS<=0)면 즉시 windup.
  - `d < minPx` → 후퇴(`ifTooClose: retreatIfPossibleElseWindup`): 후퇴 시작 틱 기록. 후퇴 이동 후 거리가 늘지 않으면(벽 등) 즉시 windup, `maxRetreatMs` 이상 후퇴했으면 windup.
  - 방향 영벡터 → +X (`zeroDirectionFallback: positiveX`).
- windup 시작(`lockAt: windupStart`): 조준 방향 고정(플레이어 방향), ground 는 플레이어 위치 고정. `enemyWindup` 이벤트. 선딜 동안 정지(`freezeOnWindup`).
- 선딜 종료(`elapsed >= windupMs`) 시 공격 실행 + `enemyAttack` 이벤트:
  - charge: 상태 'charge', 고정 방향으로 `speedPxS` 이동, `durationMs` 동안. 매 틱 이동 구간 vs 플레이어 원 스윕(`hitRadiusPx + playerR`) → `chargeHits < maxHits` 면 대기 피격 등록(+1). 벽에 막히면 즉시 recovery(`wallStop`), 시간 종료 시 recovery. `chargeEnded`.
  - line/fan: 고정 방향 + `anglesDeg[]` 마다 적 탄 생성(반지름 projectileRadiusPx, `speedPxS`, `rangePx`, `damage`, `erasable`, attackKind=kind, color=enemy.color) → recovery.
  - ground: 고정 위치에서 폭발 — 중심거리 `<= radiusPx + playerR` 면 대기 피격(`maxHits` 1) + `groundBlast` 이벤트 → recovery.
    `maxHits` 는 0 또는 1 이다(§3.1). 0 이면 피격 등록 없이 예고·폭발 연출과 `groundBlast` 이벤트만 있다(`src/sim/enemyAI.ts` `groundBlast` 의 `maxHits > 0`).
- recovery: 정지(`freezeOnRecovery`), `recoveryMs` 후 move (같은 틱에 move 로직 평가).
- 시각용 facingDeg: move 중 플레이어 방향, windup/charge 중 고정 방향.

### 2.16 보스 AI (`boss`)
- grace(`entryGraceMs`) 후 cycle[0] 시작. 정지형(`baseMovePxS: 0`), 돌진 중에만 이동.
- 패턴 시작(`phaseCheck: patternStart`): `phase===1 && hp <= phase2AtOrBelowHp` → phase=2(`bossPhaseChanged`, 1회). 진행 중 패턴은 시작 시점 국면 파라미터로 끝까지(`finishCurrentThenUpgradeOnce`). `bossPattern` 이벤트.
- **pearl_rain (radial)**: windup(`windupMs`) → active: 첫 볼리 = active 시작 틱(`volleyTimeOrigin: firstVolley`). 볼리 v 는 `elapsed(active) >= volleyTimesMs[v]` 에 발사:
  `shotsPerVolley` 발을 `baseDeg + offsetsDeg[v] + k·360/n` 방향으로, 보스 중심에서, `speedPxS`, `rangePx`, `damage`, `erasable`, attackKind 'radial', color=vfxColor.
  마지막 볼리 발사 틱에 recovery 시작(`recoveryAfter: lastVolley`).
- **current_rush (charge)**: windup 시작 시 방향 고정(`lockAt: windupStart`) → active: `speedPxS` 로 `durationMs` 돌진, 스윕 판정 `hitRadiusPx + playerR`, `maxHits`, 벽 정지 → recovery.
- **sky_bloom (ground)**: 폭발 k 마다 windup 시작 시 플레이어 위치 고정(`lockAt: eachWindupStart`) → `windupPerBlastMs` 후 폭발(`radiusPx`, `maxHitsPerBlast`) → `gapAfterBlastMs`(0 이면 같은 틱) 후 다음 windup … `blasts` 회 후 recovery.
  폭발은 일반 적 ground 와 같은 `groundBlast` 로 처리하므로 `maxHitsPerBlast` 도 0 또는 1 이고, 0 이면 연출과 이벤트만 있고 피해는 없다.
- recovery(`recoveryMs`) 종료 → 다음 패턴(`repeatCycle` → 순환), 같은 틱에 시작.
- 텔레그래프는 windup 단계에서만 생성(2.17).

### 2.17 텔레그래프 (POST 에서 매 틱 재구성)
| 출처 | kind | 필드 |
|---|---|---|
| 적 charge / 보스 current_rush | chargePath | x,y=현재 중심, dirDeg=고정각, lengthPx=speed×duration/1000, widthPx=2×hitRadius |
| 적 line | aimLine | dirDeg, lengthPx=rangePx |
| 적 fan | fanRays | anglesDeg=고정각+각 상대각, lengthPx=rangePx |
| 적 ground / 보스 sky_bloom | groundCircle | x,y=고정 위치, radiusPx |
| 보스 pearl_rain | radialRays | anglesDeg=모든 볼리의 발사각, lengthPx=rangePx |
`progress = clamp(elapsed / windup, 0, 1)`, `color` = 적 color 또는 패턴 vfxColor.

### 2.18 런 종료
- 승리/패배 후 `step()` 은 no-op. 씬은 `runEnded` 를 받는 즉시 `GameSession.finishRun` 으로 결과를 저장(`hub.pendingReturn`)에 기록하고, 결과 화면 → 확인 시 허브 복귀(정산은 허브가 1회) — §7.

### 2.19 RunSimulation 공개 API (`src/sim/RunSimulation.ts`)
```ts
export class RunSimulation implements RunSimView {
  constructor(opts: RunSimulationOptions);
  step(input: InputSnapshot): SimEvent[];
  queueDebug(cmd: SimDebugCommand): void; // 다음 step 시작 시 적용
}
// src/sim/DungeonPlanner.ts
export function planDungeon(data: GameData, rng: Rng, seed: number): DungeonPlan;
```
- 계획: `normalCount = normalCountOptions[rng.weightedIndex(normalCountWeights)]`(각 값은 0..`MAX_NORMAL_ROOMS` — §3.1, 0 이면 일반 방 없이 시작 → 보물 → 보스), `order` 토큰 전개
  (`normalUntilTreasure` = 일반 0..min(treasureAfterNormal, N)−1, `remainingNormals` = 나머지), 일반 방 i 의 로스터 = `normalRosters[i % len]`(firstNInOrder),
  보스 방 제외 모든 방의 출구 = `routeSteps` 가중 독립 추첨. 이름 = `roomNames[kind]`.
- RNG 소비 순서(결정론): 생성자에서 계획 → 방 입장 시 슬롯 셔플/보물 추첨 → 정리 시 루팅 추첨.
- 디버그 명령: killAllEnemies(모든 적·보스 HP 0 → 다음 damageEnemies 단계에서 사망 처리), setGodMode, teleportPlayer(클램프), setPlayerHp, damageBoss(대기 피해 추가).

## 3. 데이터 계층 API (data 담당)

```ts
// src/systems/DataManager.ts
export class DataError extends Error { readonly problems: readonly string[]; constructor(message: string, problems?: readonly string[]) }
export function formatDataProblems(problems: readonly string[]): string;
export function validateGameData(raw: unknown): string[];   // 문제 목록(빈 배열 = 정상). 교차참조·강화 적용 사본까지 검사 (§3.1)
export const MAX_NORMAL_ROOMS = 10;                         // dungeon.normalCountOptions 각 값의 지원 상한 — 게임 수치가 아니라 HUD 가 감당하는 범위 (§3.1)
export function deepFreeze<T>(value: T): T;
export class DataManager {
  static get(): DataManager;            // JSON import 로 1회 생성(검증 실패 시 console.error + DataError)
  constructor(source: unknown);         // 검증 → 깊은 복사 → deep freeze
  readonly data: Readonly<GameData>;
  get rules(): Rules;
  getCharacter(id: string): CharacterDef; findCharacter(id: string): CharacterDef | undefined; getSelectableCharacters(): CharacterDef[];
  getWeapon(id: string): WeaponDef; findWeapon(id: string): WeaponDef | undefined;
  getEnemy(id: string): EnemyDef; findEnemy(id: string): EnemyDef | undefined;
  getUpgrade(id: string): UpgradeDef; findUpgrade(id: string): UpgradeDef | undefined;
  getBossPattern(id: string): BossPatternDef; findBossPattern(id: string): BossPatternDef | undefined;
  createRunCopy(): GameData;            // structuredClone (applyTo: freshRunCopy)
}
// src/systems/SaveManager.ts
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface SavedRunResult { outcome: string; characterId: string; keeperId: string | null; shardsEarned: number; roomsCleared: number; roomsTotal: number }
export interface HubProgress { lastKeeperId: string | null; lastSelectedId: string | null; dialogueCursors: Record<string, number>; hubLineCursors: Record<string, number>;
  pendingReturn: SavedRunResult | null }                    // 정산을 기다리는 런 결과 (없으면 null)
export interface SaveData { version: 1; economy: Record<string, number>; hub: HubProgress }
export interface SaveChange { economy?: Readonly<Record<string, number>>; hub?: Partial<HubProgress> }
export interface SaveTransaction<T> { value: T; change?: SaveChange | null }
export interface StorageChangeEventLike { readonly key: string | null }
export interface StorageEventSource {          // window 와 호환 (테스트는 가짜 대상을 주입)
  addEventListener(type: 'storage', listener: (event: StorageChangeEventLike) => void): void;
  removeEventListener(type: 'storage', listener: (event: StorageChangeEventLike) => void): void;
}
export interface SaveManagerOptions {
  saveDefault: Record<string, number>; storageKey: string;
  storage?: StorageLike | null;                  // 생략 → globalThis.localStorage, null → 메모리 저장소
  storageEvents?: StorageEventSource | null;     // 생략 → localStorage 를 쓰고 window 가 있으면 window, null → 구독 안 함
}
export type SaveStorageKind = 'injected' | 'localStorage' | 'memory';
export const SAVE_FORMAT_VERSION = 1;
export const SAVE_BACKUP_SUFFIX = '.backup';
export const UNSAFE_KEYS: ReadonlySet<string>;               // 저장 레코드 키로 쓸 수 없는 이름(__proto__·prototype·constructor) — 부팅 검증의 정의 id 규칙도 가져다 쓴다 (§3.1)
export function saveKeyFor(metaId: string): string;          // `${metaId}.save.v1`
export function backupKeyFor(storageKey: string): string;    // `${storageKey}.backup`
export class MemoryStorage implements StorageLike { clear(): void; get size(): number }
export class SaveManager {
  constructor(opts: SaveManagerOptions);         // saveDefault 값이 0 이상 안전 정수가 아니거나 키가 예약 이름(UNSAFE_KEYS)이면 RangeError — 부팅 검증(§3.1)이 먼저 거부한다
  readonly storageKey: string; readonly storageKind: SaveStorageKind;
  get data(): SaveData;                          // 동결된 스냅샷 (변경은 메서드로만)
  get loadIssues(): readonly string[]; get saveDefault(): Readonly<Record<string, number>>;
  get canPersist(): boolean;                     // 메모리 저장소 아님 && 읽기 실패 아님 && 쓰기 실패 아님 && 미기록 변경 없음 (하나라도 어기면 false)
  get lastWriteFailed(): boolean;                // 다음 쓰기가 성공하면 false 로 돌아온다
  get lastReadFailed(): boolean;                 // 가장 최근의 getItem 이 예외였다(돌려준 값을 문자열로 바꾸지 못한 경우 포함 — 자동 저장 보류 중). 다음 읽기가 성공하면 false (null 은 실패가 아님)
  get hasUnsavedChanges(): boolean;              // 저장소에 아직 기록하지 못한 변경이 있다 (읽기 실패로 보류했거나 쓰기·지우기 실패. 실제로 바뀐 것이 없는 변경은 치지 않는다)
  get discardCount(): number;                    // 원본을 따르며 미기록 변경을 버린 횟수 — 미기록 변경이 있을 때 원본을 다시 읽으면(5b·5d) 1 늘고 줄지 않는다. 결과 화면 저장 경고가 기록 직후의 값과 비교한다 (아래 (4), §7)
  get backupKey(): string | null;                // 이번 세션에 손상 원본을 백업한 키
  load(): SaveData; save(): void; reset(): SaveData;   // load: 읽기 실패면 스냅샷 유지, reset: 읽기 실패 중에도 지운다 (아래 '저장소 읽기 실패')
  flush(): void;                                 // 미기록 변경이 있을 때만 원본을 확인한다(변경 없는 transact — 5a·5a' 면 기록, 5b 면 원본을 따름). 없거나 레시피·이벤트 처리·reset 도중이면 저장소에 접근하지 않는다. main.ts 가 페이지 이탈 때 부른다
  getNumber(key: string): number; setNumber(key: string, v: number): void; addNumber(key: string, d: number): number;
  updateEconomy(patch: Readonly<Record<string, number>>): void;
  updateHub(patch: Partial<HubProgress>): void;  // 커서 레코드는 주어진 키만 병합
  // setNumber·updateEconomy·updateHub 는 절대값 설정이다 — 스냅샷(data·getNumber)에서 계산한 값을 넘기지 않는다 (아래 '절대값 API')
  transact<T>(recipe: (current: SaveData) => SaveTransaction<T>): T;   // 최신 원문 기준 읽기-수정-쓰기 (setItem 1회. 그 읽기가 예외면 쓰지 않고 메모리에만 — 보류. change 가 없어도 원본 = 기준 원문이고 미기록 변경이 있으면 그 변경을 setItem 1회로 이어 쓴다. 원본 = 기준 원문을 확인한 뒤 레시피·검증이 던지면 이번 change 는 버리고 미기록 변경만 이어 쓴 뒤 다시 던진다)
  onExternalChange(listener: () => void): () => void;                   // 다른 탭 변경·읽기 복구로 원본을 다시 읽었을 때 알림(load() 는 알리지 않음, 재진입 구간을 닫은 뒤 부른다), 반환 = 해제 함수
  dispose(): void;                               // storage 이벤트 구독 해제 (여러 번 불러도 안전)
}
// src/systems/UpgradeApplier.ts
export interface PathMatch { parent: Record<string, unknown> | unknown[]; key: string | number; value: unknown; path: string }
export interface AppliedUpgradeChange { upgradeId: string; path: string; before: number; after: number }
export const PATH_SEPARATOR = '.'; export const PATH_WILDCARD = '*';
export function resolvePath(root: unknown, path: string): PathMatch[];   // '*' = 배열 전 원소(객체면 전 값)
export function clampUpgradeLevel(upgrade: UpgradeDef, level: number): number;
export function upgradeBonusAt(upgrade: UpgradeDef, level: number): number;
export function applyUpgrades(runCopy: GameData, levels: Record<string, number>): AppliedUpgradeChange[];
export function buildRunData(base: Readonly<GameData>, levels: Record<string, number>): GameData; // 깊은 복사 + 적용
// src/systems/Economy.ts
export type BuyFailReason = 'unknownUpgrade' | 'maxLevel' | 'insufficientFunds' | 'noCost';
export type BuyResult = { ok: true; upgradeId: string; newLevel: number; cost: number; walletAfter: number } | { ok: false; upgradeId: string; reason: BuyFailReason };
export interface PurchaseTerms { upgradeId: string; level: number; nextLevel: number | null; cost: number | null; canBuy: boolean }   // 구매 조건 — 상점 한 줄이 보여 주는 값이자 구매 순간 최신 상태와 비교하는 단위. 잔액은 넣지 않는다 (아래 '상점')
export interface PurchaseQuote extends PurchaseTerms { wallet: number; result: BuyResult }   // 구매 조건 + 그 판단에 쓴 지갑 잔액·평가 결과(evaluatePurchase)
export type ShownPurchaseResult =
  | { kind: 'matched'; result: BuyResult; latest: PurchaseQuote }      // 보인 조건 = 최신 조건이고 이번 거래의 원본 확인이 보류 진행을 버리지 않았다 — tryBuyUpgrade 와 같이 평가했다 (성공이면 차감·단계 상승을 반영)
  | { kind: 'changed'; shown: PurchaseTerms; latest: PurchaseQuote };  // 사지 않았다 (차감·단계 상승 없음) — 조건이 달랐거나, 같아도 이번 거래의 원본 확인(5b)이 보류 진행을 버렸다(discardCount 증가). latest = 비교한 최신 조건
export function getCurrencyId(data: Readonly<GameData>): string;
export function getWallet(data: Readonly<GameData>, save: SaveManager): number;
export function findUpgradeDef(data: Readonly<GameData>, upgradeId: string): UpgradeDef | undefined;
export function getUpgradeLevel(data: Readonly<GameData>, save: SaveManager, upgrade: UpgradeDef): number;
export function getUpgradeLevels(data: Readonly<GameData>, save: SaveManager): Record<string, number>;
export function getNextUpgradeCost(upgrade: UpgradeDef, level: number): number | null;   // 최대 레벨이거나 비용이 0 이상 안전 정수가 아니면 null
export function getBuyLevelStep(data: Readonly<GameData>): number;                       // 한 번 구매로 오르는 단계 수 = max(1, floor(shop.buyLevelsAtOnce))
export function getNextUpgradeLevel(data: Readonly<GameData>, upgrade: UpgradeDef, level: number): number | null;   // level 을 0..maxLevel 로 클램프해 본 다음 구매로 오를 단계(maxLevel 로 자름), 최대 단계면 null — evaluatePurchase 의 newLevel 과 같은 계산
export function evaluatePurchase(data: Readonly<GameData>, save: SaveManager, upgradeId: string): BuyResult;   // 저장 불변 (UI 표시용)
export function quotePurchase(data: Readonly<GameData>, save: SaveManager, upgradeId: string): PurchaseQuote;  // 저장 불변. 지금 스냅샷의 구매 조건 — 상점 행과 구매 순간 확인이 같은 계산. 알 수 없는 id 면 level = shop.levelStart, nextLevel·cost null, canBuy false
export function purchaseTermsOf(terms: Readonly<PurchaseTerms>): PurchaseTerms;                  // 구매 조건 다섯 필드만 뽑은 사본 (견적의 wallet·result 는 뺀다)
export function samePurchaseTerms(a: Readonly<PurchaseTerms>, b: Readonly<PurchaseTerms>): boolean;   // 다섯 필드(upgradeId·level·nextLevel·cost·canBuy)를 === 로 비교 — 잔액은 비교하지 않는다
export function tryBuyUpgrade(data: Readonly<GameData>, save: SaveManager, upgradeId: string): BuyResult;      // save.transact 안에서 평가·기록 — 화면에 보인 조건을 받지 않는 내부 구매(최신 조건으로 바로 산다. 의미는 그대로)
export function tryBuyShownUpgrade(data: Readonly<GameData>, save: SaveManager, shown: Readonly<PurchaseTerms>): ShownPurchaseResult;   // 상점 구매 입력 — transact 하나 안에서 최신 조건과 shown 을 비교해 같고 그 거래가 보류 진행을 버리지 않았을 때만 산다 (아래 '상점')
export function isReturnOutcome(value: unknown): value is ReturnOutcome;
export function getRetention(data: Readonly<GameData>, outcome: ReturnOutcome): number;
export function computeReturnGrant(data: Readonly<GameData>, shardsEarned: number, outcome: ReturnOutcome): number; // floor(shards × retention)
// src/systems/DialogueManager.ts
export interface DialogueContext { selectedCharacterId: string | null; outcome: ReturnOutcome | null }
export interface PickedDialogue { category: DialogueCategory; entry: DialogueEntry }
export function linesOf(picked: readonly PickedDialogue[]): DialogueLine[];
export class DialogueManager {
  constructor(data: Readonly<GameData>, save: SaveManager);
  get policy(): DialoguePolicy; get skipAllowed(): boolean;
  matches(entry: DialogueEntry, ctx: DialogueContext): boolean;
  pick(category: DialogueCategory, ctx: DialogueContext): DialogueEntry | null;   // 커서 진행+저장 — 커서는 save.transact 레시피 안(최신 스냅샷)에서 계산
  peek(category: DialogueCategory, ctx: DialogueContext): DialogueEntry | null;   // 커서 불변
  getCursor(category: DialogueCategory): number;
  pickHubArrival(ctx: DialogueContext): PickedDialogue[];                         // returnReplacesHubEnter 반영
  nextHubLine(characterId: string): DialogueLine | null;                          // cyclePerCharacter (커서 진행+저장, 커서는 save.transact 레시피 안에서 계산)
  peekHubLine(characterId: string): DialogueLine | null;
  outcomeForEvent(event: 'bossDefeated' | 'playerHpZero'): ReturnOutcome;
}
// src/systems/GameSession.ts
export interface RunLaunchInfo { characterId: string; keeperId: string | null; seed: number; runData: GameData }
export interface RunResult { outcome: ReturnOutcome; characterId: string; keeperId: string | null; shardsEarned: number; roomsCleared: number; roomsTotal: number }
export interface ReturnSummary { result: RunResult; granted: number; walletAfter: number }
export class GameSession {
  static get(): GameSession; static resetInstanceForTests(): void;   // resetInstanceForTests 는 save.dispose() 도 부른다
  constructor(dataManager: DataManager, save: SaveManager);
  readonly dataManager: DataManager; readonly save: SaveManager; readonly dialogue: DialogueManager;
  get data(): Readonly<GameData>;
  get selectedCharacterId(): string | null; get keeperId(): string | null; get activeRun(): RunLaunchInfo | null;
  computeDefaultSelection(): string | null;   // nextDefault: previousKeeper / 첫 방문 null(playerChoice)
  applyDefaultSelection(): string | null;     // 기본 선택을 save.transact 레시피 안(저장소 최신 원문 확인 뒤)에서 계산해 현재 선택에 대입한다 — change 는 돌려주지 않는다. 원본을 다시 읽은 알림의 구독자도 새 선택을 본다
  keeperFor(selectedId: string | null): string | null;   // keeper: unselectedCharacter
  selectCharacter(id: string): void;          // allowReselect, selectableIds 검증, lastSelectedId 저장
  getCurrency(): number; getUpgradeLevel(id: string): number; getUpgradeLevels(): Record<string, number>;
  buyUpgrade(id: string): BuyResult;          // Economy.tryBuyUpgrade — 화면에 보인 조건을 받지 않는 내부 구매(최신 조건으로 바로 산다). 지금 src 에서 부르는 곳은 없다(테스트만)
  buyShownUpgrade(shown: Readonly<PurchaseTerms>): ShownPurchaseResult;   // Economy.tryBuyShownUpgrade — 상점 화면에 보인 조건으로 산다 (HubScene 의 구매 입력 = hubViewModel.buyFromShop, §7)
  previewRunData(): GameData;                 // 업그레이드 적용 미리보기
  startRun(seed?: number): RunLaunchInfo;     // 선택 필수(없으면 throw), 시드 검증(유한하지 않으면 RangeError, uint32 로 정규화),
                                              // 남은 정산 대기 결과 정산 + lastKeeperId·lastSelectedId 기록을 한 번의 쓰기로, buildRunData
  finishRun(result: RunResult): void;         // hub.pendingReturn 에 즉시 기록 (이전 대기분은 같은 쓰기에서 먼저 정산. 읽기 실패 중이면 메모리에만 — 원본 보호)
  get hasPendingReturn(): boolean;
  peekPendingReturn(): RunResult | null;      // 정산하지 않고 확인만
  consumePendingReturn(): ReturnSummary | null; // returnOnce: 최신 저장에서 지갑 증가 + 대기 비우기를 한 번의 쓰기로 (이미 정산됐으면 null)
  resetSave(): void;                          // 저장 초기화 (정산 대기 결과 포함) + 선택·진행 중 런 비우기
}
```
규칙: 저장 키는 `meta.id` 에서 파생(`saveKeyFor`, 지금 데이터 = `sunshower_mvp.save.v1`). `saveDefault` 의 키(통화+업그레이드 레벨)를 `economy` 에 그대로 유지(accountWide). 저장 형식 버전은 1 이고, `hub.pendingReturn` 이 없는 기존 저장은 null 로 읽는다(복구 내역으로 세지 않음).

**값 규칙**: economy 값(지갑·업그레이드 레벨), 대사 커서, 정산 대기 결과의 수량은 모두 0 이상 안전 정수만 유효하다.
- 로드: economy 의 소수는 내림, 안전 정수를 넘거나 음수·비숫자면 기본값. 대사 커서(`dialogueCursors`·`hubLineCursors`)는 비정상 값(소수 포함)이면 그 항목을 지운다. `pendingReturn` 은 형태가 하나라도 틀리면 결과 전체를 버리고(null), 수량의 소수는 내림한다. 고친 내용은 모두 `loadIssues` 와 console.warn 으로 남는다.
- 쓰기: 인자가 규칙을 어기면 `RangeError`(형태가 틀리면 `TypeError`)이고 아무것도 바뀌지 않는다. `addNumber` 는 delta 가 안전 정수가 아니거나 결과가 0..`Number.MAX_SAFE_INTEGER` 밖이면 `RangeError`.
- 저장 레코드의 키로 쓰이는 이름에 `__proto__`·`prototype`·`constructor`(SaveManager 가 내보내는 `UNSAFE_KEYS`)는 쓸 수 없다. 저장 레코드의 키가 되는 데이터 문자열은 통화·업그레이드 id(= `saveDefault` 키 = `economy` 키)와 캐릭터 id(`hubLineCursors` 키)뿐이고(`dialogueCursors` 의 키는 코드의 고정 카테고리 목록이다), 부팅 검증(§3.1 '정의 id 의 예약 이름')이 이 이름의 id 를 데이터 오류(`DataError`)로 먼저 거부한다 — 검증을 통과한 데이터는 SaveManager 가 거부하지 않는다. SaveManager 의 거부는 2차 방어선으로 남는다: `saveDefault` 의 키면 생성자가, 커서 쓰기의 키면 `updateHub`·`transact` 가 `RangeError` 를 던지고, 저장소에서 읽은 커서 키면 그 항목을 지운다.
- 상점 비용도 0 이상 안전 정수여야 한다. 아니면 `getNextUpgradeCost` 가 null 이라 구매가 `noCost` 로 거부된다. 귀환 정산액은 지갑이 `Number.MAX_SAFE_INTEGER` 를 넘지 않도록 자른다. `finishRun` 의 수량은 소수면 내림, 음수·비정상·안전 정수 초과면 0 으로 정규화한다.

**저장 동시성**: 모든 변경(`setNumber`·`addNumber`·`updateEconomy`·`updateHub`·`save`·`flush`·`transact`)은 저장소 최신 원문 기준의 읽기-수정-쓰기다. 쓰기 직전에 저장소 원문을 읽어 마지막으로 읽거나 쓴 원문(기준 원문)과 다르면(다른 탭의 변경) 먼저 다시 읽고 그 위에 변경을 적용해 `setItem` 을 한 번 한다. 그 읽기가 예외면 쓰지 않고 변경을 메모리 스냅샷에만 둔다(보류 — 아래 '저장소 읽기 실패'). 계산이 필요한 변경(강화 구매, 귀환 정산, 출격 선정산, `finishRun`, 디버그 `grantCurrency`, 대사 커서 `pick`·`nextHubLine`)과 기본 선택 `applyDefaultSelection`(change 없음)은 `transact` 레시피로 최신 스냅샷에서 계산하며, 레시피 안에서 저장을 다시 바꾸거나 `load()`·`reset()` 을 부르면 Error 다(`flush()` 는 레시피 안이면 아무것도 하지 않는다. `'storage'` 이벤트 처리와 `reset` 도중도 같은 재진입 구간이다 — 아래 (9)). 절대값 API(`setNumber`·`updateEconomy`·`updateHub`)에는 스냅샷에서 계산한 값을 넘기지 않는다(아래 '절대값 API'). 같은 키의 window `'storage'` 이벤트(또는 key null)를 받으면 저장소 원문을 확인한다 — 기준 원문과 다르면 다시 읽고 `onExternalChange` 구독자에게 동기로 알리고(확인을 마치고 재진입 구간을 닫은 뒤에 알리므로 구독자 안에서 저장을 바꿔도 Error 가 아니다. `transact` 가 다시 읽은 경우도 같다. 구독자 오류는 console.error 로 격리), 같으면 알리지 않되 미기록 변경이 있으면 그 자리에서 `setItem` 1회로 이어 쓴다(아래 5a). 그 읽기가 예외면 읽기 실패만 표시한다. 기준 원문을 모르는 동안(첫 읽기 실패) 받은 이 이벤트는 처리하지 못했어도 표시해 둔다(`foreignChangeSeen` — 아래 5a' 단서). 다른 키의 이벤트는 읽지도 않는다. 여러 탭이 같은 계정 저장을 공유한다.
- 한계: localStorage 에는 잠금이 없고, 브라우저는 다른 탭의 변경을 비동기로 전한다. 그래서 두 탭이 거의 동시에(수십 ms 안) 저장하면 다시 읽은 값이 아직 예전 값일 수 있어 한쪽 변경이 사라질 수 있다(같은 탭 안, 또는 충분한 간격을 두고 번갈아 쓰면 유실 없음). 여러 탭 동시 플레이는 권장하지 않는다(README '저장 데이터').

**저장 불가·손상**: 저장소는 주입된 storage → `globalThis.localStorage` → 없거나 접근 예외면 메모리 저장소(`canPersist` false) 순이다. 쓰기·지우기가 실패하면 console.warn 후 메모리 상태를 유지하고 `lastWriteFailed`·`hasUnsavedChanges` 가 true 가 된다(다음 확인 — change 가 있든 없든 다음 `transact`·`'storage'` 이벤트·`flush` — 에서 원문이 기준 원문과 같으면 메모리 변경을 다시 써 보고, 성공하면 풀린다. 확인한 원문이 기준 원문과 다르면 원본을 따르고 기록하지 못한 변경은 버린다(`discardCount` + 1) — `lastWriteFailed` 는 다음 쓰기가 성공할 때까지 남아 그동안 `canPersist` 는 false 다). 원문 전체를 버린 경우(JSON 파싱 실패·객체 아님·버전 불일치)에는 그 원문을 첫 쓰기 또는 `reset` 직전에 `${storageKey}.backup`(지금 데이터 = `sunshower_mvp.save.v1.backup`)에 한 번 복사하고 `backupKey` 로 알린다. 백업이 실패하면 원문을 덮어쓰지 않는다(`lastWriteFailed`). `reset` 은 사용자 요청이므로 백업이 실패해도 진행한다. 일부 값만 고친 저장은 백업하지 않는다. 허브는 `canPersist`·`lastReadFailed`·`loadIssues`·`backupKey` 로 알림을 띄우고, 결과 화면은 기록 직후의 `canPersist`·`lastReadFailed`·`discardCount` 와 결과 화면을 띄울 때의 `discardCount`·`hasUnsavedChanges`·`storageKind`(그리고 `canPersist`·`lastReadFailed`)로 저장 경고를 정한다(아래 (4), §7).

**저장소 읽기 실패(원본 보호)**: 저장소 읽기(`getItem`)는 셋으로 구별한다(1) — 문자열이면 원문을 해석하고(위 로드 규칙), `null` 이면 정상적인 빈 저장이며(기본값으로 시작해 첫 변경 때 새로 쓴다), 예외면 읽기 실패다(`lastReadFailed` true). 규격 밖 저장소가 돌려준 `undefined` 는 `null`(저장 없음)로, 그 밖의 문자열 아닌 값은 `String(값)` 을 원문으로 본다(`readRaw` 정규화 — 기준 원문을 모른다는 표지 `undefined` 와 섞이지 않게. 이렇게 본 원문이 해석되지 않으면 원문 전체를 버린 경우처럼 덮어쓰기 직전에 백업한다). `String(값)` 이 예외를 던지는 값(예: `Object.create(null)`)은 원문을 확인하지 못한 것이므로 읽기 실패다 — 정규화가 `readRaw` 의 `try` 안에 있어 생성자·`transact`·`flush`·`'storage'` 이벤트 처리가 `TypeError` 로 끝나지 않는다. 최신 원문을 확인하지 못한 동안 자동 저장은 저장소에 쓰거나 지우지 않는다. 괄호 속 번호 (1)~(9)·(5a)~(5e) 는 `tests/data.save.readFailure.test.ts` 의 정책 번호(사례 이름의 '정책 5e)'·'5a' 등 — '사례 N)' 은 시나리오 번호로 따로다. 'R-1'·'R2-B4' 같은 표지는 검토 발견 번호다)와 같다.
- (2) 원본 보호: 자동 저장은 모두 `transact` 를 거친다(`updateHub`·`setNumber`·`addNumber`·`updateEconomy`·`save`·`flush`, 구매 `tryBuyUpgrade`, 상점 구매 `tryBuyShownUpgrade`, 정산 `consumePendingReturn`, 출격 `startRun`, `finishRun`, 대사 커서 `pick`·`nextHubLine`, 기본 선택 `applyDefaultSelection`, 디버그 `grantCurrency`). `transact` 는 매번 쓰기 직전에 저장소를 읽고, 그 읽기가 예외면 변경을 메모리 스냅샷에만 적용한다 — `setItem`·`removeItem`·백업 쓰기를 하지 않고, 스냅샷이 실제로 바뀌었으면 `hasUnsavedChanges` 가 true 가 된다. 실제로 바뀐 것이 없는 change(`save()` 의 빈 change, 같은 값의 `updateHub` 등)는 저장 원문 비교(`sameSave`)로 걸러 미기록 변경으로 치지 않는다. 플레이는 세션 메모리에서 이어진다.
- (3) 첫 읽기 실패: 생성 때 읽기가 실패하면 임시 기본값으로 시작한다(기준 원문 `lastRaw` = undefined). 이 상태와 그 위의 변경은 원본이 아니므로 저장소에 쓰지 않는다(예외: 아래 5a' — 원본이 '저장 없음'으로 확인되고 그동안 같은 키(또는 key null)의 `'storage'` 이벤트를 받지 않았을 때). 읽기 실패는 `loadIssues`(복구 내역)로 세지 않는다.
- (4) 알림: `canPersist` = 메모리 저장소 아님 && 읽기 실패 아님 && 쓰기 실패 아님 && 미기록 변경 없음. 문구는 `lastReadFailed` 면 `UI_TEXT.toastSaveReadFailed`(「저장된 진행을 읽을 수 없어요 — 원본은 건드리지 않고 이번 세션에만 기록돼요」), 그 밖(메모리 저장소·쓰기 실패·복구 뒤에도 기록하지 못한 변경)은 `UI_TEXT.toastSaveUnavailable`(「진행을 저장할 수 없어요 — 이번 세션에만 기록돼요」)이다. 허브는 `canPersist` 가 false 면 페이지당 한 번 경고 토스트를 띄운다. 던전은 런 결과를 기록(`finishRun`)한 뒤 저장하지 못했으면 같은 경고 토스트를 같은 문구 규칙(`resultSaveWarning`)으로 결과 화면(모달) 위에 띄운다 — 결과 화면마다(런마다) 한 번, 5200ms 이고 허브의 페이지당 기록과는 따로다(§7). 판정 기준은 기록 직후의 상태다: `DungeonScene.beginEnding` 이 `recordRunEnd` 바로 뒤에 `captureResultSave(save)` = `{ warning: resultSaveWarning(save), discards: save.discardCount }` 를 붙잡고, `RESULT_DELAY_MS`(1000ms) 뒤 결과 화면을 띄울 때 `resultSaveWarningAtShow(captured, save)` 가 위에서부터 처음 맞는 규칙으로 정한다. 규칙 (1) 기록 직후 저장했으면(`captured.warning` null) 띄우지 않는다 — 그 1초 사이에 읽기가 실패하거나 변경이 보류돼도 거짓 경고가 없다. 규칙 (2) 그 사이 버렸으면(`discardCount` ≠ `captured.discards` — 5b 다른 탭의 변경 등·5d `load`) 기록 직후의 경고(`captured.warning`)를 띄운다. 규칙 (3) 버림 없이 보류 진행이 모두 기록됐으면(`hasUnsavedChanges` false 이고 `storageKind` ≠ `'memory'` — 5a·5a'·`flush` 로 결과까지 기록) 띄우지 않는다 — 그 뒤 다시 읽기가 실패해 `canPersist` 가 false 여도 이번 결과는 저장소에 있다. 규칙 (4) 그 밖(아직 기록하지 못함·메모리 저장소)에는 지금 상태의 경고 `resultSaveWarning(save)` 를 띄운다(그것이 null 인 모순 입력이면 `captured.warning`). `discardCount` 는 원본을 따르며 미기록 변경을 버린 횟수다(`replaceFromStorage` 가 미기록 변경이 있을 때 1 늘린다 — 5b·5d, 줄지 않는다).
- (5) 읽기 복구(원본 우선): 다음 읽기(쓰기 직전 확인·`'storage'` 이벤트·`load()`·`flush()`)가 성공하면 원본을 먼저 확인한다. 기준 원문은 이 세션이 마지막으로 읽었거나 쓴(지운) 원문이다.
  - (5a) 원본 = 기준 원문: 보류 변경은 바로 그 원본 위에 쌓은 것이므로 확인한 그 자리에서 이어 쓴다 — 변경(`change`)이 있는 `transact`(`save()` 포함)면 원본 + 보류 변경 + 이번 변경을, 변경이 없는 `transact`(미정산 없는 `consumePendingReturn`, `applyDefaultSelection` 등)·`'storage'` 이벤트·`flush()` 면 보류 변경을 `setItem` 1회로 기록한다. 다시 읽지 않았으므로 `onExternalChange` 로 알리지 않는다. 쓰기 실패로 남은 미기록 변경도 같은 규칙으로 다시 써 본다. 확인한 뒤 레시피나 검증이 예외를 던지면 이번 change 는 버리고, 미기록 변경은 예외를 다시 던지기 전에 그 자리에서 `setItem` 1회로 이어 쓴다(5a·5a' — 확인한 곳에서 기록한다. 그 쓰기가 실패하면 쓰기 실패로 표시하고 원래 예외를 그대로 던진다). 확인하지 못했거나(읽기 실패) 원본을 다시 읽은(5b) 경우에는 쓰지 않는다.
  - (5a') 기준 원문을 모르는데(첫 읽기 실패) 원본이 '저장 없음'(`null`): 임시 기본값은 빈 저장을 해석한 상태와 같아 덮을 원본도 두 번 정산할 결과도 없다. 기준 원문을 `null` 로 정하고 5a 처럼 이어 쓴다(보류 진행·그동안 끝낸 런 결과 유지, 알림·버림 없음). 단, 기준 원문을 모르는 동안 같은 저장 키(또는 key null — 저장소 전체 비우기)의 `'storage'` 이벤트를 한 번이라도 받았으면(`foreignChangeSeen` — 읽기 실패 중에 받아 처리하지 못한 이벤트와 재진입으로 무시한 이벤트도 표시한다. 다른 키·백업 키의 이벤트는 치지 않는다) 그 null 은 다른 탭의 초기화일 수 있으므로 5a' 를 쓰지 않고 5b 로 원본(저장 없음)을 따른다(보류 진행 버림·console.warn·`discardCount` + 1·알림 — 다른 탭의 초기화를 이 세션의 임시 진행으로 되돌리지 않는다). 이벤트 처리 경로는 그 이벤트가 먼저 표시를 남기므로 원본이 null 이면 언제나 5b 다. 5a' 나 다른 확인으로 기준 원문을 정한 뒤에는 표시하지 않는다(기준 원문을 알면 이 단서는 쓰이지 않는다 — 아래 한계의 원문 비교).
  - (5b) 그 밖: 원본 ≠ 기준 원문(다른 탭의 변경) 또는 기준 원문을 모름(첫 읽기 실패로 임시 기본값에서 시작했고 그 뒤 `reset` 으로 지운 적도 없는데 원본이 있음, 또는 위 5a' 단서로 원본이 '저장 없음'): 원본을 다시 읽어 따르고(`transact`·`'storage'` 이벤트·`flush` 경로는 `onExternalChange` 로 알린다) 보류 변경은 버린다(실제 미기록 변경이 있었을 때만 console.warn 과 `discardCount` + 1). 그 `transact` 의 레시피는 다시 읽은 원본 위에서 계산되고, 변경이 있으면 그대로 기록된다(레시피는 동기화 뒤 한 번만 부른다). 상점 구매 `tryBuyShownUpgrade` 의 레시피는 이 원본 위의 구매 조건이 화면에 보인 조건과 다르거나, 이 확인이 보류 변경을 버렸으면(`discardCount` 증가 — 조건이 같아도) change 를 돌려주지 않는다(아래 '상점').
  - (5c) 상태를 섞지 않는다: 임시 기본값은 원본을 덮지 않는다. 정산 대기 결과(`hub.pendingReturn`)는 저장소에 기록되는 쪽에서만 정산된다 — 보류 중에 정산했으면 이어 쓸 때(5a·5a') 그 정산이 한 번의 쓰기로 기록되고, 버려지면(5b) 원본의 결과가 남아 다음 입장·출격에서 1회 정산된다(다른 탭이 이미 정산했으면 그쪽 1회). 지갑에 두 번 들어가지 않는다.
  - (5d) `load()`: 읽기 실패면 스냅샷을 그대로 두고(임시 기본값으로 바꾸지 않는다) 실패만 표시한다. 성공하면 원본을 따른다 — 명시적 다시 읽기라 5a·5a' 를 적용하지 않으므로 원본이 기준 원문과 같거나 '저장 없음'이어도 보류 변경을 버린다(버렸으면 `discardCount` + 1). 그때 경고 문구는 「[SaveManager] 저장소에서 다시 읽으라는 요청에 따라 원본을 따릅니다. …」로 5b 의 문구와 다르고, `onExternalChange` 로 알리지 않는다. 지금 src 에서 `load()` 를 부르는 곳은 없다(테스트만).
  - (5e) `flush()`: 미기록 변경(`hasUnsavedChanges`)이 있을 때만 변경 없는 `transact` 로 5a·5a'·5b 를 적용한다. 미기록 변경이 없으면 `getItem` 도 하지 않고, `transact` 레시피·`'storage'` 이벤트 처리·`reset` 도중(재진입 구간 — (9))이면 아무것도 하지 않는다(예외 없음). 읽기가 계속 실패하면 확인만 하고 쓰지 않는다. `main.ts` 가 window `'pagehide'` 와 document `'visibilitychange'`(`visibilityState` 가 `'hidden'` 일 때)에서 `GameSession.get().save.flush()` 를 부른다(§7) — 읽기가 돌아와 이어 쓸 수 있으면(5a·5a') 결과 화면에서 새로고침하거나 탭을 닫아도 그 결과가 기록된다.
- (6) 사용자 확인 초기화(`reset`): 자동 저장이 아니므로 읽기 실패 중에도 `removeItem` 한다(손상 원본을 알고 있으면 먼저 백업. 백업·지우기 동안은 재진입 구간이다 — (9)). 성공하면 기준 원문 = null(키 없음)·미기록 없음이다. 실패하면 `lastWriteFailed`·미기록이고 기준 원문은 그대로다 — 이어진 확인은 5a·5a'·5b 를 따른다: 원본이 기준 원문 그대로면(첫 읽기부터 실패한 세션이면 원본이 '저장 없음'이고 5a' 단서에 걸리지 않을 때) 초기화 상태가 기록되고, 원본이 바뀌었거나 기준 원문을 모르는데 원본이 있으면 원본을 따라 초기화가 적용되지 않는다(아래 한계). 5a' 단서에 걸린 '저장 없음'이면 5b 로 원본을 따르므로 쓰지는 않지만 결과는 같은 초기 상태다. `lastReadFailed` 는 `reset` 으로 바뀌지 않는다(읽기를 시도하지 않는다). 이 세션이 읽지 못한 손상 원본은 백업할 수 없다.
- (7) 대사 커서·기본 선택: `DialogueManager.pick`·`nextHubLine` 은 커서를, `GameSession.applyDefaultSelection` 은 기본 선택(직전 지킴이)을 `transact` 레시피 안에서 계산한다. 읽기가 성공하면 그 안의 스냅샷이 최신이라, 읽기 복구로 원본을 다시 읽었으면 원본 커서·원본의 직전 지킴이를 따르고 임시 스냅샷에서 계산한 커서·선택으로 원본을 덮지 않는다. 읽기가 계속 실패하면 이번 세션의 메모리 스냅샷 기준이다. `applyDefaultSelection` 은 현재 선택(`selectedId`)도 레시피 안에서 대입한다 — 원본을 다시 읽은 `transact` 가 끝날 때(finally) 나가는 `onExternalChange` 알림의 구독자(HubScene 의 다시 그리기 등)도 새 기본 선택을 본다.
- 절대값 API(번호 없음 — 위 (7) 의 보충): `setNumber`·`updateEconomy`·`updateHub` 는 주어진 값을 그대로 쓰는 절대값 설정이다. 스냅샷(`data`·`getNumber`)에서 계산한 값을 넘기면 읽기 실패 중의 임시 스냅샷에서 계산한 값이 복구 순간 원본 위에 기록되므로, 현재 값 기준 계산은 `addNumber` 나 `transact` 레시피 안에서 한다(JSDoc). 지금 src 의 호출자 가운데 그런 곳은 없다 — `updateHub` 의 유일한 호출자 `GameSession.selectCharacter` 는 고른 캐릭터 id(허브의 선택, 디버그 `quickStart`)를 넘긴다.
- (8) 형식 불변: 저장 형식(버전 1, 키 이름, 필드)과 손상 원본 백업 규칙(`.backup` 키 1회 복사, 백업 실패 시 덮어쓰지 않음)은 그대로다.
- (9) 재진입: `transact` 뿐 아니라 `'storage'` 이벤트 처리(`handleStorageEvent` 의 확인·이어 쓰기)와 `reset` 의 백업·지우기 동안에도 재진입 구간(`transacting`)을 세운다. 그동안 동기로 다시 들어온 `'storage'` 이벤트는 처리하지 않고(기준 원문을 모르면 5a' 단서 표시만 남긴다) 다음 확인에 맡긴다. 브라우저는 이 이벤트를 다른 문서의 변경에만 비동기로 보내므로 동기로 알리는 저장소 대역에서만 생기는 일이고, 브라우저에서의 동작은 그대로다. 그동안 `flush` 는 아무것도 하지 않고, `load`·`reset`·변경 메서드는 재진입 Error 다(이벤트 처리·`reset` 중에는 구독자를 부르지 않으므로 실제로는 생기지 않는다). `onExternalChange` 알림은 재진입 구간을 닫은 뒤에 보내므로 구독자 안에서 저장을 바꿔도 된다.
- 한계(의도한 보수적 선택 — README '알려진 한계'):
  - 5b 로 버린 보류 변경(그동안 끝낸 런의 보상 포함)은 원본에 반영되지 않는다. 버리는 순간 이 세션의 스냅샷도 원본으로 바뀌므로 화면(지갑·강화·정산 대기)이 곧바로 원본 값으로 돌아가고, 결과 화면에서 '이번 세션에만 기록'으로 알린 런 결과도 같은 세션에서 사라진다(복구·버림을 알리는 허브 알림은 없다 — console.warn·`discardCount` 만. 검토 발견 V3-02. 상점 구매 거래 안에서 버리면 그 구매만 'changed' 로 사지 않고 허브가 `UI_TEXT.toastBuyChanged` 를 띄운다 — 아래 '상점').
  - 읽기가 끝내 돌아오지 않은 채 새로고침·창 닫기를 하면 그동안의 진행(결과 화면의 런 결과 포함)은 사라진다. 허브·결과 화면의 경고 토스트가 '이번 세션에만 기록'을 알린다. 읽기가 돌아왔으면 다음 확인(쓰기 직전 확인·`'storage'` 이벤트·페이지 이탈 `flush`)에서 기록되거나(5a·5a') 원본을 따른다(5b).
  - 보류 중에 정산한 결과가 5b 로 버려지고 원본에 그 결과가 남아 있으면(다른 탭이 정산하지 않았으면), 다음 허브 입장에서 정산될 때 같은 결과의 귀환 배너가 한 번 더 뜨고, 출격 선정산(`startRun`)에서 먼저 정산되면 배너 없이 지갑에 더해진다. 지급은 어느 쪽이든 1회다.
  - 경고 토스트는 허브에서 페이지당 한 번, 결과 화면에서 런마다 한 번이고, 복구 사실은 화면에 따로 알리지 않는다(console.warn 만).
  - 첫 읽기부터 실패한 세션에서 초기화의 지우기까지 실패하면, 복구 때 원본이 있으면 그 원본을 따르므로(5b) 초기화가 적용되지 않는다 — 다시 초기화해야 한다(테스트 이름의 '잔여 한계 R-1').
  - 읽기 실패 중의 초기화는 이 세션이 읽지 못한 손상 원본을 백업하지 못한 채 지운다(원본을 확인할 수 없다).
  - 5a 판정은 원문 문자열 비교라, 읽기 실패 동안 다른 탭이 원본을 바꿨다가 같은 원문으로 되돌리면(예: 저장 없음 → 새 저장 → 저장 초기화로 다시 없음) 구별하지 못하고 이어 쓴다. 이것이 이중 지급으로 이어지는 경우는 찾지 못했다 — 지갑은 구매로만 줄고 구매는 레벨을 올린다(검토 발견 R-7). 기준 원문을 모르는 세션은 그 사이 같은 키·key null 이벤트를 받았으면 5a' 를 쓰지 않으므로 '없음 → … → 없음' 도 원본(없음)을 따른다 — 이 한계는 기준 원문을 아는 세션(정상 로드, 쓰기·지우기 성공, 5a' 로 정한 뒤)에만 남는다.
  - 5a' 의 짧은 틈: 다른 탭이 초기화(`removeItem`)한 직후 그 `'storage'` 이벤트가 이 탭에 도착하기 전에 이 탭(기준 원문 모름)의 쓰기 직전 확인·`flush` 가 먼저 원본(null)을 읽으면, 다른 탭의 변경을 알 수 없어 5a' 로 임시 진행을 기록한다(초기화 전 원본이 돌아오지는 않지만, 초기화한 저장 위에 이 탭이 임시 기본값에서 쌓은 진행이 새 저장으로 남는다). 뒤늦게 온 이벤트는 원본 = 기준 원문이라 아무것도 바꾸지 않는다. 브라우저는 이벤트를 곧바로 보내므로 매우 짧은 틈이고, localStorage 에 탭 간 잠금이 없는 기존 한계(위 '저장 동시성')와 같은 종류다(동작 고정 — 테스트 이름의 '잔여 한계 — 5a' 의 짧은 틈'). 동결된 탭: Chromium 에서 CDP `Page.setWebLifecycleState` 로 탭 A(기준 원문 모름, 보류 진행 있음)를 동결한 채 탭 B 가 초기화하고 해제하면, 밀린 `'storage'` 이벤트 2건(B 의 `removeItem`·재입장 커서 기록)이 해제 직후 — 해제 바로 다음에 부른 `flush` 보다도 먼저 — 전달되어 A 는 5b 로 원본을 따랐다(A 의 임시 진행 미기록, 검토 발견 R3-N5 확인 실험). bfcache 복원 뒤의 전달 순서는 확인하지 못했다 — 자동화 Chromium 은 bfcache 를 쓰지 않는다(`BackForwardCacheDisabledForDelegate`). `pageshow`(persisted)·`resume` 에서 표시를 따로 세우지는 않는다.
  - 5a' 단서 표시의 범위: `foreignChangeSeen` 은 이벤트의 출처를 가리지 않는다 — key null(같은 출처의 다른 코드가 부른 `localStorage.clear()` — 이 게임은 `clear()` 를 쓰지 않는다), `storageArea` 를 보지 않으므로 같은 탭의 같은 출처 문서가 보낸 sessionStorage 이벤트(같은 키·key null — 이 게임은 sessionStorage 를 쓰지 않는다), 첫 읽기 전에 끝난 변경의 늦은 이벤트도 표시한다. 그러면 원본이 처음부터 '저장 없음'이던 신규 플레이어도 5a' 대신 5b 로 임시 진행(그동안 끝낸 런 결과 포함)을 버리고, 결과 화면이면 이미 버려진 결과에 '이번 세션에만 기록' 경고가 뜬다(검토 발견 R3-N1). 이벤트에는 변경 시각·의도가 없어 초기화와 구별할 수 없으므로, 다른 탭의 초기화를 되돌리지 않는 쪽(넓은 표시)을 택했다 — 버려지는 것은 '이번 세션에만 기록'을 알린 임시 진행뿐이고, 원본은 어느 쪽이든 쓰지 않는다.
  - 결과 화면 경고의 문구: 기록 직후 저장하지 못한 결과가 결과 화면을 띄우기 전 1초 안에 5b 로 버려지면 규칙 (2) 로 기록 직후의 경고(「…이번 세션에만 기록돼요」)를 그대로 띄운다 — 결과는 이미 이 세션에서도 버려졌다(console.warn 의 버림 경고). 이 경우를 위한 새 문구는 만들지 않았다.
  - 결과 화면 경고와 디버그 도구: 규칙 (2) 는 캡처 뒤 버림이 한 번이라도 있으면 기록 직후의 경고를 유지한다. 1초 창 안에 이 탭이 새 보류 변경을 만드는 경로는 디버그 도구(`DebugBridge.grantCurrency` 등 — DEV·`?debug=1` 전용)뿐이라, 디버그로 결과가 `flush`(5a)로 기록된 뒤 새 보류를 만들고 그것만 5b 로 버려지면 결과가 저장소에 있어도 경고가 뜬다(검토 발견 R3-N2). 일반 플레이의 1초 창에서 이 탭이 저장을 바꾸는 경로는 페이지 숨김·이탈의 `flush` 뿐이다.
  - 결과 기록 자체의 실패: `recordRunEnd` 의 `finishRun` 이 예외로 실패하면(데이터와 맞지 않는 런 결과 — 부팅 검증을 통과한 데이터에서는 도달하지 않는다) 결과는 저장에도 메모리에도 없지만, 결과 화면 경고는 저장 상태만 보므로 경고가 없거나(저장 가능) '이번 세션에만 기록'으로 뜬다(console.error 만 — 검토 발견 R3-N3, 2차와 같은 동작). `RunEndRecorder` 는 다시 시도하지 않는다.
  - 허브 입장의 기본 선택 확인(`applyDefaultSelection`)에서만 읽기가 실패하고 바로 다음 귀환 정산 확인(`consumePendingReturn`)에서 회복해 5b 로 원본을 다시 읽으면, 기본 선택은 다시 계산하지 않으므로 그 전 스냅샷 기준으로 남는다(첫 읽기 실패 세션의 첫 입장이면 임시 기본값 — 직전 지킴이 없음 → 선택 없음이라 플레이어가 다시 골라야 한다. 검토 발견 R2-B3(b)). 귀환 정산 확인까지 실패하고 지연된 입장 대사(`pickHubArrival`)의 확인에서 회복해 5b 로 원본을 다시 읽으면, 원본의 정산 대기 결과는 이번 입장에서 정산되지 않는다(HubScene 은 입장 때 한 번만 정산하고 외부 변경 알림에서는 다시 그리기만 한다) — 다음 출격 선정산(`startRun`)에서 배너·귀환 대사 없이 1회 지급되거나, 그 전에 새로고침하면 다음 입장에서 배너와 함께 정산된다(검토 발견 V3-03, 지급은 1회). 다음 입장부터는 원본 기준이다.
  - 5b 로 미기록 변경을 버려도 `lastWriteFailed` 는 다음 쓰기가 성공할 때까지 남아 `canPersist` 가 false 다(보수적 — 저장소가 여전히 쓰기를 거부할 수 있다). 허브 경고는 페이지당 한 번이다.
  - 접근성(확인하지 못함): 결과 화면 저장 경고 토스트는 결과 대화 상자(`ResultOverlay` — `role="dialog"`, `aria-modal="true"`) 밖의 `aria-live="polite"` 영역(`Toasts`)에 있어, `aria-modal` 을 따르는 일부 스크린리더는 읽지 않을 수 있다(보조 기술로 확인하지 않았다).
  - 여러 탭이 거의 동시에(수십 ms 안) 쓰면 한쪽 변경이 사라질 수 있다(위 '저장 동시성'의 한계 — 이 정책과 무관).

**새로고침 정책**: 정산 대기 결과는 저장(`hub.pendingReturn`)에만 있다. 결과 화면이나 결과 지연 연출 중의 새로고침·탭 닫기는 결과를 잃지 않고 다음 허브 입장(`consumePendingReturn`) 또는 다음 출격(`startRun` 선정산)에서 1회 정산된다 — `finishRun` 이 결과를 저장소에 기록했을 때(`canPersist` true)의 이야기다. 기록하지 못했으면(읽기 실패로 보류·쓰기 실패·메모리 저장소) 결과는 이번 세션의 메모리에만 있고, 결과 화면을 띄우기 전(결과 지연 1초 동안)에 기록되지 않는 한 결과 화면이 저장 경고를 띄운다(위 (4)). 그때는 페이지를 떠날 때의 `flush`(5e)가 마지막 확인이다: 읽기가 돌아와 이어 쓸 수 있으면(5a·5a' — 쓰기 실패로 남은 결과도 이때 다시 써 본다) 결과가 기록되고, 원본이 바뀌었거나, 기준 원문을 모르는데 원본이 있거나 5a' 단서에 걸렸으면 원본을 따르며 이 결과는 버려진다(5b). 읽기가 돌아오지 않았거나, 다시 쓰지 못했거나, 메모리 저장소면 결과는 사라진다. 던전 도중(`runEnded` 전) 새로고침은 그 런을 버린다. `lastKeeperId`·`lastSelectedId` 는 출격(`startRun`)할 때, 출격 전 대사 커서는 그 대사를 고를 때 이미 저장되므로 다음 기본 선택은 버린 런의 지킴이다. 저장의 결과가 현재 데이터와 맞지 않으면(outcome·캐릭터·지킴이 id) GameSession 이 경고 후 버리고 `hasPendingReturn` 은 false 다. `finishRun` 은 잘못된 outcome 이나 데이터에 없는 id 면 `DataError` 이며 아무것도 기록하지 않는다.

상점: `costIndex: currentLevel` → `costs[level]`, `levelStart` 초기 레벨, `rejectAtMaxLevel`, `requireFunds`, `buyLevelsAtOnce`(`getBuyLevelStep`). 구매는 `tryBuyUpgrade` 가 `save.transact` 안에서 최신 저장으로 평가하고 잔액 차감·레벨 상승을 한 번에 쓴다. 상점 화면의 구매 입력(값 버튼 클릭·탭, 키보드 구매 — §7 HubScene '강화 구매')은 화면에 보인 조건으로 사는 `tryBuyShownUpgrade` 를 쓴다.
- 구매 조건(`PurchaseTerms`): 강화 id·현재 단계·구매할 단계(`getNextUpgradeLevel`)·비용(`getNextUpgradeCost`)·구매 가능 여부(`evaluatePurchase` 의 ok). 상점 행(`buildUpgradeRow`)과 `quotePurchase` 는 같은 스냅샷에서 같은 값을 내므로, 저장이 그대로면 화면에 보인 조건(`shownPurchaseTerms`, §7)과 구매 순간의 최신 조건이 같다 — 정상 구매는 지금처럼 입력 한 번이고, 구매마다 확인 창을 붙이지 않는다.
- `tryBuyShownUpgrade(data, save, shown)`: `transact` 하나 안에서 `quotePurchase` 로 최신 조건(`latest`)을 계산해 실제 차감 직전에 `samePurchaseTerms(shown, latest)` 로 비교한다. 레시피의 스냅샷은 저장소 최신 원본을 반영한 것이다 — 다른 탭의 변경이나 읽기 복구(5b)로 원본을 다시 읽었으면 그 원본이다. 같고 이번 거래의 원본 확인이 보류 진행을 버리지 않았으면(아래) `tryBuyUpgrade` 와 같은 평가(`latest.result`)·같은 change(성공이면 잔액 차감과 단계 상승을 한 번에)로 `{ kind: 'matched', result, latest }` 를, 다르거나 버렸으면 change 없이 `{ kind: 'changed', shown, latest }` 를 돌려준다(차감·단계 상승 없음). 'changed' 는 이 구매의 차감·단계 상승을 쓰지 않는다는 뜻이다 — 같은 거래의 원본 확인(5a·5a' 이어 쓰기, 5b 버림·알림)은 `transact` 규칙대로 일어난다. 재시도하지 않는다 — 다시 사려면 호출한 쪽이 최신 조건으로 화면을 다시 그리고 새 입력을 받는다. 비교 기준은 부를 때 뜬 `shown` 의 사본(`purchaseTermsOf`)이라 거래 도중 호출한 쪽의 객체가 바뀌어도 흔들리지 않는다.
- 잔액은 조건이 아니다: 비교는 누른 줄의 조건 다섯 필드만 한다. 같은 강화를 같은 단계·비용으로 사는 한 잔액이나 다른 줄이 달라도(다른 탭의 변경) 같은 구매로 보고 산다 — 차감은 비용만큼이다(`walletAfter` = 최신 잔액 − 비용). 잔액 차이로 살 수 있는지가 바뀌면 `canBuy` 가 달라 조건 변경이다. 재화 부족 알림의 부족분은 판단에 쓴 최신 비용 − 최신 잔액이다(`shownPurchaseToast` 가 `latest` 의 잔액·단계를 넘긴다, §7).
- 보류 진행을 버린 거래는 사지 않는다: `transact` 전에 `save.discardCount` 를 기억해 두고, 레시피 안에서 값이 늘었으면(이번 거래의 원본 확인이 5b 로 원본을 따르며 기록하지 못한 이 세션의 진행 — 읽기 실패 동안의 정산·구매, 쓰기가 실패한 진행 — 을 버렸다) 조건이 같아도 'changed' 다. 버려진 진행(원본 값으로 바뀐 잔액 — 이번 세션에 더한 몫이 빠짐, 메모리에서 산 다른 강화의 단계 되돌림)과 이 구매의 차감이 한 입력의 결과로 섞이지 않게, 호출한 쪽이 원본 위의 화면을 먼저 보여 주고 새 입력을 받는다. 버릴 진행이 없는 원본 다시 읽기(다른 탭의 변경만)와 5a·5a' 이어 쓰기, 읽기 실패 지속은 `discardCount` 가 그대로라 조건만 본다. `discardCount` getter 는 레시피 안에서 읽어도 재진입 금지에 걸리지 않는다. 'changed' 에 이유 필드는 두지 않는다(화면 안내는 같다 — `UI_TEXT.toastBuyChanged`).
- 읽기 실패: 읽기가 계속 실패하면 `transact` 는 메모리 스냅샷(화면에 그린 상태)으로 레시피를 부르므로 조건이 같아 입력 한 번에 사고, 결과는 메모리에만 둔다((2) — 원본에 쓰지 않는다). 읽기가 돌아와 5a·5a' 로 이어 쓰면 스냅샷을 다시 읽지 않으므로 역시 조건이 같아 한 번에 사고, 보류 진행과 이번 구매를 `setItem` 1회로 기록한다. 5b 로 원본을 다시 읽으면 그 원본 위의 조건과 비교하고, 그 확인이 보류 진행을 버렸으면 조건이 같아도 사지 않는다(위 — 재현 `tests/scene.hubShopTerms.test.ts`).
- 내부 구매 `tryBuyUpgrade`(`GameSession.buyUpgrade`)는 화면 조건 없이 최신 조건으로 바로 사는 기존 의미 그대로다(change 계산만 내부 `purchaseChange` 로 `tryBuyShownUpgrade` 와 함께 쓴다). `evaluatePurchase` 도 의미 그대로이고 단계 계산만 `getBuyLevelStep` 을 쓴다.
- 취소 뒤 조용한 구간: 허브는 'changed' 로 끝난 구매 입력의 시각을 기록하고, 그 뒤 `HUB_INPUT_GUARD.buyChangedQuietMs`(400ms) 안의 구매 입력은 줄과 상관없이 버리며 시각을 갱신한다(`buyInputQuiet`, §7 HubScene '강화 구매'). 연타가 이어지는 동안은 계속 버리고, 손을 멈췄다가 새로 누른 입력만 다시 그린 조건으로 판단한다. 직전 입력이 'changed' 가 아니면(정상 구매·부족·최대 알림) 기다리지 않는다.
- 한계(README '알려진 한계'): 허브는 사지 않은 그 입력을 처리하는 같은 태스크 안에서 동기로 다시 그리므로, 조용한 구간이 지난 뒤 처리되는 새 keydown(`event.repeat` 아님)·click 은 DOM 을 다시 그린 뒤의 입력(사람이 보지 못했을 수 있음)으로 그 조건대로 산다 — 400ms 는 연타를 거르는 값이고(`departQuietMs` 와 같은 근거, §7 가드) 사람이 다시 그린 서랍을 읽었음을 보장하지 않는다. 다른 탭의 `'storage'` 이벤트로 `handleExternalSaveChange` → `refresh` 가 `shownUpgrades` 를 새 행으로 바꾼 직후(사람이 보기 전)의 입력은 다시 그린 조건으로 안내 없이 산다(취소가 아니므로 조용한 구간도 없다 — 여러 탭 동시 플레이는 권장하지 않는다). 버린 진행이 상점과 관계없는 것(대화 커서·선택)뿐이고 누른 줄의 조건이 같아도 그 입력은 'changed' 다. 또 잔액을 비교하지 않으므로(위) 다른 탭의 변경으로 산 뒤의 잔액이 화면에 보이던 잔액 − 비용과 다를 수 있다.

업그레이드 적용: `applyAt: runStart`, `applyTo: freshRunCopy`, `mode: add` → `value += perLevel × level`. refill 은 시뮬레이션 생성자에서(`applyBeforeRefill`).
대사: `cycleMatching` — 카테고리별 커서(초기 `indexStart`)부터 순환 탐색해 `when` 의 모든 키가 일치(`allConditions`)하는 첫 항목, 커서 = 그 인덱스+1. 문맥은 `characterId` ← `DialogueContext.selectedCharacterId`, `outcome` ← 컨텍스트다. 허브 입장 대사(`pickHubArrival`)의 문맥은 `arrivalDialogueContext(summary, selectedId)`(`src/scenes/hubViewModel.ts`)가 정한다: 귀환이면(정산 요약 있음) 이번 런 출격자(`summary.result.characterId`)와 런 결과(`summary.result.outcome`) — `returnReplacesHubEnter` 로 대신 고르는 `hubEnter` 포함, 아니면 현재 선택과 outcome null. 그 밖의 선택·출격 전 대사는 현재 선택을 쓴다. 허브 라인은 캐릭터별 커서(초기 `initialDialogueIndex`).

### 3.1 데이터 검증 규칙 (`validateGameData`)
부팅(`DataManager.get()`)에서 한 번 검사하고, 문제가 있으면 `DataError` 로 멈춘다. 문제는 `경로: 설명` 형식이다.
검사 순서: ① 구조(필수 키·알 수 없는 키·타입·범위·정의 id 의 예약 이름·지원 값·규칙 간 검사) → ② 교차 참조(좌표·바닥 무기 자리가 방 범위 안인지 포함) → ③ 원본 전용 검사(설명용 사본 `weapons[].fireRate`, 그리고 ①·② 가 통과했을 때 텍스처 키 충돌) → ④ ①~③ 이 모두 통과하면 강화 적용 사본을 ①·② 로 다시 검사.

**알 수 없는 키**: 모든 객체는 `src/types/gameData.ts` 에 선언된 키만 허용한다(오타 키도 오류). `hub.economy.saveDefault` 의 키 집합은 {통화 id} ∪ {업그레이드 id} 와 같아야 한다. 검사는 객체의 자기 속성만 본다 — `__proto__`·`constructor`·`toString` 같은 이름도 자기 속성 키로 들어 있으면(`JSON.parse` 는 `"__proto__"` 도 자기 속성으로 만든다) 다른 선언되지 않은 키와 똑같이 거부한다. 다만 JSON 을 자바스크립트 객체 리터럴로 옮기는 번들러를 거치면 — 동봉 JSON 을 읽는 Vite 의 JSON import 가 그렇다(최상위 섹션의 JSON 이 10,000자를 넘지 않을 때이고, 지금 동봉 JSON 은 모든 섹션이 해당한다) — 섹션 안에 적은 `"__proto__": 값` 키는 검증 전에 자기 속성에서 사라진다(값이 객체면 그 객체의 프로토타입이 된다). 검증과 `DataManager` 의 깊은 복사(`structuredClone`)가 모두 자기 속성만 다루므로 게임 동작은 달라지지 않지만, 그렇게 적은 키는 '알 수 없는 키' 오류로 잡히지 않는다.

**정의 id 의 예약 이름**: 정의 id — `meta.id`, `hub.id`, `hub.economy.currency.id`, `characters[].id`·`skill.id`·`mascot.id`, `weapons[].id`, `enemies[].id`, `boss.id`, `boss.patterns[].id`, `dungeon.id`, `upgrades[].id`, `dialogues.<카테고리>[].id` — 는 객체 키로 쓸 수 없는 예약 이름을 받지 않는다. 예약 이름 = SaveManager 가 저장 레코드 키로 거부하는 이름(`UNSAFE_KEYS`: `__proto__`·`prototype`·`constructor`) ∪ `Object.prototype` 이 물려주는 이름(`name in Object.prototype`: `toString`·`toLocaleString`·`valueOf`·`hasOwnProperty`·`isPrototypeOf`·`propertyIsEnumerable`·`__defineGetter__`·`__defineSetter__`·`__lookupGetter__`·`__lookupSetter__` 와 `constructor`·`__proto__`). `proto`·`Constructor`·`tostring`·`toJSON`·`then`·`length`·`name` 처럼 닮은 이름은 받는다. 문제는 그 id 를 정의한 자리 한 건이다(예: `upgrades[1:constructor].id: 객체 키로 쓸 수 없는 예약 이름입니다 — id 는 저장·조회 레코드의 키가 될 수 있어 __proto__·prototype·constructor 와 Object.prototype 이 물려주는 이름(toString·valueOf·hasOwnProperty 등)은 받지 않는다 (받은 값: "constructor")`).
- 이유: id 는 일반 객체의 키가 된다. 통화·업그레이드 id 는 `saveDefault`·저장 `economy` 의 키이고(업그레이드 id 는 강화 레벨·구매 결과 조회 레코드의 키이기도 하다), 캐릭터 id 는 저장 `hub.hubLineCursors` 의 키다. `UNSAFE_KEYS` 의 이름이면 SaveManager 가 `RangeError` 를 던지고(통화·업그레이드 id 는 생성자, 캐릭터 id 는 허브 대사 커서 쓰기), `Object.prototype` 이 물려주는 이름이면 레코드에 그 키가 없어도 `record[id]` 가 상속 속성을 돌려줘 "없으면 기본값"(`record[id] ?? 기본값`) 조회가 틀어진다. 저장에 쓰이지 않는 id(무기·적·보스 패턴 등)에도 같은 규칙을 적용해 어떤 id 든 객체 키로 안전하게 쓸 수 있게 한다.
- 한 기준: 검증기는 SaveManager 가 내보낸 `UNSAFE_KEYS` 를 그대로 가져다 쓰고 기준은 그보다 넓다. 그래서 부팅 검증을 통과한 데이터는 SaveManager 가 거부하지 않는다(§3 '값 규칙').
- 저장 레코드의 키가 되는 문자열과 검사: `economy` 의 키 = 통화 id·업그레이드 id(이 규칙 + `saveDefault` 키 집합 검사), `hub.hubLineCursors` 의 키 = 캐릭터 id(이 규칙), `hub.dialogueCursors` 의 키 = 대사 카테고리(데이터 문자열이 아니라 코드의 고정 목록 `DIALOGUE_CATEGORIES` 이고, `dialogues` 의 키는 '알 수 없는 키' 검사가 그 목록으로 묶는다). `lastKeeperId`·`lastSelectedId`·`pendingReturn` 의 id 는 키가 아니라 값이다.
- 참조(`hub.selectableIds`, `startingWeaponId`, 루팅 풀의 `id`, `normalRosters`, `dungeon.bossId`, `boss.cycle`, 대사의 `speakerId`·`when.characterId`)에는 이 규칙을 따로 적용하지 않는다. 정의되지 않은 이름을 가리키면 교차 참조 검사가 `존재하지 않는 … id` 로 보고하므로 같은 원인을 두 번 보고하지 않는다. 예약 이름 id 에는 `hub.economy.saveDefault: … 키가 없습니다` 도 덧붙이지 않는다(위의 번들러 경로에서는 `"__proto__"` 키를 적어 두어도 없다고 보이기 때문이다).

**지원 값 고정**: 아래 값은 현재 구현이 표에 적은 값의 동작만 가진다(읽는 코드가 없거나, 한 값만 가정하거나, 횟수·칸 수처럼 0 과 1 만 서로 다른 동작을 가지거나, 화면이나 방이 감당하는 범위가 정해져 있다). 다른 값은 `지원하지 않는 값(현재 구현은 X 만 지원): 이유` 오류다(두 값이면 X = `0 또는 1`, 범위면 X = `0~10`).

| 경로 | 지원 값 | 이유 |
|---|---|---|
| `meta.rules.interiorObstacles` | false | 방 안 장애물 미구현 |
| `meta.rules.attacks.enemyOwnerDeathCancelsShots` | false | 발사한 적이 죽어도 적 탄은 남는다 |
| `meta.rules.attacks.allowBodyOverlap` | true | 몸체 밀어내기 미구현 |
| `meta.rules.damage.critEnabled`, `characters[].stats.critRate` | false, 0 | 치명타 미구현 |
| `meta.rules.run.cutInPausesGame` | false | 컷인 중에도 진행 |
| `hub.solo`, `hub.partySize` | true, 1 | 1인 출격만 구현 |
| `hub.selectableIds` | 정확히 2명 | 선택되지 않은 1명이 지킴이(`keeper: unselectedCharacter`), 허브 2열 배치 |
| `hub.economy.accountWide` | true | 재화·강화 레벨은 한 저장(계정)에 기록 |
| `hub.economy.shop.applyBeforeRefill` | true | 강화 적용 후 `fullAtStart` 충전 |
| `characters[].mascot.cosmeticOnly` / `hasCollision` / `targetable` / `canAttack` | true / false / false / false | 장식용 따라다니기만 구현 |
| targetPulse 스킬 `maxHitsPerEnemyPerPulse` | 0 또는 1 | 펄스는 한 틱의 순간 판정이라 범위 안의 적을 펄스마다 1회 맞히거나(1) 하나도 맞히지 않는다(0: 대상을 찾아 펄스·연출은 일어나고 `pulse.hitCount` 0, 피해 없음). 2 이상이어도 1회라 거부 |
| targetPulse 스킬 `canClearBullets` | false | 탄 제거는 근접 휘두르기·dash 만 |
| 원거리 무기 `canClearBullets`, 근접 무기 `projectileSpeed` | false, 0 | 같은 이유 / 근접은 투사체 없음 |
| charge·ground 공격과 보스 패턴의 `erasable` | false | 탄 제거 대상은 line/fan/radial 투사체뿐 |
| ground 공격 `maxHits`, 보스 ground `maxHitsPerBlast` | 0 또는 1 | 지면 폭발은 한 틱의 순간 판정이라 범위 안의 대상을 폭발마다 1회 맞히거나(1) 맞히지 않는다(0: 예고·폭발 연출과 `groundBlast` 이벤트만, 피해 없음). 2 이상이어도 1회라 거부 |
| line 공격 `anglesDeg` | [0] | 탄은 fan 과 같이 `anglesDeg` 항목마다 나가지만 line 의 예고선(`aimLine`)은 조준 방향 한 줄만 그린다 — 각도 오프셋·여러 갈래는 갈래마다 예고선(`fanRays`)을 그리는 kind `fan` 을 쓴다 |
| `boss.baseMovePxS` | 0 | 보스는 돌진 패턴으로만 이동 |
| `dungeon.returnAllowed`, `dungeon.killAllForClear` | false, true | 되돌아가는 문 없음, 모든 적 처치로만 정리 |
| `dungeon.normalCountOptions` 의 각 값 | 0~10 정수 (`MAX_NORMAL_ROOMS` = 10) | HUD 상단 바는 방마다 진행 핍을 하나씩 그리고 보스 방에서는 그 옆에 보스 HP 바를 둔다 — 일반 방이 10개를 넘으면 보스 바가 좁아져 이름·HP 글자가 넘친다. 게임 수치가 아니라 HUD 가 감당하는 구현 지원 범위다(근거는 아래 '일반 방 수 상한') |
| `dungeon.zone` | 1 | 구역 번호를 읽는 코드가 없어(진행·표시 모두) 다른 값은 조용히 무시된다 — MVP 던전은 1구역 하나뿐. 값을 열어 두면 바꿔도 아무 일이 없으므로 고정하고, 구역 진행·표시를 구현할 때 함께 연다 |
| `dungeon.loot.rollsPerRoom` | 0 ~ 방 범위 안에 놓이는 자리 수 (동봉 수치에서 0~11) | 일반 방을 정리하면 무기가 최대 `rollsPerRoom` 개 떨어지고, 떨어진 순서대로 기준 자리(`defaultFloorPositionPx`)에서 x 로 24px 씩 벌려 놓는다 — 그보다 많으면 방 밖에 놓인다. 게임 수치가 아니라 방 폭·기준 자리·간격에서 계산하는 구현 지원 범위다(계산과 근거는 아래 '바닥 무기 자리') |
| `dungeon.loot.maxLootWeapons` | 0 또는 1 | 루팅 무기 슬롯 1칸(1) 또는 슬롯 없음(0: 바닥 무기를 집을 수 없다 — 상호작용 안내·강조·장착이 없고 문 상호작용을 막지 않는다. 드롭은 `normalDropChance`·`treasureDropChance` 대로 일어나므로 바닥 무기를 없애려면 드롭 확률도 0). 2칸 이상은 미구현 |
| `dungeon.loot.starterLocked` / `manualSwitch` | true / false | 기본 무기 고정, 수동 전환 없음 |
| `dungeon.loot.discardFloorItemsOnRoomExit` / `discardEquippedLootOnReturn` | true / true | 방을 나가거나 귀환하면 항상 폐기 |
| 캐릭터 기본 무기의 `mpCost` | 0 | MP 부족 시 대신 쓰는 무기(`insufficientMp: useStarterForThisAttack`) |

**규칙 간·교차 검사**
- `run.skillPriorityOverBasic`, `damage.playerAttacksBeforeEnemyDamage` 는 고정하지 않고 `tickOrder` 와의 일치만 본다: true ⇔ `skill` 이 `basic` 보다, `damageEnemies` 가 `damagePlayer` 보다 앞. 실행 순서는 `tickOrder` 로만 정해진다.
- `defaultKeys`: KeyboardEvent.code 허용 목록만 쓸 수 있다 — KeyA~Z, Digit0~9, Numpad0~9·NumpadEnter·NumpadAdd·NumpadSubtract·NumpadMultiply·NumpadDivide·NumpadDecimal, ArrowUp/Down/Left/Right, Space, Enter, ShiftLeft/Right, 문장부호 키(Comma·Period·Slash·Semicolon·Quote·BracketLeft/Right·Backslash·Minus·Equal·Backquote). 제외와 이유:
  - Control·Alt·Meta(좌우): keydown 이 ctrlKey·altKey·metaKey 가 켜진 채 오고 InputManager·허브·대화창·결과창은 그런 입력을 브라우저 단축키로 보고 무시한다. 한국어 배열에서는 오른쪽 Alt·Ctrl 이 한/영·한자 키로 쓰이기도 한다.
  - Escape(대화 건너뛰기·상점 닫기 UI 키), Tab(포커스 이동), F1~F12(브라우저 기능 키).
  - Backspace·Delete·Insert·Home·End·PageUp·PageDown: 편집·탐색 키. Mac 키보드와 많은 노트북에는 없거나 Fn 조합으로만 눌리고(배열 의존), Backspace 는 예전 브라우저·일부 설정에서 '뒤로 가기'다.
  - CapsLock·NumLock·ScrollLock: 토글 키. macOS 브라우저는 CapsLock 의 keydown·keyup 을 누르고 뗄 때가 아니라 켜고 끌 때 보내고, CapsLock 은 한/영 전환에도 쓰인다.
  - ContextMenu(문맥 메뉴), PrintScreen(OS 가 가로챔), Pause(노트북에 없음), Lang1·Lang2·KanaMode·Convert·NonConvert(IME 전환), IntlBackslash·IntlRo·IntlYen·NumpadEqual·NumpadComma(일부 배열 전용).
- `defaultKeys` 동작끼리 같은 키 금지. InputManager 보조 키(Space = 공격, ShiftLeft/Right = 스킬)는 같은 동작의 기본 키로만 쓸 수 있다.
- 허브 보조 키 가림: 허브(`src/systems/hubKeys.ts`)는 서랍 상태별 배치(닫힘 `room` / 열림 `shop`)마다 데이터 키(`defaultKeys`)를 먼저 묶고, 허브 UI 보조 키(`HUB_AUX_KEYS` — ←/→ 이전·다음 캐릭터, Q 상점 열기, Q·Esc 상점 닫기, ↑/↓ 강화 항목, Enter·NumpadEnter 구매)는 남은 것만 더한다. `findHubKeyGaps` 가 키가 하나도 남지 않은 허브 동작을 찾으면 그 동작의 보조 키를 차지한 `defaultKeys` 칸의 경로로 거부한다(예: `meta.rules.defaultKeys.interact: "KeyQ" 는 허브 보조 키(상점 열기)와 겹칩니다 — … 서랍(강화 상점)이 닫혀 있을 때 이 키는 출격 키가 되어 상점 열기 키가 하나도 남지 않습니다 …`). 지금 보조 키 표에서는 닫힌 서랍의 상점 열기(Q)만 빌 수 있다: `interact`(출격)·`attack`(대화)·`move[1]`(이전 캐릭터)·`move[3]`(다음 캐릭터)을 `KeyQ` 로 두면 거부, `move[0]`·`move[2]`·`skill` 은 `KeyQ` 여도 통과(닫힌 서랍 배치에 쓰이지 않고 열린 서랍에서는 Esc 가 닫기로 남는다), `interact` = `ArrowLeft` 도 통과(이전 캐릭터 선택은 `move[1]` 이 남는다). `defaultKeys` 의 형식·중복 검사가 통과한 뒤에만 실행한다.
- 공격 한 주기 > 0: 적 `windupMs + recoveryMs`, 보스 radial `windupMs + 마지막 volleyTimesMs + recoveryMs`, 보스 charge `windupMs + recoveryMs`, 보스 ground `windupPerBlastMs × blasts + gapAfterBlastMs × (blasts − 1) + recoveryMs`. 돌진 `durationMs` 는 벽에 막히면 첫 틱에 끝나므로 넣지 않는다. 0 이면 한 틱 안에서 공격이 상태 전이 상한까지 반복된다.
- 움직이는 적(`movePxS > 0`)은 `maxPx − minPx ≥ movePxS / tickHz` (좁으면 밴드를 건너뛰며 공격하지 못한다).
- `saveDefault[업그레이드 id] === shop.levelStart` (새 저장의 처음 레벨), 그리고 `≤ upgrades[].maxLevel`.
- 0 이상 안전 정수(`Number.isSafeInteger`, 2^53 − 1 = 9007199254740991 이하): 저장·정산에서 정수로 쌓이는 수량 — `upgrades[].costs` 각 값, `upgrades[].maxLevel`, `hub.economy.saveDefault` 의 모든 값(통화·업그레이드 레벨), `hub.economy.shop.levelStart`, 보상 금액 `hub.economy.reward.start`·`normalClear`·`bossClear`·`treasure`·`perKill`. 2^53·1e21 처럼 `Number.isInteger` 로는 정수지만 안전 정수가 아닌 값도 `안전 정수 상한(…) 이하여야 합니다` 로 거부한다. 소비자 기준과 같다: SaveManager 는 saveDefault 위반을 생성자 `RangeError` 로, Economy(`getNextUpgradeCost`)는 그런 비용을 구매 불가(`noCost`)로, GameSession 은 안전 정수를 넘는 런 결과를 0 으로 다룬다 — 부팅 검증에서 먼저 `DataError` 로 거부한다. 보존율 `deathRetention`·`clearRetention` 은 정산 때 곱한 뒤 내림하는 비율이라 0 이상 실수다.
- 일반 방 수 상한: `dungeon.normalCountOptions` 의 각 값은 0 이상 `MAX_NORMAL_ROOMS`(= 10, `src/systems/DataManager.ts`) 이하 정수여야 한다. 게임 수치가 아니라 HUD 가 감당하는 구현 지원 범위다. 방은 `dungeon.order` 를 펼친 것이라 일반 방 N개면 최대 N + 3개(시작·보물·보스 + 일반 N, `order` 는 토큰 중복을 받지 않는다)이고, HUD 상단 바는 방마다 진행 핍을 하나씩 그리며 보스 방에서는 핍 줄과 보스 HP 바가 진행 영역을 나눠 쓴다. 디자인 해상도 1280×720(동봉 `roomSizePx` 480×288)에서 `src/ui/ui.css` 치수로 계산하고 브라우저에서 잰 값: 진행 영역 680px(상단 바 안쪽 1232 − 방 이름 블록 320 − 획득 조각 블록 200 − 간격 16 × 2), 보스 방의 핍 줄 84 + 28N px(핍 22 × (N + 2) + 보스 핍 28 + 핍 사이 6 × (N + 2)), 보스 바 582 − 28N px(680 − 간격 14 − 핍 줄), 바 머리줄 안쪽 = 보스 바 − 24px. 동봉 데이터의 머리줄(보스 이름 106 + 페이즈 칩 60 + HP 글자 `600 / 600` 64 + 간격 16)에는 246px 가 필요하다 — N = 10 이면 278px(여유 32), N = 11 이면 250px(여유 4), N = 12 면 222px 라 HP 글자가 바 밖으로 24px 넘치고, N ≥ 13 이면 넘친 글자가 획득 조각 블록 자리까지 들어간다. 보스 방이 아닌 방의 핍 줄(100 + 36N px)은 N = 16(676px)까지 들어가고 17(712px)부터 넘친다. 그래서 조금 더 긴 보스 이름에도 여유가 남는 10 이 상한이다(방은 모두 13개 이하). 0 은 받는다(일반 방 없이 시작 → 보물 → 보스). 정수가 아니면 `정수여야 합니다`, 음수면 `0 이상이어야 합니다`, 10 을 넘으면 — 1e9, 2^53·1e21 처럼 안전 정수가 아닌 값도 — `dungeon.normalCountOptions[i]: 지원하지 않는 값(현재 구현은 0~10 만 지원): HUD 상단 바는 … (받은 값: 11)` 한 건으로 거부한다. 강화 적용 사본에도 적용된다(`dungeon.normalCountOptions.*` 를 올리는 강화가 상한을 넘기면 그 레벨에서 거부). 다만 사본 검사는 같은 값을 반대 부호로 바꾸는 강화의 중간 조합을 확인하지 않으므로(아래 '강화 적용 사본'의 한계) 그런 조합의 런 사본에서는 일반 방 수가 상한을 넘을 수 있다 — 예: `dungeon.normalCountOptions.*` 를 +4·+4·−3 하는 1레벨 강화 셋은 단독([7, 8]·[7, 8]·[0, 1])과 전부 최대([8, 9])가 모두 통과하지만 앞의 둘만 산 런은 [11, 12] 다. 이 상한으로 `planDungeon` 이 만드는 방 수도 작게 묶여 1e9 같은 값으로 런 시작이 멈추지 않는다. 위 치수 계산은 `tests/data.roomCount.test.ts` 가 `ui.css`·`src/config/layout.ts` 에서 다시 계산해 확인한다(머리줄에 필요한 246px 는 브라우저에서 잰 값이다). 상한의 전제는 둘이다 — 동봉 방 폭(`meta.rules.roomSizePx[0]` = 480)과 동봉 보스의 이름 길이·HP 자릿수(머리줄에 필요한 246px 가운데 보스 이름 106px 는 `boss.name`, HP 글자 64px 는 `boss.hp` 에서 나온다). 방 폭: 디자인 해상도의 폭은 `roomSizePx[0] × 2 + 320`(`src/config/layout.ts`)이라 방 폭 W 에서 진행 영역은 2W − 280px 이고, `roomSizePx` 를 줄이면 같은 N 에서도 보스 바가 좁아진다(방 폭 440 으로 재면 진행 영역 600px, N = 10 에서 보스 바 222px·머리줄 안쪽 198px 라 HP 글자가 넘친다. N = 4 는 보스 바 390px 로 들어간다). 보스 이름·HP: 동봉 방 폭에서 N = 10 의 머리줄 여유는 32px 뿐이라, 보스 이름이 길어지거나 HP 자릿수가 늘어 머리줄이 그보다 더 길어지면 넘친다. 검증은 이 조합(방 폭 × 일반 방 수 × 보스 이름 길이·HP 자릿수)을 따로 보지 않는다 — 상한 이내의 값이라도 방 폭을 줄이거나 보스 이름·HP 글자가 길어지면 보스 HP 바의 글자가 넘칠 수 있다.
- 바닥 무기 자리(`dungeon.loot.rollsPerRoom` 의 지원 범위): 일반 방을 정리할 때 놓일 수 있는 모든 바닥 무기 자리가 방 범위 안이어야 한다. 시뮬레이션은 일반 방을 정리하면 `rollsPerRoom` 번 추첨하고(§2.10) 떨어진 무기를 순서대로 기준 자리 `dungeon.loot.defaultFloorPositionPx` 에서 +x 로 `FLOOR_ITEM_SPREAD_PX`(= 24px)씩 벌려 놓는다 — 방 경계로 자르지 않으므로 많으면 방 밖에 놓인다. k번째(0부터) 자리 = `[기준 x + 24 × k, 기준 y]`, 방 범위 = 다른 좌표 검사(`dungeon.spawnPx`·문·적 슬롯 등)와 같은 0..`meta.rules.roomSizePx`(경계 포함)다. 규칙: `rollsPerRoom` 이 1 이상이면 마지막 자리(순번 `rollsPerRoom − 1`)가 방 범위 안이어야 한다(x 는 순번에 따라 늘기만 하므로 마지막 자리만 본다). 지원 범위는 고정 숫자가 아니라 방 폭·기준 자리·간격에서 계산한다 — 동봉 수치(방 폭 480, 기준 x 240)에서는 240 + 24 × 10 = 480 까지라 0~11 이고(동봉 값 1), 기준 x 가 0 이면 0~21, 방 폭이 600 이면 0~16 이다. 게임 수치가 아니라 방이 감당하는 구현 지원 범위다. 넘으면 `dungeon.loot.rollsPerRoom: 지원하지 않는 값(현재 구현은 0~11 만 지원): 일반 방을 정리하면 무기가 최대 rollsPerRoom 개 떨어지고, 떨어진 순서대로 defaultFloorPositionPx([240, 96])에서 x 로 24px 씩 벌려 놓는다 — 12번째부터는 방 범위(0..480, 0..288) 밖에 놓인다 (받은 값: 12)` 한 건으로 거부한다. 자리 계산은 `src/sim/lootSlots.ts`(`FLOOR_ITEM_SPREAD_PX`, `floorItemSlotPx(base, order)`) 하나이고 시뮬레이션(`rooms.ts`)과 검증기가 함께 쓴다 — 그래서 검증을 통과한 데이터에서는 시뮬레이션이 놓는 자리도 방 범위 안이다(남은 폭 ÷ 간격 어림이 부동소수 반올림으로 한 칸 어긋나는 기준 자리에서도 시뮬레이션의 계산을 따른다). 자리마다 돌지 않고 산술로 판정하므로 1e9 도 바로 거부하고, 2^53·1e21 처럼 안전 정수가 아닌 정수도 같은 문구 한 건이다. 이 범위로 방 정리 한 틱의 추첨 횟수도 방 폭 ÷ 간격 + 1 이하로 묶인다(동봉 방 폭에서는 11 이하라 1e9 같은 값으로 방 정리 틱이 멈추지 않는다). 다만 방 크기(`meta.rules.roomSizePx`) 자체에는 상한이 없어서, 방 폭을 함께 아주 크게 하면 큰 `rollsPerRoom` 도 통과하고 방 정리 한 틱이 그만큼 길어진다(예: 방 폭 2.4e8 이면 9,999,991 까지 통과하고 정리 한 틱에 약 2초). 드롭 확률(`normalDropChance`)과 무관하게 적용한다(추첨은 확률이 0 이어도 `rollsPerRoom` 번 돈다). 0 은 받는다(추첨하지 않는다). 같은 원인을 두 번 보고하지 않는다: 정수가 아니면 `정수여야 합니다`, 음수면 `0 이상이어야 합니다` 한 건만 나오고, 기준 자리가 방 밖이면 `dungeon.loot.defaultFloorPositionPx: 방 범위(0..480, 0..288) 밖의 좌표입니다 …` 한 건만, 방 크기·기준 자리가 구조 검사를 통과하지 못하면 그 문제만 나온다. 보물 방은 0번 자리(기준 자리) 하나만 쓴다. 강화 적용 사본에도 적용된다: `rollsPerRoom` 을 올리거나 기준 자리(`dungeon.loot.defaultFloorPositionPx.0`)·방 폭(`meta.rules.roomSizePx.0`)을 옮기는 강화가 범위를 넘기면 그 레벨에서 거부한다(`upgrades[i:id] Lv n 적용 후 dungeon.loot.rollsPerRoom: …`). 일반 방 수 상한과 같은 한계가 있다 — 반대 방향으로 작용하는 강화의 중간 조합은 확인하지 않는다(아래 '강화 적용 사본'의 한계). 예: `rollsPerRoom` 을 +5·+6·−1 하는 1레벨 강화 셋은 단독(6·7·0)과 전부 최대(11)가 모두 통과하지만 앞의 둘만 산 런은 12 라 12번째 무기가 방 밖(x 504)에 놓인다. −1 대신 기준 x 를 −24 하는 강화여도 같다(전부 최대는 기준 x 216 에 12개라 통과). 테스트: `tests/data.lootSlots.test.ts`(경계·문구·한 원인 한 건·강화 사본, 그리고 실제 런의 `lootDropped` 좌표를 공용 함수 결과와 비교).
- 한 런 보상 누계 상한(`hub.economy.reward`): 시뮬레이션은 보상 금액을 런 동안 그대로 더하므로(start 로 시작, 보물 방 입장 treasure, 전투 방 정리 normalClear/bossClear, 적·보스 처치 perKill) `start + treasure × 보물 방 수 + bossClear × 보스 방 수 + normalClear × N + perKill × (일반 방 N개의 로스터 적 수 + 보스 방 수)` 가 2^53 − 1 이하여야 한다. N = `normalCountOptions` 의 최댓값(가중치와 무관), 일반 방 i 의 로스터 = `normalRosters[i % 개수]`, 보물·보스 방 수 = `dungeon.order` 의 토큰 수. 강화 적용 사본에도 적용되므로 보상 금액 강화의 최대 레벨도 이 상한으로 확인된다. 보상 금액이나 일반 방 수가 구조 검사에서 이미 거부된 데이터(예: 지원 범위를 넘는 `normalCountOptions`)에는 이 검사를 하지 않는다 — 같은 원인을 넘친 누계로 한 번 더 보고하지 않는다.
- `weapons[].fireRate` 는 `1000 / intervalMs` 와 같아야 한다(오차 0.005) — 원본 데이터에만 적용하는 원본 전용 검사다. `fireRate` 는 런타임이 읽지 않는 설명용 사본이고 공격 간격은 `intervalMs` 로만 정해진다. 업그레이드(mode add)는 실제 값만 바꾸고 사본은 그대로 두므로 강화 적용 사본에는 이 검사를 하지 않는다 — 강화로 바뀐 공격 간격은 `fireRate` 에 반영되지 않는다(1000 / intervalMs 는 레벨에 선형이 아니어서 fireRate 강화로 맞출 수도 없다). 예: `weapons.*.intervalMs` 를 레벨마다 −20 하는 강화는 통과하고, `intervalMs` 를 0 이하로 만드는 강화는 사본 검사에서 `upgrades[i:id] Lv n 적용 후 weapons[j:id].intervalMs: 0보다 커야 합니다 …` 로 거부된다.
- 텍스처 키 충돌 — 원본 전용 검사: 부팅 검증을 통과한 데이터로 만든 에셋 매니페스트(`buildAssetManifest`, §4)의 텍스처 키는 서로 겹치지 않는다. 텍스처는 키마다 하나만 등록되므로(같은 키의 둘째 엔트리는 플레이스홀더 생성을 건너뛰고, `ASSET_FILE_MAP` 도 키 → 파일 하나다) 키가 겹치면 한쪽 그림이 다른 쪽에도 쓰인다. 검증기는 겹치는 이름을 따로 적어 두지 않고 매니페스트를 직접 만들어 중복 키를 찾는다 — 키 규칙(`src/systems/textureKeys.ts`)이 바뀌어도 검증기는 그대로다. 지금 키 규칙에서 데이터로 만들 수 있는 충돌은 하나뿐이다: 원거리 무기(`kind: projectile`)의 id 가 `enemy` 면 투사체 키 `proj.<무기 id>` 가 적 탄 공용 키 `proj.enemy` 와 같아진다. (데이터 id 로 만드는 키는 `sd.`·`portrait.`·`mascot.`·`enemy.`·`boss.`·`weapon.`·`proj.` + id 이고 코드가 고정한 공용 키는 `proj.enemy`·`tile.*`·`door.*`·`hub.*`·`vfx.*` 라, 두 쪽이 접두사를 함께 쓰는 것은 `proj.` 뿐이다. 접두사가 다른 키는 id 가 무엇이든 같아질 수 없고, 접두사가 같은 키끼리는 id 유일성 — 캐릭터·무기·적 id 중복 금지, 캐릭터 간 마스코트 id 중복 금지, 보스는 하나 — 이 막는다.) 문제는 그 id 를 정의한 자리 한 건이다: `weapons[4:enemy].id: 이 id 로 만든 원거리 무기 투사체 텍스처 키 "proj.enemy" 가 코드가 고정해 둔 공용 텍스처 키(textureKeys.ts)와 겹칩니다 — 텍스처는 키마다 하나만 등록되어 한쪽 그림이 다른 쪽에도 쓰인다 (받은 값: "enemy")`. 겹치지 않는 id 는 거부하지 않는다 — 근접 무기(`kind: sector`)는 투사체 키를 만들지 않으므로 id 가 `enemy` 여도 통과하고, 적 id `enemy`(`enemy.enemy`)나 원거리 무기 id `proj.enemy`(`proj.proj.enemy`)도 통과한다. 매니페스트는 GameData 형태를 전제하므로 ①·② 가 통과한 데이터에만 실행한다: 다른 구조·교차 문제가 있으면 그것을 고친 뒤에 보고되고, id 중복처럼 이미 보고된 원인을 한 번 더 보고하지 않는다(`fireRate` 문제와는 함께 보고된다). 키는 id 와 무기 `kind` 로만 정해지고 강화(mode add)는 숫자만 바꾸므로 강화 적용 사본에는 이 검사를 하지 않는다. 테스트: `tests/data.textureKeys.test.ts`(실제 키 규칙 — 검증 결과를 같은 사본으로 만든 매니페스트의 중복 키와 비교), `tests/data.textureKeyRules.test.ts`(키 규칙을 바꿔 끼워도 같은 검사가 중복을 잡는지).
- 강화 적용 사본: 위 검사(구조·교차·원본 전용)가 모두 통과하면 `buildRunData` 로 업그레이드마다 단독 Lv 1..maxLevel(다른 업그레이드 Lv 0), 이어서 전부 maxLevel 을 적용한 사본을 구조·교차 검사로 다시 확인한다(원본 전용 검사는 하지 않는다). 음수 `shieldDelayMs`, 0 이하 HP·`intervalMs`, 소수 보상 금액, 한 런 보상 상한 초과 같은 강화 결과를 부팅 때 잡는다. 문제는 `upgrades[1:mirror_polish] Lv 4 적용 후 meta.rules.damage.shieldDelayMs: …` 처럼 조합을 앞에 붙여 보고한다(업그레이드별 첫 실패 레벨만). 같은 값을 반대 부호로 바꾸는 중간 조합은 따로 확인하지 않는다 — 한 규칙에 함께 걸린 여러 값을 서로 반대 방향으로 바꾸는 강화들의 중간 조합도 같다. 그런 조합의 런 사본에서는 사본 검사로 확인하는 규칙(위의 일반 방 수 상한·바닥 무기 자리 등)이 지켜지지 않을 수 있다.

**해석**: `run.fullAtStart` 에 `hp` 가 없어도 HP 는 항상 최대로 시작한다(HP 0 은 사망). `shield`·`mp` 는 목록에 있을 때만 최대, 없으면 0 으로 시작한다.

## 4. 에셋 계층 API (assets 담당)

```ts
// src/systems/AssetManifest.ts
export type PlaceholderSpec =
  | { type: 'sd'; characterId: string } | { type: 'portrait'; characterId: string }
  | { type: 'mascot'; characterId: string; mascotId: string } | { type: 'enemy'; enemyId: string }
  | { type: 'boss'; bossId: string } | { type: 'weaponIcon'; weaponId: string }
  | { type: 'projectile'; weaponId: string } | { type: 'common'; key: string };
export interface AnimSpec { key: string; frames: number[]; frameRate: number; repeat: number }
export interface AssetEntry { key: string; kind: 'image' | 'spritesheet'; width: number; height: number;
  frameWidth?: number; frameHeight?: number; frameCount?: number; anims?: AnimSpec[];
  placeholder: PlaceholderSpec; file: string | null }
export const ASSET_BASE_PATH: string;                       // 'assets/'
export const ASSET_FILE_MAP: Readonly<Record<string, string>>; // 텍스처 키 → public/assets 기준 경로 (기본 비어 있음 + 주석 예시)
export function buildAssetManifest(data: Readonly<GameData>): AssetEntry[];
export function projectileTextureSize(vfx: string): [number, number];   // 무기 vfx 별 투사체 크기, 모르는 이름은 8×8
export function findUnknownVfxNames(data: Readonly<GameData>): string[]; // 렌더러가 모르는 연출 이름 경고 문장 목록
// src/systems/PlaceholderTextureFactory.ts
export class PlaceholderTextureFactory { constructor(scene: Phaser.Scene, data: Readonly<GameData>); generate(entry: AssetEntry, opts?: { replace?: boolean }): void; generateAll(entries: AssetEntry[]): void }
// src/systems/placeholderArt.ts — 플레이스홀더 픽셀아트 (환경 팔레트 파생 포함)
export function environmentSources(data: Readonly<GameData>): EnvironmentSources;   // dark·cool·warm·light 원천 색
export function deriveEnvironmentPalette(data: Readonly<GameData>): EnvironmentPalette; // 환경 색 키 → 색 (ENVIRONMENT_COLOR_KEYS)
// src/render/colors.ts
export function environmentColors(data: Readonly<GameData>): EnvironmentColors;    // 같은 팔레트의 Phaser·DOM 색 숫자
// src/systems/AssetLoader.ts
export interface AssetReport { loaded: string[]; placeholders: string[]; failed: string[] }
export class AssetLoader { constructor(scene: Phaser.Scene, data: Readonly<GameData>); readonly manifest: AssetEntry[]; queue(): void; finalize(): AssetReport }
// src/systems/TextureBridge.ts  — DOM(<img>)에 Phaser 텍스처를 표시 (원본 크기 data URL, 표시 배율은 DOM 이 정한다)
export function getTextureDataUrl(textures: Phaser.Textures.TextureManager, key: string, frame?: string | number): string | null;
export function getPortraitDataUrl(textures: Phaser.Textures.TextureManager, characterId: string): string | null;
export function getWeaponIconDataUrl(textures: Phaser.Textures.TextureManager, weaponId: string): string | null;
export function clearTextureDataUrlCache(): void;
// src/scenes/BootScene.ts — preload: queue(), create: finalize() → registry 'assetReport' → scene.start(SceneKeys.Hub)
```
- 키/프레임 규약은 `src/systems/textureKeys.ts`. 모든 캐릭터·마스코트·적·보스·무기(아이콘+원거리 투사체)·공용(타일/문/허브/VFX) 텍스처를 생성.
- 부팅 검증을 통과한 데이터의 매니페스트 텍스처 키는 서로 겹치지 않는다 — 검증기(`src/systems/DataManager.ts`)가 `buildAssetManifest` 를 직접 불러 중복 키를 찾는다(§3.1 '텍스처 키 충돌'). 의존은 DataManager → AssetManifest 한쪽이다(`AssetManifest.ts` 는 `src/types/gameData.ts` 의 타입과 `textureKeys.ts` 만 import 한다).
- 플레이스홀더는 JSON `palette`/`color`/`vfxColor` 로 채색한 픽셀아트(캔버스 2D, 정수 좌표, 외곽선). LD 포트레이트 192×256(`meta.art.ldPortraitPx`).
- 환경 팔레트: 환경 텍스처(`tile.*`, `door.*`, `hub.floor`·`hub.wall`·`hub.water`·허브 소품)와 허브 배경 구조물·열린 문 빛 색은 `deriveEnvironmentPalette` 가 `characters[].palette` 에서 파생한다 — dark = `palette.dark` 평균, cool·warm = `palette.accent` 중 가장 차가운·따뜻한 색, light = `palette.outfit` 평균. 각 환경 색은 원천 색의 색상·채도를 따르고 명도는 고정한다(`ENV_TONES`). 원천 → 사용처 표는 `public/assets/README.md` §3-1.
- 적 탄 `proj.enemy` 와 보스 여의주 탄 `vfx.pearl` 은 8×8 이다(표시 배율은 §5 `snapPixelScale`).
- 연출 이름: `weapons[].vfx`, `characters[].skill.vfx`, 대시 스킬 `clearVfx` 는 `src/systems/textureKeys.ts` 의 `WeaponVfx` / `SkillVfx` / `SkillClearVfx`(목록 `KNOWN_WEAPON_VFX` / `KNOWN_SKILL_VFX` / `KNOWN_SKILL_CLEAR_VFX`)로 분기한다. 목록에 없는 이름은 `AssetLoader.finalize` 가 `findUnknownVfxNames` 결과를 이름마다 console.warn 으로 알리고 기본 연출로 그린다(로드 실패로 만들지 않는다). `clearVfx` 는 대시로 지운 적탄(`bulletErased{by:'dash'}`)의 연출 이름이다(무기로 지운 탄은 기본 꽃잎). 이름·연출 표는 `public/assets/README.md` §7.
- 매핑된 PNG 로드 실패 시 경고 후 플레이스홀더로 대체.

## 5. 입력 / 렌더 API (render 담당)

```ts
// src/systems/InputManager.ts
export type InputAction = 'up' | 'left' | 'down' | 'right' | 'attack' | 'skill' | 'interact';
export const INPUT_ACTIONS: readonly InputAction[];
export interface InputBindings { codes: Record<InputAction, string[]>; mouseAttack: boolean }  // codes 첫 항목 = 기본 키
export interface InputManagerOptions {
  pointerTarget?: HTMLElement | null;    // 마우스 공격을 받을 캔버스
  touchSurface?: HTMLElement | null;     // 터치의 기준이 되는 #app
  touchLayout?: () => TouchLayout | null;
  interactAvailable?: () => boolean;     // 생략하면 상호작용 탭을 받지 않음
  windowTarget?: EventTarget | null;     // 테스트 대역
  documentTarget?: (EventTarget & { readonly visibilityState?: DocumentVisibilityState }) | null;
}
export interface TouchView { stick: StickState | null; held: Record<TouchRole, boolean>; active: number }
export function buildBindings(rules: Rules): InputBindings;  // defaultKeys + 보조(Space·마우스 좌클릭=공격, ShiftLeft/ShiftRight=스킬)
export function keyLabel(code: string): string;  // 'KeyJ'→'J', 'Digit1'→'1', 'ShiftLeft'→'Shift', 'Enter'→'Enter', 'Escape'→'Esc', 화살표→'←'·'↑'·'→'·'↓',
                                                 // 숫자패드는 'Num' 을 붙인다: 'Numpad1'→'Num1', 'NumpadAdd'→'Num+', 'NumpadSubtract'→'Num-', 'NumpadMultiply'→'Num*',
                                                 // 'NumpadDivide'→'Num/', 'NumpadDecimal'→'Num.', 'NumpadEnter'→'NumEnter'. 표에 없는 코드(F1 등 허용 목록 밖)는 코드 그대로
export function isEditableTarget(target: EventTarget | null): boolean;  // input·textarea·select·contenteditable 이면 게임 입력 아님
export class InputManager {
  constructor(rules: Rules, opts?: InputManagerOptions);
  readonly bindings: InputBindings;
  get isEnabled(): boolean;
  sample(): InputSnapshot;                     // 엣지 소비
  isDown(action: InputAction): boolean;
  consumePress(action: InputAction): boolean;  // sample() 과 같은 래치 — 한 번의 누름은 한 소비자에게만
  cancelTouches(): void; touchView(): TouchView;
  reset(): void; setEnabled(enabled: boolean): void; destroy(): void;
}
// src/render/DungeonRenderer.ts
export interface DungeonRendererOptions { layout: ScreenLayout }
export class DungeonRenderer {
  constructor(scene: Phaser.Scene, data: Readonly<GameData>, opts: DungeonRendererOptions);
  setTouchMode(touch: boolean): void;
  buildRoom(view: RunSimView): void;                                   // 생성 직후 + roomEntered 후 (render 도 방이 바뀐 것을 감지하면 다시 만든다)
  handleEvents(events: readonly SimEvent[], view: RunSimView): void;   // 일회성 VFX
  render(view: RunSimView, frameDtMs: number): void;                   // 매 프레임
  destroy(): void;
}
// src/render/HubBackdrop.ts
export class HubBackdrop {
  constructor(scene: Phaser.Scene, data: Readonly<GameData>, layout: ScreenLayout);
  setCharacters(selectedId: string | null, keeperId: string | null): void;
  update(dtMs: number): void; destroy(): void;
}
// 던전 렌더러 내부 레이어 (DungeonRenderer 가 만든다)
// src/render/RoomLayer.ts       constructor(scene, data); get safeArea(): Box; get doorPosition(); get doorHalfSize(); get kind(); readonly doorGlowColor
// src/render/EntityLayer.ts     constructor(scene, data, vfx: VfxLayer, safeArea: Box); flashPlayerHurt(timeMs)
// src/render/ProjectileLayer.ts constructor(scene, vfx: VfxLayer, zoom: number)
// src/render/FloorItemLayer.ts  iconBoundsOf(uid): { x; y; halfWidth } | null
// src/render/MascotFollower.ts  setBounds(area: Box | null)   // null = 제한 없음(허브)
// src/render/depth.ts           DEPTH (… entity 20 + y × ENTITY_Y_FACTOR → wallFront 30 → hpBar 52 → … → interactHint 80 → number 90 → screenFlash 95), entityDepth(y)
// src/render/renderMath.ts — Phaser 없는 순수 함수 (연출 값은 이름 붙은 상수)
export interface Box { left: number; top: number; right: number; bottom: number }      // 월드 px
export const WALL_FRONT_LIP_PX: number;
export function roomSafeArea(roomW: number, roomH: number, tilePx: number): Box;
export function placeEnemyHpBar(cx: number, cy: number, radius: number, safe: Box): HpBarPlacement;  // ENEMY_HP_BAR
export function mascotCenterBounds(area: Box, spriteW: number, spriteH: number, bobPx: number): Box;
export function mascotTarget(ownerX: number, ownerY: number, offsetX: number, offsetY: number, facingLeft: boolean, bounds: Box | null): Point;
export function doorHintCandidates(door: Point, doorHalfPx: number, wall: WallSide, hintW: number, hintH: number, avoid: Point): HintCandidate[];
export function lootHintCandidates(item: Point, itemHalfPx: number, hintW: number, hintH: number): HintCandidate[];
export function headHintCandidate(playerX: number, spriteTop: number): HintCandidate;
export function chooseHintAnchor(candidates: readonly HintCandidate[], hintW: number, hintH: number,
  avoid: Box | null, safe: Box, previous: HintSlot | null): HintChoice | null;            // INTERACT_HINT_PLACEMENT
export function playerFlashState(timeMs: number, hurtUntilMs: number, invulnerable: boolean, dashing: boolean): PlayerFlashState;  // PLAYER_BLINK
export function snapPixelScale(desiredPx: number, texturePx: number, zoom: number): number;
```
- 키보드는 DOM `keydown/keyup` 의 `event.code` 로 처리(Phaser 키보드 미사용, window 버블 단계), `event.repeat`는 무시한다. 초기화 직후에도 누르고 있던 키를 되살리지 않는다. 바인딩된 게임 키에만 `preventDefault`를 적용하고 Ctrl·Meta·Alt 조합과 편집 가능한 요소(`isEditableTarget`)의 키는 무시한다. 창 blur·문서 숨김 시 초기화한다.
- 마우스 공격은 캔버스의 `pointerdown` 중 `pointerType === 'mouse'` 인 왼쪽 버튼만 받는다. 해제·취소는 window에서 받는다. 터치 뒤에 브라우저가 합성한 클릭은 공격으로 쓰지 않는다.
- 터치·펜은 `touchSurface`에 도달한 `pointerdown`에서 상호작용 DOM 요소를 제외하고 `clientX/Y`에서 화면 원점을 뺀 좌표를 쓴다. `TouchInputState`는 손가락마다 처음 맡은 역할을 놓을 때까지 유지한다. 스틱은 한 손가락만 맡는다. 대상이 없을 때 상호작용 자리를 누르면 역할을 주지 않으며 이후 대상을 예약하지 않는다.
- 버튼을 눌렀다 떼면 아직 소비하지 않은 누름은 다음 틱에 한 번 전달한다. `pointercancel` 또는 활성 손가락의 캡처 상실 시 그 손가락의 미소비 누름도 지운다. 브라우저의 암묵 캡처가 `touchSurface`로 넘어온 경우는 유지한다. `cancelTouches()`는 터치·펜 상태와 캡처만 정리하고 `reset()`·`setEnabled(false)`는 키와 마우스도 비운다.
- `mergeInputs`는 키·마우스·터치의 같은 동작을 논리합으로 합친다. 공격·스킬의 짧은 누름도 그 틱의 홀드에 포함한다. 이동은 유효한 입력원 중 이동 키를 새로 누른 시점과 스틱 이동이 시작된 시점을 비교해 더 최근 쪽을 택한다. 스틱은 원점에서 8 CSS px 이상 밀면 이동, 5px 이하로 돌아오면 정지하며 이동 중에는 단위 방향 벡터를 쓴다. 이동 속도와 틱 판정은 §2를 따른다.
- `InputMode`는 처음에 `(pointer: coarse)`이면 `touch`, 그 외에는 `keys`로 시작한다. 터치·펜은 `touch`, 실제 마우스 버튼·게임 키는 `keys`로 관찰한다. 마우스 이동이나 합성 클릭은 무시한다. 표시 모드(`display`와 `#app[data-input]`)는 포인터가 모두 떨어진 뒤 400ms가 지나면 맞춘다. 누른 포인터가 없을 때 게임 키를 새로 누르면 즉시 맞춘다. 첫 입력 자체는 표시 전환을 기다리지 않는다.
- 키 라벨(`keyLabel`): `defaultKeys` 로 쓸 수 있는 키(§3.1 허용 목록)는 모두 라벨이 있다. 숫자패드 키는 본체의 같은 글자 키와 구분되게 `Num` 으로 시작하고(숫자패드 Enter = `NumEnter`, 본체 Enter = `Enter`), 코드 이름이 그대로 라벨인 허용 키는 Enter·Space 뿐이다. 서로 다른 허용 키의 라벨은 겹치지 않는다 — 예외는 ShiftLeft·ShiftRight(둘 다 `Shift`)이고, 둘은 InputManager 가 스킬 보조 키로 늘 함께 묶으며 다른 동작의 키로는 검증이 거부한다(§3.1). 표에 없는 코드는 그대로 돌려주며, 표의 자기 속성만 보므로 `constructor` 같은 이름에도 문자열을 돌려준다. 키 표시 모드에서 허브 키캡(§7), 던전의 하단 키 안내·상호작용 안내·스킬 키캡·월드 상호작용 힌트, 결과 화면 키캡이 모두 이 라벨을 쓴다(`tests/systems.keyLabel.test.ts`).
- 던전 카메라: `cameras.main.setViewport(world.x, world.y, world.width, world.height).setZoom(world.zoom).centerOn(roomW/2, roomH/2)`, `pixelArt:true`. 월드 뷰포트가 방과 같은 크기라 방 밖은 화면 밖이다.
- 안전 영역(`roomSafeArea`, `RoomLayer.safeArea`) = 방 사각형 − 위쪽 벽 앞단(`WALL_FRONT_LIP_PX`, 타일보다 높지 않게). 적 HP 바·마스코트·상호작용 힌트는 이 안으로 들인다.
- 위쪽 벽 앞단: RoomLayer 가 위쪽 가장자리 줄과 같은 텍스처(테두리, 위 벽이 물 띠인 방은 물)의 윗부분 `WALL_FRONT_LIP_PX` 를 `DEPTH.wallFront`(모든 엔티티 앞, HP 바·연출 뒤)에 한 번 더 그려 위 벽에 붙은 머리를 가린다. 위 벽에 출구 문이 있으면 문 폭만큼 비운다. 좌우·아래 벽은 그대로.
- 적 HP 바(`placeEnemyHpBar`, `ENEMY_HP_BAR`): 피해 입은 적만 표시. 기본은 머리 위, 테두리가 안전 영역 위로 나가면 몸 아래. 좌우·아래도 안전 영역 안으로 들인다.
- 마스코트(`MascotFollower.setBounds` → `mascotCenterBounds`·`mascotTarget`): 던전에서는 목표점을 스프라이트 반폭·흔들림까지 고려해 안전 영역 안으로 들인다. 좌우 벽에 막히면 반대쪽 오프셋, 위아래로 밀리면 주인 옆으로 `MASCOT_PLACEMENT.sidestepPx` 까지 비킨다. 허브는 `setBounds(null)` 로 오프셋 그대로.
- 상호작용 힌트(DungeonRenderer): 바닥 아이템이면 아이템 위 → 왼쪽 → 오른쪽(`lootHintCandidates`), 열린 문이면 문틀 바깥 양옆(플레이어에서 먼 쪽 먼저, `doorHintCandidates`), 마지막 후보는 플레이어 머리 위(`headHintCandidate`). `chooseHintAnchor` 가 흔들림까지 안전 영역 안으로 들인 뒤 플레이어 스프라이트(`spriteAvoidBox`)와 겹치지 않는 첫 자리를 고르고(모두 겹치면 겹침이 가장 작은 자리), 고른 자리는 이름(`HintSlot`)으로 기억해 비어 있는 동안 유지한다. 대상이 바뀌면 기억을 지운다.
- 플레이어 피격 플래시·무적 깜박임(`playerFlashState`): 우선순위 플래시 > 깜박임 > 기본. 플래시(`EntityLayer` 의 `PLAYER_HURT_FLASH_MS`) 동안 알파 1, 깜박임(`PLAYER_BLINK`) 위상은 플래시가 끝난 시각(맞은 적이 없으면 0)부터 센다. 대시 중이거나 무적이 아니면 깜박이지 않는다.
- 픽셀 배율(`snapPixelScale`): 텍셀 하나가 캔버스 정수 픽셀이 되도록(줌 2 → 0.5 단위, 최소 텍셀 = 캔버스 1px) 반올림한다. ProjectileLayer 가 적 탄 그림(`proj.enemy`, 보스 방사탄은 `vfx.pearl`)을 판정 지름 × `ENEMY_BULLET_VISUAL_SCALE` 에 맞출 때 쓴다(§4 의 8×8 규격). 캔버스 → 화면은 `Scale.FIT` 이라 표시 크기가 1280×720 CSS px 또는 그 정수배일 때 설계 픽셀을 정수배로 표시한다.
- 시각 연출(VFX)은 렌더러 전용이며 시뮬레이션 상태를 바꾸지 않는다. DungeonScene 은 매 프레임 스텝 이벤트를 `buildRoom`(roomEntered) → `handleEvents` 순으로 넘기고 `render` 를 부른다. 런 종료 흐름(`runEnded` → `finishRun` → 결과 화면 → 확인 시 HubScene)은 §7.

## 6. UI API (ui 담당)

```ts
// src/ui/UIRoot.ts
export interface UiScaleInfo { readonly scale: number; readonly devicePixelRatio: number }  // scale = 캔버스 표시 폭 ÷ layout.width (FIT 이라 연속값)
export type UiLayerListener = (info: UiScaleInfo) => void;
export class UIRoot {
  static init(game: Phaser.Game, layout: ScreenLayout): UIRoot; static get(): UIRoot; static tryGet(): UIRoot | null;
  readonly layer: HTMLElement; readonly layout: ScreenLayout;
  get scaleInfo(): UiScaleInfo;                            // 첫 동기화 전에는 배율 1
  onLayerChange(listener: UiLayerListener): () => void;    // 배율·위치·devicePixelRatio 가 바뀔 때 (등록 즉시는 안 부름). 반환 = 해제 함수
  createScreen(name: string): HTMLElement; removeScreen(name: string): void; clearAll(): void; syncToCanvas(): void; destroy(): void;
}
// src/ui/ScreenLayer.ts
export class ScreenLayer {
  static init(app: HTMLElement, el: HTMLElement): ScreenLayer;
  static get(): ScreenLayer; static tryGet(): ScreenLayer | null;
  readonly app: HTMLElement; readonly el: HTMLElement;
  get metrics(): ViewportMetrics; get layout(): TouchLayout; get version(): number; get settled(): boolean;
  remeasure(): void; onChange(cb: (layout: TouchLayout) => void): () => void;
  onSettled(cb: () => void): () => void;
  createScreen(name: string): HTMLElement; removeScreen(name: string): void; destroy(): void;
}
// src/ui/TouchControlsView.ts
export class TouchControlsView {
  constructor(host: HTMLElement);
  update(state: TouchControlsState): void; hide(): void; destroy(): void;
}
// src/ui/fonts.ts      export function loadUiFonts(): Promise<void>;  // galmuri/dist/Galmuri11.woff2?url → FontFace('Galmuri11')
// src/ui/strings.ts    export const UI_TEXT = { ... } as const;     // UI 라벨 (게임 데이터 아님)
// src/ui/dom.ts        export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: {...}, children?: ...): HTMLElementTagNameMap[K];
// src/ui/DialogueBox.ts
export type DialogueResult = 'completed' | 'skipped';
export interface DialogueBoxOptions {
  advanceCodes?: readonly string[];   // 기본 DIALOGUE_DEFAULT_ADVANCE_CODES
  skipCodes?: readonly string[];      // 기본 ['Escape']
  charIntervalMs?: number;            // 글자당 표시 간격, 기본 28
}
export const DIALOGUE_DEFAULT_ADVANCE_CODES: readonly string[];  // ['Space', 'Enter', 'NumpadEnter'] — UI 공용 키만
export class DialogueBox {
  constructor(parent: HTMLElement, resolveSpeaker: (speakerId: string) => SpeakerInfo, opts?: DialogueBoxOptions);
  play(lines: DialogueLine[], opts: DialoguePlayOptions): Promise<DialogueResult>;
  get active(): boolean; advance(): void; skip(): void; cancel(): void; setPaused(paused: boolean): void; destroy(): void;
}
// src/ui/PortraitFrame.ts
export type PortraitPixelScale = 'auto' | 'integer' | 'fill';
export const PORTRAIT_PIXEL_SCALE: { autoIntegerMinFit: number; epsilon: number; speakingLiftPx: number };
export interface PortraitFit { mode: 'integer' | 'fill'; devicePxPerTexel: number; x: number; y: number; width: number; height: number }
export function computePortraitFit(frameWidth: number, frameHeight: number, naturalWidth: number, naturalHeight: number,
  screen: UiScaleInfo, policy?: PortraitPixelScale): PortraitFit;
export function snapPortraitFit(fit: PortraitFit, frameDeviceX: number, frameDeviceY: number, screen: UiScaleInfo): PortraitFit;
export function snapDesignLength(designPx: number, screen: UiScaleInfo): number;
export interface PortraitFrameOptions {
  characterId: string; name: string; accent: string; portraitUrl: string; side: 'left' | 'right';
  width?: number;                    // 이미지 영역 가로(세로는 3:4), 기본 384
  compact?: boolean;                 // 작은 프레임 (이름표 숨김)
  pixelScale?: PortraitPixelScale;   // 기본 'auto'
}
export class PortraitFrame {
  constructor(parent: HTMLElement, opts: PortraitFrameOptions);
  readonly el: HTMLElement; readonly overlay: HTMLElement; get fit(): PortraitFit | null;
  setStatus(status: HubCharacterStatus, label: string): void; clearStatus(): void;
  setSpeaking(speaking: boolean | null): void; onClick(cb: () => void): void; setClickable(clickable: boolean): void;
  setPortraitUrl(url: string | null): void; setName(name: string): void; setSubtitle(text: string): void;
  setAccent(accent: string): void; setHint(text: string): void; destroy(): void;
}
// src/ui/HubView.ts
export interface HubKeyCaps {   // 키캡 라벨 (빈 배열 = 그 자리에 키캡 없음). 씬이 hubKeyCaps(buildHubKeyMap(rules), keyLabel) 로 만든다 — 규칙은 §7 '키캡'
  selectPrev: readonly string[]; selectNext: readonly string[]; talk: readonly string[]; openShop: readonly string[];
  closeShop: readonly string[]; shopPrev: readonly string[]; shopNext: readonly string[]; buy: readonly string[];
}
export interface HubViewOptions { departKeyLabel?: string; keyCaps?: HubKeyCaps }  // 기본: UI_TEXT.departKeyDefault / 출격 외 키캡 없음
export interface HubReturnBanner { outcome; label; title; line; currencyName; granted; wallet; rooms; accent }  // 귀환 정산 배너
export function formatUpgradeLevel(level: number, maxLevel: number): string;
export class HubView {
  // callbacks(src/ui/uiTypes.ts 의 HubViewCallbacks): onSelect · onTalk · onBuy · onDepart · onResetSave, 그리고 선택 콜백 onShopToggle?(open)
  constructor(parent: HTMLElement, callbacks: HubViewCallbacks, opts?: HubViewOptions);
  readonly dialogueHost: HTMLElement;
  update(state: HubViewState): void; setSpeaker(characterId: string | null): void;
  // setShopOpen: 서랍을 여닫는 유일한 경로(강화 상점 토글·닫기 버튼 클릭도 이 메서드를 거친다). 상태가 바뀌면 서랍 상태와 귀환 배너(열 때 접음)를
  // 바꾼 뒤 같은 호출 안에서 onShopToggle(open) 을 부른다. 이미 같은 상태이거나 destroy 뒤에는 아무것도 하지 않고 부르지도 않는다
  setShopOpen(open: boolean): void; get isShopOpen(): boolean; setShopFocus(upgradeId: string | null): void;
  showReturnBanner(banner: HubReturnBanner): void; hideReturnBanner(): void; get isReturnBannerVisible(): boolean;
  destroy(): void;
}
// src/ui/HudView.ts     export class HudView { constructor(parent: HTMLElement); setTouchMode(touch: boolean): void; update(state: HudState): void; destroy(): void }
// src/ui/Toasts.ts      export class Toasts { constructor(parent: HTMLElement); show(text: string, kind?: ToastKind, durationMs?: number): void;
//                                         clear(): void; setAvoidRect(rect: ToastAvoidRect | null): void; setRaised(raised: boolean): void; setPaused(paused: boolean): void; destroy(): void }
// src/ui/CutIn.ts       export class SkillCutIn { constructor(parent: HTMLElement); play(info: CutInInfo): void; stop(): void; get playing(): boolean; setPaused(paused: boolean): void; destroy(): void }
// src/ui/ResultOverlay.ts
export interface ResultOverlayOptions {
  confirmCodes?: readonly string[];   // 기본 RESULT_DEFAULT_CONFIRM_CODES
  confirmKeyLabel?: string;           // 확인 버튼 키캡, 기본 UI_TEXT.resultConfirmKey
  inputGuardMs?: number;              // 표시 직후 입력을 무시하는 시간, 기본 400
}
export const RESULT_DEFAULT_CONFIRM_CODES: readonly string[];  // ['Enter', 'NumpadEnter', 'Space'] — UI 공용 키만
export class ResultOverlay {
  constructor(parent: HTMLElement, opts?: ResultOverlayOptions);
  show(info: ResultInfo): Promise<void>;   // 버튼 클릭·탭 또는 확인 키로 resolve
  get visible(): boolean; hide(): void; setPaused(paused: boolean): void; destroy(): void;
}
```
- `#ui-layer` 는 디자인 해상도(`layout.width × layout.height`)로 고정하고 캔버스 표시 크기에 맞춰 `transform: scale()` 동기화(ResizeObserver + window resize + Phaser scale resize). `viewport-fit=cover`와 `--ss-safe-*`로 확보한 안전 영역 안에 `#game-container`를 두고 `Scale.FIT`·`CENTER_BOTH`로 캔버스를 중앙에 맞춘다. 배율·레이어 위치·devicePixelRatio 가 바뀌면 `onLayerChange` 리스너에 알린다(붙인 쪽이 해제 함수를 부른다).
- `#screen-layer`의 `ScreenLayer`는 `#app` 기준 CSS px로 조작부와 정지 화면을 배치한다. 창 크기·회전·`visualViewport`·`ResizeObserver` 등을 통해 화면과 안전 여백을 다시 측정한다. 값이 바뀌면 새 `TouchLayout`을 `onChange`로 알린다. 마지막 변화 뒤 2프레임이 지나면 `onSettled`로 알린다. 반환된 함수로 각 구독을 해제한다.
- `computeTouchLayout`은 각 변을 `max(기기 안전 여백, 8)` CSS px만큼 들인다. 남은 폭 W가 600 이상이면 양쪽 아래에 한 변 128인 패드, 공격 지름 64, 스킬·상호작용 지름 52를 쓴다. W가 더 작으면 각각 116·60·48이다. 오른쪽 아래 공격의 왼쪽에 스킬, 위에 상호작용을 두고 8px씩 띄운다. 판정은 각 원의 외접 정사각형이다.
- 왼쪽 패드에 플로팅 스틱을 두고 양쪽 패드 사이에 `max(0, min(480, W − 2 × (패드 한 변 + 8)))` 너비의 안내 영역을 확보한다. 줄 높이 18px, 위아래 6px씩, 최대 3줄이다. 무기 안내의 정보량은 기존과 같다. `TouchControlsView`는 표시 전용이고 `InputManager`가 같은 좌표로 판정한다.
- `hubTouch.css`는 터치 표시 모드에서 찻집·대화·결과 키캡을 감추고 캔버스 축소를 보정해 조작 영역을 최소 44 CSS px로 확보한다. 서랍은 세로 스크롤을 허용하고, 열렸을 때 알림은 왼쪽 열에 둔다. 닫기·저장 초기화는 투명 영역까지 누를 수 있다. 일부 배치는 `:has()` 지원을 전제로 한다.
- 레이어 자체는 `pointer-events: none`, 상호작용 요소만 `pointer-events: auto` (빈 영역 클릭은 캔버스로 통과 → 마우스 공격).
- LD 포트레이트: 3:4 프레임(이미지 영역 = `width × width·4/3`), `<img>` + `image-rendering: pixelated`. `pixelScale: 'auto'` 는 맞춤 배율이 `PORTRAIT_PIXEL_SCALE.autoIntegerMinFit` 이상일 때만 기기 픽셀 정수 배율(`computePortraitFit` → `snapPortraitFit`, 왼쪽 위를 기기 픽셀 경계에 맞추고 남는 여백은 프레임 배경)로 그리고 `onLayerChange`·transitionend 때 다시 맞춘다. 그 밖은 `object-fit: contain` 으로 꽉 채운다. 허브 384×512(192×256 원본의 2배) = 정수 배율, 결과 화면 192×256(1배) = 꽉 채움.
- 예외: 던전 HUD 초상화(`HudView` 의 `HUD_PORTRAIT_WIDTH`, 96×128 = 0.5배 축소)는 최근접 축소가 1px 선을 버리므로 `.ss-hud__portrait .ss-portrait__img { image-rendering: auto; }` 로 부드럽게 줄인다. 스킬 컷인(`.ss-cutin__img`, 192×256)은 pixelated.
- 던전 HUD의 기본 영역은 좌 패널 x∈[0, world.x), 우 패널 x∈[world.x+world.width, width), 상단 y∈[0, world.y), 하단 y∈[world.y+world.height, height). 기본 HUD는 월드 영역을 덮지 않는다.
- 터치 모드에서는 `HudView.setTouchMode(true)`로 `.ss-hud.is-touch`를 적용한다. `hudTouch.css`에서 좌우 패널을 위로 모으고 하단 바·스킬 키캡을 숨긴다. 상단 진행·보스 바와 월드 뷰포트는 유지한다. 가운데 안내와 가상 버튼은 `#screen-layer`에 따로 표시한다.
- 보스 HP 바: 보스가 있으면 상단 바 가운데, 진행 핍 오른쪽(`.ss-hud__progress` 안, 보스가 있는 동안 `.ss-hud.has-boss` 로 핍 간격을 줄인다). 이름·페이즈·HP·2페이즈 임계선(`boss.phase2AtOrBelowHp`)을 보여 준다. 핍 줄과 보스 바가 진행 영역을 나눠 쓰므로 일반 방 수는 `MAX_NORMAL_ROOMS` 까지만 지원한다(§3.1 '일반 방 수 상한').
- 토스트: 월드 영역 상단 중앙(`--world-y` + 64px)에 쌓인다. 보스 바가 상단 바 안에 있으므로 보스 방도 같은 자리다. DungeonScene 은 `setAvoidRect` 로 플레이어와 겹치는 알림만 흐리게 한다. `setRaised(true)` 는 알림 층을 결과 화면(모달 `.ss-result`, z-index 50) 위로 올린다 — `.ss-toasts.is-raised` 는 z-index 60 이고, 가운데 놓인 결과 패널의 제목을 가리지 않게 `--world-y` + 16px 자리로 올라간다. 결과 화면의 저장 경고(§7 DungeonScene)만 쓰며, `Toasts` 는 씬을 만들 때마다 새로 만들므로 다음 씬은 원래 층에서 시작한다. 알림 층(`aria-live="polite"`)은 결과 화면(`role="dialog"`, `aria-modal="true"`)과 같은 던전 화면 아래의 형제 요소라 대화 상자 밖에 있다 — 보조 기술에서 이 경고가 읽히는지는 확인하지 않았다(§3 '저장소 읽기 실패'의 한계).
- 스킬 컷인은 비차단(`meta.rules.run.cutInPausesGame` false → pointer-events none, 게임 진행 계속), 지속 `meta.rules.run.skillCutInMs`.
- 대화 진행: 대화창 클릭·탭 또는 진행 키(타자 중이면 전체 표시, 아니면 다음 줄). 기본 진행 키는 `DIALOGUE_DEFAULT_ADVANCE_CODES` 이고, HubScene 은 `hubDialogueAdvanceCodes(rules)` 로 데이터의 상호작용·공격 키를 더해 넘긴다. 건너뛰기: 버튼 / Escape(`skippable` 일 때). 재생 중에는 window keydown 을 capture 단계에서 가로채 씬 입력과 겹치지 않게 한다(keyup 은 막지 않는다).
- 결과 화면 확인: 버튼 클릭·탭 또는 확인 키. DungeonScene 은 `buildResultConfirmKeys(rules)` 로 UI 공용 키(`RESULT_UI_CONFIRM_CODES`) + 데이터 상호작용 키를 넘기고 키캡도 `keyLabel(interact)` 로 맞춘다. 표시 직후 `inputGuardMs` 동안은 입력을 무시하고, 표시 중 keydown 은 capture 단계에서 가로챈다.
- `DialogueBox`·`ResultOverlay`·`Toasts`·`SkillCutIn`은 `setPaused`에서 `UiClock`을 정지·재개한다. 타자 효과, 결과 확인 가드, 알림·컷인 만료에는 정지한 시간을 더하지 않는다. 지원 환경에서는 해당 DOM 하위에서 실행 중인 애니메이션도 멈췄다가 이어 간다.
- 찻집과 결과 화면에서 정지 전부터 누른 포인터를 재개 뒤에 떼어도 그 클릭은 무시한다. 재개 후 찻집 화면이나 결과 확인 버튼에서 새 기본 포인터 입력이 시작되면 클릭을 다시 받는다. 키보드와 보조 기술의 비포인터 활성화에는 이 조건을 적용하지 않는다.

## 7. 씬 / 통합 (integration 담당)

- `main.ts`: `DataManager.get()`(검증)이 실패하면 Phaser 를 만들지 않고 DOM 오류 화면('게임 데이터를 불러오지 못했습니다' + `formatDataProblems` 문제 목록)을 띄운다. 성공하면 `document.title = meta.title — meta.titleEn` → `computeLayout(rules)` → `Phaser.Game({ type: AUTO, parent:'game-container', width, height, pixelArt: meta.art.pixelFilter === 'nearest', roundPixels:true, input:{ keyboard:false }, scale:{ mode: FIT, autoCenter: CENTER_BOTH }, scene:[Boot, Hub, Dungeon] })` → `UIRoot.init` → `DebugBridge.install` → `installSaveFlushOnLeave()` → `installScreenFoundation()`. 저장 리스너는 window `'pagehide'` 와 document `'visibilitychange'`(`visibilityState` 가 `'hidden'` 일 때)에서 `GameSession.get().save.flush()` 를 불러, 페이지를 떠나기 직전(새로고침·탭 닫기·다른 탭이나 앱으로 전환)에 기록하지 못한 저장 변경을 한 번 더 확인한다(§3 '저장소 읽기 실패' 5e — 기록할 것이 없으면 저장소를 읽지도 않는다). 예외는 console.warn 으로 남기고 넘어간다.
- `installScreenFoundation()`은 `ScreenLayer`·`InputMode`·`PauseController`를 설치한 뒤 `installGestureGuard`·`installAudioUnlock`·`installScaleRefit`을 연결한다. 크기가 바뀌면 Phaser 부모 영역과 배율을 갱신하고 `UIRoot.syncToCanvas()`로 화면을 맞춘다.
- 게임 영역에서 브라우저의 핀치·더블탭 확대, 당겨서 새로고침, 텍스트 선택과 길게 눌러 메뉴 열기를 억제한다. `[data-touch-scroll]`은 세로 스크롤을 허용한다. 첫 사용자 입력부터 기존 Web Audio 컨텍스트가 멈춰 있으면 `resume()`을 시도한다. 실패하거나 앱 전환 뒤 다시 멈추면 다음 제스처에서 재시도한다. 소리는 재생하지 않는다.
- `PauseController`는 터치 중심 기기에서 화면 높이가 폭보다 클 때(`portrait`), 페이지가 숨겨질 때(`hidden`) 또는 `pagehide` 신호가 올 때 씬을 멈춘다. 창 `blur`만으로는 정지하지 않는다. 정지 중 새로 시작한 씬도 실행 상태에서 멈추고, 자신이 멈춘 씬만 다시 실행한다. 키 입력은 캡처 단계에서 차단하고 `PauseOverlay`가 화면을 덮는다. 저장 리스너는 계속 동작한다.
- 시작 전부터 세로이거나 숨겨져 있었다면 사유가 모두 풀릴 때 자동으로 시작한다. 진행 중 정지라면 모든 사유가 풀린 뒤 2프레임이 지나고 배치가 안정되어야 [계속하기]를 받는다. 버튼 또는 `Enter`·`NumpadEnter`·`Space`·상호작용 키의 새 입력으로 재개하며 그 입력은 씬에 넘기지 않는다.
- 뷰 모델: `src/scenes/hubViewModel.ts`·`src/scenes/dungeonViewModel.ts` 는 Phaser·DOM 없는 순수 함수(화면 상태·키 해석·결과 정보, 결과 화면 저장 경고 판정 `resultSaveWarning`·`captureResultSave`·`resultSaveWarningAtShow` — 아래 DungeonScene)다. 씬은 그 결과를 UI 에 넘기기만 한다. 다만 hubViewModel 의 강화 구매 입력 `buyFromShop` 은 세션(`GameSession.buyShownUpgrade`)을 거쳐 저장을 바꾼다 — 마우스·터치·키보드 구매가 함께 쓰는 HubScene 의 구매 판단을 씬 밖에서 테스트하기 위해 여기에 둔다(아래 HubScene '강화 구매'). 허브 키 배치는 `src/systems/hubKeys.ts`(DataManager 검증도 같은 모듈을 쓴다)에 있고 hubViewModel 이 다시 내보낸다.

### HubScene
- 입장: `applyDefaultSelection()`(change 없는 `transact` 안에서 저장소 최신 원문을 먼저 확인한 뒤 직전 지킴이로 정하고 현재 선택에도 대입한다 — 저장 알림 구독(아래 '저장')을 먼저 하므로, 이 확인에서 원본을 다시 읽어 알림으로 다시 그려도 새 기본 선택이 보인다. §3 '저장소 읽기 실패' (7)) → `consumePendingReturn()`(귀환 정산 1회) → 정산이 있으면 귀환 배너(`buildReturnBanner`) → 페이드 인 → 입장 대사(`pickHubArrival(arrivalDialogueContext(...))`: 귀환이면 이번 런 출격자의 `return` 대사, 아니면 현재 선택의 `hubEnter`) → idle. 배너는 idle 이 된 뒤 `HUB_FX.returnBannerHoldMs` 가 지나면 사라진다.
- idle: 선택(바뀌면 `characterSelect` 대사), 대화(초상화 클릭·탭·대화 키 → 허브 라인 한 줄), 강화 구매(상점 서랍 — 아래 '강화 구매'), 저장 초기화(키 표시에서는 서랍 아래, 터치 표시에서는 서랍 위쪽, 확인 창 → 씬 재시작). 대사·연출 중에는 busy(버튼 비활성)이고 키를 처리하지 않는다.
- 강화 구매: 마지막으로 화면에 그린 상점 행 `shownUpgrades: readonly HubUpgradeRow[]` 의 조건으로 산다 — `refresh()` 가 `view.update(state)` 직후 `state.upgrades` 로 바꾸고, `create`·SHUTDOWN 에서 `[]` 로 비운다. `handleBuy(id)` 는 idle 이 아니면 무시하고, 취소 뒤 조용한 구간이면(아래) 그 입력을 버리며, 아니면 키보드 커서를 그 강화로 옮긴 뒤 `buyFromShop(session, shownUpgrades, id)` → `showToast(toast)` → `refresh()` 다. 마우스·터치(HubView `onBuy` — 줄의 값 버튼)와 키보드(서랍 열림 배치의 `'buy'` 동작 → 커서가 놓인 강화)가 모두 이 경로이고, 키보드 자동 반복(`event.repeat`)은 새 입력이 아니다(아래 '키보드'). 표시 조건은 씬이 마지막으로 그린 행에서 만든다.
  - hubViewModel: `shownPurchaseTerms(data: Readonly<GameData>, row: Readonly<HubUpgradeRow>): PurchaseTerms` — 그린 행의 조건(현재 단계·비용·구매 가능 여부는 행의 `level`·`nextCost`·`canBuy` 그대로, 구매할 단계는 `getNextUpgradeLevel(data, upgrade, row.level)`, 데이터에 없는 강화 id 면 null). 저장이 그대로면 `quotePurchase` 의 조건과 같다(§3 '상점'). `shownPurchaseToast(data: Readonly<GameData>, purchase: ShownPurchaseResult): HubToast` — `'changed'` 면 `{ text: UI_TEXT.toastBuyChanged, kind: 'warn' }`(「강화 정보가 바뀌었어요. 다시 확인해 주세요.」 — 성공·재화 부족 알림은 띄우지 않는다), `'matched'` 면 `buyResultToast(data, result, { wallet: latest.wallet, level: latest.level })`(재화 부족분 = 판단에 쓴 최신 비용 − 최신 잔액. `buyResultToast` 의 `before` 는 구매를 판단한 지갑·레벨이다). `buyFromShop(session: GameSession, shownRows: readonly HubUpgradeRow[], upgradeId: string): ShopBuyOutcome`(`ShopBuyOutcome { purchase: ShownPurchaseResult | null; toast: HubToast }`) — `shownRows` 에서 그 id 의 행을 찾아 `session.buyShownUpgrade(shownPurchaseTerms(session.data, row))` 를 부르고 `shownPurchaseToast` 로 알림을 정한다. 행이 없으면 사지 않고 `purchase` null·`{ text: UI_TEXT.toastBuyUnavailable, kind: 'warn' }`(「지금은 강화할 수 없어요」). `buyInputQuiet(lastBuyChangedAtMs: number | null, nowMs: number, quietMs = HUB_INPUT_GUARD.buyChangedQuietMs): boolean` — 기록이 없으면(null) true, `nowMs − lastBuyChangedAtMs ≥ quietMs` 면 true.
  - 조건이 달라 사지 않았으면 안내 뒤 최신 잔액·단계·비용으로 다시 그린다. 그 입력은 보관·재시도하지 않는다 — 다시 사려면 갱신된 상점을 보고 새로 누른 키·클릭·탭이 필요하고, 조건이 같으면 지금처럼 입력 한 번에 산다. 저장소를 다시 읽은 구매는 거래가 끝날 때(`transact` 의 finally) `onExternalChange` 로 `refresh()` 가 먼저 불리고 `handleBuy` 가 알림 뒤 한 번 더 부른다 — 비교 기준은 `handleBuy` 를 시작할 때 넘긴 행이라 이 순서와 무관하다. 조건이 같아도 그 거래가 보류 진행을 버렸으면 같은 안내로 사지 않는다(§3 '상점').
  - 취소 뒤 조용한 구간: `handleBuy` 는 idle 확인 뒤 시각(`guardClockMs`)을 재고, `buyInputQuiet(lastBuyChangedAtMs, now)` 가 false 면 `lastBuyChangedAtMs = now` 로 갱신하고 그 입력을 버린다(커서 이동·구매·알림·다시 그리기 없음 — 연타가 이어지는 동안 계속 버린다). 판단한 입력은 `purchase?.kind === 'changed'` 면 `lastBuyChangedAtMs = now`, 아니면 null 이다(정상 구매·부족·최대 알림·행 없음은 다음 입력을 기다리게 하지 않는다). `lastBuyChangedAtMs` 는 `create`·SHUTDOWN 에서 null 로 비운다. 마우스·터치·키보드 구매가 모두 `handleBuy` 를 지나므로 이 한 곳에서 함께 막는다. 남는 한계는 §3 '상점'.
- 출격: 상호작용 키 또는 출격 버튼 → 배너 숨김 → `beforeDeparture` 대사(단계 `departing`, 대사가 없으면 건너뜀) → 페이드 아웃(단계 `leaving`) → `startRun()` → DungeonScene(`{ launch }`). 서랍은 단계가 idle 을 벗어난 바로 뒤, 같은 호출 안에서 닫는다(출격 버튼은 서랍이 열려 있어도 누를 수 있다) — 닫힘 알림(`onShopToggle`)이 아직 idle 인 상태를 보고 `data-depart-key` 를 잠깐 ready 로 쓰지 않게 하는 순서다. 선택한 캐릭터가 없으면 출격하지 않는다 — 출격 버튼은 비활성이고(`HubViewState.canDepart` false), 상호작용 키는 안내 토스트(`UI_TEXT.departHintNeedSelect`)만 띄운다. `startRun` 이 실패하면 콘솔 오류 후 idle 로 돌아온다.
- 키보드: window keydown 버블 단계. Ctrl·Meta·Alt 조합, 편집 가능한 요소(`isEditableTarget`), `event.repeat` 는 무시하고 허브 키만 preventDefault 한다. 배치는 `buildHubKeyMap(rules)` = 데이터 키 먼저 + `HUB_AUX_KEYS`.
  - 서랍 닫힘: 이동 왼쪽/오른쪽 키·←/→ = 이전/다음 캐릭터(끝에서 멈춤), 공격 키 = 선택한 캐릭터와 대화, 상호작용 키 = 출격, Q = 서랍 열기.
  - 서랍 열림: 이동 위/아래 키·↑/↓ = 항목 고르기(순환), 상호작용 키·Enter·NumpadEnter = 고른 항목 강화(출격하지 않는다), Q·Esc = 닫기. 선택·대화 키는 그대로 받는다.
  - 키캡: `hubKeyCaps(map, keyLabel)` 이 동작마다 그 배치에 묶인 키의 라벨을 만든다(선택·대화·서랍 열기 = 닫힌 배치, 닫기·고르기·구매 = 열린 배치. 출격 키캡은 `keyLabel(defaultKeys.interact)`). 같은 라벨은 한 번만 넣고, 묶음 표 `HUB_KEYCAP_TWINS`(`HubKeycapTwin { primary, twins }` — 대표 키 Enter, 짝 NumpadEnter)의 짝 키는 대표 키가 같은 동작에 함께 묶여 있을 때만 키캡을 생략한다. 동봉 데이터의 구매 키캡은 E·Enter 이고, 데이터 키가 본체 Enter 를 가져가면 남은 짝이 자기 라벨로 보인다(`attack` = Enter → 구매 E·NumEnter / 대화 Enter, `attack` = NumpadEnter → 구매 E·Enter / 대화 NumEnter). 불변식: 키캡에 보이는 라벨의 키를 누르면 그 배치에서 그 동작이 실행된다 — `tests/systems.keyLabel.test.ts` 가 `defaultKeys` 의 한 칸을 허용 키 전부로 바꿔 본 유효 데이터 전체에서 확인한다. 불변식은 배치별이다: 닫힌 배치의 키캡(선택·서랍 열기)은 서랍이 열린 동안에도 화면에 남으므로, 이동 위/아래 키를 그 보조 키(←/→·Q)와 같게 둔 데이터에서는 서랍이 열린 동안 그 키가 항목 고르기가 된다.
- `HUB_INPUT_GUARD`는 idle 진입 뒤 `settleMs`(700ms) 동안 출격·대화·구매 키와 탭을 버린다. 선택과 서랍 여닫기·항목 고르기는 바로 받는다. 마우스로 누르는 출격·대화·구매에는 이 대기 시간이 없다. 구매가 취소된 뒤에는 마우스·탭·키보드 모두 마지막 구매 입력 기준 `buyChangedQuietMs`(400ms)를 적용한다(위 강화 구매).
- 터치·펜은 허브 화면의 `click` 캡처 단계에서 `pointerType` 또는 직전 포인터 종류로 구분한다. `data-hub-confirm`이 있는 버튼의 동작을 `pressHubAction`에 넘겨 키와 같은 가드를 적용한다. 통과하면 기존 클릭 경로에서 한 번 실행한다. 서랍이 열려도 출격 버튼을 직접 탭하면 출격 동작이고, 이때의 상호작용 키는 구매 동작이다.
- 출격 키·탭은 귀환 배너가 사라지고 마지막 출격 입력부터 `departQuietMs`(400ms) 이상 지나야 받는다. idle에서 거절한 출격 입력도 시각을 공유하므로 키와 탭을 번갈아 연타해도 출격하지 않는다. 대사·연출 중 입력, 자동 반복, 서랍 안 구매 키는 출격 시각을 갱신하지 않는다. 기록은 `create`와 씬 종료 때 비운다.
- `data-depart-key`(ready | wait): 지금 출격 키를 한 번 누르면 출격 절차가 시작되는가. `departKeyReady`(idle + 서랍 닫힘 + 가드·배너·조용한 구간 통과 + 선택한 캐릭터가 있음)를 매 프레임(`update`)과 키 입력·단계 전환·서랍 여닫기 직후 화면 요소에 쓴다(값이 바뀔 때만). 서랍 여닫기는 `HubView` 가 `HubViewCallbacks.onShopToggle`(§6)로 알린다 — 키든 토글·닫기 버튼 클릭이든 서랍 상태가 바뀐 같은 호출 안에서 값이 맞춰지므로, 다음 프레임을 기다리지 않아도 열리면 wait, 닫히면 나머지 조건에 따라 ready 다. 선택 여부는 `HubKeyState.hasSelectedCharacter`(선택적 필드, 씬이 `session.selectedCharacterId !== null` 로 채운다. 생략하면 선택 여부를 따지지 않는다)로 받고, 표시(`departKeyReady`)만 본다 — 키 해석(`resolveHubKey`·`pressHubKey`)은 보지 않으므로 선택 없이 누른 출격 키도 가드·배너·조용한 구간을 통과하면 출격 요청이 되어 안내 토스트를 띄우고, 누른 시각은 실행 여부와 관계없이 기록된다(곧바로 캐릭터를 골라도 조용한 구간이 지나야 ready). 첫 방문·저장 초기화 직후처럼 선택이 없으면 계속 wait 다. wait 인데 출격 버튼이 활성일 때(가드·배너·조용한 구간·열린 서랍)는 출격 키캡을 흐리게 표시하고(`ui.css` 의 `:not(:disabled)` 규칙), 선택이 없거나 대사·연출 중이면 버튼이 disabled 라 비활성 버튼의 키캡 색으로 보인다.
- 대사 진행 키: `hubDialogueAdvanceCodes(rules)`(UI 공용 키 + 상호작용·공격 키).
- 저장: `session.save.onExternalChange` 를 구독해 다른 탭이 저장을 바꾸면(읽기 복구로 원본을 다시 읽은 경우도 같은 알림) 다시 그린다(SHUTDOWN 에서 구독만 해제하고 `dispose` 는 부르지 않는다). 다시 그릴 때마다 `nextSaveNotices(readSaveStatus(save), log)` 로 저장 불가(`canPersist` false — `HubSaveStatus.readFailed`(= `lastReadFailed`)면 `UI_TEXT.toastSaveReadFailed` 「저장된 진행을 읽을 수 없어요 — 원본은 건드리지 않고 이번 세션에만 기록돼요」, 아니면 `UI_TEXT.toastSaveUnavailable`. 원인과 관계없이 한 번)·저장 데이터 복구(`loadIssues`, `backupKey` 가 있으면 백업 안내 문구) 알림을 페이지 세션당 한 번씩 띄운다(표시 시간 `HUB_FX.saveNoticeMs` 5200ms). 입장 대사를 고르기 전(`arriving`)에는 확인하지 않는다. 이 페이지당 기록(`HubScene.saveNoticeLog`)은 허브 알림만 센다 — 던전 결과 화면의 저장 경고(아래 DungeonScene)는 이 기록을 쓰지도 바꾸지도 않는다. 디버그 `DEBUG_EVENTS.saveChanged` 에도 다시 그린다.
- E2E: 허브 화면 요소(`.ss-screen[data-screen="hub"]`)의 `data-phase`(arriving | idle | dialogue | departing | leaving — idle 이 아니면 입력 무시)와 `data-depart-key`. 키로 출격하는 자동화는 캐릭터를 먼저 고르고(한 번도 출격하지 않은 저장 — 첫 방문·저장 초기화 직후 — 은 허브에 들어올 때 선택이 없어 ready 가 오지 않는다) ready 를 기다린 뒤 출격 키를 한 번 누른다. 서랍을 여닫은 바로 다음에 읽은 `data-depart-key` 도 그 서랍 상태를 반영한 값이다(위 `data-depart-key`). 마우스 출격 버튼 클릭은 출격 가드를 거치지 않는다.
- `PAUSE`에서 대화·알림과 idle·출격 가드용 `UiClock`을 멈추고 키와 클릭을 차단한다. 구매 취소 가드는 기존 `guardClockMs`를 유지한다. `RESUME` 뒤 새 포인터 입력 전에 도착하는 잔여 클릭을 막고 첫 프레임에는 배경 delta를 0으로 두며 입장 대사·귀환 배너 타이머가 급히 진행되지 않게 씬 시계를 보류한다.

### DungeonScene

- `connectControls`는 `ScreenLayer` 위에 `TouchControlsView`를 만들고 `InputManager`에 캔버스, `touchSurface: layer.app`, 최신 배치를 읽는 `touchLayout`, `interactAvailable: () => sim.getInteraction() !== null`을 넘긴다. `ScreenLayer.onChange`에서 `cancelTouches()`로 기존 터치를 지운 뒤 새 배치로 다시 그린다. 화면 기반이 없으면 키보드·마우스로 동작한다.
- 초기 `InputMode.display`와 `onDisplayChange`에 맞춰 HUD와 렌더러의 `setTouchMode`를 함께 호출한다. 실행 중인 터치 화면에서 매 프레임 `controls.touchView()`를 읽고, 같은 `sim.getInteraction()` 결과(`getInteractionPrompt`)로 안내와 버튼을 갱신한다. 대상이 없으면 상호작용 버튼을 감추고, 무기는 루팅 무기 보유 여부에 따라 줍기·교체, 문은 잠겨 있어도 문으로 표시한다. 잠긴 문 안내는 조건을 보여 준다. 키가 들어가던 안내와 월드 배지는 `UI_TEXT.keyTap`으로 각각 `[탭]`·`탭`을 표시하고 키 모드에서 데이터 키 라벨로 돌아온다.
- `PAUSE` 시 누산을 비우고 입력을 비활성화하며 조작부를 감추고 알림·컷인·결과 화면의 시계를 멈춘다. `RESUME` 시 입력을 초기화하고 실행 중인 런에만 켠다. 첫 프레임의 delta는 시뮬레이션과 결과 대기에 반영하지 않는다.
- 고정 60Hz 누산기 루프: 프레임 delta 를 `MAX_FRAME_DELTA_MS` 로 자르고 1000/tickHz ms 마다 1스텝, 프레임당 최대 `MAX_STEPS_PER_FRAME` 스텝(초과 누적은 버림). 디버그 배속은 누산 delta 와 스텝 상한에 함께 곱한다.
- 스텝 입력 = 자동 조종(`DebugBridge.autopilot`)이면 `autopilotInput(sim)`(`src/sim/autopilot.ts`), 아니면 `InputManager.sample()`. 스텝이 0번인 프레임에서는 `sample()` 을 부르지 않아 짧은 누름이 다음 스텝까지 남는다.
- 자동 조종(`autopilotInput`)은 상태 없이 `RunSimView` 만 읽는 디버그 조작이다(같은 뷰 → 같은 입력). 전투 중에는 가장 가까운 적(보스 포함)에게 다가가(원거리 무기는 거리 유지) 공격을 유지하고 주기적으로 스킬을 쓴다. 비전투에서는 주울 바닥 무기가 있으면 첫 바닥 무기로, 없으면 문으로 가 상호작용한다. 주울지는 `wantsFloorItem` 이 정한다: `dungeon.loot.equipOnInteract` 가 true 이고 `maxLootWeapons` ≥ 1 일 때만(시뮬레이션이 바닥 무기를 상호작용 대상으로 보는 조건 — `src/sim/rooms.ts` 의 `nearestFloorItem` 과 같다), 그리고 `replaceDestroysOld` 가 false 면 `player.lootWeaponId === null` 일 때만(루팅 무기를 든 채 주우러 가면 내려놓은 무기를 다시 집는 교체가 끝나지 않으므로). 그 밖에는 바닥 무기를 두고 문으로 간다. 동봉 데이터에서는 조건이 늘 참이라 떨어진 무기를 줍고 런을 끝까지 진행한다(`tests/sim.autopilot.test.ts`).
  - `wantsFloorItem` 은 어디로 갈지만 정한다. 자동 조종은 상호작용 안내(`getInteraction`)를 보지 않고 코드 상수(`src/sim/autopilot.ts` 의 `AUTOPILOT_TUNING` — 동봉 수치에 맞춘 값: 멈추는 거리 `lootStopPx`·`doorStopPx`, 누르는 거리 `interactReachPx`)만으로 멈추고 누르므로, 데이터를 바꾸면 아래 두 한계가 생길 수 있다. 둘 다 동봉 데이터에서는 생기지 않고, 디버그 도구라 고치지 않고 적어 둔다(같은 파일 머리말의 '알려진 한계', 재현 `tests/sim.autopilotLimits.test.ts`).
  - 문 앞 교체 반복: 문에서 `interactReachPx` 안이면 상호작용을 누르는데, 시뮬레이션은 범위 안의 바닥 무기를 문보다 먼저 처리한다(§2.3 상호작용, `src/sim/rooms.ts` 의 `tryInteract`). `replaceDestroysOld` 가 false 이고 드롭 자리(`defaultFloorPositionPx`)가 문 가까이인 데이터에서는, 루팅 무기를 든 채 문 앞에 선 자리(문에서 `doorStopPx` 안)에서 바닥 무기가 `loot.interactRangePx` 안이면 누를 때마다 교체만 되풀이해 방을 나가지 못한다.
  - 범위 밖 정지: 대상(바닥 무기·문) 앞에 선 자리가 데이터의 상호작용 범위 밖이면 눌러도 아무 일이 없어 그 자리에 멈춘다. `loot.interactRangePx` 가 `lootStopPx` 보다 작거나 `dungeon.doorInteractRangePx` 가 `doorStopPx` 보다 작은 데이터에서 생길 수 있고, 벽에 붙은 자리의 대상이라 정지 거리까지 다가가지 못할 때도 닿은 자리가 범위 밖이면 같다. 닿은 자리가 누르는 거리(`interactReachPx`) 밖이면 데이터의 범위 안이어도 누르지 않고 멈춘다 — `meta.rules.playerRadiusPx` 가 커서 벽에 막혀 문 중심에 다가가지 못하는 데이터(동봉 문 자리에서는 반지름이 문과 벽 사이 16px + `interactReachPx` 30px = 46 을 넘을 때. 사람은 그 자리에서 눌러 지나간다).
- 스텝 이벤트: `roomEntered` 면 `renderer.buildRoom` → `renderer.handleEvents` → 토스트(`DungeonToastPolicy`)·컷인·런 종료 처리. 매 프레임 `renderer.render` + `hud.update(buildHudState(...))` + `Toasts.setAvoidRect`.
- 런 종료: `runEnded` → 스텝 중단·입력 비활성 → 그 자리에서 `GameSession.finishRun`(`RunEndRecorder`, 런마다 정확히 1회)으로 결과를 `hub.pendingReturn` 에 저장 → 기록 직후의 저장 상태를 붙잡음(`captureResultSave` — 아래 결과 화면 저장 경고) → `RESULT_DELAY_MS`(1000ms) 연출(렌더 계속) → ResultOverlay(`buildResultInfo`, 확인 키 `buildResultConfirmKeys`) → 확인 시 HubScene 전환만 한다. 정산은 허브의 `consumePendingReturn` 이 1회 한다. 결과 화면에서 새로고침하거나 탭을 닫아도 기록이 남아 다음 허브 입장에서 정산된다 — `finishRun` 이 저장소에 기록했을 때(`canPersist` true)의 이야기다(§3 '새로고침 정책'). 결과 화면 중 디버그 재출격·저장 초기화로 씬이 바뀌면 확인 대기는 세대 번호로 무효가 된다.
- 결과 화면 저장 경고: 기준은 결과를 기록한 직후의 저장 상태다(§3 '저장소 읽기 실패' (4)). `beginEnding` 이 `recordRunEnd`(`finishRun`) 바로 뒤에 `captureResultSave(GameSession.get().save)`(`dungeonViewModel.ts`)로 `ResultSaveCapture { warning, discards }` 를 붙잡는다 — `warning` 은 그 순간의 `resultSaveWarning(save)` 다(입력 `ResultSaveStatusSource { canPersist, lastReadFailed }` — `canPersist` 가 false 면, 곧 읽기 실패로 보류·쓰기 실패·메모리 저장소로 이번 결과가 이번 세션의 메모리에만 있으면 허브와 같은 문구 규칙으로 `lastReadFailed` 면 `UI_TEXT.toastSaveReadFailed`, 아니면 `UI_TEXT.toastSaveUnavailable`. 저장했으면 null). `discards` 는 그 순간의 `discardCount` 다. 결과 화면을 띄울 때(`showResult` — 남은 토스트를 지우고 `ResultOverlay.show` 를 부른 직후) `showResultSaveWarning` 이 `resultSaveWarningAtShow(captured, save)`(입력 `ResultSaveTrackSource` = `ResultSaveStatusSource` + `discardCount`·`hasUnsavedChanges`·`storageKind`)로 정한다: 규칙 (1) 기록 직후 저장했으면 띄우지 않고, (2) 그 1초 사이 원본을 따르며 버렸으면(`discardCount` 가 늘었음) 기록 직후의 경고, (3) 버림 없이 모두 기록됐으면(미기록 없음·메모리 저장소 아님) 띄우지 않으며, (4) 그 밖에는 지금 상태의 경고(그것이 null 이면 기록 직후의 경고)다. 붙잡은 상태가 없으면 지금 상태의 `resultSaveWarning(save)` 로 정한다. 붙잡은 상태는 `create`·`teardown` 에서 지운다. 경고가 있으면 `Toasts.setRaised(true)` 로 결과 화면 위에 올려 'warn' 으로 `RESULT_SAVE_NOTICE_MS`(5200ms = `HUB_FX.saveNoticeMs`) 동안 띄운다. 결과 화면마다(런마다) 한 번이고 허브의 페이지당 기록과 따로다.
- `SHUTDOWN`·`DESTROY` 시 표시 모드·화면 배치 구독을 해제하고 터치 뷰와 화면을 제거한다. 씬 이벤트·DebugBridge·입력·렌더러·DOM·타이머도 정리한다.

### DebugBridge
- DEV 또는 `?debug=1`·`?debug=true` 에서만 `window.__SUNSHOWER__` 를 노출한다: `scenes()`, `state()`, `cmd(SimDebugCommand)`(다음 step 시작 때 적용), `quickStart(characterId?, seed?)`, `setAutopilot`, `setSpeed`(1~16, 정수로 반올림), `save()`(저장 사본, `hub.pendingReturn` 포함), `grantCurrency(amount)`(내림, 음수·유한하지 않은 값은 0, `transact` 로 기록, 잔액은 `Number.MAX_SAFE_INTEGER` 에서 멈춤, 반환 = 잔액), `resetSave()`, `session`.
- 정지한 씬은 `scenes()`의 활성 목록에서 빠진다. `quickStart`는 허브·던전이 비활성이고 정지한 씬이 있으면 일시정지 경고를, 부팅 중이면 부팅 안내를 남기고 `false`를 반환한다.

## 8. 테스트 (vitest, node 환경)

- `tests/scene.dungeonTouch.test.ts`는 시드 8에서 매번 새로 출발해 오른쪽, 오른쪽 아래 45도, 가로 4·세로 3 방향으로 60틱 이동한다. 세 방향 모두 소하는 150, 연하는 180 게임 단위만큼 이동하는지 두 축의 변위로 검증한다.

`vitest.config.ts`: `environment: 'node'`, `tests/**/*.test.ts`. 기대값은 가능한 한 데이터에서 계산한다. Phaser·DOM 이 필요한 씬 연결과 CSS 는 원문을 읽어 확인한다(vitest 는 `*.css` 를 `?raw` 로 불러도 빈 문자열을 주므로 CSS 원문은 `node:fs` 로 읽는다).

- 계약·코드 경계: `tests/contracts.test.ts`(틱/시간 변환, 기하, 시드 난수, 레이아웃), `tests/contracts.imports.test.ts`(§0-7, src/ 는 `src/sim/testSupport.ts` 를 import 하지 않음 — 정적 검사).
- 데이터 검증(§3.1): `tests/data.validation.test.ts`(동봉 JSON, 구조·교차 참조, 지원 값 고정, tickOrder, saveDefault), `tests/data.keys.test.ts`(`defaultKeys` 허용 목록, 허브 보조 키 가림), `tests/data.safeIntegers.test.ts`(0 이상 안전 정수 경계와 소비자 기준 일치, 한 런 보상 누계 상한), `tests/data.supportedValues.test.ts`(0/1 만 지원하는 값의 실제 동작), `tests/data.upgradeCopies.test.ts`(강화 적용 사본 검사), `tests/data.reservedIds.test.ts`(정의 id 의 예약 이름 거부, SaveManager 기준과 직접 비교, 자기 속성 `__proto__` 키 거부), `tests/data.roomCount.test.ts`(일반 방 수 0..`MAX_NORMAL_ROOMS` 경계, 일반 방 0개·상한 런 완주, HUD 치수 산식 감시), `tests/data.lootSlots.test.ts`(바닥 무기 자리 — `rollsPerRoom` 지원 범위의 경계·문구, 한 원인 한 건, 강화 적용 사본, 실제 런의 `lootDropped` 좌표와 공용 함수 비교), `tests/data.textureKeys.test.ts`(텍스처 키 충돌 — 검증 결과와 같은 사본으로 만든 매니페스트의 중복 키 비교, 한 원인 한 건, 모듈 의존 방향), `tests/data.textureKeyRules.test.ts`(키 규칙을 바꿔 끼워도 같은 검사가 중복을 잡는지).
- 데이터 계층(§3): `tests/data.upgrades.test.ts`(와일드카드 경로, 레벨 클램프, 런 사본), `tests/data.economy.test.ts`(상점 규칙, 귀환 지급액, 구매 조건 §3 '상점' — `getBuyLevelStep`·`getNextUpgradeLevel`(범위 밖 단계 클램프, `buyLevelsAtOnce` 사본, 성공한 구매의 `newLevel` 과 같음), `quotePurchase`(정상·최대 단계·잔액 부족·알 수 없는 id·비용 없는 단계·`requireFunds`/`rejectAtMaxLevel` 사본, 저장 불변), `purchaseTermsOf`·`samePurchaseTerms`(다섯 필드, 잔액 제외), `tryBuyShownUpgrade`(matched 성공은 `setItem` 1회·matched 실패는 쓰기 없음, 보인 뒤 같은 저장소의 다른 탭이 사면 changed 이고 쓰기 없음, 거래 안의 원본 확인이 보류 진행을 버리면(5b) 조건이 같아도 changed·쓰기 없음이고 버린 뒤의 조건으로 다시 부르면 matched, 버릴 진행 없이 다른 탭이 잔액만 바꾸면 matched(차감은 비용만큼, `discardCount` 0), 읽기 실패 중에는 메모리 스냅샷과 비교해 메모리에서 삼, 조건이 같으면 `tryBuyUpgrade` 와 같은 result·같은 저장 쓰기 — 데이터 사본 × 강화 × 단계 × 잔액, 비교 기준은 부를 때 뜬 `shown` 의 다섯 필드 사본)), `tests/data.dialogue.test.ts`(순환 매칭, 귀환 대사 대체, 허브 라인), `tests/data.save.test.ts`(저장 키·기본값, 손상 복구, 저장 실패·대체 저장소, 읽기 예외는 임시 기본값·저장 불가이고 복구 내역이 아님, 값 검증), `tests/data.save.sync.test.ts`(여러 탭 읽기-수정-쓰기, storage 이벤트 알림, `transact`, 원본 백업, 재진입 구간을 닫은 뒤의 알림 — 구독자 안에서 저장을 바꿔도 Error 가 아님), `tests/data.save.readFailure.test.ts`(저장소 읽기 실패 — 수정 전 원본 손실 재현, 원본 보호·복구 정책 사례별: 반복 실패·첫 읽기 실패·정상 로드 뒤 실패·복구(5a 확인한 자리에서 이어 쓰기 — 변경 없는 `transact`·`'storage'` 이벤트 포함, 5b 원본 우선 버림)·`load()`·신규 저장·손상본 백업·쓰기 실패·미정산 결과 1회 지급·저장 초기화(잔여 한계 R-1 포함)·대사 커서, 그리고 `flush`(5e)·처음부터 읽지 못한 새 저장의 이어 쓰기(5a' — `flush`·`transact` 경로. 같은 흐름을 `'storage'` 이벤트로 확인하면 5b)·5a' 단서(`foreignChangeSeen` — 읽기 실패 중·복구 뒤에 받은 같은 키·key null 이벤트, 다른 키·백업 키는 표시하지 않음, 기준 원문을 아는 세션은 영향 없음, 두 탭 초기화 R2-B4, 잔여 한계 '5a' 의 짧은 틈' 동작 고정)·규격 밖 `getItem` 값(1 — 문자열로 바꿀 수 없는 값은 읽기 실패)·바뀐 것 없는 변경(2)·기본 선택(7 — 원본을 다시 읽은 알림 안에서 새 기본 선택이 보임)·확인 뒤 레시피·검증 예외(5a·5a' 는 보류 변경을 이어 쓰고 다시 던짐, 5b·읽기 실패·보류 없음은 쓰지 않음, 이어 쓰기 실패)·`discardCount`(4·5b·5d)·재진입(9 — 두 탭 핑퐁이 깊이 1 에서 멈춤, `reset` 도중 이벤트, 무시한 이벤트의 5a' 단서 표시)·`load` 경고 문구(5d)), `tests/data.session.test.ts`(지킴이·기본 선택, 출격, 정산 1회), `tests/data.session.persist.test.ts`(정산 대기 결과 영속, 새로고침 뒤 정산), `tests/systems.hubKeys.test.ts`(hubKeys 모듈 분리, `findHubKeyGaps`).
- 시뮬레이션(§2): `tests/sim.plan.test.ts`(결정론, 던전 계획, 초기 상태), `tests/sim.player.test.ts`(근접 1회 접촉, 루팅 무기와 MP, 원거리, 조준 우선순위 — 가장자리 거리 → spawnIndex, 전투 밖 자원 동결, 휘두르기 탄 제거), `tests/sim.skill.test.ts`(대시, 펄스 재탐색), `tests/sim.defense.test.ts`(방어막 회복 타이밍, 피격 무적·최고 피해 1건, 강화 반영 런 사본), `tests/sim.enemy.test.ts`(일반 적 AI, 적 정의 수치), `tests/sim.boss.test.ts`(보스 패턴·2페이즈), `tests/sim.room.test.ts`(방 정리·취소, 상호작용 거리, 루팅 추첨 분포, RNG 소비 순서, 런 종료), `tests/sim.tickOrder.test.ts`(단계 순서를 바꾸면 결과가 바뀜), `tests/sim.autopilot.test.ts`(자동 조종 모듈 경계, 동봉 드롭 자리에서 `dungeon.loot` 규칙만 바꾼 데이터 — `maxLootWeapons` 0·`equipOnInteract` false·`replaceDestroysOld` false — 의 런 완주), `tests/sim.autopilotLimits.test.ts`(자동 조종의 알려진 한계 재현 — 문 앞 교체 반복·범위 밖 정지의 조건과 경계, 동봉 데이터는 조건 밖, 소스 머리말이 가리키는 이름이 실제로 있는지).
- 통합: `tests/integration.runFlow.test.ts`(강화 구매 → 출격 런, 귀환 뒤 루팅 무기 폐기).
- 뷰 모델·씬(§7): `tests/scene.hubViewModel.test.ts`(허브 화면 상태, 상점, 화자, 귀환 정산, 상점 구매 입력 — 여러 저장 상태(단계 0..max·범위 밖 저장 단계 × 잔액 × 상점 규칙 사본)에서 그린 행의 조건 `shownPurchaseTerms` = `quotePurchase` 의 조건이라 그대로 누른 `buyFromShop` 은 matched 이고 알림은 `buyResultToast` 와 같음, `shownPurchaseToast` 의 changed 는 최신 조건과 상관없이 `UI_TEXT.toastBuyChanged`(warn)·matched 는 판단에 쓴 최신 값(부족분 = 최신 비용 − 최신 잔액), 그린 행에 그 강화가 없으면 `buyShownUpgrade`·`buyUpgrade` 를 부르지 않고 「지금은 강화할 수 없어요」), `tests/scene.hubKeys.test.ts`(키 배치, 키캡 묶음, 확정 키 가드, 조용한 구간, 구매 취소 뒤 조용한 구간 `buyInputQuiet` 경계, `data-depart-key` 와 선택한 캐릭터, 서랍을 여닫은 같은 시각의 `data-depart-key`, 대사 진행 키, HubScene 연결 — 서랍 알림 `onShopToggle`·출격 요청 때 서랍을 닫는 순서, 구매 연결(값 버튼 `onBuy`·`runKeyAction` 의 `'buy'` → `handleBuy` → `buyFromShop(this.session, this.shownUpgrades, upgradeId)` → 알림 → `refresh`, `refresh` 의 `view.update` 뒤 `shownUpgrades`, `create`·SHUTDOWN 에서 비움, `buyResultToast` 직접 사용 없음)·구매 가드 순서(idle 확인 → 시각 → 버리기 → `buyFromShop` → 취소 기록) 포함 —·출격 키캡 CSS 관계), `tests/systems.keyLabel.test.ts`(허용 키의 표시 라벨 — §5, 허브 키캡 불변식, 던전 키 표시. 허용 키 목록은 `validateGameData` 로 구한다), `tests/scene.hubArrival.test.ts`(입장 대사 문맥, '정리한 전투 방' 라벨, 저장 알림 — 읽기 실패 문구와 일반 저장 불가 문구 구별·페이지당 한 번, 다른 탭 변경), `tests/scene.hubShopTerms.test.ts`(강화 상점의 화면 조건 구매 §3 '상점' — `MemoryStorage` 를 감싼 대역으로 `getItem` 만 실패시킨 채 새 세션으로 찻집 입장 → 일반 방 2개 정리 후 패배 결과를 `finishRun` → 귀환 정산(임시 잔액 8·강화 0단계) → `readHubSnapshot`·`buildHubViewState` 로 상점 표시값을 얻고, 따로 `flush` 하지 않고 구매 입력 직전에 읽기를 복구하는 재현 — ① 원본 48·이슬차 2단계(표시 비용 8, 실제 16) ② 원본 48·수국 찻잔 1단계(비용 8 로 같아도 구매할 단계가 0→1 / 1→2 로 다름) ③ 원본 7·이슬차 2단계(실제 부족량 16 − 7 = 9): 구매 입력은 HubScene 과 같은 `buyFromShop` 이고, 첫 입력은 사지 않고 'changed' 알림·잔액·단계·원본 원문 그대로, 갱신된 화면의 새 입력 한 번에 ① 32·3단계 ② 40·2단계(①② 모두 저장 키 쓰기 1회) ③ 「날씨의 조각이 9개 부족해요」(저장 키 쓰기 없음). 대조군 — 구매 전에 따로 `flush` 하면 화면이 최신 원본으로 다시 그려진 뒤라 ① 의 원본에서도 입력 한 번에 32·3단계. 합격 기준·회귀(구매 입력은 모두 `buyFromShop`, 새로고침·다른 탭은 같은 저장소 위의 새 세션, `HubScene.handleExternalSaveChange` 는 `onExternalChange` 구독자로 흉내) — 정상 구매는 입력마다 `setItem` 1회(최대 단계까지), 최대 단계·잔액 부족은 기존 알림이고 쓰기 없음, 읽기 실패 지속은 메모리에서 한 번에 사고 쓰기 없음·새로고침하면 원본 그대로, 구매 전에 원본을 따라 다시 그린 화면((a) `flush` (b) `flush` 알림으로 다시 그림 (c) 복구 뒤 `selectCharacter`·`nextHubLine` 이 먼저 원본을 따름)은 한 번에 삼, (d) 원본이 처음부터 '저장 없음'인 5a' 와 (e) 원본을 정상으로 읽은 뒤의 읽기 실패에서 원본이 기준 원문 그대로인 5a 는 스냅샷이 그대로라 한 번에 사고 보류 진행(정산 포함)과 함께 `setItem` 1회·새로고침해도 다시 지급하지 않음, ①②③ 재현(구매 순간 원본을 따른 5b)에서 사지 않은 첫 입력은 저장 키·백업 키에 쓰지 않음(`discardCount` 는 구매 거래 안의 복구로 1 늘고, 낡은 행으로 다시 취소돼도 늘지 않음), 귀환 지급 1회(원본에 미정산 결과가 있는 ① 흐름에서도 구매 거래는 그 결과를 정산하거나 버리지 않고, 새로고침 뒤 입장에서 정확히 1회 정산), 다른 탭이 먼저 산 경우('storage' 이벤트 전), 자동 재시도 없음(낡은 행으로 다시 누르면 또 취소, 거래 안의 알림으로 다시 그려져도 저절로 사지 않음), 취소 뒤 조용한 구간(HubScene 가드 흉내 — 취소 뒤 `buyChangedQuietMs` 안의 더블클릭·연타는 줄과 상관없이 버리고, 마지막 입력에서 그 시간이 지난 새 입력 한 번에 ① 32·3단계, 직전 취소가 없으면 80ms 연타도 입력마다 판단), 부족분은 판단에 쓴 최신 값, 잔액만 바뀐 경우(잔액은 구매 조건이 아님 — 다른 탭이 지갑을 늘리면 버릴 진행이 없어 한 번에 사고 비용만 차감, 구매 순간 복구가 임시 진행을 버리면 조건이 같아도 첫 입력 취소: 표시 8·원본 48 → 새 입력에 40·1단계, 원본 3·임시 4 → 새 입력에 「5개 부족」, 메모리에서 산 물거울 닦기가 0단계로 돌아간 화면을 먼저 보이고 새 입력에 이슬차 구매), 구매 가능 여부가 뒤집히면 양방향 모두 첫 입력 취소, 내부 구매 `session.buyUpgrade` 의미 유지), `tests/scene.dungeonViewModel.test.ts`(키 안내, HUD, 토스트, 컷인·결과, 결과 확인 키), `tests/scene.dungeonRunEnd.test.ts`(`RunEndRecorder` 1회 기록, 결과 화면 저장 경고 `resultSaveWarning` — 순수 입력·정상 기록·읽기 실패·쓰기 실패·메모리 저장소·읽기가 돌아온 뒤 `flush`, 기록 직후 기준의 `captureResultSave`·`resultSaveWarningAtShow` — 순수 입력의 규칙 (1)~(4)와 모순 입력, 클리어·패배 흐름(1초 사이의 읽기 실패·`'storage'` 이벤트·`flush` 이어 쓰기·5b 버림·쓰기 실패·메모리 저장소), `DungeonScene` 연결 원문 검사 — 붙잡는 자리·`resultSaveWarningAtShow` 사용·`create`·`teardown` 에서 비움), `tests/scene.dungeonHudCss.test.ts`(보스 HP 바 위치, 포트레이트 축소·확대 렌더링, 결과 화면 위 저장 경고 층 — `.ss-toasts.is-raised` z-index > `.ss-result` > `.ss-toasts`, 올린 층의 자리 `--world-y` + 16px 가 기본 자리 + 64px 보다 위).
- 렌더·에셋(§4~§6): `tests/render.renderMath.test.ts`(안전 영역, HP 바, 마스코트, 힌트 자리, 플래시 > 깜박임, 픽셀 배율), `tests/render.portraitFit.test.ts`(LD 포트레이트 정수 배율·꽉 채움·기기 픽셀 경계), `tests/assets.environmentPalette.test.ts`(데이터 색 → 환경 팔레트, PNG 교체 경로), `tests/assets.vfxNames.test.ts`(연출 이름 목록, 모르는 이름 경고).
- 터치 입력과 화면(§5~7)은 `tests/systems.touchLayout.test.ts`·`systems.touchStick`·`systems.touchInput`·`systems.inputMerge`·`systems.inputManager`로 배치·스틱·포인터·병합을, `systems.inputMode`·`systems.pauseState`·`systems.screenLayer`·`ui.hubTouchCss`로 표시 전환·정지·안전 영역·찻집 CSS를 확인한다. `scene.dungeonTouch`와 `ui.dungeonTouchHud`는 던전 조작부 연결과 안내 전환을, `scene.hubTouch`는 찻집 탭 가드를, `ui.pauseTimers`는 UI가 멈춘 시간을 제외하는지 검사한다. PC 회귀와 스마트폰 실기기 검사는 [플레이 테스트 체크리스트](PLAYTEST_CHECKLIST.md) 22·23구역에 별도로 기록한다.
