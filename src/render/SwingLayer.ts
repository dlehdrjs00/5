/**
 * 근접 휘두르기(sector) 레이어 — player.swing 을 Graphics 부채꼴로 그린다.
 *
 * - 원점(x, y)·방향(dirDeg, 첫 접촉 보정 포함)·호(arcDeg)·사거리(rangePx)·색(weapon color)은 SwingState 그대로.
 * - 활성 시간(startTick ≤ tick < endTick) 동안 칼끝 빛이 호를 따라 쓸고 지나가며 옅어진다.
 * - 활성 시간이 아주 짧은 무기(100ms)도 보이도록 끝난 뒤 잠깐(잔상) 페이드한다.
 * - 무기 vfx 이름으로 모양 변형: crossingFans(양쪽에서 교차), jadeRing(360° 회전 고리),
 *   crescentSlash(초승달 띠), parasolSweep(기본 부채꼴). 이름 목록은 textureKeys.ts 의 WeaponVfx 를 공유하고,
 *   목록에 없는 이름은 기본 부채꼴로 그린다 (부팅 때 AssetLoader 가 경고).
 */
import * as Phaser from 'phaser';
import type { GameData } from '../types/gameData';
import type { RunSimView, SwingState } from '../sim/simTypes';
import { DEG2RAD } from '../sim/geometry';
import { WeaponVfx } from '../systems/textureKeys';
import { DEPTH } from './depth';
import { RENDER_COLORS, hexToNumber, lightenColor } from './colors';

/** 휘두르기가 끝난 뒤 잔상 시간(ms) */
const AFTERGLOW_MS = 110;
/** 쓸고 지나가는 칼끝 빛의 폭 (호 대비 비율) */
const SWEEP_WIDTH_RATIO = 0.32;

type SwingStyle = 'sweep' | 'crossing' | 'ring' | 'crescent';

interface SwingRecord {
  startTick: number;
  endTick: number;
  dirDeg: number;
  arcDeg: number;
  rangePx: number;
  x: number;
  y: number;
  color: number;
  style: SwingStyle;
  /** 마지막으로 본 진행도 (잔상용) */
  progress: number;
  /** 화면에서 사라진 시각 (null = 아직 활성) */
  endedAtMs: number | null;
}

/** 근접 무기 vfx 이름 → 휘두르기 모양 */
const SWING_STYLE_BY_VFX: ReadonlyMap<string, SwingStyle> = new Map<string, SwingStyle>([
  [WeaponVfx.parasolSweep, 'sweep'],
  [WeaponVfx.crossingFans, 'crossing'],
  [WeaponVfx.jadeRing, 'ring'],
  [WeaponVfx.crescentSlash, 'crescent'],
]);

function styleForVfx(vfx: string | undefined): SwingStyle {
  return (vfx !== undefined ? SWING_STYLE_BY_VFX.get(vfx) : undefined) ?? 'sweep';
}

