import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, MeleeWeaponDef } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { msToTicksCeil } from '../src/sim/time';
import {
  clearCombatantsForTest,
  enterRoomForTest,
  findShooterDefForTest,
  makeInput,
  moveTickPhaseBefore,
  placeFloorItemForTest,
  simState,
  spawnEnemyBulletForTest,
  spawnEnemyForTest,
  spawnIncomingShotForTest,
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

  it('만월 옥고리는 360° — 앞·뒤·위 모두 적중, 기본 우산(136°)은 뒤를 못 친다', () => {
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
    const e = spawnEnemyForTest(sim, 'rain_haechi', 330, 144, { frozen: true }); // 사거리 밖 (90 > 62+12)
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

  it.each([1, -1])('우산 첫 접촉 시 최대 6°만 보정하고 누적 회전하지 않는다 (방향 %i)', (sign) => {
    const sim = combatSim('soha');
    const side = (angle: number, r: number) => {
      const rad = angle * sign * Math.PI / 180;
      return spawnEnemyForTest(sim, 'rain_haechi', 240 + r * Math.cos(rad), 144 + r * Math.sin(rad), { frozen: true });
    };
    side(180, 170); // 첫 틱 조준 범위 밖. +X 쪽으로 빈 스윙을 시작한다.
    sim.step(makeInput({ attackPressed: true }));
    const first = side(83, 60); // 중심각 83°, 반지름 12. 반각 68°로는 미스, 74°로는 적중.
    expect(damagedOf(stepN(sim, 1), first.uid)).toHaveLength(1);
    expect(sim.player.swing?.dirDeg).toBeCloseTo(sign * 6);
    const second = side(89, 60);
    expect(damagedOf(stepN(sim, 5), second.uid)).toHaveLength(0);
    expect(sim.player.swing?.dirDeg).toBeCloseTo(sign * 6);
  });

  it('우산은 보정 전 적중을 버리지 않고, 반대 방향으로 돌아서지 않는다', () => {
    const sim = combatSim('soha');
    spawnEnemyForTest(sim, 'rain_haechi', 420, 50, { frozen: true });
    sim.step(makeInput({ attackPressed: true }));
    const behind = spawnEnemyForTest(sim, 'rain_haechi', 200, 144, { frozen: true });
    expect(damagedOf(stepN(sim, 1), behind.uid)).toHaveLength(0);
    behind.x = 30;
    const edge = spawnEnemyForTest(sim, 'rain_haechi', 247, 203, { frozen: true });
    const direct = spawnEnemyForTest(sim, 'rain_haechi', 257, 80, { frozen: true });
    const hits = stepN(sim, 1);
    expect(damagedOf(hits, direct.uid)).toHaveLength(1);
    expect(damagedOf(hits, edge.uid)).toHaveLength(0);
    expect(sim.player.swing?.dirDeg).toBe(0);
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

describe('자동 조준 우선순위 (meta.rules.aim.priority — 가장자리 거리 → spawnIndex)', () => {
  /** 방 가운데의 플레이어 좌우로 같은 종류의 적 둘을 같은 거리에 둔다 — 가장자리 거리가 같다 */
  function tiedPair(firstOnRight: boolean) {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 240;
    s.player.y = 144;
    const first = spawnEnemyForTest(sim, 'rain_haechi', firstOnRight ? 340 : 140, 144, { frozen: true });
    const second = spawnEnemyForTest(sim, 'rain_haechi', firstOnRight ? 140 : 340, 144, { frozen: true });
    return { sim, s, first, second };
  }

  it('전제: 동봉 규칙은 가장자리 거리 다음에 spawnIndex 를 본다', () => {
    expect(freshData().meta.rules.aim.priority).toEqual(['edgeDistance', 'spawnIndex']);
  });

  it.each([
    { side: '오른쪽', firstOnRight: true, cos: 1 },
    { side: '왼쪽', firstOnRight: false, cos: -1 },
  ])('가장자리 거리가 같으면 먼저 생성된(spawnIndex 가 작은) 적을 겨눈다 — 먼저 생성된 적이 $side', ({ firstOnRight, cos }) => {
    const { sim, first, second } = tiedPair(firstOnRight);
    expect(first.spawnIndex).toBeLessThan(second.spawnIndex);
    const shot = ofType(stepN(sim, 1, makeInput({ attackPressed: true })), 'basicAttack')[0];
    expect(shot?.targetUid).toBe(first.uid);
    expect(Math.cos(((shot?.dirDeg ?? Number.NaN) * Math.PI) / 180)).toBeCloseTo(cos, 9);
  });

  it('적 목록의 순서가 생성 순서와 달라도 spawnIndex 로 고른다', () => {
    const { sim, s, first } = tiedPair(true);
    s.enemies.reverse();
    expect(s.enemies[0]?.uid).not.toBe(first.uid);
    const shot = ofType(stepN(sim, 1, makeInput({ attackPressed: true })), 'basicAttack')[0];
    expect(shot?.targetUid).toBe(first.uid);
  });

  it('가장자리 거리가 먼저다 — 나중에 생성된 적이라도 더 가까우면 그 적을 겨눈다', () => {
    const sim = combatSim('yeonha');
    const s = simState(sim);
    s.player.x = 240;
    s.player.y = 144;
    spawnEnemyForTest(sim, 'rain_haechi', 340, 144, { frozen: true });
    const nearer = spawnEnemyForTest(sim, 'rain_haechi', 150, 144, { frozen: true });
    const shot = ofType(stepN(sim, 1, makeInput({ attackPressed: true })), 'basicAttack')[0];
    expect(shot?.targetUid).toBe(nearer.uid);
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

describe('휘두르기 탄 제거 (eraseProjectiles — 무기 range·arcDeg·activeMs, attacks.canClearAttackKinds)', () => {
  const DIR_DEG = 0; // 시나리오 방향 (facing). 사거리 안에 적이 없으므로 휘두르기는 이 방향으로 나간다

  /** 소하 기본 무기(근접 부채꼴) — 경계 값은 모두 여기와 meta.rules 에서 계산한다 */
  function starterSector(data: GameData): MeleeWeaponDef {
    const id = data.characters.find((c) => c.id === 'soha')?.startingWeaponId;
    const w = data.weapons.find((x) => x.id === id);
    if (w === undefined || w.kind !== 'sector') throw new Error('소하 기본 무기가 근접 부채꼴이 아니다');
    expect(w.canClearBullets).toBe(true);
    expect(w.arcDeg).toBeLessThan(360); // 각도 경계를 볼 수 있어야 한다
    return w;
  }

  /** 전투 중(사거리 밖 정지 적 하나)이고 facing 이 DIR_DEG 인 소하 */
  function swingSim(data: GameData = freshData()): RunSimulation {
    const sim = combatSim('soha', data);
    spawnEnemyForTest(sim, 'rain_haechi', 440, 250, { frozen: true }); // 방 정리(=탄 일괄 취소)를 막는다
    simState(sim).player.facingDeg = DIR_DEG;
    return sim;
  }

  /** 플레이어 기준 (거리, 상대각) 위치의 정지 탄 */
  function bulletAt(sim: RunSimulation, distPx: number, relDeg: number, extra: { erasable?: boolean; attackKind?: 'line' | 'fan' | 'radial' } = {}) {
    const rad = ((DIR_DEG + relDeg) * Math.PI) / 180;
    const p = sim.player;
    return spawnEnemyBulletForTest(sim, { x: p.x + Math.cos(rad) * distPx, y: p.y + Math.sin(rad) * distPx, speedPxS: 0, ...extra });
  }

  function erasedOf(events: readonly TickedEvent[]): Array<Extract<SimEvent, { type: 'bulletErased' }>> {
    return ofType(events, 'bulletErased');
  }

  it('사거리 경계: 탄 중심이 range + 탄 반지름 안이면 지우고(by swing, 무기 색) 0.5px 밖·erasable=false 탄은 남긴다 — 반사 탄 없음', () => {
    const data = freshData();
    const w = starterSector(data);
    const attacks = data.meta.rules.attacks;
    expect(attacks.clearMode).toBe('destroyWithoutReflection');
    const reach = w.range + attacks.projectileRadiusPx;
    const sim = swingSim(data);
    const inside = attacks.canClearAttackKinds.map((kind) => bulletAt(sim, reach - 0.5, 0, { attackKind: kind }));
    const outside = bulletAt(sim, reach + 0.5, 0);
    const locked = bulletAt(sim, reach - 0.5, 0, { erasable: false });
    const ev = stepN(sim, 1, makeInput({ attackPressed: true }));
    expect(ofType(ev, 'basicAttack')).toMatchObject([{ weaponId: w.id, dirDeg: DIR_DEG, targetUid: null }]);
    const erased = erasedOf(ev);
    expect(erased).toHaveLength(inside.length);
    for (const e of erased) expect(e).toMatchObject({ by: 'swing', color: w.color });
    for (const b of inside) expect(sim.projectiles.includes(b)).toBe(false);
    expect(sim.projectiles).toEqual([outside, locked]);
    expect(sim.projectiles.every((pr) => pr.owner === 'enemy')).toBe(true);
  });

  it('각도 경계: 호 안 중심, 호 밖이라도 경계선에서 탄 반지름 안이면 지우고, 그보다 0.5px 바깥과 뒤쪽은 남긴다 (양쪽)', () => {
    const data = freshData();
    const w = starterSector(data);
    const r = data.meta.rules.attacks.projectileRadiusPx;
    const dist = w.range * 0.75; // 사거리 안쪽 고정 거리
    const half = w.arcDeg / 2;
    const deg = (rad: number) => (rad * 180) / Math.PI;
    const graze = deg(Math.asin((r - 0.5) / dist)); // 경계선까지 거리 r - 0.5
    const miss = deg(Math.asin((r + 0.5) / dist)); // 경계선까지 거리 r + 0.5
    const sim = swingSim(data);
    const erasedExpected = [half - 1, half + graze].flatMap((a) => [bulletAt(sim, dist, a), bulletAt(sim, dist, -a)]);
    const kept = [half + miss, 180].flatMap((a) => [bulletAt(sim, dist, a), bulletAt(sim, dist, -a)]);
    const ev = stepN(sim, 1, makeInput({ attackPressed: true }));
    expect(ofType(ev, 'basicAttack')).toHaveLength(1);
    expect(erasedOf(ev)).toHaveLength(erasedExpected.length);
    for (const b of erasedExpected) expect(sim.projectiles.includes(b)).toBe(false);
    expect(sim.projectiles).toEqual(kept);
  });

  it('활성 틱 경계: 시작 틱 T 부터 activeMs 를 올림한 n 틱(T..T+n-1) 동안만 지운다', () => {
    const data = freshData();
    const w = starterSector(data);
    const n = Math.max(1, msToTicksCeil(w.activeMs, data.meta.rules.tickHz));
    expect(n).toBeGreaterThan(1);
    for (const [waitTicks, erased] of [
      [n - 2, true], // 마지막 활성 틱 T+n-1 에 들어온 탄
      [n - 1, false], // 활성이 끝난 T+n 에 들어온 탄
    ] as const) {
      const sim = swingSim(data);
      const start = stepN(sim, 1, makeInput({ attackPressed: true }));
      expect(ofType(start, 'basicAttack')).toHaveLength(1);
      stepN(sim, waitTicks, makeInput());
      expect(sim.player.swing !== null).toBe(erased);
      const b = bulletAt(sim, w.range / 2, 0);
      const ev = stepN(sim, 1, makeInput());
      expect(erasedOf(ev)).toHaveLength(erased ? 1 : 0);
      expect(sim.projectiles.includes(b)).toBe(!erased);
      expect(sim.player.swing).toBeNull();
    }
  });

  it('같은 틱(tickOrder: eraseProjectiles → damagePlayer): 이번 틱에 몸에 닿을 탄도 먼저 지워 피해가 없다 — 순서를 바꾼 사본에서는 피격되고 지울 탄이 없다', () => {
    const run = (data: GameData) => {
      const shooter = findShooterDefForTest(data);
      const sim = swingSim(data);
      spawnIncomingShotForTest(sim, shooter, DIR_DEG); // 정면에서 날아와 이번 틱 이동 중 몸에 닿는 탄
      expect(sim.isPlayerInvulnerable()).toBe(false);
      const ev = stepN(sim, 1, makeInput({ attackPressed: true }));
      return { sim, ev, attack: shooter.attack };
    };

    const base = freshData();
    const order = base.meta.rules.tickOrder;
    expect(order.indexOf('eraseProjectiles')).toBeLessThan(order.indexOf('damagePlayer'));
    const erased = run(base);
    expect(erasedOf(erased.ev)).toHaveLength(1);
    expect(ofType(erased.ev, 'playerDamaged')).toHaveLength(0);
    expect(erased.sim.player.shield).toBe(erased.sim.player.maxShield);

    const swapped = freshData();
    swapped.meta.rules.tickOrder = moveTickPhaseBefore(order, 'damagePlayer', 'eraseProjectiles');
    const hit = run(swapped);
    expect(erasedOf(hit.ev)).toHaveLength(0); // 닿은 탄은 소모(consumeEnemyShotOnTouch)되어 지울 것이 없다
    expect(ofType(hit.ev, 'playerDamaged')).toMatchObject([{ amount: hit.attack.damage, sourceKind: hit.attack.kind }]);
    expect(hit.sim.projectiles).toHaveLength(0);
  });
});
