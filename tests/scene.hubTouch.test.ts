/** 찻집 씬을 메모리 저장과 가짜 화면/Phaser 이벤트로 실행한다. 입력 정책과 구매 판단은 실제 코드다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubScene } from '../src/scenes/HubScene';
import { HUB_INPUT_GUARD, pressHubAction } from '../src/scenes/hubViewModel';
import { GameSession } from '../src/systems/GameSession';
import { InputMode } from '../src/systems/InputMode';
import { UIRoot } from '../src/ui/UIRoot';
import type { HubViewCallbacks } from '../src/ui/uiTypes';

const ui = vi.hoisted(() => ({ backdrop: vi.fn(), dialogue: vi.fn(), toasts: vi.fn() }));
vi.mock('phaser', () => ({
  Scene: class {},
  Scenes: { Events: { PAUSE: 'pause', RESUME: 'resume', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
}));
vi.mock('../src/render/HubBackdrop', () => ({
  HubBackdrop: class { update = ui.backdrop; setCharacters() {} destroy() {} },
}));
vi.mock('../src/ui/Toasts', () => ({
  Toasts: class { setPaused = ui.toasts; show() {} destroy() {} },
}));
vi.mock('../src/ui/DialogueBox', async (original) => ({
  ...await original<typeof import('../src/ui/DialogueBox')>(),
  DialogueBox: class { setPaused = ui.dialogue; play() { return Promise.resolve(); } destroy() {} },
}));
vi.mock('../src/ui/HubView', async (original) => ({
  ...await original<typeof import('../src/ui/HubView')>(),
  HubView: class {
    get isShopOpen() { return this.host.shopOpen; }
    isReturnBannerVisible = false;
    constructor(private readonly host: Screen, callbacks: HubViewCallbacks) {
      host.addEventListener('click', () => {
        host.received++;
        if (host.dataset.hubConfirm === 'buy') callbacks.onBuy('dew_tea');
      });
    }
    setShopFocus() {}
    setSpeaker() {}
    update() {}
    destroy() {}
  },
}));

class Screen extends EventTarget {
  readonly dataset: Record<string, string> = {};
  shopOpen = false;
  received = 0;
  closest(selector: string) { return selector === '[data-hub-confirm]' ? this : null; }
  click(action: string, pointerType = 'touch', down = true): boolean {
    this.dataset.hubConfirm = action;
    const count = this.received;
    if (down) this.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType, isPrimary: true, button: 0 }));
    this.dispatchEvent(Object.assign(new Event('click'), { detail: 1, pointerType }));
    return this.received > count;
  }
}

async function enterHub() {
  vi.useFakeTimers({ toFake: ['performance'] });
  vi.stubGlobal('Element', Screen);
  vi.stubGlobal('window', new EventTarget());
  const screen = new Screen();
  vi.spyOn(UIRoot, 'get').mockReturnValue({ createScreen: () => screen } as unknown as UIRoot);
  const session = GameSession.get();
  session.save.setNumber('weather_shard', 48);
  const scene = new HubScene();
  const listeners = new Map<string, () => void>();
  const on = (name: string, method: () => void, context: unknown) => listeners.set(name, method.bind(context));
  const emit = (name: string) => listeners.get(name)?.();
  Object.assign(scene, {
    events: { on, once: on, off: (name: string) => listeners.delete(name) },
    game: { events: { on() {}, off() {} } },
    textures: { exists: () => false },
    cameras: { main: { fadeIn() {} } },
    time: { paused: false, delayedCall: (_ms: number, cb: () => void) => cb() },
  });
  scene.create();
  await Promise.resolve();
  expect(screen.dataset.phase).toBe('idle');
  return { scene, session, screen, emit, listeners };
}

afterEach(() => {
  GameSession.resetInstanceForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const advance = (ms: number) => vi.advanceTimersByTime(ms);
const { settleMs, departQuietMs, buyChangedQuietMs } = HUB_INPUT_GUARD;

describe('찻집 확정 탭', () => {
  it('idle 700ms 동안 확정 탭만 막는다. 마우스 클릭과 선택·상점·대화 진행은 바로 전달한다', async () => {
    const { screen } = await enterHub();
    advance(settleMs - 1);
    expect(screen.click('talk')).toBe(false);
    expect(screen.click('buy', 'pen')).toBe(false);
    expect(screen.click('talk', 'mouse')).toBe(true);
    expect(screen.click('')).toBe(true);
    advance(1);
    expect(screen.click('talk')).toBe(true);
    expect(screen.click('buy')).toBe(true);
  });

  it('click 에 pointerType 이 없는 환경은 화면 표시 모드 대신 직전 pointerdown 의 종류로 판정한다', async () => {
    const { screen } = await enterHub();
    vi.spyOn(InputMode, 'tryGet').mockReturnValue({ lastPointerKind: 'touch', display: 'keys' } as InputMode);
    expect(screen.click('talk', '')).toBe(false);
    expect(screen.click('talk', 'mouse')).toBe(true);
  });

  it('출격 탭과 출격 키를 교대로 연타해도 마지막 시도에서 400ms를 기다린다', async () => {
    const { screen, session } = await enterHub();
    session.selectCharacter('soha');
    advance(settleMs - 1);
    expect(screen.click('depart')).toBe(false);
    advance(departQuietMs - 1);
    window.dispatchEvent(Object.assign(new Event('keydown'), { code: session.data.meta.rules.defaultKeys.interact }));
    expect(screen.dataset.phase).toBe('idle');
    advance(departQuietMs - 1);
    expect(screen.click('depart')).toBe(false);
    advance(departQuietMs);
    expect(screen.click('depart')).toBe(true);
  });

  it('정산 배너 중 거절된 출격은 기록하고 대사 중 출격은 기록하지 않는다', () => {
    const state = { nowMs: 3000, idleSinceMs: 0, shopOpen: false, returnBannerVisible: true };
    expect(pressHubAction('depart', state)).toEqual({ action: null, lastDepartKeyAtMs: 3000 });
    expect(pressHubAction('depart', { ...state, idleSinceMs: null })).toEqual({ action: null, lastDepartKeyAtMs: null });
  });

  it('화면보다 단계가 바뀌었으면 탭 한 번에 사지 않는다. 다음 구매 키·탭은 마지막 입력 기준으로 보호한다', async () => {
    const { screen, session } = await enterHub();
    screen.shopOpen = true;
    session.save.setNumber('dew_tea', 2);
    advance(settleMs);
    screen.click('buy');
    expect(session.getCurrency()).toBe(48);
    advance(buyChangedQuietMs - 1);
    window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'Enter' }));
    advance(buyChangedQuietMs - 1);
    screen.click('buy');
    expect(session.getCurrency()).toBe(48);
    advance(buyChangedQuietMs);
    screen.click('buy');
    expect(session.getCurrency()).toBe(32);
    expect(session.getUpgradeLevel('dew_tea')).toBe(3);
  });
});

describe('찻집 일시정지', () => {
  it('재개 직후 보조 손가락이 닿아도 이전 손가락의 늦은 클릭으로 구매하지 않는다', async () => {
    const { screen, session, emit } = await enterHub();
    screen.shopOpen = true;
    advance(settleMs);
    emit('pause');
    emit('resume');
    screen.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch', isPrimary: false, button: 0 }));
    expect(screen.click('buy', 'touch', false)).toBe(false);
    expect(session.getCurrency()).toBe(48);
    expect(screen.click('buy')).toBe(true);
    expect(session.getCurrency()).toBe(40);
  });

  it('보류 중 입력과 이전 손가락의 늦은 click 을 버리고 확정 가드의 남은 시간만 기다린다', async () => {
    const { screen, emit } = await enterHub();
    advance(settleMs - 50);
    emit('pause');
    advance(60000);
    expect(screen.click('')).toBe(false);
    emit('resume');
    expect(screen.click('', 'touch', false)).toBe(false);
    expect(screen.click('talk')).toBe(false);
    advance(50);
    expect(screen.click('talk')).toBe(true);
    expect(ui.dialogue.mock.calls).toEqual([[true], [false]]);
    expect(ui.toasts.mock.calls).toEqual([[true], [false]]);
  });

  it('첫 update 전 다시 멈춰도 입장·배너 타이머와 배경은 첫 delta를 버리고 다음 프레임에 정상 동작한다', async () => {
    const { scene, emit } = await enterHub();
    emit('pause');
    emit('resume');
    emit('pause');
    emit('resume');
    expect(scene.time.paused).toBe(true);
    scene.update(60000, 60000);
    expect(scene.time.paused).toBe(false);
    scene.update(60016, 16);
    expect(ui.backdrop.mock.calls).toEqual([[0], [16]]);
  });

  it.each(['shutdown', 'destroy'])('%s 시 정지 리스너와 타이머 가드를 정리한다', async (event) => {
    const { scene, emit, listeners } = await enterHub();
    emit('pause');
    emit('resume');
    emit(event);
    expect(listeners.size).toBe(0);
    expect(scene.time.paused).toBe(false);
  });
});
