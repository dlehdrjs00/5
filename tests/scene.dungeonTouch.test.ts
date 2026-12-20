/**
 * 실제 DungeonScene.create → InputManager → RunSimulation → HUD 경로를 실행한다.
 * Phaser의 씬 수명과 화면 출력만 대역으로 두고, 터치와 키는 이벤트로 보낸다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DungeonScene } from '../src/scenes/DungeonScene';
import { DebugBridge } from '../src/systems/DebugBridge';
import { GameSession } from '../src/systems/GameSession';
import { InputMode, type InputKind } from '../src/systems/InputMode';
import { ScreenLayer } from '../src/ui/ScreenLayer';
import { computeTouchLayout, type TouchLayout } from '../src/systems/touch/touchLayout';
import { UIRoot } from '../src/ui/UIRoot';
import type { TouchControlsState } from '../src/ui/TouchControlsView';
import type { HudState } from '../src/ui/uiTypes';
import { HitFeel } from '../src/render/HitFeel';
import * as portraits from '../src/ui/portraitExpressions';
import { enterRoomForTest, simState, spawnEnemyForTest } from '../src/sim/testSupport';
import { EMPTY_INPUT, type SimEvent } from '../src/sim/simTypes';

vi.mock('phaser', () => ({
  Scene: class {},
  Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy', PAUSE: 'pause', RESUME: 'resume' } },
}));
vi.mock('../src/systems/TextureBridge', () => ({ getPortraitDataUrl: () => null, getWeaponIconDataUrl: () => null }));
const mocks = vi.hoisted(() => ({
  hud: vi.fn<(state: HudState) => void>(), hudMode: vi.fn(), renderMode: vi.fn(), render: vi.fn(),
  touch: vi.fn<(state: TouchControlsState) => void>(), hide: vi.fn(), unmount: vi.fn(),
  pauseToast: vi.fn(), pauseResult: vi.fn(), pauseCutIn: vi.fn(), pauseHud: vi.fn(), play: vi.fn(),
}));
vi.mock('../src/render/DungeonRenderer', () => ({
  DungeonRenderer: class {
    setTouchMode = mocks.renderMode;
    render = mocks.render;
    buildRoom() {}
    private readonly clock = new HitFeel();
    beginFrame(dt: number) { return this.clock.advance(dt, false); }
    get inHitStop() { return this.clock.stopRemainingMs > 0; }
    pauseFeedback() { this.clock.reset(); }
    handleEvents(events: readonly SimEvent[]) {
      if (events.some(ev => ev.type === 'enemyKilled')) this.clock.trigger('kill', 1, 0);
    }
    destroy() {}
  },
}));
vi.mock('../src/ui/HudView', () => ({
  HudView: class { setPaused = mocks.pauseHud; setTouchMode = mocks.hudMode; update = mocks.hud; destroy() {} },
}));
vi.mock('../src/ui/TouchControlsView', async (original) => ({
  ...await original<typeof import('../src/ui/TouchControlsView')>(),
  TouchControlsView: class { update = mocks.touch; hide = mocks.hide; destroy = mocks.unmount; },
}));
vi.mock('../src/ui/Toasts', () => ({
  Toasts: class { setPaused = mocks.pauseToast; show() {} setAvoidRect() {} destroy() {} },
}));
vi.mock('../src/ui/CutIn', () => ({
  UltimateCutIn: class { setPaused = mocks.pauseCutIn; play = mocks.play; stop() {} destroy() {} },
}));
vi.mock('../src/ui/ResultOverlay', () => ({
  ResultOverlay: class { setPaused = mocks.pauseResult; destroy() {} },
}));

const layoutFor = (width: number) => computeTouchLayout({
  width, height: 360, insets: { top: 0, right: 0, bottom: 16, left: 34 },
});
const latest = () => mocks.touch.mock.calls.at(-1)![0];
const activeScenes: DungeonScene[] = [];
afterEach(() => {
  for (const scene of activeScenes.splice(0)) scene.events.emit('shutdown');
  GameSession.resetInstanceForTests();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function setup(display: InputKind = 'touch', foundation = true, character = 'soha') {
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  const captures = new Set<number>();
  const app = Object.assign(new EventTarget(), {
    setPointerCapture: (id: number) => captures.add(id),
    releasePointerCapture: (id: number) => captures.delete(id),
    hasPointerCapture: (id: number) => captures.has(id),
  });
  const modeListeners = new Set<(kind: InputKind) => void>();
  const changes = new Set<(layout: TouchLayout) => void>();
  const layer = {
    app, layout: layoutFor(844), createScreen: vi.fn(), removeScreen: vi.fn(),
    onChange(cb: (layout: TouchLayout) => void) { changes.add(cb); return () => changes.delete(cb); },
  };
  const mode = {
    display,
    onDisplayChange(cb: (kind: InputKind) => void) { modeListeners.add(cb); return () => modeListeners.delete(cb); },
  };
  vi.spyOn(ScreenLayer, 'tryGet').mockReturnValue(foundation ? layer as unknown as ScreenLayer : null);
  vi.spyOn(InputMode, 'tryGet').mockReturnValue(foundation ? mode as unknown as InputMode : null);
  vi.spyOn(UIRoot, 'get').mockReturnValue({ createScreen: vi.fn() } as unknown as UIRoot);
  const scene = new DungeonScene();
  const callbacks = new Map<string, () => void>();
  function on(event: string, fn: () => void, context: DungeonScene) { callbacks.set(event, fn.bind(context)); }
  const timer = { paused: false, remove: vi.fn() };
  Object.assign(scene, {
    game: { canvas: new EventTarget() },
    events: { on, once: on, off: (key: string) => callbacks.delete(key), emit: (key: string) => callbacks.get(key)?.() },
    time: { delayedCall: () => timer },
  });
  activeScenes.push(scene);
  const session = GameSession.get();
  session.selectCharacter(character);
  const launch = session.startRun(8);
  launch.runData.meta.rules.defaultKeys.interact = 'KeyF';
  scene.init({ launch });
  scene.create();
  const sim = DebugBridge.activeRun!;
  const steps = vi.spyOn(sim, 'step');
  function pointer(type: string, id: number, x: number, y: number) {
    (type === 'pointerdown' ? app : win).dispatchEvent(Object.assign(new Event(type), {
      pointerType: 'touch', pointerId: id, clientX: x, clientY: y,
    }));
  }
  return {
    scene, sim, steps, layer, captures, modeListeners, changes, callbacks, timer,
    tick: (ms = 17) => scene.update(0, ms),
    key: (code: string, repeat = false) => win.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat })),
    setDisplay: (kind: InputKind) => modeListeners.forEach(cb => cb(kind)),
    resize: (width: number) => { layer.layout = layoutFor(width); changes.forEach(cb => cb(layer.layout)); },
    press: (id: number, button: 'attack' | 'skill' | 'dodge' | 'ultimate' | 'interact') => {
      const { cx, cy } = layer.layout[button];
      pointer('pointerdown', id, cx, cy);
    },
    lift: (id: number) => pointer('pointerup', id, 0, 0),
    move: (dx = 30, dy = 0) => {
      const { x, y } = layer.layout.leftPad;
      pointer('pointerdown', 1, x + 60, y + 60);
      pointer('pointermove', 1, x + 60 + dx, y + 60 + dy);
    },
  };
}

describe('던전 터치 연결과 씬 수명', () => {
  // 시드 8의 시작 방에서 아래 세 방향은 벽에 닿지 않는다.
  for (const [character, distance] of [['soha', 150], ['yeonha', 180]] as const) {
    it.each([[30, 0], [20, 20], [24, 18]])(`${character} 스틱 (%i, %i) 60틱 이동 거리는 ${distance}`, (dx, dy) => {
      const r = setup('touch', true, character);
      const { x, y } = r.sim.player;
      r.move(dx, dy);
      for (let i = 0; i < 60; i++) r.tick(1000 / 60);
      expect(r.sim.tick).toBe(60);
      const length = Math.hypot(dx, dy);
      expect(r.sim.player.x - x).toBeCloseTo(distance * dx / length, 3);
      expect(r.sim.player.y - y).toBeCloseTo(distance * dy / length, 3);
    });
  }

  it('스틱·공격 홀드와 짧은 스킬을 합치고, 0스텝 그림 갱신은 누름을 소비하지 않는다', () => {
    const r = setup();
    r.move();
    r.press(2, 'attack');
    r.press(3, 'skill');
    r.lift(3);
    r.tick(0);
    expect(r.steps).not.toHaveBeenCalled();
    expect(latest().held.attack).toBe(true);
    expect(latest().stick?.active).toBe(true);
    r.tick();
    expect(r.steps.mock.calls[0][0]).toMatchObject({ moveX: 1, attackHeld: true, attackPressed: true, skillPressed: true });
    r.tick();
    expect(r.steps.mock.calls[1][0]).toMatchObject({ moveX: 1, attackHeld: true, attackPressed: false, skillPressed: false });
  });

  it.each(['soha', 'yeonha'])('%s 이동·공격 중 회피는 피격 표정 없이 두 HUD에 같은 쿨타임을 표시한다', character => {
    const url = vi.spyOn(portraits, 'expressionUrl').mockImplementation((_id, key) => key ?? null);
    const r = setup('touch', true, character);
    const x = r.sim.player.x;
    r.move();
    r.press(2, 'attack');
    r.press(3, 'dodge');
    r.tick();
    expect(r.sim.player.dodge).not.toBeNull();
    expect(r.sim.player.x).toBeGreaterThan(x + r.sim.player.speedPxS / 60);
    expect(latest().held.dodge).toBe(true);
    expect(latest().held.attack).toBe(true);
    const hud = mocks.hud.mock.calls.at(-1)![0];
    expect(hud).toMatchObject({ characterId: character, invulnerable: true, portraitUrl: 'default' });
    expect(url).toHaveBeenLastCalledWith(character, 'default', null);
    expect(hud.dodgeCooldownMs).toBeGreaterThan(0);
    expect(latest().cooldowns.dodgeCooldownMs).toBe(hud.dodgeCooldownMs);
    r.lift(3);
    r.tick();
    expect(latest().held.dodge).toBe(false);
    expect(latest().cooldowns.dodgeCooldownMs).toBeLessThan(hud.dodgeCooldownMs);
    expect(r.steps.mock.calls.at(-1)![0].dodgePressed).toBe(false);
  });

  it.each(['soha', 'yeonha'])('%s 일반 스킬은 실제 시전해도 컷인을 띄우지 않는다', character => {
    const r = setup('touch', true, character);
    enterRoomForTest(r.sim, 1);
    spawnEnemyForTest(r.sim, 'rain_haechi', r.sim.player.x + 36, r.sim.player.y, { frozen: true });
    r.press(1, 'skill');
    r.tick();
    expect(r.steps.mock.results[0].value).toContainEqual(expect.objectContaining({ type: 'skillCast' }));
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it.each([
    ['soha', '여우불 개화', 'wink'],
    ['yeonha', '여우비 수채화 폭우', 'smile'],
  ])('%s 이동·공격과 동시인 네 번째 터치가 궁극기만 발동하고 HUD는 피격 표정을 띄우지 않는다', (character, name, portrait) => {
    vi.spyOn(portraits, 'expressionUrl').mockImplementation((_id, key) => key ?? null);
    const r = setup('touch', true, character);
    enterRoomForTest(r.sim, 1);
    const p = simState(r.sim).player;
    p.invulnEndTick = 0;
    p.ultimateGauge = 100;
    r.tick(0);
    expect(latest().cooldowns.ultimateGauge).toBe(100);
    r.move();
    r.press(2, 'attack');
    r.press(3, 'skill');
    r.press(4, 'ultimate');
    r.tick();
    expect(latest().held).toMatchObject({ attack: true, skill: true, ultimate: true });
    expect(r.steps.mock.calls[0][0]).toMatchObject({ moveX: 1, attackHeld: true, skillPressed: true, ultimatePressed: true });
    expect(p.skill).toBeNull();
    expect(p.swing).toBeNull();
    expect(p.ultimate).not.toBeNull();
    expect(p.invulnEndTick).toBe(r.sim.tick + 29);
    expect(latest().cooldowns.ultimateGauge).toBe(0);
    expect(mocks.hud.mock.calls.at(-1)![0]).toMatchObject({ invulnerable: true, portraitUrl: 'default', ultimateGauge: 0 });
    expect(mocks.play).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ultimateName: name, portraitUrl: portrait, durationMs: 300,
    }));
    r.tick();
    expect(r.steps.mock.calls.at(-1)![0].ultimatePressed).toBe(false);
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it.each(['KeyQ', 'KeyU'])('키 %s는 부족할 때 조용히 무시하고, 완충이면 한 번만 컷인을 띄운다', code => {
    const r = setup('keys');
    enterRoomForTest(r.sim, 1);
    const p = simState(r.sim).player;
    p.ultimateGauge = 99.99;
    r.key(code);
    r.tick();
    expect(mocks.play).not.toHaveBeenCalled();
    expect(mocks.hud.mock.calls.at(-1)![0].ultimateGauge).toBe(99.99);
    p.ultimateGauge = 100;
    r.tick();
    expect(mocks.play).not.toHaveBeenCalled();
    window.dispatchEvent(Object.assign(new Event('keyup'), { code }));
    r.key(code);
    r.tick();
    expect(mocks.play).toHaveBeenCalledTimes(1);
    expect(mocks.hud.mock.calls.at(-1)![0].ultimateGauge).toBe(0);
  });

  it('막타 틱에서는 추가 스텝을 멈추고 44ms 안에 누른 스킬은 다음 스텝에 한 번만 전달한다', () => {
    const r = setup();
    const [x, y] = r.sim.room.plan.exit!.doorPx;
    r.sim.queueDebug({ type: 'teleportPlayer', x, y });
    r.tick();
    r.press(1, 'interact');
    r.tick();
    r.lift(1);
    expect(r.sim.enemies.length).toBeGreaterThan(0);
    r.sim.queueDebug({ type: 'killAllEnemies' });
    const before = r.sim.tick;
    r.tick(90);
    expect(r.sim.tick).toBe(before + 1);
    r.press(2, 'skill');
    r.lift(2);
    r.tick(44);
    expect(r.sim.tick).toBe(before + 1);
    r.tick(17);
    expect(r.sim.tick).toBe(before + 2);
    expect(r.steps.mock.calls.at(-1)![0].skillPressed).toBe(true);
    r.tick(17);
    expect(r.steps.mock.calls.at(-1)![0].skillPressed).toBe(false);
  });

  it('없는 대상은 예약하지 않는다. 문 앞에서 [탭]과 실제 바인딩을 전환하고 한 번만 진입한다', () => {
    const r = setup();
    expect(latest().interactLabel).toBeNull();
    r.press(4, 'interact');
    const [x, y] = r.sim.room.plan.exit!.doorPx;
    r.sim.queueDebug({ type: 'teleportPlayer', x, y });
    r.tick();
    expect(r.sim.roomIndex).toBe(0);
    expect(latest()).toMatchObject({ prompt: '[탭] 다음 방으로', interactLabel: '문' });
    r.lift(4);
    r.setDisplay('keys');
    expect(mocks.hide).toHaveBeenCalled();
    expect(mocks.hudMode).toHaveBeenLastCalledWith(false);
    expect(mocks.renderMode).toHaveBeenLastCalledWith(false);
    expect(mocks.hud.mock.calls.at(-1)![0].prompt).toBe('[F] 다음 방으로');
    r.setDisplay('touch');
    expect(mocks.hudMode).toHaveBeenLastCalledWith(true);
    expect(mocks.renderMode).toHaveBeenLastCalledWith(true);
    r.press(5, 'interact');
    r.tick();
    expect(r.sim.roomIndex).toBe(1);
    expect(latest().interactLabel).toBeNull();
    r.tick();
    expect(r.steps.mock.calls.map(([i]) => i.interactPressed)).toEqual([false, true, false]);
  });

  it('배치 변경은 터치와 미소비 입력만 버린다. 새 위치를 즉시 그리고 키는 유지한다', () => {
    const r = setup();
    r.move();
    r.press(2, 'attack');
    r.press(3, 'ultimate');
    r.key('KeyW');
    r.resize(568);
    expect(r.captures.size).toBe(0);
    expect(latest().layout).toBe(r.layer.layout);
    expect(latest().stick).toBeNull();
    r.tick();
    expect(r.steps.mock.calls[0][0]).toEqual({ ...EMPTY_INPUT, moveY: -1 });
    r.press(3, 'attack');
    r.tick();
    expect(r.steps.mock.calls[1][0].attackPressed).toBe(true);
  });

  it('표시 전환을 기다리는 첫 터치도 정상 처리한다', () => {
    const r = setup('keys');
    expect(mocks.touch).not.toHaveBeenCalled();
    r.press(1, 'attack');
    r.lift(1);
    r.tick();
    expect(r.steps.mock.calls[0][0].attackPressed).toBe(true);
    r.setDisplay('touch');
    expect(latest().held.attack).toBe(false);
  });

  it('정지 전 누산·홀드·정지 중 입력·재개 직후 큰 delta를 버린다', () => {
    const r = setup();
    r.tick(16);
    r.move();
    r.press(2, 'skill');
    r.press(3, 'ultimate');
    r.scene.events.emit('pause');
    expect(r.captures.size).toBe(0);
    r.tick(30000);
    r.key('KeyW');
    r.press(3, 'attack');
    r.scene.events.emit('resume');
    for (const fn of [mocks.pauseToast, mocks.pauseCutIn, mocks.pauseResult, mocks.pauseHud]) {
      expect(fn.mock.calls).toEqual([[true], [false]]);
    }
    r.key('KeyW', true);
    r.tick(30000);
    expect(mocks.render).toHaveBeenLastCalledWith(r.sim, 0);
    r.tick(1);
    expect(r.sim.tick).toBe(0);
    r.tick(16);
    expect(r.steps.mock.calls).toEqual([[EMPTY_INPUT]]);
  });

  it('종료 연출 재개 시 결과 지연 타이머도 첫 프레임을 건너뛰고 조작부가 살아나지 않는다', () => {
    const r = setup();
    r.sim.queueDebug({ type: 'setPlayerHp', hp: 0 });
    r.tick();
    expect(r.sim.outcome).toBe('defeat');
    r.scene.events.emit('pause');
    r.scene.events.emit('resume');
    expect(r.timer.paused).toBe(true);
    r.tick(5000);
    expect(r.timer.paused).toBe(false);
    r.press(3, 'attack');
    expect(r.captures.size).toBe(0);
    expect(mocks.touch).toHaveBeenCalledTimes(1);
    expect(r.steps).toHaveBeenCalledTimes(1);
  });

  it.each(['shutdown', 'destroy'])('%s가 화면과 구독을 중복 없이 정리한다', (event) => {
    const r = setup();
    r.press(1, 'attack');
    r.scene.events.emit(event);
    r.scene.events.emit(event === 'shutdown' ? 'destroy' : 'shutdown');
    expect(r.callbacks.size + r.modeListeners.size + r.changes.size + r.captures.size).toBe(0);
    expect(mocks.unmount).toHaveBeenCalledTimes(1);
    expect(r.layer.removeScreen).toHaveBeenCalledExactlyOnceWith(r.layer.createScreen.mock.calls[0][0]);
    expect(DebugBridge.activeRun).toBeNull();
  });

  it('화면 기반 설치가 실패한 환경에서도 키보드 이동이 된다', () => {
    const r = setup('keys', false);
    r.key('KeyW');
    r.tick();
    expect(r.steps.mock.calls[0][0].moveY).toBe(-1);
    expect(r.layer.createScreen).not.toHaveBeenCalled();
  });
});
