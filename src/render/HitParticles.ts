import type * as Phaser from 'phaser';
import { DEPTH } from './depth';
import type { HitSound } from './HitAudio';

export const HIT_POOL_SIZE = 56;
const COUNTS = { normal: 4, skill: 8, kill: 11, hurt: 6 } as const;
const GOLD = [0xffa039, 0xffda67, 0xfff3b0] as const;
const INK = [0x46fff0, 0x74d6ff, 0xdcffff] as const;
const HURT = [0xff7b86, 0xffc8b5, 0xffeeee] as const;

/** 1장에 모아 그리는 월드 좌표 파편. 밀집 구간에서도 고정 크기 슬롯만 재사용한다. */
export class HitParticles {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly pool = Array.from({ length: HIT_POOL_SIZE }, () => ({
    x: 0, y: 0, dx: 0, dy: 0, born: 0, life: 0, distance: 0, size: 0, color: 0, drop: false,
  }));
  private count = 0;
  private cursor = 0;
  get activeCount(): number { return this.count; }

  constructor(scene: Phaser.Scene) {
    this.graphics = scene.add.graphics().setDepth(DEPTH.hitParticles);
  }

  burst(kind: HitSound, characterId: string, x: number, y: number, radius: number,
        dx: number, dy: number, timeMs: number): void {
    const ink = characterId === 'yeonha' && kind !== 'hurt';
    const palette = kind === 'hurt' ? HURT : ink ? INK : GOLD;
    const n = COUNTS[kind];
    const normal = kind === 'normal';
    const reverse = Math.atan2(-dy, -dx);
    // 보통은 입사 방향 반대로 부채꼴, 강타는 가장자리까지 퍼지는 별 모양.
    for (let i = 0; i < n; ++i) {
      const angle = reverse + (normal ? (i - 1.5) * 0.63 : i * Math.PI * 2 / n);
      const p = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % HIT_POOL_SIZE;
      if (p.life === 0) ++this.count;
      p.dx = Math.cos(angle);
      p.dy = Math.sin(angle);
      const rim = radius + 1 + (i % 3);
      p.x = x + p.dx * rim;
      p.y = y + p.dy * rim;
      p.born = timeMs;
      p.life = 150 + (i % 4) * 20;
      p.distance = (normal ? 10 : 16) + (i * 7) % 10;
      p.size = (normal ? 3 : 5) + (i % 3);
      p.color = palette[i % palette.length];
      p.drop = ink && i % 2 === 0;
    }
  }

  render(timeMs: number): void {
    const g = this.graphics;
    g.clear();
    if (!this.count) return;
    for (const p of this.pool) {
      if (!p.life) continue;
      const t = (timeMs - p.born) / p.life;
      if (t >= 1) {
        p.life = 0;
        --this.count;
        continue;
      }
      const travel = p.distance * t * (2 - t);
      const x = p.x + p.dx * travel;
      const y = p.y + p.dy * travel + 5 * t * t;
      const length = p.size * (1 - t);
      const width = length * (p.drop ? 0.31 : 0.21);
      g.fillStyle(p.color, 0.95 * (1 - t * t));
      g.fillTriangle(x - width * p.dy, y + width * p.dx, x + width * p.dy, y - width * p.dx,
        x + p.dx * length, y + p.dy * length);
      if (p.drop) g.fillCircle(x, y, width);
    }
  }

  clear(): void {
    this.cursor = this.count = 0;
    for (const p of this.pool) p.life = 0;
    this.graphics.clear();
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
