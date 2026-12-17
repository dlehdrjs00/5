/**
 * 던전 계획 생성기 (dungeon.order / normalCountOptions / routeSteps / normalRosters).
 *
 * RNG 소비 순서(결정론 계약):
 *   1) 일반 방 수: rng.weightedIndex(normalCountWeights) 1회
 *   2) 보스 방을 제외한 각 방의 출구: 방 순서대로 rng.weightedIndex(routeSteps.weight) 1회씩 (stepSelection: independent)
 */
import type { Rng } from '../core/Rng';
import type { GameData, RoomKindKey } from '../types/gameData';
import type { DungeonPlan, RoomExitPlan, RoomPlan } from './simTypes';

interface RoomSlot {
  kind: RoomKindKey;
  normalIndex: number | null;
}

/** order 토큰을 방 슬롯 목록으로 전개한다 */
function expandOrder(data: GameData, normalCount: number): RoomSlot[] {
  const d = data.dungeon;
  // normalUntilTreasure = 일반 0..min(treasureAfterNormal, N)−1, remainingNormals = 나머지
  const untilTreasure = Math.min(Math.max(0, Math.floor(d.treasureAfterNormal)), normalCount);
  const slots: RoomSlot[] = [];
  for (const token of d.order) {
    switch (token) {
      case 'start':
        slots.push({ kind: 'start', normalIndex: null });
        break;
      case 'treasure':
        slots.push({ kind: 'treasure', normalIndex: null });
        break;
      case 'boss':
        slots.push({ kind: 'boss', normalIndex: null });
        break;
      case 'normalUntilTreasure':
        for (let i = 0; i < untilTreasure; i++) slots.push({ kind: 'normal', normalIndex: i });
        break;
      case 'remainingNormals':
        for (let i = untilTreasure; i < normalCount; i++) slots.push({ kind: 'normal', normalIndex: i });
        break;
      default: {
        // 타입상 도달 불가 — 데이터에 알 수 없는 토큰이 있으면 무시한다
        const unknownToken: never = token;
        void unknownToken;
      }
    }
  }
  return slots;
}

/** 일반 방 i 의 로스터 (rosterSelection: firstNInOrder → normalRosters[i % len]) */
function rosterFor(data: GameData, normalIndex: number): string[] {
  const rosters = data.dungeon.normalRosters;
  if (rosters.length === 0) return [];
  const roster = rosters[normalIndex % rosters.length] ?? [];
  return roster.slice();
}

export function planDungeon(data: GameData, rng: Rng, seed: number): DungeonPlan {
  const d = data.dungeon;
  const optionIndex = rng.weightedIndex(d.normalCountWeights);
  const rawCount = d.normalCountOptions[optionIndex] ?? d.normalCountOptions[0] ?? 0;
  const normalCount = Math.max(0, Math.floor(rawCount));

  const slots = expandOrder(data, normalCount);
  const routeWeights = d.routeSteps.map((r) => r.weight);

  const rooms: RoomPlan[] = [];
  slots.forEach((slot, index) => {
    let exit: RoomExitPlan | null = null;
    if (slot.kind !== 'boss' && d.routeSteps.length > 0) {
      const step = d.routeSteps[rng.weightedIndex(routeWeights)] ?? d.routeSteps[0];
      if (step) exit = { dir: step.dir, doorPx: [step.doorPx[0], step.doorPx[1]] };
    }
    rooms.push({
      index,
      kind: slot.kind,
      name: d.roomNames[slot.kind],
      normalIndex: slot.normalIndex,
      rosterIds: slot.kind === 'normal' && slot.normalIndex !== null ? rosterFor(data, slot.normalIndex) : [],
      exit,
      isCombat: slot.kind === 'normal' || slot.kind === 'boss',
    });
  });

  return { seed, normalCount, rooms };
}
