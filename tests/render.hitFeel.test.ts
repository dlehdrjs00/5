import { describe, expect, it, vi } from 'vitest';
import type * as Phaser from 'phaser';
import { HIT_POOL_SIZE, HitParticles } from '../src/render/HitParticles';
import { HitFeel, kindOfHit, takesFocus } from '../src/render/HitFeel';
import { DEPTH, entityDepth } from '../src/render/depth';

const damaged = {
  type: 'enemyDamaged', defId: 'test', uid: 1, isBoss: false, x: 12, y: 30, amount: 4, hpAfter: 1,
} as const;

describe('화면 타격 시계', () => {
  it('스킬은 실제 적중으로 구분하고 HP 0은 이어지는 처치 이벤트만 강조한다', () => {
    expect(kindOfHit({ ...damaged, source: 'slash' })).toBe('skill');
    expect(kindOfHit({ ...damaged, source: 'pulse' })).toBe('skill');
    expect(kindOfHit({ ...damaged, source: 'swing' })).toBe('normal');
    expect(kindOfHit({ ...damaged, source: 'projectile', hpAfter: 0 })).toBeNull();
    expect(kindOfHit({ ...damaged, type: 'enemyKilled' })).toBe('kill');
    expect(kindOfHit({ type: 'playerDamaged', amount: 1, hpAfter: 3, hpLost: 0, shieldAfter: 0,
      shieldLost: 1, sourceKind: 'shot' })).toBe('hurt');
  });

  it('피격 > 처치 > 스킬 > 보통 순으로 한 건을 고르며 같은 종류는 첫 방향을 유지한다', () => {
    const kinds = ['normal', 'skill', 'kill', 'hurt'] as const;
    for (const [index, kind] of kinds.entries()) {
      expect(takesFocus(null, kind)).toBe(true);
      kinds.forEach((next, i) => expect(takesFocus(kind, next)).toBe(i > index));
    }
  });

  it.each(['skill', 'kill', 'hurt'] as const)('%s 직후 44ms만 빼고 170ms까지 정지를 연장하지 않는다', kind => {
    const clock = new HitFeel();
    clock.trigger(kind, -1, 0);
    expect(clock.stopRemainingMs).toBe(44);
    expect(clock.advance(15, false)).toBe(0);
    clock.trigger('kill', 1, 0);
    expect(clock.stopRemainingMs).toBe(29);
    expect(clock.advance(40, false)).toBe(11);
    expect(clock.advance(114, false)).toBe(114);
    clock.trigger('hurt', 1, 1);
    expect(clock.stopRemainingMs).toBe(0);
    clock.advance(1, false);
    clock.trigger(kind, 0, 1);
    expect(clock.stopRemainingMs).toBe(44);
  });

  it('방향 킥은 72ms에 원점으로 돌아가고 연타해도 정지하지 않는다', () => {
    const clock = new HitFeel();
    for (let i = 0; i < 200; i++) {
      clock.trigger('normal', -3, 4);
      expect(clock.offsetX).toBeCloseTo(-0.75);
      expect(clock.offsetY).toBe(1);
      expect(clock.advance(1, false)).toBe(1);
    }
    clock.advance(71, false);
    expect([clock.offsetX, clock.offsetY]).toEqual([0, 0]);
  });

  it('360방향 모두 카메라 정수 변위가 상한 안에 있고 120ms 후 잔여 변위가 없다', () => {
    const clock = new HitFeel();
    for (let i = 0; i < 360; i++) {
      const rad = i * Math.PI / 180;
      clock.trigger('kill', Math.cos(rad), Math.sin(rad));
      clock.trigger('normal', 0, -1);
      expect(Math.hypot(clock.offsetX, clock.offsetY)).toBeCloseTo(4);
      for (let j = 0; j < 120; j++) {
        expect(Math.hypot(Math.round(clock.offsetX), Math.round(clock.offsetY))).toBeLessThanOrEqual(4.5);
        clock.advance(1, false);
      }
      expect([clock.offsetX, clock.offsetY]).toEqual([0, 0]);
    }
  });

  it('동작 줄이기를 중간에 켜면 즉시 취소하며 끈 뒤 과거 타격을 재생하지 않는다', () => {
    const clock = new HitFeel();
    clock.trigger('hurt', 1, 0);
    expect(clock.advance(8, true)).toBe(8);
    for (const kind of ['skill', 'kill', 'normal', 'hurt'] as const) clock.trigger(kind, 0, 1);
    clock.kick(true, 0, 1);
    expect([clock.offsetX, clock.offsetY, clock.stopRemainingMs]).toEqual([0, 0, 0]);
    expect(clock.advance(20, false)).toBe(20);
    expect(clock.offsetY).toBe(0);
  });

  it('비정상 delta는 0이며 방 교체나 장면 정지 시 남은 효과와 쿨다운을 비운다', () => {
    const clock = new HitFeel();
    clock.trigger('hurt', 0, 0);
    for (const dt of [NaN, -10, Infinity]) expect(clock.advance(dt, false)).toBe(0);
    expect(clock.stopRemainingMs).toBe(44);
    clock.reset();
    expect(clock.advance(10, false)).toBe(10);
    expect(clock.offsetX).toBe(0);
    clock.trigger('skill', 0, 1);
    expect(clock.stopRemainingMs).toBe(44);
  });
});

