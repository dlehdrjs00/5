/**
 * 결정론적 시드 RNG (mulberry32).
 * 시뮬레이션·던전 생성·루팅 추첨은 반드시 이 클래스를 사용한다 (Math.random 금지).
 * 같은 시드 + 같은 호출 순서 → 같은 결과.
 */
export class Rng {
  private s: number;

  constructor(seed: number) {
    this.s = seed >>> 0;
  }

  /** 현재 내부 상태 (디버그/재현용) */
  get state(): number {
    return this.s;
  }

  /** [0, 1) 균등 난수 */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** [0, maxExclusive) 정수 */
  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  /** 확률 p 로 true. 결정론을 위해 p 와 무관하게 항상 난수 1개를 소비한다 */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** 가중치 배열에서 인덱스 추첨. 가중치 합이 0 이하면 0 */
  weightedIndex(weights: readonly number[]): number {
    let total = 0;
    for (const w of weights) total += Math.max(0, w);
    if (total <= 0) return 0;
    const r = this.next() * total;
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      acc += Math.max(0, weights[i] ?? 0);
      if (r < acc) return i;
    }
    return weights.length - 1;
  }

  /** 항목 배열에서 가중치 추첨 */
  pickWeighted<T>(items: readonly T[], weightOf: (item: T) => number): T {
    if (items.length === 0) throw new Error('Rng.pickWeighted: empty items');
    const idx = this.weightedIndex(items.map(weightOf));
    return items[idx] as T;
  }

  /** Fisher–Yates 셔플 (원본을 변경하지 않고 사본 반환) */
  shuffle<T>(items: readonly T[]): T[] {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = a[i] as T;
      a[i] = a[j] as T;
      a[j] = tmp;
    }
    return a;
  }
}

/** 시뮬레이션 외부(씬/세션)에서 런 시드를 만들 때 사용 */
export function makeRandomSeed(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] ?? 1;
  }
  return (Date.now() ^ 0x9e3779b9) >>> 0;
}
