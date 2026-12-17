/**
 * 텔레그래프 레이어 — 적/보스 선딜(windup) 예고를 매 프레임 Graphics 로 다시 그린다.
 *
 * | kind         | 표시                                                        |
 * | chargePath   | 회전 사각형 (widthPx × lengthPx) + progress 만큼 차오르는 띠 |
 * | aimLine      | 가는 조준선 + 부리 끝에 모이는 먹방울                         |
 * | fanRays      | 짧은 광선(28px 내외 — lengthPx 는 실제 사거리라 짧게 표시)     |
 * | groundCircle | 원 외곽 + progress 만큼 채움 + 닫히는 연꽃잎                    |
 * | radialRays   | 보스 주위 짧은 광선 (발사 방향)                               |
 *
 * 알파/두께는 progress 에 비례해 커지고, 막바지(progress ≥ 0.85)에는 깜박여 임박을 알린다.
 * 색은 telegraph.color (적 color 또는 패턴 vfxColor).
 */
import * as Phaser from 'phaser';
import type { RunSimView, TelegraphState } from '../sim/simTypes';
import { DEG2RAD } from '../sim/geometry';
import { DEPTH } from './depth';
import { hexToNumber, lightenColor } from './colors';

/** 부채꼴 예고 광선 표시 길이(px) — 연출 값 */
const FAN_RAY_LENGTH_PX = 28;
/** 방사형 예고 광선 표시 길이(px) */
const RADIAL_RAY_LENGTH_PX = 22;
/** 막바지 깜박임 시작 진행도 / 주기 */
const BLINK_FROM_PROGRESS = 0.85;
const BLINK_PERIOD_MS = 90;

export class TelegraphLayer {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly glow: Phaser.GameObjects.Graphics;
  private destroyed = false;

  constructor(scene: Phaser.Scene) {
    this.gfx = scene.add.graphics().setDepth(DEPTH.telegraph);
    this.glow = scene.add.graphics().setDepth(DEPTH.telegraph + 0.5);
    this.glow.setBlendMode(Phaser.BlendModes.ADD);
  }

  render(view: RunSimView, timeMs: number): void {
    if (this.destroyed) return;
    const g = this.gfx;
    const glow = this.glow;
    g.clear();
    glow.clear();
    for (const t of view.telegraphs) {
      const color = hexToNumber(t.color);
      const p = Math.min(1, Math.max(0, t.progress));
      const blink = p >= BLINK_FROM_PROGRESS && Math.floor(timeMs / BLINK_PERIOD_MS) % 2 === 0 ? 1 : 0;
      switch (t.kind) {
        case 'chargePath':
          this.drawChargePath(g, glow, t, color, p, blink);
          break;
        case 'aimLine':
          this.drawAimLine(g, glow, t, color, p, blink);
          break;
        case 'fanRays':
          this.drawFanRays(g, glow, t, color, p, blink);
          break;
        case 'groundCircle':
          this.drawGroundCircle(g, glow, t, color, p, blink);
          break;
        case 'radialRays':
          this.drawRadialRays(g, glow, t, color, p, blink, this.ownerRadius(view, t));
          break;
      }
    }
  }

  clear(): void {
    if (this.destroyed) return;
    this.gfx.clear();
    this.glow.clear();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.gfx.destroy();
    this.glow.destroy();
  }

  // -------------------------------------------------------------------------

  private ownerRadius(view: RunSimView, t: TelegraphState): number {
    if (view.boss !== null && view.boss.uid === t.ownerUid) return view.boss.radius;
    for (const e of view.enemies) {
      if (e.uid === t.ownerUid) return e.radius;
    }
    return 12;
  }

  private drawChargePath(
    g: Phaser.GameObjects.Graphics,
    glow: Phaser.GameObjects.Graphics,
    t: TelegraphState,
    color: number,
    p: number,
    blink: number,
  ): void {
    const rad = t.dirDeg * DEG2RAD;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    const nx = -dy;
    const ny = dx;
    const hw = Math.max(1, t.widthPx / 2);
    const len = Math.max(0, t.lengthPx);
    const quad = (l0: number, l1: number, half: number): Phaser.Math.Vector2[] => [
      new Phaser.Math.Vector2(t.x + dx * l0 + nx * half, t.y + dy * l0 + ny * half),
      new Phaser.Math.Vector2(t.x + dx * l1 + nx * half, t.y + dy * l1 + ny * half),
      new Phaser.Math.Vector2(t.x + dx * l1 - nx * half, t.y + dy * l1 - ny * half),
      new Phaser.Math.Vector2(t.x + dx * l0 - nx * half, t.y + dy * l0 - ny * half),
    ];
    // 전체 경로 (옅은 바탕 + 외곽)
    g.fillStyle(color, 0.08 + 0.14 * p);
    g.fillPoints(quad(0, len, hw), true);
    g.lineStyle(1 + Math.round(p), color, 0.35 + 0.5 * p + 0.15 * blink);
    g.strokePoints(quad(0, len, hw), true, true);
    // 진행도만큼 차오르는 띠
    glow.fillStyle(lightenColor(color, 0.25), 0.18 + 0.22 * p + 0.2 * blink);
    glow.fillPoints(quad(0, len * p, hw * 0.7), true);
    // 끝의 갈매기 표식 (돌진 방향)
    const chevrons = 3;
    g.lineStyle(1, lightenColor(color, 0.4), 0.3 + 0.6 * p);
    for (let i = 1; i <= chevrons; i++) {
      const at = (len * i) / (chevrons + 1);
      const tipX = t.x + dx * (at + 4);
      const tipY = t.y + dy * (at + 4);
      const backX = t.x + dx * at;
      const backY = t.y + dy * at;
      const w = hw * 0.5;
      g.lineBetween(backX + nx * w, backY + ny * w, tipX, tipY);
      g.lineBetween(backX - nx * w, backY - ny * w, tipX, tipY);
    }
  }

