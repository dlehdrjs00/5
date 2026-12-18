/**
 * 방 진행: 입장/전투 시작, 적·보스 생성, 보물 방, 상호작용(바닥 무기/문), 방 정리(checkClear).
 * 명세: IMPLEMENTATION_SPEC §2.10, §2.13, §2.14
 *
 * RNG 소비 순서: 방 입장 시 슬롯 셔플(일반 방) / 보물 추첨(보물 방) → 정리 시 루팅 추첨(일반 방).
 */
import type { ResourceKey, WeightedId } from '../types/gameData';
import { clampCircleToRoom, dist } from './geometry';
import {
  allocUid,
  emit,
  requireEnemyDef,
  SIM_EPS,
  type PlayerInternal,
  type SimState,
} from './internalTypes';
import { floorItemSlotPx } from './lootSlots';
import type {
  BossState,
  EnemyState,
  FloorItemState,
  InteractionPrompt,
  RoomExitPlan,
  RoomPlan,
} from './simTypes';
import { aimFromVector } from './targeting';
import { msToTicksCeil } from './time';

// ---------------------------------------------------------------------------
// 생성
// ---------------------------------------------------------------------------

function facingToPlayer(s: SimState, x: number, y: number): number {
  const a = aimFromVector(s.player.x - x, s.player.y - y);
  return a !== null ? a.deg : 0;
}

/** 일반 적 생성 (entryGraceMs 동안 'grace') */
export function createEnemy(s: SimState, defId: string, x: number, y: number, spawnIndex: number): EnemyState {
  const def = requireEnemyDef(s, defId);
  const c = clampCircleToRoom(x, y, def.radiusPx, s.roomW, s.roomH);
  return {
    uid: allocUid(s),
    defId: def.id,
    spawnIndex,
    x: c.x,
    y: c.y,
    radius: def.radiusPx,
    hp: def.hp,
    maxHp: def.hp,
    alive: true,
    facingDeg: facingToPlayer(s, c.x, c.y),
    lastHitTick: -1,
    isBoss: false,
    ai: 'grace',
    stateStartTick: s.tick,
    retreatStartTick: null,
    lockedDirX: 1,
    lockedDirY: 0,
    lockedDirDeg: 0,
    lockedX: c.x,
    lockedY: c.y,
    chargeHits: 0,
  };
}

/** 보스 생성 (spawnIndex 0, boss.spawnPx) */
export function createBoss(s: SimState): BossState {
  const def = s.data.boss;
  const c = clampCircleToRoom(def.spawnPx[0], def.spawnPx[1], def.radiusPx, s.roomW, s.roomH);
  return {
    uid: allocUid(s),
    defId: def.id,
    spawnIndex: 0,
    x: c.x,
    y: c.y,
    radius: def.radiusPx,
    hp: def.hp,
    maxHp: def.hp,
    alive: true,
    facingDeg: facingToPlayer(s, c.x, c.y),
    lastHitTick: -1,
    isBoss: true,
    phase: 1,
    cycleIndex: 0,
    patternId: null,
    patternKind: null,
    patternPhase: 1,
    stage: 'grace',
    stageStartTick: s.tick,
    volleysFired: 0,
    blastIndex: 0,
    lockedDirX: 1,
    lockedDirY: 0,
    lockedDirDeg: 0,
    lockedX: c.x,
    lockedY: c.y,
    chargeHits: 0,
  };
}

export function refillResource(p: PlayerInternal, key: ResourceKey): void {
  if (key === 'hp') p.hp = p.maxHp;
  else if (key === 'shield') p.shield = p.maxShield;
  else p.mp = p.maxMp;
}

// ---------------------------------------------------------------------------
// 루팅
// ---------------------------------------------------------------------------

/** allowDuplicates = false 일 때만 현재 장착 무기/기본 무기를 제외. 정의 없는 id 는 항상 제외 */
function filterPool(s: SimState, pool: readonly WeightedId[]): WeightedId[] {
  const loot = s.data.dungeon.loot;
  const p = s.player;
  return pool.filter((w) => {
    if (!s.defs.weapons.has(w.id)) return false;
    if (loot.allowDuplicates) return true;
    return w.id !== p.starterWeaponId && w.id !== p.lootWeaponId;
  });
}

