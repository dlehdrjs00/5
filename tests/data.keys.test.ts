/**
 * meta.rules.defaultKeys 검증 — 쓸 수 있는 키(KeyboardEvent.code)와 허브 보조 키 가림.
 * - 숫자패드 연산 키(NumpadAdd·Subtract·Multiply·Divide·Decimal)는 쓸 수 있다.
 *   편집·탐색 키(Backspace·Delete·Insert·Home·End·PageUp·PageDown), 토글 키(CapsLock·NumLock·ScrollLock), ContextMenu,
 *   IME·배열 전용 키, 수정 키(Ctrl·Alt·Meta)는 계속 거부한다.
 * - 허브는 서랍 상태별 배치마다 데이터 키를 먼저 묶고 허브 보조 키(HUB_AUX_KEYS)는 남은 것만 더한다.
 *   데이터 키가 보조 키를 가려 어떤 허브 동작에 키가 하나도 남지 않으면(hubKeys.findHubKeyGaps) 그 데이터 키의 경로로 거부한다.
 *   예: interact = "KeyQ" → 서랍이 닫혀 있을 때 Q 가 출격 키가 되어 상점을 열 키가 없다.
 * 기대값은 동봉 JSON 의 defaultKeys 와 hubKeys(HUB_AUX_KEYS·findHubKeyGaps)에서 계산한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager, validateGameData } from '../src/systems/DataManager';
import { findHubKeyGaps, HUB_AUX_KEYS } from '../src/systems/hubKeys';
import { buildBindings } from '../src/systems/InputManager';
import type { Rules } from '../src/types/gameData';

type RawData = typeof raw;
type DefaultKeys = Rules['defaultKeys'];

const KEYS_PATH = 'meta.rules.defaultKeys';
const rules: Rules = new DataManager(raw).rules;

/** defaultKeys 의 칸: move = [위, 왼쪽, 아래, 오른쪽] */
const KEY_SLOTS = ['move[0]', 'move[1]', 'move[2]', 'move[3]', 'attack', 'skill', 'dodge', 'ultimate', 'interact'] as const;
type KeySlot = (typeof KEY_SLOTS)[number];

function withKey(keys: DefaultKeys, slot: KeySlot, code: string): DefaultKeys {
  const move: DefaultKeys['move'] = [...keys.move];
  const next: DefaultKeys = { ...keys, move };
  // 허브의 Q 가림만 분리해 검사할 때 던전 궁극기 기본 키와의 중복을 피한다.
  if (slot !== 'ultimate' && code === keys.ultimate) next.ultimate = 'KeyU';
  switch (slot) {
    case 'move[0]':
      move[0] = code;
      break;
    case 'move[1]':
      move[1] = code;
      break;
    case 'move[2]':
      move[2] = code;
      break;
    case 'move[3]':
      move[3] = code;
      break;
    default:
      next[slot] = code;
  }
  return next;
}

/** 지정 슬롯을 바꾼 데이터 */
function dataWithKey(slot: KeySlot, code: string): RawData {
  const data = structuredClone(raw);
  const keys = withKey(rules.defaultKeys, slot, code);
  data.meta.rules.defaultKeys = { ...keys, move: [...keys.move] };
  return data;
}

function keyOf(keys: DefaultKeys, slot: KeySlot): string {
  return [...keys.move, keys.attack, keys.skill, keys.dodge, keys.ultimate, keys.interact][KEY_SLOTS.indexOf(slot)];
}

function problemsAt(problems: readonly string[], path: string): string[] {
  return problems.filter((problem) => problem.startsWith(`${path}: `));
}

describe('defaultKeys — 쓸 수 있는 키', () => {
  it.each(['NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal'])('숫자패드 연산 키 %s 는 쓸 수 있다', (code) => {
    expect(validateGameData(dataWithKey('interact', code))).toEqual([]);
    expect(validateGameData(dataWithKey('attack', code))).toEqual([]);
  });

  it('기존에 쓸 수 있던 숫자패드 키(Numpad0~9·NumpadEnter)도 그대로다', () => {
    for (const code of ['Numpad0', 'Numpad9', 'NumpadEnter']) expect(validateGameData(dataWithKey('skill', code))).toEqual([]);
  });

  const EXCLUDED = [
    // 편집·탐색 키 (Mac·노트북에는 없거나 Fn 조합, Backspace 는 일부 환경에서 뒤로 가기)
    'Backspace',
    'Delete',
    'Insert',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    // 토글 키 (macOS 는 CapsLock 을 켜고 끌 때만 keydown·keyup, 한/영 전환에도 쓰인다)
    'CapsLock',
    'NumLock',
    'ScrollLock',
    // 브라우저·OS 가 쓰는 키
    'ContextMenu',
    'PrintScreen',
    'Pause',
    // IME·일부 배열 전용 키
    'Lang1',
    'Lang2',
    'KanaMode',
    'IntlBackslash',
    'IntlRo',
    'IntlYen',
    'NumpadEqual',
    'NumpadComma',
    // 수정 키 (InputManager·허브가 ctrl/alt/meta 가 켜진 입력을 무시한다)
    'ControlRight',
    'AltRight',
    'MetaRight',
    // UI·브라우저 기능 키
    'Escape',
    'Tab',
    'F1',
    'F12',
  ];

  it.each(EXCLUDED)('%s 는 KeyboardEvent.code 허용 목록 밖이라 거부한다', (code) => {
    const problems = validateGameData(dataWithKey('interact', code));
    expect(problemsAt(problems, `${KEYS_PATH}.interact`)).toHaveLength(1);
    expect(problems[0]).toContain('KeyboardEvent.code');
    // 형식이 틀리면 허브 보조 키 검사는 하지 않는다
    expect(problems.some((problem) => problem.includes('허브 보조 키'))).toBe(false);
  });
});

