/**
 * DOM 생성/갱신 유틸리티 (Phaser 비의존).
 *
 * - h(): 태그·속성·자식으로 요소를 만드는 작은 하이퍼스크립트 함수.
 * - Memo / memoText / memoStyle ...: 매 프레임 호출되는 update() 에서 "값이 바뀐 DOM 만" 건드리기 위한 캐시.
 * - button(): 게임 UI 용 버튼 (포커스를 잡지 않아 Space/Enter 가 버튼을 다시 누르지 않는다).
 */

export type DomChild = Node | string | number | null | undefined | false;
export type DomChildren = DomChild | readonly DomChild[];

export type DomEventHandlers = {
  [E in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[E]) => void;
};

export type DomStyle = Record<string, string | number | null | undefined>;

export interface DomProps {
  className?: string;
  text?: string | number;
  title?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  dataset?: Record<string, string | number | null | undefined>;
  /** CSS 속성(camelCase 또는 kebab-case, `--변수` 허용) → 값. 숫자는 길이 속성이면 px 로 붙는다 */
  style?: DomStyle;
  on?: DomEventHandlers;
}

/** 단위 없이 숫자를 그대로 쓰는 CSS 속성 */
const UNITLESS_PROPS = new Set<string>([
  'opacity',
  'z-index',
  'flex',
  'flex-grow',
  'flex-shrink',
  'font-weight',
  'line-height',
  'order',
  'scale',
  'zoom',
]);

