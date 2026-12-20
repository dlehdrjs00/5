import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import {
  clearCombatantsForTest, enterRoomForTest, findRoomIndex, freezeForTest, makeInput,
  simState, spawnBossForTest, spawnEnemyBulletForTest, spawnEnemyForTest, stepN,
} from '../src/sim/testSupport';
import { movementFactor } from '../src/sim/ultimate';
import type { GameData } from '../src/types/gameData';

function combat(characterId: string) {
  const sim = new RunSimulation({ data: structuredClone(raw) as unknown as GameData, characterId, seed: 4242 });
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  sim.player.ultimateGauge = 100;
  return sim;
}

function target(sim: RunSimulation, x: number, y = 144) {
  const enemy = spawnEnemyForTest(sim, 'rain_haechi', x, y, { frozen: true });
  enemy.hp = enemy.maxHp = 100;
  return enemy;
}

const cast = makeInput({ ultimatePressed: true });
const idle = makeInput();

describe('궁극기 공용 시전 순서와 무적', () => {
  it('안전한 방과 충전 중 입력은 거부 알림·즉시 소비·예약이 없다', () => {
    const sim = combat('soha');
    enterRoomForTest(sim, findRoomIndex(sim, 'treasure'));
    expect(sim.step(cast)).toEqual([]);
    expect(sim.player.ultimateGauge).toBe(100);
    enterRoomForTest(sim, 1);
    sim.player.ultimateGauge = 99.99;
    expect(sim.step(cast)).toEqual([]);
    expect(sim.player.ultimateGauge).toBe(99.99);
    sim.player.ultimateGauge = 100;
    expect(sim.step(idle)).toEqual([]);
    expect(sim.player.ultimate).toBeNull();
    expect(sim.isPlayerInvulnerable()).toBe(false);
  });

  it('회피 중 입력은 버린다. 회피 종료 후 새 입력만 시전하고 활성 영역 중 재시전은 차단한다', () => {
    const sim = combat('yeonha');
    target(sim, 200);
    const events = sim.step({ ...cast, dodgePressed: true, attackHeld: true, skillPressed: true });
    expect(events.map((e) => e.type)).toEqual(['dodgeStarted']);
    expect(stepN(sim, 10, cast)).toEqual([]);
    expect(sim.step(idle)).toEqual([]);
    expect(sim.player.ultimateGauge).toBe(100);
    const start = sim.tick;
    expect(sim.step({ ...cast, attackHeld: true, skillPressed: true }).map((e) => e.type))
      .toEqual(['ultimateCast', 'ultimatePulse', 'enemyDamaged']);
    expect(sim.player.ultimateGauge).toBe(0);
    sim.player.ultimateGauge = 100;
    expect(sim.step(cast)).toEqual([]);
    expect(sim.player.ultimateGauge).toBe(100);
    expect(sim.player.ultimate?.startTick).toBe(start);
  });

  it.each(['attackPressed', 'skillPressed'])('진행 중인 %s 취소 시 기존 쿨타임은 유지한다', (key) => {
    const sim = combat('soha');
    target(sim, 260);
    sim.step(makeInput({ [key]: true }));
    const p = sim.player;
    expect(p.swing ?? p.skill).not.toBeNull();
    const previous = [p.attackReadyTick, p.skillReadyTick];
    const x = p.x;
    const e = sim.step({ ...cast, moveX: 1, attackHeld: true, skillPressed: true });
    expect(e.map((ev) => ev.type)).toEqual(['ultimateCast', 'ultimatePulse', 'enemyDamaged']);
    expect([p.attackReadyTick, p.skillReadyTick]).toEqual(previous);
    expect(p).toMatchObject({ swing: null, skill: null, x, ultimateGauge: 0 });
    sim.step(makeInput({ moveX: 1 }));
    expect(p.x).toBeGreaterThan(x);
  });

  it('연하의 발사된 평타와 예약된 수채화 파문은 궁극기 중에도 적중한다', () => {
    const sim = combat('yeonha');
    const enemy = target(sim, 330);
    enemy.hp = enemy.maxHp = 250;
    sim.step(makeInput({ attackPressed: true }));
    sim.step(makeInput({ skillPressed: true }));
    sim.step(cast);
    const damage = stepN(sim, 120).flatMap(({ ev }) => ev.type === 'enemyDamaged' ? [ev.source] : []);
    expect(damage.filter((x) => x === 'projectile')).toHaveLength(1);
    expect(damage.filter((x) => x === 'pulse')).toHaveLength(3);
    expect(damage.filter((x) => x === 'ultimate')).toHaveLength(5);
  });

  it.each(['soha', 'yeonha'])('%s 발동 틱부터 30틱 정확히 보호하고 31번째 피격만 수락한다', (id) => {
    const sim = combat(id);
    const enemy = target(sim, 300);
    const p = sim.player;
    const shield = p.shield;
    const clock = p.shieldClockStartTick;
    for (let tick = 0; tick <= 30; tick++) {
      // 지면 피해는 개화로 소거되지 않는다. 무적 판정을 매 틱 직접 확인한다.
      simState(sim).pendingPlayerHits.push({ ownerUid: enemy.uid, damage: 1, sourceKind: 'ground' });
      const events = sim.step(tick === 0 ? cast : idle).map((e) => e.type);
      if (tick < 30) {
        expect(events).toContain('playerHitIgnored');
        expect(events).not.toContain('playerDamaged');
        expect(p.shieldClockStartTick).toBe(clock);
        expect(p.shield).toBe(shield);
        expect(p.invulnEndTick).toBe(30);
      } else {
        expect(events).toContain('playerDamaged');
        expect(p.shield).toBe(shield - 1);
      }
    }
  });

  it('실제 피격 무적 39틱이 남아 있으면 궁극기 무적과 겹쳐도 단축하지 않는다', () => {
    const sim = combat('yeonha');
    target(sim, 300);
    spawnEnemyBulletForTest(sim, sim.player);
    sim.step(idle);
    expect(sim.player.invulnEndTick).toBe(39);
    sim.step(cast);
    expect(sim.player.invulnEndTick).toBe(39);
    expect(sim.player.shieldClockStartTick).toBe(0);
  });
});

