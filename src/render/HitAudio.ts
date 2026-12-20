import type * as Phaser from 'phaser';
import type { RunSimView, SimEvent } from '../sim/simTypes';
import type { HitEvent } from './HitFeel';

export type HitSound = 'normal' | 'skill' | 'kill' | 'hurt';

type Tone = readonly [fromHz: number, toHz: number, glideMs: number, decayMs: number,
  level: number, delayMs?: number, vibratoHz?: number, depthHz?: number];
type Noise = readonly [mode: 'hp' | 'bp' | 'lp', fromHz: number, toHz: number, sweepMs: number,
  decayMs: number, level: number, delayMs?: number];
type Punch = readonly [fromHz: number, toHz: number, glideMs: number, sustainMs: number,
  decayMs: number, level: number, delayMs?: number];
interface Timbre {
  peak: number;
  punch?: Punch;
  ms: number;
  gap: number;
  tones: readonly Tone[];
  noise: readonly Noise[];
}

// 실제 무기·스킬 ID를 버퍼 키로 사용한다. 한 레시피의 여러 타점도 재생 노드는 하나다.
const TIMBRE = {
  // 우산살이 펼쳐지는 마찰과 대나무 손잡이의 단단한 소리
  sunshower_parasol: {
    ms: 108, gap: 50, peak: 0.22,
    punch: [320, 140, 16, 16, 17, 1.03],
    tones: [[740, 408, 24, 26, 0.49], [2100, 920, 12, 14, 0.21]],
    noise: [['hp', 3400, 1250, 32, 11, 0.38], ['bp', 1220, 470, 36, 20, 0.53, 8]],
  },
  // 빠른 베기 뒤 얇은 금속성 비정수 배음
  crescent_hairpin: {
    ms: 74, gap: 44, peak: 0.165,
    tones: [[530, 236, 6, 11, 0.66], [2950, 1720, 8, 22, 0.52], [3850, 2770, 7, 15, 0.25]],
    noise: [['hp', 2300, 4900, 14, 6, 0.65]],
  },
  // 한 번 교차할 때 31ms 간격으로 두 번 접히는 부채
  lotus_fans: {
    ms: 125, gap: 52, peak: 0.178,
    tones: [[485, 193, 9, 15, 0.71], [710, 312, 10, 21, 0.81, 31], [1670, 660, 24, 19, 0.32, 31]],
    noise: [['bp', 1020, 3750, 22, 13, 1.16], ['bp', 3760, 870, 33, 19, 1.17, 31]],
  },
  // 묵직한 옥의 저음과 회전하며 맥놀이를 만드는 두 공명
  full_moon_jade: {
    ms: 214, gap: 60, peak: 0.275,
    punch: [220, 68, 35, 45, 46, 1.42],
    tones: [[895, 792, 20, 83, 0.48, 5], [909, 804, 20, 78, 0.44, 5]],
    noise: [['lp', 1450, 360, 36, 20, 1.85]],
  },
  // 짧게 솟는 먹방울. 다음 발에 긴 꼬리가 남지 않는다.
  crystal_brush: {
    ms: 63, gap: 42, peak: 0.172,
    tones: [[395, 1100, 10, 15, 0.86], [1170, 2210, 7, 10, 0.32, 4], [335, 154, 4, 10, 0.43]],
    noise: [['bp', 2650, 920, 15, 7, 0.74]],
  },
  // 화살촉과 관통 후 남는 변조된 활시위
  willow_bow: {
    ms: 103, gap: 50, peak: 0.21,
    punch: [380, 160, 8, 15, 16, 0.86],
    tones: [[1490, 936, 8, 34, 0.79, 0, 86, 96], [2310, 1880, 16, 13, 0.26]],
    noise: [['bp', 3140, 740, 17, 8, 1.38]],
  },
  // 마른 종이가 세 번 스치는 파열음
  paper_swallow: {
    ms: 72, gap: 45, peak: 0.17,
    tones: [[810, 326, 5, 12, 0.57], [1210, 485, 6, 10, 0.38, 20]],
    noise: [['bp', 1400, 3000, 9, 6, 1.07], ['bp', 2750, 1690, 8, 6, 0.94, 16],
      ['bp', 4100, 1770, 12, 8, 1.1, 34]],
  },
  // 유리의 높은 부분음과 뒤이어 퍼지는 폭발
  rain_chime: {
    ms: 224, gap: 60, peak: 0.27,
    punch: [210, 60, 31, 38, 48, 1.25, 12],
    tones: [[1560, 1490, 18, 64, 0.52],
      [2480, 2420, 12, 46, 0.34, 7], [3400, 3310, 21, 29, 0.14, 18]],
    noise: [['lp', 2450, 360, 72, 56, 2.6, 12]],
  },
  // 여우불 꽃베기. 무거운 중심 타격을 두고 칼날을 따라 바람이 넓게 퍼진 뒤 불씨가 두 번 튄다.
  petal_step: {
    ms: 174, gap: 55, peak: 0.25,
    punch: [340, 95, 21, 30, 32, 1.2, 2],
    tones: [[1250, 430, 28, 33, 0.54], [730, 1840, 27, 34, 0.34, 27]],
    noise: [['bp', 3390, 690, 64, 31, 1.16], ['bp', 1120, 3700, 41, 29, 0.85, 20],
      ['hp', 2550, 4800, 7, 3, 0.51, 58], ['bp', 2970, 1530, 9, 6, 1.12, 86]],
  },
  // 공용 회피는 충격음 없이 가볍게 스쳐 가는 바람. 타격음과 같은 믹서·음성 상한을 공유한다.
  dodge: {
    ms: 136, gap: 80, peak: 0.115,
    tones: [[310, 670, 25, 21, 0.11]],
    noise: [['bp', 620, 2040, 43, 43, 1], ['bp', 2270, 610, 63, 35, 0.64, 33]],
  },
  // 연하 파문. 낮은 파동 위에 두 번 맺히는 물방울
  watercolor_garden: {
    ms: 190, gap: 56, peak: 0.24,
    punch: [260, 90, 37, 40, 45, 1.08],
    tones: [[480, 1040, 22, 40, 0.73, 7],
      [890, 1840, 16, 33, 0.62, 54], [1860, 1380, 34, 39, 0.2, 69]],
    noise: [['bp', 640, 2780, 43, 28, 0.94], ['bp', 2700, 760, 51, 27, 0.86, 46]],
  },
  // 여우불 개화. 천천히 떨어지는 저음 위로 불씨가 세 번 터진다.
  foxfire_bloom: {
    ms: 228, gap: 140, peak: 0.275,
    punch: [275, 73, 43, 65, 67, 1.62],
    tones: [[535, 178, 37, 74, 0.55], [282, 146, 70, 90, 0.65, 36],
      [1710, 630, 18, 20, 0.48, 19], [2280, 820, 19, 17, 0.31, 114]],
    noise: [['lp', 1970, 440, 75, 47, 1.68], ['hp', 2250, 3510, 13, 7, 0.77, 20],
      ['bp', 3820, 1430, 18, 9, 1.6, 65], ['hp', 2900, 4250, 14, 8, 0.58, 115]],
  },
  // 폭우. 퍼져 나가는 수면의 울림과 시간차를 두고 위로 튀는 빗방울.
  sunshower_downpour: {
    ms: 246, gap: 170, peak: 0.272,
    punch: [214, 82, 58, 39, 81, 1.17, 13],
    tones: [[374, 262, 62, 86, 0.41, 9, 6, 18], [610, 1250, 11, 37, 0.89],
      [940, 1880, 17, 42, 0.73, 48], [1250, 2510, 12, 44, 0.74, 96],
      [794, 1570, 25, 35, 0.68, 153]],
    noise: [['bp', 2650, 680, 89, 55, 1.16], ['bp', 1280, 3950, 110, 68, 0.82, 63]],
  },
  // 충전 완료 시점에 한 번만 내는 짧은 두 음. 저역과 노이즈를 비워 타격음과 구별한다.
  ultimate_ready: {
    ms: 175, gap: 175, peak: 0.128,
    tones: [[1175, 1175, 1, 37, 0.76], [2350, 2350, 1, 20, 0.14],
      [1760, 1760, 1, 48, 0.85, 49], [3520, 3520, 1, 19, 0.12, 49]],
    noise: [],
  },
  // 미식별 폴백과 피니시, 피격
  normal: {
    ms: 90, gap: 50, peak: 0.19,
    tones: [[310, 115, 18, 22, 1], [1040, 620, 22, 23, 0.4]],
    noise: [['bp', 2350, 950, 25, 8, 0.88]],
  },
  skill: {
    ms: 150, gap: 50, peak: 0.19,
    tones: [[380, 125, 18, 36, 1], [1560, 1980, 56, 33, 0.44]],
    noise: [['bp', 1750, 3400, 24, 12, 0.91]],
  },
  kill: {
    ms: 180, gap: 56, peak: 0.24,
    punch: [240, 65, 24, 31, 36, 1.2, 11],
    tones: [[880, 305, 9, 17, 0.83, 12], [435, 585, 20, 28, 0.43, 37]],
    noise: [['lp', 1850, 380, 42, 15, 1.24, 11]],
  },
  hurt: {
    ms: 178, gap: 55, peak: 0.26,
    punch: [230, 72, 26, 34, 38, 1.12],
    tones: [[302, 148, 33, 48, 0.55], [340, 162, 18, 32, 0.78, 56]],
    noise: [['lp', 1110, 248, 60, 27, 2.1]],
  },
  shield: {
    ms: 143, gap: 55, peak: 0.175,
    tones: [[196, 62, 18, 39, 0.94], [302, 148, 33, 42, 0.51],
      [2070, 2025, 14, 36, 0.45], [3220, 2995, 19, 21, 0.24, 9]],
    noise: [['bp', 3740, 1350, 21, 10, 0.86]],
  },
} as const satisfies Record<string, Timbre>;

