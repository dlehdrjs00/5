/** 궁극기 바닥 연출. 시전 중심·파동·종료는 시뮬레이션을 따라가고 별도 타이머나 트윈을 두지 않는다. */
import type * as Phaser from 'phaser';
import type { RunSimView, UltimateState } from '../sim/simTypes';
import { elapsedMs } from '../sim/time';
import { hexToNumber, lightenColor } from './colors';
import { DEPTH } from './depth';

type Graphics = Phaser.GameObjects.Graphics;
const TAU = 2 * Math.PI;

export class UltimateLayer {
  private readonly g: Graphics;
  private drawnTick = -1;
  private reduced = false;

  constructor(scene: Phaser.Scene) {
    this.g = scene.add.graphics().setDepth(DEPTH.ultimate);
  }

  render(view: RunSimView, reduced: boolean): void {
    const fx = view.player.ultimate;
    if (!fx || !view.player.alive || view.outcome || view.room.phase !== 'combat') {
      this.clear();
      return;
    }
    // 한 프레임에 여러 틱을 처리하거나 반대로 히트스톱 중 틱이 정지해도 마지막 판정에 맞춘다.
    if (this.drawnTick === view.tick && reduced === this.reduced) return;
    this.g.clear();
    this.drawnTick = view.tick;
    this.reduced = reduced;
    const def = view.data.characters.find(c => c.id === view.characterId)?.ultimate;
    if (!def || def.id !== fx.id) return;

    const time = elapsedMs(view.tick - 1, fx.startTick, view.tickHz);
    const i = Math.max(0, fx.nextPulseIndex - 1);
    const start = def.pulseTimesMs[i];
    const period = (def.pulseTimesMs[i + 1] ?? def.duration) - start;
    const t = Math.min(1, Math.max(0, (time - start) / Math.max(1, period)));
    const color = hexToNumber(def.vfxColor);
    const g = this.g;
    const { x, y, radiusPx: r } = fx;
    const fire = def.type === 'bloom';

    // 바깥 테두리는 실제 반경에 남겨 두고, 파동만 안에서 바깥으로 이동한다.
    g.fillStyle(fire ? 0xb92541 : 0x135eac, reduced ? 0.16 : 0.35);
    g.fillCircle(x, y, r);
    g.lineStyle(5, color, 0.19);
    g.strokeCircle(x, y, r - 2.5);
    g.lineStyle(1.5, lightenColor(color, 0.4), 0.9);
    g.strokeCircle(x, y, r - 0.75);
    if (reduced) return;

    const expansion = 1 - (1 - t) ** 2;
    const wave = r * (0.22 + expansion * 0.76);
    g.lineStyle(fire ? 9 : 5, color, 0.27 * (1 - t));
    g.strokeCircle(x, y, wave - 3);
    g.lineStyle(1.5, fire ? 0xffef96 : 0xe1ffff, 0.9 * (1 - t));
    g.strokeCircle(x, y, wave);

    if (fire) bloom(g, fx, color, i + expansion);
    else downpour(g, fx, color, time);
  }

  clear(): void {
    if (this.drawnTick !== -1) this.g.clear();
    this.drawnTick = -1;
  }

  destroy(): void {
    this.g.destroy();
  }
}

/** 줄기에서 시작해 오른쪽 꽃잎을 접어 감싸고 왼쪽 면에 하이라이트를 남긴다. */
function petal(g: Graphics, x: number, y: number, dx: number, dy: number, tint: number, edge: number): void {
  g.fillStyle(tint, 0.94);
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + dx * 0.35 - dy * 0.28, y + dy * 0.35 + dx * 0.28);
  g.lineTo(x + dx * 0.7 - dy * 0.32, y + dy * 0.7 + dx * 0.32);
  g.lineTo(x + dx - dy * 0.1, y + dy + dx * 0.1);
  g.lineTo(x + dx * 0.8 + dy * 0.16, y + dy * 0.8 - dx * 0.16);
  g.lineTo(x + dx * 0.52 + dy * 0.24, y + dy * 0.52 - dx * 0.24);
  g.closePath();
  g.fillPath();
  g.fillStyle(edge, 0.94);
  g.fillTriangle(x, y, x + dx * 0.54 + dy * 0.23, y + dy * 0.54 - dx * 0.23,
    x + dx * 0.9, y + dy * 0.9);
}

