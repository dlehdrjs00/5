/**
 * 키 라벨(InputManager.keyLabel)과 그 라벨을 화면에 쓰는 곳의 불변식.
 * - meta.rules.defaultKeys 로 쓸 수 있는 키(DataManager 가 허용하는 KeyboardEvent.code)는 모두 라벨이 있고(코드 이름이 그대로
 *   나오지 않는다), ShiftLeft·ShiftRight 를 빼면 서로 다른 키의 라벨이 겹치지 않는다.
 * - 숫자패드 키는 본체 키와 구분되게 'Num' 으로 시작한다: Num0~Num9, Num+·Num-·Num*·Num/·Num., NumEnter (본체 Enter 는 'Enter').
 * - 허브 키캡: 키캡에 보이는 라벨의 키를 누르면 그 배치에서 그 동작이 실행된다. defaultKeys 의 한 칸을 허용 키 전부로 하나씩
 *   바꿔 본 데이터 가운데 검증을 통과하는 것 전부에서 확인한다 (Enter·NumpadEnter 묶음 규칙 = hubViewModel.HUB_KEYCAP_TWINS).
 * - 던전 키 안내: 같은 라벨로 보이는 키는 모두 그 동작에 묶여 있다 (Shift = ShiftLeft·ShiftRight, 둘은 늘 함께 스킬 키다).
 * 허용 키 목록은 여기에 적어 두지 않고 후보(KeyboardEvent.code 표준 값)를 validateGameData 에 넣어 판정한다 —
 * 허용 목록에 키가 더해지면 이 테스트가 그 키의 라벨을 요구한다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData, Rules } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import { makeInput } from '../src/sim/testSupport';
import { DataManager, validateGameData } from '../src/systems/DataManager';
import { INPUT_ACTIONS, buildBindings, keyLabel } from '../src/systems/InputManager';
import { HUB_AUX_KEYS, buildHubKeyMap, hubKeyActionFor, hubKeyCodesOf } from '../src/systems/hubKeys';
import type { HubKeyAction, HubKeyLayoutName } from '../src/systems/hubKeys';
import { HUB_KEYCAP_TWINS, hubKeyCaps } from '../src/scenes/hubViewModel';
import {
  buildHudState,
  buildKeyHints,
  buildResultConfirmKeys,
  createDungeonViewContext,
  describeKeys,
} from '../src/scenes/dungeonViewModel';
import { UI_TEXT, formatText } from '../src/ui/strings';

type RawData = typeof raw;
type DefaultKeys = Rules['defaultKeys'];

const KEYS_PATH = 'meta.rules.defaultKeys';
const rules: Rules = new DataManager(raw).rules;

/** defaultKeys 의 칸: move = [위, 왼쪽, 아래, 오른쪽] */
type KeySlot = 'move[0]' | 'move[1]' | 'move[2]' | 'move[3]' | 'attack' | 'skill' | 'dodge' | 'ultimate' | 'interact';
const KEY_SLOTS: readonly KeySlot[] = ['move[0]', 'move[1]', 'move[2]', 'move[3]', 'attack', 'skill', 'dodge', 'ultimate', 'interact'];
const BUNDLED_KEYS = [
  ...rules.defaultKeys.move,
  rules.defaultKeys.attack,
  rules.defaultKeys.skill,
  rules.defaultKeys.dodge,
  rules.defaultKeys.ultimate,
  rules.defaultKeys.interact,
];

