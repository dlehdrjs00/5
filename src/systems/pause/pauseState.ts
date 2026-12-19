/**
 * 일시정지 상태 기계 — 순수 계산(DOM·Phaser 를 import 하지 않는다. node 테스트가 그대로 싣는다).
 *
 * - 사유(reasons): 'portrait'(터치 중심 기기에서 뷰포트가 세로), 'hidden'(문서가 숨겨짐). 하나라도 있으면 blocked.
 *   사유는 부르는 쪽이 매번 현재 값을 다시 재서 맞춘다(applyPauseReasons) — 멈춘 채 남지 않게.
 * - started: 한 번이라도 running 이었는가. 처음부터 사유가 있으면(첫 세로 진입·숨긴 탭에서 열기) 아직 시작 전이라,
 *   사유가 모두 풀리면 '계속하기' 없이 곧바로 running 이 된다.
 * - needsResume: 진행 중(started)에 사유가 생기거나 순간 신호(pagehide)가 오면 true. 사유가 모두 풀려도
 *   '계속하기' 입력(resumePause) 전까지 awaitingResume 으로 남는다.
 * - 같은 값이면 같은 객체를 돌려준다(부르는 쪽이 참조 비교로 변화를 알 수 있게).
 */

export type PauseReason = 'portrait' | 'hidden';
export type PausePhase = 'running' | 'blocked' | 'awaitingResume';

export interface PauseState {
  /** 지금 걸려 있는 정지 사유 (PAUSE_REASONS 순서, 중복 없음) */
  readonly reasons: readonly PauseReason[];
  /** 한 번이라도 running 이었는가 */
  readonly started: boolean;
  /** 사유가 풀려도 재개 입력이 필요한가 */
  readonly needsResume: boolean;
}

/** 사유 표기 순서 */
export const PAUSE_REASONS: readonly PauseReason[] = Object.freeze(['portrait', 'hidden']);

function orderedReasons(reasons: readonly PauseReason[]): PauseReason[] {
  return PAUSE_REASONS.filter((reason) => reasons.includes(reason));
}

/** 시작 상태. 사유가 없으면 곧바로 시작한 것으로 본다(started = true) */
export function initialPauseState(reasons: readonly PauseReason[]): PauseState {
  const list = orderedReasons(reasons);
  return { reasons: list, started: list.length === 0, needsResume: false };
}

/**
 * 사유 하나를 켜거나 끈다.
 * - 켤 때: 진행 중(started)이었으면 재개 입력이 필요해진다.
 * - 끌 때: 시작 전이었고 남은 사유가 없으면 이때 처음 시작한다(재개 입력 없이 running).
 */
export function setPauseReason(s: PauseState, reason: PauseReason, on: boolean): PauseState {
  const has = s.reasons.includes(reason);
  if (on) {
    if (has) return s;
    return {
      reasons: orderedReasons([...s.reasons, reason]),
      started: s.started,
      needsResume: s.started ? true : s.needsResume,
    };
  }
  if (!has) return s;
  const reasons = s.reasons.filter((r) => r !== reason);
  return { reasons, started: s.started || reasons.length === 0, needsResume: s.needsResume };
}

/**
 * 지금 걸려 있어야 할 사유 목록으로 맞춘다. 새로 생긴 사유를 먼저 켜고 풀린 사유를 나중에 끈다 —
 * 사유가 바뀌는 순간(숨김 → 세로)에 사유가 하나도 없는 중간 상태를 거쳐 시작 전 상태가 시작되지 않게.
 */
export function applyPauseReasons(s: PauseState, current: readonly PauseReason[]): PauseState {
  let next = s;
  for (const reason of PAUSE_REASONS) {
    if (current.includes(reason)) next = setPauseReason(next, reason, true);
  }
  for (const reason of PAUSE_REASONS) {
    if (!current.includes(reason)) next = setPauseReason(next, reason, false);
  }
  return next;
}

/** 순간 신호(pagehide). 진행 중이었을 때만 재개 입력이 필요해진다 */
export function interruptPause(s: PauseState): PauseState {
  if (!s.started || s.needsResume) return s;
  return { reasons: s.reasons, started: s.started, needsResume: true };
}

/** 재개 입력. awaitingResume 일 때만 running 으로 바꾸고, 사유가 남아 있으면(blocked) 무시한다 */
export function resumePause(s: PauseState): PauseState {
  if (pausePhase(s) !== 'awaitingResume') return s;
  return { reasons: s.reasons, started: s.started, needsResume: false };
}

export function pausePhase(s: PauseState): PausePhase {
  if (s.reasons.length > 0) return 'blocked';
  return s.needsResume ? 'awaitingResume' : 'running';
}
