/**
 * 터치 조작부 배치 — 화면 좌표(CSS px) 순수 계산.
 *
 * DOM·Phaser 를 import 하지 않는다(node 테스트가 그대로 싣는다).
 *
 * 규칙
 * - 안전 틀(frame): 뷰포트에서 각 변을 max(safe-area-inset, 8) 만큼 들인 사각형. 그 너비가 W.
 * - W ≥ 600 이면 일반 배치, 미만이면 좁은 배치. 왼쪽 패드 = 플로팅 스틱 영역(128/116).
 * - 오른쪽 패드: 모서리의 공격(지름 64/60)을 중심으로 회피·궁극기·스킬(52/48)을
 *   0°·45°·90°에 배치한다. 접근이 잦은 회피는 엄지를 짧게 뻗어 닿고, 상호작용은 그 왼쪽에 둔다. 히트 영역은 서로 겹치지 않는 외접 정사각형.
 * - 가운데 안내: 양 패드에서 8px씩 띄운 빈자리 안에 최대 너비 480px, 아래 변 = 안전 틀 아래 변,
 *   줄높이 18 · 상하 여백 6 · 최대 3줄.
 * - 비정상 값(NaN·무한대·음수)은 0 으로 다루고 예외를 던지지 않는다.
 */

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportMetrics {
  width: number;
  height: number;
  insets: Insets;
}

/** 원형 버튼. hit = 원의 외접 정사각형 */
export interface CircleButton {
  cx: number;
  cy: number;
  r: number;
  hit: Rect;
}

export const TOUCH_LAYOUT = {
  /** 안전 틀의 최소 여백(각 변) */
  edgeMin: 8,
  /** 안전 틀 너비가 이 값 미만이면 좁은 배치 */
  compactBelowW: 600,
  pad: 128,
  padCompact: 116,
  attackD: 64,
  attackDCompact: 60,
  smallD: 52,
  smallDCompact: 48,
  /** 공격 중심에서 궁극기·스킬 중심까지의 거리 */
  arcR: 90,
  arcRCompact: 82,
  /** 하단 버튼 사이의 간격. 양옆 버튼이 붙지 않도록 외접 사각형 기준으로 잰다. */
  buttonGap: 7,
  buttonGapCompact: 6,
  /** 안내와 양 패드 사이 간격 */
  gap: 8,
  promptMaxW: 480,
  promptLineH: 18,
  promptPadY: 6,
  promptMaxLines: 3,
  stickStartPx: 8,
  stickStopPx: 5,
  stickBaseR: 42,
  stickKnobR: 14,
  stickTravel: 28,
} as const;

export interface TouchLayout {
  viewport: { width: number; height: number };
  frame: Rect;
  W: number;
  compact: boolean;
  /** 왼쪽 스틱 패드 한 변 */
  pad: number;
  /** 플로팅 스틱 영역 */
  leftPad: Rect;
  rightPad: Rect;
  attack: CircleButton;
  dodge: CircleButton;
  ultimate: CircleButton;
  skill: CircleButton;
  interact: CircleButton;
  /** 가운데 안내 상자: 아래 변 기준으로 놓이고 높이는 내용에 따라 maxHeight(3줄)까지 */
  prompt: { x: number; width: number; bottom: number; maxHeight: number };
}

export type TouchZone = 'stick' | 'attack' | 'dodge' | 'ultimate' | 'skill' | 'interact';

/** 유한한 양수만 그대로, 나머지(NaN·무한대·음수)는 0 */
function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function circle(cx: number, cy: number, r: number): CircleButton {
  return { cx, cy, r, hit: { x: cx - r, y: cy - r, width: r * 2, height: r * 2 } };
}

export function computeTouchLayout(m: ViewportMetrics): TouchLayout {
  const L = TOUCH_LAYOUT;
  const width = nonNegative(m?.width);
  const height = nonNegative(m?.height);
  const insets = m?.insets;
  const top = Math.max(nonNegative(insets?.top), L.edgeMin);
  const right = Math.max(nonNegative(insets?.right), L.edgeMin);
  const bottom = Math.max(nonNegative(insets?.bottom), L.edgeMin);
  const left = Math.max(nonNegative(insets?.left), L.edgeMin);

  const frame: Rect = {
    x: left,
    y: top,
    width: Math.max(0, width - left - right),
    height: Math.max(0, height - top - bottom),
  };
  const W = frame.width;
  const compact = W < L.compactBelowW;
  const pad = compact ? L.padCompact : L.pad;
  const frameRight = frame.x + frame.width;
  const frameBottom = frame.y + frame.height;

  const leftPad: Rect = { x: frame.x, y: frameBottom - pad, width: pad, height: pad };

  const attackR = (compact ? L.attackDCompact : L.attackD) / 2;
  const smallR = (compact ? L.smallDCompact : L.smallD) / 2;
  const arcR = compact ? L.arcRCompact : L.arcR;
  const diagonal = Math.round(arcR * Math.SQRT1_2);
  const attack = circle(frameRight - attackR, frameBottom - attackR, attackR);
  const buttonGap = compact ? L.buttonGapCompact : L.buttonGap;
  const dodge = circle(attack.hit.x - buttonGap - smallR, attack.cy, smallR);
  const ultimate = circle(attack.cx - diagonal, attack.cy - diagonal, smallR);
  const skill = circle(attack.cx, attack.cy - arcR, smallR);
  const interact = circle(dodge.hit.x - buttonGap - smallR, attack.cy, smallR);
  // 상호작용이 사라져도 안내·조작부의 위치를 고정한다.
  const rightPad: Rect = {
    x: interact.hit.x,
    y: skill.hit.y,
    width: frameRight - interact.hit.x,
    height: frameBottom - skill.hit.y,
  };
  const promptLeft = leftPad.x + leftPad.width + L.gap;
  const promptRight = rightPad.x - L.gap;
  const promptWidth = Math.max(0, Math.min(L.promptMaxW, promptRight - promptLeft));
  const prompt = {
    x: Math.max(promptLeft, Math.min(frame.x + (W - promptWidth) / 2, promptRight - promptWidth)),
    width: promptWidth,
    bottom: frameBottom,
    maxHeight: L.promptLineH * L.promptMaxLines + L.promptPadY * 2,
  };

  return {
    viewport: { width, height },
    frame,
    W,
    compact,
    pad,
    leftPad,
    rightPad,
    attack,
    dodge,
    ultimate,
    skill,
    interact,
    prompt,
  };
}

function inside(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

/** 버튼 히트 영역을 먼저 보고, 그다음 왼쪽 패드(스틱). 아무 데도 아니면 null */
export function hitTestZone(layout: TouchLayout, x: number, y: number): TouchZone | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (inside(layout.attack.hit, x, y)) return 'attack';
  if (inside(layout.dodge.hit, x, y)) return 'dodge';
  if (inside(layout.ultimate.hit, x, y)) return 'ultimate';
  if (inside(layout.skill.hit, x, y)) return 'skill';
  if (inside(layout.interact.hit, x, y)) return 'interact';
  if (inside(layout.leftPad, x, y)) return 'stick';
  return null;
}

/** 두 사각형의 교차 면적(겹치지 않으면 0) */
export function intersectionArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
