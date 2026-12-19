/**
 * 일시정지 상태 기계(src/systems/pause/pauseState.ts) — 사유·시작 여부·재개 대기 전이.
 */
import { describe, expect, it } from 'vitest';
import {
  applyPauseReasons,
  initialPauseState,
  interruptPause,
  pausePhase,
  resumePause,
  setPauseReason,
  type PauseState,
} from '../src/systems/pause/pauseState';

/** 진행 중(시작한 뒤, 사유 없음) 상태 */
const running = (): PauseState => initialPauseState([]);

describe('시작 상태', () => {
  it('사유가 없으면 곧바로 시작한 것으로 본다', () => {
    const s = initialPauseState([]);
    expect(s).toEqual({ reasons: [], started: true, needsResume: false });
    expect(pausePhase(s)).toBe('running');
  });

  it('처음부터 사유가 있으면 시작 전 blocked (중복은 하나로, 순서는 portrait → hidden)', () => {
    const s = initialPauseState(['hidden', 'portrait', 'hidden']);
    expect(s).toEqual({ reasons: ['portrait', 'hidden'], started: false, needsResume: false });
    expect(pausePhase(s)).toBe('blocked');
  });
});

describe('첫 세로 진입', () => {
  it('시작 전 세로는 가로가 되면 재개 입력 없이 곧바로 running', () => {
    let s = initialPauseState(['portrait']);
    expect(pausePhase(s)).toBe('blocked');
    s = setPauseReason(s, 'portrait', false);
    expect(s).toEqual({ reasons: [], started: true, needsResume: false });
    expect(pausePhase(s)).toBe('running');
  });

  it('시작 전에 숨김이 겹쳐도 둘 다 풀리면 곧바로 running', () => {
    let s = initialPauseState(['portrait']);
    s = setPauseReason(s, 'hidden', true);
    s = setPauseReason(s, 'portrait', false);
    expect(pausePhase(s)).toBe('blocked');
    expect(s.started).toBe(false);
    s = setPauseReason(s, 'hidden', false);
    expect(pausePhase(s)).toBe('running');
    expect(s.needsResume).toBe(false);
  });

  it('시작 전 숨김 → 세로로 바로 바뀌어도(한 번에 맞춤) 시작되지 않는다', () => {
    let s = initialPauseState(['hidden']);
    s = applyPauseReasons(s, ['portrait']);
    expect(s).toEqual({ reasons: ['portrait'], started: false, needsResume: false });
    s = applyPauseReasons(s, []);
    expect(pausePhase(s)).toBe('running');
  });
});

describe('진행 중 정지와 재개', () => {
  it('진행 중 숨김 → 복귀는 awaitingResume, 재개 입력으로 running', () => {
    let s = setPauseReason(running(), 'hidden', true);
    expect(pausePhase(s)).toBe('blocked');
    s = setPauseReason(s, 'hidden', false);
    expect(pausePhase(s)).toBe('awaitingResume');
    s = resumePause(s);
    expect(pausePhase(s)).toBe('running');
    expect(s).toEqual({ reasons: [], started: true, needsResume: false });
  });

  it('진행 중 세로 → 가로도 awaitingResume', () => {
    let s = setPauseReason(running(), 'portrait', true);
    s = setPauseReason(s, 'portrait', false);
    expect(pausePhase(s)).toBe('awaitingResume');
  });

  it('숨김 + 세로 중첩: 숨김 → 세로 → 숨김 해제 → 세로 해제 순서', () => {
    let s = setPauseReason(running(), 'hidden', true);
    s = setPauseReason(s, 'portrait', true);
    expect(s.reasons).toEqual(['portrait', 'hidden']);
    s = setPauseReason(s, 'hidden', false);
    expect(pausePhase(s)).toBe('blocked');
    expect(resumePause(s)).toBe(s);
    s = setPauseReason(s, 'portrait', false);
    expect(pausePhase(s)).toBe('awaitingResume');
    expect(pausePhase(resumePause(s))).toBe('running');
  });

  it('숨김 + 세로 중첩: 세로 → 숨김 → 세로 해제 → 숨김 해제 순서', () => {
    let s = setPauseReason(running(), 'portrait', true);
    s = setPauseReason(s, 'hidden', true);
    s = setPauseReason(s, 'portrait', false);
    expect(pausePhase(s)).toBe('blocked');
    expect(s.reasons).toEqual(['hidden']);
    expect(resumePause(s)).toBe(s);
    s = setPauseReason(s, 'hidden', false);
    expect(pausePhase(s)).toBe('awaitingResume');
    expect(pausePhase(resumePause(s))).toBe('running');
  });

  it('재개 대기 중 사유가 다시 생기면 blocked, 풀리면 다시 awaitingResume', () => {
    let s = setPauseReason(setPauseReason(running(), 'hidden', true), 'hidden', false);
    expect(pausePhase(s)).toBe('awaitingResume');
    s = setPauseReason(s, 'portrait', true);
    expect(pausePhase(s)).toBe('blocked');
    s = setPauseReason(s, 'portrait', false);
    expect(pausePhase(s)).toBe('awaitingResume');
  });

  it('applyPauseReasons 는 현재 값으로 맞춘다 (진행 중 숨김 → 세로 전환은 재개 입력이 필요)', () => {
    let s = applyPauseReasons(running(), ['hidden']);
    s = applyPauseReasons(s, ['portrait']);
    expect(s).toEqual({ reasons: ['portrait'], started: true, needsResume: true });
    s = applyPauseReasons(s, []);
    expect(pausePhase(s)).toBe('awaitingResume');
  });

  it('같은 사유를 다시 켜거나 없는 사유를 꺼도 상태가 그대로다 (같은 객체)', () => {
    const s = setPauseReason(running(), 'hidden', true);
    expect(setPauseReason(s, 'hidden', true)).toBe(s);
    expect(setPauseReason(s, 'portrait', false)).toBe(s);
    expect(applyPauseReasons(s, ['hidden'])).toBe(s);
  });
});

describe('순간 신호 interrupt (pagehide)', () => {
  it('진행 중에는 재개 입력이 필요해진다', () => {
    const s = interruptPause(running());
    expect(s.needsResume).toBe(true);
    expect(pausePhase(s)).toBe('awaitingResume');
    expect(pausePhase(resumePause(s))).toBe('running');
  });

  it('시작 전에는 아무 일도 없다', () => {
    const s = initialPauseState(['portrait']);
    expect(interruptPause(s)).toBe(s);
    expect(pausePhase(setPauseReason(interruptPause(s), 'portrait', false))).toBe('running');
  });

  it('사유가 걸린 채 interrupt 가 와도 blocked 이고, 사유가 풀리면 awaitingResume', () => {
    let s = interruptPause(setPauseReason(running(), 'hidden', true));
    expect(pausePhase(s)).toBe('blocked');
    s = setPauseReason(s, 'hidden', false);
    expect(pausePhase(s)).toBe('awaitingResume');
  });
});

describe('resume 은 awaitingResume 일 때만', () => {
  it('running 에서는 그대로', () => {
    const s = running();
    expect(resumePause(s)).toBe(s);
  });

  it('사유가 남아 있으면(blocked) 무시', () => {
    const s = setPauseReason(running(), 'portrait', true);
    expect(resumePause(s)).toBe(s);
    expect(pausePhase(resumePause(s))).toBe('blocked');
  });

  it('시작 전 blocked 에서도 무시', () => {
    const s = initialPauseState(['hidden']);
    expect(resumePause(s)).toBe(s);
  });
});
