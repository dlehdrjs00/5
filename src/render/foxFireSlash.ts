import type * as Phaser from 'phaser';
import { DEG2RAD } from '../sim/geometry';

export interface FoxFireSlash {
  x: number;
  y: number;
  dirDeg: number;
  arcDeg: number;
  range: number;
  color: number;
  duration: number;
}

/**
 * 발동 순간부터 전체 판정 부채꼴을 비추고 안쪽에만 불꽃 꼬리와 칼끝이 지나간다.
 * 방의 그래픽 두 장을 다시 사용한다. 새 스프라이트·트윈이나 틱별 입자 생성을 피한다.
 */
export function drawFoxFireSlash(
  g: Phaser.GameObjects.Graphics, glow: Phaser.GameObjects.Graphics,
  fx: FoxFireSlash, elapsedMs: number, reduced: boolean,
): void {
  const { x, y, range, color } = fx;
  const t = Math.min(1, elapsedMs / fx.duration);
  const span = fx.arcDeg * DEG2RAD;
  const start = fx.dirDeg * DEG2RAD - span / 2;
  const end = start + span;
  const fade = 1 - t ** 3;
  g.fillStyle(color, (reduced ? 0.11 : 0.2) * fade);
  g.slice(x, y, range, start, end, false);
  g.fillPath();
  g.lineStyle(1, 0xffb575, 0.72 * fade);
  g.beginPath();
  g.arc(x, y, range - 0.5, start, end);
  g.strokePath();
  if (reduced) return;

  // 주홍 바탕 위에 길이가 다른 금빛 칼날을 포갠다. 호의 양끝은 뾰족해진다.
  function ribbon(from: number, to: number, radius: number, width: number, tint: number, alpha: number) {
    const n = Math.ceil(36 * (to - from));
    g.fillStyle(tint, fade * alpha);
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const angle = start + span * (from + (to - from) * i / n);
      const px = x + radius * Math.cos(angle), py = y + radius * Math.sin(angle);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    for (let i = n - 1; i > 0; i--) {
      const angle = start + span * (from + (to - from) * i / n);
      const r = radius - width * Math.sin(Math.PI * i / n);
      g.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
    }
    g.closePath();
    g.fillPath();
  }
  const rise = 1 - (1 - t) ** 3;
  const blade = range * (0.85 + 0.14 * rise);
  const tip = 0.22 + 0.78 * rise;
  ribbon(0, 1, blade, 0.31 * range, color, 0.68);
  ribbon(0.04, 0.96, blade, 0.165 * range, 0xff8538, 0.9);
  ribbon(0, 1, blade, 0.075 * range, 0xffde83, 1);
  ribbon(tip * 0.22, tip, blade, 0.05 * range, 0xfffdeb, 1);
  ribbon(0.1 * rise, tip * 0.88, blade * (0.62 + rise * 0.15), 0.038 * range, 0xffad4a, 0.9);

  // 칼등을 따라 비스듬히 흘러내리는 불씨. 원형 적탄과 혼동되지 않도록 가늘고 끝이 긴 모양만 사용한다.
  for (let i = 0; i < 11; i++) {
    const a = start + span * (0.065 + i * 0.078 + rise * 0.085);
    const c = Math.cos(a), s = Math.sin(a);
    const r = blade * (0.42 + ((i * 7) % 11) * 0.044 + 0.09 * rise);
    const px = x + c * r, py = y + s * r;
    const w = 1 + (i % 3), h = w * (3 + 2 * (1 - t));
    glow.fillStyle(i % 2 ? 0xffbb4c : 0xff6c62, fade);
    glow.fillTriangle(px + s * h - c * w, py - c * h - s * w,
      px + c * w, py + s * w, px - c * w, py - s * w);
  }
  const a = start + tip * span;
  const px = x + (blade - 3) * Math.cos(a), py = y + (blade - 3) * Math.sin(a);
  const size = 8 * fade;
  glow.fillStyle(0xffef9f, fade);
  glow.fillTriangle(px - 2, py, px, py - size * 1.6, px + 2, py);
  glow.fillTriangle(px - 2, py, px, py + size * 1.6, px + 2, py);
  glow.fillRect(px - size, py - 1, size * 2, 2);
}
