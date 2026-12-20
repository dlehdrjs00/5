import type * as Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DEPTH } from '../src/render/depth';
import { DungeonRenderer } from '../src/render/DungeonRenderer';
import { HitSourceTracker } from '../src/render/HitAudio';
import { HitFeel } from '../src/render/HitFeel';
import { UltimateLayer } from '../src/render/UltimateLayer';
import { RunSimulation } from '../src/sim/RunSimulation';
import {
  clearCombatantsForTest, enterRoomForTest, makeInput, snapshotState, spawnEnemyForTest, stepN,
} from '../src/sim/testSupport';
import type { GameData } from '../src/types/gameData';

vi.mock('phaser', () => ({ BlendModes: { ADD: 1, NORMAL: 0 } }));

function cast(characterId: string) {
  const sim = new RunSimulation({ characterId, seed: 4242, data: structuredClone(raw) as unknown as GameData });
  const entry = enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  Object.assign(sim.player, { x: 184, y: 144, ultimateGauge: 100 });
  const e = spawnEnemyForTest(sim, 'rain_haechi', 244, 144, { frozen: true });
  e.hp = e.maxHp = 100;
  const events = sim.step(makeInput({ ultimatePressed: true }));
  return { sim, events, entry };
}

function graphics() {
  const g = {
    setDepth: vi.fn().mockReturnThis(), clear: vi.fn(), destroy: vi.fn(),
    fillStyle: vi.fn(), lineStyle: vi.fn(), fillCircle: vi.fn(), strokeCircle: vi.fn(),
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    fillPath: vi.fn(), strokePath: vi.fn(), fillRect: vi.fn(), fillTriangle: vi.fn(), strokeEllipse: vi.fn(),
  };
  return { g, layer: new UltimateLayer({ add: { graphics: () => g } } as unknown as Phaser.Scene) };
}

describe.each([
  { id: 'soha', profile: 'foxfire_bloom', x: 184, r: 160 },
  { id: 'yeonha', profile: 'sunshower_downpour', x: 244, r: 128 },
])('$profile 렌더링', ({ id, profile, x, r }) => {
  it('시전 위치·반경을 유지하고 정지 중에는 파동이 퍼지지 않는다', () => {
    const { sim } = cast(id);
    const { g, layer } = graphics();
    const captured = snapshotState(sim);
    layer.render(sim, false);
    expect(g.setDepth).toHaveBeenCalledWith(DEPTH.ultimate);
    for (const depth of [DEPTH.telegraph, DEPTH.projectileHalo, DEPTH.entity]) {
      expect(DEPTH.ultimate).toBeLessThan(depth);
    }
    expect(g.fillCircle).toHaveBeenCalledWith(x, 144, r);
    expect(g.fillTriangle).toHaveBeenCalled();
    expect(g.strokeEllipse.mock.calls.length > 0).toBe(id === 'yeonha');
    const start = g.strokeCircle.mock.calls.at(-1)![2];
    layer.render(sim, false);
    expect(g.clear).toHaveBeenCalledOnce();
    expect(snapshotState(sim)).toBe(captured);
    stepN(sim, 6, makeInput({ moveX: 1 }));
    expect(sim.player.x).toBeGreaterThan(184);
    layer.render(sim, false);
    expect(g.fillCircle).toHaveBeenLastCalledWith(x, 144, r);
    expect(g.strokeCircle.mock.calls.at(-1)![2]).toBeGreaterThan(start);
    stepN(sim, 140);
    layer.render(sim, false);
    expect(g.clear).toHaveBeenCalledTimes(3);
    expect(g.fillCircle).toHaveBeenCalledTimes(2);
    layer.destroy();
    expect(g.destroy).toHaveBeenCalledOnce();
  });

  it('동작 줄이기 전환 시 즉시 범위만 남기고 방 교체 시 같은 틱이어도 지운다', () => {
    const { sim } = cast(id);
    const { g, layer } = graphics();
    layer.render(sim, false);
    vi.clearAllMocks();
    layer.render(sim, true);
    expect(g.fillCircle).toHaveBeenCalledWith(x, 144, r);
    expect(g.strokeEllipse).not.toHaveBeenCalled();
    expect(g.fillTriangle).not.toHaveBeenCalled();
    enterRoomForTest(sim, 2);
    layer.render(sim, true);
    expect(g.clear).toHaveBeenCalledTimes(2);
    expect(g.fillCircle).toHaveBeenCalledOnce();
  });

  it('입장 시 차임을 재생하지 않고 준비·시전·파동 명중을 각각의 소리와 강타에 연결한다', () => {
    const { sim, events, entry } = cast(id);
    const play = vi.fn(), clear = vi.fn(), cancelSlash = vi.fn(), burst = vi.fn();
    const hitFeel = new HitFeel();
    const renderer: DungeonRenderer = Object.assign(Object.create(DungeonRenderer.prototype), {
      builtRoomKey: `${sim.roomIndex}:${sim.room.enterTick}`, timeMs: 0,
      audio: { play }, swings: { clear }, vfx: { cancelSlash, damageNumber: vi.fn() },
      hitSources: new HitSourceTracker(), hitFeel, hitParticles: { burst },
      entities: { hitCombatant: vi.fn() }, projectiles: { suppressNextPops: vi.fn() },
    });
    renderer.handleEvents(entry.filter(e => e.type === 'roomEntered'), sim);
    expect(play).not.toHaveBeenCalled();
    renderer.handleEvents([{ type: 'ultimateReady', characterId: id }], sim);
    expect(play.mock.calls).toEqual([['skill', 'ultimate_ready']]);
    renderer.handleEvents(events.filter(e => e.type === 'ultimateCast'), sim);
    expect(play).toHaveBeenLastCalledWith('skill', profile);
    expect(clear).toHaveBeenCalledOnce();
    expect(cancelSlash).toHaveBeenCalledOnce();
    play.mockClear();
    renderer.handleEvents(events.filter(e => e.type !== 'ultimateCast'), sim);
    expect(play.mock.calls).toEqual([['skill', profile]]);
    expect(burst.mock.calls[0].slice(0, 2)).toEqual(['skill', id]);
    expect(hitFeel.stopRemainingMs).toBe(44);
  });
});