/** order 번째(0부터) 드롭을 바닥에 놓는다 — 자리는 lootSlots.floorItemSlotPx (부팅 검증이 같은 함수로 방 범위 안인지 확인한다) */
function dropFloorItem(s: SimState, weaponId: string, source: 'normal' | 'treasure', order: number): void {
  const [x, y] = floorItemSlotPx(s.data.dungeon.loot.defaultFloorPositionPx, order);
  const item: FloorItemState = { uid: allocUid(s), weaponId, x, y, source };
  s.floorItems.push(item);
  emit(s, { type: 'lootDropped', uid: item.uid, weaponId, x: item.x, y: item.y, source });
}

/** 보물 방: reward.treasure 적립 + treasureDropChance → treasurePool 가중 추첨 */
function openTreasure(s: SimState): void {
  s.shardsEarned += s.data.hub.economy.reward.treasure;
  const loot = s.data.dungeon.loot;
  if (!s.rng.chance(loot.treasureDropChance)) return;
  const pool = filterPool(s, loot.treasurePool);
  if (pool.length === 0) return;
  const pick = s.rng.pickWeighted(pool, (w) => w.weight);
  dropFloorItem(s, pick.id, 'treasure', 0);
}

/** 일반 방 정리 시: rollsPerRoom 회 normalDropChance → normalPool 가중 추첨 */
function rollNormalLoot(s: SimState): void {
  const loot = s.data.dungeon.loot;
  let order = 0;
  for (let r = 0; r < loot.rollsPerRoom; r++) {
    if (!s.rng.chance(loot.normalDropChance)) continue;
    const pool = filterPool(s, loot.normalPool);
    if (pool.length === 0) continue;
    const pick = s.rng.pickWeighted(pool, (w) => w.weight);
    dropFloorItem(s, pick.id, 'normal', order);
    order += 1;
  }
}

// ---------------------------------------------------------------------------
// 입장
// ---------------------------------------------------------------------------

/** resetEachCombat: 전투 방 입장 시 초기화 */
function applyCombatResets(s: SimState): void {
  const p = s.player;
  const run = s.rules.run;
  for (const key of run.resetEachCombat) {
    switch (key) {
      case 'attackCooldown':
        p.attackReadyTick = s.tick + msToTicksCeil(s.rules.attacks.firstAttackDelayMs, s.hz);
        break;
      case 'skillCooldown':
        p.skillReadyTick = s.tick;
        break;
      case 'facing':
        p.facingDeg = s.rules.initialFacingDeg;
        break;
      case 'invulnerability':
        p.invulnEndTick = s.tick + msToTicksCeil(run.enterCombatInvulnerableMs, s.hz);
        break;
      case 'shieldDelayClock':
        p.shieldClockStartTick = s.tick - msToTicksCeil(run.shieldDelayClockInitialMs, s.hz);
        p.shieldRegenCount = 0;
        break;
    }
  }
}

function spawnNormalEnemies(s: SimState, plan: RoomPlan): void {
  const d = s.data.dungeon;
  const slots = s.rng.shuffle(d.normalEnemySlotsPx); // slotOrder: shuffleWithoutReplacement
  plan.rosterIds.forEach((defId, i) => {
    const slot = slots.length > 0 ? (slots[i % slots.length] ?? d.spawnPx) : d.spawnPx;
    s.enemies.push(createEnemy(s, defId, slot[0], slot[1], i));
  });
}

/** 이전 방의 일시 상태를 모두 초기화 (투사체·swing·스킬·텔레그래프·대기 피격·바닥 아이템) */
function resetRoomTransients(s: SimState): void {
  const p = s.player;
  // discardFloorItemsOnRoomExit — returnAllowed = false 이므로 남겨 두어도 다시 주울 수 없어 항상 비운다
  s.floorItems.length = 0;
  if (!s.data.dungeon.loot.keepEquippedAcrossRooms) p.lootWeaponId = null;
  s.projectiles.length = 0;
  p.swing = null;
  if (p.skill !== null) {
    if (p.skill.type === 'dash') emit(s, { type: 'dashEnded', x: p.x, y: p.y, reason: 'canceled' });
    p.skill = null;
  }
  s.telegraphs.length = 0;
  s.pendingPlayerHits.length = 0;
  s.pendingEnemyDamage.length = 0;
  s.enemies.length = 0;
  s.boss = null;
}

