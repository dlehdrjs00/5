import type { SimEvent } from '../sim/simTypes';
import type { HitSound } from './HitAudio';

export const HIT = {
  freezeMs: 44, cooldownMs: 170,
  kickPx: 1.25, kickMs: 72,
  shakePx: 4, shakeMs: 120,
} as const;

export type HitEvent = Extract<SimEvent, { type: 'enemyDamaged' | 'enemyKilled' | 'playerDamaged' }>;

/** 치명타의 피해 숫자는 그대로 두고, 막타 연출은 뒤따르는 enemyKilled에서만 만든다. */
export function kindOfHit(event: HitEvent): HitSound | null {
  if (event.type === 'playerDamaged') return 'hurt';
  if (event.type === 'enemyKilled') return 'kill';
  if (event.hpAfter <= 0) return null;
  return event.source === 'slash' || event.source === 'pulse' || event.source === 'ultimate' ? 'skill' : 'normal';
}

const PRIORITY = { normal: 1, skill: 2, kill: 3, hurt: 4 } as const;

/** 한 틱의 개별 적 반응은 모두 표시하되 카메라·정지·효과음은 가장 강한 한 건만 사용한다. */
export function takesFocus(previous: HitSound | null, next: HitSound): boolean {
  return previous === null || PRIORITY[next] > PRIORITY[previous];
}

/**
 * 렌더 전용 시계. 벽시계·시뮬레이션 틱·배속을 참조하지 않는다.
 * 스크롤은 매번 고정 원점에 더할 절대 변위다. 타격을 겹쳐도 변위나 정지 시간이 쌓이지 않는다.
 */
export class HitFeel {
  private stopMs = 0;
  private cooldown = 0;
  private elapsed = 0;
  private duration = 0;
  private dx = 0;
  private dy = 0;
  private strong = false;
  private reduceMotion = false;
  offsetX = 0;
  offsetY = 0;

  get reduced(): boolean { return this.reduceMotion; }
  get stopRemainingMs(): number { return this.stopMs; }

  reset(): void {
    this.stopMs = this.cooldown = this.elapsed = this.duration = 0;
    this.offsetX = this.offsetY = 0;
  }

  /** 정지 중 소비한 시간을 빼고 이 프레임에서 누산할 시간만 반환한다. */
  advance(deltaMs: number, reduced: boolean): number {
    const dt = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
    if (this.reduceMotion !== reduced) {
      this.reduceMotion = reduced;
      this.reset();
    }
    const held = Math.min(dt, this.stopMs);
    this.stopMs -= held;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.duration > 0) {
      this.elapsed += dt;
      if (this.elapsed >= this.duration) {
        this.duration = this.offsetX = this.offsetY = 0;
      } else {
        this.sample();
      }
    }
    return dt - held;
  }

  trigger(kind: HitSound, dx: number, dy: number): void {
    if (this.reduced) return;
    const strong = kind !== 'normal';
    if (strong && this.cooldown === 0) {
      this.stopMs = HIT.freezeMs;
      this.cooldown = HIT.cooldownMs;
    }
    this.kick(strong, dx, dy);
  }

  /** 보스 벽 충돌이나 페이즈 전환은 타격 정지 없이 카메라만 사용한다. */
  kick(strong: boolean, dx: number, dy: number): void {
    if (this.reduced || (this.duration > 0 && this.strong && !strong)) return;
    const length = Math.hypot(dx, dy);
    this.dx = length > 0 ? dx / length : 1;
    this.dy = length > 0 ? dy / length : 0;
    this.strong = strong;
    this.elapsed = 0;
    this.duration = strong ? HIT.shakeMs : HIT.kickMs;
    this.sample();
  }

  private sample(): void {
    const t = this.elapsed / this.duration;
    const theta = this.strong ? t * Math.PI * 4 : 0;
    const scale = (this.strong ? HIT.shakePx : HIT.kickPx) * (1 - t) ** 2;
    const along = scale * Math.cos(theta);
    const across = scale * 0.55 * Math.sin(theta);
    this.offsetX = this.dx * along - this.dy * across;
    this.offsetY = this.dy * along + this.dx * across;
  }
}
