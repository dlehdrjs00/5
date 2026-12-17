/**
 * 허브(찻집) 화면 UI — 1280×720 디자인 좌표 기준.
 *
 * - characters[0] 은 왼쪽, characters[1] 은 오른쪽 열: 384×512 포트레이트 + 정보 카드 + [선택] 버튼.
 *   포트레이트 클릭 = onTalk (허브 라인).
 * - 가운데 열: 허브 소개, 탐험지·목표, 강화 상점, 출격 버튼(키 표시), 저장 초기화.
 * - dialogueHost: 화면 하단(y 520~704)에 겹치는 대화창 컨테이너.
 * - busy = true 면 모든 버튼과 포트레이트 클릭을 막는다.
 * - 게임 데이터는 직접 읽지 않고 HubViewState 만 렌더링한다.
 */
import type { HubCharacterCard, HubCharacterStatus, HubUpgradeRow, HubViewCallbacks, HubViewState } from './uiTypes';
import { PortraitFrame } from './PortraitFrame';
import { Memo, button, h, keyCap, memoAttr, memoClass, memoText, setStyle, shardIcon } from './dom';
import { UI_TEXT, formatText } from './strings';

export interface HubViewOptions {
  /** 출격 버튼 키 라벨 (예: 데이터 defaultKeys.interact 의 표시 라벨). 기본 UI_TEXT.departKeyDefault */
  departKeyLabel?: string;
}

/** 허브 포트레이트 이미지 영역 가로 (192×256 의 2배) */
const HUB_PORTRAIT_WIDTH = 384;
/** 레벨 칸(■□) 표시 최대 개수 — 이보다 크면 숫자만 표시 */
const MAX_LEVEL_PIPS = 10;

/** 상점 레벨 표기 (예: 'Lv 2/5') */
export function formatUpgradeLevel(level: number, maxLevel: number): string {
  return formatText('{prefix} {level}/{max}', { prefix: UI_TEXT.levelPrefix, level, max: maxLevel });
}

interface ColumnCallbacks {
  onSelect(characterId: string): void;
  onTalk(characterId: string): void;
}

/** 캐릭터 한 명의 열 (포트레이트 + 정보 카드) */
class CharacterColumn {
  readonly id: string;
  readonly el: HTMLElement;
  readonly portrait: PortraitFrame;

  private readonly title: Memo<string>;
  private readonly styleChip: Memo<string>;
  private readonly keywords: Memo<string>;
  private readonly keywordsEl: HTMLElement;
  private readonly statHp: Memo<string>;
  private readonly statShield: Memo<string>;
  private readonly statMp: Memo<string>;
  private readonly statSpeed: Memo<string>;
  private readonly weapon: Memo<string>;
  private readonly skill: Memo<string>;
  private readonly skillEl: HTMLElement;
  private readonly mascot: Memo<string>;
  private readonly selectLabel: Memo<string>;
  private readonly selectBtn: HTMLButtonElement;
  private readonly selectedClass: Memo<boolean>;
  private readonly statusAttr: Memo<string | null>;
  private busy = false;
  private status: HubCharacterStatus = 'candidate';

