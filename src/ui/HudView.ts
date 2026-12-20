/**
 * 던전 HUD — 1280×720 디자인 좌표 기준, 월드 영역(layout.world)은 CSS 변수(--world-*)로 비워 둔다.
 *
 * - 좌 패널 (x 0 ~ world.x): 작은 포트레이트(96×128, 192×256 원본을 부드럽게 축소) + 이름 + HP/방어막/MP 바, 무적 표시.
 * - 우 패널 (x world.x+world.w ~ width): 기본·루팅 무기 슬롯, 스킬·회피 쿨타임과 궁극기 충전량.
 * - 상단 바 (y 0 ~ world.y): 던전명 · 방 이름 · 진행 핍, 이번 런 획득 통화.
 * - 보스 HP 바: 보스가 있으면 상단 바 가운데, 진행 핍 오른쪽 (이름 + 페이즈 + HP + 바 + 2페이즈 임계선).
 *   월드 영역을 덮지 않아 위쪽 벽 근처의 탄·보스·플레이어가 가려지지 않는다. 보스가 있는 동안(.has-boss)은
 *   진행 핍 사이 간격을 줄여 바 자리를 만든다.
 * - 하단 바 (y world.y+world.h ~ height): 안내 문구(prompt), 키 안내.
 * - 터치 모드는 양쪽 정보를 조작부 위에 모은다. 하단 안내는 화면 좌표의 TouchControlsView 에서만 표시한다.
 *
 * update() 는 매 프레임 호출되므로 Memo 로 이전 값을 기억해 바뀐 DOM 만 갱신한다.
 * HUD 패널은 클릭을 가로채지 않는다(pointer-events: none) — 화면 어디를 눌러도 캔버스의 마우스 공격으로 통과.
 */
import './hudTouch.css';
import type { HudBossInfo, HudRoomPip, HudState, HudWeaponSlot } from './uiTypes';
import { CooldownIcon } from './CooldownIcon';
import { UltimateIcon } from './UltimateIcon';
import { UiClock } from './UiClock';
import { PortraitFrame } from './PortraitFrame';
import {
  Memo,
  clamp01,
  h,
  keyCap,
  memoClass,
  memoData,
  memoHidden,
  memoStyle,
  memoText,
  percent,
  shardIcon,
} from './dom';
import { UI_TEXT, formatText } from './strings';

/** 최대치가 이 값 이하면 바를 1칸 = 1 로 나눠 표시 (HP·방어막) */
const MAX_SEGMENTS = 30;
/** HUD 포트레이트 가로 (192×256 의 0.5배 — 축소 표시라 ui.css 가 이 자리만 부드러운 축소를 쓴다) */
const HUD_PORTRAIT_WIDTH = 96;

type BarKind = 'hp' | 'shield' | 'mp';

/** 짧게 번쩍이는 피격 연출 (Web Animations API, 미지원이면 생략) */
function flash(el: HTMLElement): void {
  if (typeof el.animate !== 'function') return;
  el.animate([{ filter: 'brightness(2.4)' }, { filter: 'brightness(1)' }], { duration: 240, easing: 'steps(4, end)' });
}

/** HP / 방어막 / MP 바 */
class ResourceBar {
  readonly el: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly lag: HTMLElement;
  private readonly track: HTMLElement;
  private readonly value: Memo<string>;
  private readonly segments: Memo<number>;
  private readonly empty: Memo<boolean>;
  private lastRatio = -1;

  constructor(kind: BarKind, label: string, private readonly segmentable: boolean) {
    const valueEl = h('span', { className: 'ss-bar__value' });
    this.lag = h('div', { className: 'ss-bar__lag' });
    this.fill = h('div', { className: 'ss-bar__fill' });
    this.track = h('div', { className: 'ss-bar__track' }, [this.lag, this.fill, h('div', { className: 'ss-bar__segments' })]);
    this.el = h('div', { className: `ss-bar ss-bar--${kind}` }, [
      h('div', { className: 'ss-bar__head' }, [h('span', { className: 'ss-bar__label', text: label }), valueEl]),
      this.track,
    ]);
    this.value = memoText(valueEl);
    this.segments = new Memo<number>((count) => {
      this.track.classList.toggle('is-segmented', count > 1);
      this.track.style.setProperty('--segs', String(Math.max(1, count)));
    });
    this.empty = memoClass(this.el, 'is-empty');
  }

