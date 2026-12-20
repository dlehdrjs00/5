/** Phaser의 표시 객체만 대역으로 바꾸고 실제 EntityLayer를 렌더 시간으로 구동한다. */
import { describe, expect, it, vi } from 'vitest';
import type * as Phaser from 'phaser';
import raw from '../src/data/sunshower_mvp.json';
import { DEPTH, entityDepth } from '../src/render/depth';
import { EntityLayer } from '../src/render/EntityLayer';
import type { VfxLayer } from '../src/render/VfxLayer';
import type { RunSimView } from '../src/sim/simTypes';
import type { GameData } from '../src/types/gameData';

vi.mock('phaser', () => ({ CANVAS: 1, BlendModes: { ADD: 1, NORMAL: 0 } }));

class Sprite {
  readonly anims = { isPlaying: false, timeScale: 1, stop: vi.fn() };
  readonly texture: { key: string };
  readonly frame = { name: 0 };
  visible = true;
  readonly displayWidth = 16;
  readonly displayHeight = 16;
  readonly destroy = vi.fn();
  x = 0;
  y = 0;
  scaleX = 1;
  scaleY = 1;
  alpha = 1;
  tint: number | null = null;
  tintFill = false;
  depth = 0;
  blendMode = 0;
  constructor(readonly scene: unknown, key: string) { this.texture = { key }; }
  setOrigin() { return this; }
  setFlipX() { return this; }
  setTexture() { return this; }
  setVisible(value: boolean) { this.visible = value; return this; }
  setAngle() { return this; }
  setBlendMode(value: number) { this.blendMode = value; return this; }
  setPosition(x: number, y: number) { this.x = x; this.y = y; return this; }
  setScale(x: number, y = x) { this.scaleX = x; this.scaleY = y; return this; }
  setAlpha(value: number) { this.alpha = value; return this; }
  setDepth(value: number) { this.depth = value; return this; }
  setTintFill(value: number) { this.tintFill = true; this.tint = value; return this; }
  setTint(value: number) { this.tintFill = false; this.tint = value; return this; }
  clearTint() { this.tintFill = false; this.tint = null; return this; }
}

function fixture(canvas = false) {
  const objects = new Map<string, Sprite>();
  const shadows: Sprite[] = [];
  function add(_x: number, _y: number, key: string) {
    const sprite = new Sprite(scene, key);
    if (key === 'sd.soha' && objects.has(key)) shadows.push(sprite);
    else objects.set(key, sprite);
    return sprite;
  }
  const fillStyle = vi.fn();
  const scene = {
    game: { renderer: { type: canvas ? 1 : 2 } },
    registry: { get: () => undefined },
    anims: { exists: () => false },
    textures: { exists: () => true, get: () => ({ has: () => true, get: () => ({ width: 16, height: 6 }) }) },
    tweens: { killTweensOf: vi.fn() },
    add: { image: add, sprite: add, graphics: () => ({ setDepth() { return this; }, clear() {}, destroy() {}, fillStyle, fillRect() {} }) },
  } as unknown as Phaser.Scene;
  const data = raw as unknown as GameData;
  const actor = Object.freeze({ x: 90, y: 100, alive: true, radius: 10, hp: 10, maxHp: 10, facingDeg: 0, lastHitTick: 100 });
  const state = {
    data, characterId: 'soha', tick: 100,
    player: Object.freeze({ ...actor, skill: null, dodge: null }),
    isPlayerInvulnerable: () => true,
    enemies: [Object.freeze({ ...actor, defId: 'test', uid: 1 })],
    boss: Object.freeze({ ...actor, defId: 'boss', uid: 2, phase: 2 }),
  };
  const view = state as unknown as RunSimView;
  const layer = new EntityLayer(scene, data, {} as VfxLayer, { left: 0, top: 0, right: 512, bottom: 288 });
  layer.render(view, 0, 0);
  let ms = 300;
  function step(delta = 0) { layer.render(view, ms += delta, delta); }
  step();
  function kill() { state.enemies = []; layer.killCombatant(1, ms); }
  return { layer, view, step, kill, shadows, fillStyle, enemy: objects.get('enemy.test')!, boss: objects.get('boss.boss')!, player: objects.get('sd.soha')! };
}

