import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  makeInput,
  placeFloorItemForTest,
  simState,
  spawnEnemyForTest,
  stepN,
  type TickedEvent,
} from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

/** 일반 방(1번)에 들어가 로스터를 비운 전투 시뮬레이션 */
function combatSim(characterId: string, data: GameData = freshData()): RunSimulation {
  const sim = new RunSimulation({ data, characterId, seed: 7 });
  sim.step(makeInput()); // 생성자 이벤트 소비
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  return sim;
}

function damagedOf(events: readonly TickedEvent[], uid: number): Extract<SimEvent, { type: 'enemyDamaged' }>[] {
  const out: Extract<SimEvent, { type: 'enemyDamaged' }>[] = [];
  for (const { ev } of events) if (ev.type === 'enemyDamaged' && ev.uid === uid) out.push(ev);
  return out;
}

function ofType<T extends SimEvent['type']>(events: readonly TickedEvent[], type: T): Array<Extract<SimEvent, { type: T }>> {
  const out: Array<Extract<SimEvent, { type: T }>> = [];
  for (const { ev } of events) if (ev.type === type) out.push(ev as Extract<SimEvent, { type: T }>);
  return out;
}

describe('근접 기본 공격', () => {
  it('휘두르기당 적 1회 접촉 — 활성 9틱(150ms) 동안 1회만 피해', () => {
    const sim = combatSim('soha');
    const e = spawnEnemyForTest(sim, 'rain_haechi', 280, 144, { frozen: true });
    const t0 = sim.tick;
    const ev = stepN(sim, 9, makeInput({ attackHeld: true }));
    const hits = damagedOf(ev, e.uid);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ amount: 12, source: 'swing', hpAfter: 24 });
    expect(sim.player.swing).toBeNull(); // 9틱 활성 후 제거
    // 다음 공격은 intervalMs 500 = 30틱 뒤
    const more = stepN(sim, 30, makeInput({ attackHeld: true }));
    const attacks = ofType(more, 'basicAttack');
    expect(attacks).toHaveLength(1);
    expect(more.find((x) => x.ev.type === 'basicAttack')?.tick).toBe(t0 + 30);
    expect(damagedOf(more, e.uid)).toHaveLength(1);
  });

  it('수련 쌍부채(hitsPerContact 2)는 같은 적에게 피해 2회, MP 4 소모', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    s.player.lootWeaponId = 'lotus_fans';
    const e = spawnEnemyForTest(sim, 'rain_haechi', 280, 144, { frozen: true });
    const ev = stepN(sim, 9, makeInput({ attackHeld: true }));
    const hits = damagedOf(ev, e.uid);
    expect(hits.map((h) => h.amount)).toEqual([8, 8]);
    expect(e.hp).toBe(36 - 16);
    expect(sim.player.mp).toBe(60 - 4);
  });

  it('만월 옥고리는 360° — 앞·뒤·위 모두 적중, 기본 우산(120°)은 뒤를 못 친다', () => {
    const jade = combatSim('soha');
    simState(jade).player.lootWeaponId = 'full_moon_jade';
    const front = spawnEnemyForTest(jade, 'rain_haechi', 280, 144, { frozen: true });
    const back = spawnEnemyForTest(jade, 'rain_haechi', 200, 144, { frozen: true });
    const up = spawnEnemyForTest(jade, 'rain_haechi', 240, 104, { frozen: true });
    const ev = stepN(jade, 12, makeInput({ attackHeld: true }));
    for (const e of [front, back, up]) expect(damagedOf(ev, e.uid).map((h) => h.amount)).toEqual([30]);

    const parasol = combatSim('soha');
    const f2 = spawnEnemyForTest(parasol, 'rain_haechi', 280, 144, { frozen: true });
    const b2 = spawnEnemyForTest(parasol, 'rain_haechi', 196, 144, { frozen: true });
    // 가장 가까운 대상이 앞쪽이 되도록 뒤쪽은 조금 더 멀리 둔다
    const ev2 = stepN(parasol, 9, makeInput({ attackHeld: true }));
    expect(damagedOf(ev2, f2.uid)).toHaveLength(1);
    expect(damagedOf(ev2, b2.uid)).toHaveLength(0);
  });

  it('휘두르기 원점은 플레이어 위치를 따라가고 방향은 고정된다', () => {
    const sim = combatSim('soha');
    const e = spawnEnemyForTest(sim, 'rain_haechi', 330, 144, { frozen: true }); // 사거리 밖 (90 > 52+12)
    const first = stepN(sim, 1, makeInput({ attackHeld: true }));
    expect(ofType(first, 'basicAttack')[0]).toMatchObject({ targetUid: null, dirDeg: 0 });
    expect(damagedOf(first, e.uid)).toHaveLength(0);
    sim.queueDebug({ type: 'teleportPlayer', x: 290, y: 144 });
    const second = stepN(sim, 1, makeInput());
    const sw = sim.player.swing;
    expect(sw).not.toBeNull();
    expect(sw?.x).toBe(290);
    expect(sw?.dirDeg).toBe(0);
    expect(damagedOf(second, e.uid)).toHaveLength(1);
  });

  it('대상이 없으면 이동 방향, 이동도 없으면 facing 으로 휘두른다', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    const ev = stepN(sim, 1, makeInput({ attackHeld: true, moveY: -1 }));
    expect(ofType(ev, 'basicAttack')[0]?.dirDeg).toBeCloseTo(-90, 9);
  });
});

