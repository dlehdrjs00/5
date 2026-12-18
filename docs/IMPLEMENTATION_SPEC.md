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
src/systems/DataManager.ts, SaveManager.ts, UpgradeApplier.ts, Economy.ts,
            DialogueManager.ts, GameSession.ts           (data)
src/systems/AssetManifest.ts, AssetLoader.ts,
            PlaceholderTextureFactory.ts, TextureBridge.ts (assets)
src/systems/textureKeys.ts                               (계약)
src/systems/InputManager.ts                              (render)
src/systems/DebugBridge.ts                               (integration)
src/render/DungeonRenderer.ts, HubBackdrop.ts, ...       (render) — 내부 분할 재량
src/ui/uiTypes.ts                                        (계약)
src/ui/UIRoot.ts, ui.css, fonts.ts, strings.ts, dom.ts,
       DialogueBox.ts, PortraitFrame.ts, HubView.ts, HudView.ts,
       Toasts.ts, CutIn.ts, ResultOverlay.ts             (ui)
src/scenes/sceneKeys.ts                                  (계약)
src/scenes/BootScene.ts                                  (assets)
src/scenes/HubScene.ts, DungeonScene.ts, viewModels.ts   (integration)
tests/*.test.ts                                          (각 담당: data.*, sim.*)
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
   - `impactRadiusPx > 0`: 접촉점(prev + t·(cur−prev))에서 폭발 — 중심거리 `<= impactRadius + 적r` 인 모든 적에게 1회 피해(source 'impact'). `impactReplacesDirect:true` 면 직격 대상도 폭발 피해만. false 면 직격 대상은 직격 피해, 폭발은 나머지 적. `impact` 이벤트.
   - 아니면 직격 피해 `hitsPerContact × damage` (source 'projectile').
   - `hitUids.length >= maxTargets` → 종료(targetCap). 서로 다른 적만 카운트.
   - 벽(`circleTouchesWall`)·사거리(누적 이동 >= maxRange) 종료는 PRE 이동에서 endPending 으로 표시되며, 그 틱의 적중 판정 후 제거.
   - 이동은 남은 사거리를 넘지 않게 `min(step, maxRange − traveled)`.

### 2.7 스킬 (`skill` 단계)
- 시전은 **엣지 입력**(`skillPressed`). 조건: `tick >= skillReadyTick` && `mp >= mpCost` && 활성 스킬 없음. 실패 시 `skillRejected`.
- 시전 성립: MP 차감, `skillReadyTick = tick + msToTicksCeil(cooldown)` (`skillCooldownOrigin:cast`), `skillCast` 이벤트. 그 뒤 **같은 틱에** 활성 스킬을 1틱 진행한다.
- 스킬은 비전투 방에서도 시전 가능(대상이 필요한 스킬은 대상이 없어 거부됨).
- `skillPriorityOverBasic`: 스킬이 basic 보다 먼저 처리된다(tickOrder). 이번 틱 시전된 스킬이 `locksBasic` 이면 이번 틱 기본 공격 시작 불가.

**petal_step (type: dash)**
- 방향 `aimOrder`: `move`(이번 틱 이동 입력이 있으면 그 방향) → `nearest`(`findTarget(player, targetRangePx)` 대상 방향, 영벡터면 건너뜀) → `facing`.
- `cancelActiveSwing` → swing 즉시 제거. 무적: `invulnEndTick = max(invulnEndTick, tick + msToTicksCeil(invulnerableFromCastMs))`. facing = 대시 방향.
- 활성: `endTick = tick + msToTicksCeil(duration)`. 매 활성 틱: `step = min(speedPxS/tickHz, maxTravel − traveled)` (`skillRange.dash = travelDistance` → `maxTravel = skill.range`) 이동 후 클램프.
  이번 틱 구간 `[from, to]` 로 스윕 판정: `pointSegmentDistance(적중심, from, to) <= hitRadiusPx + 적r` → 적당 최대 `maxHitsPerEnemy` 회 피해 `damage`(source 'dash').
- 종료(`stopAt: wallOrDuration`): 벽에 막힘(클램프 발생) / 이동거리 도달 / `tick+1 >= endTick` → `finished=true`, 그 틱의 `eraseProjectiles` 까지 구간 유지 후 POST 에서 제거 + `dashEnded`.
- 이동 잠금(`locksMovement`), 기본공격 잠금(`locksBasic`).

**watercolor_garden (type: targetPulse)**
- `requiresTargetOnCast`: 시전 시 `findTarget(player, range)` (range = targetSearchRadius) 가 없으면 거부('noTarget', 쿨타임 소모 없음).
- 펄스 i 는 `elapsedMs(startTick) >= pulseTimesMs[i]` 인 첫 틱에 발동(0ms 는 시전 틱).
- `retargetEachPulse` → 펄스마다 현재 플레이어 위치에서 다시 `findTarget(range)`; 없으면 `skipPulse`(`pulseSkipped`).
- 범위: 대상 중심 원(`areaRadiusPx`) — 중심거리 `<= areaRadiusPx + 적r` 인 모든 적에게 펄스당 1회 `damage`(source 'pulse'). `pulse` 이벤트.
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
- 일반 방 루팅: `rollsPerRoom` 회 `rng.chance(normalDropChance)` → `normalPool` 가중 추첨 → `defaultFloorPositionPx` 에 바닥 아이템(여러 개면 x 를 24px 씩 벌림) → `lootDropped`.
  `allowDuplicates:false` 일 때만 현재 장착 무기/기본 무기를 풀에서 제외.
- 보스 방: `outcome = hub.dialoguePolicy.returnOutcomeByEvent.bossDefeated` → `runEnded`.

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
- 보물 방(treasure): 비전투. `reward.treasure` 적립, `treasureDropChance` → `treasurePool` 가중 추첨 → 바닥 아이템.
- 시작/보물 방: phase='peaceful', 출구 즉시 개방. 이벤트: `doorUsed`(이전 방에서 나올 때), `roomEntered`, (전투 방) `combatStarted`.
- 생성자: 계획 생성 → 0번 방 입장 처리 → `roomEntered` 이벤트를 큐에 넣어 **첫 step() 결과에 포함**. 자원은 `fullAtStart` 로 가득(업그레이드 적용 후 최대치, `applyBeforeRefill`; HP 는 목록에 없어도 항상 최대 — §3.1). `shardsEarned = reward.start`.

### 2.14 바닥 아이템 장착
- 사거리: 플레이어 중심 ↔ 아이템 거리 `<= loot.interactRangePx`, 가장 가까운 것.
- `equipOnInteract` → `lootWeaponId = item.weaponId`, 기존 루팅 무기는 파괴(`replaceDestroysOld`, 바닥에 떨구지 않음). `maxLootWeapons=1`, 기본 무기 고정(`starterLocked`), 수동 교체 없음. `lootEquipped` 이벤트.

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
  - ground: 고정 위치에서 폭발 — 중심거리 `<= radiusPx + playerR` 면 대기 피격(maxHits 1) + `groundBlast` 이벤트 → recovery.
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
- 승리/패배 후 `step()` 은 no-op. 씬이 결과 화면 → 허브 복귀.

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
- 계획: `normalCount = normalCountOptions[rng.weightedIndex(normalCountWeights)]`, `order` 토큰 전개
  (`normalUntilTreasure` = 일반 0..min(treasureAfterNormal, N)−1, `remainingNormals` = 나머지), 일반 방 i 의 로스터 = `normalRosters[i % len]`(firstNInOrder),
  보스 방 제외 모든 방의 출구 = `routeSteps` 가중 독립 추첨. 이름 = `roomNames[kind]`.
- RNG 소비 순서(결정론): 생성자에서 계획 → 방 입장 시 슬롯 셔플/보물 추첨 → 정리 시 루팅 추첨.
- 디버그 명령: killAllEnemies(모든 적·보스 HP 0 → 다음 damageEnemies 단계에서 사망 처리), setGodMode, teleportPlayer(클램프), setPlayerHp, damageBoss(대기 피해 추가).

## 3. 데이터 계층 API (data 담당)

```ts
// src/systems/DataManager.ts
export class DataError extends Error {}
export function validateGameData(raw: unknown): string[];   // 문제 목록(빈 배열 = 정상). 교차참조·강화 적용 사본까지 검사 (§3.1)
export class DataManager {
  static get(): DataManager;            // JSON import 로 1회 생성(검증 실패 시 DataError)
  constructor(raw: unknown);            // 검증 → deep freeze
  readonly data: Readonly<GameData>;
  get rules(): Rules;
  getCharacter(id: string): CharacterDef; findCharacter(id: string): CharacterDef | undefined;
  getWeapon(id: string): WeaponDef; findWeapon(id: string): WeaponDef | undefined;
  getEnemy(id: string): EnemyDef; getUpgrade(id: string): UpgradeDef; getBossPattern(id: string): BossPatternDef;
  createRunCopy(): GameData;            // structuredClone (applyTo: freshRunCopy)
}
// src/systems/SaveManager.ts
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface HubProgress { lastKeeperId: string | null; lastSelectedId: string | null; dialogueCursors: Record<string, number>; hubLineCursors: Record<string, number> }
export interface SaveData { version: 1; economy: Record<string, number>; hub: HubProgress }
export function saveKeyFor(metaId: string): string;          // `${metaId}.save.v1`
export class SaveManager {
  constructor(opts: { saveDefault: Record<string, number>; storageKey: string; storage?: StorageLike | null });
  get data(): SaveData; load(): SaveData; save(): void; reset(): SaveData;
  getNumber(key: string): number; setNumber(key: string, v: number): void; addNumber(key: string, d: number): number;
  updateHub(patch: Partial<HubProgress>): void;
}
// src/systems/UpgradeApplier.ts
export interface PathMatch { parent: Record<string, unknown> | unknown[]; key: string | number; value: unknown; path: string }
export function resolvePath(root: unknown, path: string): PathMatch[];   // '*' = 배열 전 원소(객체면 전 값)
export function clampUpgradeLevel(upgrade: UpgradeDef, level: number): number;
export function applyUpgrades(runCopy: GameData, levels: Record<string, number>): Array<{ upgradeId: string; path: string; before: number; after: number }>;
export function buildRunData(base: Readonly<GameData>, levels: Record<string, number>): GameData; // 깊은 복사 + 적용
// src/systems/Economy.ts
export type BuyFailReason = 'unknownUpgrade' | 'maxLevel' | 'insufficientFunds' | 'noCost';
export type BuyResult = { ok: true; upgradeId: string; newLevel: number; cost: number; walletAfter: number } | { ok: false; upgradeId: string; reason: BuyFailReason };
export function getCurrencyId(data: Readonly<GameData>): string;
export function getNextUpgradeCost(upgrade: UpgradeDef, level: number): number | null;
export function tryBuyUpgrade(data: Readonly<GameData>, save: SaveManager, upgradeId: string): BuyResult;
export function computeReturnGrant(data: Readonly<GameData>, shardsEarned: number, outcome: ReturnOutcome): number; // floor(shards × retention)
// src/systems/DialogueManager.ts
export interface DialogueContext { selectedCharacterId: string | null; outcome: ReturnOutcome | null }
export class DialogueManager {
  constructor(data: Readonly<GameData>, save: SaveManager);
  matches(entry: DialogueEntry, ctx: DialogueContext): boolean;
  pick(category: DialogueCategory, ctx: DialogueContext): DialogueEntry | null;   // 커서 진행+저장
  peek(category: DialogueCategory, ctx: DialogueContext): DialogueEntry | null;   // 커서 불변
  nextHubLine(characterId: string): DialogueLine | null;                          // cyclePerCharacter
  outcomeForEvent(event: 'bossDefeated' | 'playerHpZero'): ReturnOutcome;
}
// src/systems/GameSession.ts
export interface RunLaunchInfo { characterId: string; keeperId: string | null; seed: number; runData: GameData }
export interface RunResult { outcome: ReturnOutcome; characterId: string; keeperId: string | null; shardsEarned: number; roomsCleared: number; roomsTotal: number }
export interface ReturnSummary { result: RunResult; granted: number; walletAfter: number }
export class GameSession {
  static get(): GameSession; static resetInstanceForTests(): void;
  constructor(dataManager: DataManager, save: SaveManager);
  readonly dataManager: DataManager; readonly save: SaveManager; readonly dialogue: DialogueManager;
  get data(): Readonly<GameData>;
  get selectedCharacterId(): string | null;
  computeDefaultSelection(): string | null;   // nextDefault: previousKeeper / 첫 방문 null(playerChoice)
  applyDefaultSelection(): string | null;
  keeperFor(selectedId: string | null): string | null;   // keeper: unselectedCharacter
  selectCharacter(id: string): void;          // allowReselect, selectableIds 검증, lastSelectedId 저장
  getCurrency(): number; getUpgradeLevel(id: string): number; buyUpgrade(id: string): BuyResult;
  previewRunData(): GameData;                 // 업그레이드 적용 미리보기
  startRun(seed?: number): RunLaunchInfo;     // 선택 필수(없으면 throw), lastKeeperId 저장, buildRunData
  finishRun(result: RunResult): void;
  get hasPendingReturn(): boolean;
  consumePendingReturn(): ReturnSummary | null; // returnOnce: 1회만 지급
  resetSave(): void;
}
```
규칙: 저장 키는 `meta.id` 에서 파생. `saveDefault` 의 키(통화+업그레이드 레벨)를 `economy` 에 그대로 유지(accountWide).
상점: `costIndex: currentLevel` → `costs[level]`, `levelStart` 초기 레벨, `rejectAtMaxLevel`, `requireFunds`, `buyLevelsAtOnce`.
업그레이드 적용: `applyAt: runStart`, `applyTo: freshRunCopy`, `mode: add` → `value += perLevel × level`. refill 은 시뮬레이션 생성자에서(`applyBeforeRefill`).
대사: `cycleMatching` — 카테고리별 커서(초기 `indexStart`)부터 순환 탐색해 `when` 의 모든 키가 일치(`allConditions`; characterId ← selectedCharacterId, outcome ← 컨텍스트)하는 첫 항목, 커서 = 그 인덱스+1. 허브 라인은 캐릭터별 커서(초기 `initialDialogueIndex`).

### 3.1 데이터 검증 규칙 (`validateGameData`)
부팅(`DataManager.get()`)에서 한 번 검사하고, 문제가 있으면 `DataError` 로 멈춘다. 문제는 `경로: 설명` 형식이다.

**알 수 없는 키**: 모든 객체는 `src/types/gameData.ts` 에 선언된 키만 허용한다(오타 키도 오류). `hub.economy.saveDefault` 의 키 집합은 {통화 id} ∪ {업그레이드 id} 와 같아야 한다.

**지원 값 고정**: 아래 값은 현재 구현이 한 가지 동작만 가진다(읽는 코드가 없거나 한 값만 가정). 다른 값은 `지원하지 않는 값(현재 구현은 X 만 지원)` 오류다.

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
| targetPulse 스킬 `maxHitsPerEnemyPerPulse`, `canClearBullets` | 1, false | 펄스는 순간 판정, 탄 제거는 근접 휘두르기·dash 만 |
| 원거리 무기 `canClearBullets`, 근접 무기 `projectileSpeed` | false, 0 | 같은 이유 / 근접은 투사체 없음 |
| charge·ground 공격과 보스 패턴의 `erasable` | false | 탄 제거 대상은 line/fan/radial 투사체뿐 |
| ground 공격 `maxHits`, 보스 ground `maxHitsPerBlast` | 1 | 폭발은 순간 판정 |
| line 공격 `anglesDeg` | [0] | 한 발·예고선 한 줄 (여러 갈래는 `fan`) |
| `boss.baseMovePxS` | 0 | 보스는 돌진 패턴으로만 이동 |
| `dungeon.returnAllowed`, `dungeon.killAllForClear` | false, true | 되돌아가는 문 없음, 모든 적 처치로만 정리 |
| `dungeon.zone` | 1 | 진행·표시에 쓰지 않는 설명 값, MVP 는 1구역 |
| `dungeon.loot.starterLocked` / `maxLootWeapons` / `manualSwitch` | true / 1 / false | 기본 무기 고정, 루팅 슬롯 1칸, 수동 전환 없음 |
| `dungeon.loot.discardFloorItemsOnRoomExit` / `discardEquippedLootOnReturn` | true / true | 방을 나가거나 귀환하면 항상 폐기 |
| 캐릭터 기본 무기의 `mpCost` | 0 | MP 부족 시 대신 쓰는 무기(`insufficientMp: useStarterForThisAttack`) |

**규칙 간·교차 검사**
- `run.skillPriorityOverBasic`, `damage.playerAttacksBeforeEnemyDamage` 는 고정하지 않고 `tickOrder` 와의 일치만 본다: true ⇔ `skill` 이 `basic` 보다, `damageEnemies` 가 `damagePlayer` 보다 앞. 실행 순서는 `tickOrder` 로만 정해진다.
- `defaultKeys`: KeyboardEvent.code 형식만 허용(KeyA~Z, Digit0~9, Numpad0~9, NumpadEnter, Arrow*, Space, Enter, ShiftLeft/Right, 문장부호 키). Ctrl/Alt/Meta(InputManager 가 무시), Escape(대화 건너뛰기·상점 닫기), Tab·F 키는 쓸 수 없다. 동작끼리 같은 키 금지. InputManager 보조 키(Space = 공격, ShiftLeft/Right = 스킬)는 같은 동작의 기본 키로만 쓸 수 있다.
- 공격 한 주기 > 0: 적 `windupMs + recoveryMs`, 보스 radial `windupMs + 마지막 volleyTimesMs + recoveryMs`, 보스 charge `windupMs + recoveryMs`, 보스 ground `windupPerBlastMs × blasts + gapAfterBlastMs × (blasts − 1) + recoveryMs`. 돌진 `durationMs` 는 벽에 막히면 첫 틱에 끝나므로 넣지 않는다. 0 이면 한 틱 안에서 공격이 상태 전이 상한까지 반복된다.
- 움직이는 적(`movePxS > 0`)은 `maxPx − minPx ≥ movePxS / tickHz` (좁으면 밴드를 건너뛰며 공격하지 못한다).
- `saveDefault[업그레이드 id] === shop.levelStart` (새 저장의 처음 레벨).
- `weapons[].fireRate` 는 `1000 / intervalMs` 와 같아야 한다(오차 0.005). 공격 간격은 `intervalMs` 로만 정해지는 설명용 사본이다.
- `upgrades[].costs` 는 0 이상의 정수.
- 강화 적용 사본: 위 검사가 모두 통과하면 `buildRunData` 로 업그레이드마다 단독 Lv 1..maxLevel(다른 업그레이드 Lv 0), 이어서 전부 maxLevel 을 적용한 사본을 같은 검사로 다시 확인한다. 문제는 `upgrades[1:mirror_polish] Lv 4 적용 후 meta.rules.damage.shieldDelayMs: …` 처럼 조합을 앞에 붙여 보고한다(업그레이드별 첫 실패 레벨만). 같은 값을 반대 부호로 바꾸는 중간 조합은 따로 확인하지 않는다.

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
// src/systems/PlaceholderTextureFactory.ts
export class PlaceholderTextureFactory { constructor(scene: Phaser.Scene, data: Readonly<GameData>); generate(entry: AssetEntry): void; generateAll(entries: AssetEntry[]): void }
// src/systems/AssetLoader.ts
export interface AssetReport { loaded: string[]; placeholders: string[]; failed: string[] }
export class AssetLoader { constructor(scene: Phaser.Scene, data: Readonly<GameData>); readonly manifest: AssetEntry[]; queue(): void; finalize(): AssetReport }
// src/systems/TextureBridge.ts  — DOM(<img>)에 Phaser 텍스처를 표시
export function getTextureDataUrl(textures: Phaser.Textures.TextureManager, key: string, frame?: string | number): string | null;
export function clearTextureDataUrlCache(): void;
// src/scenes/BootScene.ts — preload: queue(), create: finalize() → registry 'assetReport' → scene.start(SceneKeys.Hub)
```
- 키/프레임 규약은 `src/systems/textureKeys.ts`. 모든 캐릭터·마스코트·적·보스·무기(아이콘+원거리 투사체)·공용(타일/문/허브/VFX) 텍스처를 생성.
- 플레이스홀더는 JSON `palette`/`color`/`vfxColor` 로 채색한 픽셀아트(캔버스 2D, 정수 좌표, 외곽선). LD 포트레이트 192×256(`meta.art.ldPortraitPx`).
- 매핑된 PNG 로드 실패 시 경고 후 플레이스홀더로 대체.

## 5. 입력 / 렌더 API (render 담당)

```ts
// src/systems/InputManager.ts
export type InputAction = 'up' | 'left' | 'down' | 'right' | 'attack' | 'skill' | 'interact';
export interface InputBindings { codes: Record<InputAction, string[]>; mouseAttack: boolean }
export function buildBindings(rules: Rules): InputBindings;  // defaultKeys + 보조(Space·마우스좌클릭=공격, ShiftLeft/ShiftRight=스킬)
export function keyLabel(code: string): string;              // 'KeyJ'→'J', 'ShiftLeft'→'Shift', 'Space'→'Space'
export class InputManager {
  constructor(rules: Rules, opts?: { pointerTarget?: HTMLElement | null });
  readonly bindings: InputBindings;
  sample(): InputSnapshot;                 // 엣지 소비
  isDown(action: InputAction): boolean;
  consumePress(action: InputAction): boolean;
  reset(): void; setEnabled(enabled: boolean): void; destroy(): void;
}
// src/render/DungeonRenderer.ts
export interface DungeonRendererOptions { layout: ScreenLayout }
export class DungeonRenderer {
  constructor(scene: Phaser.Scene, data: Readonly<GameData>, opts: DungeonRendererOptions);
  buildRoom(view: RunSimView): void;                                   // 생성 직후 + roomEntered 후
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
```
- 키보드는 DOM `keydown/keyup` 의 `event.code` 로 처리(Phaser 키보드 미사용), `event.repeat` 는 엣지로 치지 않음, 게임 키는 preventDefault, 창 blur 시 reset.
- 마우스 좌클릭은 `pointerTarget`(캔버스) 의 pointerdown/up.
- 던전 카메라: `cameras.main.setViewport(world.x, world.y, world.width, world.height).setZoom(world.zoom).centerOn(roomW/2, roomH/2)`, `pixelArt:true`.
- 시각 연출(VFX)은 렌더러 전용이며 시뮬레이션 상태를 바꾸지 않는다.

## 6. UI API (ui 담당)

```ts
// src/ui/UIRoot.ts
export class UIRoot {
  static init(game: Phaser.Game, layout: ScreenLayout): UIRoot; static get(): UIRoot;
  readonly layer: HTMLElement; readonly layout: ScreenLayout;
  createScreen(name: string): HTMLElement; removeScreen(name: string): void; clearAll(): void; syncToCanvas(): void;
}
// src/ui/fonts.ts      export function loadUiFonts(): Promise<void>;  // galmuri/dist/Galmuri11.woff2?url → FontFace('Galmuri11')
// src/ui/strings.ts    export const UI_TEXT = { ... } as const;     // UI 라벨 (게임 데이터 아님)
// src/ui/dom.ts        export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: {...}, children?: ...): HTMLElementTagNameMap[K];
// src/ui/DialogueBox.ts
export class DialogueBox {
  constructor(parent: HTMLElement, resolveSpeaker: (speakerId: string) => SpeakerInfo);
  play(lines: DialogueLine[], opts: DialoguePlayOptions): Promise<'completed' | 'skipped'>;
  get active(): boolean; advance(): void; skip(): void; destroy(): void;
}
// src/ui/PortraitFrame.ts
export class PortraitFrame {
  constructor(parent: HTMLElement, opts: { characterId: string; name: string; accent: string; portraitUrl: string; side: 'left' | 'right' });
  readonly el: HTMLElement;
  setStatus(status: HubCharacterStatus, label: string): void;
  setSpeaking(speaking: boolean | null): void;
  onClick(cb: () => void): void; destroy(): void;
}
// src/ui/HubView.ts
export class HubView {
  constructor(parent: HTMLElement, callbacks: HubViewCallbacks);
  readonly dialogueHost: HTMLElement;
  update(state: HubViewState): void; setSpeaker(characterId: string | null): void; destroy(): void;
}
// src/ui/HudView.ts     export class HudView { constructor(parent: HTMLElement); update(state: HudState): void; destroy(): void }
// src/ui/Toasts.ts      export class Toasts { constructor(parent: HTMLElement); show(text: string, kind?: ToastKind, durationMs?: number): void; clear(): void; destroy(): void }
// src/ui/CutIn.ts       export class SkillCutIn { constructor(parent: HTMLElement); play(info: CutInInfo): void; destroy(): void }
// src/ui/ResultOverlay.ts export class ResultOverlay { constructor(parent: HTMLElement); show(info: ResultInfo): Promise<void>; destroy(): void }
```
- `#ui-layer` 는 디자인 해상도(`layout.width × layout.height`)로 고정하고 캔버스 표시 크기에 맞춰 `transform: scale()` 동기화(ResizeObserver + window resize + Phaser scale resize).
- 레이어 자체는 `pointer-events: none`, 상호작용 요소만 `pointer-events: auto` (빈 영역 클릭은 캔버스로 통과 → 마우스 공격).
- LD 포트레이트: 3:4 프레임, `<img>` + `image-rendering: pixelated`, `object-fit: contain`. 허브 프레임 384×512(2×).
- 던전 HUD 영역: 좌 패널 x∈[0, world.x), 우 패널 x∈[world.x+world.width, width), 상단 y∈[0, world.y), 하단 y∈[world.y+world.height, height).
- 스킬 컷인은 비차단(`cutInPausesGame:false` → pointer-events none, 게임 진행 계속), 지속 `durationMs`.
- 대화 진행 키: 클릭/Space/Enter/E/J, 스킵: 버튼/Escape(`skippable` 일 때). 대화 입력은 이벤트 전파를 막아 씬 입력과 겹치지 않게 한다.

## 7. 씬 / 통합 (integration 담당)

- `main.ts`: `computeLayout(rules)` → `Phaser.Game({ type: AUTO, parent:'game-container', width, height, pixelArt:true, backgroundColor, scale:{ mode: FIT, autoCenter: CENTER_BOTH }, scene:[Boot, Hub, Dungeon] })`, `UIRoot.init`, `document.title = meta.title — meta.titleEn`, DebugBridge 설치.
- HubScene: 복귀 결과 정산(`consumePendingReturn`) → `return` 대사(`returnReplacesHubEnter`) / 아니면 `hubEnter` 대사. 선택 → `characterSelect` 대사. 포트레이트 클릭 → 허브 라인. 구매. `E`/버튼 출격 → `beforeDeparture` 대사 → `startRun()` → DungeonScene.
- DungeonScene: 고정 60Hz 누산기 루프(프레임당 최대 5스텝, 초과 누적은 폐기), 이벤트 → 렌더러/HUD/토스트/컷인, `runEnded` → 결과 오버레이 → `finishRun` → HubScene.
- DebugBridge: `?debug=1` 또는 DEV 에서 `window.__SUNSHOWER__` (상태 조회, 시뮬레이션 디버그 명령, 빠른 출격).

## 8. 테스트 (vitest, node 환경)
- data: 경로 해석(와일드카드), 업그레이드 적용/상점 규칙, 저장 병합/손상 복구, 대사 순환 매칭, 키퍼/기본 선택, 정산 1회.
- sim: 결정론(같은 시드·입력 → 같은 상태), 던전 계획 순서/로스터, 근접 1회 접촉, MP 부족 시 기본 무기, noFire, 방어막 회복 타이밍(피격 후 정확히 delay 에 +1, 이후 tick 간격), 무적 650ms·최고 피해 1건, 대시 96px·350ms 무적·탄 제거, 펄스 재탐색/스킵, 적 AI 밴드/후퇴, 보스 2페이즈 전환 시점, 방 정리 취소·보상.