function withKey(keys: DefaultKeys, slot: KeySlot, code: string): DefaultKeys {
  const move: DefaultKeys['move'] = [...keys.move];
  const next: DefaultKeys = { ...keys, move };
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

/** defaultKeys 를 통째로 바꾼 데이터 (원본 JSON 은 건드리지 않는다) */
function dataWithKeys(keys: DefaultKeys): RawData {
  const data = structuredClone(raw);
  data.meta.rules.defaultKeys = { ...keys, move: [...keys.move] };
  return data;
}

function rulesWithKeys(keys: DefaultKeys): Rules {
  return { ...rules, defaultKeys: keys };
}

function range(count: number, from = 0): number[] {
  return Array.from({ length: count }, (_, index) => from + index);
}

/**
 * 후보 키 — KeyboardEvent.code 표준 값 (UI Events KeyboardEvent code Values: 글자·기능·편집·방향·숫자패드·기능 키 줄·미디어 키와
 * 옛 키보드 전용 키). 이 가운데 무엇을 쓸 수 있는지는 아래에서 DataManager 검증으로 판정한다.
 */
const CANDIDATE_CODES: readonly string[] = [
  ...range(26).map((index) => `Key${String.fromCharCode(65 + index)}`),
  ...range(10).map((digit) => `Digit${digit}`),
  ...['Backquote', 'Backslash', 'BracketLeft', 'BracketRight', 'Comma', 'Equal', 'Minus', 'Period', 'Quote', 'Semicolon', 'Slash'],
  ...['IntlBackslash', 'IntlRo', 'IntlYen'],
  ...['AltLeft', 'AltRight', 'Backspace', 'CapsLock', 'ContextMenu', 'ControlLeft', 'ControlRight', 'Enter'],
  ...['MetaLeft', 'MetaRight', 'ShiftLeft', 'ShiftRight', 'Space', 'Tab'],
  ...['Convert', 'KanaMode', 'Lang1', 'Lang2', 'Lang3', 'Lang4', 'Lang5', 'NonConvert'],
  ...['Delete', 'End', 'Help', 'Home', 'Insert', 'PageDown', 'PageUp'],
  ...['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'],
  'NumLock',
  ...range(10).map((digit) => `Numpad${digit}`),
  ...['NumpadAdd', 'NumpadBackspace', 'NumpadClear', 'NumpadClearEntry', 'NumpadComma', 'NumpadDecimal', 'NumpadDivide'],
  ...['NumpadEnter', 'NumpadEqual', 'NumpadHash', 'NumpadMemoryAdd', 'NumpadMemoryClear', 'NumpadMemoryRecall'],
  ...['NumpadMemoryStore', 'NumpadMemorySubtract', 'NumpadMultiply', 'NumpadParenLeft', 'NumpadParenRight', 'NumpadStar'],
  'NumpadSubtract',
  'Escape',
  ...range(24, 1).map((n) => `F${n}`),
  ...['Fn', 'FnLock', 'PrintScreen', 'ScrollLock', 'Pause'],
  ...['BrowserBack', 'BrowserFavorites', 'BrowserForward', 'BrowserHome', 'BrowserRefresh', 'BrowserSearch', 'BrowserStop'],
  ...['Eject', 'LaunchApp1', 'LaunchApp2', 'LaunchMail', 'MediaPlayPause', 'MediaSelect', 'MediaStop', 'MediaTrackNext'],
  ...['MediaTrackPrevious', 'Power', 'Sleep', 'AudioVolumeDown', 'AudioVolumeMute', 'AudioVolumeUp', 'WakeUp'],
  ...['Hyper', 'Super', 'Turbo', 'Abort', 'Resume', 'Suspend', 'Again', 'Copy', 'Cut', 'Find', 'Open', 'Paste', 'Props'],
  ...['Select', 'Undo', 'Hiragana', 'Katakana', 'Unidentified'],
];

/** 한 칸만 바꾼 데이터의 검증 결과 (같은 조합은 한 번만 검증한다 — 전수 탐색이 같은 조합을 여러 번 묻는다) */
const singleKeyProblems = new Map<string, readonly string[]>();
function problemsWithKey(slot: KeySlot, code: string): readonly string[] {
  const cacheKey = `${slot}=${code}`;
  let problems = singleKeyProblems.get(cacheKey);
  if (problems === undefined) {
    problems = validateGameData(dataWithKeys(withKey(rules.defaultKeys, slot, code)));
    singleKeyProblems.set(cacheKey, problems);
  }
  return problems;
}

/** 그 칸에 넣었을 때 키 형식(KeyboardEvent.code 허용 목록) 오류가 나는가 — 중복·보조 키 충돌 같은 다른 오류는 세지 않는다 */
function hasFormatProblem(slot: KeySlot, code: string): boolean {
  return problemsWithKey(slot, code).some(
    (problem) => problem.startsWith(`${KEYS_PATH}.${slot}: `) && problem.includes('KeyboardEvent.code'),
  );
}

/** defaultKeys 로 쓸 수 있는 키 — 후보를 interact 칸에 넣어 형식 오류가 없는 것 */
const ALLOWED_CODES: readonly string[] = CANDIDATE_CODES.filter((code) => !hasFormatProblem('interact', code));

/** defaultKeys 한 칸만 바꾼 데이터 */
interface KeyVariant {
  readonly slot: KeySlot;
  readonly code: string;
  readonly rules: Rules;
}

function describeVariant(variant: KeyVariant): string {
  return `${variant.slot}=${variant.code}`;
}

/** 한 칸을 허용 키 전부로 하나씩 바꿔 본 데이터 가운데 검증을 통과하는 것 전부 */
const VALID_VARIANTS: readonly KeyVariant[] = KEY_SLOTS.flatMap((slot) =>
  ALLOWED_CODES.flatMap((code): KeyVariant[] =>
    problemsWithKey(slot, code).length === 0 ? [{ slot, code, rules: rulesWithKeys(withKey(rules.defaultKeys, slot, code)) }] : [],
  ),
);

/** 화면에 그 라벨로 보이는 키 전부 (후보 전체에서 찾는다 — 허용 키와 허브 보조 키를 모두 포함한다) */
function codesShownAs(label: string): string[] {
  return CANDIDATE_CODES.filter((code) => keyLabel(code) === label);
}

describe('defaultKeys 로 쓸 수 있는 키 찾기 (validateGameData 로 판정)', () => {
  it('후보에 중복이 없고, 동봉 JSON 의 기본 키와 허브·입력 보조 키를 모두 담고 있다', () => {
    expect(new Set(CANDIDATE_CODES).size).toBe(CANDIDATE_CODES.length);
    const known = [
      ...BUNDLED_KEYS,
      ...Object.values(HUB_AUX_KEYS).flat(),
      ...Object.values(buildBindings(rules).codes).flat(),
    ];
    for (const code of known) expect(CANDIDATE_CODES, code).toContain(code);
  });

  it('동봉 JSON 의 기본 키는 모두 허용 키이고, 허용 목록 밖의 후보(Escape·Tab·F1 등)는 걸러진다', () => {
    for (const code of BUNDLED_KEYS) {
      expect(ALLOWED_CODES, code).toContain(code);
    }
    expect(ALLOWED_CODES.length).toBeGreaterThan(KEY_SLOTS.length);
    expect(ALLOWED_CODES.length).toBeLessThan(CANDIDATE_CODES.length);
    for (const code of ['Escape', 'Tab', 'F1', 'ControlLeft', 'NumpadEqual']) expect(ALLOWED_CODES, code).not.toContain(code);
  });

  it('허용 키는 어느 칸에서든 검증을 통과하는 키와 같다 (형식 오류 문구에 기대지 않는 교차 확인)', () => {
    const usable = ALLOWED_CODES.filter((code) => VALID_VARIANTS.some((variant) => variant.code === code));
    expect(usable).toEqual(ALLOWED_CODES);
    // 허용 목록 밖의 후보는 어느 칸에 넣어도 통과하지 못한다
    for (const code of CANDIDATE_CODES.filter((candidate) => !ALLOWED_CODES.includes(candidate))) {
      expect(hasFormatProblem('skill', code), code).toBe(true);
    }
    // 동봉 JSON 그대로인 조합(그 칸의 원래 키)도 칸마다 들어 있다
    KEY_SLOTS.forEach((slot, index) => {
      expect(VALID_VARIANTS.some((variant) => variant.slot === slot && variant.code === BUNDLED_KEYS[index]), slot).toBe(true);
    });
  });
});

describe('keyLabel — 허용 키의 표시 라벨', () => {
  /** 팀 결정으로 정한 숫자패드 라벨 */
  const NUMPAD_LABELS: Readonly<Record<string, string>> = {
    NumpadAdd: 'Num+',
    NumpadSubtract: 'Num-',
    NumpadMultiply: 'Num*',
    NumpadDivide: 'Num/',
    NumpadDecimal: 'Num.',
    NumpadEnter: 'NumEnter',
  };
  /** 코드 이름이 곧 키에 적힌 이름인 키 — 라벨이 코드 이름과 같은 유일한 경우 */
  const SELF_NAMED_CODES = ['Enter', 'Space'];

  it('숫자패드 연산 키와 숫자패드 Enter 는 Num 으로 시작하는 라벨을 쓴다 (Numpad0~9 의 Num0~Num9 와 같은 계열)', () => {
    for (const [code, label] of Object.entries(NUMPAD_LABELS)) {
      expect(ALLOWED_CODES, code).toContain(code);
      expect(keyLabel(code), code).toBe(label);
    }
    for (const digit of range(10)) expect(keyLabel(`Numpad${digit}`)).toBe(`Num${digit}`);
    const prefix = keyLabel('Numpad0').slice(0, -1);
    for (const code of ALLOWED_CODES.filter((allowed) => allowed.startsWith('Numpad'))) {
      expect(keyLabel(code).startsWith(prefix), code).toBe(true);
    }
    // 본체 Enter 와 숫자패드 Enter 는 라벨로 구분된다
    expect(keyLabel('Enter')).toBe('Enter');
    expect(keyLabel('NumpadEnter')).not.toBe(keyLabel('Enter'));
  });

  it('모든 허용 키에 라벨이 있다 — 코드 이름이 그대로 나오는 것은 이름이 곧 키 이름인 Enter·Space 뿐이다', () => {
    for (const code of ALLOWED_CODES) {
      expect(typeof keyLabel(code), code).toBe('string');
      expect(keyLabel(code).length, code).toBeGreaterThan(0);
    }
    expect(ALLOWED_CODES.filter((code) => keyLabel(code) === code).sort()).toEqual([...SELF_NAMED_CODES].sort());
  });

  it('서로 다른 허용 키의 라벨은 겹치지 않는다 — 예외는 ShiftLeft·ShiftRight(둘 다 Shift)뿐이다', () => {
    const byLabel = new Map<string, string[]>();
    for (const code of ALLOWED_CODES) byLabel.set(keyLabel(code), [...(byLabel.get(keyLabel(code)) ?? []), code]);
    const shared = [...byLabel.values()].filter((codes) => codes.length > 1).map((codes) => [...codes].sort());
    expect(shared).toEqual([['ShiftLeft', 'ShiftRight']]);
  });

  it('목록에 없는 코드는 그대로 돌려준다 (객체 기본 속성 이름이어도 문자열이다)', () => {
    for (const code of ['F1', 'IntlYen', 'constructor', 'toString', 'hasOwnProperty', '__proto__', '']) {
      expect(keyLabel(code), code).toBe(code);
    }
  });
});

describe('Shift — 두 키가 같은 라벨을 쓰는 유일한 경우', () => {
  const SHIFT_CODES = ALLOWED_CODES.filter((code) => keyLabel(code) === keyLabel('ShiftLeft'));

  it('ShiftLeft·ShiftRight 는 InputManager 가 스킬 보조 키로 함께 묶는다 (동봉 JSON)', () => {
    expect([...SHIFT_CODES].sort()).toEqual(['ShiftLeft', 'ShiftRight']);
    const bindings = buildBindings(rules);
    for (const code of SHIFT_CODES) {
      expect(bindings.codes.skill, code).toContain(code);
      for (const action of INPUT_ACTIONS.filter((other) => other !== 'skill')) expect(bindings.codes[action], action).not.toContain(code);
    }
  });

  it('스킬 칸이 아닌 곳에 Shift 를 쓰면 보조 키 충돌로 거부하고, 스킬 칸에서는 통과한다', () => {
    for (const code of SHIFT_CODES) {
      for (const slot of KEY_SLOTS) {
        const problems = problemsWithKey(slot, code);
        if (slot === 'skill') {
          expect(problems, `${slot}=${code}`).toEqual([]);
        } else {
          const atSlot = problems.filter((problem) => problem.startsWith(`${KEYS_PATH}.${slot}: `));
          expect(atSlot.some((problem) => problem.includes('보조 키로 쓰는 키')), `${slot}=${code}`).toBe(true);
        }
      }
    }
  });

  it('검증을 통과한 모든 조합에서 두 Shift 는 스킬에만, 함께 묶인다', () => {
    for (const variant of VALID_VARIANTS) {
      const bindings = buildBindings(variant.rules);
      for (const action of INPUT_ACTIONS) {
        const bound = SHIFT_CODES.filter((code) => bindings.codes[action].includes(code));
        expect(bound, `${describeVariant(variant)} ${action}`).toEqual(action === 'skill' ? SHIFT_CODES : []);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 허브 키캡: 키캡에 보이는 라벨의 키를 누르면 그 동작이 실행된다
// ---------------------------------------------------------------------------

/** 화면의 키캡 한 묶음: 그 배치(서랍 닫힘 room / 열림 shop)에서 그 동작의 키로 보이는 라벨 */
interface ShownKeycaps {
  readonly layout: HubKeyLayoutName;
  readonly action: HubKeyAction;
  readonly labels: readonly string[];
}

/** HubScene 이 HubView 에 넘기는 키캡 전부 — 출격 버튼 키캡(상호작용 키 라벨)과 hubKeyCaps 결과 */
function shownHubKeycaps(variantRules: Rules): ShownKeycaps[] {
  const caps = hubKeyCaps(buildHubKeyMap(variantRules), keyLabel);
  return [
    { layout: 'room', action: 'depart', labels: [keyLabel(variantRules.defaultKeys.interact)] },
    { layout: 'room', action: 'selectPrev', labels: caps.selectPrev },
    { layout: 'room', action: 'selectNext', labels: caps.selectNext },
    { layout: 'room', action: 'talk', labels: caps.talk },
    { layout: 'room', action: 'openShop', labels: caps.openShop },
    { layout: 'shop', action: 'closeShop', labels: caps.closeShop },
    { layout: 'shop', action: 'shopPrev', labels: caps.shopPrev },
    { layout: 'shop', action: 'shopNext', labels: caps.shopNext },
    { layout: 'shop', action: 'buy', labels: caps.buy },
  ];
}

/**
 * 키캡과 실제 키 동작이 어긋난 곳 (없으면 빈 배열).
 * ① 키캡에 보이는 라벨마다, 그 라벨로 보이는 모든 키(묶음 규칙으로 그 키캡이 대신하는 짝 키 포함)가 그 배치에서 그 동작이어야 한다.
 * ② 동작에 묶인 키는 빠짐없이 키캡으로 보여야 한다 — 자기 라벨로 보이거나, 같은 동작에 함께 묶인 대표 키의 키캡이 대신한다.
 */
function hubKeycapMismatches(variantRules: Rules): string[] {
  const map = buildHubKeyMap(variantRules);
  const out: string[] = [];
  for (const { layout, action, labels } of shownHubKeycaps(variantRules)) {
    const shopOpen = layout === 'shop';
    const bound = hubKeyCodesOf(map[layout], action);
    if (labels.length === 0) out.push(`${layout} ${action}: 키캡이 없다`);
    for (const label of labels) {
      const twins = HUB_KEYCAP_TWINS.filter((pair) => keyLabel(pair.primary) === label && bound.includes(pair.primary)).flatMap(
        (pair) => pair.twins.filter((twin) => bound.includes(twin)),
      );
      const codes = [...codesShownAs(label), ...twins];
      if (codes.length === 0) out.push(`${layout} ${action} [${label}]: 이 라벨의 키가 없다`);
      for (const code of codes) {
        const actual = hubKeyActionFor(map, code, shopOpen);
        if (actual !== action) out.push(`${layout} ${action} [${label}]: ${code} 를 누르면 ${String(actual)}`);
      }
    }
    for (const code of bound) {
      if (labels.includes(keyLabel(code))) continue;
      const covered = HUB_KEYCAP_TWINS.some(
        (pair) => pair.twins.includes(code) && bound.includes(pair.primary) && labels.includes(keyLabel(pair.primary)),
      );
      if (!covered) out.push(`${layout} ${action}: ${code} 의 키캡이 없다`);
    }
  }
  return out;
}

describe('허브 키캡 불변식 — 키캡에 보이는 라벨의 키를 누르면 그 동작이 실행된다', () => {
  it('한 칸을 허용 키 전부로 하나씩 바꿔 본 유효 데이터 전체에서 어긋난 키캡이 없다', () => {
    expect(VALID_VARIANTS.length).toBeGreaterThan(ALLOWED_CODES.length);
    const mismatches = VALID_VARIANTS.flatMap((variant) =>
      hubKeycapMismatches(variant.rules).map((mismatch) => `${describeVariant(variant)} → ${mismatch}`),
    );
    expect(mismatches).toEqual([]);
  });

  it('묶음 표의 대표 키와 짝을 서로 다른 두 칸에 나눠 넣은 유효 데이터에서도 어긋난 키캡이 없다', () => {
    const mismatches: string[] = [];
    let valid = 0;
    for (const { primary, twins } of HUB_KEYCAP_TWINS) {
      for (const twin of twins) {
        for (const primarySlot of KEY_SLOTS) {
          for (const twinSlot of KEY_SLOTS.filter((slot) => slot !== primarySlot)) {
            const keys = withKey(withKey(rules.defaultKeys, primarySlot, primary), twinSlot, twin);
            if (validateGameData(dataWithKeys(keys)).length > 0) continue;
            valid += 1;
            for (const mismatch of hubKeycapMismatches(rulesWithKeys(keys))) {
              mismatches.push(`${primarySlot}=${primary}, ${twinSlot}=${twin} → ${mismatch}`);
            }
          }
        }
      }
    }
    expect(valid).toBeGreaterThan(0);
    expect(mismatches).toEqual([]);
  });

  it('묶음 표: 대표 키와 짝은 같은 허브 동작의 보조 키로 함께 묶이고(그래야 묶어 보일 일이 생긴다) 라벨이 서로 다르다', () => {
    expect(HUB_KEYCAP_TWINS.length).toBeGreaterThan(0);
    for (const { primary, twins } of HUB_KEYCAP_TWINS) {
      expect(twins.length).toBeGreaterThan(0);
      const together = Object.values(HUB_AUX_KEYS).some((codes) => codes.includes(primary) && twins.every((twin) => codes.includes(twin)));
      expect(together, primary).toBe(true);
      for (const twin of twins) expect(keyLabel(twin), twin).not.toBe(keyLabel(primary));
    }
  });
});

// ---------------------------------------------------------------------------
// 던전 표시: 키 안내·문 안내·결과 화면 키캡
// ---------------------------------------------------------------------------

describe('던전 키 표시 — 같은 라벨로 보이는 키는 모두 그 동작에 묶여 있다', () => {
  it('검증을 통과한 모든 조합에서, 동작에 묶인 키의 라벨로 보이는 키는 전부 그 동작의 키다', () => {
    const mismatches: string[] = [];
    for (const variant of VALID_VARIANTS) {
      const bindings = buildBindings(variant.rules);
      for (const action of INPUT_ACTIONS) {
        for (const code of bindings.codes[action]) {
          for (const same of codesShownAs(keyLabel(code))) {
            if (!bindings.codes[action].includes(same)) {
              mismatches.push(`${describeVariant(variant)} → ${action} [${keyLabel(code)}]: ${same} 는 ${action} 키가 아니다`);
            }
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('하단 키 안내(buildKeyHints)에는 라벨만 나온다 — 어느 조합에서도 코드 이름이 그대로 보이지 않는다', () => {
    const rawNames = ALLOWED_CODES.filter((code) => keyLabel(code) !== code);
    for (const variant of VALID_VARIANTS) {
      const hints = buildKeyHints(variant.rules);
      expect(rawNames.filter((code) => hints.includes(code)), describeVariant(variant)).toEqual([]);
      expect(hints, describeVariant(variant)).toContain(keyLabel(variant.code));
    }
  });

  it('숫자패드 키를 쓰면 키 안내·문 안내·결과 화면 키캡이 Num 라벨로 나온다 (interact = NumpadAdd)', () => {
    const code = 'NumpadAdd';
    const label = keyLabel(code);
    expect(label).toBe('Num+');
    const keys = withKey(rules.defaultKeys, 'interact', code);
    expect(problemsWithKey('interact', code)).toEqual([]);
    const variantRules = rulesWithKeys(keys);

    expect(describeKeys([code])).toBe(label);
    const bindings = buildBindings(variantRules);
    expect(buildKeyHints(variantRules)).toBe(
      formatText(UI_TEXT.keyHintsTemplate, {
        move: variantRules.defaultKeys.move.map(keyLabel).join(''),
        attack: describeKeys(bindings.codes.attack, [UI_TEXT.keyMouse]),
        skill: describeKeys(bindings.codes.skill),
        dodge: describeKeys(bindings.codes.dodge),
        ultimate: describeKeys(bindings.codes.ultimate),
        interact: label,
      }),
    );
    expect(buildKeyHints(variantRules)).not.toContain(code);
    const confirm = buildResultConfirmKeys(variantRules);
    expect(confirm.keyLabel).toBe(label);
    expect(confirm.codes).toContain(code);

    // 런 맥락과 문 앞 하단 안내
    const data = dataWithKeys(keys) as unknown as GameData;
    const sim = new RunSimulation({ data, characterId: data.hub.selectableIds[0] ?? '', seed: 3 });
    const ctx = createDungeonViewContext(sim, { portraitUrl: null, weaponIconUrl: (): string | null => null });
    expect(ctx.interactKeyLabel).toBe(label);
    sim.step(makeInput());
    const door = sim.plan.rooms[0]?.exit?.doorPx ?? [0, 0];
    sim.queueDebug({ type: 'teleportPlayer', x: door[0], y: door[1] });
    sim.step(makeInput());
    const keyCap = formatText(UI_TEXT.keyCap, { key: label });
    expect(buildHudState(sim, ctx).prompt).toBe(formatText(UI_TEXT.promptDoorOpen, { key: keyCap }));
  });

  it('공격 키가 숫자패드 Enter 면 키 안내는 NumEnter 로 보인다 (본체 Enter 는 공격 키가 아니다)', () => {
    const keys = withKey(rules.defaultKeys, 'attack', 'NumpadEnter');
    expect(problemsWithKey('attack', 'NumpadEnter')).toEqual([]);
    const bindings = buildBindings(rulesWithKeys(keys));
    expect(bindings.codes.attack).not.toContain('Enter');
    const attackHint = describeKeys(bindings.codes.attack);
    expect(attackHint.split(UI_TEXT.keyAltJoin)).toContain(keyLabel('NumpadEnter'));
    expect(attackHint.split(UI_TEXT.keyAltJoin)).not.toContain(keyLabel('Enter'));
  });
});
