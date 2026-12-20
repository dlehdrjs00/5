/** PC와 터치가 같은 시뮬레이션 값을 표시한다. 99.99%가 먼저 점등되지 않도록 내림한다. */
import './ultimateIcon.css';
import { h, memoData, memoStyle, memoText, type Memo } from './dom';
import type { HudState } from './uiTypes';

export type UltimateState = Readonly<Pick<HudState, 'characterId' | 'ultimateGauge'>>;

export class UltimateIcon {
  readonly action = 'ultimate';
  readonly el: HTMLElement;
  private readonly theme: Memo<string>;
  private readonly state: Memo<string>;
  private readonly fill: Memo<string>;
  private readonly label: Memo<string>;

  constructor() {
    const percent = h('span', { className: 'ss-ultimate__percent' });
    this.el = h('span', { className: 'ss-ultimate', dataset: { action: this.action } }, [
      h('span', { className: 'ss-ultimate__art' }),
      h('span', { className: 'ss-ultimate__ring' }),
      percent,
    ]);
    this.theme = memoData(this.el, 'theme');
    this.state = memoData(this.el, 'state');
    this.fill = memoStyle(this.el, '--ultimate-fill');
    this.label = memoText(percent);
  }

  update({ characterId, ultimateGauge }: UltimateState): void {
    const value = Math.floor(ultimateGauge);
    this.theme.set(characterId);
    this.state.set(value >= 100 ? 'ready' : 'charging');
    this.fill.set(`${value}%`);
    this.label.set(`${value}%`);
  }
}
