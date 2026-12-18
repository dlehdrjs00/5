/**
 * 렌더 연출 계산 — Phaser 에 의존하지 않는 순수 함수 (경계값은 vitest 로 고정한다).
 *
 * - 방 가장자리 배치: 월드 뷰포트가 방과 같은 크기(960×576 = 480×288 × zoom 2)라 방 밖은 화면 밖이다.
 *   적 HP 바·마스코트·상호작용 힌트처럼 꼭 보여야 하는 표시는 "안전 영역"(방 − 위쪽 벽 앞단) 안으로 들인다.
 * - 피격 플래시와 무적 깜박임의 우선순위 (플래시 > 깜박임 > 기본).
 * - 픽셀아트 표시 배율을 카메라 줌 기준 정수 캔버스 픽셀에 맞춘다.
 * 모두 화면 표시 전용 값이며 판정·수치(시뮬레이션)에는 쓰이지 않는다.
 */

/** 축 정렬 사각형 (월드 px, right/bottom 은 끝 좌표) */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Point {
  x: number;
  y: number;
}

/** 방의 네 벽 */
export type WallSide = 'top' | 'bottom' | 'left' | 'right';

/**
 * 스프라이트 세로 기준점 (프레임 높이 대비, 가로는 0.5) — 발이 몸 원의 아래쪽에 오도록 (연출 값).
 * EntityLayer 가 스프라이트에 쓰고, 힌트가 피할 플레이어 영역(spriteAvoidBox) 계산과 테스트가 같은 값을 본다.
 */
export const SPRITE_ORIGIN_Y = {
  sd: 0.75,
  enemy: 0.62,
  boss: 0.62,
} as const;

function clamp(v: number, lo: number, hi: number): number {
  // 영역이 대상보다 좁으면 가운데에 둔다
  if (lo > hi) return (lo + hi) / 2;
  return Math.min(hi, Math.max(lo, v));
}

