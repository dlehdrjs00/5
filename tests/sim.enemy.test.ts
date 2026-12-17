import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { EnemyState, SimEvent } from '../src/sim/simTypes';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  makeInput,
  simState,
  spawnEnemyForTest,
  stepN,
  type TickedEvent,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

function combatSim(seed = 21): RunSimulation {
  const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed });
  sim.step(makeInput());
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  sim.queueDebug({ type: 'setGodMode', on: true });
  return sim;
}

function ofType<T extends SimEvent['type']>(events: readonly TickedEvent[], type: T): Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> {
  const out: Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> = [];
  for (const x of events) if (x.ev.type === type) out.push({ tick: x.tick, ev: x.ev as Extract<SimEvent, { type: T }> });
  return out;
}

function placePlayer(sim: RunSimulation, x: number, y: number): void {
  const p = simState(sim).player;
  p.x = x;
  p.y = y;
}

describe('일반 적 AI (dungeon.enemyAI)', () => {
  it('입장 후 entryGraceMs(500ms = 30틱) 동안 정지, 그 다음 틱부터 행동', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 4 });
    sim.step(makeInput());
    const ev = enterRoomForTest(sim, 1);
    expect(ev.map((e) => e.type)).toEqual(['roomEntered', 'combatStarted']);
    const T = sim.tick;
    const start = sim.enemies.map((e) => [e.x, e.y]);
    expect(start.length).toBe(sim.plan.rooms[1]?.rosterIds.length);
    sim.enemies.forEach((e, i) => expect(e.spawnIndex).toBe(i));
    for (let i = 0; i < 30; i++) {
      sim.step(makeInput());
      expect(sim.enemies.map((e) => [e.x, e.y])).toEqual(start);
      expect(sim.enemies.every((e) => e.ai === 'grace')).toBe(true);
    }
    expect(sim.tick).toBe(T + 30);
    sim.step(makeInput());
    expect(sim.enemies.every((e) => e.ai !== 'grace')).toBe(true);
  });

  it('슬롯은 셔플 후 순서대로 배정된다 (모든 적이 서로 다른 슬롯)', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 8 });
    enterRoomForTest(sim, 1);
    const slots = sim.data.dungeon.normalEnemySlotsPx.map(([x, y]) => `${x},${y}`);
    const used = sim.enemies.map((e) => `${e.x},${e.y}`);
    expect(new Set(used).size).toBe(used.length);
    for (const u of used) expect(slots).toContain(u);
  });

  it('밴드보다 멀면 접근하고, 밴드에 들어오면 windup (조준 방향 고정)', () => {
    const sim = combatSim();
    placePlayer(sim, 400, 144);
    const k = spawnEnemyForTest(sim, 'ink_kingfisher', 40, 144, { active: true });
    let prevX = k.x;
    let windupTick = -1;
    for (let i = 0; i < 400 && windupTick < 0; i++) {
      const t = sim.tick;
      const ev = sim.step(makeInput());
      if (k.ai === 'windup') windupTick = t;
      else {
        expect(k.x).toBeGreaterThan(prevX);
        expect(k.y).toBe(144);
      }
      if (ev.some((e) => e.type === 'enemyWindup')) expect(k.ai).toBe('windup');
      prevX = k.x;
    }
    expect(windupTick).toBeGreaterThan(0);
    const d = Math.hypot(400 - k.x, 0);
    expect(d).toBeGreaterThanOrEqual(120);
    expect(d).toBeLessThanOrEqual(210);
    expect(k.lockedDirDeg).toBe(0);
    expect(k.facingDeg).toBe(0);
  });

  it('너무 가까우면 후퇴 — 최대 maxRetreatMs(600ms = 36틱) 후 windup', () => {
    const sim = combatSim();
    placePlayer(sim, 200, 144);
    const k = spawnEnemyForTest(sim, 'ink_kingfisher', 240, 144, { active: true });
    const xs: number[] = [];
    for (let i = 0; i < 36; i++) {
      sim.step(makeInput());
      expect(k.ai).toBe('move');
      xs.push(k.x);
    }
    for (let i = 1; i < xs.length; i++) expect(xs[i] ?? 0).toBeGreaterThan(xs[i - 1] ?? 0);
    sim.step(makeInput());
    expect(k.ai).toBe('windup');
    expect(Math.hypot(200 - k.x, 0)).toBeLessThan(120); // 아직 밴드 밖이지만 후퇴 한도 도달
  });

  it('후퇴할 수 없으면(벽/모서리) 즉시 windup', () => {
    const sim = combatSim();
    placePlayer(sim, 30, 30);
    const k = spawnEnemyForTest(sim, 'ink_kingfisher', 9, 9, { active: true });
    sim.step(makeInput());
    expect(k.ai).toBe('windup');
    expect([k.x, k.y]).toEqual([9, 9]);
  });

  it('선딜·후딜 동안 정지, 선딜 종료 틱에 발사, 텔레그래프는 선딜 중에만', () => {
    const sim = combatSim();
    placePlayer(sim, 80, 144);
    const k = spawnEnemyForTest(sim, 'ink_kingfisher', 240, 144, { active: true }); // d = 160 (밴드 안)
    const W = sim.tick;
    const ev: TickedEvent[] = [];
    for (let i = 0; i < 36 + 87 + 5; i++) {
      const t = sim.tick;
      for (const e of sim.step(makeInput())) ev.push({ tick: t, ev: e });
      expect([k.x, k.y]).toEqual([240, 144]);
      if (t < W + 36) {
        expect(k.ai).toBe('windup');
        expect(sim.telegraphs).toHaveLength(1);
        expect(sim.telegraphs[0]).toMatchObject({ kind: 'aimLine', dirDeg: 180, lengthPx: 420, color: '#6355B8' });
      } else if (t < W + 36 + 87) {
        expect(k.ai).toBe('recovery');
        expect(sim.telegraphs).toHaveLength(0);
      }
    }
    const attacks = ofType(ev, 'enemyAttack');
    expect(attacks[0]?.tick).toBe(W + 36);
    expect(attacks[0]?.ev).toMatchObject({ attackKind: 'line', dirDeg: 180 });
    // 후딜 종료(87틱) 틱에 move 로직을 평가해 다시 windup
    expect(ofType(ev, 'enemyWindup').map((x) => x.tick)).toEqual([W, W + 36 + 87]);
  });

  it('접부채 나비는 5갈래 부채꼴 탄을 고정 방향 기준으로 발사한다', () => {
    const sim = combatSim();
    placePlayer(sim, 240, 30);
    const b = spawnEnemyForTest(sim, 'fan_butterfly', 240, 160, { active: true }); // d = 130
    stepN(sim, 1);
    expect(b.ai).toBe('windup');
    expect(sim.telegraphs[0]?.kind).toBe('fanRays');
    expect(sim.telegraphs[0]?.anglesDeg).toEqual([-120, -105, -90, -75, -60]);
    placePlayer(sim, 400, 250); // 선딜 중 이동해도 고정된 방향으로 발사
    stepN(sim, 48);
    const shots = sim.projectiles.filter((p) => p.ownerUid === b.uid);
    expect(shots.map((p) => Math.round(p.dirDeg))).toEqual([-120, -105, -90, -75, -60]);
    expect(shots.every((p) => p.erasable && p.attackKind === 'fan' && p.color === '#C35794')).toBe(true);
  });

  it('물안개 연등은 windup 시작 위치에 지면 폭발', () => {
    const sim = combatSim();
    const lantern = spawnEnemyForTest(sim, 'mist_lantern', 60, 60, { active: true });
    stepN(sim, 1);
    expect(lantern.ai).toBe('windup');
    expect(sim.telegraphs[0]).toMatchObject({ kind: 'groundCircle', x: 240, y: 144, radiusPx: 34 });
    placePlayer(sim, 260, 144); // 20px 이동 — 여전히 34+8 안
    const ev = stepN(sim, 60);
    const blasts = ofType(ev, 'groundBlast');
    expect(blasts).toHaveLength(1);
    expect(blasts[0]?.ev).toMatchObject({ x: 240, y: 144, radiusPx: 34, isBoss: false });
    expect(simState(sim).godMode).toBe(true);
  });

  it('돌진은 벽에 닿으면 즉시 멈추고 recovery', () => {
    const sim = combatSim();
    sim.queueDebug({ type: 'setGodMode', on: false });
    placePlayer(sim, 466, 144);
    const h = spawnEnemyForTest(sim, 'rain_haechi', 420, 144, { active: true });
    const ev = stepN(sim, 39 + 30);
    const ended = ofType(ev, 'chargeEnded');
    expect(ended).toHaveLength(1);
    expect(ended[0]?.ev.reason).toBe('wall');
    const startCharge = ofType(ev, 'enemyAttack')[0]?.tick ?? 0;
    expect((ended[0]?.tick ?? 0) - startCharge).toBeLessThan(30);
    expect(h.x).toBe(468);
    expect(h.ai).toBe('recovery');
    // 돌진 경로에 있던 플레이어는 1회 피격 (접촉 피해 없음, 돌진 피해만)
    expect(ofType(ev, 'playerDamaged').map((x) => x.ev.amount)).toEqual([2]);
  });

  it('돌진은 durationMs(500ms = 30틱) 동안 이동한다', () => {
    const sim = combatSim();
    placePlayer(sim, 140, 144);
    const h = spawnEnemyForTest(sim, 'rain_haechi', 40, 144, { active: true }); // d = 100 (밴드 안)
    const ev = stepN(sim, 39 + 31);
    const ended = ofType(ev, 'chargeEnded');
    expect(ended[0]?.ev.reason).toBe('duration');
    expect((ended[0]?.tick ?? 0) - (ofType(ev, 'enemyAttack')[0]?.tick ?? 0)).toBe(30);
    expect(h.x).toBeCloseTo(40 + (320 / 60) * 30, 6);
  });

  it('접촉 피해 없음(contactDamage 0) — 규칙을 바꾸면 몸 겹침 피해가 생긴다', () => {
    const sim = combatSim();
    sim.queueDebug({ type: 'setGodMode', on: false });
    spawnEnemyForTest(sim, 'mist_lantern', 245, 144, { frozen: true }); // 플레이어와 몸이 겹침
    expect(ofType(stepN(sim, 60), 'playerDamaged')).toHaveLength(0);

    const data = freshData();
    data.meta.rules.attacks.contactDamage = 1;
    data.dungeon.enemyAI.noContactDamage = false;
    const sim2 = new RunSimulation({ data, characterId: 'soha', seed: 21 });
    sim2.step(makeInput());
    enterRoomForTest(sim2, 1);
    clearCombatantsForTest(sim2);
    spawnEnemyForTest(sim2, 'mist_lantern', 245, 144, { frozen: true });
    const ev = stepN(sim2, 40);
    const hits = ofType(ev, 'playerDamaged');
    expect(hits.map((x) => [x.ev.amount, x.ev.sourceKind])).toEqual([
      [1, 'contact'],
      [1, 'contact'],
    ]);
    expect((hits[1]?.tick ?? 0) - (hits[0]?.tick ?? 0)).toBe(39); // 피격 무적 650ms 간격
  });

  it('freezeOnRecovery = false 이면 후딜 중에도 밴드를 유지하려 움직인다', () => {
    const data = freshData();
    data.dungeon.enemyAI.freezeOnRecovery = false;
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 21 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    sim.queueDebug({ type: 'setGodMode', on: true });
    placePlayer(sim, 80, 144);
    const k = spawnEnemyForTest(sim, 'ink_kingfisher', 240, 144, { active: true });
    stepN(sim, 37); // windup 36틱 → 발사 → recovery
    expect(k.ai).toBe('recovery');
    placePlayer(sim, 20, 144); // 거리 220 > maxPx 210
    const x0 = k.x;
    stepN(sim, 10);
    expect(k.ai).toBe('recovery');
    expect(k.x).toBeLessThan(x0);
  });

  it('적이 죽어도 이미 쏜 적탄은 남는다 (enemyOwnerDeathCancelsShots: false)', () => {
    const sim = combatSim();
    const s = simState(sim);
    placePlayer(sim, 80, 144);
    spawnEnemyForTest(sim, 'rain_haechi', 440, 270, { frozen: true }); // 방 유지용
    const k: EnemyState = spawnEnemyForTest(sim, 'ink_kingfisher', 240, 144, { active: true });
    stepN(sim, 37); // windup 36틱 후 발사
    const shot = sim.projectiles.find((p) => p.ownerUid === k.uid);
    expect(shot).toBeDefined();
    s.pendingEnemyDamage.push({ targetUid: k.uid, amount: 999, source: 'projectile' });
    const ev = stepN(sim, 1);
    expect(ofType(ev, 'enemyKilled').map((x) => x.ev.uid)).toEqual([k.uid]);
    expect(sim.enemies.includes(k)).toBe(false);
    const xBefore = shot?.x ?? 0;
    stepN(sim, 5);
    expect(sim.projectiles).toContain(shot);
    expect(shot?.x).toBeLessThan(xBefore);
  });
});
