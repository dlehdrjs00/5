import type * as Phaser from 'phaser';
import { beforeAll, describe, expect, it } from 'vitest';
import data from '../src/data/sunshower_mvp.json';
import { HitAudio, type HitSound } from '../src/render/HitAudio';

const rate = 48_000;
const weapons = data.weapons.map(w => w.id);
const skills = data.characters.map(c => c.skill.id);
const pcm = new Map<string, Float32Array>();

// 실제로 start()까지 도달한 버퍼를 읽는다. 재생 속도와 마스터 음량을 적용하기 전의 모노 PCM이다.
beforeAll(() => {
  const started: Float32Array[] = [];
  const context = Object.assign(new EventTarget(), {
    currentTime: 0, sampleRate: rate, state: 'running',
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
  function record(kind: HitSound, id?: string) {
    context.currentTime += 1;
    audio.play(kind, id);
    expect(started, id ?? kind).toHaveLength(1);
    pcm.set(id ?? kind, started.pop()!);
  }
  try {
    for (const id of weapons) record('normal', id);
    for (const id of skills) record('skill', id);
    for (const kind of ['normal', 'skill', 'kill', 'hurt'] as const) record(kind);
    record('hurt', 'shield');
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

describe('타격음 합성 PCM', () => {
  it('모든 무기와 스킬, 피격·방어막, 처치와 폴백은 서로 다른 버퍼를 재생한다', () => {
    expect(new Set(pcm.values()).size).toBe(weapons.length + skills.length + 5);
  });

  it('소리가 유효하고 네 음의 최대 진폭이 같은 순간에 더해져도 여유가 남는다', () => {
    for (const [id, samples] of pcm) {
      const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      const peak = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
      expect(rms, id).toBeGreaterThan(0.01);
      expect(peak * 4, id).toBeLessThanOrEqual(0.84);
      expect(samples[0] === 0 && samples.at(-1) === 0, id).toBe(true);
      expect(samples.length * 1000 / rate, id).toBeGreaterThanOrEqual(55);
      expect(samples.length * 1000 / rate, id).toBeLessThanOrEqual(190);
    }
  });

  it('무기 및 스킬의 모든 쌍은 감쇠와 대역별 에너지 분포가 구분된다', () => {
    const ids = [...weapons, ...skills];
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
