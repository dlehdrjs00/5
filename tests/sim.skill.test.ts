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

describe('소하 스킬 petal_step (dash)', () => {
  it('벽이 없으면 정확히 96px 이동, 350ms 무적, 경로의 적에게 1회 24 피해', () => {
    const sim = combatSim('soha');
    const keeper = spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    const target = spawnEnemyForTest(sim, 'rain_haechi', 300, 144, { frozen: true });
    const castTick = sim.tick;
    const ev = stepN(sim, 1, makeInput({ skillPressed: true, moveX: 1 }));
    // PRE 이동(150px/s → 2.5px) 후 skill 단계에서 시전된다
    const cast = ofType(ev, 'skillCast')[0]?.ev;
    expect(cast).toMatchObject({ skillId: 'petal_step', skillType: 'dash', dirDeg: 0, x: 242.5, y: 144 });
    const castX = cast?.x ?? 0;
    expect(sim.player.x).toBe(castX + 8);
    expect(sim.player.invulnEndTick).toBe(castTick + 21);
    ev.push(...stepN(sim, 11, makeInput({ moveX: -1, attackHeld: true }))); // 이동·기본공격 잠금
    expect(sim.player.x - castX).toBe(96);
    expect(sim.player.y).toBe(144);
    expect(sim.player.skill).toBeNull();
    const ended = ofType(ev, 'dashEnded');
    expect(ended).toHaveLength(1);
    expect(ended[0]?.tick).toBe(castTick + 11);
    expect(ended[0]?.ev.reason).toBe('range');
    const hits = ofType(ev, 'enemyDamaged').filter((x) => x.ev.uid === target.uid);
    expect(hits.map((x) => [x.ev.amount, x.ev.source])).toEqual([[24, 'dash']]);
    expect(ofType(ev, 'enemyDamaged').filter((x) => x.ev.uid === keeper.uid)).toHaveLength(0);
    expect(ofType(ev, 'basicAttack')).toHaveLength(0);
    // 쿨타임 7000ms
    expect(sim.player.skillReadyTick).toBe(castTick + 420);
    expect(sim.getSkillCooldownRemainingMs()).toBe(7000 - (sim.tick - castTick) * (1000 / 60));
  });

  it('지울 수 있는 적탄만 제거하고, 지울 수 없는 탄/지면 공격은 남는다(무적으로 무시)', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    const lantern = spawnEnemyForTest(sim, 'mist_lantern', 60, 260, { frozen: true });
    const erasable = spawnEnemyBulletForTest(sim, { x: 290, y: 164, attackKind: 'radial', erasable: true, color: '#F36993' });
    const fanShot = spawnEnemyBulletForTest(sim, { x: 320, y: 124, attackKind: 'fan', erasable: true });
    const solid = spawnEnemyBulletForTest(sim, { x: 310, y: 164, attackKind: 'line', erasable: false });
    const ev = stepN(sim, 1, makeInput({ skillPressed: true, moveX: 1 }));
    s.pendingPlayerHits.push({ ownerUid: lantern.uid, damage: 3, sourceKind: 'ground' });
    ev.push(...stepN(sim, 11, makeInput()));
    const erased = ofType(ev, 'bulletErased');
    expect(erased).toHaveLength(2);
    expect(erased.every((x) => x.ev.by === 'dash' && x.ev.color === '#EF485C')).toBe(true);
    expect(sim.projectiles).toContain(solid);
    expect(sim.projectiles).not.toContain(erasable);
    expect(sim.projectiles).not.toContain(fanShot);
    expect(ofType(ev, 'playerHitIgnored')).toHaveLength(1);
    expect(ofType(ev, 'playerDamaged')).toHaveLength(0);
  });

  it('탄 제거 경계: 대시 이동 구간에서 hitRadiusPx + 탄 반지름 이내면 지우고(by dash, vfxColor) 0.5px 더 멀면 남긴다 (양쪽)', () => {
    const data = freshData();
    const skill = data.characters.find((c) => c.id === 'soha')?.skill;
    if (skill === undefined || skill.type !== 'dash') throw new Error('소하 대시 스킬 정의가 없다');
    expect(skill.canClearBullets).toBe(true);
    const reach = skill.hitRadiusPx + data.meta.rules.attacks.projectileRadiusPx;
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true }); // 방 정리를 막는다 (경로 밖)
    const p = sim.player;
    const x = p.x + skill.range / 2; // 대시 경로 한가운데 (오른쪽으로 대시)
    const near = [spawnEnemyBulletForTest(sim, { x, y: p.y + reach - 0.5 }), spawnEnemyBulletForTest(sim, { x, y: p.y - (reach - 0.5) })];
    const far = [spawnEnemyBulletForTest(sim, { x, y: p.y + reach + 0.5 }), spawnEnemyBulletForTest(sim, { x, y: p.y - (reach + 0.5) })];
    const ev = stepN(sim, 1, makeInput({ skillPressed: true, moveX: 1 }));
    ev.push(...stepN(sim, msToTicksCeil(skill.duration, data.meta.rules.tickHz)));
    expect(ofType(ev, 'dashEnded')).toHaveLength(1);
    expect(ofType(ev, 'bulletErased').map((x) => [x.ev.by, x.ev.color])).toEqual(near.map(() => ['dash', skill.vfxColor]));
    for (const b of near) expect(sim.projectiles).not.toContain(b);
    expect(sim.projectiles).toEqual(far);
  });

  it('벽에 막히면 그 자리에서 멈춘다 (wall)', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    simState(sim).player.x = 440;
    const ev = stepN(sim, 12, makeInput({ skillPressed: true, moveX: 1 }));
    expect(sim.player.x).toBe(472);
    expect(ofType(ev, 'dashEnded')[0]?.ev.reason).toBe('wall');
  });

  it('이동 입력이 없으면 가장 가까운 적(160px) 방향, 그것도 없으면 facing', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 240, 60, { frozen: true }); // 위쪽 84px
    const ev = stepN(sim, 1, makeInput({ skillPressed: true }));
    expect(ofType(ev, 'skillCast')[0]?.ev.dirDeg).toBeCloseTo(-90, 9);

    const sim2 = combatSim('soha');
    spawnEnemyForTest(sim2, 'rain_haechi', 470, 280, { frozen: true }); // 160px 밖
    simState(sim2).player.facingDeg = 180;
    const ev2 = stepN(sim2, 1, makeInput({ skillPressed: true }));
    expect(ofType(ev2, 'skillCast')[0]?.ev.dirDeg).toBe(180);
  });

  it('무적 대시로 돌진을 통과하면 그 돌진은 다시 맞히지 못한다 (접촉 = 1회 시도)', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    // 첫 틱부터 플레이어(240)와 겹치는 위치에서 +X 로 돌진 — 약 8틱 동안 통과한다
    const haechi = spawnEnemyForTest(sim, 'rain_haechi', 225, 144, { active: true });
    haechi.ai = 'charge';
    haechi.stateStartTick = s.tick;
    haechi.lockedDirX = 1;
    haechi.lockedDirY = 0;
    haechi.lockedDirDeg = 0;
    s.player.invulnEndTick = s.tick + 3;
    const ev = stepN(sim, 20, makeInput());
    expect(haechi.chargeHits).toBe(1);
    expect(ofType(ev, 'playerHitIgnored')).toHaveLength(1);
    expect(ofType(ev, 'playerDamaged')).toHaveLength(0);
    expect(haechi.x).toBeGreaterThan(260); // 무적이 끝난 뒤에도 겹쳐 지나갔다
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
