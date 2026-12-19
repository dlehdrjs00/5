/**
 * 토스트 알림 — 월드 영역 상단 중앙에 쌓이고 자동으로 사라진다.
 *
 * - 종류별 색: info(빗물 하늘색) / reward(햇살 금색) / warn(주홍) / boss(수국 자홍).
 * - 최대 4개. 넘치면 가장 오래된 것부터 즉시 사라진다.
 * - 같은 문구·종류의 알림이 아직 떠 있으면 새로 쌓지 않고 그 알림에 ×N 으로 합쳐 시간을 연장한다
 *   (예: 스킬 쿨타임 연타 — 사이에 다른 알림이 끼어 있어도 합친다).
 * - 클릭을 가로채지 않는다(pointer-events: none).
 * - setAvoidRect(): 가리면 안 되는 영역(예: 던전의 플레이어)과 겹치는 알림만 흐리게(is-ducked) 한다.
 * - setRaised(): 모달(결과 화면) 위로 알림 층을 올린다(is-raised) — 결과 화면의 저장 경고가 모달에 가려지지 않게.
 */
import { UiClock } from './UiClock';
import type { ToastKind } from './uiTypes';
import { h } from './dom';

const MAX_TOASTS = 4;
const DEFAULT_DURATION_MS = 2200;
/** CSS 퇴장 전환 시간과 맞춘다 */
const LEAVE_MS = 280;

/** 알림이 가리지 않아야 할 영역 — UI 레이어 디자인 좌표(= 캔버스 좌표, ScreenLayout 기준) */
export interface ToastAvoidRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ToastItem {
  readonly el: HTMLElement;
  readonly text: string;
  readonly kind: ToastKind;
  readonly countEl: HTMLElement;
  count: number;
  cancelTimer: (() => void) | null;
  leaving: boolean;
  /** 가릴 영역과 겹쳐 흐리게 표시 중 */
  ducked: boolean;
}

export class Toasts {
  private readonly root: HTMLElement;
  private items: ToastItem[] = [];
  private readonly clock = new UiClock();
  private destroyed = false;

  constructor(parent: HTMLElement) {
    this.root = h('div', { className: 'ss-toasts', attrs: { 'aria-live': 'polite' } });
    parent.appendChild(this.root);
  }

  show(text: string, kind: ToastKind = 'info', durationMs: number = DEFAULT_DURATION_MS): void {
    if (this.destroyed || text === '') return;
    const duration = Math.max(400, durationMs);

    // 같은 알림이 아직 떠 있으면 합친다 (가장 최근 것 우선)
    const same = this.findAlive(text, kind);
    if (same) {
      same.count += 1;
      same.countEl.textContent = `×${same.count}`;
      same.countEl.hidden = false;
      same.el.classList.remove('is-bump');
      // 리플로우 후 다시 붙여 애니메이션을 재시작
      void same.el.offsetWidth;
      same.el.classList.add('is-bump');
      same.cancelTimer?.();
      same.cancelTimer = this.clock.after(duration, () => this.dismiss(same));
      return;
    }

    const countEl = h('span', { className: 'ss-toast__count' });
    countEl.hidden = true;
    const el = h('div', { className: `ss-toast ss-toast--${kind}`, dataset: { kind } }, [
      h('i', { className: 'ss-toast__icon', attrs: { 'aria-hidden': 'true' } }),
      h('span', { className: 'ss-toast__text', text }),
      countEl,
    ]);
    const item: ToastItem = { el, text, kind, countEl, count: 1, cancelTimer: null, leaving: false, ducked: false };
    item.cancelTimer = this.clock.after(duration, () => this.dismiss(item));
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

  /** 알림 층을 모달(결과 화면) 위로 올리거나(true) 원래 높이로 돌린다(false) */
  setRaised(raised: boolean): void {
    if (this.destroyed) return;
    this.root.classList.toggle('is-raised', raised);
  }

  /**
   * 가리면 안 되는 영역을 알려 준다. 그 영역과 겹치는 알림만 흐리게(is-ducked) 해 아래가 비쳐 보이게 하고,
   * 벗어나면 원래대로 돌린다. null 이면 모두 원래대로. 매 프레임 불러도 된다(떠 있는 알림이 없으면 아무것도 읽지 않는다).
   */
  setAvoidRect(rect: ToastAvoidRect | null): void {
    if (this.destroyed || this.items.length === 0) return;
    // 알림은 절대 배치된 root 안에 쌓이고(offsetParent = root), root 는 화면(디자인 좌표 원점) 기준으로 놓인다.
    // offset* 는 레이어의 CSS 배율(transform)과 무관한 디자인 좌표다.
    const baseX = this.root.offsetLeft;
    const baseY = this.root.offsetTop;
    for (const item of this.items) {
      let ducked = false;
      if (rect !== null && !item.leaving) {
        const el = item.el;
        const left = baseX + el.offsetLeft;
        const top = baseY + el.offsetTop;
        ducked =
          left < rect.x + rect.width && rect.x < left + el.offsetWidth && top < rect.y + rect.height && rect.y < top + el.offsetHeight;
      }
      if (item.ducked !== ducked) {
        item.ducked = ducked;
        item.el.classList.toggle('is-ducked', ducked);
      }
    }
  }

  /** 정지 중에는 알림이 만료되거나 퇴장 중인 요소가 제거되지 않는다. */
  setPaused(paused: boolean): void {
    if (!this.destroyed) this.clock.setPaused(paused, this.root);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.clear();
    this.destroyed = true;
    this.root.remove();
  }

  /** 아직 사라지는 중이 아닌 같은 문구·종류의 알림 (가장 최근 것) */
  private findAlive(text: string, kind: ToastKind): ToastItem | undefined {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const item = this.items[i];
      if (item && !item.leaving && item.text === text && item.kind === kind) return item;
    }
    return undefined;
  }

  /** 페이드아웃 후 제거 */
  private dismiss(item: ToastItem): void {
    if (item.leaving) return;
    item.leaving = true;
    item.el.classList.add('is-leaving');
    item.cancelTimer = this.clock.after(LEAVE_MS, () => this.remove(item));
  }

  /** 즉시 제거 */
  private remove(item: ToastItem): void {
    item.cancelTimer?.();
    item.leaving = true;
    item.el.remove();
    this.items = this.items.filter((it) => it !== item);
  }
}
