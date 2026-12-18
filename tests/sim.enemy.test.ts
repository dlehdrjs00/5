import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { EnemyDef, GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { EnemyState, SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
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

describe('적 정의 수치가 그대로 쓰인다 (enemies[] — 기대값은 모두 데이터에서 계산)', () => {
  const ENEMY_IDS = freshData().enemies.map((d) => d.id);

  function defOf(data: GameData, id: string): EnemyDef {
    const def = data.enemies.find((d) => d.id === id);
    if (def === undefined) throw new Error(`적 정의 없음: ${id}`);
    return def;
  }

  /** 1번 방 전투(로스터 비움) — god 이면 피격 무시 */
  function enemySim(data: GameData, god: boolean): RunSimulation {
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 21 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    if (god) sim.queueDebug({ type: 'setGodMode', on: true });
    return sim;
  }

  /** 적을 (x, y) 에 행동 상태로 두고 플레이어를 오른쪽으로 밴드 한가운데 거리에 둔다 → 첫 틱에 선딜 시작 */
  function inBand(sim: RunSimulation, def: EnemyDef, x: number, y: number): EnemyState {
    const e = spawnEnemyForTest(sim, def.id, x, y, { active: true });
    placePlayer(sim, x + (def.minPx + def.maxPx) / 2, y);
    return e;
  }

  it('실제 방 입장으로 생성된 적: hp = maxHp = hp, radius = radiusPx (모든 로스터의 적 종류)', () => {
    const data = freshData();
    const seen = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed });
      sim.plan.rooms.forEach((room, index) => {
        if (room.kind !== 'normal') return;
        enterRoomForTest(sim, index);
        expect(sim.enemies.map((e) => e.defId)).toEqual(room.rosterIds);
        for (const e of sim.enemies) {
          const def = defOf(data, e.defId);
          expect([e.hp, e.maxHp, e.radius, e.alive, e.ai]).toEqual([def.hp, def.hp, def.radiusPx, true, 'grace']);
          seen.add(e.defId);
        }
      });
    }
    expect([...seen].sort()).toEqual([...new Set(data.dungeon.normalRosters.flat())].sort());
  });

  it.each(ENEMY_IDS)('%s: 밴드보다 멀면 틱당 movePxS / tickHz 만큼 다가간다 (movePxS 0 이면 제자리에서 바로 선딜)', (id) => {
    const data = freshData();
    const def = defOf(data, id);
    const sim = enemySim(data, true);
    const e = spawnEnemyForTest(sim, id, 40, 144, { active: true });
    const far = Math.min(def.maxPx + 20, data.meta.rules.roomSizePx[0] - 40 - 40); // 방 안에 둔다
    placePlayer(sim, 40 + far, 144);
    sim.step(makeInput());
    if (def.movePxS > 0) {
      expect(far).toBeGreaterThan(def.maxPx + def.movePxS / data.meta.rules.tickHz);
      expect(e.ai).toBe('move');
      expect(e.x - 40).toBeCloseTo(def.movePxS / data.meta.rules.tickHz, 9);
      expect(e.y).toBe(144);
    } else {
      expect(e.ai).toBe('windup');
      expect([e.x, e.y]).toEqual([40, 144]);
    }
  });

  it.each(ENEMY_IDS)('%s: 선딜 windupMs → 공격(돌진이면 durationMs) → 후딜 recoveryMs → 다시 선딜 (틱 = ms 올림)', (id) => {
    const data = freshData();
    const def = defOf(data, id);
    const hz = data.meta.rules.tickHz;
    const atk = def.attack;
    const wT = msToTicksCeil(def.windupMs, hz);
    const dT = atk.kind === 'charge' ? msToTicksCeil(atk.durationMs, hz) : 0;
    const rT = msToTicksCeil(def.recoveryMs, hz);
    const sim = enemySim(data, true);
    inBand(sim, def, 40, 144);
    const W = sim.tick;
    const ev = stepN(sim, wT + dT + rT + 1);
    expect(ofType(ev, 'enemyWindup').map((x) => x.tick)).toEqual([W, W + wT + dT + rT]);
    expect(ofType(ev, 'enemyAttack').map((x) => [x.tick, x.ev.attackKind])).toEqual([[W + wT, atk.kind]]);
    if (atk.kind === 'charge') {
      expect(ofType(ev, 'chargeEnded').map((x) => [x.tick, x.ev.reason])).toEqual([[W + wT + dT, 'duration']]);
    }
  });

  for (const id of ENEMY_IDS) {
    const kind = freshData().enemies.find((d) => d.id === id)?.attack.kind;
    if (kind === 'line' || kind === 'fan') {
      it(`${id}: 탄 수·상대각·속도·피해·사거리·지우기 가능·색, 사거리 끝(rangePx)에서 사라진다`, () => {
        const data = freshData();
        const def = defOf(data, id);
        const atk = def.attack;
        if (atk.kind !== 'line' && atk.kind !== 'fan') throw new Error('탄 공격이 아니다');
        const rules = data.meta.rules;
        const stepPx = atk.speedPxS / rules.tickHz;
        const sim = enemySim(data, true);
        // 대각선으로 쏘게 해 사거리 끝이 벽보다 먼저 오도록 한다
        const e = spawnEnemyForTest(sim, id, 20, 20, { active: true });
        const [roomW, roomH] = rules.roomSizePx;
        const ux = roomW - 40;
        const uy = roomH - 40;
        const len = Math.hypot(ux, uy);
        const mid = (def.minPx + def.maxPx) / 2;
        placePlayer(sim, 20 + (ux / len) * mid, 20 + (uy / len) * mid);
        sim.step(makeInput());
        expect(e.ai).toBe('windup');
        const locked = e.lockedDirDeg;
        expect(locked).toBeCloseTo((Math.atan2(uy, ux) * 180) / Math.PI, 9);
        placePlayer(sim, 20, roomH - 20); // 탄 경로 밖으로 비킨다
        const ev = stepN(sim, msToTicksCeil(def.windupMs, rules.tickHz));
        const fired = ofType(ev, 'enemyAttack');
        expect(fired).toHaveLength(1);
        const origin = fired[0]?.ev ?? { x: NaN, y: NaN }; // 발사 위치 (적은 후딜 뒤 다시 움직일 수 있다)
        const shots = sim.projectiles.filter((p) => p.ownerUid === e.uid);
        expect(shots.map((p) => p.dirDeg - locked).map((a) => Math.round(a * 1e6) / 1e6)).toEqual(atk.anglesDeg);
        for (const p of shots) {
          expect(p).toMatchObject({
            owner: 'enemy',
            sourceId: id,
            speedPxS: atk.speedPxS,
            maxRangePx: atk.rangePx,
            damage: atk.damage,
            erasable: atk.erasable,
            attackKind: atk.kind,
            color: def.color,
            radius: rules.attacks.projectileRadiusPx,
          });
        }
        // 가운데(상대각 0) 탄을 사거리 끝까지 따라간다
        const center = shots[atk.anglesDeg.indexOf(0)];
        if (center === undefined) throw new Error('상대각 0 탄이 없다');
        const before = center.traveledPx;
        stepN(sim, 1);
        expect(center.traveledPx - before).toBeCloseTo(stepPx, 9);
        let ticks = 1;
        while (sim.projectiles.includes(center) && ticks < 10_000) {
          stepN(sim, 1);
          ticks += 1;
        }
        expect(center.traveledPx).toBeCloseTo(atk.rangePx, 9);
        expect(Math.hypot(center.x - origin.x, center.y - origin.y)).toBeCloseTo(atk.rangePx, 6);
        // 발사 틱 이동 1회 + 이후 이동 횟수 = 사거리 / 틱당 이동 (올림)
        expect(ticks + 1).toBe(Math.ceil(atk.rangePx / stepPx - 1e-9));
      });

      it(`${id}: 갓 모드가 아니면 가운데 탄이 플레이어에게 attack.damage 피해 (sourceKind = 공격 종류)`, () => {
        const data = freshData();
        const def = defOf(data, id);
        const atk = def.attack;
        if (atk.kind !== 'line' && atk.kind !== 'fan') throw new Error('탄 공격이 아니다');
        expect(atk.anglesDeg).toContain(0);
        const sim = enemySim(data, false);
        inBand(sim, def, 40, 144);
        const hz = data.meta.rules.tickHz;
        const ev = stepN(sim, msToTicksCeil(def.windupMs, hz) + Math.ceil(atk.rangePx / (atk.speedPxS / hz)));
        const hits = ofType(ev, 'playerDamaged');
        expect(hits.length).toBeGreaterThan(0);
        expect(hits[0]?.ev).toMatchObject({ amount: atk.damage, sourceKind: atk.kind });
      });
    }
  }

  it('돌진(charge): 틱당 speedPxS / tickHz 로 durationMs 동안 이동, 경로에서 hitRadiusPx + 플레이어 반지름 이내만 attack.damage 피해', () => {
    const data = freshData();
    const def = data.enemies.find((d) => d.attack.kind === 'charge');
    if (def === undefined || def.attack.kind !== 'charge') throw new Error('돌진 적 정의가 없다');
    const atk = def.attack;
    const rules = data.meta.rules;
    const hz = rules.tickHz;
    const wT = msToTicksCeil(def.windupMs, hz);
    const dT = msToTicksCeil(atk.durationMs, hz);
    const reach = atk.hitRadiusPx + rules.playerRadiusPx;
    for (const [offset, hit] of [
      [reach, true],
      [reach + 0.5, false],
    ] as const) {
      const sim = enemySim(freshData(), false);
      const e = inBand(sim, def, 40, 144);
      sim.step(makeInput()); // 선딜 시작 — 조준 방향 고정(0°)
      expect(e.ai).toBe('windup');
      expect(e.lockedDirDeg).toBe(0);
      const px = sim.player.x;
      placePlayer(sim, px, 144 + offset); // 돌진선에서 offset 만큼 옆
      const x0 = e.x;
      const ev = stepN(sim, wT + dT);
      const attackTick = ofType(ev, 'enemyAttack')[0]?.tick ?? -1;
      expect(ofType(ev, 'chargeEnded').map((x) => [x.tick - attackTick, x.ev.reason])).toEqual([[dT, 'duration']]);
      expect(e.x - x0).toBeCloseTo((atk.speedPxS / hz) * dT, 6);
      expect(e.x).toBeGreaterThan(px); // 플레이어 옆을 지나쳤다
      const hits = ofType(ev, 'playerDamaged');
      expect(hits.map((x) => [x.ev.amount, x.ev.sourceKind])).toEqual(hit ? [[atk.damage, 'charge']] : []);
    }
  });

  it('지면 폭발(ground): 선딜 시작 때 플레이어 위치에서 터지고, 중심에서 radiusPx + 플레이어 반지름 이내만 attack.damage 피해', () => {
    const data = freshData();
    const def = data.enemies.find((d) => d.attack.kind === 'ground');
    if (def === undefined || def.attack.kind !== 'ground') throw new Error('지면 폭발 적 정의가 없다');
    const atk = def.attack;
    const rules = data.meta.rules;
    const wT = msToTicksCeil(def.windupMs, rules.tickHz);
    const reach = atk.radiusPx + rules.playerRadiusPx;
    for (const [offset, hit] of [
      [reach, true],
      [reach + 0.5, false],
    ] as const) {
      const sim = enemySim(freshData(), false);
      const e = inBand(sim, def, 40, 144);
      sim.step(makeInput()); // 선딜 시작 — 폭발 위치 고정
      expect(e.ai).toBe('windup');
      const [cx, cy] = [sim.player.x, sim.player.y];
      expect([e.lockedX, e.lockedY]).toEqual([cx, cy]);
      expect(sim.telegraphs[0]).toMatchObject({ kind: 'groundCircle', x: cx, y: cy, radiusPx: atk.radiusPx, color: def.color });
      placePlayer(sim, cx, cy + offset);
      const ev = stepN(sim, wT);
      expect(ofType(ev, 'groundBlast').map((x) => x.ev)).toEqual([
        { type: 'groundBlast', ownerUid: e.uid, isBoss: false, x: cx, y: cy, radiusPx: atk.radiusPx, color: def.color },
      ]);
      const hits = ofType(ev, 'playerDamaged');
      expect(hits.map((x) => [x.ev.amount, x.ev.sourceKind])).toEqual(hit ? [[atk.damage, 'ground']] : []);
    }
  });
});
