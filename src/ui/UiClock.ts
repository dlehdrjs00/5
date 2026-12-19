/**
 * 씬과 함께 멈추는 DOM 시간. performance.now()에서 정지한 시간을 빼서 기준 시각과
 * 만료 시각을 한 번만 계산한다. 정지 동안 추가된 예약도 재개한 뒤부터 시간을 센다.
 * 씬이 전환되면 소유자가 각각의 취소 함수를 호출한다.
 */
import { cancelFrame, nextFrame } from './dom';

interface Pending {
  handle: number | null;
  deadline: number | null; // null이면 다음 화면 프레임
  run: () => void;
}

export class UiClock {
  private pausedAt: number | null = null;
  private stoppedMs = 0;
  private readonly pending = new Set<Pending>();
  private animations: Animation[] = [];

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  now(): number {
    return (this.pausedAt ?? performance.now()) - this.stoppedMs;
  }

  /** 현재 실행 중이던 CSS 전환·애니메이션만 함께 멈춘다. */
  setPaused(paused: boolean, root?: HTMLElement): void {
    if (paused) {
      if (this.pausedAt !== null) return;
      this.pausedAt = performance.now();
      for (const job of this.pending) this.stop(job);
      this.animations = root?.getAnimations?.({ subtree: true }).filter((a) => a.playState === 'running') ?? [];
      for (const animation of this.animations) animation.pause();
    } else {
      if (this.pausedAt === null) return;
      this.stoppedMs += performance.now() - this.pausedAt;
      this.pausedAt = null;
      for (const job of this.pending) this.start(job);
      for (const animation of this.animations) {
        if (animation.playState === 'paused') animation.play();
      }
      this.animations = [];
    }
  }

  /** 다음 활성 프레임에 한 번 실행. 반환값은 예약 취소 함수. */
  frame(callback: (now: number) => void): () => void {
    return this.schedule(null, () => callback(this.now()));
  }

  /** 활성 시간이 delayMs만큼 지난 뒤 한 번 실행. 반환값은 예약 취소 함수. */
  after(delayMs: number, callback: () => void): () => void {
    return this.schedule(this.now() + delayMs, callback);
  }

  private schedule(deadline: number | null, callback: () => void): () => void {
    const job: Pending = {
      deadline,
      handle: null,
      run: () => {
        if (this.paused || !this.pending.delete(job)) return;
        job.handle = null;
        callback();
      },
    };
    this.pending.add(job);
    if (!this.paused) this.start(job);
    return () => {
      this.stop(job);
      this.pending.delete(job);
    };
  }

  private start(job: Pending): void {
    job.handle = job.deadline === null
      ? nextFrame(job.run)
      : window.setTimeout(job.run, Math.max(0, Math.ceil(job.deadline - this.now())));
  }

  private stop(job: Pending): void {
    if (job.handle === null) return;
    if (job.deadline === null) cancelFrame(job.handle);
    else window.clearTimeout(job.handle);
    job.handle = null;
  }
}
