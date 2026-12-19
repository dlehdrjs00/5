/**
 * 허브(찻집) 화면 UI — 1280×720 디자인 좌표 기준.
 *
 * - characters[0] 은 왼쪽, characters[1] 은 오른쪽 열: 384×512 포트레이트 + 정보 카드 + [선택] 버튼.
 *   포트레이트 클릭 = onTalk (허브 라인).
 * - 가운데(x 424~856)는 캔버스 배경(창·물거울·찻상·SD 캐릭터)이 보이도록 비워 둔다.
 *   · 위쪽 현판: 허브 이름·지역 (창 위 들보 자리)
 *   · 아래 출격 안내(y 520~704): 허브 소개, 탐험지·목표, [출격](키 표시) + [강화 상점](잔액·살 수 있는 수), 안내 문구
 *   · 강화 상점 서랍: [강화 상점] 으로 열고 닫는다(닫기 버튼). 저장 초기화는 서랍 아래에 있다.
 *     서랍이 열리거나 닫히면(버튼 클릭·setShopOpen 모두) callbacks.onShopToggle 로 씬에 곧바로 알린다.
 * - 키보드 조작 표시: 씬이 넘긴 keyCaps 를 키캡으로 보여 준다 — [선택](왼쪽 열 = 이전, 오른쪽 열 = 다음 키),
 *   선택한 카드의 대화 키, [강화 상점] 열기 키, 서랍의 닫기·고르기·강화 키. 키 처리 자체는 씬(HubScene)이 한다.
 *   서랍 안 키보드 커서는 setShopFocus 로 받은 항목에 is-focused 로 표시한다.
 * - dialogueHost: 화면 하단(y 520~704)에 겹치는 대화창 컨테이너 (대화 중에는 출격 안내를 덮는다).
 * - busy = true 면 모든 버튼과 포트레이트 클릭을 막는다.
 * - 게임 데이터는 직접 읽지 않고 HubViewState 만 렌더링한다.
 */
import type { ReturnOutcome } from '../types/gameData';
import type { HubCharacterCard, HubCharacterStatus, HubUpgradeRow, HubViewCallbacks, HubViewState } from './uiTypes';
import { PortraitFrame } from './PortraitFrame';
import { DEFAULT_EXPRESSION } from './expressionRegistry';
import { expressionUrl, onExpressionReady, preloadExpressions } from './portraitExpressions';
import type { DomChild } from './dom';
import { Memo, button, h, keyCap, memoAttr, memoClass, memoHidden, memoText, setStyle, shardIcon } from './dom';
import { UI_TEXT, formatText } from './strings';
// 터치 표시 모드(#app[data-input="touch"])의 찻집·대화·결과 배치 — 키보드·마우스 표시는 ui.css 그대로
import './hubTouch.css';

/**
 * 화면에 키캡으로 보여 줄 허브 키 라벨 (씬이 데이터 키 + 허브 UI 보조 키로 만든다).
 * 한 동작의 대체 키는 UI_TEXT.keyAltJoin 으로 잇는다 (예: [A]/[←]). 빈 배열이면 그 자리에 키캡을 그리지 않는다.
 */
export interface HubKeyCaps {
  /** 왼쪽 열 [선택] — 이전 캐릭터 */
  selectPrev: readonly string[];
  /** 오른쪽 열 [선택] — 다음 캐릭터 */
  selectNext: readonly string[];
  /** 선택한 캐릭터와 대화 (선택한 카드에 표시) */
  talk: readonly string[];
  /** [강화 상점] 서랍 열기 */
  openShop: readonly string[];
  /** 서랍 닫기 */
  closeShop: readonly string[];
  /** 서랍 안 위·아래 고르기 */
  shopPrev: readonly string[];
  shopNext: readonly string[];
  /** 서랍 안 고른 항목 강화 */
  buy: readonly string[];
}

export interface HubViewOptions {
  /** 출격 버튼 키 라벨 (예: 데이터 defaultKeys.interact 의 표시 라벨). 기본 UI_TEXT.departKeyDefault */
  departKeyLabel?: string;
  /** 키보드 조작 키캡 (없으면 출격 키 외의 키캡을 그리지 않는다) */
  keyCaps?: HubKeyCaps;
}

