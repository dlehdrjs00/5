import type * as Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import { DEG2RAD } from '../src/sim/geometry';
import {
  clearCombatantsForTest, enterRoomForTest, makeInput, simState, spawnEnemyForTest,
} from '../src/sim/testSupport';
import { SwingLayer } from '../src/render/SwingLayer';
import { drawFoxFireSlash } from '../src/render/foxFireSlash';
import type { GameData } from '../src/types/gameData';

vi.mock('phaser', () => ({ BlendModes: { ADD: 1 } }));

function graphics() {
  return {
    setDepth: vi.fn().mockReturnThis(), setBlendMode: vi.fn(), clear: vi.fn(), destroy: vi.fn(),
    fillStyle: vi.fn(), fillPath: vi.fn(), fillRect: vi.fn(), fillTriangle: vi.fn(), slice: vi.fn(),
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), lineBetween: vi.fn(),
    lineStyle: vi.fn(), arc: vi.fn(), strokePath: vi.fn(),
  };
}

describe('소하 근접 부채꼴 렌더링', () => {
  it('장우산을 휘두른 다음 틱에 첫 접촉 조준이 바뀌면 배경과 칼날을 함께 돌린다', () => {
    const data = structuredClone(raw) as unknown as GameData;
    const base = graphics(), glow = graphics();
    const scene = { add: { graphics: vi.fn().mockReturnValueOnce(base).mockReturnValueOnce(glow) } };
    const layer = new SwingLayer(scene as unknown as Phaser.Scene, data);
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 4242 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    const p = simState(sim).player;
    const enemy = spawnEnemyForTest(sim, 'rain_haechi', p.x + 100, p.y, { frozen: true });
    p.facingDeg = 0;
    sim.step(makeInput({ attackPressed: true }));
    const first = p.swing!;
    layer.render(sim, 0);
    expect(first.dirDeg).toBe(0);
    // 반각 68°에 반지름 12px인 적이 81°로 접근. +6° 보정으로 첫 접촉한다.
    enemy.x = p.x + 58 * Math.cos(81 * DEG2RAD);
    enemy.y = p.y + 58 * Math.sin(81 * DEG2RAD);
    sim.step(makeInput());
    expect(p.swing).toBe(first);
    expect(first.dirDeg).toBe(6);
    expect(first.hitUids).toContain(enemy.uid);
    layer.render(sim, 17);
    for (const draw of [base.slice, base.arc]) {
      const [before, after] = draw.mock.calls;
      for (const angle of [3, 4]) expect(after[angle] - before[angle]).toBeCloseTo(6 * DEG2RAD);
    }
    layer.destroy();
  });

  it.each([false, true])('전방 참격의 시작점·반경·각도는 동작 줄이기(%s)와 무관하게 고정한다', reduced => {
    const g = graphics(), glow = graphics();
    const fx = { x: 146, y: 138, range: 120, dirDeg: 315, arcDeg: 144, color: 0xef485c, duration: 150 };
    for (const t of [1, 75, 132]) {
      drawFoxFireSlash(g as unknown as Phaser.GameObjects.Graphics,
        glow as unknown as Phaser.GameObjects.Graphics, fx, t, reduced);
      const [x, y, radius, start, end] = g.slice.mock.calls.at(-1)!;
      expect([x, y, radius]).toEqual([146, 138, 120]);
      expect(start).toBeCloseTo(243 * DEG2RAD);
      expect(end).toBeCloseTo(387 * DEG2RAD);
    }
    expect(glow.fillTriangle.mock.calls.length > 0).toBe(!reduced);
    expect(g.lineTo.mock.calls.length > 0).toBe(!reduced);
    for (const [x, y] of g.lineTo.mock.calls) {
      expect(Math.hypot(x - fx.x, y - fx.y)).toBeLessThanOrEqual(fx.range);
    }
  });
});