describe('defaultKeys — 허브 보조 키 가림 (hubKeys.findHubKeyGaps)', () => {
  it('동봉 JSON 의 기본 키는 어떤 허브 동작도 가리지 않는다', () => {
    expect(findHubKeyGaps(rules)).toEqual([]);
    expect(validateGameData(raw)).toEqual([]);
  });

  const SHOP_OPEN_KEY = HUB_AUX_KEYS.openShop[0];

  it('interact = 상점 열기 보조 키(Q)면 interact 경로로 거부한다 — 서랍이 닫혀 있을 때 Q 가 출격 키가 된다', () => {
    expect(SHOP_OPEN_KEY).toBe('KeyQ');
    const problems = validateGameData(dataWithKey('interact', SHOP_OPEN_KEY));
    expect(problems).toHaveLength(1);
    const [problem] = problemsAt(problems, `${KEYS_PATH}.interact`);
    expect(problem).toContain('"KeyQ" 는 허브 보조 키(상점 열기)와 겹칩니다');
    expect(problem).toContain('서랍(강화 상점)이 닫혀 있을 때 이 키는 출격 키가 되어 상점 열기 키가 하나도 남지 않습니다');
    expect(problem).toContain('(상점 열기 허브 보조 키: KeyQ)');
  });

  it.each([
    { slot: 'attack', becomes: '대화' },
    { slot: 'move[1]', becomes: '이전 캐릭터 선택' },
    { slot: 'move[3]', becomes: '다음 캐릭터 선택' },
  ] as const)('$slot = Q 도 그 경로로 거부한다 (Q 가 $becomes 키가 된다)', ({ slot, becomes }) => {
    const problems = validateGameData(dataWithKey(slot, SHOP_OPEN_KEY));
    expect(problems).toHaveLength(1);
    expect(problemsAt(problems, `${KEYS_PATH}.${slot}`)[0]).toContain(`이 키는 ${becomes} 키가 되어 상점 열기 키가 하나도 남지 않습니다`);
  });

  it.each(['move[0]', 'move[2]', 'skill', 'dodge', 'ultimate'] as const)('%s = Q 는 통과한다 (닫힌 서랍 배치에 쓰이지 않거나, 열린 서랍에서는 Esc 가 닫기로 남는다)', (slot) => {
    expect(validateGameData(dataWithKey(slot, SHOP_OPEN_KEY))).toEqual([]);
  });

  it('interact = ← 는 통과한다 (이전 캐릭터 선택은 데이터 키 move[1] 이 남는다)', () => {
    expect(HUB_AUX_KEYS.selectPrev).toContain('ArrowLeft');
    expect(validateGameData(dataWithKey('interact', 'ArrowLeft'))).toEqual([]);
  });

  it('defaultKeys 에 중복이 있으면 중복만 보고하고 허브 보조 키 검사는 하지 않는다', () => {
    const data = dataWithKey('interact', SHOP_OPEN_KEY);
    data.meta.rules.defaultKeys.attack = SHOP_OPEN_KEY;
    const problems = validateGameData(data);
    expect(problems.some((problem) => problem.includes('같은 키입니다'))).toBe(true);
    expect(problems.some((problem) => problem.includes('허브 보조 키'))).toBe(false);
  });

  // 모든 칸 × 모든 허브 보조 키: 검증기의 판정이 허브가 실제로 만드는 배치(findHubKeyGaps)와 같다
  const auxCodes = [...new Set(Object.values(HUB_AUX_KEYS).flat())];
  const inputAux = Object.values(buildBindings(rules).codes).flat();
  const combos = KEY_SLOTS.flatMap((slot) => auxCodes.map((code) => ({ slot, code })));

  it.each(combos)('$slot = $code: 허브 동작이 비는 경우에만 그 칸의 경로로 거부한다', ({ slot, code }) => {
    const keys = withKey(rules.defaultKeys, slot, code);
    const problems = validateGameData(dataWithKey(slot, code));
    const formatOrInputConflict = problems.some((problem) => problem.includes('KeyboardEvent.code') || problem.includes('보조 키로 쓰는 키'));
    if (formatOrInputConflict) {
      // 형식 밖(Escape)이거나 InputManager 보조 키와 겹치면 그 문제로 거부되고 허브 보조 키 문구는 나오지 않는다
      expect(code === 'Escape' || inputAux.includes(code)).toBe(true);
      expect(problems.some((problem) => problem.includes('허브 보조 키'))).toBe(false);
      return;
    }
    const gaps = findHubKeyGaps({ ...rules, defaultKeys: keys });
    expect(keyOf(keys, slot)).toBe(code);
    if (gaps.length === 0) {
      expect(problems).toEqual([]);
    } else {
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.every((problem) => problem.startsWith(`${KEYS_PATH}.${slot}: `) && problem.includes('허브 보조 키'))).toBe(true);
      for (const gap of gaps) expect(gap.auxCodes).toContain(code);
    }
  });
});