describe('여우불 개화', () => {
  it('시전 위치에서 0·14·28틱에 다수 적에게 24씩 3회 적중하고 경계 밖은 보존한다', () => {
    const sim = combat('soha');
    const left = target(sim, 68); // 240 - 160 - 해치 반경 12
    const right = target(sim, 300);
    const outside = target(sim, 412.1);
    const events = sim.step(cast);
    expect(events[0]).toEqual({
      type: 'ultimateCast', ultimateId: 'foxfire_bloom', characterId: 'soha', x: 240, y: 144, radiusPx: 160,
    });
    const later = stepN(sim, 29, makeInput({ moveX: 1 }));
    expect(later.filter(({ ev }) => ev.type === 'ultimatePulse').map((e) => e.tick)).toEqual([14, 28]);
    expect([left.hp, right.hp, outside.hp]).toEqual([28, 28, 100]);
    expect(sim.player.x).toBeGreaterThan(300);
    expect(sim.player.ultimateGauge).toBe(0);
    expect(sim.player.ultimate).toBeNull();
  });

  it('각 파동에만 반경과 겹치는 모든 적 탄을 지우되 바깥 탄·아군 탄은 유지한다', () => {
    const sim = combat('soha');
    target(sim, 450);
    const far = spawnEnemyBulletForTest(sim, { x: 403.1, y: 144 });
    const own = spawnEnemyBulletForTest(sim, { x: 280, y: 144 });
    own.owner = 'player';
    for (const tick of [0, 14, 28]) {
      for (const attackKind of ['line', 'fan', 'radial'] as const) {
        spawnEnemyBulletForTest(sim, { x: 403, y: 144, attackKind, erasable: false });
      }
      const gap = tick - sim.tick;
      expect(stepN(sim, gap).some(({ ev }) => ev.type === 'bulletErased')).toBe(false);
      expect(sim.projectiles).toHaveLength(5);
      const events = sim.step(tick === 0 ? cast : idle);
      expect(events.filter((e) => e.type === 'bulletErased' && e.by === 'ultimate')).toHaveLength(3);
      expect(sim.projectiles).toEqual([far, own]);
    }
  });
});