function particles() {
  const g = {
    setDepth: vi.fn().mockReturnThis(), clear: vi.fn(), fillStyle: vi.fn(), fillTriangle: vi.fn(),
    fillCircle: vi.fn(), destroy: vi.fn(),
  };
  const graphics = vi.fn(() => g);
  const fx = new HitParticles({ add: { graphics } } as unknown as Phaser.Scene);
  return { g, graphics, fx };
}

describe('타격 파편', () => {
  it('예고·플레이어·탄 아래에서 입사 방향 반대로 4개를 그린 뒤 150~210ms에 없앤다', () => {
    const { g, fx } = particles();
    expect(g.setDepth).toHaveBeenCalledWith(DEPTH.hitParticles);
    expect(DEPTH.hitParticles).toBeLessThan(Math.min(entityDepth(0), DEPTH.telegraph, DEPTH.projectileHalo, DEPTH.projectile));
    expect(DEPTH.vfx + 2).toBeLessThan(entityDepth(0));
    fx.burst('normal', 'soha', 50, 70, 10, 1, 0, 50);
    fx.render(50);
    expect(g.fillTriangle).toHaveBeenCalledTimes(4);
    for (const [, , , , x] of g.fillTriangle.mock.calls) expect(x).toBeLessThan(50);
    fx.render(199);
    expect(fx.activeCount).toBe(4);
    fx.render(200);
    expect(fx.activeCount).toBe(3);
    fx.render(260);
    expect(fx.activeCount).toBe(0);
  });

  it('캐릭터별 스킬 입자의 색과 물방울 모양을 구분한다', () => {
    const soha = particles(), yeonha = particles();
    for (const [name, { fx }] of [['soha', soha], ['yeonha', yeonha]] as const) {
      fx.burst('skill', name, 0, 0, 10, 1, 0, 80);
      fx.render(80);
      expect(fx.activeCount).toBe(8);
    }
    expect(soha.g.fillStyle.mock.calls[0][0]).not.toBe(yeonha.g.fillStyle.mock.calls[0][0]);
    expect(soha.g.fillCircle).not.toHaveBeenCalled();
    expect(yeonha.g.fillCircle).toHaveBeenCalledTimes(4);
  });

  it('다중 처치 1,000회도 56개를 넘지 않고 방 전환 때 즉시 비운다', () => {
    const { g, fx, graphics } = particles();
    for (let i = 0; i < 1000; i++) fx.burst('kill', 'yeonha', 10, 15, 13, 1, 0, i);
    expect(HIT_POOL_SIZE).toBe(56);
    expect(fx.activeCount).toBe(56);
    fx.render(1000);
    expect(g.fillTriangle).toHaveBeenCalledTimes(56);
    fx.render(1210);
    expect(fx.activeCount).toBe(0);
    fx.burst('hurt', 'soha', 0, 0, 8, -1, 0, 1250);
    expect(fx.activeCount).toBe(6);
    fx.clear();
    expect(fx.activeCount).toBe(0);
    fx.destroy();
    expect(g.destroy).toHaveBeenCalledOnce();
    expect(graphics).toHaveBeenCalledOnce();
  });
});