/** 키캡이 없는 기본값 */
const NO_KEY_CAPS: HubKeyCaps = {
  selectPrev: [],
  selectNext: [],
  talk: [],
  openShop: [],
  closeShop: [],
  shopPrev: [],
  shopNext: [],
  buy: [],
};

/** 귀환 정산 배너 (허브 입장 시 1회 — 씬이 GameSession.consumePendingReturn 결과로 만든다) */
export interface HubReturnBanner {
  outcome: ReturnOutcome;
  /** 머리표 (예: '귀환 정산') */
  label: string;
  /** 예: '탐험 성공' */
  title: string;
  /** 예: '소하는 무사히 물거울 찻집으로 돌아왔다' */
  line: string;
  currencyName: string;
  /** 이번 귀환으로 지갑에 들어간 양 */
  granted: number;
  /** 예: '보유 16' */
  wallet: string;
  /** 예: '정리한 전투 방 4 / 5' */
  rooms: string;
  /** 돌아온 캐릭터 강조색 (없으면 기본 테두리) */
  accent: string | null;
}

/** 허브 포트레이트 이미지 영역 가로 (192×256 의 2배) */
const HUB_PORTRAIT_WIDTH = 384;
/** 레벨 칸(■□) 표시 최대 개수 — 이보다 크면 숫자만 표시 */
const MAX_LEVEL_PIPS = 10;

/** 상점 레벨 표기 (예: 'Lv 2/5') */
export function formatUpgradeLevel(level: number, maxLevel: number): string {
  return formatText('{prefix} {level}/{max}', { prefix: UI_TEXT.levelPrefix, level, max: maxLevel });
}

/**
 * 한 동작의 키캡 묶음 (예: [A]/[←]). data-hub-key = 동작 이름 (E2E·스타일 훅).
 * 라벨이 없으면 빈 묶음을 숨긴 채로 돌려준다.
 */
function keyCapGroup(action: string, labels: readonly string[]): HTMLElement {
  const children: DomChild[] = [];
  labels.forEach((label, index) => {
    if (index > 0) children.push(h('span', { className: 'ss-hub__key-or', text: UI_TEXT.keyAltJoin }));
    children.push(keyCap(label, 'ss-key--small'));
  });
  const group = h('span', { className: 'ss-hub__keycaps', dataset: { hubKey: action }, attrs: { 'aria-hidden': 'true' } }, children);
  group.hidden = labels.length === 0;
  return group;
}

interface ColumnCallbacks {
  onSelect(characterId: string): void;
  onTalk(characterId: string): void;
}

/** 캐릭터 열의 키캡 라벨 */
interface ColumnKeys {
  /** 이 열을 고르는 키 (왼쪽 열 = 이전, 오른쪽 열 = 다음) */
  select: readonly string[];
  /** 대화 키 (선택한 열에만 보인다) */
  talk: readonly string[];
}

/** 캐릭터 한 명의 열 (포트레이트 + 정보 카드) */
class CharacterColumn {
  readonly id: string;
  readonly el: HTMLElement;
  readonly portrait: PortraitFrame;
  private baseUrl = '';
  private expression = DEFAULT_EXPRESSION;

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
  private readonly selectKeysHidden: Memo<boolean>;
  private readonly talkKeyHidden: Memo<boolean>;
  private readonly keys: ColumnKeys;
  private readonly selectedClass: Memo<boolean>;
  private readonly statusAttr: Memo<string | null>;
  private busy = false;
  private status: HubCharacterStatus = 'candidate';