  update(current: number, max: number): void {
    const safeMax = Math.max(0, max);
    const safeCurrent = Math.max(0, Math.min(current, safeMax));
    const ratio = safeMax > 0 ? clamp01(safeCurrent / safeMax) : 0;
    this.value.set(`${formatNumber(safeCurrent)}/${formatNumber(safeMax)}`);
    this.segments.set(this.segmentable && safeMax > 0 && safeMax <= MAX_SEGMENTS ? Math.round(safeMax) : 0);
    this.empty.set(ratio <= 0);
    if (ratio === this.lastRatio) return;
    const decreased = this.lastRatio >= 0 && ratio < this.lastRatio;
    this.fill.style.width = percent(ratio);
    // 감소: CSS 전환(지연 후 줄어듦)으로 잃은 양을 잠깐 보여 준다 / 증가: 즉시 맞춘다
    this.lag.style.transition = decreased ? '' : 'none';
    this.lag.style.width = percent(ratio);
    if (decreased) flash(this.track);
    this.lastRatio = ratio;
  }
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** 무기 슬롯 (기본 / 루팅) */
class WeaponSlotView {
  readonly el: HTMLElement;
  private readonly icon: HTMLImageElement;
  private readonly iconUrl: Memo<string>;
  private readonly name: Memo<string>;
  private readonly tag: Memo<string>;
  private readonly cost: Memo<string>;
  private readonly state: Memo<string>;
  private readonly stateKind: Memo<string>;
  private readonly color: Memo<string>;
  private readonly rarity: Memo<string>;
  private readonly isEmpty: Memo<boolean>;
  private readonly isActive: Memo<boolean>;
  private readonly isUnusable: Memo<boolean>;
  private readonly slotTag: string;

  constructor(kind: 'starter' | 'loot') {
    this.slotTag = kind === 'starter' ? UI_TEXT.starterTag : UI_TEXT.lootTag;
    this.icon = h('img', { className: 'ss-weapon__img', attrs: { alt: '', draggable: 'false' } });
    this.icon.addEventListener('error', () => this.el.classList.add('is-no-icon'));
    const nameEl = h('div', { className: 'ss-weapon__name' });
    const tagEl = h('div', { className: 'ss-weapon__tag' });
    const costEl = h('span', { className: 'ss-weapon__cost' });
    const stateEl = h('span', { className: 'ss-weapon__state' });

    this.el = h('div', { className: 'ss-weapon', dataset: { slot: kind } }, [
      h('div', { className: 'ss-weapon__icon' }, [h('i', { className: 'ss-weapon__glyph' }), this.icon]),
      h('div', { className: 'ss-weapon__info' }, [tagEl, nameEl, h('div', { className: 'ss-weapon__meta' }, [costEl, stateEl])]),
      h('div', { className: 'ss-weapon__empty' }, [
        h('div', { className: 'ss-weapon__empty-title', text: `${this.slotTag} · ${UI_TEXT.lootEmpty}` }),
        h('div', { className: 'ss-weapon__empty-hint', text: UI_TEXT.lootEmptyHint }),
      ]),
    ]);

    // 아이콘이 없거나(null) 불러오기에 실패하면 무기 색 결정 모양으로 대체한다
    this.iconUrl = new Memo<string>((url) => {
      if (url === '') {
        this.icon.removeAttribute('src');
        this.el.classList.add('is-no-icon');
      } else {
        this.el.classList.remove('is-no-icon');
        this.icon.src = url;
      }
    });
    this.name = memoText(nameEl);
    this.tag = memoText(tagEl);
    this.cost = memoText(costEl);
    this.state = memoText(stateEl);
    this.stateKind = memoData(stateEl, 'kind');
    this.color = memoStyle(this.el, '--wc');
    this.rarity = memoData(this.el, 'rarity');
    this.isEmpty = memoClass(this.el, 'is-empty');
    this.isActive = memoClass(this.el, 'is-active');
    this.isUnusable = memoClass(this.el, 'is-unusable');
  }