function toKebab(name: string): string {
  if (name.startsWith('--') || name.includes('-')) return name;
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** 인라인 스타일 한 개를 설정한다 (null/undefined 면 제거) */
export function setStyle(el: HTMLElement, name: string, value: string | number | null | undefined): void {
  const prop = toKebab(name);
  if (value === null || value === undefined || value === '') {
    el.style.removeProperty(prop);
    return;
  }
  const text =
    typeof value === 'number' && !prop.startsWith('--') && !UNITLESS_PROPS.has(prop) ? `${value}px` : String(value);
  el.style.setProperty(prop, text);
}

export function applyStyle(el: HTMLElement, style: DomStyle): void {
  for (const [name, value] of Object.entries(style)) setStyle(el, name, value);
}

/** 속성 설정: true → 빈 문자열 속성, false/null/undefined → 제거 */
export function setAttr(el: Element, name: string, value: string | number | boolean | null | undefined): void {
  if (value === false || value === null || value === undefined) {
    el.removeAttribute(name);
  } else if (value === true) {
    el.setAttribute(name, '');
  } else {
    el.setAttribute(name, String(value));
  }
}

function bindEvents(el: HTMLElement, on: DomEventHandlers): void {
  for (const type of Object.keys(on) as Array<keyof HTMLElementEventMap>) {
    const handler = on[type];
    if (handler) el.addEventListener(type, handler as EventListener);
  }
}

/** 자식(문자열/숫자/노드/배열)을 덧붙인다. null·undefined·false 는 건너뛴다 */
export function appendChildren(el: Node, children: DomChildren): void {
  const list: readonly DomChild[] = Array.isArray(children) ? children : [children as DomChild];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
}

/**
 * 요소 생성 헬퍼.
 * 예) h('div', { className: 'ss-panel', style: { left: 24 } }, [h('span', { text: '이름' })])
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: DomProps = {},
  children?: DomChildren,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.className) el.className = props.className;
  if (props.text !== undefined) el.textContent = String(props.text);
  if (props.title !== undefined) el.title = props.title;
  if (props.attrs) {
    for (const [name, value] of Object.entries(props.attrs)) setAttr(el, name, value);
  }
  if (props.dataset) {
    for (const [key, value] of Object.entries(props.dataset)) {
      if (value !== null && value !== undefined) el.dataset[key] = String(value);
    }
  }
  if (props.style) applyStyle(el, props.style);
  if (props.on) bindEvents(el, props.on);
  if (children !== undefined) appendChildren(el, children);
  return el;
}

/** 모든 자식 제거 */
export function clearChildren(el: Element): void {
  el.replaceChildren();
}

/** hidden 속성으로 표시/숨김 */
export function setVisible(el: HTMLElement, visible: boolean): void {
  el.hidden = !visible;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 비율(0..1)을 CSS 퍼센트 문자열로 (소수 둘째 자리까지) */
export function percent(ratio: number): string {
  return `${Math.round(clamp01(ratio) * 10000) / 100}%`;
}

// ---------------------------------------------------------------------------
// 변경 감지 캐시
// ---------------------------------------------------------------------------

/**
 * 마지막으로 반영한 값을 기억해, 값이 바뀌었을 때만 apply 를 호출한다.
 * HUD 처럼 매 프레임 update() 가 불리는 곳에서 DOM 쓰기를 최소화한다.
 */
export class Memo<T> {
  private hasValue = false;
  private last: T | undefined = undefined;

  constructor(
    private readonly apply: (value: T) => void,
    private readonly equals: (a: T, b: T) => boolean = Object.is,
  ) {}

  /** 값이 바뀌었으면 반영하고 true 를 반환 */
  set(value: T): boolean {
    if (this.hasValue && this.equals(this.last as T, value)) return false;
    this.hasValue = true;
    this.last = value;
    this.apply(value);
    return true;
  }

  get value(): T | undefined {
    return this.last;
  }

  /** 다음 set() 이 무조건 반영되도록 캐시를 비운다 */
  reset(): void {
    this.hasValue = false;
    this.last = undefined;
  }
}

export function memoText(el: Node): Memo<string> {
  return new Memo<string>((value) => {
    el.textContent = value;
  });
}

export function memoStyle(el: HTMLElement, name: string): Memo<string> {
  return new Memo<string>((value) => setStyle(el, name, value));
}

export function memoClass(el: Element, className: string): Memo<boolean> {
  return new Memo<boolean>((on) => {
    el.classList.toggle(className, on);
  });
}

export function memoAttr(el: Element, name: string): Memo<string | null> {
  return new Memo<string | null>((value) => setAttr(el, name, value));
}

export function memoData(el: HTMLElement, key: string): Memo<string> {
  return new Memo<string>((value) => {
    el.dataset[key] = value;
  });
}

export function memoHidden(el: HTMLElement): Memo<boolean> {
  return new Memo<boolean>((hidden) => {
    el.hidden = hidden;
  });
}

// ---------------------------------------------------------------------------
// 공용 위젯
// ---------------------------------------------------------------------------

export interface ButtonOptions {
  className?: string;
  title?: string;
  disabled?: boolean;
}

/**
 * 게임 UI 버튼.
 * - 클릭으로 포커스를 받으면 즉시 해제해, 이후 Space/Enter 가 버튼을 다시 누르거나
 *   씬 키 입력과 겹치지 않게 한다. (탭 이동 대상에서도 제외)
 * - 클릭 이벤트는 부모로 전파하지 않는다 (대화창 클릭 진행 등과 겹치지 않도록).
 */
export function button(content: DomChildren, onClick: () => void, opts: ButtonOptions = {}): HTMLButtonElement {
  const btn = h(
    'button',
    {
      className: opts.className ? `ss-btn ${opts.className}` : 'ss-btn',
      attrs: { type: 'button', tabindex: -1 },
      title: opts.title,
    },
    content,
  );
  btn.disabled = opts.disabled === true;
  btn.addEventListener('focus', () => btn.blur());
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!btn.disabled) onClick();
  });
  return btn;
}

/** 키캡 표시 (예: [E]) */
export function keyCap(label: string, className = ''): HTMLElement {
  return h('kbd', { className: className ? `ss-key ${className}` : 'ss-key', text: label });
}

/** 통화 아이콘 — CSS 로 그린 작은 결정 */
export function shardIcon(className = ''): HTMLElement {
  return h('span', { className: className ? `ss-shard ${className}` : 'ss-shard', attrs: { 'aria-hidden': 'true' } });
}

/** 요소가 아직 문서에 붙어 있는지 (화면 제거 후 남은 전역 리스너 정리에 사용) */
export function isAttached(el: Node): boolean {
  return el.isConnected;
}

/** requestAnimationFrame 이 없으면 setTimeout 으로 대체 */
export function nextFrame(cb: (now: number) => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(cb);
  return window.setTimeout(() => cb(performance.now()), 16);
}

/** nextFrame() 이 돌려준 핸들 취소 (같은 방식으로 예약된 것만 취소한다) */
export function cancelFrame(handle: number): void {
  if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle);
  } else {
    window.clearTimeout(handle);
  }
}
