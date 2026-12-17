/**
 * 마스코트 팔로워 (mode: cosmeticFollow, cosmeticOnly) — 던전/허브 공용.
 *
 * - 충돌·타겟·공격이 전혀 없는 순수 장식. 시뮬레이션 상태를 읽기만 하고 바꾸지 않는다.
 * - 목표 위치 = 주인 중심 + mascot.offsetPx (주인이 왼쪽을 보면 x 오프셋을 좌우 반전).
 * - 목표로 지수 보간(프레임레이트 무관)하며 둥실둥실 위아래로 흔들린다.
 * - 마스코트 그림은 오른쪽(+X)을 바라본다 → 왼쪽을 보면 flipX.
 */
import * as Phaser from 'phaser';
import type { CharacterDef } from '../types/gameData';
import { AnimKeys, SpriteFrames, TextureKeys } from '../systems/textureKeys';
import { hexToNumber } from './colors';
import { playLoop, resolveTexture } from './textures';

/** 따라가기 시간 상수(ms) — 작을수록 바짝 붙는다 (연출 값) */
const FOLLOW_TAU_MS = 160;
/** 둥실 흔들림 (연출 값) */
const BOB_AMPLITUDE_PX = 2;
const BOB_PERIOD_MS = 1300;
/** 순간이동(방 전환 등)으로 판단해 즉시 붙는 거리 */
const SNAP_DISTANCE_PX = 160;

export class MascotFollower {
  readonly sprite: Phaser.GameObjects.Sprite;
  private readonly offsetX: number;
  private readonly offsetY: number;
  private readonly textureKey: string;
  private readonly animKey: string;
  /** 흔들림 위상 (마스코트마다 다르게) */
  private readonly phase: number;
  private x = 0;
  private y = 0;
  private placed = false;
  private destroyed = false;

  constructor(scene: Phaser.Scene, character: CharacterDef) {
    const mascot = character.mascot;
    this.offsetX = mascot.offsetPx[0];
    this.offsetY = mascot.offsetPx[1];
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

  /** 주인 위치로 즉시 이동 (방 입장·첫 배치) */
  snap(ownerX: number, ownerY: number, facingLeft: boolean): void {
    this.x = ownerX + (facingLeft ? -this.offsetX : this.offsetX);
    this.y = ownerY + this.offsetY;
    this.placed = true;
  }

  /**
   * 매 프레임 갱신.
   * @param depth 마스코트 깊이 (보통 주인 바로 앞)
   */
  update(dtMs: number, timeMs: number, ownerX: number, ownerY: number, facingLeft: boolean, depth: number): void {
    if (this.destroyed) return;
    const tx = ownerX + (facingLeft ? -this.offsetX : this.offsetX);
    const ty = ownerY + this.offsetY;
    if (!this.placed || Math.hypot(tx - this.x, ty - this.y) > SNAP_DISTANCE_PX) {
      this.x = tx;
      this.y = ty;
      this.placed = true;
    } else {
      const k = 1 - Math.exp(-Math.max(0, dtMs) / FOLLOW_TAU_MS);
      this.x += (tx - this.x) * k;
      this.y += (ty - this.y) * k;
    }
    const bob = Math.sin((timeMs / BOB_PERIOD_MS + this.phase) * Math.PI * 2) * BOB_AMPLITUDE_PX;
    this.sprite.setPosition(this.x, this.y + bob);
    this.sprite.setFlipX(facingLeft);
    this.sprite.setDepth(depth);
    this.sprite.setVisible(true);
    playLoop(this.sprite, this.animKey, this.textureKey);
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
