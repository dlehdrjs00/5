import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  makeInput,
  simState,
  spawnEnemyBulletForTest,
  spawnEnemyForTest,
  stepN,
  type TickedEvent,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

function combatSim(characterId: string): RunSimulation {
  const sim = new RunSimulation({ data: freshData(), characterId, seed: 3 });
  sim.step(makeInput());
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  return sim;
}

function ofType<T extends SimEvent['type']>(events: readonly TickedEvent[], type: T): Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> {
  const out: Array<{ tick: number; ev: Extract<SimEvent, { type: T }> }> = [];
  for (const x of events) if (x.ev.type === type) out.push({ tick: x.tick, ev: x.ev as Extract<SimEvent, { type: T }> });
  return out;
}

describe('소하 스킬 petal_step (slash)', () => {
  it('시전 틱부터 9틱 제자리 고정, 입력 반대쪽 최근접 조준, 전방 다수에게 적당 1회', () => {
    const sim = combatSim('soha');
    const front = spawnEnemyForTest(sim, 'rain_haechi', 300, 144, { frozen: true });
    const side = spawnEnemyForTest(sim, 'rain_haechi', 292, 232, { frozen: true });
    const back = spawnEnemyForTest(sim, 'rain_haechi', 150, 144, { frozen: true });
    const outside = spawnEnemyForTest(sim, 'rain_haechi', 373, 144, { frozen: true });
    const castTick = sim.tick;
    const input = makeInput({ moveX: -1, attackHeld: true });
    const ev = stepN(sim, 1, { ...input, skillPressed: true });
    expect(ofType(ev, 'skillCast')[0]?.ev).toMatchObject({
      skillId: 'petal_step', skillType: 'slash', dirDeg: 0, x: 240, y: 144,
    });
    expect(sim.player.skill).toMatchObject({ startTick: castTick, endTick: castTick + 9, rangePx: 120, arcDeg: 144 });
    expect(sim.isPlayerInvulnerable()).toBe(false);
    ev.push(...stepN(sim, 7, input));
    expect(sim.player.skill?.type).toBe('slash');
    ev.push(...stepN(sim, 1, input));
    expect(sim.player.skill).toBeNull();
    expect(sim.player).toMatchObject({ x: 240, y: 144 });
    expect(ofType(ev, 'enemyDamaged').map(({ ev: e }) => [e.uid, e.amount, e.source]))
      .toEqual([[front.uid, 30, 'slash'], [side.uid, 30, 'slash']]);
    expect(back.hp).toBe(back.maxHp);
    expect(outside.hp).toBe(outside.maxHp);
    expect(ofType(ev, 'basicAttack')).toHaveLength(0);
    expect(sim.player.skillReadyTick).toBe(castTick + 420);
    expect(sim.getSkillCooldownRemainingMs()).toBe(6850);
    // 쿨타임 중 거부된 스킬은 이동/공격을 막지 않는다.
    expect(sim.step({ ...input, skillPressed: true })).toContainEqual(expect.objectContaining({ type: 'basicAttack' }));
    expect(sim.player.x).toBeLessThan(240);
  });

  it('사거리 안 적이 없으면 이동 방향, 정지 시 마지막 시선으로 참격한다', () => {
    for (const moving of [true, false]) {
      const sim = combatSim('soha');
      spawnEnemyForTest(sim, 'rain_haechi', 470, 280, { frozen: true });
      simState(sim).player.facingDeg = 180;
      const ev = stepN(sim, 1, makeInput({ skillPressed: true, moveY: moving ? -1 : 0 }));
      expect(ofType(ev, 'skillCast')[0]?.ev.dirDeg).toBeCloseTo(moving ? -90 : 180);
      expect(sim.player).toMatchObject({ x: 240, y: 144 });
    }
  });

  it('범위 안의 모든 적 탄을 소거하지만 후방 탄과 지면 공격은 남는다', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    const lantern = spawnEnemyForTest(sim, 'mist_lantern', 60, 260, { frozen: true });
    spawnEnemyBulletForTest(sim, { x: 290, y: 164, attackKind: 'radial' });
    spawnEnemyBulletForTest(sim, { x: 320, y: 124, attackKind: 'fan' });
    spawnEnemyBulletForTest(sim, { x: 310, y: 164, attackKind: 'line', erasable: false });
    const behind = spawnEnemyBulletForTest(sim, { x: 170, y: 144 });
    s.pendingPlayerHits.push({ ownerUid: lantern.uid, damage: 3, sourceKind: 'ground' });
    const ev = stepN(sim, 1, makeInput({ skillPressed: true, moveX: 1 }));
    const erased = ofType(ev, 'bulletErased');
    expect(erased).toHaveLength(3);
    expect(erased.every((x) => x.ev.by === 'slash' && x.ev.color === '#EF485C')).toBe(true);
    expect(sim.projectiles).toEqual([behind]);
    expect(ofType(ev, 'playerDamaged')[0]?.ev).toMatchObject({ amount: 3, sourceKind: 'ground' });
  });

  it('부채꼴 양쪽·사거리 경계에서 탄 반지름까지 포함해 소거하고, 0.5px 밖은 보존한다', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    const r = sim.data.meta.rules.attacks.projectileRadiusPx;
    const border = (extra: number) => {
      const edge = (sign: number) => {
        const t = 72 * Math.PI / 180;
        const x = 240 + 90 * Math.cos(t) - (r + extra) * Math.sin(t);
        const y = 144 + sign * (90 * Math.sin(t) + (r + extra) * Math.cos(t));
        return spawnEnemyBulletForTest(sim, { x, y });
      };
      return [edge(1), edge(-1), spawnEnemyBulletForTest(sim, { x: 240 + 120 + r + extra, y: 144 })];
    };
    border(0);
    const outside = border(0.5);
    const ev = stepN(sim, 1, makeInput({ skillPressed: true, moveX: 1 }));
    expect(ofType(ev, 'bulletErased')).toHaveLength(3);
    expect(sim.projectiles).toEqual(outside);
  });

  it('마지막 활성 틱에 진입한 적·적탄까지 처리하며 다음 틱에는 판정이 없다', () => {
    const sim = combatSim('soha');
    const late = spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    const def = simState(sim).character.skill;
    sim.step(makeInput({ skillPressed: true }));
    stepN(sim, msToTicksCeil(def.duration, sim.tickHz) - 2);
    late.x = 300;
    late.y = 144;
    const spawn = () => spawnEnemyBulletForTest(sim, { x: 280, y: 144 });
    spawn();
    const last = stepN(sim, 1);
    expect(ofType(last, 'enemyDamaged')[0]?.ev.uid).toBe(late.uid);
    expect(ofType(last, 'bulletErased')).toHaveLength(1);
    const after = spawn();
    spawnEnemyForTest(sim, 'rain_haechi', 300, 144, { frozen: true });
    expect(ofType(stepN(sim, 1), 'enemyDamaged')).toHaveLength(0);
    expect(sim.projectiles).toEqual([after]);
  });

  it('루팅한 각궁에서 이미 발사된 아군 탄은 참격과 회피 중에도 날아가 적중한다', () => {
    const sim = combatSim('soha');
    simState(sim).player.lootWeaponId = 'willow_bow';
    const target = spawnEnemyForTest(sim, 'rain_haechi', 310, 144, { frozen: true });
    sim.step(makeInput({ attackPressed: true }));
    const slash = sim.step(makeInput({ skillPressed: true }));
    expect(slash).toContainEqual(expect.objectContaining({ type: 'enemyDamaged', source: 'slash' }));
    expect(slash.some(({ type }) => type === 'bulletErased')).toBe(false);
    sim.step(makeInput({ dodgePressed: true, moveY: -1 }));
    const hits = ofType(stepN(sim, 7), 'enemyDamaged');
    expect(sim.player.dodge).not.toBeNull();
    expect(hits.map(({ ev }) => [ev.uid, ev.source])).toEqual([[target.uid, 'projectile']]);
  });

  it('MP 부족으로 참격이 거부된 틱에는 정상 속도로 이동한다', () => {
    const sim = combatSim('soha');
    const { character, player } = simState(sim);
    character.skill.mpCost = 1;
    player.mp = 0;
    spawnEnemyForTest(sim, 'rain_haechi', 440, 144, { frozen: true });
    const { x } = player;
    const ev = sim.step(makeInput({ skillPressed: true, moveX: 1 }));
    expect(ev).toContainEqual({ type: 'skillRejected', skillId: 'petal_step', reason: 'insufficientMp' });
    expect(player.x).toBeCloseTo(x + player.speedPxS / sim.tickHz);
    expect(sim.getSkillCooldownRemainingMs()).toBe(0);
  });

  it('쿨타임 중 재시전은 거부된다', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    stepN(sim, 1, makeInput({ skillPressed: true }));
    const ev = stepN(sim, 30, makeInput({ skillPressed: true }));
    const rejected = ofType(ev, 'skillRejected');
    expect(rejected.length).toBe(30);
    expect(rejected[0]?.ev.reason).toBe('cooldown');
    expect(ofType(ev, 'skillCast')).toHaveLength(0);
  });
});

