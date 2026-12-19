/**
 * 허브 키보드 조작(키 → 허브 동작 배치·해석)과 확정 키 입력 가드 — hubViewModel 의 순수 함수.
 * - 확정 키 가드(idle 뒤 settleMs·귀환 정산 배너)와 출격 키 조용한 구간(departQuietMs): 결과 화면·대사부터 이어진
 *   출격 키 연타는 가드·배너가 끝난 뒤에도 출격하지 않고, 손을 멈췄다가 새로 누른 키만 출격한다.
 * - 키캡 라벨(hubKeyCaps): 본체 Enter 와 숫자패드 Enter 가 한 동작에 함께 묶이면 Enter 키캡 하나, 따로 묶이면 Enter / NumEnter 로
 *   구분한다 (HUB_KEYCAP_TWINS). 「키캡에 보이는 라벨의 키를 누르면 그 동작이 실행된다」의 전수 확인은 tests/systems.keyLabel.test.ts.
 * - data-depart-key(departKeyReady)는 선택한 캐릭터가 있을 때만 ready 다 (키 해석 resolveHubKey·pressHubKey 는 선택 여부를 보지 않는다).
 * - 서랍 여닫기와 data-depart-key: 서랍만 열고 닫은 같은 시각의 값(열림 = wait·구매, 닫힘 = ready·출격)과, 서랍이 열리거나
 *   닫힌 직후 HubView 가 씬에 알려(onShopToggle) 같은 태스크 안에 속성을 다시 맞추는 연결 — 버튼 클릭 경로 포함.
 * - 허브 대사 진행 키(대화창 기본 진행 키 + 데이터 상호작용·공격 키)와 HubScene 연결.
 * - 구매 입력 연결과 구매 취소 뒤 조용한 구간(HUB_INPUT_GUARD.buyChangedQuietMs — buyInputQuiet): 값 버튼·서랍 안 구매 키가
 *   같은 handleBuy 로 마지막으로 그린 행(shownUpgrades)을 넘기고, 취소 안내 직후의 빠른 다음 구매 입력은 버린다
 *   (구매 판단과 가드 흐름은 tests/scene.hubShopTerms.test.ts).
 * 기대 키는 데이터(meta.rules.defaultKeys)와 허브 UI 보조 키 상수(HUB_AUX_KEYS)에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, Rules } from '../src/types/gameData';
import { DataManager } from '../src/systems/DataManager';
import { keyLabel } from '../src/systems/InputManager';
import { DIALOGUE_DEFAULT_ADVANCE_CODES } from '../src/ui/DialogueBox';
import type { HubKeyAction, HubKeyBinding, HubKeyState } from '../src/scenes/hubViewModel';
import {
  HUB_AUX_KEYS,
  HUB_INPUT_GUARD,
  HUB_KEYCAP_TWINS,
  buildHubKeyMap,
  buyInputQuiet,
  departKeyAllowed,
  departKeyQuiet,
  departKeyReady,
  hubCharacters,
  hubDialogueAdvanceCodes,
  hubInputSettled,
  hubKeyActionFor,
  hubKeyCaps,
  hubKeyCodesOf,
  isHubKey,
  pressHubKey,
  resolveHubKey,
  stepCharacterSelection,
  stepShopFocus,
} from '../src/scenes/hubViewModel';

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}

// @types/node 없이 타입 검사를 통과하도록 지정자를 상수로 두고 동적 import 한다 (테스트는 node 환경)
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;

const data: Readonly<GameData> = new DataManager(raw).data;
const rules = data.meta.rules;
const keys = rules.defaultKeys;
const [UP, LEFT, DOWN, RIGHT] = keys.move;
const GUARD = HUB_INPUT_GUARD.settleMs;
const QUIET = HUB_INPUT_GUARD.departQuietMs;
const IDLE_AT = 1000;
/** 귀환 정산 배너가 idle 진입 뒤 사라지기까지 (HubScene 연출 값 HUB_FX.returnBannerHoldMs) */
const BANNER_HOLD_MS = 2400;
const map = buildHubKeyMap(rules);

/** 서랍 닫힘 배치의 동작 / 서랍 열림 배치의 동작 */
const ROOM_ACTIONS: readonly HubKeyAction[] = ['depart', 'talk', 'selectPrev', 'selectNext', 'openShop'];
const SHOP_ACTIONS: readonly HubKeyAction[] = ['buy', 'closeShop', 'shopPrev', 'shopNext', 'talk', 'selectPrev', 'selectNext'];

function uniq(codes: readonly string[]): string[] {
  return codes.filter((code, index) => codes.indexOf(code) === index);
}

/** 가드가 막 끝난 idle 상태 (서랍 닫힘·배너 없음) */
function state(partial: Partial<HubKeyState> = {}): HubKeyState {
  return { idleSinceMs: IDLE_AT, nowMs: IDLE_AT + GUARD, shopOpen: false, returnBannerVisible: false, ...partial };
}

function allCodes(layout: readonly HubKeyBinding[]): string[] {
  return layout.flatMap((binding) => [...binding.codes]);
}

function withKeys(patch: Partial<Rules['defaultKeys']>): Rules {
  return { ...rules, defaultKeys: { ...keys, ...patch } };
}

