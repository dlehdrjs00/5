/**
 * VFX 레이어 — 일회성 연출 전용 (시뮬레이션 상태를 절대 바꾸지 않는다).
 *
 * - 파티클: Phaser 3.60+ API (scene.add.particles(x, y, key, config) → ParticleEmitter).
 *   자주 쓰는 효과는 상시 이미터 하나를 두고 버스트마다 particleTint 를 바꿔 explode(n, x, y) 한다.
 *   (static tint 는 방출 시점에만 적용되므로 이미 날아가는 입자 색은 바뀌지 않는다)
 * - 도형 효과(고리/원판/광선): Graphics 한 장에 매 프레임 다시 그린다.
 * - 스프라이트 효과(수국 개화·물기둥·파문): 이미지 + 트윈, 끝나면 destroy.
 * - 데미지 숫자: Phaser Text 풀 (Galmuri11, resolution 4), 위로 떠오르며 페이드.
 * - 화면 플래시: 방 전체 사각형의 알파 감쇠.
 */
import * as Phaser from 'phaser';
import type { PlayerState } from '../sim/simTypes';
import { TextureKeys } from '../systems/textureKeys';
import { drawFoxFireSlash, type FoxFireSlash } from './foxFireSlash';
import { DEPTH } from './depth';
import { RENDER_COLORS, lightenColor } from './colors';
import { textureOr } from './textures';

/** 데미지 숫자 글꼴 (UI 와 같은 픽셀 폰트) */
const NUMBER_FONT_FAMILY = 'Galmuri11, monospace';
/** 월드 6px = 화면 12px (카메라 2배) — Galmuri11 이 선명한 12px 배수 */
const NUMBER_FONT_SIZE_PX = 6;
const NUMBER_RESOLUTION = 4;
const NUMBER_POOL_MAX = 32;
const NUMBER_DURATION_MS = 650;
const NUMBER_RISE_PX = 14;

/** 파티클 이미터별 최대 입자 수 (안전 상한) */
const MAX_PARTICLES = 320;

type ShapeKind = 'ring' | 'disc' | 'rays';

interface ShapeFx {
  kind: ShapeKind;
  x: number;
  y: number;
  r0: number;
  r1: number;
  color: number;
  alpha: number;
  width: number;
  startMs: number;
  durationMs: number;
  additive: boolean;
  /** rays 전용 */
  count: number;
  angleOffsetRad: number;
}

interface NumberFx {
  text: Phaser.GameObjects.Text;
  x: number;
  y: number;
  vx: number;
  startMs: number;
  active: boolean;
}

export interface RingOptions {
  width?: number;
  alpha?: number;
  additive?: boolean;
}

export class VfxLayer {
  private readonly scene: Phaser.Scene;
  private readonly roomW: number;
  private readonly roomH: number;
  private timeMs = 0;

  private readonly shapeGfx: Phaser.GameObjects.Graphics;
  private readonly glowGfx: Phaser.GameObjects.Graphics;
  private shapes: ShapeFx[] = [];
  private windColor = 0xffffff;
  private slash: (FoxFireSlash & { startMs: number }) | null = null;

  private readonly sparkEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly petalEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly dropletEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly puffEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly twinkleEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly ambientEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly emitters: Phaser.GameObjects.Particles.ParticleEmitter[];

  private readonly transient = new Set<Phaser.GameObjects.Image>();
  private readonly numbers: NumberFx[] = [];
  private readonly flash: Phaser.GameObjects.Rectangle;
  private flashStartMs = 0;
  private reducedMotion = false;
  private flashDurationMs = 0;
  private flashPeak = 0;
  private destroyed = false;

