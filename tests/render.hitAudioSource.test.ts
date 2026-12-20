import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { HitSourceTracker } from '../src/render/HitAudio';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { InputSnapshot } from '../src/sim/simTypes';
import {
  clearCombatantsForTest, enterRoomForTest, makeInput, placeFloorItemForTest, simState,
  snapshotState, spawnEnemyBulletForTest, spawnEnemyForTest,
} from '../src/sim/testSupport';
import type { GameData } from '../src/types/gameData';

/** 렌더러와 같이 매 step의 POST 정리까지 끝난 상태에서만 출처를 읽는다. */
function fixture(characterId = 'yeonha') {
  const sim = new RunSimulation({ data: structuredClone(raw) as unknown as GameData, characterId, seed: 7 });
  sim.step(makeInput());
  enterRoomForTest(sim, 1);
  clearCombatantsForTest(sim);
  const tracker = new HitSourceTracker();
  const { player } = simState(sim);
  const enemy = (x: number) => spawnEnemyForTest(sim, 'rain_haechi', x, 144, { frozen: true });
  function step(input: Partial<InputSnapshot> = {}) {
    const events = sim.step(makeInput(input));
    const focus = events.find(e => e.type === 'enemyDamaged' || e.type === 'playerDamaged') ?? null;
    const before = snapshotState(sim);
    const profile = events.length ? tracker.resolve(events, sim, focus) : undefined;
    expect(snapshotState(sim)).toBe(before);
    return { events, focus, profile };
  }
  function nextHit() {
    for (let i = 0; i < 70; i++) {
      const tick = step();
      if (tick.focus) return tick;
    }
    throw new Error('70틱 이내에 적중하지 않음');
  }
  function equip(weaponId: string) {
    placeFloorItemForTest(sim, weaponId, player.x, player.y);
    const { events } = step({ interactPressed: true });
    expect(events).toContainEqual(expect.objectContaining({ type: 'lootEquipped', weaponId }));
  }
  return { sim, tracker, player, enemy, step, nextHit, equip };
}