  constructor(
    parent: HTMLElement,
    card: HubCharacterCard,
    side: 'left' | 'right',
    callbacks: ColumnCallbacks,
    keys: ColumnKeys,
  ) {
    this.keys = keys;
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
      // 하단까지 이어지는 LD를 3:4 프레임에 붙인다. 정수 배율로 내리면 다리 아래가 뜬다.
      pixelScale: 'fill',
    });
    // 허브 화면의 click 캡처에서 탭 가드를 적용할 세 가지 확정 동작만 표시한다.
    this.portrait.el.dataset.hubConfirm = 'talk';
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

    // [선택] 버튼: 문구 + 이 열을 고르는 키 (선택된 열은 '선택됨'만)
    const selectLabelEl = h('span', { className: 'ss-hub__select-label' });
    const selectKeysEl = keyCapGroup(side === 'left' ? 'selectPrev' : 'selectNext', keys.select);
    this.selectBtn = button([selectLabelEl, selectKeysEl], () => callbacks.onSelect(this.id), { className: 'ss-hub__select' });
    // 선택한 카드에만 보이는 대화 키 안내 (초상화 클릭과 같은 동작)
    const talkKeyEl = h('span', { className: 'ss-hub__talk-key' }, [
      keyCapGroup('talk', keys.talk),
      h('span', { className: 'ss-hub__talk-key-label', text: UI_TEXT.hubKeyTalk }),
    ]);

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
      talkKeyEl,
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
    this.selectLabel = memoText(selectLabelEl);
    this.selectKeysHidden = memoHidden(selectKeysEl);
    this.talkKeyHidden = memoHidden(talkKeyEl);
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
    // 저장 동기화 등으로 카드를 다시 그려도 재생 중인 표정은 유지한다.
    if (this.baseUrl !== card.portraitUrl) {
      this.baseUrl = card.portraitUrl;
      this.showExpression(false);
    }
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
    this.selectKeysHidden.set(selected || this.keys.select.length === 0);
    this.talkKeyHidden.set(!selected || this.keys.talk.length === 0);
    this.selectBtn.disabled = busy || selected;
    this.selectedClass.set(selected);
    this.statusAttr.set(this.status);
  }

  setSpeaking(speaking: boolean | null, expression: string): void {
    this.portrait.setSpeaking(speaking);
    this.expression = speaking ? expression : DEFAULT_EXPRESSION;
    this.showExpression(speaking !== null);
  }

  refreshPendingExpression(): void {
    if (this.portrait.el.dataset.expression !== this.expression) this.showExpression(true);
  }

  private showExpression(animate: boolean): void {
    const url = expressionUrl(this.id, this.expression, this.baseUrl);
    const actual = url === this.baseUrl ? DEFAULT_EXPRESSION : this.expression;
    this.portrait.el.dataset.expression = actual;
    this.portrait.setPortraitUrl(url, animate && actual === this.expression);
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
  private readonly shortClass: Memo<boolean>;
  private readonly focusedClass: Memo<boolean>;

  constructor(parent: HTMLElement, row: HubUpgradeRow, onBuy: (id: string) => void) {
    this.id = row.id;
    const nameEl = h('span', { className: 'ss-hub__upgrade-name' });
    const levelEl = h('span', { className: 'ss-hub__upgrade-level' });
    this.pipsEl = h('span', { className: 'ss-pips', attrs: { 'aria-hidden': 'true' } });
    const descEl = h('div', { className: 'ss-hub__upgrade-desc' });
    const effectEl = h('div', { className: 'ss-hub__upgrade-effect' });
    this.buyBtn = button('', () => onBuy(this.id), { className: 'ss-hub__buy' });
    this.buyBtn.dataset.hubConfirm = 'buy';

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
    this.shortClass = memoClass(this.el, 'is-short');
    this.focusedClass = memoClass(this.el, 'is-focused');

    parent.appendChild(this.el);
  }

  /** 키보드 커서가 이 항목에 있는가 (서랍 안에서만 보인다) */
  setFocused(focused: boolean): void {
    this.focusedClass.set(focused);
  }

  update(row: HubUpgradeRow, busy: boolean): void {
    const maxed = row.nextCost === null;
    this.name.set(row.name);
    this.level.set(formatUpgradeLevel(row.level, row.maxLevel));
    this.pips.set(`${row.level}/${row.maxLevel}`);
    this.description.set(row.description);
    this.effect.set(row.effectText);
    this.buyContent.set(maxed ? 'max' : String(row.nextCost));
    // 재화가 부족하거나 최대 강화여도 누를 수는 있다 — 씬이 실패 사유(부족분·최대 강화)를 알림으로 보여 준다
    this.buyBtn.disabled = busy;
    this.shortClass.set(!maxed && !row.canBuy);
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
  private readonly shopEl: HTMLElement;
  private readonly shopToggle: HTMLButtonElement;
  private readonly shopCloseBtn: HTMLButtonElement;
  private readonly toggleAmount: Memo<string>;
  private readonly toggleAmountEl: HTMLElement;
  private readonly shopBadge: Memo<number>;
  private readonly shopOpenClass: Memo<boolean>;
  private readonly affordableClass: Memo<boolean>;
  private readonly busyClass: Memo<boolean>;
  private readonly departReadyClass: Memo<boolean>;
  private readonly choosingClass: Memo<boolean>;
  private readonly walletAmountEl: HTMLElement;
  private readonly keyCaps: HubKeyCaps;
  private shopOpen = false;
  /** 서랍 안 키보드 커서가 놓인 강화 id (없으면 null) */
  private focusedUpgradeId: string | null = null;
  private readonly returnEl: HTMLElement;
  private readonly returnLabelEl: HTMLElement;
  private readonly returnTitleEl: HTMLElement;
  private readonly returnLineEl: HTMLElement;
  private readonly returnAmountEl: HTMLElement;
  private readonly returnCurrencyEl: HTMLElement;
  private readonly returnWalletEl: HTMLElement;
  private readonly returnRoomsEl: HTMLElement;
  private lastWallet: number | null = null;
  private busy = false;
  private speakerId: string | null = null;
  private speakerExpression = DEFAULT_EXPRESSION;
  private readonly unsubscribeExpressions: () => void;
  private destroyed = false;

  constructor(parent: HTMLElement, callbacks: HubViewCallbacks, opts: HubViewOptions = {}) {
    this.callbacks = callbacks;
    this.keyCaps = opts.keyCaps ?? NO_KEY_CAPS;
    // 디코드 중에 스킵하거나 화자가 바뀌었을 수 있다. 현재 행에서 기다리는 표정만 갱신한다.
    this.unsubscribeExpressions = onExpressionReady(() => {
      for (const column of this.columns) column.refreshPendingExpression();
    });
    void preloadExpressions();

    // ── 위쪽 현판: 허브 이름·지역 (창 위 들보 자리 — 창 안의 하늘·해·무지개를 가리지 않는다) ──
    const hubNameEl = h('h1', { className: 'ss-hub__hub-name' });
    const locationEl = h('span', { className: 'ss-chip ss-hub__location' });
    const top = h('div', { className: 'ss-hub__top' }, [
      h('section', { className: 'ss-panel ss-hub__intro' }, [
        h('span', { className: 'ss-hub__flower', attrs: { 'aria-hidden': 'true' } }),
        hubNameEl,
        locationEl,
      ]),
    ]);

    // ── 아래 가운데 출격 안내: 허브 소개 → 탐험지·목표 → [출격][강화 상점] → 안내 문구 ──
    const descEl = h('p', { className: 'ss-hub__desc' });
    const dungeonNameEl = h('span', { className: 'ss-hub__dest-name' });
    const objectiveEl = h('span', { className: 'ss-hub__objective-text' });
    this.departBtn = button(
      [
        h('span', { className: 'ss-hub__depart-label', text: UI_TEXT.departButton }),
        keyCap(opts.departKeyLabel ?? UI_TEXT.departKeyDefault),
      ],
      () => this.callbacks.onDepart(),
      { className: 'ss-btn--primary ss-hub__depart-btn' },
    );
    this.departBtn.dataset.hubConfirm = 'depart';
    this.toggleAmountEl = h('b', { className: 'ss-hub__shop-toggle-amount' });
    const badgeEl = h('span', { className: 'ss-hub__shop-badge' });
    this.shopToggle = button(
      [
        h('span', { className: 'ss-hub__shop-toggle-label', text: UI_TEXT.shopTitle }),
        h('span', { className: 'ss-hub__shop-toggle-wallet' }, [shardIcon(), this.toggleAmountEl]),
        keyCapGroup('openShop', this.keyCaps.openShop),
        badgeEl,
      ],
      () => this.setShopOpen(!this.shopOpen),
      { className: 'ss-hub__shop-toggle' },
    );
    this.shopToggle.setAttribute('aria-expanded', 'false');
    const departHintEl = h('div', { className: 'ss-hub__depart-hint' });
    const brief = h('section', { className: 'ss-panel ss-hub__brief' }, [
      descEl,
      h('div', { className: 'ss-hub__dest-head' }, [
        h('span', { className: 'ss-label', text: UI_TEXT.destinationLabel }),
        dungeonNameEl,
      ]),
      h('p', { className: 'ss-hub__objective' }, [h('span', { className: 'ss-label', text: UI_TEXT.objectiveLabel }), objectiveEl]),
      h('div', { className: 'ss-hub__actions' }, [this.departBtn, this.shopToggle]),
      departHintEl,
    ]);

    // ── 강화 상점 서랍 (출격 안내 위로 열린다 — 닫혀 있을 때는 배경을 가리지 않는다) ──
    const walletNameEl = h('span', { className: 'ss-hub__wallet-name' });
    const walletAmountEl = h('b', { className: 'ss-hub__wallet-amount' });
    this.walletAmountEl = walletAmountEl;
    // data-touch-scroll: 터치 표시 모드에서 목록이 서랍보다 길어지면 이 목록만 세로로 끌어 스크롤한다 (구매는 버튼 click 뿐)
    this.upgradesHost = h('div', { className: 'ss-hub__upgrades', dataset: { touchScroll: '' } });
    this.shopCloseBtn = button(
      [h('span', { text: UI_TEXT.shopClose }), keyCapGroup('closeShop', this.keyCaps.closeShop)],
      () => this.setShopOpen(false),
      { className: 'ss-btn--ghost ss-btn--small ss-hub__shop-close' },
    );
    this.resetBtn = button(UI_TEXT.resetSave, () => this.confirmReset(), {
      className: 'ss-btn--ghost ss-btn--small ss-hub__reset',
    });
    this.shopEl = h('section', { className: 'ss-panel ss-hub__shop', attrs: { 'aria-hidden': 'true' } }, [
      h('div', { className: 'ss-hub__shop-head' }, [
        h('h2', { className: 'ss-hub__shop-title', text: UI_TEXT.shopTitle }),
        h('div', { className: 'ss-hub__wallet' }, [
          h('span', { className: 'ss-label', text: UI_TEXT.walletLabel }),
          shardIcon(),
          walletAmountEl,
          walletNameEl,
        ]),
        this.shopCloseBtn,
      ]),
      this.upgradesHost,
      h('div', { className: 'ss-hub__shop-foot' }, [this.buildShopKeyLegend(), this.resetBtn]),
    ]);

    // 귀환 정산 배너 (showReturnBanner 로 채워 보여 준다)
    this.returnLabelEl = h('span', { className: 'ss-hub__return-label' });
    this.returnTitleEl = h('strong', { className: 'ss-hub__return-title' });
    this.returnLineEl = h('p', { className: 'ss-hub__return-line' });
    this.returnAmountEl = h('b', { className: 'ss-hub__return-amount' });
    this.returnCurrencyEl = h('span', { className: 'ss-hub__return-currency' });
    this.returnWalletEl = h('span', { className: 'ss-hub__return-meta' });
    this.returnRoomsEl = h('span', { className: 'ss-hub__return-meta' });
    this.returnEl = h('section', { className: 'ss-panel ss-hub__return', attrs: { role: 'status', 'aria-live': 'polite' } }, [
      h('div', { className: 'ss-hub__return-head' }, [this.returnLabelEl, this.returnTitleEl]),
      this.returnLineEl,
      h('div', { className: 'ss-hub__return-grant' }, [
        shardIcon('ss-shard--large'),
        this.returnAmountEl,
        this.returnCurrencyEl,
      ]),
      h('div', { className: 'ss-hub__return-foot' }, [this.returnWalletEl, this.returnRoomsEl]),
    ]);

    this.columnsHost = h('div', { className: 'ss-hub__columns' });
    this.dialogueHost = h('div', { className: 'ss-hub__dialogue' });
    this.root = h('div', { className: 'ss-hub' }, [
      this.columnsHost,
      top,
      brief,
      this.shopEl,
      this.returnEl,
      this.dialogueHost,
    ]);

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
    this.toggleAmount = memoText(this.toggleAmountEl);
    this.shopBadge = new Memo<number>((count) => {
      badgeEl.textContent = String(count);
      badgeEl.hidden = count <= 0;
      const tip = count > 0 ? formatText(UI_TEXT.shopAffordable, { count }) : UI_TEXT.shopTitle;
      if (this.shopToggle.title !== tip) this.shopToggle.title = tip;
    });
    this.shopOpenClass = memoClass(this.root, 'is-shop-open');
    this.affordableClass = memoClass(this.root, 'has-affordable');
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
    this.toggleAmount.set(String(state.currency));
    this.flashWallet(state.currency);

    this.syncColumns(state.characters);
    this.syncUpgrades(state.upgrades);
    // 첫 방문(모두 선택 대기)이면 [선택] 버튼을 강조한다
    this.choosingClass.set(state.characters.length > 0 && state.characters.every((c) => c.status === 'candidate'));

    // 지금 살 수 있는 강화 수 → [강화 상점] 배지 (서랍이 닫혀 있어도 알 수 있게)
    const affordable = state.upgrades.filter((row) => row.canBuy && row.nextCost !== null).length;
    this.shopBadge.set(affordable);
    this.affordableClass.set(affordable > 0);
    this.shopToggle.disabled = state.busy;
    this.shopCloseBtn.disabled = state.busy;

    this.departBtn.disabled = state.busy || !state.canDepart;
    this.departReadyClass.set(state.canDepart && !state.busy);
    this.departHint.set(state.departHint);
    this.resetBtn.disabled = state.busy;
  }

  /**
   * 강화 상점 서랍을 열고 닫는다 (열면 귀환 정산 배너는 접는다). [강화 상점]·닫기 버튼도 이 경로로 여닫는다.
   * 상태가 바뀌면 서랍·배너 상태를 모두 바꾼 뒤 callbacks.onShopToggle 로 알린다 — 씬이 같은 태스크 안에서
   * 서랍 상태에 딸린 표시(data-depart-key)를 다시 맞춘다. 파괴된 뒤이거나 이미 같은 상태면 아무것도 하지 않는다.
   */
  setShopOpen(open: boolean): void {
    if (this.destroyed || this.shopOpen === open) return;
    this.shopOpen = open;
    this.shopOpenClass.set(open);
    this.shopToggle.setAttribute('aria-expanded', String(open));
    this.shopEl.setAttribute('aria-hidden', String(!open));
    if (open) this.hideReturnBanner();
    this.callbacks.onShopToggle?.(open);
  }

  /** 강화 상점 서랍이 열려 있는가 */
  get isShopOpen(): boolean {
    return this.shopOpen;
  }

  /** 귀환 정산 배너가 떠 있는가 (hideReturnBanner 전까지 true) */
  get isReturnBannerVisible(): boolean {
    return this.returnEl.classList.contains('is-visible');
  }

  /** 서랍 안 키보드 커서를 놓을 강화 항목 (null 이면 커서 없음) */
  setShopFocus(upgradeId: string | null): void {
    if (this.destroyed) return;
    this.focusedUpgradeId = upgradeId;
    for (const row of this.upgradeRows) row.setFocused(row.id === upgradeId);
  }

  /** 말하는 캐릭터 강조: 해당 포트레이트 true, 다른 쪽 false, null 이면 모두 보통 */
  setSpeaker(characterId: string | null, expression = DEFAULT_EXPRESSION): void {
    this.speakerId = characterId;
    this.speakerExpression = expression;
    for (const column of this.columns) {
      column.setSpeaking(characterId === null ? null : column.id === characterId, expression);
    }
  }

  /** 귀환 정산 배너를 보여 준다 (hideReturnBanner 를 부를 때까지 유지) */
  showReturnBanner(banner: HubReturnBanner): void {
    if (this.destroyed) return;
    this.returnLabelEl.textContent = banner.label;
    this.returnTitleEl.textContent = banner.title;
    this.returnLineEl.textContent = banner.line;
    this.returnAmountEl.textContent = `+${banner.granted}`;
    this.returnCurrencyEl.textContent = banner.currencyName;
    this.returnWalletEl.textContent = banner.wallet;
    this.returnRoomsEl.textContent = banner.rooms;
    this.returnEl.dataset.outcome = banner.outcome;
    setStyle(this.returnEl, '--accent', banner.accent);
    this.returnEl.classList.add('is-visible');
  }

  /** 귀환 정산 배너를 서서히 감춘다 */
  hideReturnBanner(): void {
    this.returnEl.classList.remove('is-visible');
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribeExpressions();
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
          new CharacterColumn(
            this.columnsHost,
            card,
            index === 0 ? 'left' : 'right',
            {
              onSelect: (id) => {
                if (!this.busy) this.callbacks.onSelect(id);
              },
              onTalk: (id) => {
                if (!this.busy) this.callbacks.onTalk(id);
              },
            },
            {
              select: index === 0 ? this.keyCaps.selectPrev : this.keyCaps.selectNext,
              talk: this.keyCaps.talk,
            },
          ),
      );
      this.columnsKey = key;
      // 재생성된 포트레이트에도 현재 화자 강조를 다시 적용
      if (this.speakerId !== null) this.setSpeaker(this.speakerId, this.speakerExpression);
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
      for (const row of this.upgradeRows) row.setFocused(row.id === this.focusedUpgradeId);
    }
    rows.forEach((row, index) => this.upgradeRows[index]?.update(row, this.busy));
  }

  /** 지갑 잔액이 바뀌면 숫자(상점 머리·[강화 상점] 버튼)를 한 번 튀게 한다 (늘면 is-gain, 줄면 is-spend) */
  private flashWallet(amount: number): void {
    const previous = this.lastWallet;
    this.lastWallet = amount;
    if (previous === null || previous === amount) return;
    const cls = amount > previous ? 'is-gain' : 'is-spend';
    for (const el of [this.walletAmountEl, this.toggleAmountEl]) {
      el.classList.remove('is-gain', 'is-spend');
      // 리플로우 후 다시 붙여 애니메이션을 재시작
      void el.offsetWidth;
      el.classList.add(cls);
    }
  }

  /** 서랍 아래 키 안내: [위]/[아래] 고르기 · [확정] 강화 (키가 없는 항목은 그리지 않는다) */
  private buildShopKeyLegend(): HTMLElement {
    const caps = this.keyCaps;
    const items: HTMLElement[] = [];
    if (caps.shopPrev.length > 0 || caps.shopNext.length > 0) {
      items.push(
        h('span', { className: 'ss-hub__keys-item' }, [
          keyCapGroup('shopPrev', caps.shopPrev),
          keyCapGroup('shopNext', caps.shopNext),
          h('span', { className: 'ss-hub__keys-label', text: UI_TEXT.hubKeyShopMove }),
        ]),
      );
    }
    if (caps.buy.length > 0) {
      items.push(
        h('span', { className: 'ss-hub__keys-item' }, [
          keyCapGroup('buy', caps.buy),
          h('span', { className: 'ss-hub__keys-label', text: UI_TEXT.hubKeyShopBuy }),
        ]),
      );
    }
    const legend = h('div', { className: 'ss-hub__keys' }, items);
    legend.hidden = items.length === 0;
    return legend;
  }

  private confirmReset(): void {
    if (this.busy) return;
    const ok = typeof window.confirm === 'function' ? window.confirm(UI_TEXT.resetSaveConfirm) : true;
    if (ok) this.callbacks.onResetSave();
  }
}