type Profile = keyof typeof TIMBRE;
const PROFILES = Object.keys(TIMBRE) as Profile[];
const MAX_VOICES = 4;

/** 기음의 위상을 따라가는 2·3차 배음으로 작은 스피커에서도 저역의 타격감을 보강한다. */
function addPunch(out: Float32Array, rate: number,
  [from, to, glide, sustain, decay, level, delay = 0]: Punch): void {
  const step = 2 * Math.PI / rate;
  const drop = Math.exp(-1000 / (rate * glide));
  const fall = Math.exp(-1000 / (rate * decay));
  const start = Math.round(delay * rate / 1000);
  const release = start + Math.round(sustain * rate / 1000);
  let phase = 0, sweep = from - to, gain = level;
  for (let i = start; i < out.length; i++) {
    const body = Math.tanh(1.45 * Math.sin(phase));
    out[i] += gain * (body + 0.32 * Math.sin(2 * phase) + 0.16 * Math.sin(3 * phase));
    phase += (to + sweep) * step;
    sweep *= drop;
    if (i >= release) gain *= fall;
  }
}

function addTone(out: Float32Array, rate: number,
  [from, to, glide, decay, level, delay = 0, vibrato = 0, depth = 0]: Tone): void {
  const step = Math.PI * 2 / rate;
  const drop = Math.exp(-1000 / (rate * glide));
  const fall = Math.exp(-1000 / (rate * decay));
  let phase = 0, sweep = from - to, gain = level;
  const start = Math.round(delay * rate / 1000);
  for (let i = start; i < out.length; i++) {
    const modulation = depth ? depth * Math.sin((i - start) * step * vibrato) : 0;
    out[i] += gain * Math.sin(phase);
    phase += (to + sweep + modulation) * step;
    sweep *= drop;
    gain *= fall;
  }
}

