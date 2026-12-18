/**
 * 방 레이어 — 바닥/테두리/출구 문/방 종류별 장식.
 *
 * - 바닥은 RenderTexture 한 장으로 합성한다 (방 크기 = meta.rules.roomSizePx, 타일 = meta.rules.tilePx).
 *   tileFloor / tileFloorAlt 체커 + 가장자리 1칸 tileRim(바깥쪽을 향하도록 회전). 모두 장식이며 이동 가능.
 * - 보스 방: 가장자리 1칸이 출렁이는 물(tileWater) 띠, 그 안쪽 1칸은 물가(tileRim).
 *   시작 방: 아래쪽 가장자리가 물(선착장), 보물 방: 연등 장식.
 * - 출구 문: view.room.plan.exit 가 있으면 doorPx 중심에 doorClosed/doorOpen. 가장 가까운 벽을 향해 회전.
 *   장식(연등·화분)이 출구 문 자리에 걸리면 문 양옆으로 비켜 놓아 문을 가리지 않는다.
 *   열린 문 물빛 틴트는 데이터 색에서 파생한 환경 팔레트(environmentColors().doorGlow)다.
 * - 위쪽 벽 앞단: 월드 뷰포트가 방과 같은 크기라 위 벽에 붙은 캐릭터는 머리가 화면 끝에서 잘린다.
 *   위쪽 가장자리 타일의 윗부분(renderMath.WALL_FRONT_LIP_PX)을 엔티티 앞(DEPTH.wallFront)에 한 번 더 그려,
 *   머리가 벽 갓돌 뒤로 넘어간 것처럼 보이게 한다(위 벽 문 자리는 비운다). 아무것도 겹치지 않으면
 *   아래 바닥과 같은 그림이라 보이지 않는다. 좌우·아래 벽은 몸 판정 원이 방 안에 머물러 잘림이
 *   스프라이트 여백 몇 px(보스 구름 자락 최대 8px) 이하라 그대로 둔다.
 *   safeArea(방 − 앞단)는 HP 바·마스코트·상호작용 힌트를 들여놓는 기준이다.
 * - 방 정보(이름·종류·좌표)는 모두 시뮬레이션 계획(RunSimView.room.plan)과 데이터에서 온다.
 */
import * as Phaser from 'phaser';
import type { GameData, Px2, RoomKindKey } from '../types/gameData';
import type { RunSimView } from '../sim/simTypes';
import { TextureKeys } from '../systems/textureKeys';
import { DEPTH, entityDepth } from './depth';
import { FALLBACK_COLORS, RENDER_COLORS, environmentColors } from './colors';
import { nearestWall, roomSafeArea, type Box, type WallSide } from './renderMath';
import { textureOr, type FallbackSpec } from './textures';

/** 물결 띠 흐름 속도(px/s, 연출 값) */
const WATER_FLOW_PX_S = 6;
/** 열린 문 물빛 맥동 주기(ms) */
const DOOR_GLOW_PERIOD_MS = 1400;
/** 열린 문 빛 기본 배율 */
const DOOR_GLOW_SCALE = 1.4;
/** 출구 문 중심에서 이 거리(타일 배수) 안의 장식은 문을 가리므로 비켜 놓는다 (연출 값) */
const DECOR_DOOR_CLEARANCE_TILES = 2.5;
/** 문을 피한 장식을 벽을 따라 문 양옆으로 옮기는 거리(타일 배수, 연출 값) */
const DECOR_DOOR_FLANK_TILES = 3;
/** 앞단 바로 아래 그늘 줄 (앞단에 가린 캐릭터 위에만 눈에 띈다) */
const WALL_FRONT_SHADOW = { heightPx: 1, alpha: 0.3 } as const;

type Wall = WallSide;

interface WaterStrip {
  sprite: Phaser.GameObjects.TileSprite;
  /** 흐름 방향 (단위 벡터) */
  fx: number;
  fy: number;
}

/** 벽 쪽(바깥)을 향하도록 하는 회전각(도). 그림의 '위쪽'이 바깥을 향한다 */
function wallAngle(wall: Wall): number {
  switch (wall) {
    case 'top':
      return 0;
    case 'right':
      return 90;
    case 'bottom':
      return 180;
    case 'left':
      return -90;
  }
}

export class RoomLayer {
  private readonly scene: Phaser.Scene;
  private readonly roomW: number;
  private readonly roomH: number;
  private readonly tile: number;
  /** 열린 문 물빛 (데이터 색에서 파생) */
  readonly doorGlowColor: number;

