/**
 * 터치 조작부 그림 — 크기 조정 없는 화면 좌표(CSS px) 호스트 위의 플로팅 스틱·공격·스킬·회피·궁극기·상호작용 버튼과 가운데 안내.
 *
 * - 표시 전용이다. 루트와 자손 전부 pointer-events: none — 마우스 클릭은 그대로 캔버스로 가고,
 *   터치 판정은 InputManager 가 같은 배치(TouchLayout)의 좌표로 한다. 이 그림은 입력을 받지도 만들지도 않는다.
 * - update() 는 매 프레임 불려도 되도록 Memo 로 바뀐 값만 DOM 에 쓴다(HudView 와 같은 관례).
 * - 상호작용 버튼은 interactLabel 이 null 이면(대상 없음) 숨긴다. 라벨은 안내와 같은 getInteraction() 결과에서 만든다
 *   (touchInteractLabel). 대상이 바뀌면 같은 update 에서 문구·버튼이 함께 바뀐다(전환 효과 없음).
 * - 가운데 안내 상자: 아래 변을 layout.prompt.bottom 에 고정, 너비 layout.prompt.width, 줄높이 18px·상하 여백 6px·
 *   최대 3줄(layout.prompt.maxHeight), overflow-wrap: anywhere, 전환 애니메이션 없이 즉시 바뀐다. prompt 가 null 이면 숨긴다.
 * - 스틱: state.stick 이 null 이면 스틱 영역 가운데의 쉬는 자리에 흐리게 그린다(어디를 누르면 되는지 보이게).
 * - E2E 훅: 루트 data-touch-controls, 버튼 data-touch-btn="attack|skill|dodge|ultimate|interact", 스틱 data-touch-stick, 안내 data-touch-prompt.
 */
import './touchControls.css';
import { h, memoClass, memoHidden, memoStyle, memoText, type Memo } from './dom';
import { CooldownIcon, type CooldownState } from './CooldownIcon';
import { UltimateIcon, type UltimateState } from './UltimateIcon';
import { UI_TEXT } from './strings';
import type { InteractionPrompt } from '../sim/simTypes';
import { TOUCH_LAYOUT, type CircleButton, type TouchLayout } from '../systems/touch/touchLayout';
import { stickIdleVisual, stickVisual, type StickState } from '../systems/touch/stick';

export interface TouchControlsState {
  visible: boolean;
  layout: TouchLayout;
  stick: { baseX: number; baseY: number; knobX: number; knobY: number; active: boolean } | null;
  held: { attack: boolean; skill: boolean; dodge: boolean; ultimate: boolean; interact: boolean };
  cooldowns: CooldownState & UltimateState;
  /** null = 버튼 숨김(상호작용 대상 없음) */
  interactLabel: string | null;
  /** 가운데 안내(터치 모드), null = 숨김 */
  prompt: string | null;
}

/** 상호작용 버튼 라벨: 무기(줍는 무기 없음) → 줍기, 무기(이미 있음) → 교체, 문(잠긴 문 포함) → 문, 대상 없음 → null */
export function touchInteractLabel(prompt: InteractionPrompt | null, equippedLootId: string | null): string | null {
  if (prompt === null) return null;
  if (prompt.kind === 'loot') return equippedLootId !== null ? UI_TEXT.touchInteractSwap : UI_TEXT.touchInteractPickup;
  return UI_TEXT.touchInteractDoor;
}

/** InputManager.touchView().stick → 그림 상태(스틱 손가락이 없으면 null = 쉬는 자리) */
export function touchStickDisplay(stick: StickState | null, layout: TouchLayout): TouchControlsState['stick'] {
  if (stick === null) return null;
  return { ...stickVisual(stick, layout.leftPad), active: true };
}

/** 소수 둘째 자리까지의 px 문자열(같은 자리면 같은 문자열 → Memo 가 쓰기를 건너뛴다) */
function px(value: number): string {
  const v = Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  return `${v}px`;
}

function translate(x: number, y: number): string {
  return `translate(${px(x)}, ${px(y)})`;
}

/** 원형 버튼 하나: 자리·크기·눌림·라벨·표시 */
class TouchButtonView {
  readonly el: HTMLElement;
  private readonly left: Memo<string>;
  private readonly top: Memo<string>;
  private readonly width: Memo<string>;
  private readonly height: Memo<string>;
  private readonly held: Memo<boolean>;
  private readonly label: Memo<string>;
  private readonly hidden: Memo<boolean>;

  constructor(kind: 'attack' | 'skill' | 'dodge' | 'ultimate' | 'interact', label: string, icon?: CooldownIcon | UltimateIcon) {
    const text = h('span', { className: 'ss-touch__label', text: label });
    this.el = h('div', { className: `ss-touch__btn ss-touch__btn--${kind}`, dataset: { touchBtn: kind } }, [icon?.el, text]);
    this.left = memoStyle(this.el, 'left');
    this.top = memoStyle(this.el, 'top');
    this.width = memoStyle(this.el, 'width');
    this.height = memoStyle(this.el, 'height');
    this.held = memoClass(this.el, 'is-held');
    this.label = memoText(text);
    this.label.set(label);
    this.hidden = memoHidden(this.el);
  }

  update(button: CircleButton, held: boolean, label: string | null): void {
    this.hidden.set(label === null);
    if (label === null) return;
    this.label.set(label);
    this.left.set(px(button.hit.x));
    this.top.set(px(button.hit.y));
    this.width.set(px(button.hit.width));
    this.height.set(px(button.hit.height));
    this.held.set(held);
  }
}

