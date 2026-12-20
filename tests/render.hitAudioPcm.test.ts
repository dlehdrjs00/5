import type * as Phaser from 'phaser';
import { beforeAll, describe, expect, it } from 'vitest';
import data from '../src/data/sunshower_mvp.json';
import { HitAudio, type HitSound } from '../src/render/HitAudio';

const rate = 48_000;
const weapons = data.weapons.map(w => w.id);
const skills = data.characters.map(c => c.skill.id);
const ultimates = data.characters.map(c => c.ultimate.id);
const pcm = new Map<string, Float32Array>();
const mix = { curve: new Float32Array(0), connect() {}, disconnect() {} };

// 실제로 start()까지 도달한 버퍼를 읽는다. 재생 속도와 마스터 음량을 적용하기 전의 모노 PCM이다.
beforeAll(() => {
  const started: Float32Array[] = [];
  const context = Object.assign(new EventTarget(), {
    currentTime: 0, sampleRate: rate, state: 'running',
    createWaveShaper() { return mix; },
    createBuffer(_channels: number, length: number) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples, duration: length / rate };
    },
    createBufferSource() {
      return {
        buffer: null as AudioBuffer | null, playbackRate: { value: 1 },
        connect() {}, disconnect() {}, stop() {},
        start() { started.push(this.buffer!.getChannelData(0)); },
      };
    },
  });
  const audio = new HitAudio({ context, destination: {}, volume: 1 } as unknown as Phaser.Sound.BaseSoundManager);
  function record(kind: HitSound | 'dodge', id?: string) {
    context.currentTime += 1;
    audio.play(kind, id);
    expect(started, id ?? kind).toHaveLength(1);
    pcm.set(id ?? kind, started.pop()!);
  }
  try {
    for (const id of weapons) record('normal', id);
    for (const id of skills) record('skill', id);
    for (const id of ultimates) record('skill', id);
    record('skill', 'ultimate_ready');
    for (const kind of ['normal', 'skill', 'kill', 'hurt'] as const) record(kind);
    record('hurt', 'shield');
    record('dodge');
  } finally {
    audio.destroy();
  }
});

// 길이·게인이 다른 복사본도 잡도록 같은 비율로 나눈 8구간의 저·중·고역 에너지를 정규화한다.
// 500Hz와 2500Hz의 1차 저역 통과 필터 두 개로 대역별 변화를 근사한다.
function signature(samples: Float32Array, playbackRate = 1) {
  const effectiveRate = rate * playbackRate;
  const lowGain = 1 - Math.exp(-2 * Math.PI * 500 / effectiveRate);
  const midGain = 1 - Math.exp(-2 * Math.PI * 2500 / effectiveRate);
  const bins = new Float64Array(8 * 3);
  let low = 0, lowMid = 0;
  samples.forEach((x, i) => {
    low += lowGain * (x - low);
    lowMid += midGain * (x - lowMid);
    const j = Math.floor(8 * i / samples.length) * 3;
    bins[j] += low ** 2;
    bins[j + 1] += (lowMid - low) ** 2;
    bins[j + 2] += (x - lowMid) ** 2;
  });
  const energy = bins.reduce((sum, x) => sum + x, 0);
  return bins.map(x => x / energy);
}

function distance(a: Float64Array, b: Float64Array) {
  return a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / 2;
}

function rms(id: string) {
  const samples = pcm.get(id)!;
  return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
}

// Goertzel로 지정 구간의 DFT 성분만 계산한다. DC를 제외한 양의 주파수에는 대칭 성분도 더한다.
function bandPower(samples: Float32Array, firstBin: number, lastBin: number) {
  let power = 0;
  for (let k = firstBin; k <= lastBin; k++) {
    const coeff = 2 * Math.cos(2 * Math.PI * k / samples.length);
    let prev = 0, older = 0;
    for (const x of samples) {
      const next = x + coeff * prev - older;
      older = prev;
      prev = next;
    }
    power += (prev ** 2 + older ** 2 - coeff * prev * older) * (k === 0 ? 1 : 2);
  }
  return power / samples.length ** 2;
}