  private drawAimLine(
    g: Phaser.GameObjects.Graphics,
    glow: Phaser.GameObjects.Graphics,
    t: TelegraphState,
    color: number,
    p: number,
    blink: number,
  ): void {
    const rad = t.dirDeg * DEG2RAD;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    const len = Math.max(0, t.lengthPx);
    g.lineStyle(1, color, 0.25 + 0.55 * p + 0.2 * blink);
    g.lineBetween(t.x, t.y, t.x + dx * len, t.y + dy * len);
    if (p > 0.5) {
      glow.lineStyle(1 + Math.round(p), lightenColor(color, 0.35), (p - 0.5) * 0.8 + 0.2 * blink);
      glow.lineBetween(t.x, t.y, t.x + dx * len * p, t.y + dy * len * p);
    }
    // 부리 끝에 모이는 먹방울
    const muzzleX = t.x + dx * 8;
    const muzzleY = t.y + dy * 8;
    g.fillStyle(color, 0.6 + 0.4 * p);
    g.fillCircle(muzzleX, muzzleY, 1 + 2 * p);
    glow.fillStyle(lightenColor(color, 0.5), 0.25 + 0.4 * p);
    glow.fillCircle(muzzleX, muzzleY, 2 + 3 * p);
  }

  private drawFanRays(
    g: Phaser.GameObjects.Graphics,
    glow: Phaser.GameObjects.Graphics,
    t: TelegraphState,
    color: number,
    p: number,
    blink: number,
  ): void {
    const inner = 6;
    const outer = inner + FAN_RAY_LENGTH_PX * (0.45 + 0.55 * p);
    g.lineStyle(1 + Math.round(p), color, 0.3 + 0.55 * p + 0.15 * blink);
    for (const deg of t.anglesDeg) {
      const rad = deg * DEG2RAD;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      g.lineBetween(t.x + c * inner, t.y + s * inner, t.x + c * outer, t.y + s * outer);
      // 날개 눈무늬에 차오르는 빛
      glow.fillStyle(lightenColor(color, 0.45), 0.2 + 0.5 * p);
      glow.fillCircle(t.x + c * outer, t.y + s * outer, 1 + 1.5 * p);
    }
  }

  private drawGroundCircle(
    g: Phaser.GameObjects.Graphics,
    glow: Phaser.GameObjects.Graphics,
    t: TelegraphState,
    color: number,
    p: number,
    blink: number,
  ): void {
    const r = Math.max(1, t.radiusPx);
    g.fillStyle(color, 0.08 + 0.1 * p);
    g.fillCircle(t.x, t.y, r);
    g.lineStyle(1 + Math.round(p), color, 0.4 + 0.5 * p + 0.1 * blink);
    g.strokeCircle(t.x, t.y, r);
    // progress 만큼 채워지는 안쪽 원
    glow.fillStyle(lightenColor(color, 0.2), 0.15 + 0.25 * p + 0.15 * blink);
    glow.fillCircle(t.x, t.y, r * p);
    // 닫히는 연꽃잎 (바깥 → 안쪽)
    const petals = 6;
    const tipR = r * (1 - 0.75 * p);
    g.lineStyle(1, lightenColor(color, 0.35), 0.35 + 0.5 * p);
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2 + p * 0.6;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const side = 0.32;
      const c1 = Math.cos(a - side);
      const s1 = Math.sin(a - side);
      const c2 = Math.cos(a + side);
      const s2 = Math.sin(a + side);
      g.lineBetween(t.x + c1 * r, t.y + s1 * r, t.x + c * tipR, t.y + s * tipR);
      g.lineBetween(t.x + c2 * r, t.y + s2 * r, t.x + c * tipR, t.y + s * tipR);
    }
  }

  private drawRadialRays(
    g: Phaser.GameObjects.Graphics,
    glow: Phaser.GameObjects.Graphics,
    t: TelegraphState,
    color: number,
    p: number,
    blink: number,
    ownerRadius: number,
  ): void {
    const inner = ownerRadius + 3;
    const outer = inner + RADIAL_RAY_LENGTH_PX * (0.35 + 0.65 * p);
    g.lineStyle(1, color, 0.25 + 0.6 * p + 0.15 * blink);
    for (const deg of t.anglesDeg) {
      const rad = deg * DEG2RAD;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      g.lineBetween(t.x + c * inner, t.y + s * inner, t.x + c * outer, t.y + s * outer);
    }
    // 여의주가 빛을 모으는 고리
    glow.lineStyle(1 + Math.round(p * 2), lightenColor(color, 0.4), 0.2 + 0.5 * p + 0.2 * blink);
    glow.strokeCircle(t.x, t.y, inner - 1 + 2 * (1 - p));
  }
}
