/**
 * 게임 영역(#app) 안의 브라우저 제스처 보완 — CSS(index.html: touch-action·overscroll-behavior·user-select·
 * -webkit-touch-callout)가 닿지 않는 부분을 이벤트로 막는다.
 *
 * - 터치에서 온 contextmenu(길게 누르기 메뉴)를 막는다. 마우스 우클릭은 그대로 둔다(캔버스 위는 Phaser 설정
 *   disableContextMenu 가 이미 막는다 — 같은 기본 동작을 막을 뿐이라 겹쳐도 충돌하지 않는다).
 * - iOS Safari 의 gesturestart/gesturechange(핀치 확대)를 막는다.
 * - touchmove 의 기본 동작(끌어서 스크롤·당겨서 새로고침·확대)을 막는다. 단 [data-touch-scroll] 안(세로 스크롤 목록)은 둔다.
 * - 터치에서 온 dragstart·selectstart 를 막는다.
 * - touchstart·pointerdown 의 기본 동작은 막지 않는다 — 막으면 탭의 click 이 사라져 찻집 버튼이 눌리지 않는다.
 *
 * 이벤트가 터치에서 왔는지는 PointerEvent.pointerType(contextmenu 는 대부분의 브라우저에서 PointerEvent)으로 보고,
 * pointerType 이 없는 이벤트(dragstart·selectstart 등)는 터치 포인터가 눌려 있거나 막 떨어졌는지로 판단한다.
 */

/** 터치 포인터가 떨어진 뒤에도 터치에서 온 것으로 보는 시간(ms) — 길게 누르기 뒤 늦게 오는 이벤트용 */
const TOUCH_GRACE_MS = 800;
/** 세로 스크롤을 허용하는 영역 */
const TOUCH_SCROLL_SELECTOR = '[data-touch-scroll]';

const CAPTURE_PASSIVE: AddEventListenerOptions = { capture: true, passive: true };
const CAPTURE_ACTIVE: AddEventListenerOptions = { capture: true, passive: false };

function isTouchPointerType(type: unknown): boolean {
  return type === 'touch' || type === 'pen';
}

export function installGestureGuard(app: HTMLElement): () => void {
  const touchIds = new Set<number>();
  let lastTouchEndAt = Number.NEGATIVE_INFINITY;

  const touchRecent = (): boolean => touchIds.size > 0 || performance.now() - lastTouchEndAt < TOUCH_GRACE_MS;

  /** 터치에서 온 이벤트인가 (pointerType 이 있으면 그것으로, 없으면 최근 터치 여부로) */
  const fromTouch = (event: Event): boolean => {
    const type = (event as Partial<PointerEvent>).pointerType;
    if (typeof type === 'string' && type.length > 0) return isTouchPointerType(type);
    return touchRecent();
  };

  const inTouchScroll = (target: EventTarget | null): boolean =>
    typeof Element !== 'undefined' && target instanceof Element && target.closest(TOUCH_SCROLL_SELECTOR) !== null;

  const onPointerDown = (event: PointerEvent): void => {
    if (isTouchPointerType(event.pointerType)) touchIds.add(event.pointerId);
  };

  const onPointerEnd = (event: PointerEvent): void => {
    if (touchIds.delete(event.pointerId)) lastTouchEndAt = performance.now();
  };

  const onContextMenu = (event: Event): void => {
    if (fromTouch(event)) event.preventDefault();
  };

  const onGesture = (event: Event): void => {
    event.preventDefault();
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (!event.cancelable || inTouchScroll(event.target)) return;
    event.preventDefault();
  };

  const onDragOrSelect = (event: Event): void => {
    if (fromTouch(event)) event.preventDefault();
  };

  app.addEventListener('pointerdown', onPointerDown, CAPTURE_PASSIVE);
  app.addEventListener('pointerup', onPointerEnd, CAPTURE_PASSIVE);
  app.addEventListener('pointercancel', onPointerEnd, CAPTURE_PASSIVE);
  app.addEventListener('contextmenu', onContextMenu, CAPTURE_ACTIVE);
  app.addEventListener('gesturestart', onGesture, CAPTURE_ACTIVE);
  app.addEventListener('gesturechange', onGesture, CAPTURE_ACTIVE);
  app.addEventListener('touchmove', onTouchMove, CAPTURE_ACTIVE);
  app.addEventListener('dragstart', onDragOrSelect, CAPTURE_ACTIVE);
  app.addEventListener('selectstart', onDragOrSelect, CAPTURE_ACTIVE);

  return () => {
    app.removeEventListener('pointerdown', onPointerDown, CAPTURE_PASSIVE);
    app.removeEventListener('pointerup', onPointerEnd, CAPTURE_PASSIVE);
    app.removeEventListener('pointercancel', onPointerEnd, CAPTURE_PASSIVE);
    app.removeEventListener('contextmenu', onContextMenu, CAPTURE_ACTIVE);
    app.removeEventListener('gesturestart', onGesture, CAPTURE_ACTIVE);
    app.removeEventListener('gesturechange', onGesture, CAPTURE_ACTIVE);
    app.removeEventListener('touchmove', onTouchMove, CAPTURE_ACTIVE);
    app.removeEventListener('dragstart', onDragOrSelect, CAPTURE_ACTIVE);
    app.removeEventListener('selectstart', onDragOrSelect, CAPTURE_ACTIVE);
    touchIds.clear();
  };
}