  constructor(parent: HTMLElement, card: HubCharacterCard, side: 'left' | 'right', callbacks: ColumnCallbacks) {
    this.id = card.id;
    this.el = h('div', {
      className: `ss-hub__col ss-hub__col--${side}`,
      dataset: { character: card.id, role: card.role },
    });

    this.portrait = new PortraitFrame(this.el, {
      characterId: card.id,
      name: card.name,
      accent: card.accent,
      portraitUrl: card.portraitUrl,
      side,
      width: HUB_PORTRAIT_WIDTH,
    });
    this.portrait.setHint(UI_TEXT.talkHint);
    this.portrait.onClick(() => {
      if (!this.busy) callbacks.onTalk(this.id);
    });

    const titleEl = h('span', { className: 'ss-hub__title' });
    const styleEl = h('span', { className: 'ss-chip ss-hub__style' });
    this.keywordsEl = h('div', { className: 'ss-hub__keywords' });
    const hpEl = h('b');
    const shieldEl = h('b');
    const mpEl = h('b');
    const speedEl = h('b');
    const weaponEl = h('dd');
    this.skillEl = h('dd', { className: 'ss-hub__skill' });
    const mascotEl = h('dd');

    this.selectBtn = button('', () => callbacks.onSelect(this.id), { className: 'ss-hub__select' });

    const cardEl = h('div', { className: 'ss-panel ss-hub__card' }, [
      h('div', { className: 'ss-hub__card-head' }, [titleEl, styleEl]),
      this.keywordsEl,
      h('div', { className: 'ss-hub__stats' }, [
        h('span', { className: 'ss-stat ss-stat--hp' }, [h('span', { text: UI_TEXT.statHp }), hpEl]),
        h('span', { className: 'ss-stat ss-stat--shield' }, [h('span', { text: UI_TEXT.statShield }), shieldEl]),
        h('span', { className: 'ss-stat ss-stat--mp' }, [h('span', { text: UI_TEXT.statMp }), mpEl]),
        h('span', { className: 'ss-stat ss-stat--speed' }, [h('span', { text: UI_TEXT.statSpeed }), speedEl]),
      ]),
      h('dl', { className: 'ss-hub__rows' }, [
        h('dt', { text: UI_TEXT.weaponLabel }),
        weaponEl,
        h('dt', { text: UI_TEXT.skillLabel }),
        this.skillEl,
        h('dt', { text: UI_TEXT.mascotLabel }),
        mascotEl,
      ]),
      this.selectBtn,
    ]);
    this.el.appendChild(cardEl);

    this.title = memoText(titleEl);
    this.styleChip = memoText(styleEl);
    this.keywords = new Memo<string>((joined) => {
      this.keywordsEl.textContent = joined;
      this.keywordsEl.title = joined;
    });
    this.statHp = memoText(hpEl);
    this.statShield = memoText(shieldEl);
    this.statMp = memoText(mpEl);
    this.statSpeed = memoText(speedEl);
    this.weapon = memoText(weaponEl);
    this.skill = memoText(this.skillEl);
    this.mascot = memoText(mascotEl);
    this.selectLabel = memoText(this.selectBtn);
    this.selectedClass = memoClass(this.el, 'is-selected');
    this.statusAttr = memoAttr(this.el, 'data-status');

    parent.appendChild(this.el);
    this.update(card, false);
  }

  update(card: HubCharacterCard, busy: boolean): void {
    this.busy = busy;
    this.status = card.status;
    setStyle(this.el, '--accent', card.accent);
    this.portrait.setAccent(card.accent);
    this.portrait.setName(card.name);
    this.portrait.setPortraitUrl(card.portraitUrl);
    this.portrait.setStatus(card.status, UI_TEXT.status[card.status]);
    this.portrait.setClickable(!busy);
    this.portrait.setSubtitle(card.nameEn);

    this.title.set(card.title);
    this.styleChip.set(card.style);
    this.keywords.set(card.keywords.join(UI_TEXT.separator));
    this.statHp.set(String(card.stats.hp));
    this.statShield.set(String(card.stats.shield));
    this.statMp.set(String(card.stats.mp));
    this.statSpeed.set(String(card.stats.speed));
    this.weapon.set(card.weaponName);
    this.skill.set(card.skillName);
    if (this.skillEl.title !== card.skillDescription) this.skillEl.title = card.skillDescription;
    this.mascot.set(card.mascotName);

    const selected = this.status === 'selected';
    this.selectLabel.set(selected ? UI_TEXT.selectedButton : UI_TEXT.selectButton);
    this.selectBtn.disabled = busy || selected;
    this.selectedClass.set(selected);
    this.statusAttr.set(this.status);
  }

  setSpeaking(speaking: boolean | null): void {
    this.portrait.setSpeaking(speaking);
  }

  destroy(): void {
    this.portrait.destroy();
    this.el.remove();
  }
}

