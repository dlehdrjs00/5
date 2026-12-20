/** 씬 PAUSE/RESUME에 대응하는 DOM 컴포넌트를 가짜 시계와 이벤트 대상으로 직접 실행한다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UltimateCutIn } from '../src/ui/CutIn';
import { DialogueBox } from '../src/ui/DialogueBox';
import { ResultOverlay } from '../src/ui/ResultOverlay';
import { Toasts } from '../src/ui/Toasts';
import { UiClock } from '../src/ui/UiClock';
import type { ResultInfo } from '../src/ui/uiTypes';

class ElementStub extends EventTarget {
  className = '';
  textContent = '';
  hidden = false;
  isConnected = true;
  readonly dataset = {};
  readonly style = { setProperty() {} };
  readonly classList = {
    classes: new Set<string>(),
    add(...names: string[]) { for (const name of names) this.classes.add(name); },
    remove(...names: string[]) { for (const name of names) this.classes.delete(name); },
    toggle(name: string, on: boolean) { if (on) this.add(name); else this.remove(name); },
    contains(name: string) { return this.classes.has(name); },
  };
  readonly children: ElementStub[] = [];
  setAttribute(): void {}
  removeAttribute(): void {}
  appendChild(child: ElementStub): void { this.children.push(child); }
  append(...nodes: ElementStub[]): void { this.children.push(...nodes); }
  replaceChildren(): void { this.children.length = 0; }
  remove(): void { this.isConnected = false; }
  querySelector(selector: string): ElementStub | null {
    for (const node of this.children) {
      if (!node.isConnected) continue;
      if (node.className.split(' ').includes(selector.slice(1))) return node;
      const match = node.querySelector(selector);
      if (match) return match;
    }
    return null;
  }
  click(): void { this.dispatchEvent(Object.assign(new Event('click'), { button: 0 })); }
}

const result: ResultInfo = {
  outcome: 'clear', title: '성공', subtitle: '', characterName: '연하', characterColor: '#fff',
  portraitUrl: null, shardsEarned: 50, currencyName: '조각', roomsCleared: 6, roomsTotal: 6,
  flavor: '', buttonLabel: '귀환',
};
const advance = (ms: number) => vi.advanceTimersByTime(ms);
const key = (code: string) => window.dispatchEvent(Object.assign(new Event('keydown'), { code }));
let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', { createElement: () => new ElementStub() });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', window.clearTimeout);
  host = document.createElement('div');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('정지 중 흐르지 않는 DOM 시간', () => {
  it('대화는 남은 글자 간격부터 이어지며 정지 중 클릭·키·건너뛰기를 무시한다', async () => {
    const box = new DialogueBox(host, id => ({ id, name: id, color: '#fff', portraitUrl: null }), { charIntervalMs: 32 });
    const done = box.play([{ speakerId: 'soha', text: '가나다라' }], { skippable: true });
    const text = host.querySelector('.ss-dialogue__shown')!;
    advance(48);
    expect(text.textContent).toBe('가나');
    box.setPaused(true);
    advance(30000);
    host.querySelector<HTMLElement>('.ss-dialogue__panel')!.click();
    host.querySelector<HTMLElement>('.ss-dialogue__skip')!.click();
    key('Space');
    key('Escape');
    expect(text.textContent).toBe('가나');
    expect(box.active).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    box.setPaused(false);
    advance(16);
    expect(text.textContent).toBe('가나다');
    advance(32);
    expect(text.textContent).toBe('가나다라');
    key('Space');
    await expect(done).resolves.toBe('completed');
    box.destroy();
  });

  it('중복 정지와 재개가 결과 확인 가드 400ms를 줄이거나 늘리지 않는다', async () => {
    const overlay = new ResultOverlay(host);
    const done = overlay.show(result);
    const btn = host.querySelector<HTMLElement>('.ss-result__btn')!;
    advance(120);
    overlay.setPaused(true);
    advance(15000);
    overlay.setPaused(true);
    advance(5000);
    btn.click();
    key('Enter');
    expect(overlay.visible).toBe(true);
    overlay.setPaused(false);
    advance(120);
    overlay.setPaused(false);
    advance(159);
    btn.click();
    key('Space');
    expect(overlay.visible).toBe(true);
    advance(1);
    btn.click();
    expect(overlay.visible).toBe(false);
    await done;
    overlay.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['touch', 'mouse'])('정지 전부터 누른 %s의 늦은 click을 막고 새 확인만 받는다', async (pointerType) => {
    const overlay = new ResultOverlay(host);
    const done = overlay.show(result);
    const root = host.querySelector<HTMLElement>('.ss-result')!;
    const btn = host.querySelector<HTMLElement>('.ss-result__btn')!;
    // Node EventTarget에는 DOM 트리가 없다. 모달의 capture를 통과하면 버튼이 클릭되는 순서를 재현한다.
    root.addEventListener('click', () => btn.click());
    const down = (isPrimary = true) =>
      btn.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType, button: 0, isPrimary }));
    const click = () => root.dispatchEvent(Object.assign(new Event('click'), { pointerType, detail: 1 }));
    advance(575);
    down();
    overlay.setPaused(true);
    down(); // 정지 중에 시작한 입력도 무효
    overlay.setPaused(false);
    down(false); // 보조 포인터가 이전 주 포인터를 허용하지 않는다
    click();
    expect(overlay.visible).toBe(true);
    down();
    click();
    expect(overlay.visible).toBe(false);
    await done;
    overlay.destroy();
  });

  it('확인 가드가 끝났어도 정지 중에는 결과를 닫지 않고 숫자도 멈춘다', async () => {
    const overlay = new ResultOverlay(host);
    const done = overlay.show(result);
    const value = host.querySelector('.ss-result__shards')!;
    advance(416);
    const before = Number(value.textContent);
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(result.shardsEarned);
    overlay.setPaused(true);
    advance(10000);
    key('Enter');
    host.querySelector<HTMLElement>('.ss-result__btn')!.click();
    expect(overlay.visible).toBe(true);
    expect(Number(value.textContent)).toBe(before);
    overlay.setPaused(false);
    advance(48);
    expect(Number(value.textContent)).toBeGreaterThan(before);
    expect(Number(value.textContent)).toBeLessThan(result.shardsEarned);
    advance(500);
    expect(Number(value.textContent)).toBe(result.shardsEarned);
    key('Enter');
    await done;
    overlay.destroy();
  });

  it('토스트의 표시와 퇴장 시간을 따로 보존한다', () => {
    const toasts = new Toasts(host);
    toasts.show('안내', 'warn', 800);
    const toast = host.querySelector('.ss-toast')!;
    advance(513);
    toasts.setPaused(true);
    advance(5000);
    toasts.setPaused(false);
    advance(286);
    expect(toast.classList.contains('is-leaving')).toBe(false);
    advance(1);
    expect(toast.classList.contains('is-leaving')).toBe(true);
    advance(179);
    toasts.setPaused(true);
    advance(1000);
    toasts.setPaused(false);
    advance(100);
    expect(toast.isConnected).toBe(true);
    advance(1);
    expect(toast.isConnected).toBe(false);
    toasts.destroy();
  });

  it('정지 중 갱신한 알림은 재개부터 새 만료 시간을 적용하고 이전 예약은 버린다', () => {
    const toasts = new Toasts(host);
    toasts.show('저장', 'warn', 500);
    advance(450);
    toasts.setPaused(true);
    toasts.show('저장', 'warn', 700);
    advance(10000);
    expect(vi.getTimerCount()).toBe(0);
    expect(host.querySelector('.ss-toast__count')!.textContent).toBe('×2');
    toasts.setPaused(false);
    advance(699);
    expect(host.querySelector('.ss-toast')!.classList.contains('is-leaving')).toBe(false);
    advance(1);
    expect(host.querySelector('.ss-toast')!.classList.contains('is-leaving')).toBe(true);
    toasts.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('컷인 정리는 연출 시간과 여유 40ms 뒤에 일어난다', () => {
    const cutIn = new UltimateCutIn(host);
    cutIn.play({ characterName: '소하', ultimateName: '여우불 개화', line: '꽃잎아, 활짝!', portraitUrl: null, color: '#fff', durationMs: 300 });
    advance(120);
    cutIn.setPaused(true);
    advance(9000);
    cutIn.setPaused(false);
    advance(219);
    expect(cutIn.playing).toBe(true);
    advance(1);
    expect(cutIn.playing).toBe(false);
    cutIn.destroy();
  });

  it('이미 멈춰 있던 CSS 연출은 건드리지 않는다', () => {
    const clock = new UiClock();
    const running = { playState: 'running', pause() { this.playState = 'paused'; }, play: vi.fn() };
    const other = { playState: 'paused', pause: vi.fn(), play: vi.fn() };
    Object.assign(host, { getAnimations: () => [running, other] });
    clock.setPaused(true, host);
    expect(running.playState).toBe('paused');
    clock.setPaused(false, host);
    expect(running.play).toHaveBeenCalledOnce();
    expect(other.pause).not.toHaveBeenCalled();
    expect(other.play).not.toHaveBeenCalled();
  });

  it('정지 중 화면을 버리면 비동기 대기를 풀고 재개해도 다시 예약하지 않는다', async () => {
    const box = new DialogueBox(host, id => ({ id, name: id, color: '#fff', portraitUrl: null }));
    const overlay = new ResultOverlay(host);
    const toasts = new Toasts(host);
    const done = box.play([{ speakerId: 'soha', text: '대화 중' }], { skippable: false });
    const closed = overlay.show(result);
    toasts.show('공지');
    for (const view of [box, overlay, toasts]) {
      view.setPaused(true);
      view.destroy();
      view.setPaused(false);
    }
    await expect(done).resolves.toBe('skipped');
    await closed;
    expect(vi.getTimerCount()).toBe(0);
  });
});
