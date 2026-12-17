import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import {
  angleDiffDeg,
  circleIntersectsSector,
  clampCircleToRoom,
  edgeDistance,
  normalizeDeg,
  pointSegmentDistance,
  segmentCircleFirstContact,
} from '../src/sim/geometry';
import { elapsedMs, hasReached, isWithin, msToTicksCeil } from '../src/sim/time';
import { Rng } from '../src/core/Rng';
import { computeLayout } from '../src/config/layout';

const data = raw as unknown as GameData;
const HZ = data.meta.rules.tickHz;

describe('time (startInclusiveEndExclusive)', () => {
  it('ms → 틱 변환은 데이터의 모든 시간값에서 정확하다', () => {
    expect(msToTicksCeil(650, HZ)).toBe(39);
    expect(msToTicksCeil(3000, HZ)).toBe(180);
    expect(msToTicksCeil(500, HZ)).toBe(30);
    expect(msToTicksCeil(200, HZ)).toBe(12);
    expect(msToTicksCeil(0, HZ)).toBe(0);
  });
  it('구간 [start, start+d) 경계', () => {
    expect(isWithin(38, 0, 650, HZ)).toBe(true);
    expect(isWithin(39, 0, 650, HZ)).toBe(false);
    expect(hasReached(179, 0, 3000, HZ)).toBe(false);
    expect(hasReached(180, 0, 3000, HZ)).toBe(true);
    expect(elapsedMs(30, 0, HZ)).toBe(500);
  });
});

describe('geometry', () => {
  it('각도 정규화', () => {
    expect(normalizeDeg(190)).toBe(-170);
    expect(normalizeDeg(-180)).toBe(180);
    expect(angleDiffDeg(170, -170)).toBe(20);
  });
  it('edgeDistance 는 대상 반지름을 빼고 최소 0', () => {
    expect(edgeDistance(0, 0, 30, 0, 12, 0)).toBe(18);
    expect(edgeDistance(0, 0, 5, 0, 12, 0)).toBe(0);
  });
  it('원-부채꼴 겹침', () => {
    // 정면, 사거리 안
    expect(circleIntersectsSector(50, 0, 10, 0, 0, 52, 0, 120)).toBe(true);
    // 정면, 사거리+반지름 경계 정확히
    expect(circleIntersectsSector(62, 0, 10, 0, 0, 52, 0, 120)).toBe(true);
    expect(circleIntersectsSector(62.5, 0, 10, 0, 0, 52, 0, 120)).toBe(false);
    // 뒤쪽은 360° 가 아니면 불가
    expect(circleIntersectsSector(-30, 0, 5, 0, 0, 52, 0, 120)).toBe(false);
    expect(circleIntersectsSector(-30, 0, 5, 0, 0, 64, 0, 360)).toBe(true);
    // 각도 범위 밖이지만 원이 경계 선분에 걸침 (60° 경계, 중심은 75°)
    const r = 40;
    const cx = Math.cos((75 * Math.PI) / 180) * r;
    const cy = Math.sin((75 * Math.PI) / 180) * r;
    expect(circleIntersectsSector(cx, cy, 12, 0, 0, 52, 0, 120)).toBe(true);
    expect(circleIntersectsSector(cx, cy, 5, 0, 0, 52, 0, 120)).toBe(false);
  });
  it('선분-원 첫 접촉', () => {
    expect(segmentCircleFirstContact(0, 0, 10, 0, 20, 0, 12)).toBeCloseTo(0.8);
    expect(segmentCircleFirstContact(0, 0, 5, 0, 20, 0, 12)).toBeNull();
    expect(segmentCircleFirstContact(19, 0, 30, 0, 20, 0, 3)).toBe(0);
    expect(pointSegmentDistance(5, 5, 0, 0, 10, 0)).toBe(5);
  });
  it('방 경계 클램프(keepBodyInside)', () => {
    const c = clampCircleToRoom(-5, 300, 8, 480, 288);
    expect(c).toEqual({ x: 8, y: 280, clamped: true });
    expect(clampCircleToRoom(240, 144, 8, 480, 288).clamped).toBe(false);
  });
});

describe('Rng (mulberry32)', () => {
  it('같은 시드는 같은 수열', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 20; i++) expect(a.next()).toBe(b.next());
  });
  it('셔플은 원본을 보존하고 순열을 반환', () => {
    const src = [1, 2, 3, 4];
    const out = new Rng(7).shuffle(src);
    expect(src).toEqual([1, 2, 3, 4]);
    expect([...out].sort()).toEqual([1, 2, 3, 4]);
  });
  it('가중치 0 항목은 선택되지 않음', () => {
    const r = new Rng(3);
    for (let i = 0; i < 200; i++) expect(r.weightedIndex([0, 1, 0])).toBe(1);
  });
});

describe('layout', () => {
  it('방 480×288 → 캔버스 1280×720', () => {
    const l = computeLayout(data.meta.rules);
    expect([l.width, l.height]).toEqual([1280, 720]);
    expect(l.world).toMatchObject({ x: 160, y: 72, width: 960, height: 576, zoom: 2 });
  });
});
