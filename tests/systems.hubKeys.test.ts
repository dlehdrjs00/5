/**
 * 허브 키 배치 순수 모듈(systems/hubKeys) — 모듈 분리와 빈 동작 찾기(findHubKeyGaps).
 * - hubKeys 는 게임 데이터 타입만 가져온다 (DataManager 가 순환 없이 쓸 수 있다).
 * - hubViewModel 은 같은 함수·상수를 그대로 다시 내보낸다 (기존 import 경로 유지, 씬과 검증기가 한 구현을 쓴다).
 * - 데이터 키가 허브 보조 키를 모두 가려 키가 0개가 된 동작을 배치·동작 순서대로 알려 준다.
 * 기대 키는 데이터(meta.rules.defaultKeys)와 허브 UI 보조 키 상수(HUB_AUX_KEYS)에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, Rules } from '../src/types/gameData';
import { DataManager } from '../src/systems/DataManager';
import * as hubKeys from '../src/systems/hubKeys';
import type { HubKeyCodes, HubKeyGap } from '../src/systems/hubKeys';
import { HUB_AUX_KEYS, buildHubKeyMap, findHubKeyGaps, hubDataKeys, hubKeyActionFor, hubKeyCodesOf } from '../src/systems/hubKeys';
import * as hubViewModel from '../src/scenes/hubViewModel';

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

function uniq(codes: readonly string[]): string[] {
  return codes.filter((code, index) => codes.indexOf(code) === index);
}

function withKeys(patch: Partial<Rules['defaultKeys']>): Rules {
  return { ...rules, defaultKeys: { ...keys, ...patch } };
}

/** move = [위, 왼쪽, 아래, 오른쪽] 가운데 한 칸만 바꾼다 */
function withMove(index: 0 | 1 | 2 | 3, code: string): Rules {
  const move: Rules['defaultKeys']['move'] = [...keys.move];
  move[index] = code;
  return withKeys({ move });
}

