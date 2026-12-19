/** PC와 터치에서 같은 틱의 HUD 상태를 표시한다. 시계나 별도의 타이머는 두지 않는다. */
import './cooldownIcon.css';
import { clamp01, h, memoData, memoStyle, memoText, type Memo } from './dom';
import type { HudState } from './uiTypes';

export type CooldownState = Readonly<Pick<HudState,
  'characterId' | 'skillCooldownMs' | 'skillCooldownTotalMs' | 'dodgeCooldownMs' | 'dodgeCooldownTotalMs'
>>;

type Action = 'skill' | 'dodge';

export class CooldownIcon {
  readonly el: HTMLElement;
  private readonly theme: Memo<string>;
  private readonly state: Memo<string>;
  private readonly sweep: Memo<string>;
  private readonly seconds: Memo<string>;
  private readonly ring = h('span', { className: 'ss-cd__ring' });
  private flash?: Animation;

  constructor(private readonly action: Action) {
    const time = h('span', { className: 'ss-cd__time' });
    this.el = h('span', { className: 'ss-cd', dataset: { action } }, [
      h('span', { className: 'ss-cd__art' }),
      h('span', { className: 'ss-cd__mask' }),
      time,
      this.ring,
    ]);
    this.theme = memoData(this.el, 'theme');
    this.state = memoData(this.el, 'state');
    this.sweep = memoStyle(this.el, '--cd-deg');
    this.seconds = memoText(time);
  }

  update(hud: CooldownState): void {
    const skill = this.action === 'skill';
    const ms = skill ? hud.skillCooldownMs : hud.dodgeCooldownMs;
    const total = skill ? hud.skillCooldownTotalMs : hud.dodgeCooldownTotalMs;
    const ready = ms <= 0;
    // 쿨타임이 남은 마지막 틱에도 0.0을 보이지 않는다. 2° 단위로 묶어 쓰기 횟수를 줄인다.
    const fraction = ready ? 1 : total > 0 ? clamp01(1 - ms / total) : 0;
    this.theme.set(skill ? hud.characterId : 'step');
    this.sweep.set(`${Math.floor(fraction * 180) * 2}deg`);
    this.seconds.set(ready ? '' : (Math.ceil(ms / 100) / 10).toFixed(1));
    const wasCooling = this.state.value === 'cooldown';
    if (!this.state.set(ready ? 'ready' : 'cooldown')) return;
    this.flash?.cancel();
    this.flash = undefined;
    if (ready && wasCooling && typeof this.ring.animate === 'function' &&
        !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.flash = this.ring.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out' });
    }
  }

  /** 터치 화면을 다시 열 때 숨겨진 사이에 끝난 회피·스킬의 준비 신호를 뒤늦게 재생하지 않는다. */
  reset(): void {
    this.flash?.cancel();
    this.flash = undefined;
    this.state.reset();
  }
}