describe('허브 키 배치: 데이터 키 + 허브 UI 보조 키', () => {
  it('서랍 닫힘: 상호작용 = 출격, 공격 = 대화, 이동 왼쪽/오른쪽 + ←/→ = 이전/다음 선택, Q = 서랍 열기', () => {
    expect(map.room.map((binding) => binding.action)).toEqual(ROOM_ACTIONS);
    expect(hubKeyCodesOf(map.room, 'depart')).toEqual([keys.interact]);
    expect(hubKeyCodesOf(map.room, 'talk')).toEqual([keys.attack]);
    expect(hubKeyCodesOf(map.room, 'selectPrev')).toEqual(uniq([LEFT, ...HUB_AUX_KEYS.selectPrev]));
    expect(hubKeyCodesOf(map.room, 'selectNext')).toEqual(uniq([RIGHT, ...HUB_AUX_KEYS.selectNext]));
    expect(hubKeyCodesOf(map.room, 'openShop')).toEqual([...HUB_AUX_KEYS.openShop]);
    // 서랍 동작은 닫힘 배치에 없다
    for (const action of ['buy', 'closeShop', 'shopPrev', 'shopNext'] as const) {
      expect(hubKeyCodesOf(map.room, action)).toEqual([]);
    }
    expect(hubKeyActionFor(map, keys.interact, false)).toBe('depart');
    expect(hubKeyActionFor(map, keys.attack, false)).toBe('talk');
    expect(hubKeyActionFor(map, LEFT, false)).toBe('selectPrev');
    expect(hubKeyActionFor(map, 'ArrowRight', false)).toBe('selectNext');
    expect(hubKeyActionFor(map, 'KeyQ', false)).toBe('openShop');
    expect(hubKeyActionFor(map, 'Enter', false)).toBeNull();
    expect(hubKeyActionFor(map, UP, false)).toBeNull();
  });

  it('서랍 열림: 상호작용·Enter = 고른 항목 강화(출격 없음), 이동 위/아래 + ↑/↓ = 고르기, Q·Esc = 닫기, 대화·선택은 그대로', () => {
    expect(map.shop.map((binding) => binding.action)).toEqual(SHOP_ACTIONS);
    expect(hubKeyCodesOf(map.shop, 'buy')).toEqual(uniq([keys.interact, ...HUB_AUX_KEYS.buy]));
    expect(hubKeyCodesOf(map.shop, 'shopPrev')).toEqual(uniq([UP, ...HUB_AUX_KEYS.shopPrev]));
    expect(hubKeyCodesOf(map.shop, 'shopNext')).toEqual(uniq([DOWN, ...HUB_AUX_KEYS.shopNext]));
    expect(hubKeyCodesOf(map.shop, 'closeShop')).toEqual([...HUB_AUX_KEYS.closeShop]);
    expect(hubKeyCodesOf(map.shop, 'depart')).toEqual([]);
    expect(hubKeyActionFor(map, keys.interact, true)).toBe('buy');
    expect(hubKeyActionFor(map, 'NumpadEnter', true)).toBe('buy');
    expect(hubKeyActionFor(map, DOWN, true)).toBe('shopNext');
    expect(hubKeyActionFor(map, 'ArrowUp', true)).toBe('shopPrev');
    expect(hubKeyActionFor(map, 'Escape', true)).toBe('closeShop');
    expect(hubKeyActionFor(map, 'KeyQ', true)).toBe('closeShop');
    expect(hubKeyActionFor(map, keys.attack, true)).toBe('talk');
    expect(hubKeyActionFor(map, RIGHT, true)).toBe('selectNext');
    // 서랍이 열린 동안 어떤 키도 출격으로 해석되지 않는다
    for (const code of allCodes(map.shop)) expect(hubKeyActionFor(map, code, true)).not.toBe('depart');
  });

  it('현재 데이터에서 모든 허브 동작에 키가 하나 이상 있고, 같은 배치 안에서 한 키는 한 동작에만 묶인다', () => {
    for (const layout of [map.room, map.shop]) {
      for (const binding of layout) expect(binding.codes.length, binding.action).toBeGreaterThan(0);
      const codes = allCodes(layout);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it('데이터 키가 보조 키와 겹치면 데이터 키가 우선하고 보조 키는 그 배치에서 빠진다', () => {
    const conflict = buildHubKeyMap(withKeys({ attack: 'KeyQ', interact: 'Enter' }));
    expect(hubKeyCodesOf(conflict.room, 'talk')).toEqual(['KeyQ']);
    expect(hubKeyCodesOf(conflict.room, 'openShop')).toEqual([]);
    expect(hubKeyCodesOf(conflict.room, 'depart')).toEqual(['Enter']);
    expect(hubKeyCodesOf(conflict.shop, 'buy')).toEqual(['Enter', 'NumpadEnter']);
    expect(hubKeyCodesOf(conflict.shop, 'closeShop')).toEqual(['Escape']);
    expect(hubKeyCodesOf(conflict.shop, 'talk')).toEqual(['KeyQ']);
    // 이동 키를 방향키로 바꿔도 중복 없이 한 번만 묶인다
    const arrows = buildHubKeyMap(withKeys({ move: ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] }));
    expect(hubKeyCodesOf(arrows.room, 'selectPrev')).toEqual(['ArrowLeft']);
    expect(hubKeyCodesOf(arrows.shop, 'shopNext')).toEqual(['ArrowDown']);
  });

  it('isHubKey: 어느 배치든 묶인 키만 true (스킬 키·Tab·Space 는 허브에서 쓰지 않는다)', () => {
    for (const code of [...allCodes(map.room), ...allCodes(map.shop)]) expect(isHubKey(map, code)).toBe(true);
    expect(isHubKey(map, keys.skill)).toBe(false);
    expect(isHubKey(map, 'Tab')).toBe(false);
    expect(isHubKey(map, 'Space')).toBe(false);
  });

  it('키캡 라벨: 동작별 대체 키를 표시 라벨로 (대표 키와 함께 묶인 짝 키는 대표 키의 키캡 하나로 — Enter/NumpadEnter)', () => {
    const caps = hubKeyCaps(map, keyLabel);
    /** 키캡에 보일 라벨: 같은 동작에 대표 키와 함께 묶인 짝 키(HUB_KEYCAP_TWINS)는 대표 키의 키캡이 대신한다 */
    const labels = (codes: readonly string[]): string[] => {
      const folded = HUB_KEYCAP_TWINS.filter((pair) => codes.includes(pair.primary)).flatMap((pair) => pair.twins);
      return uniq(codes.filter((code) => !folded.includes(code)).map(keyLabel));
    };
    expect(caps).toEqual({
      selectPrev: labels([LEFT, ...HUB_AUX_KEYS.selectPrev]),
      selectNext: labels([RIGHT, ...HUB_AUX_KEYS.selectNext]),
      talk: labels([keys.attack]),
      openShop: labels(HUB_AUX_KEYS.openShop),
      closeShop: labels(HUB_AUX_KEYS.closeShop),
      shopPrev: labels([UP, ...HUB_AUX_KEYS.shopPrev]),
      shopNext: labels([DOWN, ...HUB_AUX_KEYS.shopNext]),
      buy: labels([keys.interact, ...HUB_AUX_KEYS.buy]),
    });
    // 동봉 데이터의 서랍 구매 키캡은 상호작용 키와 Enter 두 개다 (Enter 키캡이 본체·숫자패드 Enter 를 함께 나타낸다)
    expect(caps.buy).toEqual([keyLabel(keys.interact), keyLabel('Enter')]);
    expect(hubKeyCodesOf(map.shop, 'buy')).toEqual(uniq([keys.interact, 'Enter', 'NumpadEnter']));
  });

  it('키캡 라벨: 데이터 키가 본체 Enter 를 가져가면 남은 숫자패드 Enter 는 NumEnter 로, 반대면 Enter 로 보인다', () => {
    const interactLabel = keyLabel(keys.interact);
    const enter = keyLabel('Enter');
    const numEnter = keyLabel('NumpadEnter');
    expect(numEnter).not.toBe(enter);

    // attack = Enter: 본체 Enter 는 대화, 구매에는 숫자패드 Enter 만 남는다
    const attackEnter = buildHubKeyMap(withKeys({ attack: 'Enter' }));
    expect(hubKeyCaps(attackEnter, keyLabel).buy).toEqual([interactLabel, numEnter]);
    expect(hubKeyCaps(attackEnter, keyLabel).talk).toEqual([enter]);
    expect(hubKeyActionFor(attackEnter, 'Enter', true)).toBe('talk');
    expect(hubKeyActionFor(attackEnter, 'NumpadEnter', true)).toBe('buy');

    // attack = NumpadEnter: 숫자패드 Enter 는 대화, 구매에는 본체 Enter 만 남는다
    const attackNumEnter = buildHubKeyMap(withKeys({ attack: 'NumpadEnter' }));
    expect(hubKeyCaps(attackNumEnter, keyLabel).buy).toEqual([interactLabel, enter]);
    expect(hubKeyCaps(attackNumEnter, keyLabel).talk).toEqual([numEnter]);
    expect(hubKeyActionFor(attackNumEnter, 'Enter', true)).toBe('buy');
    expect(hubKeyActionFor(attackNumEnter, 'NumpadEnter', true)).toBe('talk');

    // 이동 키가 Enter 여도 같다: move[0](위) = 서랍 항목 고르기, move[1](왼쪽) = 이전 캐릭터
    const upEnter = hubKeyCaps(buildHubKeyMap(withKeys({ move: ['Enter', LEFT, DOWN, RIGHT] })), keyLabel);
    expect(upEnter.buy).toEqual([interactLabel, numEnter]);
    expect(upEnter.shopPrev).toEqual(uniq(['Enter', ...HUB_AUX_KEYS.shopPrev].map(keyLabel)));
    const leftEnter = hubKeyCaps(buildHubKeyMap(withKeys({ move: [UP, 'Enter', DOWN, RIGHT] })), keyLabel);
    expect(leftEnter.buy).toEqual([interactLabel, numEnter]);
    expect(leftEnter.selectPrev).toEqual(uniq(['Enter', ...HUB_AUX_KEYS.selectPrev].map(keyLabel)));

    // 상호작용 키가 Enter 계열이면 구매에는 두 Enter 가 모두 묶여 Enter 키캡 하나다 (순서와 관계없이)
    for (const interact of ['Enter', 'NumpadEnter']) {
      const interactMap = buildHubKeyMap(withKeys({ interact }));
      expect([...hubKeyCodesOf(interactMap.shop, 'buy')].sort()).toEqual(['Enter', 'NumpadEnter']);
      expect(hubKeyCaps(interactMap, keyLabel).buy, interact).toEqual([enter]);
      // 서랍이 닫혀 있으면 데이터 키 하나만 출격이다 (출격 키캡 = 그 키의 라벨)
      expect(hubKeyCodesOf(interactMap.room, 'depart')).toEqual([interact]);
    }
  });

  it('키캡 라벨: 묶음 규칙은 라벨 함수와 무관하다 (코드를 그대로 라벨로 써도 짝 키는 대표 키와 함께일 때만 빠진다)', () => {
    const identity = (code: string): string => code;
    expect(hubKeyCaps(map, identity).buy).toEqual([keys.interact, 'Enter']);
    expect(hubKeyCaps(buildHubKeyMap(withKeys({ attack: 'Enter' })), identity).buy).toEqual([keys.interact, 'NumpadEnter']);
    expect(hubKeyCaps(map, () => '').buy).toEqual([]);
  });
});

describe('키 해석과 확정 키 가드', () => {
  it('idle 이 아니면(대사·연출 중) 어떤 키도 실행하지 않는다', () => {
    for (const shopOpen of [false, true]) {
      for (const code of allCodes(shopOpen ? map.shop : map.room)) {
        expect(resolveHubKey(map, code, state({ idleSinceMs: null, nowMs: IDLE_AT + 60_000, shopOpen }))).toBeNull();
      }
    }
  });

  it('출격 키: idle 진입 후 가드 경계 — 1ms 전에는 버리고, 정확히 가드 시간부터 출격', () => {
    expect(resolveHubKey(map, keys.interact, state({ nowMs: IDLE_AT + GUARD - 1 }))).toBeNull();
    expect(resolveHubKey(map, keys.interact, state({ nowMs: IDLE_AT + GUARD }))).toBe('depart');
    expect(resolveHubKey(map, keys.interact, state({ nowMs: IDLE_AT }))).toBeNull();
  });

  it('귀환 정산 배너가 떠 있으면 가드 시간이 지나도 출격 키를 버린다 (배너가 사라지면 받는다)', () => {
    const late = IDLE_AT + GUARD * 10;
    expect(resolveHubKey(map, keys.interact, state({ nowMs: late, returnBannerVisible: true }))).toBeNull();
    expect(resolveHubKey(map, keys.interact, state({ nowMs: late, returnBannerVisible: false }))).toBe('depart');
  });

  it('서랍이 열려 있으면 출격 키는 구매(확정)다 — 가드 안에서는 구매도 버리고 출격으로 새지 않는다', () => {
    expect(resolveHubKey(map, keys.interact, state({ shopOpen: true }))).toBe('buy');
    expect(resolveHubKey(map, keys.interact, state({ shopOpen: true, nowMs: IDLE_AT + GUARD - 1 }))).toBeNull();
    expect(resolveHubKey(map, 'Enter', state({ shopOpen: true, nowMs: IDLE_AT + GUARD - 1 }))).toBeNull();
    expect(resolveHubKey(map, 'Enter', state({ shopOpen: true }))).toBe('buy');
    expect(resolveHubKey(map, 'Enter', state({ shopOpen: false }))).toBeNull();
  });

  it('대화도 가드를 거치고, 선택·서랍 열기/닫기·고르기는 가드 없이 바로 실행한다', () => {
    const early = state({ nowMs: IDLE_AT + 1 });
    expect(resolveHubKey(map, keys.attack, early)).toBeNull();
    expect(resolveHubKey(map, keys.attack, state())).toBe('talk');
    expect(resolveHubKey(map, LEFT, early)).toBe('selectPrev');
    expect(resolveHubKey(map, 'ArrowRight', early)).toBe('selectNext');
    expect(resolveHubKey(map, 'KeyQ', early)).toBe('openShop');
    const earlyShop = state({ nowMs: IDLE_AT + 1, shopOpen: true });
    expect(resolveHubKey(map, 'KeyQ', earlyShop)).toBe('closeShop');
    expect(resolveHubKey(map, 'Escape', earlyShop)).toBe('closeShop');
    expect(resolveHubKey(map, UP, earlyShop)).toBe('shopPrev');
    expect(resolveHubKey(map, 'ArrowDown', earlyShop)).toBe('shopNext');
    // 서랍이 닫혀 있으면 서랍 키(Esc·위/아래)는 아무것도 하지 않는다
    expect(resolveHubKey(map, 'Escape', state())).toBeNull();
    expect(resolveHubKey(map, DOWN, state())).toBeNull();
    expect(resolveHubKey(map, 'KeyZ', state())).toBeNull();
  });

  it('hubInputSettled / departKeyAllowed 경계값', () => {
    expect(hubInputSettled(null, IDLE_AT + 60_000)).toBe(false);
    expect(hubInputSettled(IDLE_AT, IDLE_AT + GUARD - 1)).toBe(false);
    expect(hubInputSettled(IDLE_AT, IDLE_AT + GUARD)).toBe(true);
    expect(hubInputSettled(IDLE_AT, IDLE_AT - 5)).toBe(false);
    expect(hubInputSettled(IDLE_AT, IDLE_AT, 0)).toBe(true);
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD, false)).toBe(true);
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD - 1, false)).toBe(false);
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD, true)).toBe(false);
    expect(departKeyAllowed(null, IDLE_AT + GUARD, false)).toBe(false);
  });
});