describe('타격음 합성 PCM', () => {
  it('모든 무기와 스킬, 궁극기·차임, 회피, 피격·방어막, 처치와 폴백은 서로 다른 버퍼를 재생한다', () => {
    expect(new Set(pcm.values()).size).toBe(weapons.length + skills.length + ultimates.length + 7);
  });

  it('음색별 피크·길이가 체급의 범위 안에 있고 네 음을 합친 출력에는 여유가 남는다', () => {
    const peaks: Record<string, readonly [number, number]> = {
      sunshower_parasol: [0.21, 0.23], willow_bow: [0.20, 0.22],
      petal_step: [0.24, 0.26], watercolor_garden: [0.23, 0.25],
      foxfire_bloom: [0.26, 0.2751], sunshower_downpour: [0.26, 0.2751], ultimate_ready: [0.10, 0.14],
      full_moon_jade: [0.26, 0.28], rain_chime: [0.26, 0.28],
      kill: [0.23, 0.25], hurt: [0.25, 0.27],
      dodge: [0.10, 0.13], normal: [0.18, 0.20], skill: [0.18, 0.20],
    };
    const durations: Record<string, readonly [number, number]> = {
      full_moon_jade: [200, 220], rain_chime: [210, 230],
      foxfire_bloom: [200, 240], sunshower_downpour: [210, 250],
    };
    const curve = mix.curve;
    expect(curve.length).toBeGreaterThan(1);
    expect(curve.every(y => Math.abs(y) < 1)).toBe(true);
    for (const [id, samples] of pcm) {
      const peak = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
      const [low, high] = peaks[id] ?? [0.15, 0.18];
      const [minMs, maxMs] = durations[id] ?? [55, 190];
      expect(rms(id), id).toBeGreaterThan(0.01);
      expect(peak, id).toBeGreaterThanOrEqual(low);
      expect(peak, id).toBeLessThanOrEqual(high);
      // Web Audio의 입력 절댓값이 1을 넘으면 곡선의 끝값을 사용한다.
      const index = Math.round((Math.min(1, peak * 4) + 1) * (curve.length - 1) / 2);
      expect(curve[index], id).toBeLessThan(0.93);
      expect(samples[0] === 0 && samples.at(-1) === 0, id).toBe(true);
      expect(samples.length * 1000 / rate, id).toBeGreaterThanOrEqual(minMs);
      expect(samples.length * 1000 / rate, id).toBeLessThanOrEqual(maxMs);
    }
  });

  it('궁극기 2종과 옥고리·풍경의 피크가 겹쳐도 마스터 출력과 대체 게인은 1 미만이다', () => {
    const voices = [...ultimates, 'full_moon_jade', 'rain_chime'].map(id => pcm.get(id)!);
    expect(voices).toHaveLength(4);
    for (const sign of [-1, 1]) {
      const sum = voices.reduce((s, v) => s + v.reduce((max, x) => Math.max(max, x * sign), 0), 0);
      expect(sum).toBeGreaterThan(1);
      expect(sum * 0.8).toBeLessThan(1);
      const peak = sign < 0 ? -mix.curve[0] : mix.curve.at(-1)!;
      expect(peak).toBeGreaterThan(0.9);
      expect(peak).toBeLessThan(1);
    }
  });

  it('개화의 단단한 저음과 폭우의 높은 물방울 공명을 일반 스킬보다 두껍게 유지한다', () => {
    expect(rms('foxfire_bloom')).toBeGreaterThan(1.3 * rms('petal_step'));
    expect(rms('sunshower_downpour')).toBeGreaterThan(1.1 * rms('watercolor_garden'));
    expect(rms('ultimate_ready')).toBeLessThan(0.5 * rms('petal_step'));
    const bloom = pcm.get('foxfire_bloom')!;
    const rain = pcm.get('sunshower_downpour')!;
    expect(bandPower(bloom, 0, Math.floor(bloom.length * 500 / rate))).toBeGreaterThan(0.9 * rms('foxfire_bloom') ** 2);
    expect(bandPower(rain, 0, Math.floor(rain.length * 500 / rate))).toBeLessThan(0.8 * rms('sunshower_downpour') ** 2);
  });

  it('15~45ms 타격 바디는 저중역과 배음이 모두 커지고 전체 RMS도 경량급과 구분된다', () => {
    // c644643의 48kHz 원음에서 같은 구간을 측정한 두 대역의 RMS.
    const baseline: Record<string, [number, number]> = {
      sunshower_parasol: [0.0361, 0.0231], willow_bow: [0.0300, 0.0065],
      petal_step: [0.0529, 0.0100], watercolor_garden: [0.0617, 0.0375],
      full_moon_jade: [0.0675, 0.0272], rain_chime: [0.0719, 0.0154],
      kill: [0.0656, 0.0210], hurt: [0.0767, 0.0138],
    };
    const light = Math.max(...['crescent_hairpin', 'crystal_brush', 'paper_swallow', 'lotus_fans', 'shield'].map(rms));
    for (const [id, [body, upper]] of Object.entries(baseline)) {
      const sustain = pcm.get(id)!.subarray(rate * 0.015, rate * 0.045);
      // 30ms 창에서 3~9번은 100~300Hz, 10~25번은 약 333~833Hz다.
      expect(Math.sqrt(bandPower(sustain, 3, 9)), id).toBeGreaterThan(body * 1.5);
      expect(Math.sqrt(bandPower(sustain, 10, 25)), id).toBeGreaterThan(upper * 1.4);
      expect(rms(id), id).toBeGreaterThan(light * 1.25);
    }
    for (const id of ['full_moon_jade', 'rain_chime']) expect(rms(id), id).toBeGreaterThan(light * 2);
  });

  it('종이제비 부적의 5kHz 이상 전력은 48kHz에서 18% 미만이다', () => {
    const paper = pcm.get('paper_swallow')!;
    const power = paper.reduce((sum, x) => sum + x * x, 0) / paper.length;
    const below = bandPower(paper, 0, Math.ceil(5000 * paper.length / rate) - 1);
    expect(1 - below / power).toBeGreaterThan(0);
    expect(1 - below / power).toBeLessThan(0.18);
  });

  it('무기·스킬·궁극기·차임·회피의 모든 쌍은 감쇠와 대역별 에너지 분포가 구분된다', () => {
    const ids = [...weapons, ...skills, ...ultimates, 'ultimate_ready', 'dodge'];
    const shapes = ids.map(id => signature(pcm.get(id)!));
    for (let i = 0; i < ids.length; i++) {
      // 같은 버퍼의 재생 속도만 ±6% 바꾼 대조군은 다른 음색으로 판정되지 않아야 한다.
      for (const speed of [0.94, 1.06]) {
        expect(distance(shapes[i], signature(pcm.get(ids[i])!, speed)), ids[i]).toBeLessThan(0.04);
      }
      for (let j = 0; j < i; j++) {
        expect(distance(shapes[i], shapes[j]), ids[i] + ' / ' + ids[j]).toBeGreaterThan(0.08);
      }
    }
  });
});
