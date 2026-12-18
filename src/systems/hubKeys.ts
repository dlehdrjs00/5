/**
 * 허브(물거울 찻집) 키 배치 — 키(KeyboardEvent.code) → 허브 동작 매핑을 만드는 순수 모듈.
 *
 * - 데이터 키(meta.rules.defaultKeys)를 먼저 묶고, 허브 UI 보조 키(HUB_AUX_KEYS)는 같은 배치에서 겹치지 않는 것만 더한다.
 * - 서랍 상태별로 두 배치를 만든다: room(서랍이 닫혀 있을 때) / shop(서랍이 열려 있을 때).
 * - 데이터 키가 보조 키를 가려 어떤 동작에 키가 하나도 남지 않으면 findHubKeyGaps 가 알려 준다
 *   (예: defaultKeys.interact = 'KeyQ' → 서랍을 여는 Q 가 출격 키가 되어 키보드만으로는 상점을 열 수 없다).
 * - 게임 데이터 타입만 가져온다 (Phaser·DOM·UI·씬에 의존하지 않는다). 그래서 데이터 검증(systems/DataManager)과
 *   허브 뷰모델(scenes/hubViewModel) 어디서든 순환 없이 쓸 수 있다. 입력 가드·키캡 같은 화면 로직은 hubViewModel 에 둔다.
 */
import type { Rules } from '../types/gameData';

/**
 * 허브 키보드 동작.
 * - selectPrev / selectNext: hub.selectableIds 순서의 이전/다음 캐릭터 선택 (왼쪽 열 = 이전, 오른쪽 열 = 다음)
 * - talk: 선택한 캐릭터의 허브 라인 한 줄 (초상화 클릭과 같은 경로)
 * - depart: 출격 요청 (출격 버튼과 같은 경로)
 * - openShop / closeShop: 강화 상점 서랍 열기·닫기
 * - shopPrev / shopNext / buy: 서랍 안에서 강화 항목 고르기·구매
 */
export type HubKeyAction =
  | 'selectPrev'
  | 'selectNext'
  | 'talk'
  | 'depart'
  | 'openShop'
  | 'closeShop'
  | 'shopPrev'
  | 'shopNext'
  | 'buy';

/** 동작별 키 목록 (KeyboardEvent.code) */
export type HubKeyCodes = Readonly<Record<HubKeyAction, readonly string[]>>;

/** 한 동작에 묶인 키 (첫 항목이 대표 키) */
export interface HubKeyBinding {
  readonly action: HubKeyAction;
  readonly codes: readonly string[];
}

/** 키 배치 이름 — room: 서랍이 닫혀 있을 때, shop: 서랍이 열려 있을 때 */
export type HubKeyLayoutName = 'room' | 'shop';

/**
 * 서랍 상태별 키 배치 — 같은 배치 안에서는 한 키가 한 동작에만 묶인다.
 * - room: 서랍이 닫혀 있을 때 (출격·대화·선택·서랍 열기)
 * - shop: 서랍이 열려 있을 때. 서랍 동작(구매·닫기·고르기)이 먼저 키를 차지하고, 남은 키로 대화·선택을 받는다.
 *   상호작용 키는 이 배치에서 구매(확정)이므로 서랍이 열린 채로는 출격하지 않는다.
 */
export interface HubKeyMap {
  readonly room: readonly HubKeyBinding[];
  readonly shop: readonly HubKeyBinding[];
}

/**
 * 허브 UI 보조 키 — 게임 규칙이 아닌 화면 조작 키. 데이터 키(meta.rules.defaultKeys) 뒤에 덧붙고,
 * 같은 배치에서 데이터 키와 겹치면 데이터 키가 우선한다. Tab·F1~F12 처럼 브라우저 기능과 겹치는 키는 쓰지 않는다.
 */
export const HUB_AUX_KEYS: HubKeyCodes = {
  selectPrev: ['ArrowLeft'],
  selectNext: ['ArrowRight'],
  talk: [],
  depart: [],
  openShop: ['KeyQ'],
  closeShop: ['KeyQ', 'Escape'],
  shopPrev: ['ArrowUp'],
  shopNext: ['ArrowDown'],
  buy: ['Enter', 'NumpadEnter'],
};

/** 배치별 동작 순서 — 앞의 동작이 같은 키를 먼저 차지한다 */
const ROOM_KEY_ACTIONS: readonly HubKeyAction[] = ['depart', 'talk', 'selectPrev', 'selectNext', 'openShop'];
const SHOP_KEY_ACTIONS: readonly HubKeyAction[] = ['buy', 'closeShop', 'shopPrev', 'shopNext', 'talk', 'selectPrev', 'selectNext'];

/** 배치를 살피는 순서 (findHubKeyGaps 결과 순서) */
const HUB_KEY_LAYOUTS: readonly HubKeyLayoutName[] = ['room', 'shop'];