describe('연하 스킬 watercolor_garden (targetPulse)', () => {
  it('시전 시 대상이 없으면 거부(쿨타임 미소모)', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 40;
    spawnEnemyForTest(sim, 'rain_haechi', 460, 144, { frozen: true }); // edge 408 > 250
    const before = s.player.skillReadyTick;
    const ev = stepN(sim, 1, makeInput({ skillPressed: true }));
    expect(ofType(ev, 'skillRejected')[0]?.ev).toEqual({ type: 'skillRejected', skillId: 'watercolor_garden', reason: 'noTarget' });
    expect(s.player.skillReadyTick).toBe(before);
    expect(s.player.skill).toBeNull();
  });

  it('0/500/1000/1500ms 4회 펄스, 매 펄스 재탐색, 대상 없으면 pulseSkipped', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 40;
    const a = spawnEnemyForTest(sim, 'rain_haechi', 100, 144, { frozen: true });
    const b = spawnEnemyForTest(sim, 'rain_haechi', 460, 40, { frozen: true });
    const C = sim.tick;
    const ev = stepN(sim, 1, makeInput({ skillPressed: true }));
    ev.push(...stepN(sim, 29));
    // 1번 펄스 전: a 는 사거리 밖으로, b 는 가까이
    a.x = 460;
    a.y = 144;
    b.x = 40;
    b.y = 200;
    ev.push(...stepN(sim, 30));
    // 2번 펄스 전: 모두 사거리 밖
    b.x = 460;
    b.y = 40;
    ev.push(...stepN(sim, 30));
    // 3번 펄스 전: a 를 대상으로, b 는 a 의 범위(40+12) 안
    a.x = 100;
    a.y = 144;
    b.x = 110;
    b.y = 144;
    ev.push(...stepN(sim, 1));

    const pulses = ofType(ev, 'pulse');
    expect(pulses.map((x) => [x.tick - C, x.ev.index, x.ev.targetUid, x.ev.hitCount])).toEqual([
      [0, 0, a.uid, 1],
      [30, 1, b.uid, 1],
      [90, 3, a.uid, 2],
    ]);
    const skipped = ofType(ev, 'pulseSkipped');
    expect(skipped.map((x) => [x.tick - C, x.ev.index])).toEqual([[60, 2]]);
    const dmg = ofType(ev, 'enemyDamaged');
    expect(dmg.every((x) => x.ev.source === 'pulse' && x.ev.amount === 8)).toBe(true);
    expect(dmg).toHaveLength(4);
    // 스킬 상태는 duration(2000ms = 120틱) 동안 유지 후 제거
    expect(s.player.skill).not.toBeNull();
    stepN(sim, 120 - (sim.tick - C) - 1);
    expect(s.player.skill).not.toBeNull();
    stepN(sim, 1);
    expect(s.player.skill).toBeNull();
    expect(sim.tick - C).toBe(120);
  });

  it('펄스 스킬은 이동·기본 공격을 잠그지 않는다', () => {
    const sim = combatSim('yeonha');
    spawnEnemyForTest(sim, 'rain_haechi', 300, 144, { frozen: true });
    const ev = stepN(sim, 1, makeInput({ skillPressed: true, attackHeld: true, moveY: 1 }));
    expect(ofType(ev, 'skillCast')).toHaveLength(1);
    expect(ofType(ev, 'basicAttack')).toHaveLength(1);
    expect(sim.player.y).toBe(147);
  });
});
