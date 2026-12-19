/**
 * 입력 모드 전이(src/systems/InputMode.ts 의 순수 함수) — 초기값, 키·포인터 전환, 표시 모드 정착(DISPLAY_SETTLE_MS).
 */
import { describe, expect, it } from 'vitest';
import {
  DISPLAY_SETTLE_MS,
  displaySettleAt,
  isValidModeKey,
  initialInputMode,
  liveMode,
  onPointerDown,
  onPointerEnd,
  onValidKey,
  pointerKindOf,
  settleDisplay,
  type InputModeState,
} from '../src/systems/InputMode';

/** 이벤트 하나를 반영하고 그 시각에 표시 정착까지 확인한 상태 (DOM 접착이 하는 순서) */
function step(s: InputModeState, next: (s: InputModeState) => InputModeState, at: number): InputModeState {
  return settleDisplay(next(s), at);
}

describe('초기값', () => {
  it('터치 중심 기기면 touch, 아니면 keys (표시도 같다)', () => {
    expect(initialInputMode(true)).toEqual({ mode: 'touch', display: 'touch', touchDown: 0, mouseDown: 0, lastPointerUpAt: null, lastPointerKind: null });
    expect(initialInputMode(false)).toEqual({ mode: 'keys', display: 'keys', touchDown: 0, mouseDown: 0, lastPointerUpAt: null, lastPointerKind: null });
  });
});

describe('키 → keys 는 곧바로 표시까지', () => {
  it('터치 표시 중 게임 키를 누르면 mode·display 가 즉시 keys', () => {
    const s = step(initialInputMode(true), (x) => onValidKey(x, 1000), 1000);
    expect(s.mode).toBe('keys');
    expect(s.display).toBe('keys');
  });

  it('터치 직후(정착 전)에 키를 눌러도 즉시 keys', () => {
    let s = initialInputMode(false);
    s = step(s, (x) => onPointerDown(x, 'touch', 0), 0);
    s = step(s, (x) => onPointerEnd(x, 'touch', 50), 50);
    expect(s.display).toBe('keys');
    s = step(s, (x) => onValidKey(x, 100), 100);
    expect(s).toMatchObject({ mode: 'keys', display: 'keys' });
    // 그 뒤 정착 시각이 와도 바뀌지 않는다
    expect(settleDisplay(s, 50 + DISPLAY_SETTLE_MS)).toBe(s);
  });

  it('손가락이 눌려 있는 동안의 키는 mode 만 바꾸고, 표시는 손가락이 떨어지고 정착 시간이 지난 뒤에 바뀐다', () => {
    let s = initialInputMode(true);
    s = step(s, (x) => onPointerDown(x, 'touch', 0), 0);
    s = step(s, (x) => onValidKey(x, 10), 10);
    expect(s).toMatchObject({ mode: 'keys', display: 'touch' });
    s = step(s, (x) => onPointerEnd(x, 'touch', 20), 20);
    expect(s.display).toBe('touch');
    expect(settleDisplay(s, 20 + DISPLAY_SETTLE_MS - 1).display).toBe('touch');
    expect(settleDisplay(s, 20 + DISPLAY_SETTLE_MS).display).toBe('keys');
  });
});