/** 강화 상점 한 줄 */
class UpgradeRowView {
  readonly id: string;
  readonly el: HTMLElement;
  private readonly name: Memo<string>;
  private readonly level: Memo<string>;
  private readonly description: Memo<string>;
  private readonly effect: Memo<string>;
  private readonly pipsEl: HTMLElement;
  private readonly pips: Memo<string>;
  private readonly buyBtn: HTMLButtonElement;
  private readonly buyContent: Memo<string>;
  private readonly maxedClass: Memo<boolean>;
  private readonly affordClass: Memo<boolean>;

  constructor(parent: HTMLElement, row: HubUpgradeRow, onBuy: (id: string) => void) {
    this.id = row.id;
    const nameEl = h('span', { className: 'ss-hub__upgrade-name' });
    const levelEl = h('span', { className: 'ss-hub__upgrade-level' });
    this.pipsEl = h('span', { className: 'ss-pips', attrs: { 'aria-hidden': 'true' } });
    const descEl = h('div', { className: 'ss-hub__upgrade-desc' });
    const effectEl = h('div', { className: 'ss-hub__upgrade-effect' });
    this.buyBtn = button('', () => onBuy(this.id), { className: 'ss-hub__buy' });

    this.el = h('div', { className: 'ss-hub__upgrade', dataset: { upgrade: row.id } }, [
      h('div', { className: 'ss-hub__upgrade-main' }, [
        h('div', { className: 'ss-hub__upgrade-head' }, [nameEl, levelEl, this.pipsEl]),
        descEl,
        effectEl,
      ]),
      this.buyBtn,
    ]);

    this.name = memoText(nameEl);
    this.level = memoText(levelEl);
    this.description = memoText(descEl);
    this.effect = memoText(effectEl);
    this.pips = new Memo<string>((key) => {
      const [levelText, maxText] = key.split('/');
      const level = Number(levelText);
      const max = Number(maxText);
      this.pipsEl.replaceChildren();
      this.pipsEl.hidden = !(max > 0 && max <= MAX_LEVEL_PIPS);
      if (this.pipsEl.hidden) return;
      for (let i = 0; i < max; i += 1) {
        this.pipsEl.appendChild(h('i', { className: i < level ? 'is-on' : '' }));
      }
    });
    this.buyContent = new Memo<string>((key) => {
      this.buyBtn.replaceChildren();
      if (key === 'max') {
        this.buyBtn.appendChild(h('span', { text: UI_TEXT.maxLevel }));
      } else {
        this.buyBtn.appendChild(shardIcon());
        this.buyBtn.appendChild(h('span', { text: key }));
      }
    });
    this.maxedClass = memoClass(this.el, 'is-maxed');
    this.affordClass = memoClass(this.el, 'is-affordable');

    parent.appendChild(this.el);
  }

  update(row: HubUpgradeRow, busy: boolean): void {
    const maxed = row.nextCost === null;
    this.name.set(row.name);
    this.level.set(formatUpgradeLevel(row.level, row.maxLevel));
    this.pips.set(`${row.level}/${row.maxLevel}`);
    this.description.set(row.description);
    this.effect.set(row.effectText);
    this.buyContent.set(maxed ? 'max' : String(row.nextCost));
    this.buyBtn.disabled = busy || maxed || !row.canBuy;
    const tip = maxed
      ? UI_TEXT.shopMaxed
      : row.canBuy
        ? `${UI_TEXT.shopNextCost} ${row.nextCost ?? ''}`
        : UI_TEXT.shopInsufficient;
    if (this.buyBtn.title !== tip) this.buyBtn.title = tip;
    this.maxedClass.set(maxed);
    this.affordClass.set(!maxed && row.canBuy);
  }

  destroy(): void {
    this.el.remove();
  }
}

export class HubView {
  readonly dialogueHost: HTMLElement;

  private readonly root: HTMLElement;
  private readonly callbacks: HubViewCallbacks;
  private readonly columnsHost: HTMLElement;
  private columns: CharacterColumn[] = [];
  private columnsKey = '';
  private readonly upgradesHost: HTMLElement;
  private upgradeRows: UpgradeRowView[] = [];
  private upgradesKey = '';