describe('피격·소멸 표시', () => {
  it('폭우 둔화 중에는 보스와 일반 적에 물방울을 표시하고 종료 틱부터 원래 색으로 복구한다', () => {
    const { layer, view, enemy, boss, fillStyle } = fixture();
    const phaseTint = boss.tint;
    const slowed = {
      ...view,
      enemies: [{ ...view.enemies[0], slowEndTick: 101 }],
      boss: { ...view.boss!, slowEndTick: 101 },
    } as RunSimView;
    layer.render(slowed, 320, 20);
    expect(enemy.tint).toBe(0x94fff4);
    expect(boss.tint).not.toBe(phaseTint);
    expect(fillStyle.mock.calls.filter(([color]) => color === 0x4ae5ec)).toHaveLength(2);
    fillStyle.mockClear();
    layer.render({ ...slowed, tick: 101 }, 340, 20);
    expect(enemy.tint).toBeNull();
    expect(boss.tint).toBe(phaseTint);
    expect(fillStyle).not.toHaveBeenCalled();
  });

  it('궁극기 무적 점멸 중에도 시전자 윤곽이 남고 피격 색으로 바뀌지 않는다', () => {
    const { layer, view, player } = fixture();
    const ultimate = {
      id: 'foxfire_bloom', x: 90, y: 100, startTick: 100, endTick: 130,
      radiusPx: 160, nextPulseIndex: 1, lastPulseTick: 100,
    };
    layer.render({ ...view, tickHz: 60, player: { ...view.player, ultimate } }, 360, 60);
    expect(player).toMatchObject({ tintFill: false, alpha: 0.75 });
  });

  it('틱과 lastHitTick이 멈춰 있어도 70ms에 플래시가 꺼지고 100ms에 판정 좌표로 복귀한다', () => {
    const { layer, step, enemy, view } = fixture();
    expect(enemy.tintFill).toBe(false);
    layer.hitCombatant(1, 0.6, 0.8, 300);
    step();
    expect(enemy).toMatchObject({ x: 91.5, y: 102, depth: entityDepth(100), scaleX: 1.12, scaleY: 0.88, tint: 0xffffff, tintFill: true });
    expect(view.enemies[0]).toMatchObject({ x: 90, y: 100 });
    step(69);
    expect(enemy.tintFill).toBe(true);
    step(1);
    expect(enemy.tint).toBeNull();
    expect(enemy.scaleX).toBeGreaterThan(1);
    step(30);
    expect(enemy).toMatchObject({ x: 90, y: 100, scaleX: 1, scaleY: 1 });
  });

  it('연타 시 최신 방향으로 반동을 대체하며 보스 2페이즈 틴트를 복구한다', () => {
    const { layer, step, boss, enemy } = fixture();
    const base = boss.tint;
    expect(base).not.toBeNull();
    layer.hitCombatant(2, 1, 0, 300);
    step(40);
    expect(boss.tintFill).toBe(true);
    for (let i = 0; i < 20; i++) layer.hitCombatant(2, 0, -1, 340);
    step();
    expect(boss).toMatchObject({ x: 90, y: 97.5, scaleX: 1.12, scaleY: 0.88 });
    expect(enemy.scaleX).toBe(1);
    step(70);
    expect(boss).toMatchObject({ tintFill: false, tint: base });
  });

  it('Canvas에서는 밝은 합성을 쓰고 플래시가 끝나면 기본 합성으로 돌아온다', () => {
    const { layer, step, enemy } = fixture(true);
    layer.hitCombatant(1, 1, 0, 300);
    step();
    expect(enemy.blendMode).toBe(1);
    step(70);
    expect(enemy.blendMode).toBe(0);
  });

  it('처치 시 멈춘 스프라이트는 플레이어와 탄환 뒤에서 커지고 사라지며 한 번만 해제된다', () => {
    const { layer, kill, step, enemy, player } = fixture();
    layer.hitCombatant(1, 1, 0, 300);
    step();
    kill();
    kill();
    step(30);
    expect(layer.positionOf(1)).toBeNull();
    expect(enemy.anims.stop).toHaveBeenCalledOnce();
    expect(enemy.depth).toBeLessThan(player.depth);
    expect(enemy.depth).toBeLessThan(DEPTH.projectileHalo);
    expect(enemy).toMatchObject({ tintFill: true, x: 90, y: 100 });
    step(30);
    expect(enemy).toMatchObject({ tintFill: false, scaleX: 1.24, scaleY: 1.24, alpha: 1 });
    step(60);
    expect(enemy.alpha).toBe(0.5);
    step(60);
    layer.destroy();
    expect(enemy.destroy).toHaveBeenCalledOnce();
  });

  it('동작 줄이기는 기존 반동·잔상·강한 피격 플래시를 즉시 취소하고 무적은 일정한 알파로 알린다', () => {
    const { layer, step, kill, enemy, boss, player } = fixture();
    layer.flashPlayerHurt(300);
    layer.hitCombatant(2, 1, 0, 300);
    kill();
    step(20);
    expect(player.tintFill && boss.tintFill).toBe(true);
    layer.setReducedMotion(true);
    expect(enemy.destroy).toHaveBeenCalledOnce();
    expect(boss).toMatchObject({ tintFill: false, x: 90, scaleX: 1, scaleY: 1 });
    expect(player.tintFill).toBe(false);
    layer.hitCombatant(2, 1, 0, 320);
    layer.flashPlayerHurt(320);
    for (const dt of [0, 55, 55]) {
      step(dt);
      expect(boss).toMatchObject({ x: 90, tintFill: false });
      expect(player).toMatchObject({ tintFill: false, alpha: 0.75 });
    }
    layer.killCombatant(2, 320);
    expect(boss.destroy).toHaveBeenCalledOnce();
  });

  it('회피 잔상은 두 장까지만 재사용하고 동작 줄이기를 켜면 즉시 숨긴다', () => {
    const { layer, view, shadows, player } = fixture();
    const dodge = { startTick: 100, endTick: 111, startX: 90, startY: 100, dirX: 1, dirY: 0, dirDeg: 0 };
    const moving = { ...view, player: { ...view.player, dodge } } as RunSimView;
    for (const ms of [300, 375, 450]) layer.render(moving, ms, 1);
    expect(shadows).toHaveLength(2);
    for (const sprite of shadows) {
      expect(sprite.visible).toBe(true);
      expect(sprite.depth).toBeLessThan(player.depth);
      expect(sprite.alpha).toBeLessThan(1);
    }
    expect(player).toMatchObject({ alpha: 1, tintFill: false });
    layer.setReducedMotion(true);
    layer.render(moving, 550, 100);
    expect(shadows.every(a => !a.visible)).toBe(true);
    layer.destroy();
    for (const sprite of shadows) expect(sprite.destroy).toHaveBeenCalledOnce();
  });

  it('소멸 도중 방을 옮겨도 이전 잔상을 남기지 않는다', () => {
    const { layer, view, kill, enemy } = fixture();
    kill();
    layer.resetRoom(view);
    expect(enemy.destroy).toHaveBeenCalledOnce();
    layer.destroy();
    expect(enemy.destroy).toHaveBeenCalledOnce();
  });
});