describe('터치 → 포인터가 모두 떨어지고 정착 시간 뒤에 표시 변경', () => {
  it('keys 표시에서 터치: mode 는 즉시 touch, 표시는 떼고 400ms 뒤', () => {
    let s = initialInputMode(false);
    s = step(s, (x) => onPointerDown(x, 'touch', 1000), 1000);
    expect(s).toMatchObject({ mode: 'touch', display: 'keys', touchDown: 1, lastPointerKind: 'touch' });
    s = step(s, (x) => onPointerEnd(x, 'touch', 1100), 1100);
    expect(s).toMatchObject({ mode: 'touch', display: 'keys', touchDown: 0, lastPointerUpAt: 1100 });
    expect(displaySettleAt(s)).toBe(1100 + DISPLAY_SETTLE_MS);
    expect(settleDisplay(s, 1100 + DISPLAY_SETTLE_MS - 1)).toBe(s);
    const settled = settleDisplay(s, 1100 + DISPLAY_SETTLE_MS);
    expect(settled.display).toBe('touch');
    expect(displaySettleAt(settled)).toBeNull();
  });

  it('포인터가 눌려 있는 동안에는 표시가 고정된다 (시간이 아무리 지나도)', () => {
    let s = initialInputMode(false);
    s = step(s, (x) => onPointerDown(x, 'touch', 0), 0);
    expect(settleDisplay(s, 60_000).display).toBe('keys');
    expect(displaySettleAt(s)).toBeNull();
  });

  it('두 손가락: 하나만 떼면 고정, 마지막 손가락이 떨어진 시각부터 400ms', () => {
    let s = initialInputMode(false);
    s = step(s, (x) => onPointerDown(x, 'touch', 0), 0);
    s = step(s, (x) => onPointerDown(x, 'touch', 10), 10);
    s = step(s, (x) => onPointerEnd(x, 'touch', 100), 100);
    expect(s.touchDown).toBe(1);
    expect(settleDisplay(s, 100 + DISPLAY_SETTLE_MS).display).toBe('keys');
    s = step(s, (x) => onPointerEnd(x, 'touch', 300), 300);
    expect(s.touchDown).toBe(0);
    expect(settleDisplay(s, 300 + DISPLAY_SETTLE_MS - 1).display).toBe('keys');
    expect(settleDisplay(s, 300 + DISPLAY_SETTLE_MS).display).toBe('touch');
  });

  it('정착 전에 다시 터치하면 기다림이 처음부터 다시 시작된다', () => {
    let s = initialInputMode(false);
    s = step(s, (x) => onPointerDown(x, 'touch', 0), 0);
    s = step(s, (x) => onPointerEnd(x, 'touch', 50), 50);
    s = step(s, (x) => onPointerDown(x, 'touch', 300), 300);
    expect(settleDisplay(s, 50 + DISPLAY_SETTLE_MS).display).toBe('keys');
    s = step(s, (x) => onPointerEnd(x, 'touch', 350), 350);
    expect(settleDisplay(s, 350 + DISPLAY_SETTLE_MS - 1).display).toBe('keys');
    expect(settleDisplay(s, 350 + DISPLAY_SETTLE_MS).display).toBe('touch');
  });

  it('pointercancel 도 같은 끝(onPointerEnd)으로 센다 — 눌린 수가 음수가 되지 않는다', () => {
    let s = initialInputMode(true);
    s = onPointerEnd(s, 'touch', 5);
    expect(s.touchDown).toBe(0);
  });
});

describe('마우스 pointerdown', () => {
  it('터치 표시에서 실제 마우스를 누르면 mode 는 keys, 표시는 버튼을 떼고 400ms 뒤', () => {
    let s = initialInputMode(true);
    s = step(s, (x) => onPointerDown(x, 'mouse', 0), 0);
    expect(s).toMatchObject({ mode: 'keys', display: 'touch', mouseDown: 1, lastPointerKind: 'mouse' });
    expect(settleDisplay(s, 10_000).display).toBe('touch');
    s = step(s, (x) => onPointerEnd(x, 'mouse', 80), 80);
    expect(s.mouseDown).toBe(0);
    expect(settleDisplay(s, 80 + DISPLAY_SETTLE_MS).display).toBe('keys');
  });

  it('마우스를 누른 채 터치가 들어오면 mode 는 touch, 둘 다 떨어진 뒤에 정착', () => {
    let s = initialInputMode(false);
    s = step(s, (x) => onPointerDown(x, 'mouse', 0), 0);
    s = step(s, (x) => onPointerDown(x, 'touch', 10), 10);
    s = step(s, (x) => onPointerEnd(x, 'touch', 20), 20);
    expect(settleDisplay(s, 20 + DISPLAY_SETTLE_MS).display).toBe('keys');
    expect(s.mode).toBe('touch');
    s = step(s, (x) => onPointerEnd(x, 'mouse', 30), 30);
    expect(settleDisplay(s, 30 + DISPLAY_SETTLE_MS).display).toBe('touch');
  });
});