  constructor(scene: Phaser.Scene, roomW: number, roomH: number) {
    this.scene = scene;
    this.roomW = roomW;
    this.roomH = roomH;

    this.shapeGfx = scene.add.graphics().setDepth(DEPTH.vfx);
    this.glowGfx = scene.add.graphics().setDepth(DEPTH.vfx + 0.5);
    this.glowGfx.setBlendMode(Phaser.BlendModes.ADD);

    const tint = { width: 4, height: 4, color: RENDER_COLORS.white, shape: 'circle' as const };
    const sparkKey = textureOr(scene, TextureKeys.vfxSpark, tint);
    const petalKey = textureOr(scene, TextureKeys.vfxPetal, { ...tint, width: 6, height: 6, shape: 'diamond' });
    const dropKey = textureOr(scene, TextureKeys.vfxDroplet, { ...tint, width: 5, height: 6, shape: 'ellipse' });
    const splashKey = textureOr(scene, TextureKeys.vfxSplash, { ...tint, width: 16, height: 16, shape: 'ring' });
    const rainKey = textureOr(scene, TextureKeys.vfxRain, { ...tint, width: 2, height: 8, shape: 'rect' });

    this.sparkEmitter = scene.add.particles(0, 0, sparkKey, {
      emitting: false,
      speed: { min: 30, max: 105 },
      angle: { min: 0, max: 360 },
      lifespan: { min: 160, max: 320 },
      scale: { start: 1, end: 0 },
      alpha: { start: 1, end: 0 },
      tint: RENDER_COLORS.white,
      maxParticles: MAX_PARTICLES,
    });
    this.petalEmitter = scene.add.particles(0, 0, petalKey, {
      emitting: false,
      speed: { min: 16, max: 70 },
      angle: { min: 0, max: 360 },
      lifespan: { min: 420, max: 780 },
      rotate: { min: 0, max: 360 },
      gravityY: 30,
      scale: { start: 1, end: 0.5 },
      alpha: { start: 1, end: 0 },
      tint: RENDER_COLORS.white,
      maxParticles: MAX_PARTICLES,
    });
    this.dropletEmitter = scene.add.particles(0, 0, dropKey, {
      emitting: false,
      speed: { min: 45, max: 125 },
      angle: { min: 225, max: 315 },
      lifespan: { min: 340, max: 600 },
      gravityY: 300,
      scale: { start: 1, end: 0.5 },
      alpha: { start: 1, end: 0.15 },
      tint: RENDER_COLORS.white,
      maxParticles: MAX_PARTICLES,
    });
    this.puffEmitter = scene.add.particles(0, 0, splashKey, {
      emitting: false,
      speed: { min: 6, max: 28 },
      angle: { min: 0, max: 360 },
      lifespan: { min: 260, max: 420 },
      scale: { start: 0.3, end: 1 },
      alpha: { start: 0.85, end: 0 },
      tint: RENDER_COLORS.white,
      maxParticles: MAX_PARTICLES,
    });
    this.twinkleEmitter = scene.add.particles(0, 0, sparkKey, {
      emitting: false,
      speed: { min: 0, max: 8 },
      angle: { min: 0, max: 360 },
      lifespan: { min: 420, max: 820 },
      gravityY: -12,
      scale: { start: 1.6, end: 0 },
      alpha: { start: 1, end: 0 },
      tint: RENDER_COLORS.white,
      maxParticles: MAX_PARTICLES,
    });
    // 수면 아래 거울 미궁: 여우비가 거슬러 오른다 (빗줄기 그림을 뒤집어 밝은 끝이 위로)
    const rainTop = roomH * 0.15;
    const rainBottom = roomH * 1.05;
    const rainZone: Phaser.Types.GameObjects.Particles.RandomZoneSource = {
      getRandomPoint: (point) => {
        point.x = Phaser.Math.FloatBetween(0, roomW);
        point.y = Phaser.Math.FloatBetween(rainTop, rainBottom);
      },
    };
    this.ambientEmitter = scene.add.particles(0, 0, rainKey, {
      emitting: true,
      frequency: 150,
      quantity: 1,
      speedX: { min: -5, max: 5 },
      speedY: { min: -72, max: -42 },
      lifespan: { min: 1500, max: 2600 },
      rotate: 180,
      alpha: { values: [0, 0.32, 0.26, 0] },
      tint: RENDER_COLORS.ambientRain,
      emitZone: { type: 'random', source: rainZone },
      maxParticles: 64,
    });

    this.sparkEmitter.setDepth(DEPTH.vfx + 1);
    this.petalEmitter.setDepth(DEPTH.vfx + 1);
    this.dropletEmitter.setDepth(DEPTH.vfx + 1);
    this.puffEmitter.setDepth(DEPTH.vfx);
    this.twinkleEmitter.setDepth(DEPTH.vfx + 2);
    this.ambientEmitter.setDepth(DEPTH.ambient);
    this.emitters = [
      this.sparkEmitter,
      this.petalEmitter,
      this.dropletEmitter,
      this.puffEmitter,
      this.twinkleEmitter,
      this.ambientEmitter,
    ];

    this.flash = scene.add.rectangle(0, 0, roomW, roomH, RENDER_COLORS.white, 1);
    this.flash.setOrigin(0, 0);
    this.flash.setDepth(DEPTH.screenFlash);
    this.flash.setAlpha(0);
    this.flash.setVisible(false);
  }

