/**
 * 바닥 무기 자리 — 한 방에 무기가 여러 개 떨어질 때 어디에 놓이는가.
 * 명세: IMPLEMENTATION_SPEC §2.10, §3.1
 *
 * 시뮬레이션(rooms.ts 의 dropFloorItem)과 부팅 검증(DataManager 의 checkFloorItemSlots)이 함께 쓰는 단일 출처다.
 * 검증은 이 함수로 계산한 자리가 방 범위 안인지 보므로, 검증을 통과한 데이터에서는 시뮬레이션이 놓는 자리도 방 범위 안이다.
 * 순수 모듈: import 는 타입뿐이고 최상위 부작용이 없다 (systems 가 가져다 써도 sim 의 다른 모듈을 끌어오지 않는다).
 */
import type { Px2 } from '../types/gameData';

/** 바닥 아이템이 여러 개 떨어질 때 x 간격(px) — 배치용 표시 상수 (명세 §2.10) */
export const FLOOR_ITEM_SPREAD_PX = 24;

/**
 * 기준 자리(dungeon.loot.defaultFloorPositionPx)에서 order 번째(0부터) 바닥 아이템이 놓이는 좌표.
 * 0번은 기준 자리 그대로이고, 순번이 하나 늘 때마다 +x 로 FLOOR_ITEM_SPREAD_PX 씩 옮긴다 (y 는 그대로).
 */
export function floorItemSlotPx(base: Readonly<Px2>, order: number): Px2 {
  return [base[0] + FLOOR_ITEM_SPREAD_PX * order, base[1]];
}