/** 2극 상태변수 필터. 매 음색의 난수열은 고정해 PCM을 재현하고 게임 RNG와 분리한다. */
function addNoise(out: Float32Array, rate: number, seed: number,
  [mode, from, to, sweep, decay, level, delay = 0]: Noise): void {
  const start = Math.round(delay * rate / 1000);
  const step = 1000 / rate;
  const fall = Math.exp(-step / decay);
  let gain = level, low = 0, band = 0, f = 0;
  const damping = mode === 'bp' ? 0.65 : 1;
  for (let i = start; i < out.length && gain > 0.0001; i++) {
    const ms = (i - start) * step;
    if ((i - start) % 8 === 0) {
      const hz = from + (to - from) * Math.min(1, ms / sweep);
      f = 2 * Math.sin(Math.PI * Math.min(0.15, hz / rate));
    }
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    low += f * band;
    const high = seed / 0x80000000 - 1 - low - damping * band;
    band += f * high;
    const filtered = mode === 'hp' ? high : mode === 'lp' ? low : band;
    out[i] += filtered * gain * Math.min(1, ms / 0.65);
    gain *= fall;
  }
}

function synthesize(context: AudioContext, id: Profile): AudioBuffer {
  const recipe: Timbre = TIMBRE[id];
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.round(rate * recipe.ms / 1000), rate);
  const out = buffer.getChannelData(0);
  if (recipe.punch) addPunch(out, rate, recipe.punch);
  for (const tone of recipe.tones) addTone(out, rate, tone);
  recipe.noise.forEach((noise, i) => addNoise(out, rate, 127 + 997 * i, noise));
  // 짧은 페이드와 완만한 포화로 어택의 뾰족한 피크를 눌러 음량 차를 줄인다.
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const fade = Math.min(1, i * 1000 / rate, (out.length - 1 - i) * 1000 / (rate * 6));
    out[i] = Math.tanh(out[i] * 0.92) * fade;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const gain = peak > 0 ? recipe.peak / peak : 0;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return buffer;
}

