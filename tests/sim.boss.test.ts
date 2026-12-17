import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { BossState, SimEvent } from '../src/sim/simTypes';
import { enterRoomForTest, makeInput, simState, stepN, type TickedEvent } from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

/** 보스 방에 바로 입장 (갓 모드) */
function bossSim(): { sim: RunSimulation; boss: BossState; enterTick: number } {
  const sim = new RunSimulation({ data: freshData(), characterId: 'yeonha', seed: 31 });
  sim.step(makeInput());
  const idx = sim.plan.rooms.length - 1;
  expect(sim.plan.rooms[idx]?.kind).toBe('boss');
  const enterTick = sim.tick;
  const ev = enterRoomForTest(sim, idx);
  expect(ev.map((e) => e.type)).toEqual(['roomEntered', 'combatStarted']);
  sim.queueDebug({ type: 'setGodMode', on: true });
  const boss = sim.boss;
  if (boss === null) throw new Error('보스가 없다');
  return { sim, boss, enterTick };
}

function ofType<T extends SimEvent['type']>(events: readonly TickedEvent[], type: T): Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> {
  const out: Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> = [];
  for (const x of events) if (x.ev.type === type) out.push({ tick: x.tick, ev: x.ev as Extract<SimEvent, { type: T }> });
  return out;
}

/** 특정 틱에 생성된 보스 탄의 각도(소수 2자리 반올림, 정렬) */
function radialAnglesAt(sim: RunSimulation, spawnTick: number): number[] {
  return sim.projectiles
    .filter((p) => p.attackKind === 'radial' && p.spawnTick === spawnTick)
    .map((p) => Math.round(((p.dirDeg + 360) % 360) * 100) / 100)
    .sort((a, b) => a - b);
}

