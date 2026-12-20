/** PC·터치 공통 아이콘과 실제 TouchControlsView를 DOM 출력만 대역으로 두고 검증한다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeTouchLayout } from '../src/systems/touch/touchLayout';
import { CooldownIcon, type CooldownState } from '../src/ui/CooldownIcon';
import { UltimateIcon } from '../src/ui/UltimateIcon';
import { TouchControlsView } from '../src/ui/TouchControlsView';

class ElementStub {
  className = '';
  textContent = '';
  hidden = false;
  readonly dataset: Record<string, string> = {};
  readonly style = { setProperty: vi.fn() };
  readonly children: ElementStub[] = [];
  readonly classList = { toggle: vi.fn() };
  readonly animate = vi.fn(() => ({ cancel: vi.fn() }));
  setAttribute(): void {}
  appendChild(node: ElementStub): void { this.children.push(node); }
  child(name: string): ElementStub {
    const child = this.children.find(el => el.className.split(' ').includes(name));
    if (!child) throw new Error(name);
    return child;
  }
}

const initial: CooldownState = Object.freeze({
  characterId: 'soha', skillCooldownTotalMs: 7000, skillCooldownMs: 0,
  dodgeCooldownTotalMs: 1800, dodgeCooldownMs: 0,
});

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => new ElementStub() });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
});
afterEach(() => vi.unstubAllGlobals());

describe('PC·터치 쿨타임 아이콘', () => {
  it.each([
    ['skill', 'skillCooldownMs', 7000, 'soha'],
    ['dodge', 'dodgeCooldownMs', 1800, 'step'],
  ] as const)('%s는 남은 0.1초를 올림 표시하고 0에서만 준비 링이 한 번 뜬다', (action, field, total, theme) => {
    const icon = new CooldownIcon(action);
    const root = icon.el as unknown as ElementStub;
    const label = root.child('ss-cd__time');
    const ring = root.child('ss-cd__ring');
    icon.update(initial);
    expect(root.dataset).toEqual({ action, theme, state: 'ready' });
    expect(ring.animate).not.toHaveBeenCalled();
    icon.update({ ...initial, [field]: total });
    expect(root.dataset.state).toBe('cooldown');
    expect(root.style.setProperty).toHaveBeenLastCalledWith('--cd-deg', '0deg');
    icon.update({ ...initial, [field]: total / 2 });
    expect(root.style.setProperty).toHaveBeenLastCalledWith('--cd-deg', '180deg');
    expect(label.textContent).toBe((total / 2000).toFixed(1));
    icon.update({ ...initial, [field]: 101 });
    expect(label.textContent).toBe('0.2');
    icon.update({ ...initial, [field]: 1 });
    expect(label.textContent).toBe('0.1');
    expect(root.style.setProperty).toHaveBeenLastCalledWith('--cd-deg', '358deg');
    expect(ring.animate).not.toHaveBeenCalled();
    icon.update(initial);
    icon.update(initial);
    expect(root.dataset.state).toBe('ready');
    expect(root.style.setProperty).toHaveBeenLastCalledWith('--cd-deg', '360deg');
    expect(label.textContent).toBe('');
    expect(ring.animate).toHaveBeenCalledTimes(1);
    icon.update({ ...initial, [field]: total });
    expect(ring.animate.mock.results[0].value.cancel).toHaveBeenCalledTimes(1);
  });

  it('동작 줄이기에서는 링을 생략하고 즉시 준비 상태로 전환한다', () => {
    vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === '(prefers-reduced-motion: reduce)' }) });
    const icon = new CooldownIcon('skill');
    const root = icon.el as unknown as ElementStub;
    icon.update({ ...initial, skillCooldownMs: 80 });
    icon.update(initial);
    expect(root.dataset.state).toBe('ready');
    expect(root.child('ss-cd__time').textContent).toBe('');
    expect(root.child('ss-cd__ring').animate).not.toHaveBeenCalled();
  });

  it.each(['soha', 'yeonha'])('%s 충전량은 100이 되어야 점등되고, 소비 직후 0으로 돌아간다', characterId => {
    const icon = new UltimateIcon();
    const root = icon.el as unknown as ElementStub;
    const label = root.child('ss-ultimate__percent');
    for (const ultimateGauge of [0, 0.1, 43.5, 99.99, 100, 100, 0]) {
      icon.update({ characterId, ultimateGauge });
      const shown = Math.floor(ultimateGauge) + '%';
      expect(root.dataset).toEqual({
        action: 'ultimate', theme: characterId, state: ultimateGauge === 100 ? 'ready' : 'charging',
      });
      expect(label.textContent).toBe(shown);
      expect(root.style.setProperty).toHaveBeenLastCalledWith('--ultimate-fill', shown);
    }
    expect(root.style.setProperty).toHaveBeenCalledTimes(5);
  });

  it('각 터치 아이콘은 누름과 남은 시간·게이지를 독립적으로 갱신한다', () => {
    const host = new ElementStub();
    const view = new TouchControlsView(host as unknown as HTMLElement);
    const layout = computeTouchLayout({ width: 568, height: 270, insets: { top: 0, left: 0, bottom: 21, right: 47 } });
    const state = {
      visible: true, layout, stick: null, interactLabel: null, prompt: null,
      held: { attack: true, dodge: true, skill: false, ultimate: true, interact: false },
      cooldowns: { ...initial, characterId: 'yeonha', ultimateGauge: 100, skillCooldownMs: 3167, dodgeCooldownMs: 800 },
    };
    view.update(state);
    const surface = host.child('ss-touch');
    expect(surface.children.filter(el => el.dataset.touchBtn && !el.hidden)
      .map(el => el.dataset.touchBtn).sort()).toEqual(['attack', 'dodge', 'skill', 'ultimate']);
    const button = surface.child('ss-touch__btn--ultimate');
    const ult = button.child('ss-ultimate');
    expect(button.style.setProperty).toHaveBeenCalledWith('left', layout.ultimate.hit.x + 'px');
    expect(button.style.setProperty).toHaveBeenCalledWith('top', layout.ultimate.hit.y + 'px');
    expect(button.classList.toggle).toHaveBeenCalledWith('is-held', true);
    expect(ult.dataset).toEqual({ action: 'ultimate', theme: 'yeonha', state: 'ready' });
    expect(ult.child('ss-ultimate__percent').textContent).toBe('100%');
    const skill = surface.child('ss-touch__btn--skill').child('ss-cd');
    const dodgeButton = surface.child('ss-touch__btn--dodge');
    const dodge = dodgeButton.child('ss-cd');
    expect(dodgeButton.style.setProperty).toHaveBeenCalledWith('left', layout.dodge.hit.x + 'px');
    expect(dodgeButton.classList.toggle).toHaveBeenCalledWith('is-held', true);
    expect(skill.dataset.theme).toBe('yeonha');
    expect(skill.child('ss-cd__time').textContent).toBe('3.2');
    expect(dodge.child('ss-cd__time').textContent).toBe('0.8');
    view.hide();
    view.update({ ...state, cooldowns: { ...initial, ultimateGauge: 3.9 } });
    expect(ult.dataset.state).toBe('charging');
    expect(ult.child('ss-ultimate__percent').textContent).toBe('3%');
    expect(skill.child('ss-cd__ring').animate).not.toHaveBeenCalled();
    expect(dodge.child('ss-cd__ring').animate).not.toHaveBeenCalled();
  });
});