describe('키로 캐릭터 고르기·상점 커서 이동', () => {
  const ids = hubCharacters(data).map((def) => def.id);
  const first = ids[0] ?? '';
  const last = ids[ids.length - 1] ?? '';

  it('데이터의 허브 캐릭터는 왼쪽·오른쪽 두 자리', () => {
    expect(ids).toEqual(data.hub.selectableIds);
    expect(ids.length).toBe(2);
  });

  it('선택이 없으면 이전 = 맨 왼쪽, 다음 = 맨 오른쪽 캐릭터', () => {
    expect(stepCharacterSelection(ids, null, -1)).toBe(first);
    expect(stepCharacterSelection(ids, null, 1)).toBe(last);
    expect(stepCharacterSelection(ids, 'unknown', 1)).toBe(last);
  });

  it('선택이 있으면 한 칸씩 옮기고, 끝에서는 그대로(null)', () => {
    expect(stepCharacterSelection(ids, first, 1)).toBe(ids[1]);
    expect(stepCharacterSelection(ids, first, -1)).toBeNull();
    expect(stepCharacterSelection(ids, last, 1)).toBeNull();
    expect(stepCharacterSelection(ids, last, -1)).toBe(ids[ids.length - 2]);
    expect(stepCharacterSelection(['a', 'b', 'c'], 'b', 1)).toBe('c');
    expect(stepCharacterSelection(['a', 'b', 'c'], 'b', -1)).toBe('a');
    expect(stepCharacterSelection([], null, 1)).toBeNull();
  });

  it('상점 커서: 아래·위로 순환, 커서가 없으면 아래 = 첫 항목·위 = 마지막 항목', () => {
    const count = data.upgrades.length;
    expect(stepShopFocus(null, 1, count)).toBe(0);
    expect(stepShopFocus(null, -1, count)).toBe(count - 1);
    expect(stepShopFocus(0, 1, count)).toBe(1);
    expect(stepShopFocus(0, -1, count)).toBe(count - 1);
    expect(stepShopFocus(count - 1, 1, count)).toBe(0);
    expect(stepShopFocus(count + 3, 1, count)).toBe(0);
    expect(stepShopFocus(0, 1, 0)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 출격 키 조용한 구간 (결과 화면·대사부터 이어진 연타가 가드·배너 뒤에 출격으로 새지 않게)
// ---------------------------------------------------------------------------

/** 키 입력 흉내 결과 */
interface KeyRun {
  /** 출격으로 해석된 첫 입력 시각 (없으면 null) */
  departAt: number | null;
  /** 마지막 입력까지 반영한 출격 키 기록 */
  lastDepartKeyAtMs: number | null;
}

/**
 * HubScene 의 키 처리(onKeyDown → pressHubKey → 기록 저장)를 순수 함수로 따라 한다.
 * idleAt 전은 대사·연출 중(idleSinceMs = null), bannerHideAt 전에는 귀환 정산 배너가 떠 있다.
 * 출격으로 해석되면 그 시각에서 멈춘다 (씬은 출격 대사 단계로 넘어간다).
 */
function runKeys(
  times: readonly number[],
  opts: { idleAt: number; bannerHideAt: number | null; code?: string; shopOpen?: boolean; last?: number | null },
): KeyRun {
  let last = opts.last ?? null;
  for (const t of times) {
    const press = pressHubKey(map, opts.code ?? keys.interact, {
      idleSinceMs: t >= opts.idleAt ? opts.idleAt : null,
      nowMs: t,
      shopOpen: opts.shopOpen ?? false,
      returnBannerVisible: opts.bannerHideAt !== null && t < opts.bannerHideAt,
      lastDepartKeyAtMs: last,
    });
    last = press.lastDepartKeyAtMs;
    if (press.action === 'depart') return { departAt: t, lastDepartKeyAtMs: last };
  }
  return { departAt: null, lastDepartKeyAtMs: last };
}

/** from 부터 to 직전까지 stepMs 간격의 입력 시각 */
function every(stepMs: number, from: number, to: number): number[] {
  const out: number[] = [];
  for (let t = from; t < to; t += stepMs) out.push(t);
  return out;
}

/** 간격 목록을 되풀이한 입력 시각 (from 부터 to 직전까지) */
function withGaps(gaps: readonly number[], from: number, to: number): number[] {
  const out: number[] = [];
  let t = from;
  for (let i = 0; t < to; i++) {
    out.push(t);
    t += gaps[i % gaps.length] ?? 0;
  }
  return out;
}

describe('출격 키 조용한 구간 (HUB_INPUT_GUARD.departQuietMs)', () => {
  it('연출 값: 연타 간격보다 충분히 길고 일부러 다시 누르는 간격보다 짧다 (300~500ms)', () => {
    expect(QUIET).toBeGreaterThanOrEqual(300);
    expect(QUIET).toBeLessThanOrEqual(500);
    expect(QUIET).toBeGreaterThan(150 * 2.5);
  });

  it('idle 진입 직후부터 80ms 간격으로 5초 동안 출격 키를 누르면 한 번도 출격하지 않는다 (귀환 배너가 2.4초 뒤 사라져도)', () => {
    for (const bannerHideAt of [null, IDLE_AT + BANNER_HOLD_MS]) {
      const times = every(80, IDLE_AT, IDLE_AT + 5000);
      const run = runKeys(times, { idleAt: IDLE_AT, bannerHideAt });
      expect(run.departAt, `배너 ${String(bannerHideAt)}`).toBeNull();
      expect(run.lastDepartKeyAtMs).toBe(times[times.length - 1]);
      // 결과 화면부터 누르기 시작해도 같다 (idle 전 입력은 기록하지 않는다)
      expect(runKeys(every(80, IDLE_AT - 1300, IDLE_AT + 5000), { idleAt: IDLE_AT, bannerHideAt }).departAt).toBeNull();
    }
  });

  it('연타 간격이 60~150ms 이거나 잠깐 머뭇거려도(조용한 구간보다 짧으면) 출격하지 않는다', () => {
    const hesitant = [60, 150, 90, 375, 120, 80];
    expect(Math.max(...hesitant)).toBeLessThan(QUIET);
    for (const gaps of [[60], [100], [150], hesitant]) {
      const run = runKeys(withGaps(gaps, IDLE_AT, IDLE_AT + 8000), { idleAt: IDLE_AT, bannerHideAt: IDLE_AT + BANNER_HOLD_MS });
      expect(run.departAt, JSON.stringify(gaps)).toBeNull();
    }
  });

  it('연타가 멈춘 뒤 departQuietMs 이상 지나 누르면 출격한다 (1ms 모자라면 버리고 그 입력부터 다시 잰다)', () => {
    const bannerHideAt = IDLE_AT + BANNER_HOLD_MS;
    const mash = every(80, IDLE_AT, IDLE_AT + 5000);
    const last = mash[mash.length - 1] ?? IDLE_AT;
    expect(runKeys([...mash, last + QUIET], { idleAt: IDLE_AT, bannerHideAt }).departAt).toBe(last + QUIET);
    expect(runKeys([...mash, last + 1000], { idleAt: IDLE_AT, bannerHideAt }).departAt).toBe(last + 1000);
    const early = runKeys([...mash, last + QUIET - 1], { idleAt: IDLE_AT, bannerHideAt });
    expect(early).toEqual({ departAt: null, lastDepartKeyAtMs: last + QUIET - 1 });
    const retry = last + QUIET - 1 + QUIET;
    expect(runKeys([...mash, last + QUIET - 1, retry], { idleAt: IDLE_AT, bannerHideAt }).departAt).toBe(retry);
  });

  it('기록이 없으면 가드 뒤 첫 입력은 바로 출격한다 (새 필드가 없는 상태 = 기존 동작)', () => {
    expect(pressHubKey(map, keys.interact, state())).toEqual({ action: 'depart', lastDepartKeyAtMs: IDLE_AT + GUARD });
    expect(pressHubKey(map, keys.interact, state({ lastDepartKeyAtMs: null })).action).toBe('depart');
    expect(resolveHubKey(map, keys.interact, state())).toBe('depart');
    expect(runKeys([IDLE_AT + GUARD], { idleAt: IDLE_AT, bannerHideAt: null }).departAt).toBe(IDLE_AT + GUARD);
    // 귀환 배너가 사라진 직후의 첫 입력도 바로 출격
    const hide = IDLE_AT + BANNER_HOLD_MS;
    expect(runKeys([hide], { idleAt: IDLE_AT, bannerHideAt: hide }).departAt).toBe(hide);
  });

  it('정확히 departQuietMs 가 지난 입력은 허용, 1ms 모자라면 버린다', () => {
    const at = IDLE_AT + GUARD * 3;
    expect(resolveHubKey(map, keys.interact, state({ nowMs: at, lastDepartKeyAtMs: at - QUIET }))).toBe('depart');
    expect(resolveHubKey(map, keys.interact, state({ nowMs: at, lastDepartKeyAtMs: at - QUIET + 1 }))).toBeNull();
    expect(departKeyQuiet(null, 0)).toBe(true);
    expect(departKeyQuiet(100, 100 + QUIET)).toBe(true);
    expect(departKeyQuiet(100, 100 + QUIET - 1)).toBe(false);
    expect(departKeyQuiet(100, 100, 0)).toBe(true);
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD, false, GUARD, IDLE_AT + GUARD - QUIET)).toBe(true);
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD, false, GUARD, IDLE_AT + GUARD - QUIET + 1)).toBe(false);
    // 조용한 구간이 지나도 가드·배너 조건은 그대로
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD - 1, false, GUARD, null)).toBe(false);
    expect(departKeyAllowed(IDLE_AT, IDLE_AT + GUARD, true, GUARD, null)).toBe(false);
  });

  it('서랍이 열렸을 때 E 는 구매이고 조용한 구간의 영향을 받지 않으며, 출격 키 기록도 남기지 않는다', () => {
    const at = IDLE_AT + GUARD;
    expect(pressHubKey(map, keys.interact, state({ nowMs: at, shopOpen: true, lastDepartKeyAtMs: at - 1 }))).toEqual({
      action: 'buy',
      lastDepartKeyAtMs: at - 1,
    });
    expect(pressHubKey(map, 'Enter', state({ nowMs: at, shopOpen: true, lastDepartKeyAtMs: at }))).toEqual({
      action: 'buy',
      lastDepartKeyAtMs: at,
    });
    // 서랍 안에서 E 를 연타해 사도 기록이 없으므로, 닫자마자 누른 E 는 바로 출격한다
    let last: number | null = null;
    for (const t of every(80, at, at + 2000)) {
      const press = pressHubKey(map, keys.interact, state({ nowMs: t, shopOpen: true, lastDepartKeyAtMs: last }));
      expect(press.action).toBe('buy');
      last = press.lastDepartKeyAtMs;
    }
    expect(last).toBeNull();
    expect(runKeys([at + 2000 + 1], { idleAt: IDLE_AT, bannerHideAt: null, last }).departAt).toBe(at + 2000 + 1);
    // 가드 안의 구매는 여전히 버린다
    expect(pressHubKey(map, keys.interact, state({ nowMs: IDLE_AT + GUARD - 1, shopOpen: true })).action).toBeNull();
  });

  it('대화·선택·서랍 키는 조용한 구간과 관계없고 출격 키 기록을 바꾸지 않는다', () => {
    const fresh = state({ lastDepartKeyAtMs: IDLE_AT + GUARD });
    expect(resolveHubKey(map, keys.interact, fresh)).toBeNull();
    expect(resolveHubKey(map, keys.attack, fresh)).toBe('talk');
    expect(resolveHubKey(map, LEFT, fresh)).toBe('selectPrev');
    expect(resolveHubKey(map, 'ArrowRight', fresh)).toBe('selectNext');
    expect(resolveHubKey(map, 'KeyQ', fresh)).toBe('openShop');
    for (const code of [keys.attack, LEFT, 'KeyQ', 'Escape', 'KeyZ']) {
      expect(pressHubKey(map, code, fresh).lastDepartKeyAtMs).toBe(IDLE_AT + GUARD);
    }
  });

  it('idle 이 아닐 때(대사·연출 중) 누른 출격 키는 기록하지 않는다', () => {
    for (const last of [null, 123]) {
      expect(pressHubKey(map, keys.interact, state({ idleSinceMs: null, lastDepartKeyAtMs: last }))).toEqual({
        action: null,
        lastDepartKeyAtMs: last,
      });
    }
  });

  it('data-depart-key(departKeyReady)는 출격 키를 누르면 출격하는지와 매 순간 같다 — 연타 중 wait, 멈추고 조용한 구간 뒤 ready', () => {
    const bannerHideAt = IDLE_AT + BANNER_HOLD_MS;
    const presses = every(80, IDLE_AT, IDLE_AT + 5000);
    const lastPress = presses[presses.length - 1] ?? IDLE_AT;
    let index = 0;
    let last: number | null = null;
    for (let t = IDLE_AT - 200; t <= IDLE_AT + 6000; t += 10) {
      while (index < presses.length && (presses[index] ?? Infinity) <= t) {
        last = presses[index] ?? null;
        index += 1;
      }
      const now: HubKeyState = {
        idleSinceMs: t >= IDLE_AT ? IDLE_AT : null,
        nowMs: t,
        shopOpen: false,
        returnBannerVisible: t < bannerHideAt,
        lastDepartKeyAtMs: last,
      };
      const ready = departKeyReady(now);
      expect(ready, `t=${t}`).toBe(resolveHubKey(map, keys.interact, now) === 'depart');
      expect(ready, `t=${t}`).toBe(t >= lastPress + QUIET);
      expect(departKeyReady({ ...now, shopOpen: true })).toBe(false);
    }
  });
});