describe('루팅 무기와 MP (dungeon.loot)', () => {
  it('MP 충분 → 루팅 무기 사용 + MP 차감, 부족 → 이번 공격만 기본 무기(starterFallback)', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    s.player.lootWeaponId = 'crescent_hairpin';
    spawnEnemyForTest(sim, 'rain_haechi', 280, 144, { frozen: true });
    expect(sim.getNextAttackWeaponId()).toBe('crescent_hairpin');
    const ev = stepN(sim, 1, makeInput({ attackHeld: true }));
    expect(ofType(ev, 'basicAttack')[0]).toMatchObject({ weaponId: 'crescent_hairpin', usedLoot: true, category: 'melee' });
    expect(sim.player.mp).toBe(58);

    s.player.mp = 1;
    expect(sim.getNextAttackWeaponId()).toBe('sunshower_parasol');
    const ev2 = stepN(sim, 18, makeInput({ attackHeld: true })); // 비녀 interval 300ms = 18틱
    expect(ofType(ev2, 'starterFallback')).toEqual([
      { type: 'starterFallback', lootWeaponId: 'crescent_hairpin', mp: 1, cost: 2 },
    ]);
    expect(ofType(ev2, 'basicAttack')[0]).toMatchObject({ weaponId: 'sunshower_parasol', usedLoot: false });
    expect(sim.player.mp).toBe(1);
    expect(sim.player.lootWeaponId).toBe('crescent_hairpin'); // 루팅 무기는 유지

    s.player.mp = 2;
    expect(sim.getNextAttackWeaponId()).toBe('crescent_hairpin');
  });

  it('바닥 무기 장착 시 기존 루팅 무기는 파괴된다 (바닥에 남지 않음)', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    s.player.lootWeaponId = 'crescent_hairpin';
    const uid = placeFloorItemForTest(sim, 'lotus_fans', 250, 144);
    expect(sim.getInteraction()).toEqual({ kind: 'loot', floorUid: uid, weaponId: 'lotus_fans' });
    const ev = stepN(sim, 1, makeInput({ interactPressed: true }));
    expect(ofType(ev, 'lootEquipped')).toEqual([
      { type: 'lootEquipped', weaponId: 'lotus_fans', replacedWeaponId: 'crescent_hairpin' },
    ]);
    expect(sim.player.lootWeaponId).toBe('lotus_fans');
    expect(sim.floorItems).toHaveLength(0);
    expect(sim.player.starterWeaponId).toBe('sunshower_parasol');
  });

  it('상호작용 사거리 밖의 바닥 무기는 장착되지 않는다', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 60, 260, { frozen: true });
    placeFloorItemForTest(sim, 'lotus_fans', 240 + 37, 144);
    expect(sim.getInteraction()).toBeNull();
    stepN(sim, 1, makeInput({ interactPressed: true }));
    expect(sim.player.lootWeaponId).toBeNull();
  });
});