  update(slot: HudWeaponSlot | null): void {
    if (!slot) {
      this.isEmpty.set(true);
      this.isActive.set(false);
      this.isUnusable.set(false);
      return;
    }
    this.isEmpty.set(false);
    this.iconUrl.set(slot.iconUrl ?? '');
    this.name.set(slot.name);
    this.tag.set(`${this.slotTag} · ${UI_TEXT.rarity[slot.rarity]}`);
    this.cost.set(slot.mpCost > 0 ? formatText(UI_TEXT.mpCostLabel, { cost: slot.mpCost }) : UI_TEXT.mpFree);
    this.color.set(slot.color);
    this.rarity.set(slot.rarity);
    this.isActive.set(slot.active);
    this.isUnusable.set(!slot.usable);
    if (!slot.usable) {
      this.state.set(UI_TEXT.mpShort);
      this.stateKind.set('short');
    } else if (slot.active) {
      this.state.set(UI_TEXT.activeWeapon);
      this.stateKind.set('active');
    } else {
      this.state.set('');
      this.stateKind.set('idle');
    }
  }
}

/** PC 우측의 단축키와 아이콘. 초 숫자와 마스크는 터치와 동일한 컴포넌트에서 그린다. */
class AbilityBox<T extends CooldownIcon | UltimateIcon> {
  readonly el: HTMLElement;
  private readonly label: Memo<string>;
  private readonly key: Memo<string>;
  private readonly status: Memo<string>;

  constructor(readonly icon: T) {
    const label = h('span', { className: 'ss-label' });
    const key = keyCap('');
    const status = h('div', { className: 'ss-ability__status' });
    this.el = h('div', { className: 'ss-ability' }, [
      h('div', { className: 'ss-ability__head' }, [label, key]),
      this.icon.el,
      status,
    ]);
    this.label = memoText(label);
    this.key = memoText(key);
    this.status = memoText(status);
  }

  update(state: HudState): void {
    this.icon.update(state);
    if (this.icon.action === 'skill') {
      this.key.set(state.skillKeyLabel);
      this.label.set(state.skillActive ? UI_TEXT.skillActive : UI_TEXT.skillTitle);
      this.status.set(state.skillName);
    } else if (this.icon.action === 'dodge') {
      this.key.set(state.dodgeKeyLabel);
      this.label.set(UI_TEXT.dodgeTitle);
      this.status.set(state.dodgeCooldownMs > 0 ? UI_TEXT.cooldownLabel : UI_TEXT.skillReady);
    } else {
      this.key.set(state.ultimateKeyLabel);
      this.label.set(UI_TEXT.ultimateTitle);
      this.status.set(state.ultimateName);
    }
  }
}

/** 방 진행 핍 */
class RoomPipsView {
  readonly el: HTMLElement;
  private key = '';
  private pips: Array<{ el: HTMLElement; status: Memo<string> }> = [];

  constructor() {
    this.el = h('div', { className: 'ss-pips-track' });
  }

  update(pips: readonly HudRoomPip[]): void {
    const key = pips.map((p) => `${p.kind}:${p.name}`).join('|');
    if (key !== this.key) {
      this.key = key;
      this.el.replaceChildren();
      this.pips = pips.map((pip, index) => {
        if (index > 0) this.el.appendChild(h('span', { className: 'ss-pip-link' }));
        const el = h('span', {
          className: 'ss-pip',
          dataset: { kind: pip.kind },
          title: `${pip.name} · ${UI_TEXT.roomKind[pip.kind]}`,
        }, [h('i')]);
        this.el.appendChild(el);
        return { el, status: memoData(el, 'status') };
      });
    }
    pips.forEach((pip, index) => this.pips[index]?.status.set(pip.status));
  }
}

/** 보스 HP 바 (상단 바 진행 영역 안) */
class BossBarView {
  readonly el: HTMLElement;
  private readonly hidden: Memo<boolean>;
  private readonly name: Memo<string>;
  private readonly phase: Memo<string>;
  private readonly phaseAttr: Memo<string>;
  private readonly hp: Memo<string>;
  private readonly fill: Memo<string>;
  private readonly lag: HTMLElement;
  private readonly mark: Memo<string>;
  private readonly markHidden: Memo<boolean>;
  private readonly bar: HTMLElement;
  private lastRatio = -1;
  private lastPhase: 1 | 2 | 0 = 0;

