import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { ChargePatternDef, GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { BossState, SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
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

/** 보스 돌진 패턴(current_rush) 정의와 1페이즈 틱 수 — 기대값은 여기서 계산한다 */
function rushOf(data: GameData): { pattern: ChargePatternDef; cycleIndex: number; graceT: number; windupT: number; durationT: number; stepPx: number } {
  const pattern = data.boss.patterns.find((p) => p.id === 'current_rush');
  if (pattern === undefined || pattern.kind !== 'charge') throw new Error('current_rush 돌진 패턴이 없다');
  const hz = data.meta.rules.tickHz;
  const cycleIndex = data.boss.cycle.indexOf(pattern.id);
  expect(cycleIndex).toBeGreaterThanOrEqual(0);
  return {
    pattern,
    cycleIndex,
    graceT: msToTicksCeil(data.dungeon.entryGraceMs, hz),
    windupT: msToTicksCeil(pattern.phase1.windupMs, hz),
    durationT: msToTicksCeil(pattern.phase1.durationMs, hz),
    stepPx: pattern.phase1.speedPxS / hz,
  };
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

  it('current_rush: windup 시작 시 방향 고정, 텔레그래프 chargePath(길이 = 속도 × 지속, 폭 = 2 × hitRadiusPx), durationMs 동안 돌진하고 지속 시간 종료(duration)로 후딜', () => {
    const { sim, boss, enterTick } = bossSim();
    const data = sim.data;
    const { pattern, cycleIndex, graceT, windupT, durationT, stepPx } = rushOf(data);
    const ph = pattern.phase1;
    const [sx, sy] = data.boss.spawnPx;
    const [px, py] = data.dungeon.bossRoomPlayerPx;
    boss.cycleIndex = cycleIndex; // 첫 패턴을 current_rush 로
    stepN(sim, graceT + 1);
    const P = enterTick + graceT;
    expect(boss.patternId).toBe(pattern.id);
    const lockDeg = (Math.atan2(py - sy, px - sx) * 180) / Math.PI;
    expect(boss.lockedDirDeg).toBeCloseTo(lockDeg, 9);
    expect(sim.telegraphs[0]).toMatchObject({
      kind: 'chargePath',
      lengthPx: (ph.speedPxS * ph.durationMs) / 1000,
      widthPx: 2 * pattern.hitRadiusPx,
      color: pattern.vfxColor,
    });
    expect(sim.telegraphs[0]?.dirDeg).toBeCloseTo(lockDeg, 9);
    simState(sim).player.y = 40; // 선딜 중 이동해도 방향은 고정
    const ev = stepN(sim, windupT + durationT + 5);
    expect(ofType(ev, 'enemyAttack').map((x) => [x.tick, x.ev.attackKind])).toEqual([[P + windupT, 'charge']]);
    expect(ofType(ev, 'chargeEnded').map((x) => [x.tick, x.ev.isBoss, x.ev.reason])).toEqual([[P + windupT + durationT, true, 'duration']]);
    // 벽에 닿지 않고 durationT 틱 동안 고정 방향으로 이동했다
    expect(boss.x).toBeCloseTo(sx + Math.cos((lockDeg * Math.PI) / 180) * stepPx * durationT, 9);
    expect(boss.y).toBeCloseTo(sy, 9);
    expect(boss.x).toBeGreaterThan(boss.radius);
    expect(boss.stage).toBe('recovery');
  });

  it('current_rush: 돌진 중 벽에 닿으면 그 자리(벽 = 반지름)에서 멈추고 durationMs 전이라도 후딜로 넘어간다 (wall)', () => {
    const { sim, boss, enterTick } = bossSim();
    const data = sim.data;
    const { pattern, cycleIndex, graceT, windupT, durationT, stepPx } = rushOf(data);
    const travelPx = stepPx * durationT;
    const [, sy] = data.boss.spawnPx;
    boss.cycleIndex = cycleIndex;
    boss.x = boss.radius + travelPx / 2; // 왼쪽 벽까지 돌진 거리의 절반
    const p = simState(sim).player;
    p.x = data.meta.rules.playerRadiusPx; // 왼쪽 벽에 붙은 플레이어 → 조준 180°
    p.y = sy;
    stepN(sim, graceT + 1);
    const P = enterTick + graceT;
    expect(boss.patternId).toBe(pattern.id);
    expect(Math.abs(boss.lockedDirDeg)).toBe(180);
    const ev = stepN(sim, windupT + durationT);
    const attack = ofType(ev, 'enemyAttack');
    expect(attack.map((x) => x.tick)).toEqual([P + windupT]);
    const ended = ofType(ev, 'chargeEnded');
    expect(ended.map((x) => [x.ev.isBoss, x.ev.reason])).toEqual([[true, 'wall']]);
    expect((ended[0]?.tick ?? 0) - (attack[0]?.tick ?? 0)).toBeLessThan(durationT);
    expect(boss.x).toBe(boss.radius);
    expect(boss.y).toBe(sy);
    expect(boss.stage).toBe('recovery');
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