describe('타격음 출처 — 실제 틱 이벤트와 공격 개체 추적', () => {
  it.each([false, true])('시작 후 무기를 바꿔도 최초 휘두르기를 유지한다 (종료 틱 %s)', last => {
    const f = fixture('soha');
    f.player.facingDeg = 0;
    const foe = f.enemy(360);
    f.equip('crescent_hairpin');
    f.step({ attackPressed: true });
    const end = f.player.swing!.endTick;
    f.equip('lotus_fans');
    if (last) while (f.sim.tick < end - 1) f.step();
    foe.x = 280;
    expect(f.step().profile).toBe('crescent_hairpin');
    expect(f.player.swing === null).toBe(last);
  });

  it('첫 휘두르기에 방이 정리되면 같은 틱의 basicAttack에서 막타를 찾는다', () => {
    const f = fixture('soha');
    f.enemy(280).hp = 1;
    f.equip('full_moon_jade');
    const hit = f.step({ attackPressed: true });
    expect(f.player.swing).toBeNull();
    expect(hit).toMatchObject({ profile: 'full_moon_jade', focus: { hpAfter: 0 } });
    const kill = hit.events.find(e => e.type === 'enemyKilled')!;
    expect(f.tracker.resolve([kill], f.sim, kill)).toBeUndefined();
  });

  function brushThenSwallows() {
    const f = fixture();
    const foe = f.enemy(430);
    f.step({ attackPressed: true });
    f.equip('paper_swallow');
    while (f.sim.tick < f.player.attackReadyTick) f.step();
    return { f, foe };
  }

  it('피해량 7인 서로 다른 탄 네 발이 비행 중일 때 교체 전 발사자를 구분한다', () => {
    const { f } = brushThenSwallows();
    f.step({ attackPressed: true });
    f.equip('willow_bow');
    expect(f.sim.projectiles).toHaveLength(4);
    for (const profile of ['crystal_brush', 'paper_swallow']) {
      expect(f.nextHit()).toMatchObject({ profile, focus: { amount: 7, source: 'projectile' } });
    }
  });

  it('같은 틱 같은 대상에 같은 피해를 준 붓과 부적 중 두 번째 탄이 막타다', () => {
    const { f, foe } = brushThenSwallows();
    foe.hp = 14;
    foe.x = f.player.x = f.sim.projectiles[0].x + 6;
    const events = f.sim.step(makeInput({ attackPressed: true }));
    const hits = events.filter(e => e.type === 'enemyDamaged');
    expect(hits.map(h => h.hpAfter)).toEqual([7, 0]);
    expect(f.tracker.resolve(events, f.sim, hits[1])).toBe('paper_swallow');
  });

  it('관통 첫 접촉부터 두 번째 적중 후 탄이 사라질 때까지 각궁으로 식별한다', () => {
    const f = fixture();
    f.enemy(280);
    f.enemy(400);
    f.equip('willow_bow');
    f.step({ attackPressed: true });
    f.equip('rain_chime');
    expect(f.nextHit().profile).toBe('willow_bow');
    expect(f.sim.projectiles[0].hitUids).toHaveLength(1);
    expect(f.nextHit().profile).toBe('willow_bow');
    expect(f.sim.projectiles).toHaveLength(0);
  });

  it('풍경 폭발은 장착 무기와 무관하게 impact.weaponId를 따른다', () => {
    const f = fixture();
    f.enemy(340);
    f.equip('rain_chime');
    f.step({ attackPressed: true });
    f.equip('lotus_fans');
    expect(f.nextHit()).toMatchObject({ profile: 'rain_chime', focus: { source: 'impact' } });
  });

  it('MP 부족 시 발사와 동시에 닿은 탄은 기본 붓이다', () => {
    const f = fixture();
    f.enemy(246);
    f.equip('rain_chime');
    f.player.mp = 0;
    expect(f.step({ attackPressed: true }).profile).toBe('crystal_brush');
    expect(f.player.lootWeaponId).toBe('rain_chime');
  });

  it.each([['soha', 'petal_step'], ['yeonha', 'watercolor_garden']])('기본 공격과 구별되는 %s 스킬 적중', (char, skill) => {
    const f = fixture(char);
    f.enemy(280);
    const start = f.step({ skillPressed: true });
    expect((start.focus ? start : f.nextHit()).profile).toBe(skill);
    if (char === 'yeonha') expect(f.nextHit().profile).toBe(skill);
  });

  it.each([['soha', 'foxfire_bloom'], ['yeonha', 'sunshower_downpour']])('%s 궁극기의 첫 적중과 방 종료 파동을 끝까지 구별한다', (char, id) => {
    const f = fixture(char);
    const foe = f.enemy(280);
    f.player.ultimateGauge = 100;
    const cast = f.step({ ultimatePressed: true });
    expect(cast.events).toContainEqual(expect.objectContaining({ type: 'ultimateCast', ultimateId: id }));
    expect(cast).toMatchObject({ profile: id, focus: { source: 'ultimate' } });
    foe.hp = 1;
    const kill = f.nextHit();
    expect(f.player.ultimate).toBeNull();
    expect(kill).toMatchObject({ profile: id, focus: { source: 'ultimate', hpAfter: 0 } });
  });

  it.each([[4, 'shield'], [1, 'hurt'], [0, 'hurt']] as const)('피해 2, 방어막 %i에서 HP 피해 여부를 구분한다', (shield, profile) => {
    const f = fixture();
    f.enemy(420);
    f.player.shield = shield;
    f.player.invulnEndTick = f.sim.tick;
    spawnEnemyBulletForTest(f.sim, { x: f.player.x, y: f.player.y, damage: 2 });
    expect(f.step().profile).toBe(profile);
  });

  it('방 전환 후 과거 휘두르기 이력이나 디버그 피해를 실제 무기로 오인하지 않는다', () => {
    const f = fixture('soha');
    const { uid, defId, x, y } = f.enemy(360);
    f.equip('crescent_hairpin');
    f.step({ attackPressed: true });
    f.equip('lotus_fans');
    f.tracker.reset();
    enterRoomForTest(f.sim, 2);
    const hit = { type: 'enemyDamaged', source: 'swing', uid, defId, x, y, isBoss: false, amount: 8, hpAfter: 28 } as const;
    expect(f.tracker.resolve([hit], f.sim, hit)).toBe('lotus_fans');
    const debug = { ...hit, source: 'debug' } as const;
    expect(f.tracker.resolve([debug], f.sim, debug)).toBeUndefined();
  });
});