/** index 번 방에 입장한다. viaDoorDir 가 있으면 이전 방의 문을 통해 나온 것 */
export function enterRoom(s: SimState, index: number, viaDoorDir: string | null): void {
  const plan = s.plan.rooms[index];
  if (plan === undefined) throw new Error(`[sim] 존재하지 않는 방 인덱스: ${index}`);
  const p = s.player;
  if (viaDoorDir !== null) emit(s, { type: 'doorUsed', fromRoomIndex: s.roomIndex, dir: viaDoorDir });
  resetRoomTransients(s);

  const d = s.data.dungeon;
  const isCombat = plan.isCombat;
  const lockExit = isCombat && d.lockExitUntilAllDead;
  s.roomIndex = index;
  s.room = {
    plan,
    phase: isCombat ? 'combat' : 'peaceful',
    enterTick: s.tick,
    exitOpen: plan.exit !== null && !lockExit,
    clearedTick: null,
  };

  const entry = plan.kind === 'boss' ? d.bossRoomPlayerPx : d.spawnPx;
  const c = clampCircleToRoom(entry[0], entry[1], p.radius, s.roomW, s.roomH);
  p.x = c.x;
  p.y = c.y;

  if (isCombat) applyCombatResets(s);
  if (plan.kind === 'boss') for (const key of s.rules.run.fullWhenEnteringBoss) refillResource(p, key);

  emit(s, { type: 'roomEntered', roomIndex: index, kind: plan.kind, name: plan.name });
  if (plan.kind === 'normal') spawnNormalEnemies(s, plan);
  else if (plan.kind === 'boss') s.boss = createBoss(s);
  else if (plan.kind === 'treasure') openTreasure(s);
  if (isCombat) emit(s, { type: 'combatStarted', roomIndex: index });
}

// ---------------------------------------------------------------------------
// 상호작용 (PRE a)
// ---------------------------------------------------------------------------

/** 사거리 내 가장 가까운 바닥 무기 (equipOnInteract, maxLootWeapons >= 1 일 때만) */
function nearestFloorItem(s: SimState): FloorItemState | null {
  const loot = s.data.dungeon.loot;
  if (!loot.equipOnInteract || loot.maxLootWeapons < 1) return null;
  const p = s.player;
  let best: FloorItemState | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const it of s.floorItems) {
    const dd = dist(p.x, p.y, it.x, it.y);
    if (dd <= loot.interactRangePx + SIM_EPS && dd < bestD) {
      best = it;
      bestD = dd;
    }
  }
  return best;
}

function doorInRange(s: SimState): RoomExitPlan | null {
  const exit = s.room.plan.exit;
  if (exit === null) return null;
  const p = s.player;
  return dist(p.x, p.y, exit.doorPx[0], exit.doorPx[1]) <= s.data.dungeon.doorInteractRangePx + SIM_EPS ? exit : null;
}

/** 바닥 무기 장착: 루팅 슬롯 교체 (replaceDestroysOld → 기존 루팅 무기 파괴) */
function equipFloorItem(s: SimState, item: FloorItemState): void {
  const p = s.player;
  const loot = s.data.dungeon.loot;
  const idx = s.floorItems.indexOf(item);
  if (idx >= 0) s.floorItems.splice(idx, 1);
  const replaced = p.lootWeaponId;
  p.lootWeaponId = item.weaponId;
  if (replaced !== null && !loot.replaceDestroysOld) {
    // 파괴하지 않는 설정이면 집은 자리에 내려놓는다
    s.floorItems.push({ uid: allocUid(s), weaponId: replaced, x: item.x, y: item.y, source: item.source });
  }
  emit(s, { type: 'lootEquipped', weaponId: item.weaponId, replacedWeaponId: replaced });
}