export class TouchControlsView {
  private readonly root: HTMLElement;
  private readonly rootHidden: Memo<boolean>;
  private readonly stickEl: HTMLElement;
  private readonly stickActive: Memo<boolean>;
  private readonly baseTransform: Memo<string>;
  private readonly knobTransform: Memo<string>;
  private readonly attack: TouchButtonView;
  private readonly skillIcon = new CooldownIcon('skill');
  private readonly dodgeIcon = new CooldownIcon('dodge');
  private readonly ultimateIcon = new UltimateIcon();
  private readonly ultimate: TouchButtonView;
  private readonly skill: TouchButtonView;
  private readonly dodge: TouchButtonView;
  private readonly interact: TouchButtonView;
  private readonly promptEl: HTMLElement;
  private readonly promptHidden: Memo<boolean>;
  private readonly promptText: Memo<string>;
  private readonly promptLeft: Memo<string>;
  private readonly promptTop: Memo<string>;
  private readonly promptWidth: Memo<string>;
  private readonly promptMaxHeight: Memo<string>;

  constructor(host: HTMLElement) {
    const base = h('div', {
      className: 'ss-touch__stick-base',
      style: { width: TOUCH_LAYOUT.stickBaseR * 2, height: TOUCH_LAYOUT.stickBaseR * 2 },
    });
    const knob = h('div', {
      className: 'ss-touch__stick-knob',
      style: { width: TOUCH_LAYOUT.stickKnobR * 2, height: TOUCH_LAYOUT.stickKnobR * 2 },
    });
    this.stickEl = h('div', { className: 'ss-touch__stick', dataset: { touchStick: '' } }, [base, knob]);
    this.stickActive = memoClass(this.stickEl, 'is-active');
    this.baseTransform = memoStyle(base, 'transform');
    this.knobTransform = memoStyle(knob, 'transform');

    this.attack = new TouchButtonView('attack', UI_TEXT.touchAttack);
    this.skill = new TouchButtonView('skill', UI_TEXT.touchSkill, this.skillIcon);
    this.dodge = new TouchButtonView('dodge', UI_TEXT.dodgeTitle, this.dodgeIcon);
    this.ultimate = new TouchButtonView('ultimate', UI_TEXT.ultimateTitle, this.ultimateIcon);
    this.interact = new TouchButtonView('interact', '');

    this.promptEl = h('div', { className: 'ss-touch__prompt', dataset: { touchPrompt: '' } });
    this.promptHidden = memoHidden(this.promptEl);
    this.promptText = memoText(this.promptEl);
    this.promptLeft = memoStyle(this.promptEl, 'left');
    this.promptTop = memoStyle(this.promptEl, 'top');
    this.promptWidth = memoStyle(this.promptEl, 'width');
    this.promptMaxHeight = memoStyle(this.promptEl, 'max-height');

    this.root = h(
      'div',
      { className: 'ss-touch', dataset: { touchControls: '' }, attrs: { 'aria-hidden': 'true' } },
      [this.stickEl, this.skill.el, this.dodge.el, this.ultimate.el, this.interact.el, this.attack.el, this.promptEl],
    );
    this.rootHidden = memoHidden(this.root);
    this.rootHidden.set(true);
    host.appendChild(this.root);
  }

  /** 일시정지·결과 화면·키보드 전환에서는 입력을 읽지 않고 즉시 감춘다. */
  hide(): void {
    if (!this.rootHidden.set(true)) return;
    this.skillIcon.reset();
    this.dodgeIcon.reset();
  }

  update(state: TouchControlsState): void {
    if (!state.visible) return this.hide();
    this.rootHidden.set(false);
    const layout = state.layout;

    const stick = state.stick ?? { ...stickIdleVisual(layout.leftPad), active: false };
    this.stickActive.set(stick.active);
    this.baseTransform.set(translate(stick.baseX - TOUCH_LAYOUT.stickBaseR, stick.baseY - TOUCH_LAYOUT.stickBaseR));
    this.knobTransform.set(translate(stick.knobX - TOUCH_LAYOUT.stickKnobR, stick.knobY - TOUCH_LAYOUT.stickKnobR));

    this.attack.update(layout.attack, state.held.attack, UI_TEXT.touchAttack);
    this.skill.update(layout.skill, state.held.skill, UI_TEXT.touchSkill);
    this.dodge.update(layout.dodge, state.held.dodge, UI_TEXT.dodgeTitle);
    this.ultimate.update(layout.ultimate, state.held.ultimate, UI_TEXT.ultimateTitle);
    this.ultimateIcon.update(state.cooldowns);
    this.skillIcon.update(state.cooldowns);
    this.dodgeIcon.update(state.cooldowns);
    this.interact.update(layout.interact, state.held.interact, state.interactLabel);

    const prompt = state.prompt;
    const showPrompt = prompt !== null && prompt.length > 0 && layout.prompt.width > 0;
    this.promptHidden.set(!showPrompt);
    if (!showPrompt) return;
    this.promptText.set(prompt);
    this.promptLeft.set(px(layout.prompt.x));
    this.promptTop.set(px(layout.prompt.bottom));
    this.promptWidth.set(px(layout.prompt.width));
    this.promptMaxHeight.set(px(layout.prompt.maxHeight));
  }

  destroy(): void {
    this.hide();
    this.root.remove();
  }
}