  private floor: Phaser.GameObjects.RenderTexture | null = null;
  private waterStrips: WaterStrip[] = [];
  private decor: Phaser.GameObjects.GameObject[] = [];
  /** 위쪽 벽 앞단 (물 띠 앞단은 흐름을 맞추려고 waterStrips 에 들어간다) */
  private wallFront: Phaser.GameObjects.GameObject[] = [];
  private door: Phaser.GameObjects.Image | null = null;
  private doorGlow: Phaser.GameObjects.Image | null = null;
  private doorKeys = { closed: '', open: '' };
  private doorX = 0;
  private doorY = 0;
  private doorBaseX = 0;
  private doorOpenShown = false;
  private roomKind: RoomKindKey = 'start';

  constructor(scene: Phaser.Scene, data: Readonly<GameData>) {
    this.scene = scene;
    const rules = data.meta.rules;
    this.roomW = rules.roomSizePx[0];
    this.roomH = rules.roomSizePx[1];
    this.tile = Math.max(1, rules.tilePx);
    this.doorGlowColor = environmentColors(data).doorGlow;
  }

  /**
   * HP 바·마스코트·상호작용 힌트처럼 꼭 보여야 하는 표시를 둘 영역 (월드 px).
   * = 방 전체에서 위쪽 벽 앞단을 뺀 곳 (방 밖은 월드 뷰포트 밖이다).
   */
  get safeArea(): Box {
    return roomSafeArea(this.roomW, this.roomH, this.tile);
  }

  /** 현재 방의 문 중심 (없으면 null) */
  get doorPosition(): { x: number; y: number } | null {
    return this.door === null ? null : { x: this.doorX, y: this.doorY };
  }

  /** 문 그림 한 변의 절반(px) — 힌트를 문틀 바깥에 둘 때 쓴다 (열림 연출 배율과 무관한 텍스처 크기, 문이 없으면 0) */
  get doorHalfSize(): number {
    return this.door === null ? 0 : Math.max(this.door.width, this.door.height) / 2;
  }

  get kind(): RoomKindKey {
    return this.roomKind;
  }

  /** 방을 새로 만든다 (이전 방 오브젝트는 모두 정리) */
  build(view: RunSimView): void {
    this.clear();
    const plan = view.room.plan;
    this.roomKind = plan.kind;
    this.buildFloor(plan.kind);
    this.buildDecor(plan.kind, plan.exit?.doorPx ?? null);
    if (plan.exit !== null) this.buildDoor(plan.exit.doorPx[0], plan.exit.doorPx[1], view.room.exitOpen);
    this.buildWallFront(plan.kind);
  }

  /** 매 프레임: 문 상태·물결 */
  update(view: RunSimView, timeMs: number, dtMs: number): void {
    const flow = (WATER_FLOW_PX_S * dtMs) / 1000;
    for (const strip of this.waterStrips) {
      strip.sprite.tilePositionX += strip.fx * flow;
      strip.sprite.tilePositionY += strip.fy * flow;
    }
    if (this.door !== null) {
      const open = view.room.exitOpen;
      const key = open ? this.doorKeys.open : this.doorKeys.closed;
      if (this.door.texture.key !== key) this.door.setTexture(key);
      this.doorOpenShown = open;
      if (this.doorGlow !== null) {
        this.doorGlow.setVisible(open);
        if (open) {
          const t = (timeMs % DOOR_GLOW_PERIOD_MS) / DOOR_GLOW_PERIOD_MS;
          const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
          this.doorGlow.setAlpha(0.25 + 0.3 * pulse);
          this.doorGlow.setScale(DOOR_GLOW_SCALE + 0.15 * pulse);
        }
      }
    }
  }

  /** 방 정리 → 문 열림 연출 (텍스처 전환은 update 가 exitOpen 으로 처리) */
  playDoorOpen(): void {
    const door = this.door;
    if (door === null) return;
    this.scene.tweens.killTweensOf(door);
    door.setScale(1.3);
    this.scene.tweens.add({ targets: door, scale: 1, duration: 380, ease: 'Back.easeOut' });
  }

  /** 잠긴 문 상호작용 → 흔들림 + 봉인 붉은 번쩍임 */
  playDoorLocked(): void {
    const door = this.door;
    if (door === null || this.doorOpenShown) return;
    this.scene.tweens.killTweensOf(door);
    door.setX(this.doorBaseX);
    door.setTint(RENDER_COLORS.doorLocked);
    this.scene.tweens.add({
      targets: door,
      x: { from: this.doorBaseX - 2, to: this.doorBaseX + 2 },
      duration: 45,
      yoyo: true,
      repeat: 2,
      ease: 'Sine.easeInOut',
      onComplete: () => {
        door.setX(this.doorBaseX);
        door.clearTint();
      },
    });
  }

