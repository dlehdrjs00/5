/**
 * 투사체 레이어 — view.projectiles 를 uid 기준 스프라이트 풀로 동기화한다.
 *
 * - 플레이어 탄(owner 'player'): TextureKeys.projectile(sourceId) (그림의 진행 방향 = +X → 회전 = dirDeg).
 *   텍스처가 없으면 vfxDroplet + tint(color) (물방울은 끝이 위(−Y)를 향하므로 dirDeg − 90° 회전).
 * - 적 탄(owner 'enemy'): TextureKeys.enemyBullet + tint(color). 보스 방사탄(radial)은 여의주 그림(vfxPearl)이
 *   있으면 그것을 쓴다. 가독성을 위해 어두운 테두리 원을 아래에 그린다.
 * - 사라진 탄은 마지막 위치에 작은 물방울 튐을 남긴다(벽/적중 피드백, 프레임당 상한).
 */
import * as Phaser from 'phaser';
import type { ProjectileState, RunSimView } from '../sim/simTypes';
import { TextureKeys } from '../systems/textureKeys';
import { DEPTH } from './depth';
import { RENDER_COLORS, hexToNumber, lightenColor } from './colors';
import { textureOr } from './textures';
import type { VfxLayer } from './VfxLayer';

/** 프레임당 소멸 튐 연출 상한 */
const MAX_POPS_PER_FRAME = 10;
/** 적 탄 그림 지름 = 판정 지름 × 이 값 (그림이 판정보다 약간 크게) */
const ENEMY_BULLET_VISUAL_SCALE = 1.25;

interface ProjectileVisual {
  uid: number;
  sprite: Phaser.GameObjects.Image;
  owner: 'player' | 'enemy';
  color: number;
  radius: number;
  /** 전용 투사체 그림이 없어 물방울로 대신 그리는가 (회전 보정용) */
  dropletFallback: boolean;
  lastX: number;
  lastY: number;
  seen: boolean;
}

export class ProjectileLayer {
  private readonly scene: Phaser.Scene;
  private readonly vfx: VfxLayer;
  private readonly halo: Phaser.GameObjects.Graphics;
  private readonly visuals = new Map<number, ProjectileVisual>();
  private suppressPops = false;
  private destroyed = false;

  constructor(scene: Phaser.Scene, vfx: VfxLayer) {
    this.scene = scene;
    this.vfx = vfx;
    this.halo = scene.add.graphics().setDepth(DEPTH.projectileHalo);
  }

  render(view: RunSimView): void {
    if (this.destroyed) return;
    for (const v of this.visuals.values()) v.seen = false;
    const halo = this.halo;
    halo.clear();
    for (const p of view.projectiles) {
      let v = this.visuals.get(p.uid);
      if (v === undefined) {
        v = this.create(p);
        this.visuals.set(p.uid, v);
      }
      v.seen = true;
      v.lastX = p.x;
      v.lastY = p.y;
      v.sprite.setPosition(p.x, p.y);
      if (v.owner === 'player') {
        this.orient(v, p);
      } else {
        halo.fillStyle(RENDER_COLORS.bulletHalo, 0.55);
        halo.fillCircle(p.x, p.y, p.radius * ENEMY_BULLET_VISUAL_SCALE + 1.5);
      }
    }
    let pops = 0;
    for (const [uid, v] of this.visuals) {
      if (v.seen) continue;
      if (!this.suppressPops && pops < MAX_POPS_PER_FRAME) {
        pops += 1;
        this.vfx.sparks(v.lastX, v.lastY, lightenColor(v.color, 0.3), v.owner === 'player' ? 3 : 2);
      }
      v.sprite.destroy();
      this.visuals.delete(uid);
    }
    this.suppressPops = false;
  }

  /** 방 전환: 모든 탄 스프라이트 제거 (튐 연출 없이) */
  clear(): void {
    for (const v of this.visuals.values()) v.sprite.destroy();
    this.visuals.clear();
    if (!this.destroyed) this.halo.clear();
  }

  /** 다음 render 에서 사라지는 탄의 튐 연출을 생략 (방 정리 일괄 취소 등) */
  suppressNextPops(): void {
    this.suppressPops = true;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.clear();
    this.destroyed = true;
    this.halo.destroy();
  }

  // -------------------------------------------------------------------------

  private create(p: ProjectileState): ProjectileVisual {
    const scene = this.scene;
    const color = hexToNumber(p.color);
    let sprite: Phaser.GameObjects.Image;
    let dropletFallback = false;
    if (p.owner === 'player') {
      const key = TextureKeys.projectile(p.sourceId);
      if (scene.textures.exists(key)) {
        sprite = scene.add.image(p.x, p.y, key);
      } else {
        const dropKey = textureOr(scene, TextureKeys.vfxDroplet, { width: 5, height: 6, color: RENDER_COLORS.white, shape: 'ellipse' });
        sprite = scene.add.image(p.x, p.y, dropKey).setTint(color);
        dropletFallback = true;
      }
    } else {
      const usePearl = p.attackKind === 'radial' && scene.textures.exists(TextureKeys.vfxPearl);
      const key = usePearl
        ? TextureKeys.vfxPearl
        : textureOr(scene, TextureKeys.enemyBullet, { width: 8, height: 8, color: RENDER_COLORS.white, shape: 'circle' });
      sprite = scene.add.image(p.x, p.y, key);
      if (!usePearl) sprite.setTint(color);
      const base = Math.max(1, Math.max(sprite.width, sprite.height));
      sprite.setScale((p.radius * 2 * ENEMY_BULLET_VISUAL_SCALE) / base);
    }
    sprite.setDepth(DEPTH.projectile);
    const v: ProjectileVisual = {
      uid: p.uid,
      sprite,
      owner: p.owner,
      color,
      radius: p.radius,
      dropletFallback,
      lastX: p.x,
      lastY: p.y,
      seen: true,
    };
    if (p.owner === 'player') this.orient(v, p);
    return v;
  }

  private orient(v: ProjectileVisual, p: ProjectileState): void {
    v.sprite.setAngle(v.dropletFallback ? p.dirDeg - 90 : p.dirDeg);
  }
}