describe('보스 unseul', () => {
  it('입장 위치·자원 가득·grace 후 cycle 순환 (repeatCycle)', () => {
    const { sim, boss, enterTick } = bossSim();
    const data = sim.data;
    expect([sim.player.x, sim.player.y]).toEqual(data.dungeon.bossRoomPlayerPx);
    expect([boss.x, boss.y]).toEqual(data.boss.spawnPx);
    expect(sim.player.mp).toBe(sim.player.maxMp);
    expect(sim.player.shield).toBe(sim.player.maxShield);
    const ev = stepN(sim, 2000);
    const patterns = ofType(ev, 'bossPattern');
    expect(patterns[0]?.tick).toBe(enterTick + 30);
    const ids = patterns.map((x) => x.ev.patternId);
    expect(ids.slice(0, 7)).toEqual([
      'pearl_rain',
      'current_rush',
      'sky_bloom',
      'pearl_rain',
      'current_rush',
      'sky_bloom',
      'pearl_rain',
    ]);
    expect(patterns.every((x) => x.ev.phase === 1)).toBe(true);
    expect(ofType(ev, 'bossPhaseChanged')).toHaveLength(0);
  });

  it('pearl_rain 1페이즈: 900ms 선딜 후 12발 1볼리, 마지막 볼리 틱부터 1400ms 후딜', () => {
    const { sim, enterTick } = bossSim();
    const P = enterTick + 30;
    stepN(sim, 30 + 1);
    expect(sim.telegraphs[0]).toMatchObject({ kind: 'radialRays', lengthPx: 560, color: '#F36993' });
    expect(sim.telegraphs[0]?.anglesDeg).toHaveLength(12);
    const ev = stepN(sim, 54); // P+54 볼리 틱까지
    expect(radialAnglesAt(sim, P + 54)).toEqual([0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]);
    expect(sim.boss?.stage).toBe('recovery');
    expect(sim.boss?.stageStartTick).toBe(P + 54);
    ev.push(...stepN(sim, 84));
    expect(sim.boss?.stage).toBe('windup');
    const next = ofType(ev, 'bossPattern');
    expect(next[0]?.tick).toBe(P + 54 + 84);
    expect(next[0]?.ev.patternId).toBe('current_rush');
    const bullet = sim.projectiles.find((p) => p.attackKind === 'radial');
    expect(bullet).toMatchObject({ erasable: true, damage: 1, speedPxS: 145, maxRangePx: 560 });
  });

  it('pearl_rain 2페이즈: 16발 × 2볼리 (400ms 간격, 11.25° 오프셋)', () => {
    const { sim, boss, enterTick } = bossSim();
    const P = enterTick + 30;
    boss.hp = 300; // grace 중 임계값 도달 → 첫 패턴부터 2페이즈
    const ev = stepN(sim, 30 + 48 + 24 + 1);
    expect(ofType(ev, 'bossPhaseChanged')).toHaveLength(1);
    expect(ofType(ev, 'bossPattern')[0]?.ev).toEqual({ type: 'bossPattern', patternId: 'pearl_rain', phase: 2 });
    const v0 = radialAnglesAt(sim, P + 48);
    const v1 = radialAnglesAt(sim, P + 48 + 24);
    expect(v0).toHaveLength(16);
    expect(v1).toHaveLength(16);
    expect(v0.slice(0, 3)).toEqual([0, 22.5, 45]);
    expect(v1.slice(0, 3)).toEqual([11.25, 33.75, 56.25]);
    expect(sim.boss?.stage).toBe('recovery');
    expect(sim.boss?.stageStartTick).toBe(P + 48 + 24);
    const later = stepN(sim, 75);
    expect(ofType(later, 'bossPattern')[0]?.tick).toBe(P + 48 + 24 + 75);
  });

  it('HP 300 이하가 패턴 도중 되면 그 패턴은 1페이즈로 마치고 다음 패턴부터 2페이즈 (전환 1회)', () => {
    const { sim, enterTick } = bossSim();
    const P = enterTick + 30;
    stepN(sim, 31); // pearl_rain 1페이즈 시작
    expect(sim.boss?.patternPhase).toBe(1);
    sim.queueDebug({ type: 'damageBoss', amount: 301 });
    const ev = stepN(sim, 600);
    const attacks = ofType(ev, 'enemyAttack').filter((x) => x.ev.attackKind === 'radial');
    expect(attacks[0]?.tick).toBe(P + 54); // 1페이즈 선딜(900ms) 그대로
    const patterns = ofType(ev, 'bossPattern');
    expect(patterns[0]?.ev).toEqual({ type: 'bossPattern', patternId: 'current_rush', phase: 2 });
    const changed = ofType(ev, 'bossPhaseChanged');
    expect(changed).toHaveLength(1);
    expect(changed[0]?.tick).toBe(patterns[0]?.tick);
    expect(patterns.every((x) => x.ev.phase === 2)).toBe(true);
    expect(sim.boss?.phase).toBe(2);
  });

  it('pearl_rain 1페이즈 볼리 탄 수는 전환 이후에도 12발 (진행 중 패턴 유지)', () => {
    const { sim, enterTick } = bossSim();
    const P = enterTick + 30;
    stepN(sim, 31);
    sim.queueDebug({ type: 'damageBoss', amount: 400 });
    stepN(sim, 54);
    expect(radialAnglesAt(sim, P + 54)).toHaveLength(12);
  });

  it('current_rush: windup 시작 시 방향 고정, 텔레그래프 chargePath, 벽 정지', () => {
    const { sim, boss } = bossSim();
    boss.cycleIndex = 1; // 첫 패턴을 current_rush 로
    stepN(sim, 31);
    expect(boss.patternId).toBe('current_rush');
    expect(boss.lockedDirDeg).toBe(180);
    expect(sim.telegraphs[0]).toMatchObject({ kind: 'chargePath', dirDeg: 180, lengthPx: 210, widthPx: 48, color: '#FA704B' });
    simState(sim).player.y = 40; // 선딜 중 이동해도 방향은 고정
    const ev = stepN(sim, 51 + 40);
    const ended = ofType(ev, 'chargeEnded');
    expect(ended[0]?.ev).toMatchObject({ isBoss: true });
    expect(boss.y).toBe(144);
    expect(boss.x).toBeLessThan(360 - 150);
  });

  it('sky_bloom: 폭발마다 windup 시작 시 플레이어 위치 고정, 1페이즈 2회 / 2페이즈 3회', () => {
    const { sim, boss, enterTick } = bossSim();
    const P = enterTick + 30;
    boss.cycleIndex = 2;
    const s = simState(sim);
    const ev = stepN(sim, 31); // 패턴 시작: 위치 A = (88,144)
    expect(sim.telegraphs[0]).toMatchObject({ kind: 'groundCircle', x: 88, y: 144, radiusPx: 34, color: '#A469DE' });
    s.player.x = 200; // 위치 B
    s.player.y = 200;
    ev.push(...stepN(sim, 47)); // 첫 폭발 틱(P+48) 직전까지
    ev.push(...stepN(sim, 1)); // P+48: 폭발 1 @A, 같은 틱에 다음 windup 이 B 고정
    s.player.x = 300; // 위치 C
    s.player.y = 60;
    ev.push(...stepN(sim, 48 + 5));
    const blasts = ofType(ev, 'groundBlast');
    expect(blasts.map((x) => [x.tick - P, x.ev.x, x.ev.y, x.ev.radiusPx])).toEqual([
      [48, 88, 144, 34],
      [96, 200, 200, 34],
    ]);
    expect(boss.stage).toBe('recovery');

    const phase2 = bossSim();
    phase2.boss.cycleIndex = 2;
    phase2.boss.hp = 250;
    const ev2 = stepN(phase2.sim, 30 + 42 * 3 + 2);
    const blasts2 = ofType(ev2, 'groundBlast');
    expect(blasts2.map((x) => x.tick - (phase2.enterTick + 30))).toEqual([42, 84, 126]);
    expect(blasts2.every((x) => x.ev.radiusPx === 40)).toBe(true);
  });

  it('보스 HP 0 → 즉시 정리, outcome clear + bossClear 보상', () => {
    const { sim } = bossSim();
    const before = sim.shardsEarned;
    stepN(sim, 40);
    sim.queueDebug({ type: 'damageBoss', amount: 600 });
    const ev = sim.step(makeInput());
    const types = ev.map((e) => e.type);
    expect(types).toContain('enemyKilled');
    expect(types).toContain('roomCleared');
    expect(ev[ev.length - 1]).toEqual({ type: 'runEnded', outcome: 'clear' });
    expect(sim.outcome).toBe('clear');
    expect(sim.boss).toBeNull();
    expect(sim.shardsEarned).toBe(before + sim.data.hub.economy.reward.bossClear);
    expect(sim.projectiles).toHaveLength(0);
    expect(sim.telegraphs).toHaveLength(0);
  });
});
