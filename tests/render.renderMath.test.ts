/**
 * 렌더 연출 계산(renderMath) 회귀 테스트 — 방 가장자리 배치(R5-02), 문 힌트 자리(R5-06),
 * 피격 플래시 > 무적 깜박임(R5-07), 정수 캔버스 픽셀 배율(R5-08).
 * 방 크기·타일·몸 반지름·마스코트 오프셋·문 위치·무적 시간은 모두 JSON 에서 읽는다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { computeLayout } from '../src/config/layout';
import { commonTextureSize } from '../src/systems/AssetManifest';
import { SpriteFrames, TextureKeys } from '../src/systems/textureKeys';
import {
  ENEMY_HP_BAR,
  INTERACT_HINT_PLACEMENT,
  MASCOT_PLACEMENT,
  PLAYER_BLINK,
  SPRITE_ORIGIN_Y,
  WALL_FRONT_LIP_PX,
  chooseHintAnchor,
  doorHintCandidates,
  headHintCandidate,
  lootHintCandidates,
  mascotCenterBounds,
  mascotTarget,
  nearestWall,
  overlapArea,
  placeEnemyHpBar,
  playerFlashState,
  roomSafeArea,
  snapPixelScale,
  spriteAvoidBox,
  type Box,
  type HintCandidate,
  type HpBarPlacement,
  type Point,
} from '../src/render/renderMath';

const data = raw as unknown as GameData;
const rules = data.meta.rules;
const [ROOM_W, ROOM_H] = rules.roomSizePx;
const TILE = rules.tilePx;
const SAFE = roomSafeArea(ROOM_W, ROOM_H, TILE);
const [SD_W, SD_H] = data.meta.art.sdFramePx;
const PLAYER_R = rules.playerRadiusPx;
const LAYOUT = computeLayout(rules);
const ZOOM = LAYOUT.world.zoom;

/** a 가 area 안에 완전히 들어가는가 (변이 맞닿는 것은 안) */
function inside(a: Box, area: Box): boolean {
  return a.left >= area.left && a.top >= area.top && a.right <= area.right && a.bottom <= area.bottom;
}