  constructor() {
    const nameEl = h('span', { className: 'ss-boss__name' });
    const phaseEl = h('span', { className: 'ss-chip ss-boss__phase' });
    const hpEl = h('span', { className: 'ss-boss__hp' });
    const fillEl = h('div', { className: 'ss-boss__fill' });
    this.lag = h('div', { className: 'ss-boss__lag' });
    const markEl = h('div', { className: 'ss-boss__mark' });
    this.bar = h('div', { className: 'ss-boss__bar' }, [this.lag, fillEl, markEl]);
    this.el = h('div', { className: 'ss-boss ss-px', dataset: { phase: '1' } }, [
      h('div', { className: 'ss-boss__head' }, [nameEl, phaseEl, hpEl]),
      this.bar,
    ]);
    this.el.hidden = true;
    this.hidden = memoHidden(this.el);
    this.name = memoText(nameEl);
    this.phase = memoText(phaseEl);
    this.phaseAttr = memoData(this.el, 'phase');
    this.hp = memoText(hpEl);
    this.fill = memoStyle(fillEl, 'width');
    this.mark = memoStyle(markEl, 'left');
    this.markHidden = memoHidden(markEl);
  }

  update(boss: HudBossInfo | null): void {
    if (!boss) {
      this.hidden.set(true);
      this.lastRatio = -1;
      this.lastPhase = 0;
      return;
    }
    this.hidden.set(false);
    const maxHp = Math.max(0, boss.maxHp);
    const hp = Math.max(0, Math.min(boss.hp, maxHp));
    const ratio = maxHp > 0 ? clamp01(hp / maxHp) : 0;
    this.name.set(boss.name);
    this.phase.set(formatText(UI_TEXT.bossPhase, { phase: boss.phase }));
    this.phaseAttr.set(String(boss.phase));
    this.hp.set(`${formatNumber(hp)} / ${formatNumber(maxHp)}`);
    this.fill.set(percent(ratio));
    const threshold = clamp01(boss.thresholdRatio);
    this.mark.set(percent(threshold));
    // 이미 2페이즈면 임계선은 의미가 없으므로 숨긴다
    this.markHidden.set(boss.phase === 2 || threshold <= 0 || threshold >= 1);
    if (ratio !== this.lastRatio) {
      const decreased = this.lastRatio >= 0 && ratio < this.lastRatio;
      this.lag.style.transition = decreased ? '' : 'none';
      this.lag.style.width = percent(ratio);
      if (decreased) flash(this.bar);
      this.lastRatio = ratio;
    }
    if (this.lastPhase === 1 && boss.phase === 2) flash(this.el);
    this.lastPhase = boss.phase;
  }
}

export class HudView {
  private readonly root: HTMLElement;
  private readonly portrait: PortraitFrame;
  private readonly hpBar: ResourceBar;
  private readonly shieldBar: ResourceBar;
  private readonly mpBar: ResourceBar;
  private readonly starterSlot: WeaponSlotView;
  private readonly lootSlot: WeaponSlotView;
  private readonly skillBox = new AbilityBox(new CooldownIcon('skill'));
  private readonly dodgeBox = new AbilityBox(new CooldownIcon('dodge'));
  private readonly ultimateBox = new AbilityBox(new UltimateIcon());
  private readonly clock = new UiClock();
  private touchMode = false;
  private readonly pipsView: RoomPipsView;
  private readonly bossBar: BossBarView;

  private readonly accent: Memo<string>;
  private readonly characterName: Memo<string>;
  private readonly portraitKey: Memo<string>;
  private readonly invulnerable: Memo<boolean>;
  private readonly hasBoss: Memo<boolean>;
  private readonly dungeonName: Memo<string>;
  private readonly roomName: Memo<string>;
  private readonly roomCounter: Memo<string>;
  private readonly roomState: Memo<string>;
  private readonly roomPhase: Memo<string>;
  private readonly currencyName: Memo<string>;
  private readonly shards: Memo<string>;
  private readonly prompt: Memo<string>;
  private readonly promptHidden: Memo<boolean>;
  private readonly keyHints: Memo<string>;
  private lastShards = -1;
  private readonly shardsEl: HTMLElement;
  private destroyed = false;