  private readonly hubName: Memo<string>;
  private readonly location: Memo<string>;
  private readonly description: Memo<string>;
  private readonly dungeonName: Memo<string>;
  private readonly objective: Memo<string>;
  private readonly walletName: Memo<string>;
  private readonly walletAmount: Memo<string>;
  private readonly departHint: Memo<string>;
  private readonly departBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly busyClass: Memo<boolean>;
  private readonly departReadyClass: Memo<boolean>;
  private readonly choosingClass: Memo<boolean>;
  private busy = false;
  private speakerId: string | null = null;
  private destroyed = false;

  constructor(parent: HTMLElement, callbacks: HubViewCallbacks, opts: HubViewOptions = {}) {
    this.callbacks = callbacks;

    // ── 가운데 열 ──
    const hubNameEl = h('h1', { className: 'ss-hub__hub-name' });
    const locationEl = h('span', { className: 'ss-chip ss-hub__location' });
    const descEl = h('p', { className: 'ss-hub__desc' });
    const intro = h('section', { className: 'ss-panel ss-hub__intro' }, [
      h('div', { className: 'ss-hub__intro-head' }, [
        h('span', { className: 'ss-hub__flower', attrs: { 'aria-hidden': 'true' } }),
        hubNameEl,
        locationEl,
      ]),
      descEl,
    ]);

    const dungeonNameEl = h('span', { className: 'ss-hub__dest-name' });
    const objectiveEl = h('span', { className: 'ss-hub__objective-text' });
    const dest = h('section', { className: 'ss-panel ss-hub__dest' }, [
      h('div', { className: 'ss-hub__dest-head' }, [
        h('span', { className: 'ss-label', text: UI_TEXT.destinationLabel }),
        dungeonNameEl,
      ]),
      h('p', { className: 'ss-hub__objective' }, [h('span', { className: 'ss-label', text: UI_TEXT.objectiveLabel }), objectiveEl]),
    ]);

    const walletNameEl = h('span', { className: 'ss-hub__wallet-name' });
    const walletAmountEl = h('b', { className: 'ss-hub__wallet-amount' });
    this.upgradesHost = h('div', { className: 'ss-hub__upgrades' });
    const shop = h('section', { className: 'ss-panel ss-hub__shop' }, [
      h('div', { className: 'ss-hub__shop-head' }, [
        h('h2', { className: 'ss-hub__shop-title', text: UI_TEXT.shopTitle }),
        h('div', { className: 'ss-hub__wallet' }, [
          h('span', { className: 'ss-label', text: UI_TEXT.walletLabel }),
          shardIcon(),
          walletAmountEl,
          walletNameEl,
        ]),
      ]),
      this.upgradesHost,
    ]);

    this.departBtn = button(
      [
        h('span', { className: 'ss-hub__depart-label', text: UI_TEXT.departButton }),
        keyCap(opts.departKeyLabel ?? UI_TEXT.departKeyDefault),
      ],
      () => this.callbacks.onDepart(),
      { className: 'ss-btn--primary ss-hub__depart-btn' },
    );
    const departHintEl = h('div', { className: 'ss-hub__depart-hint' });
    this.resetBtn = button(UI_TEXT.resetSave, () => this.confirmReset(), {
      className: 'ss-btn--ghost ss-btn--small ss-hub__reset',
    });

    const center = h('div', { className: 'ss-hub__center' }, [
      intro,
      dest,
      shop,
      h('div', { className: 'ss-hub__depart' }, [this.departBtn, departHintEl]),
      h('div', { className: 'ss-hub__footer' }, [this.resetBtn]),
    ]);

    this.columnsHost = h('div', { className: 'ss-hub__columns' });
    this.dialogueHost = h('div', { className: 'ss-hub__dialogue' });
    this.root = h('div', { className: 'ss-hub' }, [this.columnsHost, center, this.dialogueHost]);

    this.hubName = memoText(hubNameEl);
    this.location = memoText(locationEl);
    this.description = memoText(descEl);
    this.dungeonName = memoText(dungeonNameEl);
    this.objective = memoText(objectiveEl);
    this.walletName = memoText(walletNameEl);
    this.walletAmount = memoText(walletAmountEl);
    this.departHint = new Memo<string>((text) => {
      departHintEl.textContent = text;
      departHintEl.hidden = text === '';
    });
    this.busyClass = memoClass(this.root, 'is-busy');
    this.departReadyClass = memoClass(this.root, 'is-depart-ready');
    this.choosingClass = memoClass(this.root, 'is-choosing');

    parent.appendChild(this.root);
  }