  // -------------------------------------------------------------------------
  // 파티클
  // -------------------------------------------------------------------------

  /** 타격 불꽃 */
  sparks(x: number, y: number, color: number, count: number): void {
    this.burst(this.sparkEmitter, x, y, color, count);
  }

  /** 벚꽃잎 버스트 (탄 제거·참격) */
  petals(x: number, y: number, color: number, count: number): void {
    this.burst(this.petalEmitter, x, y, color, count);
  }

  /** 위로 튀는 물방울 (물기둥·착지) */
  droplets(x: number, y: number, color: number, count: number): void {
    this.burst(this.dropletEmitter, x, y, color, count);
  }

  /** 퍼지는 물안개 (적 처치) */
  puff(x: number, y: number, color: number, count: number): void {
    this.burst(this.puffEmitter, x, y, color, count);
  }

  /** 반짝임. spread > 0 이면 그 반경 안 여러 지점에서 */
  twinkles(x: number, y: number, color: number, count: number, spreadPx = 0): void {
    if (this.destroyed || count <= 0) return;
    if (spreadPx <= 0) {
      this.burst(this.twinkleEmitter, x, y, color, count);
      return;
    }
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * spreadPx;
      this.burst(this.twinkleEmitter, x + Math.cos(a) * r, y + Math.sin(a) * r, color, 1);
    }
  }

  /** 참격은 발동 시점의 원점과 방향을 유지한다. */
  foxFireSlash(fx: FoxFireSlash): void {
    this.slash = { ...fx, startMs: this.timeMs };
    if (!this.reducedMotion) this.petals(fx.x, fx.y, fx.color, 6);
  }

  /** 회피나 궁극기로 취소한 참격의 판정 영역은 더 그리지 않는다. */
  cancelSlash(): void {
    this.slash = null;
  }

  dodge(x: number, y: number, color: number): void {
    this.cancelSlash();
    if (this.reducedMotion) return;
    this.windColor = lightenColor(color, 0.55);
    this.ring(x, y, 5, 18, this.windColor, 180, { width: 1, additive: true });
    this.puff(x, y, color, 3);
  }

  setAmbientRain(enabled: boolean): void {
    if (this.destroyed) return;
    if (enabled) this.ambientEmitter.start();
    else this.ambientEmitter.stop();
  }

  // -------------------------------------------------------------------------
  // 도형 효과
  // -------------------------------------------------------------------------

  /** 반경 r0 → r1 로 퍼지며 사라지는 고리 */
  ring(x: number, y: number, r0: number, r1: number, color: number, durationMs: number, opts: RingOptions = {}): void {
    this.addShape('ring', x, y, r0, r1, color, durationMs, opts.alpha ?? 0.9, opts.width ?? 2, opts.additive ?? false, 0, 0);
  }

  /** 퍼지며 옅어지는 원판 */
  disc(x: number, y: number, r0: number, r1: number, color: number, durationMs: number, alpha = 0.5, additive = true): void {
    this.addShape('disc', x, y, r0, r1, color, durationMs, alpha, 0, additive, 0, 0);
  }

  /** 중심에서 바깥으로 뻗는 광선 */
  rays(x: number, y: number, r0: number, r1: number, color: number, count: number, durationMs: number, angleOffsetDeg = 0): void {
    this.addShape('rays', x, y, r0, r1, color, durationMs, 0.9, 1, true, Math.max(1, count), (angleOffsetDeg * Math.PI) / 180);
  }

  // -------------------------------------------------------------------------
  // 스프라이트 효과
  // -------------------------------------------------------------------------

  /** 텍스처 하나가 커지며 사라지는 효과 (파문·개화) — 크기는 지름(px) 기준 */
  expandSprite(
    x: number,
    y: number,
    key: string,
    color: number,
    fromDiameter: number,
    toDiameter: number,
    durationMs: number,
    opts: { alpha?: number; additive?: boolean; ease?: string; spinDeg?: number; depth?: number } = {},
  ): void {
    if (this.destroyed) return;
    const tex = textureOr(this.scene, key, { width: 16, height: 16, color: RENDER_COLORS.white, shape: 'ring' });
    const img = this.scene.add.image(x, y, tex);
    const base = Math.max(1, img.width);
    img.setTint(color);
    img.setDepth(opts.depth ?? DEPTH.vfx);
    img.setScale(fromDiameter / base);
    img.setAlpha(opts.alpha ?? 1);
    if (opts.additive === true) img.setBlendMode(Phaser.BlendModes.ADD);
    this.transient.add(img);
    this.scene.tweens.add({
      targets: img,
      scale: toDiameter / base,
      alpha: 0,
      angle: opts.spinDeg ?? 0,
      duration: durationMs,
      ease: opts.ease ?? 'Cubic.easeOut',
      onComplete: () => this.releaseTransient(img),
    });
  }

  /** 수국이 피었다 지는 효과 */
  bloom(x: number, y: number, color: number, diameter: number, durationMs: number): void {
    if (this.destroyed) return;
    const tex = textureOr(this.scene, TextureKeys.vfxHydrangea, { width: 24, height: 24, color: RENDER_COLORS.white, shape: 'circle' });
    const img = this.scene.add.image(x, y, tex);
    const base = Math.max(1, img.width);
    const scale = diameter / base;
    img.setTint(lightenColor(color, 0.25));
    img.setDepth(DEPTH.vfx);
    img.setScale(scale * 0.2);
    img.setAlpha(0.95);
    this.transient.add(img);
    this.scene.tweens.add({
      targets: img,
      scale,
      angle: 25,
      duration: Math.round(durationMs * 0.4),
      ease: 'Back.easeOut',
      onComplete: () => {
        if (!img.active) return;
        this.scene.tweens.add({
          targets: img,
          alpha: 0,
          scale: scale * 1.1,
          duration: Math.round(durationMs * 0.6),
          ease: 'Sine.easeIn',
          onComplete: () => this.releaseTransient(img),
        });
      },
    });
  }

  /** 솟는 물기둥 (지면 폭발) */
  splashColumn(x: number, y: number, color: number, radiusPx: number): void {
    if (this.destroyed) return;
    const tex = textureOr(this.scene, TextureKeys.vfxSplash, { width: 16, height: 16, color: RENDER_COLORS.white, shape: 'ring' });
    const img = this.scene.add.image(x, y, tex);
    const base = Math.max(1, img.width);
    img.setOrigin(0.5, 0.9);
    img.setTint(lightenColor(color, 0.2));
    img.setDepth(DEPTH.vfx);
    img.setScale((radiusPx * 0.8) / base, (radiusPx * 0.4) / base);
    this.transient.add(img);
    this.scene.tweens.add({
      targets: img,
      scaleX: (radiusPx * 1.3) / base,
      scaleY: (radiusPx * 2.6) / base,
      alpha: 0,
      duration: 420,
      ease: 'Cubic.easeOut',
      onComplete: () => this.releaseTransient(img),
    });
  }

  // -------------------------------------------------------------------------
  // 데미지 숫자 / 화면 플래시
  // -------------------------------------------------------------------------

  /** 데미지 숫자. offsetIndex 로 같은 순간 여러 개를 엇갈리게 배치 */
  damageNumber(x: number, y: number, amount: number, color: string, bold: boolean, offsetIndex = 0): void {
    if (this.destroyed) return;
    const fx = this.acquireNumber();
    const text = fx.text;
    const label = String(Math.round(amount));
    const style = bold ? 'bold' : 'normal';
    let rendered = false;
    if (text.style.fontStyle !== style) {
      text.setFontStyle(style);
      rendered = true;
    }
    if (text.style.color !== color) {
      text.setColor(color);
      rendered = true;
    }
    if (text.text !== label) {
      text.setText(label);
      rendered = true;
    }
    // 같은 문자열이라도 폰트가 늦게 로드되었을 수 있으므로 한 번은 다시 그린다
    if (!rendered) text.updateText();
    const side = offsetIndex % 2 === 0 ? 1 : -1;
    const step = Math.ceil(offsetIndex / 2);
    fx.x = x + side * step * 5;
    fx.y = y - offsetIndex * 3;
    fx.vx = side * (offsetIndex === 0 ? 0 : 4);
    fx.startMs = this.timeMs;
    fx.active = true;
    text.setPosition(Math.round(fx.x), Math.round(fx.y));
    text.setAlpha(1);
    text.setScale(1.35);
    text.setVisible(true);
  }

  setReducedMotion(reduced: boolean): void {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    if (reduced) this.flash.setVisible(false).setAlpha(0);
  }

  /** 방 전체를 color 로 번쩍 (peakAlpha 에서 0 까지 감쇠) */
  screenFlash(color: number, peakAlpha: number, durationMs: number): void {
    if (this.destroyed || this.reducedMotion) return;
    this.flash.setFillStyle(color, 1);
    this.flashPeak = Math.min(1, Math.max(0, peakAlpha));
    this.flashStartMs = this.timeMs;
    this.flashDurationMs = Math.max(1, durationMs);
    this.flash.setAlpha(this.flashPeak);
    this.flash.setVisible(true);
  }

  // -------------------------------------------------------------------------
  // 수명
  // -------------------------------------------------------------------------

  update(dtMs: number, player: Readonly<PlayerState>): void {
    if (this.destroyed) return;
    this.timeMs += dtMs;
    this.drawShapes(player);
    this.updateNumbers();
    if (this.flash.visible) {
      const k = (this.timeMs - this.flashStartMs) / this.flashDurationMs;
      if (k >= 1) {
        this.flash.setVisible(false);
        this.flash.setAlpha(0);
      } else {
        this.flash.setAlpha(this.flashPeak * (1 - k) * (1 - k));
      }
    }
  }

  /** 방 전환 시: 진행 중인 일회성 효과를 모두 지운다 (상시 여우비는 유지) */
  clearTransient(): void {
    if (this.destroyed) return;
    this.slash = null;
    this.shapes = [];
    this.shapeGfx.clear();
    this.glowGfx.clear();
    for (const emitter of this.emitters) {
      if (emitter !== this.ambientEmitter) emitter.killAll();
    }
    for (const img of this.transient) {
      this.scene.tweens.killTweensOf(img);
      img.destroy();
    }
    this.transient.clear();
    for (const fx of this.numbers) {
      fx.active = false;
      fx.text.setVisible(false);
    }
    this.flash.setVisible(false);
    this.flash.setAlpha(0);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.clearTransient();
    this.destroyed = true;
    for (const emitter of this.emitters) emitter.destroy();
    for (const fx of this.numbers) fx.text.destroy();
    this.numbers.length = 0;
    this.shapeGfx.destroy();
    this.glowGfx.destroy();
    this.flash.destroy();
  }

  // -------------------------------------------------------------------------

  private burst(emitter: Phaser.GameObjects.Particles.ParticleEmitter, x: number, y: number, color: number, count: number): void {
    if (this.destroyed || count <= 0) return;
    emitter.particleTint = color;
    emitter.explode(Math.round(count), x, y);
  }

  private addShape(
    kind: ShapeKind,
    x: number,
    y: number,
    r0: number,
    r1: number,
    color: number,
    durationMs: number,
    alpha: number,
    width: number,
    additive: boolean,
    count: number,
    angleOffsetRad: number,
  ): void {
    if (this.destroyed) return;
    this.shapes.push({
      kind,
      x,
      y,
      r0,
      r1,
      color,
      alpha,
      width,
      startMs: this.timeMs,
      durationMs: Math.max(1, durationMs),
      additive,
      count,
      angleOffsetRad,
    });
  }

  /** 실제 이동 거리를 사용해 벽에 막힌 상태에서는 바람이 벽 너머로 뻗지 않게 한다. */
  private drawWind(player: Readonly<PlayerState>): void {
    const d = player.dodge;
    if (!d || this.reducedMotion) return;
    const dx = player.x - d.startX, dy = player.y - d.startY;
    const length = Math.hypot(dx, dy);
    if (length < 12) return;
    const nx = -dy / length, ny = dx / length;
    const g = this.glowGfx;
    g.fillStyle(this.windColor, 0.72);
    for (const side of [-1, 1]) {
      const x = player.x + nx * side * 6, y = player.y + ny * side * 6;
      const width = side * 2;
      const stretch = side > 0 ? 0.72 : 1;
      g.fillTriangle(x, y, x + nx * width, y + ny * width, x - dx * stretch, y - dy * stretch);
    }
  }

  private drawShapes(player: Readonly<PlayerState>): void {
    const normal = this.shapeGfx;
    const glow = this.glowGfx;
    normal.clear();
    glow.clear();
    this.drawWind(player);
    if (this.slash !== null) {
      // 히트스톱 중에도 불꽃은 흐르지만 실제 판정이 남아 있는 동안 호의 윤곽은 남긴다.
      const elapsed = this.timeMs - this.slash.startMs;
      const age = player.skill?.type === 'slash' ? Math.min(elapsed, this.slash.duration * 0.86) : elapsed;
      if (age >= this.slash.duration) this.slash = null;
      else drawFoxFireSlash(normal, glow, this.slash, age, this.reducedMotion);
    }
    if (this.shapes.length === 0) return;
    const alive: ShapeFx[] = [];
    for (const s of this.shapes) {
      const k = (this.timeMs - s.startMs) / s.durationMs;
      if (k >= 1) continue;
      alive.push(s);
      const t = Math.max(0, k);
      const ease = 1 - (1 - t) * (1 - t);
      const r = s.r0 + (s.r1 - s.r0) * ease;
      const a = s.alpha * (1 - t);
      const g = s.additive ? glow : normal;
      switch (s.kind) {
        case 'ring':
          g.lineStyle(Math.max(1, s.width * (1 - t * 0.5)), s.color, a);
          g.strokeCircle(s.x, s.y, Math.max(0.5, r));
          break;
        case 'disc':
          g.fillStyle(s.color, a);
          g.fillCircle(s.x, s.y, Math.max(0.5, r));
          break;
        case 'rays': {
          g.lineStyle(s.width, s.color, a);
          const inner = s.r0 + (s.r1 - s.r0) * Math.max(0, ease - 0.35);
          for (let i = 0; i < s.count; i++) {
            const ang = s.angleOffsetRad + (i / s.count) * Math.PI * 2;
            const c = Math.cos(ang);
            const sn = Math.sin(ang);
            g.lineBetween(s.x + c * inner, s.y + sn * inner, s.x + c * r, s.y + sn * r);
          }
          break;
        }
      }
    }
    this.shapes = alive;
  }

  private acquireNumber(): NumberFx {
    for (const fx of this.numbers) {
      if (!fx.active) return fx;
    }
    if (this.numbers.length < NUMBER_POOL_MAX) {
      const text = this.scene.add.text(0, 0, '', {
        fontFamily: NUMBER_FONT_FAMILY,
        fontSize: `${NUMBER_FONT_SIZE_PX}px`,
        color: RENDER_COLORS.numberDefault,
        stroke: RENDER_COLORS.numberStroke,
        strokeThickness: 1,
        resolution: NUMBER_RESOLUTION,
      });
      text.setOrigin(0.5, 1);
      text.setDepth(DEPTH.number);
      text.setVisible(false);
      const fx: NumberFx = { text, x: 0, y: 0, vx: 0, startMs: 0, active: false };
      this.numbers.push(fx);
      return fx;
    }
    // 풀이 가득 차면 가장 오래된 숫자를 재사용
    let oldest = this.numbers[0] as NumberFx;
    for (const fx of this.numbers) {
      if (fx.startMs < oldest.startMs) oldest = fx;
    }
    return oldest;
  }

  private updateNumbers(): void {
    for (const fx of this.numbers) {
      if (!fx.active) continue;
      const k = (this.timeMs - fx.startMs) / NUMBER_DURATION_MS;
      if (k >= 1) {
        fx.active = false;
        fx.text.setVisible(false);
        continue;
      }
      const rise = NUMBER_RISE_PX * (1 - (1 - k) * (1 - k));
      fx.text.setPosition(Math.round(fx.x + fx.vx * k), Math.round(fx.y - rise));
      fx.text.setScale(k < 0.15 ? 1.35 - (k / 0.15) * 0.35 : 1);
      fx.text.setAlpha(k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45);
    }
  }

  private releaseTransient(img: Phaser.GameObjects.Image): void {
    this.transient.delete(img);
    if (img.active) img.destroy();
  }

  /** 방 크기 (외부 연출 계산용) */
  get bounds(): { width: number; height: number } {
    return { width: this.roomW, height: this.roomH };
  }
}