describe('구매 취소 뒤 조용한 구간 (HUB_INPUT_GUARD.buyChangedQuietMs — buyInputQuiet)', () => {
  const BUY_QUIET = HUB_INPUT_GUARD.buyChangedQuietMs;

  it('연출 값: 더블클릭·연타 간격보다 충분히 길고 일부러 다시 누르는 간격보다 짧다 (300~500ms — 출격 키 조용한 구간과 같은 근거)', () => {
    expect(BUY_QUIET).toBeGreaterThanOrEqual(300);
    expect(BUY_QUIET).toBeLessThanOrEqual(500);
    expect(BUY_QUIET).toBeGreaterThan(150 * 2.5);
  });

  it('경계값: 직전 취소가 없으면(null) 바로 받고, 기록한 시각에서 정확히 buyChangedQuietMs 가 지난 입력은 받으며 1ms 모자라면 버린다', () => {
    expect(buyInputQuiet(null, 0)).toBe(true);
    expect(buyInputQuiet(100, 100)).toBe(false);
    expect(buyInputQuiet(100, 100 + BUY_QUIET - 1)).toBe(false);
    expect(buyInputQuiet(100, 100 + BUY_QUIET)).toBe(true);
    expect(buyInputQuiet(100, 100, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// data-depart-key(departKeyReady)와 선택한 캐릭터
// ---------------------------------------------------------------------------

describe('data-depart-key(departKeyReady)는 선택한 캐릭터가 있을 때만 ready', () => {
  /** 가드·배너·조용한 구간·서랍 조건의 조합 (선택 여부 필드 없음) */
  function baseStates(): HubKeyState[] {
    const out: HubKeyState[] = [];
    const nows = [IDLE_AT, IDLE_AT + GUARD - 1, IDLE_AT + GUARD, IDLE_AT + GUARD + QUIET, IDLE_AT + 60_000];
    for (const idleSinceMs of [null, IDLE_AT]) {
      for (const nowMs of nows) {
        for (const shopOpen of [false, true]) {
          for (const returnBannerVisible of [false, true]) {
            const base: HubKeyState = { idleSinceMs, nowMs, shopOpen, returnBannerVisible };
            out.push(base);
            for (const lastDepartKeyAtMs of [null, nowMs - QUIET, nowMs - QUIET + 1, nowMs]) out.push({ ...base, lastDepartKeyAtMs });
          }
        }
      }
    }
    return out;
  }

  it('선택한 캐릭터가 없으면(첫 방문·저장 초기화 직후) 다른 조건을 모두 통과해도 ready 가 아니다', () => {
    const settled = state();
    expect(departKeyReady({ ...settled, hasSelectedCharacter: true })).toBe(true);
    expect(departKeyReady({ ...settled, hasSelectedCharacter: false })).toBe(false);
    // 오래 기다려도, 출격 키 기록이 없어도 선택 전에는 wait 다
    expect(departKeyReady({ ...settled, nowMs: IDLE_AT + 60_000, lastDepartKeyAtMs: null, hasSelectedCharacter: false })).toBe(false);
    for (const base of baseStates()) expect(departKeyReady({ ...base, hasSelectedCharacter: false })).toBe(false);
  });

  it('선택한 캐릭터가 있으면 기존 조건 그대로다 (가드·정산 배너·조용한 구간·닫힌 서랍), 필드를 생략해도 같다', () => {
    let ready = 0;
    for (const base of baseStates()) {
      const expected = resolveHubKey(map, keys.interact, base) === 'depart';
      // 같은 값을 조건으로 풀어 쓴 것: 서랍이 닫혀 있고 departKeyAllowed(가드·정산 배너·조용한 구간)를 통과
      const allowed = departKeyAllowed(base.idleSinceMs, base.nowMs, base.returnBannerVisible, GUARD, base.lastDepartKeyAtMs ?? null, QUIET);
      expect(!base.shopOpen && allowed, JSON.stringify(base)).toBe(expected);
      expect(departKeyReady(base), JSON.stringify(base)).toBe(expected);
      expect(departKeyReady({ ...base, hasSelectedCharacter: true }), JSON.stringify(base)).toBe(expected);
      if (expected) ready += 1;
    }
    // 조합에 ready 와 wait 가 모두 들어 있다
    expect(ready).toBeGreaterThan(0);
    expect(ready).toBeLessThan(baseStates().length);
  });

  it('키 해석은 선택 여부를 보지 않는다 — 선택 없이 누른 출격 키도 출격 요청이 되고(씬이 선택 안내를 띄운다) 누른 시각을 남긴다', () => {
    for (const base of baseStates()) {
      for (const code of [keys.interact, keys.attack, LEFT, 'KeyQ', 'Enter']) {
        const expected = pressHubKey(map, code, base);
        for (const hasSelectedCharacter of [false, true]) {
          expect(pressHubKey(map, code, { ...base, hasSelectedCharacter })).toEqual(expected);
          expect(resolveHubKey(map, code, { ...base, hasSelectedCharacter })).toBe(expected.action);
        }
      }
    }
    const none = state({ hasSelectedCharacter: false });
    expect(pressHubKey(map, keys.interact, none)).toEqual({ action: 'depart', lastDepartKeyAtMs: none.nowMs });
  });

  it('선택 없이 누른 출격 키의 기록 때문에, 곧바로 캐릭터를 골라도 조용한 구간이 지나야 ready 가 된다', () => {
    const pressedAt = IDLE_AT + GUARD;
    const press = pressHubKey(map, keys.interact, state({ nowMs: pressedAt, hasSelectedCharacter: false }));
    const after = (elapsedMs: number): HubKeyState =>
      state({ nowMs: pressedAt + elapsedMs, lastDepartKeyAtMs: press.lastDepartKeyAtMs, hasSelectedCharacter: true });
    expect(departKeyReady(after(QUIET - 1))).toBe(false);
    expect(departKeyReady(after(QUIET))).toBe(true);
    expect(resolveHubKey(map, keys.interact, after(QUIET))).toBe('depart');
  });
});

// ---------------------------------------------------------------------------
// data-depart-key 와 서랍 여닫기 (씬이 서랍 알림을 받아 다시 계산하는 값)
// ---------------------------------------------------------------------------

describe('서랍만 여닫은 같은 시각의 data-depart-key 는 그때의 상호작용 키 해석과 같다', () => {
  /** 가드·조용한 구간이 지났고 캐릭터를 골라 둔 idle (서랍 닫힘·배너 없음) */
  const settled: HubKeyState = state({ nowMs: IDLE_AT + GUARD + QUIET, hasSelectedCharacter: true });

  it('서랍을 열면 wait(상호작용 키 = 구매), 같은 시각에 다시 닫으면 곧바로 ready(상호작용 키 = 출격)', () => {
    expect(departKeyReady(settled)).toBe(true);
    expect(pressHubKey(map, keys.interact, settled).action).toBe('depart');
    const opened: HubKeyState = { ...settled, shopOpen: true };
    expect(departKeyReady(opened)).toBe(false);
    const bought = pressHubKey(map, keys.interact, opened);
    expect(bought.action).toBe('buy');
    // 서랍 안의 구매는 출격 키 기록을 남기지 않으므로, 닫은 바로 그 시각에도 조용한 구간에 걸리지 않는다
    const closedAgain: HubKeyState = { ...opened, shopOpen: false, lastDepartKeyAtMs: bought.lastDepartKeyAtMs };
    expect(departKeyReady(closedAgain)).toBe(true);
    expect(pressHubKey(map, keys.interact, closedAgain).action).toBe('depart');
  });

  it('정산 배너가 떠 있을 때 서랍을 열면 배너가 접힌다 — 닫은 뒤에는 가드만 지났으면 ready', () => {
    const withBanner: HubKeyState = { ...settled, returnBannerVisible: true };
    expect(departKeyReady(withBanner)).toBe(false);
    // 서랍을 연 직후 (HubView.setShopOpen(true) 가 배너를 접은 뒤의 상태)
    const opened: HubKeyState = { ...withBanner, shopOpen: true, returnBannerVisible: false };
    expect(departKeyReady(opened)).toBe(false);
    expect(departKeyReady({ ...opened, shopOpen: false })).toBe(true);
    // 가드가 끝나기 전에 닫으면 아직 wait 다
    expect(departKeyReady({ ...opened, shopOpen: false, nowMs: IDLE_AT + GUARD - 1 })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 허브 대사 진행 키와 HubScene 연결
// ---------------------------------------------------------------------------

describe('허브 대사 진행 키 (DialogueBox 기본 진행 키 + 데이터 상호작용·공격 키)', () => {
  it('대화창 기본 진행 키를 그대로 쓰고 데이터 키를 중복 없이 더한다 (Space·Enter·NumpadEnter + 상호작용·공격)', () => {
    expect(hubDialogueAdvanceCodes(rules)).toEqual(uniq([...DIALOGUE_DEFAULT_ADVANCE_CODES, keys.interact, keys.attack]));
    expect(hubDialogueAdvanceCodes(rules)).toEqual(['Space', 'Enter', 'NumpadEnter', keys.interact, keys.attack]);
    expect(hubDialogueAdvanceCodes({ ...rules, defaultKeys: { ...keys, interact: 'Enter' } })).toEqual([
      ...DIALOGUE_DEFAULT_ADVANCE_CODES,
      keys.attack,
    ]);
  });
});

describe('HubScene 연결 (씬은 node 환경에서 만들 수 없어 원문으로 확인한다)', () => {
  const source = fs.readFileSync(new URL('../src/scenes/HubScene.ts', import.meta.url), 'utf8');

  /** 클래스 메서드 본문 원문 — `시그니처 {` 다음 줄부터 메서드를 닫는 `}`(2칸 들여쓰기) 앞까지. 없으면 빈 문자열 */
  function methodBody(text: string, signature: string): string {
    const head = `${signature} {\n`;
    const start = text.indexOf(head);
    if (start < 0) return '';
    const from = start + head.length;
    const end = text.indexOf('\n  }\n', from);
    return end < 0 ? '' : text.slice(from, end);
  }

  it('대사 진행 키는 자체 목록 없이 hubDialogueAdvanceCodes(대화창 기본 진행 키 기반)로 만든다', () => {
    expect(source).not.toMatch(/DIALOGUE_BASE_ADVANCE_CODES/);
    expect(source).not.toMatch(/'NumpadEnter'/);
    expect(source).toMatch(/advanceCodes:\s*hubDialogueAdvanceCodes\(/);
  });

  it('키 입력은 pressHubKey 로 처리해 출격 키 기록을 이어 받고, data-depart-key 는 departKeyReady 로 같은 상태를 본다', () => {
    expect(source).toMatch(/pressHubKey\(/);
    expect(source).toMatch(/this\.lastDepartKeyAtMs\s*=\s*\w+\.lastDepartKeyAtMs/);
    expect(source).toMatch(/lastDepartKeyAtMs:\s*this\.lastDepartKeyAtMs/);
    expect(source).toMatch(/departKeyReady\(/);
    // 기록을 건너뛰는 직접 해석·옛 판정이 없다
    expect(source).not.toMatch(/resolveHubKey\(/);
    expect(source).not.toMatch(/departKeyAllowed\(/);
  });

  it('data-depart-key 의 선택 여부는 session.selectedCharacterId 로 채우고, 매 프레임(update) 다시 맞춘다', () => {
    expect(source).toMatch(/hasSelectedCharacter:\s*this\.session\.selectedCharacterId\s*!==\s*null/);
    expect(source).toMatch(/override update\([^)]*\): void \{[^}]*this\.syncDepartKeyState\(\);/);
    // 표시는 departKeyReady(keyState) 하나로 정한다 (키 입력과 같은 상태)
    expect(source).toMatch(/departKeyReady\(this\.keyState\(\w+\)\)\s*\?\s*'ready'\s*:\s*'wait'/);
  });

  it('서랍이 열리거나 닫히면 HubView 가 같은 호출 안에서 알리고(onShopToggle), 씬은 그때 data-depart-key 를 다시 맞춘다', () => {
    const view = fs.readFileSync(new URL('../src/ui/HubView.ts', import.meta.url), 'utf8');
    const types = fs.readFileSync(new URL('../src/ui/uiTypes.ts', import.meta.url), 'utf8');
    // HubViewCallbacks 의 선택 콜백이다 — 넘기지 않는 호출부도 그대로 동작한다
    const callbacks = /export interface HubViewCallbacks \{[\s\S]*?\n\}/.exec(types)?.[0] ?? '';
    expect(callbacks).toMatch(/\n {2}onShopToggle\?\(open: boolean\): void;/);
    // [강화 상점]·닫기 버튼과 씬의 호출이 모두 setShopOpen 한 곳을 지난다 (서랍 상태를 바꾸는 곳은 거기뿐이다)
    expect(view).toMatch(/\(\) => this\.setShopOpen\(!this\.shopOpen\)/);
    expect(view).toMatch(/\(\) => this\.setShopOpen\(false\)/);
    expect(view.match(/this\.shopOpen = /g) ?? []).toHaveLength(1);
    // setShopOpen: 파괴됐거나 이미 같은 상태면 알리지 않고, 서랍 상태 → 배너 접기 → 알림 순서 (알림이 마지막 문장)
    const guard = 'if (this.destroyed || this.shopOpen === open) return;';
    const assign = 'this.shopOpen = open;';
    const foldBanner = 'if (open) this.hideReturnBanner();';
    const notify = 'this.callbacks.onShopToggle?.(open);';
    const body = methodBody(view, '  setShopOpen(open: boolean): void');
    const order = [guard, assign, foldBanner, notify].map((step) => body.indexOf(step));
    expect(order.every((index) => index >= 0), JSON.stringify(order)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(body.trimEnd().endsWith(notify)).toBe(true);
    // 씬: 알림을 받으면 syncDepartKeyState 로 다시 맞춘다 — 화면이나 뷰가 없으면(뷰를 만드는 도중·정리 뒤) 아무것도 하지 않는다
    expect(source).toMatch(/onShopToggle:\s*\(\)\s*=>\s*this\.syncDepartKeyState\(\)/);
    expect(methodBody(source, '  private syncDepartKeyState(): void')).toMatch(/^\s*const screen = this\.screen;\s*const view = this\.view;\s*if \(screen === null \|\| view === null\) return;/);
  });

  it('출격 요청으로 씬이 서랍을 닫을 때는 단계를 먼저 바꾼다 — 닫힘 알림이 idle 상태를 보고 data-depart-key 를 ready 로 쓰지 않는다', () => {
    const body = methodBody(source, '  private requestDepart(): void');
    const leaveIdle = body.indexOf('this.playDialogue(');
    const closeShop = body.indexOf('this.view?.setShopOpen(false);');
    expect(leaveIdle).toBeGreaterThanOrEqual(0);
    expect(closeShop).toBeGreaterThan(leaveIdle);
    // 서랍을 닫는 곳은 한 군데다 (단계를 바꾸기 전에 닫는 호출이 따로 없다)
    expect(body.match(/setShopOpen\(/g) ?? []).toHaveLength(1);
    // 단계 전환(setPhase)마다 data-depart-key 를 맞추므로, 그 뒤에 온 닫힘 알림은 같은 값(wait)을 다시 계산할 뿐이다
    expect(methodBody(source, '  private setPhase(phase: HubPhase): void')).toMatch(/this\.syncDepartKeyState\(\);/);
  });

  it('출격 키캡: wait 일 때 흐리게 하는 규칙은 활성 버튼에만 걸리고, 선택이 없거나 대사·연출 중이면 버튼이 비활성이라 비활성 키캡 색으로 보인다', () => {
    const css = fs.readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');
    const view = fs.readFileSync(new URL('../src/ui/HubView.ts', import.meta.url), 'utf8');
    // wait 표시(흐린 키캡)는 누를 수 있는 출격 버튼에만: 가드·정산 배너·조용한 구간·열린 서랍
    expect(css).toMatch(
      /\.ss-screen\[data-screen='hub'\]\[data-depart-key='wait'\]\s+\.ss-hub__depart-btn:not\(:disabled\)\s+\.ss-key\s*\{[^}]*opacity:/,
    );
    // data-depart-key 로 비활성 버튼의 키캡까지 건드리는 규칙은 없다
    const departKeyRules = css.match(/[^{}]*\[data-depart-key=[^{}]*\{/g) ?? [];
    expect(departKeyRules).toHaveLength(1);
    // 비활성 버튼의 키캡은 따로 색을 준다
    expect(css).toMatch(/\.ss-btn--primary:disabled\s+\.ss-key\s*\{[^}]*color:/);
    // 출격 버튼은 선택한 캐릭터가 없거나(canDepart = false — tests/scene.hubViewModel.test.ts) 대사·연출 중(busy)이면 비활성이다
    expect(view).toMatch(/this\.departBtn\.disabled\s*=\s*state\.busy\s*\|\|\s*!state\.canDepart/);
    expect(source).toMatch(/busy:\s*this\.phase\s*!==\s*'idle'/);
  });

  it('구매 입력: 값 버튼(onBuy)과 서랍 안 구매 키(runKeyAction 의 buy)가 같은 handleBuy 로 가고, handleBuy 는 마지막으로 그린 행(shownUpgrades)을 buyFromShop 에 넘긴 뒤 알림 → 다시 그리기 순서다', () => {
    expect(source).toMatch(/onBuy:\s*\(id\)\s*=>\s*this\.handleBuy\(id\)/);
    expect(methodBody(source, '  private runKeyAction(action: HubKeyAction): void')).toMatch(
      /case 'buy': \{\s*const upgradeId = this\.focusedUpgradeId\(\);\s*if \(upgradeId !== null\) this\.handleBuy\(upgradeId\);/,
    );
    const body = methodBody(source, '  private handleBuy(upgradeId: string): void');
    const order = ['buyFromShop(this.session, this.shownUpgrades, upgradeId)', 'this.showToast(toast);', 'this.refresh();'].map((step) =>
      body.indexOf(step),
    );
    expect(order.every((index) => index >= 0), JSON.stringify(order)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // 화면 조건 없이 최신 조건으로 바로 사는 옛 경로(buyUpgrade → buyResultToast)가 없다
    expect(body).not.toMatch(/buyUpgrade\(/);
    expect(source).not.toMatch(/buyResultToast/);
  });

  it('화면에 보인 조건(shownUpgrades)은 refresh 가 view.update 로 그린 바로 그 행이고, 입장(create)·정리(SHUTDOWN) 때 비운다 — 그 밖에서는 바꾸지 않는다', () => {
    const refresh = methodBody(source, '  private refresh(): void');
    const drawn = refresh.indexOf('view.update(state);');
    const shown = refresh.indexOf('this.shownUpgrades = state.upgrades;');
    expect(drawn).toBeGreaterThanOrEqual(0);
    expect(shown).toBeGreaterThan(drawn);
    expect(source.match(/this\.shownUpgrades = /g) ?? []).toHaveLength(3);
    expect(methodBody(source, '  create(): void')).toContain('this.shownUpgrades = [];');
    expect(methodBody(source, '  private handleShutdown(): void')).toContain('this.shownUpgrades = [];');
  });

  it('구매 취소 뒤 조용한 구간: handleBuy 는 idle 확인 → 시각 → buyInputQuiet 로 버리기(시각 갱신) → buyFromShop → 취소면 시각 기록·판단이면 해제 순서이고, 입장·정리 때 기록을 비운다', () => {
    const body = methodBody(source, '  private handleBuy(upgradeId: string): void');
    const steps = [
      "if (this.phase !== 'idle') return;",
      'const now = guardClockMs();',
      'if (!buyInputQuiet(this.lastBuyChangedAtMs, now)) {',
      'buyFromShop(',
      "this.lastBuyChangedAtMs = purchase?.kind === 'changed' ? now : null;",
    ];
    const order = steps.map((step) => body.indexOf(step));
    expect(order.every((index) => index >= 0), JSON.stringify(order)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // 버린 입력도 시각을 남기고 곧바로 돌아간다 (커서 이동·구매·알림·다시 그리기 없음)
    expect(body).toMatch(/if \(!buyInputQuiet\(this\.lastBuyChangedAtMs, now\)\) \{\s*this\.lastBuyChangedAtMs = now;\s*return;\s*\}/);
    // 기록을 바꾸는 곳은 입장·정리(비움)와 handleBuy 두 곳뿐이다
    expect(source.match(/this\.lastBuyChangedAtMs = /g) ?? []).toHaveLength(4);
    expect(methodBody(source, '  create(): void')).toContain('this.lastBuyChangedAtMs = null;');
    expect(methodBody(source, '  private handleShutdown(): void')).toContain('this.lastBuyChangedAtMs = null;');
  });
});
