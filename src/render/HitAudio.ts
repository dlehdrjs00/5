import type * as Phaser from 'phaser';

export type HitSound = 'normal' | 'skill' | 'kill' | 'hurt';

// ms, Hz. 저역은 빠르게 떨어지고, 위쪽 공명음은 타격 종류마다 다른 궤적을 그린다.
const TIMBRE = {
  normal: { ms: 90,  punch: 310, bass: 115, ring: 1040, end: 620,  noise: 0.056 },
  skill:  { ms: 150, punch: 380, bass: 125, ring: 1560, end: 1980, noise: 0.047 },
  kill:   { ms: 180, punch: 270, bass: 75,  ring: 950,  end: 320,  noise: 0.084 },
  hurt:   { ms: 200, punch: 200, bass: 62,  ring: 276,  end: 154,  noise: 0.065 },
} as const;
const MAX_VOICES = 4;
const REPEAT_SECONDS = 0.05;

/** 음색마다 한 번만 합성한다. 매번 버퍼 하나의 재생 속도만 바꾸므로 노드 수도 제한된다. */
function synthesize(context: AudioContext, kind: HitSound): AudioBuffer {
  const tone = TIMBRE[kind];
  const rate = context.sampleRate;
  const length = Math.round(rate * tone.ms / 1000);
  const buffer = context.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  const step = 2 * Math.PI / rate;
  let punchPhase = 0;
  let ringPhase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const progress = i / (length - 1);
    // 처음 1ms와 끝 6ms를 부드럽게 해 소리가 끊길 때 클릭이 생기지 않게 한다.
    const fade = Math.min(1, t / 0.001, (length - 1 - i) / (rate * 0.006));
    punchPhase += step * (tone.bass + (tone.punch - tone.bass) * Math.exp(-t / 0.018));
    ringPhase += step * (tone.ring + (tone.end - tone.ring) * progress);
    const punch = 0.105 * Math.sin(punchPhase) * Math.exp(-4 * progress);
    const ring = 0.045 * Math.sin(ringPhase) * Math.exp(-3 * progress);
    const attack = tone.noise * (2 * Math.random() - 1) * Math.exp(-t / 0.007);
    data[i] = fade * (punch + ring + attack);
  }
  return buffer;
}

/**
 * 기존 Phaser 컨텍스트만 사용한다. 잠금 해제·재개는 Phaser와 AudioUnlock이 담당한다.
 * 잠겨 있을 때의 타격은 버리고, 일시정지 시 이 장면의 소리만 끊는다.
 */
export class HitAudio {
  private readonly buffers = new Map<HitSound, AudioBuffer>();
  private readonly lastAt = new Map<HitSound, number>();
  private readonly voices = new Set<AudioBufferSourceNode>();
  private context: AudioContext | null = null;
  private destroyed = false;

  constructor(private readonly sound: Phaser.Sound.BaseSoundManager) {}

  private readonly onStateChange = (): void => {
    if (this.context?.state !== 'running') this.stop();
  };

  play(kind: HitSound): void {
    if (this.destroyed || (typeof document !== 'undefined' && document.hidden)) return;
    let source: AudioBufferSourceNode | undefined;
    try {
      const manager = this.sound as Phaser.Sound.BaseSoundManager & { context?: AudioContext; destination?: AudioNode };
      const context = manager?.context;
      if (!context || context.state !== 'running' || !manager.destination ||
          manager.locked || manager.mute || manager.volume === 0 ||
          (manager.pauseOnBlur && manager.gameLostFocus)) return;
      if (this.context !== context) {
        this.detach();
        this.context = context;
        context.addEventListener?.('statechange', this.onStateChange);
      }
      const now = context.currentTime;
      if (now < (this.lastAt.get(kind) ?? -Infinity) + REPEAT_SECONDS) return;
      let buffer = this.buffers.get(kind);
      if (!buffer) {
        buffer = synthesize(context, kind);
        this.buffers.set(kind, buffer);
      }
      if (this.voices.size >= MAX_VOICES) {
        const oldest = this.voices.values().next().value;
        if (oldest) this.release(oldest, true);
      }
      const voice = context.createBufferSource();
      source = voice;
      voice.buffer = buffer;
      voice.playbackRate.value = 0.94 + Math.random() * 0.12;
      voice.connect(manager.destination);
      voice.onended = () => this.release(voice, false);
      this.voices.add(voice);
      voice.start();
      this.lastAt.set(kind, now);
    } catch {
      // 모바일 기기에서 컨텍스트가 재생 직전에 중단·폐기되어도 게임은 진행한다.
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
    this.context?.removeEventListener?.('statechange', this.onStateChange);
    this.context = null;
    this.buffers.clear();
  }

  destroy(): void {
    this.destroyed = true;
    this.detach();
  }
}
