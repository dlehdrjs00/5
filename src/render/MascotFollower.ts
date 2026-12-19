/**
 * 마스코트 팔로워 (mode: cosmeticFollow, cosmeticOnly) — 던전/허브 공용.
 *
 * - 충돌·타겟·공격이 전혀 없는 순수 장식. 시뮬레이션 상태를 읽기만 하고 바꾸지 않는다.
 * - 목표 위치 = 주인 중심 + mascot.offsetPx (주인이 왼쪽을 보면 x 오프셋을 좌우 반전).
 * - setBounds(영역)를 주면(던전) 목표점을 스프라이트 반폭·흔들림까지 고려해 영역 안으로 들인다
 *   (renderMath.mascotTarget — 벽에 막히면 반대쪽 오프셋, 위아래로 밀리면 주인 옆으로 비킴).
 *   허브는 영역 없이 오프셋 그대로 따라간다.
 * - 목표로 지수 보간(프레임레이트 무관)하며 둥실둥실 위아래로 흔들린다.
 * - 마스코트 그림은 오른쪽(+X)을 바라본다 → 왼쪽을 보면 flipX.
 */
import * as Phaser from 'phaser';
import type { CharacterDef } from '../types/gameData';
import { AnimKeys, SpriteFrames, TextureKeys } from '../systems/textureKeys';
import { hexToNumber } from './colors';
import { MASCOT_PLACEMENT, mascotCenterBounds, mascotTarget, type Box, type Point } from './renderMath';
import { playLoop, resolveTexture } from './textures';

/** 따라가기 시간 상수(ms) — 작을수록 바짝 붙는다 (연출 값) */
const FOLLOW_TAU_MS = 160;
/** 둥실 흔들림 주기 (연출 값, 폭은 MASCOT_PLACEMENT.bobPx — 목표점 영역 계산과 같은 값) */
const BOB_PERIOD_MS = 1300;
/** 순간이동(방 전환 등)으로 판단해 즉시 붙는 거리 */
const SNAP_DISTANCE_PX = 160;
/** 새 SD는 귀·우산·물고리 고리가 첫 행까지 닿는다. 장식만 마스코트 한 칸 위로 띄운다. */
const WALK_SHEET_CLEARANCE = 16;

export class MascotFollower {
  readonly sprite: Phaser.GameObjects.Sprite;
  private readonly offsetX: number;
  private readonly offsetY: number;
  private readonly depthOffset: number;
  private readonly textureKey: string;
  private readonly animKey: string;
  /** 흔들림 위상 (마스코트마다 다르게) */
  private readonly phase: number;
  private x = 0;
  private y = 0;
  private placed = false;
  private destroyed = false;
  /** 마스코트 "중심"이 있어도 되는 영역 (setBounds 영역에서 반폭·반높이·흔들림만큼 안쪽). null = 제한 없음 */
  private centerBounds: Box | null = null;

  constructor(scene: Phaser.Scene, character: CharacterDef, hasWalkSheet: boolean) {
    const mascot = character.mascot;
    this.offsetX = mascot.offsetPx[0];
    this.offsetY = mascot.offsetPx[1] - (hasWalkSheet ? WALK_SHEET_CLEARANCE : 0);
    // 방향 전환 중 따라오는 마스코트가 귀와 고리를 덮지 않도록 주인 바로 뒤에 그린다.
    this.depthOffset = hasWalkSheet ? -0.0005 : 0.005;
    this.textureKey = TextureKeys.mascot(mascot.id);
    this.animKey = AnimKeys.mascotIdle(mascot.id);
    const resolved = resolveTexture(
      scene,
      this.textureKey,
      { width: 10, height: 10, color: hexToNumber(character.palette.accent), shape: 'circle' },
      SpriteFrames.mascot.idle[0],
    );
    this.sprite = scene.add.sprite(0, 0, resolved.key, resolved.frame);
    this.sprite.setOrigin(0.5, 0.5);
    this.sprite.setVisible(false);
    let hash = 0;
    for (let i = 0; i < mascot.id.length; i++) hash = (hash * 31 + mascot.id.charCodeAt(i)) >>> 0;
    this.phase = (hash % 1000) / 1000;
    playLoop(this.sprite, this.animKey, this.textureKey);
  }

  /**
   * 마스코트가 화면에 온전히 보여야 하는 영역 (월드 px, 예: 던전 방의 안전 영역). null 이면 제한 없음.
   * 스프라이트 반폭·반높이와 둥실 흔들림 폭만큼 안쪽을 목표점 영역으로 쓴다.
   */
  setBounds(area: Box | null): void {
    if (area === null) {
      this.centerBounds = null;
      return;
    }
    this.centerBounds = mascotCenterBounds(
      area,
      this.sprite.displayWidth,
      this.sprite.displayHeight,
      MASCOT_PLACEMENT.bobPx,
    );
  }

  /** 주인 위치로 즉시 이동 (방 입장·첫 배치) */
  snap(ownerX: number, ownerY: number, facingLeft: boolean): void {
    const t = this.targetOf(ownerX, ownerY, facingLeft);
    this.x = t.x;
    this.y = t.y;
    this.placed = true;
  }

  /**
   * 매 프레임 갱신.
   * @param ownerDepth 주인 스프라이트의 깊이
   */
  update(dtMs: number, timeMs: number, ownerX: number, ownerY: number, facingLeft: boolean, ownerDepth: number): void {
    if (this.destroyed) return;
    const { x: tx, y: ty } = this.targetOf(ownerX, ownerY, facingLeft);
    if (!this.placed || Math.hypot(tx - this.x, ty - this.y) > SNAP_DISTANCE_PX) {
      this.x = tx;
      this.y = ty;
      this.placed = true;
    } else {
      const k = 1 - Math.exp(-Math.max(0, dtMs) / FOLLOW_TAU_MS);
      this.x += (tx - this.x) * k;
      this.y += (ty - this.y) * k;
    }
    const bob = Math.sin((timeMs / BOB_PERIOD_MS + this.phase) * Math.PI * 2) * MASCOT_PLACEMENT.bobPx;
    this.sprite.setPosition(this.x, this.y + bob);
    this.sprite.setFlipX(facingLeft);
    this.sprite.setDepth(ownerDepth + this.depthOffset);
    this.sprite.setVisible(true);
    playLoop(this.sprite, this.animKey, this.textureKey);
  }

  private targetOf(ownerX: number, ownerY: number, facingLeft: boolean): Point {
    return mascotTarget(ownerX, ownerY, this.offsetX, this.offsetY, facingLeft, this.centerBounds);
  }

  setVisible(visible: boolean): void {
    if (!this.destroyed) this.sprite.setVisible(visible);
  }

  setAlpha(alpha: number): void {
    if (!this.destroyed) this.sprite.setAlpha(alpha);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.sprite.destroy();
  }
}