/** [from, to] 를 step 간격으로 (끝 포함) */
function range(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let v = from; v <= to + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

describe('방 안전 영역 (R5-02)', () => {
  it('월드 뷰포트 = 방 × 줌이라 방 밖은 화면 밖이다', () => {
    expect(LAYOUT.world.width).toBe(ROOM_W * ZOOM);
    expect(LAYOUT.world.height).toBe(ROOM_H * ZOOM);
  });

  it('방 사각형에서 위쪽 벽 앞단(타일보다 높지 않게)만 뺀다', () => {
    expect(SAFE).toEqual({ left: 0, top: Math.min(WALL_FRONT_LIP_PX, TILE), right: ROOM_W, bottom: ROOM_H });
    expect(SAFE.top).toBeGreaterThan(0);
    expect(roomSafeArea(100, 60, 2).top).toBe(2);
  });
});

describe('적 HP 바 배치 (R5-02)', () => {
  const { minWidthPx, barPx, framePx, gapAbovePx } = ENEMY_HP_BAR;
  const bodies = [
    ...data.enemies.map((e) => ({ id: e.id, r: e.radiusPx })),
    { id: data.boss.id, r: data.boss.radiusPx },
  ];
  const frameBox = (p: HpBarPlacement): Box => ({
    left: p.x - framePx,
    top: p.y - framePx,
    right: p.x + p.width + framePx,
    bottom: p.y + barPx + framePx,
  });

  it('방 가운데에서는 예전처럼 머리 위', () => {
    for (const { r } of bodies) {
      const cx = ROOM_W / 2;
      const cy = ROOM_H / 2;
      const p = placeEnemyHpBar(cx, cy, r, SAFE);
      const width = Math.max(minWidthPx, Math.round(r * 2));
      expect(p).toEqual({ x: Math.round(cx - width / 2), y: Math.round(cy - r - gapAbovePx), width, below: false });
    }
  });

  it('몸이 방 안에 있는 모든 자리에서 테두리까지 안전 영역 안이고 몸 원과 세로로 겹치지 않는다', () => {
    const failures: string[] = [];
    for (const { id, r } of bodies) {
      const xs = [...range(r, r + 20, 1), ROOM_W / 2, ...range(ROOM_W - r - 20, ROOM_W - r, 1)];
      const ys = range(r, ROOM_H - r, 0.5);
      for (const cx of xs) {
        for (const cy of ys) {
          const p = placeEnemyHpBar(cx, cy, r, SAFE);
          const box = frameBox(p);
          const clearOfBody = box.bottom <= cy - r || box.top >= cy + r;
          if (!inside(box, SAFE) || !clearOfBody) failures.push(`${id} (${cx}, ${cy})`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('위쪽 벽에 붙으면 몸 아래로 옮기고, 위 공간이 생기는 경계부터 다시 머리 위', () => {
    for (const { r } of bodies) {
      const atWall = placeEnemyHpBar(ROOM_W / 2, r, r, SAFE);
      expect(atWall.below).toBe(true);
      // 예전 위치(머리 위 고정)는 이 자리에서 화면(방) 밖이었다
      expect(Math.round(r - r - gapAbovePx) - framePx).toBeLessThan(SAFE.top);
      const firstAbove = SAFE.top + framePx + gapAbovePx + r;
      expect(placeEnemyHpBar(ROOM_W / 2, firstAbove, r, SAFE).below).toBe(false);
      expect(placeEnemyHpBar(ROOM_W / 2, firstAbove - 1, r, SAFE).below).toBe(true);
    }
  });
});

describe('마스코트 목표점 (R5-02)', () => {
  const mascotW = Math.round(SD_W * SpriteFrames.mascot.scaleOfSd);
  const mascotH = Math.round(SD_H * SpriteFrames.mascot.scaleOfSd);
  const bob = MASCOT_PLACEMENT.bobPx;
  const bounds = mascotCenterBounds(SAFE, mascotW, mascotH, bob);
  const spriteBox = (t: Point): Box => ({
    left: t.x - mascotW / 2,
    top: t.y - mascotH / 2 - bob,
    right: t.x + mascotW / 2,
    bottom: t.y + mascotH / 2 + bob,
  });

  it('중심 영역 = 안전 영역 − (반폭, 반높이 + 흔들림)', () => {
    expect(bounds).toEqual({
      left: SAFE.left + mascotW / 2,
      top: SAFE.top + mascotH / 2 + bob,
      right: SAFE.right - mascotW / 2,
      bottom: SAFE.bottom - mascotH / 2 - bob,
    });
  });

  it('허브(영역 없음)에서는 데이터 오프셋 그대로, 왼쪽을 보면 x 만 반전', () => {
    for (const c of data.characters) {
      const [ox, oy] = c.mascot.offsetPx;
      expect(mascotTarget(100, 100, ox, oy, false, null)).toEqual({ x: 100 + ox, y: 100 + oy });
      expect(mascotTarget(100, 100, ox, oy, true, null)).toEqual({ x: 100 - ox, y: 100 + oy });
    }
  });

  it('방 가운데에서는 던전에서도 데이터 오프셋 그대로', () => {
    for (const c of data.characters) {
      const [ox, oy] = c.mascot.offsetPx;
      expect(mascotTarget(ROOM_W / 2, ROOM_H / 2, ox, oy, false, bounds)).toEqual({ x: ROOM_W / 2 + ox, y: ROOM_H / 2 + oy });
    }
  });

  it('주인 몸이 방 안 어디에 있든(벽·모서리, 양방향) 스프라이트와 흔들림까지 안전 영역 안', () => {
    const failures: string[] = [];
    for (const c of data.characters) {
      const [ox, oy] = c.mascot.offsetPx;
      for (const x of range(PLAYER_R, ROOM_W - PLAYER_R, 2)) {
        for (const y of range(PLAYER_R, ROOM_H - PLAYER_R, 2)) {
          for (const facingLeft of [false, true]) {
            const t = mascotTarget(x, y, ox, oy, facingLeft, bounds);
            if (!inside(spriteBox(t), SAFE)) failures.push(`${c.id} (${x}, ${y}) ${facingLeft ? 'L' : 'R'}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('위쪽 벽에서 아래로 밀리면 주인 머리에서 옆으로 비킨다', () => {
    for (const c of data.characters) {
      const [ox, oy] = c.mascot.offsetPx;
      for (const facingLeft of [false, true]) {
        const ownerX = ROOM_W / 2;
        const t = mascotTarget(ownerX, PLAYER_R, ox, oy, facingLeft, bounds);
        const pushed = t.y - (PLAYER_R + oy);
        expect(pushed).toBeGreaterThan(0);
        expect(Math.abs(t.x - ownerX)).toBeGreaterThanOrEqual(Math.min(MASCOT_PLACEMENT.sidestepPx, pushed));
      }
    }
  });

  it('옆벽 쪽 오프셋이 벽 밖이면 반대쪽 오프셋을 쓴다', () => {
    for (const c of data.characters) {
      const [ox, oy] = c.mascot.offsetPx;
      if (ox === 0) continue;
      // 오프셋이 왼쪽(-x)을 향하는 방향으로 왼쪽 벽에 붙는다
      const facingLeft = ox > 0;
      const t = mascotTarget(PLAYER_R, ROOM_H / 2, ox, oy, facingLeft, bounds);
      expect(t).toEqual({ x: PLAYER_R + Math.abs(ox), y: ROOM_H / 2 + oy });
    }
  });
});

describe('상호작용 힌트 자리 (R5-06)', () => {
  const doorTexture = commonTextureSize(data, TextureKeys.doorClosed);
  const doorHalf = doorTexture === null ? 0 : Math.max(doorTexture[0], doorTexture[1]) / 2;
  const interactRange = data.dungeon.doorInteractRangePx;
  const bob = INTERACT_HINT_PLACEMENT.bobPx;
  /** 상호작용 키 글자(6px 글꼴 + 여백)와 더 긴 키 이름까지 */
  const HINT_SIZES: ReadonlyArray<readonly [number, number]> = [
    [8, 10],
    [8, 12],
    [14, 10],
  ];
  const playerAvoid = (x: number, y: number): Box => spriteAvoidBox(x, y, SD_W, SD_H, 0.5, SPRITE_ORIGIN_Y.sd);
  const hintBox = (p: Point, w: number, h: number): Box => ({ left: p.x - w / 2, top: p.y - h - bob, right: p.x + w / 2, bottom: p.y + bob });

  it('피할 영역 = SD 표시 사각형(기준점 반영)에서 좌우 투명 여백만 뺀 것', () => {
    const box = spriteAvoidBox(100, 80, SD_W, SD_H, 0.5, SPRITE_ORIGIN_Y.sd);
    const inset = Math.min(INTERACT_HINT_PLACEMENT.avoidInsetXPx, SD_W / 4);
    expect(box).toEqual({
      left: 100 - SD_W / 2 + inset,
      top: 80 - SD_H * SPRITE_ORIGIN_Y.sd,
      right: 100 + SD_W / 2 - inset,
      bottom: 80 + SD_H * (1 - SPRITE_ORIGIN_Y.sd),
    });
  });

  it('데이터의 모든 출구 문 근처(상호작용 거리 안) 어디서든 힌트가 플레이어와 문틀을 가리지 않고 방 안에 있다', () => {
    expect(data.dungeon.routeSteps.length).toBeGreaterThan(0);
    const failures: string[] = [];
    for (const step of data.dungeon.routeSteps) {
      const door: Point = { x: step.doorPx[0], y: step.doorPx[1] };
      const doorBox: Box = { left: door.x - doorHalf, top: door.y - doorHalf, right: door.x + doorHalf, bottom: door.y + doorHalf };
      const wall = nearestWall(door.x, door.y, ROOM_W, ROOM_H);
      for (const [w, h] of HINT_SIZES) {
        for (let px = Math.ceil(door.x - interactRange); px <= door.x + interactRange; px++) {
          for (let py = Math.ceil(door.y - interactRange); py <= door.y + interactRange; py++) {
            if (Math.hypot(px - door.x, py - door.y) > interactRange) continue;
            if (px < PLAYER_R || px > ROOM_W - PLAYER_R || py < PLAYER_R || py > ROOM_H - PLAYER_R) continue;
            const avoid = playerAvoid(px, py);
            const candidates = doorHintCandidates(door, doorHalf, wall, w, h, { x: px, y: py });
            candidates.push(headHintCandidate(px, avoid.top));
            const choice = chooseHintAnchor(candidates, w, h, avoid, SAFE, null);
            const box = choice === null ? null : hintBox(choice, w, h);
            const bad =
              choice === null ||
              box === null ||
              overlapArea(box, avoid) > 0 ||
              !inside(box, SAFE) ||
              (choice.slot !== 'head' && overlapArea(box, doorBox) > 0);
            if (bad) failures.push(`${step.dir} ${w}x${h} (${px}, ${py}) → ${choice === null ? 'null' : choice.slot}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('문 힌트는 문틀 양옆에 놓고 플레이어에서 먼 쪽을 먼저 고른다', () => {
    for (const step of data.dungeon.routeSteps) {
      const door: Point = { x: step.doorPx[0], y: step.doorPx[1] };
      const wall = nearestWall(door.x, door.y, ROOM_W, ROOM_H);
      const alongX = wall === 'top' || wall === 'bottom';
      // 플레이어가 문 한쪽(-쪽)에 있으면 +쪽 후보가 먼저
      const player: Point = alongX ? { x: door.x - 10, y: door.y } : { x: door.x, y: door.y - 10 };
      const [first, second] = doorHintCandidates(door, doorHalf, wall, 8, 10, player);
      expect(first.slot).toBe(alongX ? 'door-right' : 'door-below');
      expect(second.slot).toBe(alongX ? 'door-left' : 'door-above');
    }
  });

  it('직전 자리가 계속 비어 있으면 후보 순서가 바뀌어도(문 가운데를 지나도) 그 자리를 유지한다', () => {
    const north = data.dungeon.routeSteps.find((s) => nearestWall(s.doorPx[0], s.doorPx[1], ROOM_W, ROOM_H) === 'top');
    expect(north).toBeDefined();
    if (north === undefined) return;
    const door: Point = { x: north.doorPx[0], y: north.doorPx[1] };
    const [w, h] = HINT_SIZES[0];
    // 문 바로 아래에서 왼쪽 → 오른쪽으로 지나간다. 처음 고른 자리(왼쪽에 서 있으니 오른쪽)를 끝까지 유지해야 한다
    const py = door.y + interactRange - 2;
    let previous: HintCandidate['slot'] | null = null;
    const slots: string[] = [];
    for (let px = door.x - 6; px <= door.x + 6; px++) {
      const avoid = playerAvoid(px, py);
      const candidates = doorHintCandidates(door, doorHalf, 'top', w, h, { x: px, y: py });
      candidates.push(headHintCandidate(px, avoid.top));
      const choice = chooseHintAnchor(candidates, w, h, avoid, SAFE, previous);
      expect(choice).not.toBeNull();
      if (choice === null) return;
      expect(overlapArea(hintBox(choice, w, h), avoid)).toBe(0);
      previous = choice.slot;
      slots.push(choice.slot);
    }
    expect(new Set(slots)).toEqual(new Set(['door-right']));
  });

  it('직전 자리가 플레이어와 겹치게 되면 다른 자리로 옮긴다', () => {
    const item: Point = { x: 200, y: 150 };
    const [w, h] = HINT_SIZES[0];
    const candidates = lootHintCandidates(item, 8, w, h);
    // 아이템 오른쪽 위에 서면 위·오른쪽 자리는 막히고 왼쪽이 빈 자리
    const avoid = playerAvoid(item.x + 8, item.y - 6);
    const choice = chooseHintAnchor(candidates, w, h, avoid, SAFE, 'loot-above');
    expect(choice?.slot).toBe('loot-left');
    expect(choice === null ? 1 : overlapArea(hintBox(choice, w, h), avoid)).toBe(0);
  });

  it('모든 자리가 겹치면 겹침이 가장 작은 자리 (같으면 앞의 것)', () => {
    const candidates: HintCandidate[] = [
      { slot: 'loot-left', x: 100, y: 100 },
      { slot: 'loot-right', x: 200, y: 100 },
    ];
    // 왼쪽 후보(폭 8)는 다 덮이고 오른쪽 후보는 6px 만 덮인다
    const partly: Box = { left: 0, top: 0, right: 202, bottom: ROOM_H };
    expect(chooseHintAnchor(candidates, 8, 10, partly, SAFE, null)?.slot).toBe('loot-right');
    const whole: Box = { left: 0, top: 0, right: ROOM_W, bottom: ROOM_H };
    expect(chooseHintAnchor(candidates, 8, 10, whole, SAFE, null)?.slot).toBe('loot-left');
    expect(chooseHintAnchor([], 8, 10, whole, SAFE, null)).toBeNull();
  });
});

describe('플레이어 피격 플래시 > 무적 깜박임 (R5-07)', () => {
  const invulnMs = rules.damage.hitInvulnerableMs;
  /** 한 칸(보임 또는 흐림 한 구간)의 길이와 흐린 칸의 알파 */
  const { periodMs, dimAlpha } = PLAYER_BLINK;
  /** 깜박임 한 주기 = 보임 한 칸 + 흐림 한 칸 */
  const cycleMs = periodMs * 2;
  /** 플래시 길이는 연출 값이라 임의로 두되, 데이터의 피격 무적보다 짧아야 깜박임이 보인다 */
  const flashMs = 120;
  /**
   * 플래시가 끝나는 시각은 깜박임 주기의 배수에서 반 칸 어긋나게 둔다.
   * 주기의 배수이면 위상을 0 ms 부터 세어도 결과가 같아서 "위상은 플래시가 끝난 시각부터" 를 확인하지 못한다.
   */
  const hurtUntil = cycleMs * 8 + periodMs / 2;
  const hitAt = hurtUntil - flashMs;

  it('플래시 동안은 무적이어도 알파 1 (깜박임이 플래시를 가리지 않는다)', () => {
    expect(flashMs).toBeLessThan(invulnMs);
    for (let t = hitAt; t < hurtUntil; t++) {
      expect(playerFlashState(t, hurtUntil, true, false)).toEqual({ hurtFlash: true, alpha: 1 });
    }
  });

  it('플래시가 끝난 직후 첫 칸은 보이고, 그 뒤 주기마다 흐림/보임이 번갈아 온다', () => {
    // 위상 원점을 구분할 수 있는 시각이어야 아래 단언이 의미가 있다
    expect(hurtUntil % cycleMs).not.toBe(0);
    expect(playerFlashState(hurtUntil, hurtUntil, true, false)).toEqual({ hurtFlash: false, alpha: 1 });
    expect(playerFlashState(hurtUntil + periodMs - 1, hurtUntil, true, false).alpha).toBe(1);
    expect(playerFlashState(hurtUntil + periodMs, hurtUntil, true, false).alpha).toBe(dimAlpha);
    expect(playerFlashState(hurtUntil + periodMs * 2, hurtUntil, true, false).alpha).toBe(1);
    // 데이터의 피격 무적 안에 흐린 칸이 적어도 한 번 있다
    let dimSeen = false;
    for (let t = hurtUntil; t < hitAt + invulnMs; t++) {
      if (playerFlashState(t, hurtUntil, true, false).alpha === dimAlpha) dimSeen = true;
    }
    expect(dimSeen).toBe(true);
  });

  it('깜박임 위상의 원점은 플래시가 끝난 시각이다 (끝난 시각만 한 칸 다르면 같은 시각의 보임/흐림이 뒤바뀐다)', () => {
    const laterUntil = hurtUntil + periodMs;
    for (let t = laterUntil; t < laterUntil + cycleMs * 3; t++) {
      const alphas = new Set([playerFlashState(t, hurtUntil, true, false).alpha, playerFlashState(t, laterUntil, true, false).alpha]);
      expect(alphas).toEqual(new Set([1, dimAlpha]));
    }
  });

  it('무적이 아니거나 대시 중이면 깜박이지 않는다', () => {
    for (let t = hurtUntil; t < hurtUntil + periodMs * 4; t += 7) {
      expect(playerFlashState(t, hurtUntil, false, false).alpha).toBe(1);
      expect(playerFlashState(t, hurtUntil, true, true).alpha).toBe(1);
    }
  });

  it('맞은 적이 없으면(스킬 무적 등) 깜박임 위상은 0 ms 부터', () => {
    expect(playerFlashState(0, 0, true, false).alpha).toBe(1);
    expect(playerFlashState(periodMs, 0, true, false).alpha).toBe(dimAlpha);
  });
});

describe('픽셀아트 표시 배율 (R5-08)', () => {
  it('어떤 크기든 텍셀 하나 = 캔버스 정수 픽셀(최소 1)', () => {
    for (const texturePx of [4, 6, 8, 12, 16, 32]) {
      for (let desired = 0.5; desired <= 64; desired += 0.25) {
        const scale = snapPixelScale(desired, texturePx, ZOOM);
        const canvasPxPerTexel = scale * ZOOM;
        expect(Number.isInteger(Math.round(canvasPxPerTexel * 1e9) / 1e9)).toBe(true);
        expect(canvasPxPerTexel).toBeGreaterThanOrEqual(1);
        // 가장 가까운 정수 배율 (최소 1)
        expect(Math.abs(canvasPxPerTexel - Math.max(1, (desired / texturePx) * ZOOM))).toBeLessThanOrEqual(0.5 + 1e-9);
      }
    }
  });

  it('지금 데이터의 적 탄(판정 지름 × 1.25)은 8×8 텍스처를 배율 1 로 그린다', () => {
    const diameter = rules.attacks.projectileRadiusPx * 2;
    for (const key of [TextureKeys.enemyBullet, TextureKeys.vfxPearl]) {
      const size = commonTextureSize(data, key);
      expect(size).toEqual([8, 8]);
      if (size === null) return;
      expect(snapPixelScale(diameter * 1.25, size[0], ZOOM)).toBe(1);
    }
  });

  it('잘못된 입력은 배율 1', () => {
    expect(snapPixelScale(8, 0, ZOOM)).toBe(1);
    expect(snapPixelScale(8, 8, 0)).toBe(1);
    expect(snapPixelScale(Number.NaN, 8, ZOOM)).toBe(1);
  });
});