describe('여우비 수채화 폭우', () => {
  it('최근접 적 중심에 고정하고 400ms마다 적별 총 72 피해를 준다. 탄 소거는 없다', () => {
    const sim = combat('yeonha');
    const edge = target(sim, 420);
    const near = target(sim, 280);
    const outside = target(sim, 139);
    const bullet = spawnEnemyBulletForTest(sim, { x: 285, y: 144 });
    const first = sim.step(cast);
    expect(first[0]).toEqual({
      type: 'ultimateCast', ultimateId: 'sunshower_downpour', characterId: 'yeonha', x: 280, y: 144, radiusPx: 128,
    });
    expect(first.filter((e) => e.type === 'ultimatePulse')).toHaveLength(1);
    near.x = 304;
    const later = stepN(sim, 131);
    expect(later.filter(({ ev }) => ev.type === 'ultimatePulse').map((e) => e.tick)).toEqual([24, 48, 72, 96, 120]);
    expect([edge.hp, near.hp, outside.hp]).toEqual([28, 28, 100]);
    expect(outside.slowEndTick).toBe(0);
    expect(sim.projectiles).toContain(bullet);
    expect(sim.player.ultimate).toBeNull();
    expect(sim.player.ultimateGauge).toBe(0);
    expect(edge.slowEndTick).toBe(sim.tick + 36);
    stepN(sim, 36);
    expect(movementFactor(simState(sim), edge)).toBe(1);
  });

  it('사거리 안의 적이 없으면 연하를 중심으로 발동하고, 첫 적중 전에는 둔화하지 않는다', () => {
    const sim = combat('yeonha');
    sim.player.x = 80;
    const late = target(sim, 440);
    sim.step(cast);
    expect(sim.player.ultimate).toMatchObject({ x: 80, y: 144 });
    late.x = 165;
    stepN(sim, 23);
    expect(late.slowEndTick).toBe(0);
    expect(late.hp).toBe(100);
    sim.step(idle);
    expect(late.hp).toBe(88);
    expect(late.slowEndTick).toBe(sim.tick + 36);
  });

  it('재적중해도 둔화가 중첩되지 않고, 이탈한 일반 적은 36번 이동 후 원래 속도로 돌아온다', () => {
    const sim = combat('yeonha');
    sim.player.x = 25;
    const enemy = target(sim, 105);
    sim.step(cast);
    stepN(sim, 24);
    expect(enemy.hp).toBe(76);
    enemy.x = 420;
    enemy.ai = 'move';
    const x = enemy.x;
    stepN(sim, 36);
    expect(enemy.x).toBeCloseTo(x - 76 * 0.65 * 36 / 60, 8);
    expect(enemy.slowEndTick).toBe(sim.tick);
    const before = enemy.x;
    sim.step(idle);
    expect(before - enemy.x).toBeCloseTo(76 / 60, 8);
  });

  it('보스 돌진은 65% 이동 거리로 30틱 뒤 정상 후딜에 진입하고 다음 돌진은 정상 속도다', () => {
    const sim = combat('yeonha');
    const boss = spawnBossForTest(sim, 70, 144);
    freezeForTest(boss);
    sim.step(cast);
    const startRush = () => {
      boss.stage = 'active';
      boss.stageStartTick = sim.tick;
      boss.patternId = 'current_rush';
      boss.patternKind = 'charge';
      boss.lockedDirX = 1;
      boss.lockedDirY = 0;
    };
    startRush();
    stepN(sim, 30);
    expect(boss.x).toBeCloseTo(70 + 420 * 0.65 / 2, 8);
    expect(sim.step(idle)).toContainEqual({ type: 'chargeEnded', uid: boss.uid, isBoss: true, reason: 'duration' });
    expect(boss.stage).toBe('recovery');
    freezeForTest(boss);
    stepN(sim, 137);
    expect(sim.tick).toBe(169);
    expect(movementFactor(simState(sim), boss)).toBe(1);
    const before = boss.x;
    startRush();
    sim.step(idle);
    expect(boss.x - before).toBeCloseTo(420 / 60, 8);
  });

  it('이동 배율은 원본을 덮어쓰지 않으며 비정상 값에서도 정지하거나 NaN이 되지 않는다', () => {
    const sim = combat('yeonha');
    const enemy = target(sim, 170);
    const state = simState(sim);
    sim.step(cast);
    state.character.ultimate.slowPercent = 250;
    expect(movementFactor(state, enemy)).toBe(0.1);
    state.character.ultimate.slowPercent = NaN;
    expect(movementFactor(state, enemy)).toBe(1);
    expect(state.defs.enemies.get(enemy.defId)?.movePxS).toBe(76);
  });
});

describe('궁극기 정리', () => {
  it.each(['soha', 'yeonha'])('%s의 마지막 적 처치와 함께 잔여 파동과 둔화가 사라진다', (id) => {
    const sim = combat(id);
    const e = target(sim, 270);
    e.hp = 1;
    const events = sim.step(cast).map((x) => x.type);
    expect(events).toContain('roomCleared');
    expect(sim.player.ultimate).toBeNull();
    expect(e.slowEndTick).toBe(0);
    expect(sim.player.ultimateGauge).toBe(0);
    expect(stepN(sim, 150)).toEqual([]);
  });

  it.each(['방 이동', '사망'])('%s 때 폭우와 둔화를 즉시 정리하고 남은 충전량만 보존한다', (reason) => {
    const sim = combat('yeonha');
    const enemy = target(sim, 210);
    sim.step(cast);
    sim.player.ultimateGauge = 36;
    expect(enemy.slowEndTick).toBeGreaterThan(0);
    if (reason === '방 이동') enterRoomForTest(sim, 2);
    else {
      sim.queueDebug({ type: 'setPlayerHp', hp: 0 });
      sim.step(idle);
    }
    expect(sim.player.ultimate).toBeNull();
    expect(sim.player.ultimateGauge).toBe(36);
    expect(enemy.slowEndTick).toBe(0);
    expect(stepN(sim, 150).some(({ ev }) => ev.type === 'ultimatePulse')).toBe(false);
  });
});