  destroy(): void {
    this.clear();
  }

  // -------------------------------------------------------------------------

  private clear(): void {
    if (this.door !== null) this.scene.tweens.killTweensOf(this.door);
    this.floor?.destroy();
    this.floor = null;
    for (const strip of this.waterStrips) strip.sprite.destroy();
    this.waterStrips = [];
    for (const obj of this.decor) obj.destroy();
    this.decor = [];
    for (const obj of this.wallFront) obj.destroy();
    this.wallFront = [];
    this.door?.destroy();
    this.door = null;
    this.doorGlow?.destroy();
    this.doorGlow = null;
    this.doorOpenShown = false;
  }

  private tileFallback(color: number): FallbackSpec {
    return { width: this.tile, height: this.tile, color, shape: 'rect' };
  }

  /** 가장자리 중 물 띠로 덮을 벽 */
  private waterWalls(kind: RoomKindKey): Wall[] {
    switch (kind) {
      case 'boss':
        return ['top', 'bottom', 'left', 'right'];
      case 'start':
        return ['bottom'];
      default:
        return [];
    }
  }

  /** 바닥 내부 패턴: true 면 tileFloorAlt (거울 상감) */
  private isAltTile(kind: RoomKindKey, tx: number, ty: number, cols: number, rows: number): boolean {
    const cx = (cols - 1) / 2;
    const cy = (rows - 1) / 2;
    switch (kind) {
      case 'normal':
        // 거울 회랑: 체커
        return (tx + ty) % 2 === 0;
      case 'start': {
        // 선착장 표식: 중앙 마름모
        const d = Math.abs(tx - cx) + Math.abs(ty - cy);
        return d <= 2.5 && (tx + ty) % 2 === 0;
      }
      case 'treasure': {
        // 정자 바닥: 중앙 둥근 고리
        const r = Math.hypot((tx - cx) / 1.4, ty - cy);
        return r >= 2.5 && r <= 4.2;
      }
      case 'boss': {
        // 하늘이 잠긴 연못: 넓은 거울 체커
        return (tx + ty) % 2 === 0;
      }
    }
  }