describe('원거리 기본 공격', () => {
  it('사거리 밖이면 noFire — 탄·MP·쿨타임 소모 없음 (기본 무기·루팅 무기 모두)', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 8;
    spawnEnemyForTest(sim, 'ink_kingfisher', 470, 144, { frozen: true }); // edge 453
    const readyBefore = s.player.attackReadyTick;
    let ev = stepN(sim, 30, makeInput({ attackHeld: true }));
    expect(ofType(ev, 'basicAttack')).toHaveLength(0);
    expect(sim.projectiles).toHaveLength(0);
    expect(s.player.attackReadyTick).toBe(readyBefore);

    s.player.lootWeaponId = 'willow_bow'; // range 360, mpCost 2
    ev = stepN(sim, 30, makeInput({ attackHeld: true }));
    expect(ofType(ev, 'basicAttack')).toHaveLength(0);
    expect(sim.player.mp).toBe(90);
    expect(s.player.attackReadyTick).toBe(readyBefore);

    // 사거리 안으로 들어오면 즉시 발사
    s.player.x = 200;
    ev = stepN(sim, 1, makeInput({ attackHeld: true }));
    expect(ofType(ev, 'basicAttack')[0]).toMatchObject({ weaponId: 'willow_bow', category: 'ranged', usedLoot: true });
    expect(sim.player.mp).toBe(88);
    expect(sim.projectiles.filter((p) => p.owner === 'player')).toHaveLength(1);
  });

  it('버들잎 각궁은 서로 다른 적 최대 2명까지 관통한다', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 40;
    s.player.lootWeaponId = 'willow_bow';
    const e1 = spawnEnemyForTest(sim, 'rain_haechi', 140, 144, { frozen: true });
    const e2 = spawnEnemyForTest(sim, 'rain_haechi', 200, 144, { frozen: true });
    const e3 = spawnEnemyForTest(sim, 'rain_haechi', 260, 144, { frozen: true });
    const ev = stepN(sim, 1, makeInput({ attackPressed: true }));
    ev.push(...stepN(sim, 60, makeInput()));
    expect(damagedOf(ev, e1.uid).map((h) => [h.amount, h.source])).toEqual([[12, 'projectile']]);
    expect(damagedOf(ev, e2.uid).map((h) => [h.amount, h.source])).toEqual([[12, 'projectile']]);
    expect(damagedOf(ev, e3.uid)).toHaveLength(0);
    expect(sim.projectiles).toHaveLength(0);
  });

  it('오색 유리 풍경: 첫 적에 닿으면 폭발 — 직격 대상도 폭발 피해만 1회', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 40;
    s.player.lootWeaponId = 'rain_chime';
    const direct = spawnEnemyForTest(sim, 'rain_haechi', 140, 144, { frozen: true });
    const near = spawnEnemyForTest(sim, 'rain_haechi', 140, 184, { frozen: true });
    const far = spawnEnemyForTest(sim, 'rain_haechi', 140, 260, { frozen: true });
    const ev = stepN(sim, 1, makeInput({ attackPressed: true }));
    ev.push(...stepN(sim, 40, makeInput()));
    expect(damagedOf(ev, direct.uid).map((h) => [h.amount, h.source])).toEqual([[18, 'impact']]);
    expect(damagedOf(ev, near.uid).map((h) => [h.amount, h.source])).toEqual([[18, 'impact']]);
    expect(damagedOf(ev, far.uid)).toHaveLength(0);
    const impacts = ofType(ev, 'impact');
    expect(impacts).toHaveLength(1);
    expect(impacts[0]).toMatchObject({ weaponId: 'rain_chime', radiusPx: 44, y: 144 });
    expect(impacts[0]?.x).toBeCloseTo(140 - 12 - 3, 6);
    expect(sim.player.mp).toBe(90 - 5);
  });

  it('종이제비 부적은 3발을 -15/0/+15° 로 발사한다', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.lootWeaponId = 'paper_swallow';
    spawnEnemyForTest(sim, 'rain_haechi', 400, 144, { frozen: true });
    stepN(sim, 1, makeInput({ attackPressed: true }));
    const degs = sim.projectiles.filter((p) => p.owner === 'player').map((p) => Math.round(p.dirDeg));
    expect(degs).toEqual([-15, 0, 15]);
  });
});

describe('전투 밖 자원 동결 (run.freezeResourcesOutsideCombat)', () => {
  it('시작 방(비전투)에서 루팅 근접 무기를 휘둘러도 MP 가 줄지 않는다', () => {
    const sim = new RunSimulation({ data: freshData(), characterId: 'soha', seed: 7 });
    sim.step(makeInput()); // 생성자 이벤트 소비
    expect(sim.room.phase).toBe('peaceful');
    const s = simState(sim);
    s.player.lootWeaponId = 'lotus_fans';
    const mpBefore = sim.player.mp;
    const ev = stepN(sim, 1, makeInput({ attackHeld: true }));
    expect(ofType(ev, 'basicAttack')[0]).toMatchObject({ weaponId: 'lotus_fans', usedLoot: true });
    expect(sim.player.mp).toBe(mpBefore);
  });

  it('동결 플래그를 끄면 비전투 방에서도 MP 를 소모한다', () => {
    const data = freshData();
    data.meta.rules.run.freezeResourcesOutsideCombat = false;
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 7 });
    sim.step(makeInput());
    const s = simState(sim);
    s.player.lootWeaponId = 'lotus_fans';
    const mpBefore = sim.player.mp;
    stepN(sim, 1, makeInput({ attackHeld: true }));
    const lotus = data.weapons.find((w) => w.id === 'lotus_fans');
    expect(sim.player.mp).toBe(mpBefore - (lotus?.mpCost ?? 0));
  });

  it('전투 중에는 평소대로 MP 를 소모한다', () => {
    const sim = combatSim('soha');
    const s = simState(sim);
    s.player.lootWeaponId = 'lotus_fans';
    spawnEnemyForTest(sim, 'rain_haechi', 280, 144, { frozen: true });
    const mpBefore = sim.player.mp;
    stepN(sim, 1, makeInput({ attackHeld: true }));
    expect(sim.player.mp).toBe(mpBefore - 4);
  });
});