type Shot = { id: string; hits: readonly number[]; seen: number };

/** 무기 교체·MP 소진 뒤에도 실제 타격을 만든 공격을 찾는다. 렌더러의 이벤트 틱마다 한 번 호출한다. */
export class HitSourceTracker {
  private readonly shots: Shot[] = [];
  private swingId: string | undefined;

  reset(): void {
    this.shots.length = 0;
    this.swingId = undefined;
  }

  resolve(events: readonly SimEvent[], view: RunSimView, focus: HitEvent | null): string | undefined {
    const attack = events.find(e => e.type === 'basicAttack');
    const p = view.player;
    let id: string | undefined;
    if (focus?.type === 'playerDamaged') {
      id = focus.shieldLost > 0 && focus.hpLost === 0 ? 'shield' : 'hurt';
    } else if (focus?.type === 'enemyDamaged') {
      switch (focus.source) {
        case 'slash': id = 'petal_step'; break;
        case 'pulse': id = 'watercolor_garden'; break;
        // 방을 끝낸 파동은 POST 이후 활성 영역이 없으므로 그 틱의 이벤트를 우선한다.
        case 'ultimate':
          id = events.find(e => e.type === 'ultimatePulse')?.ultimateId ?? p.ultimate?.id ?? 'skill';
          break;
        case 'impact': id = events.find(e => e.type === 'impact')?.weaponId; break;
        case 'swing':
          id = p.swing?.weaponId ?? (attack?.category === 'melee' ? attack.weaponId : this.swingId);
          break;
        case 'projectile': {
          // 첫 피해와 같은 틱의 막타가 다른 탄이라면 삽입 순서상 해당 번째 탄을 고른다.
          let earlier = 0;
          for (const e of events) {
            if (e === focus) break;
            if (e.type === 'enemyDamaged' && e.source === 'projectile' && e.uid === focus.uid) earlier++;
          }
          for (const shot of this.shots) {
            if (shot.hits.includes(focus.uid, shot.seen) && earlier-- === 0) {
              id = shot.id;
              break;
            }
          }
          // 발사와 소멸이 한 틱에 끝나는 근거리 탄은 basicAttack에 실제 사용 ID가 남아 있다.
          if (!id && attack?.category === 'ranged') id = attack.weaponId;
          if (!id) id = view.projectiles.find(pr => pr.owner === 'player' && pr.hitUids.includes(focus.uid)
            && !this.shots.some(shot => shot.hits === pr.hitUids))?.sourceId;
          break;
        }
      }
      if (!id && focus.source !== 'debug') {
        const equipped = p.lootWeaponId ?? p.starterWeaponId;
        const category = focus.source === 'swing' ? 'melee' : 'ranged';
        if (view.data.weapons.some(w => w.id === equipped && w.category === category)) id = equipped;
      }
    }

    // POST에서 소멸한 탄도 직전 hitUids 배열에 이번 명중이 추가된다. 그 이후에는 참조를 버린다.
    this.swingId = p.swing?.weaponId;
    this.shots.length = 0;
    for (const pr of view.projectiles) {
      if (pr.owner === 'player' && !pr.impactReplacesDirect) {
        this.shots.push({ id: pr.sourceId, hits: pr.hitUids, seen: pr.hitUids.length });
      }
    }
    return id;
  }
}

type AudioManager = Phaser.Sound.BaseSoundManager & { context?: AudioContext; destination?: AudioNode };

// 4음의 피크 합은 1을 넘을 수 있다. 개별 버퍼 대신 Phaser 마스터 직전의 타격음 합만 제한한다.
// 0.75까지는 선형이다. Web Audio는 곡선의 입력 범위를 벗어나면 양 끝값을 유지한다.
const MIX_CURVE = Float32Array.from({ length: 2049 }, (_, i) => {
  const x = i / 1024 - 1;
  const over = Math.abs(x) - 0.75;
  return over <= 0 ? x : Math.sign(x) * (0.75 + 0.2 * Math.tanh(over / 0.2));
});

