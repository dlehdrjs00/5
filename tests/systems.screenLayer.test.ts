/**
 * 화면 좌표 레이어의 순수 부분(src/ui/ScreenLayer.ts) — 안전 영역 길이 해석, 측정값 정리·비교.
 */
import { describe, expect, it } from 'vitest';
import {
  insetsFromPadding,
  makeViewportMetrics,
  parseCssPx,
  roundMetric,
  sameViewportMetrics,
} from '../src/ui/ScreenLayer';

describe('parseCssPx', () => {
  it('px 계산값을 숫자로 읽는다', () => {
    expect(parseCssPx('44px')).toBe(44);
    expect(parseCssPx('21.5px')).toBe(21.5);
    expect(parseCssPx('0px')).toBe(0);
  });

  it('비어 있거나 해석할 수 없거나 음수면 0', () => {
    expect(parseCssPx('')).toBe(0);
    expect(parseCssPx('auto')).toBe(0);
    expect(parseCssPx('-3px')).toBe(0);
    expect(parseCssPx(null)).toBe(0);
    expect(parseCssPx(undefined)).toBe(0);
  });
});

describe('roundMetric', () => {
  it('0.01 px 단위로 맞추고 비정상 값은 0', () => {
    expect(roundMetric(693.3333)).toBe(693.33);
    expect(roundMetric(Number.NaN)).toBe(0);
    expect(roundMetric(Number.POSITIVE_INFINITY)).toBe(0);
    expect(roundMetric(-1)).toBe(0);
  });
});

describe('insetsFromPadding', () => {
  it('측정용 요소의 계산된 padding 네 값을 안전 영역으로 바꾼다 (비대칭 노치·하단 바)', () => {
    expect(insetsFromPadding({ paddingTop: '0px', paddingRight: '0px', paddingBottom: '21px', paddingLeft: '44px' })).toEqual({
      top: 0,
      right: 0,
      bottom: 21,
      left: 44,
    });
  });

  it('변수가 정의되지 않아 padding 이 비면 0', () => {
    expect(insetsFromPadding({ paddingTop: '', paddingRight: '', paddingBottom: '', paddingLeft: '' })).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
  });
});

describe('makeViewportMetrics / sameViewportMetrics', () => {
  it('같은 값은 같다고, 한 변이라도 다르면 다르다고 본다', () => {
    const a = makeViewportMetrics(844, 390, { top: 0, right: 0, bottom: 21, left: 44 });
    const b = makeViewportMetrics(844.001, 390, { top: 0, right: 0, bottom: 21, left: 44 });
    expect(sameViewportMetrics(a, b)).toBe(true);
    expect(sameViewportMetrics(a, makeViewportMetrics(844, 390, { top: 0, right: 44, bottom: 21, left: 0 }))).toBe(false);
    expect(sameViewportMetrics(a, makeViewportMetrics(390, 844, { top: 0, right: 0, bottom: 21, left: 44 }))).toBe(false);
  });

  it('비정상 크기는 0 으로 정리한다', () => {
    expect(makeViewportMetrics(Number.NaN, -5, { top: Number.NaN, right: 0, bottom: 0, left: 0 })).toEqual({
      width: 0,
      height: 0,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
  });
});