  constructor(parent: HTMLElement) {
    // ── 좌 패널 ──
    const left = h('div', { className: 'ss-panel ss-hud__left' });
    const portraitWrap = h('div', { className: 'ss-hud__portrait' });
    this.portrait = new PortraitFrame(portraitWrap, {
      characterId: 'hud',
      name: '',
      accent: 'var(--ss-ink)',
      portraitUrl: '',
      side: 'left',
      width: HUD_PORTRAIT_WIDTH,
      compact: true,
    });
    const invulnEl = h('div', { className: 'ss-hud__invuln', text: UI_TEXT.invulnerable });
    portraitWrap.appendChild(invulnEl);
    const nameEl = h('div', { className: 'ss-hud__name' });
    this.hpBar = new ResourceBar('hp', UI_TEXT.statHp, true);
    this.shieldBar = new ResourceBar('shield', UI_TEXT.statShield, true);
    this.mpBar = new ResourceBar('mp', UI_TEXT.statMp, false);
    left.append(portraitWrap, nameEl, h('div', { className: 'ss-hud__bars' }, [this.hpBar.el, this.shieldBar.el, this.mpBar.el]));

    // ── 우 패널 ──
    this.starterSlot = new WeaponSlotView('starter');
    this.lootSlot = new WeaponSlotView('loot');
    const right = h('div', { className: 'ss-panel ss-hud__right' }, [
      h('div', { className: 'ss-hud__section' }, [
        h('div', { className: 'ss-hud__section-title', text: UI_TEXT.weaponsTitle }),
        this.starterSlot.el,
        this.lootSlot.el,
      ]),
      h('div', { className: 'ss-hud__section ss-hud__section--abilities' }, [
        this.skillBox.el, this.dodgeBox.el, this.ultimateBox.el,
      ]),
    ]);

    // ── 상단 바 (보스 바는 진행 핍 오른쪽 — 월드 영역 밖) ──
    const dungeonEl = h('div', { className: 'ss-hud__dungeon' });
    const roomNameEl = h('span', { className: 'ss-hud__room-name' });
    const roomCountEl = h('span', { className: 'ss-hud__room-count' });
    const roomStateEl = h('span', { className: 'ss-chip ss-hud__room-state' });
    this.pipsView = new RoomPipsView();
    this.bossBar = new BossBarView();
    const currencyNameEl = h('span', { className: 'ss-hud__earned-name' });
    this.shardsEl = h('b', { className: 'ss-hud__earned-amount' });
    const top = h('div', { className: 'ss-panel ss-hud__top' }, [
      h('div', { className: 'ss-hud__room' }, [
        dungeonEl,
        h('div', { className: 'ss-hud__room-line' }, [roomNameEl, roomCountEl, roomStateEl]),
      ]),
      h('div', { className: 'ss-hud__progress' }, [this.pipsView.el, this.bossBar.el]),
      h('div', { className: 'ss-hud__earned' }, [
        h('span', { className: 'ss-label', text: UI_TEXT.runEarnedLabel }),
        h('div', { className: 'ss-hud__earned-line' }, [shardIcon(), this.shardsEl, currencyNameEl]),
      ]),
    ]);

    // ── 하단 바 ──
    const hintsEl = h('div', { className: 'ss-hud__hints' });
    const promptEl = h('div', { className: 'ss-hud__prompt' });
    const bottom = h('div', { className: 'ss-panel ss-hud__bottom' }, [hintsEl, promptEl]);

    this.root = h('div', { className: 'ss-hud' }, [top, left, right, bottom]);

    this.accent = new Memo<string>((color) => {
      this.root.style.setProperty('--accent', color);
      this.portrait.setAccent(color);
    });
    this.characterName = new Memo<string>((name) => {
      nameEl.textContent = name;
      this.portrait.setName(name);
    });
    this.portraitKey = new Memo<string>((url) => this.portrait.setPortraitUrl(url));
    this.invulnerable = memoClass(this.root, 'is-invulnerable');
    this.hasBoss = memoClass(this.root, 'has-boss');
    this.dungeonName = memoText(dungeonEl);
    this.roomName = memoText(roomNameEl);
    this.roomCounter = memoText(roomCountEl);
    this.roomState = memoText(roomStateEl);
    this.roomPhase = memoData(roomStateEl, 'phase');
    this.currencyName = memoText(currencyNameEl);
    this.shards = memoText(this.shardsEl);
    this.prompt = memoText(promptEl);
    this.promptHidden = memoHidden(promptEl);
    this.keyHints = memoText(hintsEl);

    parent.appendChild(this.root);
  }