/** 데이터 키(meta.rules.defaultKeys, move = [위, 왼쪽, 아래, 오른쪽])에서 오는 허브 동작별 키 */
export function hubDataKeys(rules: Rules): HubKeyCodes {
  const keys = rules.defaultKeys;
  const [up, left, down, right] = keys.move;
  return {
    selectPrev: [left],
    selectNext: [right],
    talk: [keys.attack],
    depart: [keys.interact],
    openShop: [],
    closeShop: [],
    shopPrev: [up],
    shopNext: [down],
    // 서랍 안의 확정 키 = 상호작용 키 (서랍이 닫혀 있으면 같은 키가 출격)
    buy: [keys.interact],
  };
}

/** 배치 하나를 만든다: 모든 동작의 데이터 키를 먼저, 그다음 보조 키를 동작 순서대로 배정한다 (이미 쓴 키는 건너뛴다) */
function buildKeyLayout(actions: readonly HubKeyAction[], data: HubKeyCodes, aux: HubKeyCodes): HubKeyBinding[] {
  const used = new Set<string>();
  const codes = new Map<HubKeyAction, string[]>();
  for (const action of actions) codes.set(action, []);
  const claim = (action: HubKeyAction, list: readonly string[]): void => {
    for (const code of list) {
      if (code.length === 0 || used.has(code)) continue;
      used.add(code);
      codes.get(action)?.push(code);
    }
  };
  for (const action of actions) claim(action, data[action]);
  for (const action of actions) claim(action, aux[action]);
  return actions.map((action) => ({ action, codes: codes.get(action) ?? [] }));
}

/** 데이터 키 + 허브 UI 보조 키로 서랍 상태별 키 배치를 만든다 */
export function buildHubKeyMap(rules: Rules, aux: HubKeyCodes = HUB_AUX_KEYS): HubKeyMap {
  const data = hubDataKeys(rules);
  return {
    room: buildKeyLayout(ROOM_KEY_ACTIONS, data, aux),
    shop: buildKeyLayout(SHOP_KEY_ACTIONS, data, aux),
  };
}

/** 배치에서 동작에 묶인 키 (그 배치에 없는 동작이면 빈 배열) */
export function hubKeyCodesOf(layout: readonly HubKeyBinding[], action: HubKeyAction): readonly string[] {
  return layout.find((binding) => binding.action === action)?.codes ?? [];
}

/** 키 → 지금 배치(서랍 열림/닫힘)의 동작 (묶인 동작이 없으면 null) */
export function hubKeyActionFor(map: HubKeyMap, code: string, shopOpen: boolean): HubKeyAction | null {
  const layout = shopOpen ? map.shop : map.room;
  return layout.find((binding) => binding.codes.includes(code))?.action ?? null;
}

/** 어느 배치에서든 허브 키인가 (씬이 브라우저 기본 동작 — 방향키 스크롤 등 — 을 막을 키) */
export function isHubKey(map: HubKeyMap, code: string): boolean {
  return hubKeyActionFor(map, code, false) !== null || hubKeyActionFor(map, code, true) !== null;
}

/** 키가 하나도 남지 않은 허브 동작 (findHubKeyGaps 결과 한 건) */
export interface HubKeyGap {
  /** 동작이 빈 배치 */
  readonly layout: HubKeyLayoutName;
  /** 키가 없는 동작 */
  readonly action: HubKeyAction;
  /** 그 배치에서 이 동작에 배정됐어야 할 허브 보조 키 (aux[action]) — 데이터 키가 먼저 차지해 빠졌다 */
  readonly auxCodes: readonly string[];
}

/**
 * 키가 하나도 남지 않은 허브 동작을 찾는다 — buildHubKeyMap(rules, aux) 의 배치(room → shop)·동작 순서대로.
 * 빈 배열이면 서랍 상태와 관계없이 모든 허브 동작을 키보드로 할 수 있다.
 * 데이터 키가 그 동작의 보조 키를 모두 차지하면 생긴다. 예: defaultKeys.interact = 'KeyQ'
 * → [{ layout: 'room', action: 'openShop', auxCodes: ['KeyQ'] }] (서랍이 닫혀 있을 때 Q 가 출격 키라 상점을 열 키가 없다).
 * 같은 키가 다른 보조 키로 남는 동작(예: 서랍 닫기 = Q·Esc 가운데 Esc)은 빈 칸이 아니다.
 */
export function findHubKeyGaps(rules: Rules, aux: HubKeyCodes = HUB_AUX_KEYS): HubKeyGap[] {
  const map = buildHubKeyMap(rules, aux);
  const gaps: HubKeyGap[] = [];
  for (const layout of HUB_KEY_LAYOUTS) {
    for (const binding of map[layout]) {
      if (binding.codes.length === 0) gaps.push({ layout, action: binding.action, auxCodes: [...aux[binding.action]] });
    }
  }
  return gaps;
}