/**
 * 상호작용 키 처리: ① 바닥 무기 장착 ② 열린 문 → 다음 방 ③ 닫힌 문 → doorLocked.
 * 방 전환이 일어났으면 true (이번 step 은 즉시 종료).
 */
export function tryInteract(s: SimState): boolean {
  if (!s.input.interactPressed || !s.player.alive) return false;
  const item = nearestFloorItem(s);
  if (item !== null) {
    equipFloorItem(s, item);
    return false;
  }
  const exit = doorInRange(s);
  if (exit === null) return false;
  if (!s.room.exitOpen) {
    emit(s, { type: 'doorLocked', dir: exit.dir });
    return false;
  }
  const next = s.roomIndex + 1; // returnAllowed = false: 항상 다음 방으로만
  if (next >= s.plan.rooms.length) return false;
  enterRoom(s, next, exit.dir);
  return true;
}

/** 지금 상호작용 키를 누르면 일어날 일 (부작용 없음) */
export function getInteractionPrompt(s: SimState): InteractionPrompt | null {
  if (s.outcome !== null || !s.player.alive) return null;
  const item = nearestFloorItem(s);
  if (item !== null) return { kind: 'loot', floorUid: item.uid, weaponId: item.weaponId };
  const exit = doorInRange(s);
  if (exit !== null) return { kind: 'door', dir: exit.dir, open: s.room.exitOpen };
  return null;
}

// ---------------------------------------------------------------------------
// 방 정리 (checkClear)
// ---------------------------------------------------------------------------

function livingEnemyCount(s: SimState): number {
  let n = 0;
  for (const e of s.enemies) if (e.alive) n += 1;
  if (s.boss !== null && s.boss.alive) n += 1;
  return n;
}

/** clearRoomCancels 일괄 취소 */
function applyClearCancels(s: SimState): void {
  const p = s.player;
  for (const key of s.rules.run.clearRoomCancels) {
    switch (key) {
      case 'attacks':
        p.swing = null;
        break;
      case 'skills':
        if (p.skill !== null) {
          if (p.skill.type === 'dash') emit(s, { type: 'dashEnded', x: p.x, y: p.y, reason: 'canceled' });
          p.skill = null;
        }
        break;
      case 'projectiles':
        s.projectiles.length = 0;
        break;
      case 'telegraphs':
        s.telegraphs.length = 0;
        break;
      case 'scheduledEffects': {
        s.pendingPlayerHits.length = 0;
        s.pendingEnemyDamage.length = 0;
        const sk = p.skill;
        const def = s.character.skill;
        if (sk !== null && sk.type === 'targetPulse' && def.type === 'targetPulse') {
          sk.nextPulseIndex = def.pulseTimesMs.length; // 남은 펄스 예약 취소
        }
        break;
      }
    }
  }
}

/** checkClear 단계: 전투 중 && 살아 있는 적 0 && 보스 없음/사망 → 정리 */
export function checkClearPhase(s: SimState): void {
  if (s.room.phase !== 'combat') return;
  // killAllForClear: 모든 적 처치가 유일한 정리 조건이다
  if (livingEnemyCount(s) > 0) return;

  applyClearCancels(s);
  const room = s.room;
  room.phase = 'cleared';
  room.clearedTick = s.tick;
  if (room.plan.exit !== null) room.exitOpen = true; // lockExitUntilAllDead 해제
  s.roomsCleared += 1;

  const reward = s.data.hub.economy.reward;
  const isBossRoom = room.plan.kind === 'boss';
  const award = isBossRoom ? reward.bossClear : reward.normalClear;
  s.shardsEarned += award;

  const p = s.player;
  const mpBefore = p.mp;
  p.mp = Math.min(p.maxMp, p.mp + s.rules.run.mpOnCombatClear);
  emit(s, { type: 'roomCleared', roomIndex: s.roomIndex, kind: room.plan.kind, shardsAwarded: award, mpRestored: p.mp - mpBefore });

  if (room.plan.kind === 'normal') rollNormalLoot(s);
  if (isBossRoom) {
    const outcome = s.data.hub.dialoguePolicy.returnOutcomeByEvent.bossDefeated;
    s.outcome = outcome;
    emit(s, { type: 'runEnded', outcome });
  }
  s.clearedThisTick = true;
}
