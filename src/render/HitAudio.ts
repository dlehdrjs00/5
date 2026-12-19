import type * as Phaser from 'phaser';
import type { RunSimView, SimEvent } from '../sim/simTypes';
import type { HitEvent } from './HitFeel';

export type HitSound = 'normal' | 'skill' | 'kill' | 'hurt';

type Tone = readonly [fromHz: number, toHz: number, glideMs: number, decayMs: number,
  level: number, delayMs?: number, vibratoHz?: number, depthHz?: number];
type Noise = readonly [mode: 'hp' | 'bp' | 'lp', fromHz: number, toHz: number, sweepMs: number,
  decayMs: number, level: number, delayMs?: number];
interface Timbre {
  ms: number;
  gap: number;
  tones: readonly Tone[];
  noise: readonly Noise[];
}

// 실제 무기·스킬 ID를 버퍼 키로 사용한다. 한 레시피의 여러 타점도 재생 노드는 하나다.
const TIMBRE = {
  // 우산살이 펼쳐지는 마찰과 대나무 손잡이의 단단한 소리
  sunshower_parasol: {
    ms: 108, gap: 50,
    tones: [[386, 147, 13, 27, 0.84], [740, 408, 24, 26, 0.48], [2100, 920, 12, 14, 0.21]],
    noise: [['hp', 3400, 1250, 32, 16, 0.62], ['bp', 1220, 470, 36, 20, 0.53, 8]],
  },
  // 빠른 베기 뒤 얇은 금속성 비정수 배음
  crescent_hairpin: {
    ms: 74, gap: 44,
    tones: [[530, 236, 6, 11, 0.66], [2950, 1720, 8, 22, 0.52], [3850, 2770, 7, 15, 0.25]],
    noise: [['hp', 2300, 4900, 14, 6, 0.65]],
  },
  // 한 번 교차할 때 31ms 간격으로 두 번 접히는 부채
  lotus_fans: {
    ms: 125, gap: 52,
    tones: [[485, 193, 9, 15, 0.71], [710, 312, 10, 21, 0.81, 31], [1670, 660, 24, 19, 0.32, 31]],
    noise: [['bp', 1020, 3750, 22, 13, 1.16], ['bp', 3760, 870, 33, 19, 1.17, 31]],
  },
  // 묵직한 옥의 저음과 회전하며 맥놀이를 만드는 두 공명
  full_moon_jade: {
    ms: 184, gap: 60,
    tones: [[250, 84, 22, 46, 1], [895, 792, 20, 60, 0.36, 5], [909, 804, 20, 53, 0.31, 5]],
    noise: [['lp', 1450, 360, 36, 20, 1.85]],
  },
  // 짧게 솟는 먹방울. 다음 발에 긴 꼬리가 남지 않는다.
  crystal_brush: {
    ms: 63, gap: 42,
    tones: [[395, 1100, 10, 15, 0.86], [1170, 2210, 7, 10, 0.32, 4], [335, 154, 4, 10, 0.43]],
    noise: [['bp', 2650, 920, 15, 7, 0.74]],
  },
  // 화살촉과 관통 후 남는 변조된 활시위
  willow_bow: {
    ms: 103, gap: 50,
    tones: [[610, 163, 5, 21, 0.85], [1490, 936, 8, 29, 0.53, 0, 86, 96], [2310, 1880, 16, 13, 0.2]],
    noise: [['bp', 3140, 740, 17, 9, 1.26]],
  },
  // 마른 종이가 세 번 스치는 파열음
  paper_swallow: {
    ms: 72, gap: 45,
    tones: [[810, 326, 5, 12, 0.57], [1210, 485, 6, 10, 0.38, 20]],
    noise: [['bp', 1400, 3000, 9, 6, 1.07], ['bp', 2750, 1690, 8, 6, 0.94, 16],
      ['bp', 4100, 1770, 12, 8, 1.1, 34]],
  },
  // 유리의 높은 부분음과 뒤이어 퍼지는 폭발
  rain_chime: {
    ms: 188, gap: 60,
    tones: [[220, 73, 25, 44, 0.95, 12], [1560, 1490, 18, 64, 0.43],
      [2480, 2420, 12, 46, 0.3, 7], [3400, 3310, 21, 29, 0.14, 18]],
    noise: [['lp', 2600, 460, 65, 35, 1.55, 12]],
  },
  // 소하 돌진. 바람을 가르는 상승음과 불꽃이 끊어지는 짧은 잡음
  petal_step: {
    ms: 158, gap: 55,
    tones: [[400, 92, 16, 37, 1], [560, 1510, 29, 33, 0.48], [1520, 510, 21, 29, 0.48, 36]],
    noise: [['hp', 3800, 1200, 45, 18, 0.68], ['bp', 3040, 1780, 9, 4, 1.3, 28],
      ['hp', 2300, 4800, 6, 3, 0.61, 53], ['bp', 3000, 1500, 7, 4, 1, 75]],
  },
  // 연하 파문. 낮은 파동 위에 두 번 맺히는 물방울
  watercolor_garden: {
    ms: 190, gap: 56,
    tones: [[299, 111, 28, 49, 0.92], [480, 1040, 22, 39, 0.58, 7],
      [890, 1840, 16, 33, 0.44, 48], [1860, 1380, 34, 39, 0.2, 69]],
    noise: [['bp', 640, 2780, 43, 28, 0.94], ['bp', 2700, 760, 51, 27, 0.86, 46]],
  },
  // 미식별 폴백과 피니시, 피격
  normal: {
    ms: 90, gap: 50, tones: [[310, 115, 18, 22, 1], [1040, 620, 22, 23, 0.4]],
    noise: [['bp', 2350, 950, 25, 8, 0.88]],
  },
  skill: {
    ms: 150, gap: 50, tones: [[380, 125, 18, 36, 1], [1560, 1980, 56, 33, 0.44]],
    noise: [['bp', 1750, 3400, 24, 12, 0.91]],
  },
  kill: {
    ms: 180, gap: 56, tones: [[271, 70, 14, 43, 1, 11], [880, 305, 9, 17, 0.52, 12], [435, 585, 20, 26, 0.24, 37]],
    noise: [['lp', 1850, 380, 42, 15, 1.24, 11]],
  },
  hurt: {
    ms: 178, gap: 55, tones: [[196, 62, 18, 49, 1], [302, 148, 33, 48, 0.55],
      [340, 162, 18, 27, 0.44, 48]], noise: [['lp', 1110, 248, 60, 27, 2.1]],
  },
  shield: {
    ms: 143, gap: 55, tones: [[196, 62, 18, 39, 0.94], [302, 148, 33, 42, 0.51],
      [2070, 2025, 14, 36, 0.45], [3220, 2995, 19, 21, 0.24, 9]],
    noise: [['bp', 3740, 1350, 21, 10, 0.86]],
  },
} as const satisfies Record<string, Timbre>;

