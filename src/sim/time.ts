/**
 * 시뮬레이션 시간 유틸리티 (meta.rules.clock = 'simulation', timeInterval = 'startInclusiveEndExclusive').
 *
 * 모든 시간 비교는 "틱 차이 × 1000 / tickHz" 로 계산한 경과 ms 로 수행한다.
 * (정수 틱 × 1000 은 정확한 정수이고, 나눗셈 결과가 정수이면 부동소수 오차가 없으므로
 *  데이터의 ms 값과의 경계 비교가 결정론적으로 정확하다.)
 *
 * 구간 [start, start + duration) 의 의미:
 *   - 활성:   elapsedMs(now, start) <  durationMs
 *   - 도달:   elapsedMs(now, start) >= offsetMs   (예약 이벤트의 발동 조건)
 */

/** startTick 부터 nowTick 까지 경과한 시뮬레이션 시간(ms) */
export function elapsedMs(nowTick: number, startTick: number, tickHz: number): number {
  return ((nowTick - startTick) * 1000) / tickHz;
}

/** 틱 수 → ms */
export function ticksToMs(ticks: number, tickHz: number): number {
  return (ticks * 1000) / tickHz;
}

/**
 * ms → 틱 수(올림). "경과 시간이 ms 이상이 되는 최초의 틱 오프셋".
 * 예) 60Hz 에서 650ms → 39틱: start 틱 기준 0..38 틱 동안 활성, 39번째 틱에 종료.
 */
export function msToTicksCeil(ms: number, tickHz: number): number {
  if (ms <= 0) return 0;
  return Math.ceil((ms * tickHz) / 1000);
}

/** [startTick, startTick + durationMs) 구간 안에 nowTick 이 있는가 */
export function isWithin(nowTick: number, startTick: number, durationMs: number, tickHz: number): boolean {
  const el = elapsedMs(nowTick, startTick, tickHz);
  return el >= 0 && el < durationMs;
}

/** startTick 기준 offsetMs 에 도달(이상)했는가 */
export function hasReached(nowTick: number, startTick: number, offsetMs: number, tickHz: number): boolean {
  return elapsedMs(nowTick, startTick, tickHz) >= offsetMs;
}

/** 1틱의 길이(초) */
export function tickSeconds(tickHz: number): number {
  return 1 / tickHz;
}
