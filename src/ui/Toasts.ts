/**
 * 토스트 알림 — 월드 영역 상단 중앙에 쌓이고 자동으로 사라진다.
 *
 * - 종류별 색: info(빗물 하늘색) / reward(햇살 금색) / warn(주홍) / boss(수국 자홍).
 * - 최대 4개. 넘치면 가장 오래된 것부터 즉시 사라진다.
 * - 같은 문구·종류가 연달아 오면 새로 쌓지 않고 ×N 으로 합쳐 시간을 연장한다(예: MP 부족 연타).
 * - 클릭을 가로채지 않는다(pointer-events: none).
 */
import type { ToastKind } from './uiTypes';
import { h } from './dom';

const MAX_TOASTS = 4;
const DEFAULT_DURATION_MS = 2200;
/** CSS 퇴장 전환 시간과 맞춘다 */
const LEAVE_MS = 280;

interface ToastItem {
  readonly el: HTMLElement;
  readonly text: string;
  readonly kind: ToastKind;
  readonly countEl: HTMLElement;
  count: number;
  hideTimer: number;
  removeTimer: number;
  leaving: boolean;
}

export class Toasts {
  private readonly root: HTMLElement;
  private items: ToastItem[] = [];
  private destroyed = false;

  constructor(parent: HTMLElement) {
    this.root = h('div', { className: 'ss-toasts', attrs: { 'aria-live': 'polite' } });
    parent.appendChild(this.root);
  }

  show(text: string, kind: ToastKind = 'info', durationMs: number = DEFAULT_DURATION_MS): void {
    if (this.destroyed || text === '') return;
    const duration = Math.max(400, durationMs);

    // 직전 알림과 같으면 합친다
    const last = this.items[this.items.length - 1];
    if (last && !last.leaving && last.text === text && last.kind === kind) {
      last.count += 1;
      last.countEl.textContent = `×${last.count}`;
      last.countEl.hidden = false;
      last.el.classList.remove('is-bump');
      // 리플로우 후 다시 붙여 애니메이션을 재시작
      void last.el.offsetWidth;
      last.el.classList.add('is-bump');
      window.clearTimeout(last.hideTimer);
      last.hideTimer = window.setTimeout(() => this.dismiss(last), duration);
      return;
    }

    const countEl = h('span', { className: 'ss-toast__count' });
    countEl.hidden = true;
    const el = h('div', { className: `ss-toast ss-toast--${kind}`, dataset: { kind } }, [
      h('i', { className: 'ss-toast__icon', attrs: { 'aria-hidden': 'true' } }),
      h('span', { className: 'ss-toast__text', text }),
      countEl,
    ]);
    const item: ToastItem = { el, text, kind, countEl, count: 1, hideTimer: 0, removeTimer: 0, leaving: false };
    item.hideTimer = window.setTimeout(() => this.dismiss(item), duration);
    this.items.push(item);
    this.root.appendChild(el);

    // 최대 개수 초과분(가장 오래된 것)은 즉시 제거
    const alive = this.items.filter((it) => !it.leaving);
    for (let i = 0; i < alive.length - MAX_TOASTS; i += 1) {
      const old = alive[i];
      if (old) this.remove(old);
    }
  }

  clear(): void {
    for (const item of this.items.slice()) this.remove(item);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.clear();
    this.destroyed = true;
    this.root.remove();
  }

  /** 페이드아웃 후 제거 */
  private dismiss(item: ToastItem): void {
    if (item.leaving) return;
    item.leaving = true;
    window.clearTimeout(item.hideTimer);
    item.el.classList.add('is-leaving');
    item.removeTimer = window.setTimeout(() => this.remove(item), LEAVE_MS);
  }

  /** 즉시 제거 */
  private remove(item: ToastItem): void {
    window.clearTimeout(item.hideTimer);
    window.clearTimeout(item.removeTimer);
    item.leaving = true;
    item.el.remove();
    this.items = this.items.filter((it) => it !== item);
  }
}