type Profile = keyof typeof TIMBRE;
const PROFILES = Object.keys(TIMBRE) as Profile[];
const MAX_VOICES = 4;
// 최대 볼륨에서 4개의 샘플 피크 합을 0.76으로 제한해 피치 변환 여유를 둔다.
const VOICE_PEAK = 0.19;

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
  for (const tone of recipe.tones) addTone(out, rate, tone);
  recipe.noise.forEach((noise, i) => addNoise(out, rate, 127 + 997 * i, noise));
  // 짧은 페이드와 완만한 포화로 어택의 뾰족한 피크를 눌러 음량 차를 줄인다.
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const fade = Math.min(1, i * 1000 / rate, (out.length - 1 - i) * 1000 / (rate * 6));
    out[i] = Math.tanh(out[i] * 0.92) * fade;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const gain = Math.min(0.22, (id === 'kill' ? 0.156 : VOICE_PEAK) / peak);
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
        case 'dash': id = 'petal_step'; break;
        case 'pulse': id = 'watercolor_garden'; break;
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

/** 버퍼는 컨텍스트당 한 번 준비한다. 기존 Phaser의 잠금 해제와 마스터 출력 경로를 그대로 사용한다. */
export class HitAudio {
  private readonly buffers = new Map<Profile, AudioBuffer>();
  private readonly lastAt = new Map<Profile, number>();
  private readonly voices = new Set<AudioBufferSourceNode>();
  private context: AudioContext | null = null;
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
      if (!context || context.state === 'closed' || !context.createBuffer) return;
      this.context = context;
      context.addEventListener?.('statechange', this.onStateChange);
      for (const id of PROFILES) this.buffers.set(id, synthesize(context, id));
    } catch {
      // 할당을 거부한 환경에서는 같은 컨텍스트에 매 타격마다 재시도하지 않는다.
      this.buffers.clear();
    }
  }

  play(kind: HitSound, profileId?: string): void {
    if (this.destroyed || (typeof document !== 'undefined' && document.hidden)) return;
    const manager = this.sound;
    if (manager?.context !== this.context) this.prepare();
    const context = this.context;
    if (!context || context.state !== 'running' || !manager.destination ||
        manager.locked || manager.mute || manager.volume === 0 ||
        (manager.pauseOnBlur && manager.gameLostFocus)) return;

    const id = profileId && Object.hasOwn(TIMBRE, profileId) ? profileId as Profile : kind;
    this.playVoice(context, manager.destination, id);
    // 막타의 무기·스킬 소리를 먼저 두고 낮은 팝을 겹친다. 디버그 처치는 팝만 한 번 울린다.
    if (kind === 'kill' && id !== 'kill') this.playVoice(context, manager.destination, 'kill');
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

  private detach(): void {
    this.stop();
    try { this.context?.removeEventListener?.('statechange', this.onStateChange); } catch { /* 이미 닫힌 컨텍스트 */ }
    this.context = null;
    this.buffers.clear();
  }

  destroy(): void {
    this.destroyed = true;
    this.detach();
  }
}