  /** 터치 조작부는 정지 동안 숨기고, PC HUD의 링 등은 그 자리에서 멈춘다. */
  setPaused(paused: boolean): void {
    if (!this.destroyed) this.clock.setPaused(paused, this.root);
  }

  /** 키 라벨과 DOM 은 유지해 두고 표시 모드만 전환한다. */
  setTouchMode(touch: boolean): void {
    if (this.destroyed || this.touchMode === touch) return;
    this.touchMode = touch;
    this.root.classList.toggle('is-touch', touch);
    if (touch) {
      this.skillBox.icon.reset();
      this.dodgeBox.icon.reset();
    }
  }

  update(state: HudState): void {
    if (this.destroyed) return;
    // 좌 패널
    this.accent.set(state.characterColor);
    this.characterName.set(state.characterName);
    this.portraitKey.set(state.portraitUrl ?? '');
    this.invulnerable.set(state.invulnerable);
    this.hpBar.update(state.hp, state.maxHp);
    this.shieldBar.update(state.shield, state.maxShield);
    this.mpBar.update(state.mp, state.maxMp);

    // 우 패널
    this.starterSlot.update(state.starter);
    this.lootSlot.update(state.loot);
    if (!this.touchMode) {
      this.skillBox.update(state);
      this.dodgeBox.update(state);
      this.ultimateBox.update(state);
    }

    // 상단 바
    this.dungeonName.set(state.dungeonName);
    this.roomName.set(state.roomName);
    this.roomCounter.set(formatText(UI_TEXT.roomCounter, { index: this.displayRoomNumber(state), count: state.roomCount }));
    this.roomPhase.set(state.roomPhase);
    this.roomState.set(
      state.roomPhase === 'combat'
        ? formatText(UI_TEXT.enemiesLeft, { count: state.enemiesRemaining })
        : state.roomPhase === 'cleared'
          ? UI_TEXT.roomCleared
          : UI_TEXT.roomPeaceful,
    );
    this.pipsView.update(state.pips);
    this.currencyName.set(state.currencyName);
    if (this.shards.set(String(state.shardsEarned)) && this.lastShards >= 0 && state.shardsEarned > this.lastShards) {
      flash(this.shardsEl);
    }
    this.lastShards = state.shardsEarned;

    // 보스 바 (상단 바 진행 영역: 보스가 있는 동안 핍을 좁혀 바 자리를 만든다)
    this.hasBoss.set(state.boss !== null);
    this.bossBar.update(state.boss);

    // 하단 바
    this.prompt.set(state.prompt ?? '');
    this.promptHidden.set(state.prompt === null || state.prompt === '');
    this.keyHints.set(state.keyHints);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.skillBox.icon.reset();
    this.dodgeBox.icon.reset();
    this.portrait.destroy();
    this.root.remove();
  }

  /**
   * 표시용 방 번호(1부터): 진행 핍의 current 위치 우선, 없으면 roomIndex(0 기반)+1.
   * 어느 쪽이든 1 ~ roomCount 범위로 제한해 '6 / 5' 같은 표기가 나오지 않게 한다.
   */
  private displayRoomNumber(state: HudState): number {
    const current = state.pips.findIndex((p) => p.status === 'current');
    const raw = current >= 0 ? current + 1 : Math.floor(state.roomIndex) + 1;
    const upper = Math.max(1, Math.floor(state.roomCount));
    return Math.min(Math.max(1, raw), upper);
  }
}