  private buildFloor(kind: RoomKindKey): void {
    const scene = this.scene;
    const T = this.tile;
    const cols = Math.ceil(this.roomW / T);
    const rows = Math.ceil(this.roomH / T);
    const floorKey = textureOr(scene, TextureKeys.tileFloor, this.tileFallback(FALLBACK_COLORS.floor));
    const altKey = textureOr(scene, TextureKeys.tileFloorAlt, this.tileFallback(FALLBACK_COLORS.floorAlt));
    const rimKey = textureOr(scene, TextureKeys.tileRim, this.tileFallback(FALLBACK_COLORS.rim));
    const waterKey = textureOr(scene, TextureKeys.tileWater, this.tileFallback(FALLBACK_COLORS.water));
    const water = this.waterWalls(kind);
    const isBoss = kind === 'boss';

    const rt = scene.add.renderTexture(0, 0, this.roomW, this.roomH);
    rt.setOrigin(0, 0);
    rt.setDepth(DEPTH.floor);
    rt.beginDraw();
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        const x = tx * T;
        const y = ty * T;
        const edgeWall = this.edgeWallOf(tx, ty, cols, rows);
        if (edgeWall !== null) {
          if (water.includes(edgeWall)) {
            // 물 띠 아래 바탕 (TileSprite 가 위를 덮는다)
            rt.batchDrawFrame(waterKey, undefined, x, y);
          } else {
            rt.stamp(rimKey, undefined, x + T / 2, y + T / 2, { angle: wallAngle(edgeWall), skipBatch: true });
          }
          continue;
        }
        // 보스 방: 물 띠 안쪽 1칸은 물가(rim)
        if (isBoss) {
          const innerWall = this.edgeWallOf(tx - 1, ty - 1, cols - 2, rows - 2);
          if (innerWall !== null) {
            rt.stamp(rimKey, undefined, x + T / 2, y + T / 2, { angle: wallAngle(innerWall), skipBatch: true });
            continue;
          }
        }
        rt.batchDrawFrame(this.isAltTile(kind, tx, ty, cols, rows) ? altKey : floorKey, undefined, x, y);
      }
    }
    rt.endDraw();
    this.floor = rt;

    // 물 띠 (출렁이는 TileSprite)
    for (const wall of water) this.addWaterStrip(wall, waterKey, cols, rows);
  }

  /** 가장자리 타일이면 그 벽, 아니면 null (모서리는 위/아래 우선) */
  private edgeWallOf(tx: number, ty: number, cols: number, rows: number): Wall | null {
    if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) return null;
    if (ty === 0) return 'top';
    if (ty === rows - 1) return 'bottom';
    if (tx === 0) return 'left';
    if (tx === cols - 1) return 'right';
    return null;
  }

  private addWaterStrip(wall: Wall, key: string, cols: number, rows: number): void {
    const T = this.tile;
    let x = 0;
    let y = 0;
    let w = cols * T;
    let h = T;
    let fx = 1;
    let fy = 0;
    switch (wall) {
      case 'top':
        fx = -1;
        break;
      case 'bottom':
        y = (rows - 1) * T;
        fx = 1;
        break;
      case 'left':
        y = T;
        w = T;
        h = (rows - 2) * T;
        fx = 0;
        fy = 1;
        break;
      case 'right':
        x = (cols - 1) * T;
        y = T;
        w = T;
        h = (rows - 2) * T;
        fx = 0;
        fy = -1;
        break;
    }
    if (w <= 0 || h <= 0) return;
    const sprite = this.scene.add.tileSprite(x, y, w, h, key);
    sprite.setOrigin(0, 0);
    sprite.setDepth(DEPTH.floor + 0.5);
    this.waterStrips.push({ sprite, fx, fy });
  }

  /**
   * 방 종류별 장식 (모두 바닥 높이의 장식 — 이동을 막지 않는다).
   * exitDoor: 이 방 출구 문 중심(plan.exit.doorPx, 없으면 null) — 문을 가리는 자리의 장식은 문 양옆으로 비켜 놓는다.
   */
  private buildDecor(kind: RoomKindKey, exitDoor: Readonly<Px2> | null): void {
    const scene = this.scene;
    const T = this.tile;
    if (kind === 'treasure') {
      // 비단 우산 정자: 네 귀퉁이 연등
      const key = textureOr(scene, TextureKeys.hubLantern, { width: 10, height: 20, color: FALLBACK_COLORS.lantern, shape: 'ellipse' });
      const spots = this.spotsClearOfDoor(
        [
          [T * 3, T * 2.5],
          [this.roomW - T * 3, T * 2.5],
          [T * 3, this.roomH - T * 1.5],
          [this.roomW - T * 3, this.roomH - T * 1.5],
        ],
        exitDoor,
      );
      for (const [x, y] of spots) {
        // 보이지 않는 장대에 매달린 등: 윗끝(끈)을 축으로 흔들린다. 깊이는 발치(y) 기준
        const lantern = scene.add.image(x, y, key).setOrigin(0.5, 0);
        lantern.setY(y - lantern.height);
        lantern.setDepth(entityDepth(y));
        scene.tweens.add({
          targets: lantern,
          angle: { from: -3, to: 3 },
          duration: 1600 + (x % 5) * 120,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut',
        });
        this.decor.push(lantern);
      }
    }
    if (kind === 'start' || kind === 'treasure') {
      // 수국 화분 (가장자리 안쪽 귀퉁이)
      const key = textureOr(scene, TextureKeys.hubHydrangea, { width: 20, height: 16, color: FALLBACK_COLORS.hydrangea, shape: 'ellipse' });
      const spots = this.spotsClearOfDoor(
        kind === 'start'
          ? [
              [T * 2, T * 2],
              [this.roomW - T * 2, T * 2],
            ]
          : [
              [T * 1.5, this.roomH / 2],
              [this.roomW - T * 1.5, this.roomH / 2],
            ],
        exitDoor,
      );
      for (const [x, y] of spots) {
        const bush = scene.add.image(x, y, key).setOrigin(0.5, 0.75);
        bush.setDepth(entityDepth(y));
        this.decor.push(bush);
      }
    }
  }

  /**
   * 출구 문을 가리는 장식 자리(문 중심에서 DECOR_DOOR_CLEARANCE_TILES 안)는 문이 붙은 벽을 따라
   * 문 양옆(±DECOR_DOOR_FLANK_TILES)의 두 자리로 나눈다. 문이 없거나 멀면 그대로 둔다.
   * (예: 보물 방 오른쪽 가운데 수국 화분 ↔ 동쪽 출구 — 문 위아래로 화분 한 쌍이 놓인다)
   */
  private spotsClearOfDoor(spots: ReadonlyArray<Readonly<Px2>>, door: Readonly<Px2> | null): Px2[] {
    const out: Px2[] = [];
    const clearance = this.tile * DECOR_DOOR_CLEARANCE_TILES;
    const flank = this.tile * DECOR_DOOR_FLANK_TILES;
    for (const [x, y] of spots) {
      if (door === null || Math.hypot(x - door[0], y - door[1]) >= clearance) {
        out.push([x, y]);
        continue;
      }
      const wall = nearestWall(door[0], door[1], this.roomW, this.roomH);
      if (wall === 'left' || wall === 'right') {
        out.push([x, door[1] - flank], [x, door[1] + flank]);
      } else {
        out.push([door[0] - flank, y], [door[0] + flank, y]);
      }
    }
    return out;
  }

  /**
   * 위쪽 벽 앞단: 위쪽 가장자리 줄과 같은 텍스처(테두리 또는 물 띠)의 윗부분 WALL_FRONT_LIP_PX 를
   * 엔티티 앞에 다시 그린다. 위쪽 벽에 출구 문이 있으면 문 그림 폭만큼 비워 문을 가리지 않는다.
   */
  private buildWallFront(kind: RoomKindKey): void {
    const scene = this.scene;
    const lip = this.safeArea.top;
    if (lip <= 0) return;
    const topIsWater = this.waterWalls(kind).includes('top');
    const key = topIsWater
      ? textureOr(scene, TextureKeys.tileWater, this.tileFallback(FALLBACK_COLORS.water))
      : textureOr(scene, TextureKeys.tileRim, this.tileFallback(FALLBACK_COLORS.rim));
    const segments: Array<[number, number]> = [];
    const door = this.door;
    if (door !== null && nearestWall(this.doorX, this.doorY, this.roomW, this.roomH) === 'top') {
      const half = door.displayWidth / 2;
      const gapFrom = Math.max(0, Math.floor(this.doorX - half));
      const gapTo = Math.min(this.roomW, Math.ceil(this.doorX + half));
      if (gapFrom > 0) segments.push([0, gapFrom]);
      if (gapTo < this.roomW) segments.push([gapTo, this.roomW]);
    } else {
      segments.push([0, this.roomW]);
    }
    const shadow = scene.add.graphics().setDepth(DEPTH.wallFront);
    shadow.fillStyle(RENDER_COLORS.shadow, WALL_FRONT_SHADOW.alpha);
    this.wallFront.push(shadow);
    for (const [x0, x1] of segments) {
      const sprite = scene.add.tileSprite(x0, 0, x1 - x0, lip, key);
      sprite.setOrigin(0, 0);
      sprite.setDepth(DEPTH.wallFront);
      // 아래 바닥(가장자리 줄)과 같은 텍스처 열이 보이도록 시작 열을 맞춘다
      sprite.tilePositionX = x0;
      if (topIsWater) this.waterStrips.push({ sprite, fx: -1, fy: 0 });
      else this.wallFront.push(sprite);
      shadow.fillRect(x0, lip, x1 - x0, WALL_FRONT_SHADOW.heightPx);
    }
  }

  private buildDoor(x: number, y: number, open: boolean): void {
    const scene = this.scene;
    const doorFallback = (color: number): FallbackSpec => ({ width: this.tile * 2, height: this.tile * 2, color, shape: 'rect' });
    this.doorKeys = {
      closed: textureOr(scene, TextureKeys.doorClosed, doorFallback(FALLBACK_COLORS.doorClosed)),
      open: textureOr(scene, TextureKeys.doorOpen, doorFallback(FALLBACK_COLORS.doorOpen)),
    };
    const wall = nearestWall(x, y, this.roomW, this.roomH);
    const door = scene.add.image(x, y, open ? this.doorKeys.open : this.doorKeys.closed);
    door.setOrigin(0.5, 0.5);
    door.setAngle(wallAngle(wall));
    door.setDepth(DEPTH.door);
    this.door = door;
    this.doorX = x;
    this.doorY = y;
    this.doorBaseX = x;
    this.doorOpenShown = open;

    const glowKey = textureOr(scene, TextureKeys.vfxRipple, { width: 32, height: 32, color: RENDER_COLORS.white, shape: 'ring' });
    const glow = scene.add.image(x, y, glowKey);
    glow.setTint(this.doorGlowColor);
    glow.setBlendMode(Phaser.BlendModes.ADD);
    glow.setDepth(DEPTH.doorGlow);
    glow.setScale(DOOR_GLOW_SCALE);
    glow.setVisible(open);
    this.doorGlow = glow;
  }
}