describe('lastPointerKind 와 liveMode', () => {
  it('마지막 pointerdown 의 종류를 기억한다 (키는 바꾸지 않는다)', () => {
    let s = initialInputMode(false);
    expect(s.lastPointerKind).toBeNull();
    s = onPointerDown(s, 'touch', 0);
    expect(s.lastPointerKind).toBe('touch');
    s = onPointerEnd(s, 'touch', 10);
    s = onValidKey(s, 20);
    expect(s.lastPointerKind).toBe('touch');
    s = onPointerDown(s, 'mouse', 30);
    expect(s.lastPointerKind).toBe('mouse');
  });

  it('터치가 눌려 있으면 live 는 touch, 아니면 mode', () => {
    let s = initialInputMode(false);
    expect(liveMode(s)).toBe('keys');
    s = onPointerDown(s, 'touch', 0);
    s = onValidKey(s, 1);
    expect(s.mode).toBe('keys');
    expect(liveMode(s)).toBe('touch');
    s = onPointerEnd(s, 'touch', 2);
    expect(liveMode(s)).toBe('keys');
  });
});

describe('pointerType 해석', () => {
  it('touch·pen 은 터치, mouse 는 마우스, 그 밖(빈 문자열 등)은 모드를 바꾸지 않는다', () => {
    expect(pointerKindOf('touch')).toBe('touch');
    expect(pointerKindOf('pen')).toBe('touch');
    expect(pointerKindOf('mouse')).toBe('mouse');
    expect(pointerKindOf('')).toBeNull();
    expect(pointerKindOf('unknown')).toBeNull();
  });
});

describe('유효한 키 (isValidModeKey)', () => {
  const gameKeys = new Set(['KeyW', 'KeyE', 'Enter', 'Space']);
  const isGameKey = (code: string): boolean => gameKeys.has(code);
  const key = (code: string, extra: Partial<{ repeat: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
    code,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...extra,
  });

  it('게임이 쓰는 키의 새 누름만 센다', () => {
    expect(isValidModeKey(key('KeyW'), false, isGameKey)).toBe(true);
    expect(isValidModeKey(key('Enter'), false, isGameKey)).toBe(true);
  });

  it('게임이 쓰지 않는 키는 무시한다', () => {
    expect(isValidModeKey(key('KeyZ'), false, isGameKey)).toBe(false);
    expect(isValidModeKey(key('F5'), false, isGameKey)).toBe(false);
  });

  it('자동 반복은 무시한다', () => {
    expect(isValidModeKey(key('KeyW', { repeat: true }), false, isGameKey)).toBe(false);
  });

  it('Ctrl·Meta·Alt 조합(브라우저 단축키)은 무시한다', () => {
    expect(isValidModeKey(key('KeyW', { ctrlKey: true }), false, isGameKey)).toBe(false);
    expect(isValidModeKey(key('KeyW', { metaKey: true }), false, isGameKey)).toBe(false);
    expect(isValidModeKey(key('KeyW', { altKey: true }), false, isGameKey)).toBe(false);
  });

  it('글자 입력 요소에서 누른 키는 무시한다', () => {
    expect(isValidModeKey(key('KeyW'), true, isGameKey)).toBe(false);
  });

  it('무시한 키는 모드를 바꾸지 않는다 (전이를 부르지 않으면 터치 표시 그대로)', () => {
    const s = initialInputMode(true);
    const next = isValidModeKey(key('KeyW', { repeat: true }), false, isGameKey) ? onValidKey(s, 0) : s;
    expect(next).toBe(s);
    expect(next.display).toBe('touch');
  });
});