describe('hubKeys 모듈 분리', () => {
  it('순수 모듈: 게임 데이터 타입만 import 한다 (Phaser·DOM·UI·씬 의존 없음 → DataManager 가 순환 없이 쓸 수 있다)', () => {
    const source = fs.readFileSync(new URL('../src/systems/hubKeys.ts', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/^import\s[\s\S]*?\sfrom\s+'([^']+)';/gm)];
    expect(imports.map((m) => m[1])).toEqual(['../types/gameData']);
    for (const m of imports) expect(m[0]).toMatch(/^import type \{/);
    expect(source).not.toMatch(/^export\s[^;]*\sfrom\s+'/m);
    expect(source).not.toMatch(/\b(window|document|performance)\./);
  });

  it('hubViewModel 은 hubKeys 의 같은 함수·상수를 그대로 다시 내보낸다', () => {
    expect(hubViewModel.HUB_AUX_KEYS).toBe(hubKeys.HUB_AUX_KEYS);
    expect(hubViewModel.hubDataKeys).toBe(hubKeys.hubDataKeys);
    expect(hubViewModel.buildHubKeyMap).toBe(hubKeys.buildHubKeyMap);
    expect(hubViewModel.hubKeyCodesOf).toBe(hubKeys.hubKeyCodesOf);
    expect(hubViewModel.hubKeyActionFor).toBe(hubKeys.hubKeyActionFor);
    expect(hubViewModel.isHubKey).toBe(hubKeys.isHubKey);
    expect(hubViewModel.findHubKeyGaps).toBe(hubKeys.findHubKeyGaps);
  });

  it('동봉 데이터의 키 배치 전체 (분리 전과 같은 동작 순서·키 순서: 데이터 키 먼저, 보조 키는 겹치지 않는 것만)', () => {
    expect(hubDataKeys(rules)).toEqual({
      selectPrev: [LEFT],
      selectNext: [RIGHT],
      talk: [keys.attack],
      depart: [keys.interact],
      openShop: [],
      closeShop: [],
      shopPrev: [UP],
      shopNext: [DOWN],
      buy: [keys.interact],
    });
    expect(buildHubKeyMap(rules)).toEqual({
      room: [
        { action: 'depart', codes: [keys.interact] },
        { action: 'talk', codes: [keys.attack] },
        { action: 'selectPrev', codes: uniq([LEFT, ...HUB_AUX_KEYS.selectPrev]) },
        { action: 'selectNext', codes: uniq([RIGHT, ...HUB_AUX_KEYS.selectNext]) },
        { action: 'openShop', codes: [...HUB_AUX_KEYS.openShop] },
      ],
      shop: [
        { action: 'buy', codes: uniq([keys.interact, ...HUB_AUX_KEYS.buy]) },
        { action: 'closeShop', codes: [...HUB_AUX_KEYS.closeShop] },
        { action: 'shopPrev', codes: uniq([UP, ...HUB_AUX_KEYS.shopPrev]) },
        { action: 'shopNext', codes: uniq([DOWN, ...HUB_AUX_KEYS.shopNext]) },
        { action: 'talk', codes: [keys.attack] },
        { action: 'selectPrev', codes: uniq([LEFT, ...HUB_AUX_KEYS.selectPrev]) },
        { action: 'selectNext', codes: uniq([RIGHT, ...HUB_AUX_KEYS.selectNext]) },
      ],
    });
  });
});

describe('findHubKeyGaps — 키가 하나도 남지 않은 허브 동작', () => {
  it('동봉 데이터: 빈 동작 없음', () => {
    expect(findHubKeyGaps(rules)).toEqual([]);
  });

  it('interact = KeyQ: 서랍이 닫혀 있을 때 상점 열기 키가 없다 (서랍 안의 닫기는 Esc 가 남는다)', () => {
    const quirky = withKeys({ interact: 'KeyQ' });
    expect(findHubKeyGaps(quirky)).toEqual([{ layout: 'room', action: 'openShop', auxCodes: ['KeyQ'] }]);
    const map = buildHubKeyMap(quirky);
    expect(hubKeyCodesOf(map.room, 'depart')).toEqual(['KeyQ']);
    expect(hubKeyCodesOf(map.shop, 'closeShop')).toEqual(['Escape']);
  });

  it('이동 위쪽 = KeyQ: 빈 동작 없음 (서랍 안에서는 Q 가 고르기, 닫기는 Esc)', () => {
    const quirky = withMove(0, 'KeyQ');
    expect(findHubKeyGaps(quirky)).toEqual([]);
    const map = buildHubKeyMap(quirky);
    expect(hubKeyActionFor(map, 'KeyQ', false)).toBe('openShop');
    expect(hubKeyActionFor(map, 'KeyQ', true)).toBe('shopPrev');
    expect(hubKeyCodesOf(map.shop, 'closeShop')).toEqual(['Escape']);
  });

  it('interact = ArrowLeft: 빈 동작 없음 (이전 선택에 데이터 왼쪽 키가 남는다)', () => {
    const quirky = withKeys({ interact: 'ArrowLeft' });
    expect(findHubKeyGaps(quirky)).toEqual([]);
    const map = buildHubKeyMap(quirky);
    expect(hubKeyCodesOf(map.room, 'selectPrev')).toEqual([LEFT]);
    expect(hubKeyCodesOf(map.shop, 'selectPrev')).toEqual([LEFT]);
  });

  it('여러 빈 동작은 배치(room → shop)·동작 순서대로, auxCodes 는 그 동작의 보조 키 전체', () => {
    const quirky = withKeys({ interact: 'KeyQ', attack: 'Escape' });
    expect(findHubKeyGaps(quirky)).toEqual([
      { layout: 'room', action: 'openShop', auxCodes: [...HUB_AUX_KEYS.openShop] },
      { layout: 'shop', action: 'closeShop', auxCodes: [...HUB_AUX_KEYS.closeShop] },
    ]);
  });

  it('보조 키를 바꿔 넘길 수 있다 (보조 키가 아예 없는 동작도 빈 동작)', () => {
    const aux: HubKeyCodes = { ...HUB_AUX_KEYS, openShop: [] };
    expect(findHubKeyGaps(rules, aux)).toEqual([{ layout: 'room', action: 'openShop', auxCodes: [] }]);
  });

  it('결과는 buildHubKeyMap 의 빈 바인딩과 정확히 같고, auxCodes 는 보조 키 상수의 사본이다', () => {
    const slots: Array<Partial<Rules['defaultKeys']>> = [];
    const codes = ['KeyQ', 'Escape', 'Enter', 'NumpadEnter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
    for (const code of codes) {
      slots.push({ interact: code }, { attack: code }, { skill: code });
      for (const index of [0, 1, 2, 3] as const) {
        const move: Rules['defaultKeys']['move'] = [...keys.move];
        move[index] = code;
        slots.push({ move });
      }
    }
    for (const patch of slots) {
      const variant = withKeys(patch);
      const map = buildHubKeyMap(variant);
      const empty: HubKeyGap[] = [];
      for (const layout of ['room', 'shop'] as const) {
        for (const binding of map[layout]) {
          if (binding.codes.length === 0) empty.push({ layout, action: binding.action, auxCodes: HUB_AUX_KEYS[binding.action] });
        }
      }
      const gaps = findHubKeyGaps(variant);
      expect(gaps, JSON.stringify(patch)).toEqual(empty);
      for (const gap of gaps) expect(gap.auxCodes).not.toBe(HUB_AUX_KEYS[gap.action]);
    }
  });
});