  update(state: HubViewState): void {
    if (this.destroyed) return;
    this.busy = state.busy;
    this.busyClass.set(state.busy);

    this.hubName.set(state.hubName);
    this.location.set(state.location);
    this.description.set(state.description);
    this.dungeonName.set(state.dungeonName);
    this.objective.set(state.objective);
    this.walletName.set(state.currencyName);
    this.walletAmount.set(String(state.currency));

    this.syncColumns(state.characters);
    this.syncUpgrades(state.upgrades);
    // 첫 방문(모두 선택 대기)이면 [선택] 버튼을 강조한다
    this.choosingClass.set(state.characters.length > 0 && state.characters.every((c) => c.status === 'candidate'));

    this.departBtn.disabled = state.busy || !state.canDepart;
    this.departReadyClass.set(state.canDepart && !state.busy);
    this.departHint.set(state.departHint);
    this.resetBtn.disabled = state.busy;
  }

  /** 말하는 캐릭터 강조: 해당 포트레이트 true, 다른 쪽 false, null 이면 모두 보통 */
  setSpeaker(characterId: string | null): void {
    this.speakerId = characterId;
    for (const column of this.columns) {
      column.setSpeaking(characterId === null ? null : column.id === characterId);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const column of this.columns) column.destroy();
    for (const row of this.upgradeRows) row.destroy();
    this.columns = [];
    this.upgradeRows = [];
    this.root.remove();
  }

  // -------------------------------------------------------------------------

  private syncColumns(cards: readonly HubCharacterCard[]): void {
    // 허브 레이아웃은 좌/우 두 자리 (solo 2인 구성)
    const visible = cards.slice(0, 2);
    const key = visible.map((c) => c.id).join('|');
    if (key !== this.columnsKey) {
      for (const column of this.columns) column.destroy();
      this.columns = visible.map(
        (card, index) =>
          new CharacterColumn(this.columnsHost, card, index === 0 ? 'left' : 'right', {
            onSelect: (id) => {
              if (!this.busy) this.callbacks.onSelect(id);
            },
            onTalk: (id) => {
              if (!this.busy) this.callbacks.onTalk(id);
            },
          }),
      );
      this.columnsKey = key;
      // 재생성된 포트레이트에도 현재 화자 강조를 다시 적용
      if (this.speakerId !== null) this.setSpeaker(this.speakerId);
    }
    visible.forEach((card, index) => this.columns[index]?.update(card, this.busy));
  }

  private syncUpgrades(rows: readonly HubUpgradeRow[]): void {
    const key = rows.map((r) => r.id).join('|');
    if (key !== this.upgradesKey) {
      for (const row of this.upgradeRows) row.destroy();
      this.upgradeRows = rows.map(
        (row) =>
          new UpgradeRowView(this.upgradesHost, row, (id) => {
            if (!this.busy) this.callbacks.onBuy(id);
          }),
      );
      this.upgradesKey = key;
    }
    rows.forEach((row, index) => this.upgradeRows[index]?.update(row, this.busy));
  }

  private confirmReset(): void {
    if (this.busy) return;
    const ok = typeof window.confirm === 'function' ? window.confirm(UI_TEXT.resetSaveConfirm) : true;
    if (ok) this.callbacks.onResetSave();
  }
}