export class SwingLayer {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly glow: Phaser.GameObjects.Graphics;
  private readonly vfxByWeapon = new Map<string, string>();
  private current: SwingRecord | null = null;
  private fading: SwingRecord[] = [];
  private destroyed = false;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>) {
    this.gfx = scene.add.graphics().setDepth(DEPTH.swing);
    this.glow = scene.add.graphics().setDepth(DEPTH.swing + 0.5);
    this.glow.setBlendMode(Phaser.BlendModes.ADD);
    for (const w of data.weapons) this.vfxByWeapon.set(w.id, w.vfx);
  }

  render(view: RunSimView, timeMs: number): void {
    if (this.destroyed) return;
    this.track(view.player.swing, view.tick, timeMs);
    const g = this.gfx;
    const glow = this.glow;
    g.clear();
    glow.clear();
    // 잔상
    const alive: SwingRecord[] = [];
    for (const rec of this.fading) {
      const k = rec.endedAtMs === null ? 0 : (timeMs - rec.endedAtMs) / AFTERGLOW_MS;
      if (k >= 1) continue;
      alive.push(rec);
      this.drawSwing(g, glow, rec, 1, 0.55 * (1 - k));
    }
    this.fading = alive;
    // 활성
    if (this.current !== null) this.drawSwing(g, glow, this.current, this.current.progress, 1);
  }

  /** 방 전환 시 잔상 제거 */
  clear(): void {
    this.current = null;
    this.fading = [];
    if (!this.destroyed) {
      this.gfx.clear();
      this.glow.clear();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.gfx.destroy();
    this.glow.destroy();
  }

  // -------------------------------------------------------------------------

  private track(swing: SwingState | null, tick: number, timeMs: number): void {
    const cur = this.current;
    if (swing === null) {
      if (cur !== null) this.retire(cur, timeMs);
      return;
    }
    if (cur === null || cur.startTick !== swing.startTick) {
      if (cur !== null) this.retire(cur, timeMs);
      this.current = {
        startTick: swing.startTick,
        endTick: swing.endTick,
        dirDeg: swing.dirDeg,
        arcDeg: swing.arcDeg,
        rangePx: swing.rangePx,
        x: swing.x,
        y: swing.y,
        color: hexToNumber(swing.color),
        style: styleForVfx(this.vfxByWeapon.get(swing.weaponId)),
        progress: 0,
        endedAtMs: null,
      };
    }
    const rec = this.current;
    if (rec === null) return;
    // swingFollowsPosition: 원점은 매 틱 플레이어 중심
    rec.x = swing.x;
    rec.y = swing.y;
    rec.dirDeg = swing.dirDeg;
    const total = Math.max(1, swing.endTick - swing.startTick);
    rec.progress = Math.min(1, Math.max(0, (tick - swing.startTick) / total));
  }

  private retire(rec: SwingRecord, timeMs: number): void {
    rec.endedAtMs = timeMs;
    this.fading.push(rec);
    this.current = null;
  }

  private drawSwing(
    g: Phaser.GameObjects.Graphics,
    glow: Phaser.GameObjects.Graphics,
    rec: SwingRecord,
    progress: number,
    alphaMul: number,
  ): void {
    const fade = alphaMul * (1 - 0.45 * progress);
    const light = lightenColor(rec.color, 0.45);
    const r = Math.max(2, rec.rangePx);
    const full = rec.arcDeg >= 360;
    const half = (Math.min(360, rec.arcDeg) / 2) * DEG2RAD;
    const center = rec.dirDeg * DEG2RAD;
    const start = center - half;
    const end = center + half;
    const arc = end - start;

    // 바탕 부채꼴
    if (rec.style === 'crescent') {
      this.band(g, rec.x, rec.y, r * 0.55, r, start, end, rec.color, 0.22 * fade, full);
    } else if (full) {
      g.fillStyle(rec.color, 0.16 * fade);
      g.fillCircle(rec.x, rec.y, r);
    } else {
      g.fillStyle(rec.color, 0.18 * fade);
      g.slice(rec.x, rec.y, r, start, end, false);
      g.fillPath();
    }

    // 바깥 호 (칼날 궤적)
    g.lineStyle(2, light, 0.75 * fade);
    g.beginPath();
    if (full) g.arc(rec.x, rec.y, r - 1, 0, Math.PI * 2, false);
    else g.arc(rec.x, rec.y, r - 1, start, end, false);
    g.strokePath();

    // 쓸고 지나가는 칼끝 빛
    const sweepW = full ? Math.PI * 0.6 : arc * SWEEP_WIDTH_RATIO;
    const sweeps: Array<[number, number]> = [];
    switch (rec.style) {
      case 'crossing': {
        const a = start + (arc - sweepW) * progress;
        const b = end - sweepW - (arc - sweepW) * progress;
        sweeps.push([a, a + sweepW], [b, b + sweepW]);
        break;
      }
      case 'ring': {
        const a = center + Math.PI * 2 * progress;
        sweeps.push([a - sweepW / 2, a + sweepW / 2]);
        break;
      }
      default: {
        const a = start + (arc - sweepW) * progress;
        sweeps.push([a, a + sweepW]);
        break;
      }
    }
    for (const [a0, a1] of sweeps) {
      glow.fillStyle(light, 0.42 * fade);
      if (rec.style === 'crescent') this.band(glow, rec.x, rec.y, r * 0.55, r, a0, a1, light, 0.42 * fade, false);
      else {
        glow.slice(rec.x, rec.y, r, a0, a1, false);
        glow.fillPath();
      }
      // 칼끝 선
      const tipA = a1;
      glow.lineStyle(1, RENDER_COLORS.white, 0.8 * fade);
      glow.lineBetween(
        rec.x + Math.cos(tipA) * r * 0.35,
        rec.y + Math.sin(tipA) * r * 0.35,
        rec.x + Math.cos(tipA) * r,
        rec.y + Math.sin(tipA) * r,
      );
    }
  }

  /** 반지름 r0~r1 사이 띠(초승달) 채우기 */
  private band(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    r0: number,
    r1: number,
    a0: number,
    a1: number,
    color: number,
    alpha: number,
    full: boolean,
  ): void {
    const from = full ? 0 : a0;
    const to = full ? Math.PI * 2 : a1;
    const steps = Math.max(6, Math.ceil(((to - from) / Math.PI) * 16));
    const pts: Phaser.Types.Math.Vector2Like[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = from + ((to - from) * i) / steps;
      pts.push({ x: x + Math.cos(a) * r1, y: y + Math.sin(a) * r1 });
    }
    for (let i = steps; i >= 0; i--) {
      const a = from + ((to - from) * i) / steps;
      pts.push({ x: x + Math.cos(a) * r0, y: y + Math.sin(a) * r0 });
    }
    g.fillStyle(color, alpha);
    g.fillPoints(pts, true);
  }
}