/** 휘어지는 불꽃 꼬리와 금빛 심지를 포개고, 파동 한 번마다 바깥으로 날려 보낸다. */
function bloom(g: Graphics, fx: UltimateState, color: number, phase: number): void {
  const { x, y, radiusPx: r } = fx;
  for (let i = 0; i < 10; ++i) {
    const a = TAU * i / 10 + 0.1 * phase;
    const c = Math.cos(a), s = Math.sin(a);
    // 열 장의 겹꽃. 끝에서 안쪽으로 길게 접어 넣어 우산살처럼 비어 보이는 부분을 남긴다.
    const tip = r * (i % 2 ? 0.8 : 0.96);
    g.fillStyle(i % 2 ? 0xff7056 : color, 0.14);
    g.lineStyle(1, color, 0.56);
    g.beginPath();
    g.moveTo(x + 0.16 * tip * c, y + 0.16 * tip * s);
    for (let j = 1; j < 12; ++j) {
      const angle = j * TAU / 12;
      const d = tip * (0.58 - 0.42 * Math.cos(angle));
      const side = tip * (0.14 * Math.sin(angle) + 0.065 * Math.sin(2 * angle));
      g.lineTo(x + c * d - s * side, y + s * d + c * side);
    }
    g.closePath();
    g.fillPath();
    g.strokePath();

    const t = (phase + (i % 3) / 3) % 1;
    const d = r * (0.4 + t * 0.53);
    const px = x + c * d, py = y + s * d;
    const size = 10 + 12 * Math.sin(t * Math.PI);
    petal(g, px, py, -size * (c - 0.24 * s), -size * (s + 0.24 * c), 0xff623c, color);
    petal(g, px, py, -size * (0.6 * c + 0.22 * s), -size * (0.6 * s - 0.22 * c), 0xffbd45, 0xfff5be);
    const sx = Math.round(px + 3 * c), sy = Math.round(py + 3 * s);
    g.fillStyle(0xfff7bd, 1);
    g.fillRect(sx - 3, sy, 7, 1);
    g.fillRect(sx, sy - 4, 1, 9);
  }
}

/** 빗줄기가 수면에 닿으면 타원 잔물결로 변한다. 고정된 빗방울 위치를 재사용해 깜빡임을 막는다. */
function downpour(g: Graphics, fx: UltimateState, color: number, time: number): void {
  const { x, y, radiusPx: r } = fx;
  for (let i = 0; i < 30; ++i) {
    const a = i * 2.4;
    const d = Math.sqrt((i + 0.5) / 30) * r * 0.84;
    const px = x + d * Math.cos(a), py = y + d * Math.sin(a);
    const t = (time / (480 + i % 4 * 65) + i * 0.37) % 1;
    if (t < 0.6) {
      const h = (0.6 - t) * r * 0.47;
      const u = px + h * 0.21, v = py - h;
      g.fillStyle(i % 3 ? 0xc7ffff : color, 0.86);
      const length = 11 + i % 5 * 2;
      g.fillTriangle(u - 1, v, u + 1, v, u + length * 0.21, v - length);
    } else {
      const k = (t - 0.6) / 0.4;
      const w = 4 + 24 * k;
      g.lineStyle(1, 0x90ffff, 1 - k);
      g.strokeEllipse(px, py, w, w * 0.32, 14);
    }
  }
  // 수국의 네 꽃잎을 2색으로 접어 그린다.
  for (let i = 0; i < 7; ++i) {
    const a = i * TAU / 7 + time * 0.00022;
    const d = r * (0.78 + Math.sin(a * 3) * 0.08);
    const px = x + d * Math.cos(a), py = y + d * Math.sin(a);
    const size = 6 + i % 3;
    for (let j = 0; j < 4; ++j) {
      const b = a + j * TAU / 4;
      const dx = size * Math.cos(b), dy = size * Math.sin(b);
      petal(g, px, py, dx, dy, j % 2 ? color : 0x9eacff, 0xdaffff);
    }
    g.fillStyle(0xfff3b0, 1);
    g.fillRect(Math.round(px) - 1, Math.round(py) - 1, 2, 2);
  }
}