function createMix(context: AudioContext): WaveShaperNode | GainNode {
  try {
    const limiter = context.createWaveShaper();
    limiter.curve = MIX_CURVE;
    return limiter;
  } catch {
    // 파형 변환 미지원 시에도 최대 0.275 × 4음 × 0.8 = 0.88로 여유를 둔다.
    const fallback = context.createGain();
    fallback.gain.value = 0.8;
    return fallback;
  }
}

/** 버퍼는 컨텍스트당 한 번 준비한다. 기존 Phaser의 잠금 해제와 마스터 출력 경로를 그대로 사용한다. */
export class HitAudio {
  private readonly buffers = new Map<Profile, AudioBuffer>();
  private readonly lastAt = new Map<Profile, number>();
  private readonly voices = new Set<AudioBufferSourceNode>();
  private context: AudioContext | null = null;
  private mix: AudioNode | null = null;
  private destroyed = false;

  constructor(private readonly sound: AudioManager) {
    this.prepare();
  }

  private readonly onStateChange = (): void => {
    if (this.context?.state !== 'running') this.stop();
  };

  private prepare(): void {
    try {
      const context = this.sound?.context ?? null;
      if (context === this.context) return;
      this.detach();
      if (!context || context.state === 'closed' || !context.createBuffer || !this.sound.destination) return;
      this.context = context;
      this.mix = createMix(context);
      this.mix.connect(this.sound.destination);
      for (const id of PROFILES) this.buffers.set(id, synthesize(context, id));
      context.addEventListener?.('statechange', this.onStateChange);
    } catch {
      // 할당을 거부한 환경에서는 같은 컨텍스트에 매 타격마다 재시도하지 않는다.
      this.disconnectMix();
      this.buffers.clear();
    }
  }

  play(kind: HitSound | 'dodge', profileId?: string): void {
    if (this.destroyed || (typeof document !== 'undefined' && document.hidden)) return;
    const manager = this.sound;
    if (manager?.context !== this.context) this.prepare();
    const context = this.context;
    if (!context || context.state !== 'running' || !manager.destination || !this.mix ||
        manager.locked || manager.mute || manager.volume === 0 ||
        (manager.pauseOnBlur && manager.gameLostFocus)) return;

    const id = profileId && Object.hasOwn(TIMBRE, profileId) ? profileId as Profile : kind;
    this.playVoice(context, this.mix, id);
    // 막타의 무기·스킬 소리를 먼저 두고 낮은 팝을 겹친다. 디버그 처치는 팝만 한 번 울린다.
    if (kind === 'kill' && id !== 'kill') this.playVoice(context, this.mix, 'kill');
  }

  private playVoice(context: AudioContext, destination: AudioNode, id: Profile): void {
    const buffer = this.buffers.get(id);
    const now = context.currentTime;
    if (!buffer || now < (this.lastAt.get(id) ?? -Infinity) + TIMBRE[id].gap / 1000) return;
    let source: AudioBufferSourceNode | undefined;
    try {
      if (this.voices.size >= MAX_VOICES) {
        const oldest = this.voices.values().next().value;
        if (oldest) this.release(oldest, true);
      }
      const voice = context.createBufferSource();
      source = voice;
      voice.buffer = buffer;
      voice.playbackRate.value = 0.94 + Math.random() * 0.12;
      voice.connect(destination);
      voice.onended = () => this.release(voice, false);
      this.voices.add(voice);
      voice.start();
      this.lastAt.set(id, now);
    } catch {
      if (source) this.release(source, true);
    }
  }

  private release(voice: AudioBufferSourceNode, interrupt: boolean): void {
    this.voices.delete(voice);
    voice.onended = null;
    if (interrupt) {
      try { voice.stop(); } catch { /* 이미 끝났거나 시작하지 못한 소리 */ }
    }
    try { voice.disconnect(); } catch { /* 이미 폐기된 컨텍스트 */ }
  }

  stop(): void {
    for (const voice of this.voices) this.release(voice, true);
    this.lastAt.clear();
  }

  private disconnectMix(): void {
    try { this.mix?.disconnect(); } catch { /* 이미 폐기된 컨텍스트 */ }
    this.mix = null;
  }

  private detach(): void {
    this.stop();
    this.disconnectMix();
    try { this.context?.removeEventListener?.('statechange', this.onStateChange); } catch { /* 이미 닫힌 컨텍스트 */ }
    this.context = null;
    this.buffers.clear();
  }

  destroy(): void {
    this.destroyed = true;
    this.detach();
  }
}