/** 두 사각형이 넓이를 가지고 겹치는가 (변이 맞닿기만 하면 겹치지 않음) */
export function boxesOverlap(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** 두 사각형이 겹치는 넓이 */
export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** 사각형을 좌우 dx, 위아래 dy 만큼 안쪽으로 줄인다 (음수면 넓힌다) */
export function insetBox(area: Box, dx: number, dy: number): Box {
  return { left: area.left + dx, top: area.top + dy, right: area.right - dx, bottom: area.bottom - dy };
}

/**
 * 위쪽 벽 앞단 높이(px) — 테두리 타일(tile.rim) 윗부분 갓돌 줄무늬 높이와 맞춘 연출 값.
 * RoomLayer 가 위쪽 가장자리 타일의 이 높이만큼을 엔티티 앞에 다시 그려 위 벽에 붙은 머리를 가린다.
 */
export const WALL_FRONT_LIP_PX = 4;

/**
 * 방의 안전 영역 = 방 사각형에서 위쪽 벽 앞단(타일보다 높지 않게)을 뺀 영역.
 * HP 바·마스코트·상호작용 힌트를 온전히 보이게 들여놓는 기준이다.
 */
export function roomSafeArea(roomW: number, roomH: number, tilePx: number): Box {
  return { left: 0, top: Math.min(WALL_FRONT_LIP_PX, tilePx), right: roomW, bottom: roomH };
}

/** 위치에서 가장 가까운 벽 (같으면 위 → 아래 → 왼쪽 → 오른쪽 순) */
export function nearestWall(x: number, y: number, roomW: number, roomH: number): WallSide {
  const d: Array<[WallSide, number]> = [
    ['top', y],
    ['bottom', roomH - y],
    ['left', x],
    ['right', roomW - x],
  ];
  let best = d[0];
  for (const entry of d) if (entry[1] < best[1]) best = entry;
  return best[0];
}

// ---------------------------------------------------------------------------
// 적 HP 바
// ---------------------------------------------------------------------------

/** 적 HP 바 규격 (연출 값) */
export const ENEMY_HP_BAR = {
  /** 최소 폭 (몸 지름이 더 작아도 이 폭) */
  minWidthPx: 12,
  /** 막대 높이 / 테두리 두께 — 테두리까지 포함한 높이 = barPx + framePx × 2 */
  barPx: 2,
  framePx: 1,
  /** 몸 원 위쪽 끝 → 막대 윗변 */
  gapAbovePx: 12,
  /** 위가 막혔을 때: 몸 원 아래쪽 끝 → 막대 윗변 */
  gapBelowPx: 5,
} as const;

export interface HpBarPlacement {
  /** 막대 왼쪽 위 (테두리 제외) */
  x: number;
  y: number;
  width: number;
  /** 위 공간이 모자라 몸 아래에 놓였는가 */
  below: boolean;
}

/**
 * 적 HP 바 위치. 기본은 머리 위이고, 테두리가 안전 영역 위로 나가면 몸 아래로 옮긴다.
 * 좌우·아래도 안전 영역 안으로 들여 항상 보이게 한다.
 */
export function placeEnemyHpBar(cx: number, cy: number, radius: number, safe: Box): HpBarPlacement {
  const { minWidthPx, barPx, framePx, gapAbovePx, gapBelowPx } = ENEMY_HP_BAR;
  const width = Math.max(minWidthPx, Math.round(radius * 2));
  const x = Math.round(clamp(cx - width / 2, safe.left + framePx, safe.right - framePx - width));
  let y = Math.round(cy - radius - gapAbovePx);
  let below = false;
  if (y - framePx < safe.top) {
    below = true;
    y = Math.round(cy + radius + gapBelowPx);
  }
  y = Math.round(clamp(y, safe.top + framePx, safe.bottom - framePx - barPx));
  return { x, y, width, below };
}

// ---------------------------------------------------------------------------
// 마스코트
// ---------------------------------------------------------------------------

/** 마스코트 목표점 보정 (연출 값) */
export const MASCOT_PLACEMENT = {
  /** 벽에 밀려 위아래로 들어올 때 주인 머리를 가리지 않도록 옆으로 비키는 최대 거리 */
  sidestepPx: 14,
  /** 둥실 흔들림 폭 (위아래 ±) — MascotFollower 가 쓰고, 목표점 영역도 이만큼 안쪽으로 잡는다 */
  bobPx: 2,
} as const;

/**
 * 마스코트 "중심"이 있어도 되는 영역: 보여야 하는 영역(area)에서 스프라이트 반폭, 반높이 + 위아래 흔들림 폭만큼 안쪽.
 */
export function mascotCenterBounds(area: Box, spriteW: number, spriteH: number, bobPx: number): Box {
  return insetBox(area, spriteW / 2, spriteH / 2 + bobPx);
}

/**
 * 마스코트 목표점 = 주인 중심 + offset (주인이 왼쪽을 보면 x 오프셋 반전).
 * bounds(마스코트 "중심"이 있어도 되는 영역 — 스프라이트 반폭·흔들림만큼 안쪽)가 주어지면
 *  - 좌우로 넘치면 반대쪽 오프셋을 먼저 쓰고, 그래도 넘치면 안으로 들인다.
 *  - 위아래로 넘쳐 안으로 밀린 만큼(최대 sidestepPx) 주인 옆으로 비켜 머리와 겹치지 않게 한다.
 * bounds 가 null 이면(허브) 오프셋 그대로다.
 */
export function mascotTarget(
  ownerX: number,
  ownerY: number,
  offsetX: number,
  offsetY: number,
  facingLeft: boolean,
  bounds: Box | null,
): Point {
  const ox = facingLeft ? -offsetX : offsetX;
  let x = ownerX + ox;
  let y = ownerY + offsetY;
  if (bounds === null) return { x, y };
  if (x < bounds.left || x > bounds.right) {
    const mirrored = ownerX - ox;
    if (mirrored >= bounds.left && mirrored <= bounds.right) x = mirrored;
  }
  const clampedY = clamp(y, bounds.top, bounds.bottom);
  const pushed = Math.abs(clampedY - y);
  y = clampedY;
  if (pushed > 0) {
    const need = Math.min(MASCOT_PLACEMENT.sidestepPx, pushed);
    const dx = x - ownerX;
    if (Math.abs(dx) < need) {
      // 오프셋 쪽으로 비키고, 오프셋이 없으면 주인 등 뒤로. 그쪽이 벽이면 반대쪽
      let dir = dx !== 0 ? Math.sign(dx) : facingLeft ? 1 : -1;
      const tx = ownerX + dir * need;
      if (tx < bounds.left || tx > bounds.right) dir = -dir;
      x = ownerX + dir * need;
    }
  }
  return { x: clamp(x, bounds.left, bounds.right), y };
}

// ---------------------------------------------------------------------------
// 상호작용 키 힌트
// ---------------------------------------------------------------------------

/** 상호작용 힌트 배치 (연출 값) */
export const INTERACT_HINT_PLACEMENT = {
  /** 문틀·아이템·머리와 힌트 사이 간격 */
  gapPx: 2,
  /** 힌트 위아래 흔들림 최대 폭 — 겹침 판정과 안전 영역 계산에 여유로 더한다 */
  bobPx: 2,
  /** 바닥 아이템 힌트: 아이템 중심 → 힌트 아랫변 */
  lootLiftPx: 10,
  /** 힌트가 피할 플레이어 영역: SD 프레임 좌우의 투명 여백 (프레임 폭의 1/4 을 넘지 않는다) */
  avoidInsetXPx: 4,
} as const;

/**
 * 힌트가 피할 플레이어 영역 = 스프라이트 표시 사각형(origin 반영)에서 좌우 투명 여백을 뺀 사각형.
 * (x, y) 는 스프라이트 위치, (width, height) 는 표시 크기, (originX, originY) 는 0~1 기준점이다.
 */
export function spriteAvoidBox(x: number, y: number, width: number, height: number, originX: number, originY: number): Box {
  const left = x - originX * width;
  const top = y - originY * height;
  const inset = Math.min(INTERACT_HINT_PLACEMENT.avoidInsetXPx, width / 4);
  return { left: left + inset, top, right: left + width - inset, bottom: top + height };
}

/**
 * 힌트 후보 자리 이름 — 후보 순서나 좌표가 프레임마다 바뀌어도(플레이어 위치에 따른 정렬, 아이템 둥실거림)
 * 같은 자리를 알아보게 한다. chooseHintAnchor 의 previous 로 넘겨 자리를 유지한다.
 */
export type HintSlot =
  | 'door-left'
  | 'door-right'
  | 'door-above'
  | 'door-below'
  | 'loot-above'
  | 'loot-left'
  | 'loot-right'
  | 'head';

/** 힌트 후보 앵커 (힌트 상자의 아래쪽 가운데 = origin (0.5, 1)) */
export interface HintCandidate extends Point {
  slot: HintSlot;
}

/**
 * 문 힌트 후보 앵커.
 * 문틀 바깥 양옆, 벽을 따라: 위/아래 벽 문이면 왼쪽·오른쪽, 왼쪽/오른쪽 벽 문이면 위·아래.
 * avoid(플레이어 위치)에서 먼 쪽을 먼저 둔다.
 */
export function doorHintCandidates(
  door: Point,
  doorHalfPx: number,
  wall: WallSide,
  hintW: number,
  hintH: number,
  avoid: Point,
): HintCandidate[] {
  const gap = INTERACT_HINT_PLACEMENT.gapPx;
  let pair: [HintCandidate, HintCandidate];
  if (wall === 'top' || wall === 'bottom') {
    const dx = doorHalfPx + gap + hintW / 2;
    const y = door.y + hintH / 2;
    pair = [
      { slot: 'door-left', x: door.x - dx, y },
      { slot: 'door-right', x: door.x + dx, y },
    ];
  } else {
    pair = [
      { slot: 'door-above', x: door.x, y: door.y - doorHalfPx - gap },
      { slot: 'door-below', x: door.x, y: door.y + doorHalfPx + gap + hintH },
    ];
  }
  const dist = (p: Point): number => Math.hypot(p.x - avoid.x, p.y - hintH / 2 - avoid.y);
  return dist(pair[1]) > dist(pair[0]) ? [pair[1], pair[0]] : pair;
}

/** 바닥 아이템 힌트 후보: 아이템 위(기존 자리) → 왼쪽 → 오른쪽 */
export function lootHintCandidates(item: Point, itemHalfPx: number, hintW: number, hintH: number): HintCandidate[] {
  const { gapPx, lootLiftPx } = INTERACT_HINT_PLACEMENT;
  const side = itemHalfPx + gapPx + hintW / 2;
  const y = item.y + hintH / 2;
  return [
    { slot: 'loot-above', x: item.x, y: item.y - lootLiftPx },
    { slot: 'loot-left', x: item.x - side, y },
    { slot: 'loot-right', x: item.x + side, y },
  ];
}

/** 플레이어 머리 위 후보 (spriteTop = 스프라이트 윗변 y) — 다른 후보가 모두 플레이어와 겹칠 때 쓰는 마지막 자리 */
export function headHintCandidate(playerX: number, spriteTop: number): HintCandidate {
  return { slot: 'head', x: playerX, y: spriteTop - INTERACT_HINT_PLACEMENT.gapPx };
}

export interface HintChoice extends Point {
  /** 고른 후보 번호 (candidates 안) */
  index: number;
  /** 고른 자리 이름 — 다음 프레임에 previous 로 넘겨 자리를 유지한다 */
  slot: HintSlot;
}

/**
 * 후보 가운데 플레이어(avoid)와 겹치지 않는 자리를 고른다. 각 후보는 흔들림까지 안전 영역 안으로 들인다.
 * 직전 자리(previous)가 여전히 겹치지 않으면 그대로 둔다 — 문 후보는 플레이어에서 먼 쪽부터 정렬되므로 번호가 아니라
 * 자리 이름으로 비교해야 문 한가운데를 지날 때 좌우로 뒤집히지 않는다.
 * 그 밖에는 순서대로 처음 겹치지 않는 자리, 모두 겹치면 겹침이 가장 작은 자리.
 */
export function chooseHintAnchor(
  candidates: readonly HintCandidate[],
  hintW: number,
  hintH: number,
  avoid: Box | null,
  safe: Box,
  previous: HintSlot | null,
): HintChoice | null {
  if (candidates.length === 0) return null;
  const bob = INTERACT_HINT_PLACEMENT.bobPx;
  const placed = candidates.map((c) => {
    const x = clamp(c.x, safe.left + hintW / 2, safe.right - hintW / 2);
    const y = clamp(c.y, safe.top + hintH + bob, safe.bottom - bob);
    const box: Box = { left: x - hintW / 2, top: y - hintH - bob, right: x + hintW / 2, bottom: y + bob };
    return { slot: c.slot, x, y, area: avoid === null ? 0 : overlapArea(box, avoid) };
  });
  const pick = (index: number): HintChoice => ({ index, slot: placed[index].slot, x: placed[index].x, y: placed[index].y });
  if (previous !== null) {
    const kept = placed.findIndex((p) => p.slot === previous && p.area === 0);
    if (kept >= 0) return pick(kept);
  }
  let best = 0;
  for (let i = 0; i < placed.length; i++) {
    if (placed[i].area === 0) return pick(i);
    if (placed[i].area < placed[best].area) best = i;
  }
  return pick(best);
}

// ---------------------------------------------------------------------------
// 플레이어 피격 플래시 / 무적 깜박임
// ---------------------------------------------------------------------------

/** 무적 깜박임 (연출 값) */
export const PLAYER_BLINK = {
  /** 반 주기(ms): 보임 ↔ 흐림 */
  periodMs: 70,
  /** 흐린 칸의 알파 */
  dimAlpha: 0.35,
} as const;

export interface PlayerFlashState {
  /** 붉은 피격 플래시(tintFill) 중인가 */
  hurtFlash: boolean;
  alpha: number;
}

/**
 * 우선순위: 피격 플래시 > 무적 깜박임 > 기본.
 * 플래시 동안은 알파 1 로 고정하고, 깜박임 위상은 플래시가 끝난 시각부터 센다(끝난 직후 첫 칸은 항상 보임).
 * 대시 중에는 잔상이 있으므로 깜박이지 않는다.
 */
export function playerFlashState(timeMs: number, hurtUntilMs: number, invulnerable: boolean, dashing: boolean): PlayerFlashState {
  const hurtFlash = timeMs < hurtUntilMs;
  if (hurtFlash || !invulnerable || dashing) return { hurtFlash, alpha: 1 };
  const since = timeMs - Math.max(0, hurtUntilMs);
  const dim = Math.floor(since / PLAYER_BLINK.periodMs) % 2 === 1;
  return { hurtFlash, alpha: dim ? PLAYER_BLINK.dimAlpha : 1 };
}

// ---------------------------------------------------------------------------
// 픽셀아트 표시 배율
// ---------------------------------------------------------------------------

/**
 * 한 변 texturePx 인 텍스처를 크기 desiredPx(월드 px)에 가깝게 그릴 배율.
 * 텍셀 하나가 캔버스에서 정수 픽셀(zoom 2 → 배율 0.5 단위)이 되도록 반올림하고, 최소는 텍셀 = 캔버스 1px.
 * (캔버스 → 화면은 Scale.FIT 이라 1280×720 과 그 정수배 창에서만 화면 픽셀까지 정수배다)
 */
export function snapPixelScale(desiredPx: number, texturePx: number, zoom: number): number {
  if (!(texturePx > 0) || !(zoom > 0) || !(desiredPx > 0)) return 1;
  const canvasPxPerTexel = Math.max(1, Math.round((desiredPx / texturePx) * zoom));
  return canvasPxPerTexel / zoom;
}
