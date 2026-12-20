/**
 * 게임 데이터 관리자 — 단일 진실 원천(src/data/sunshower_mvp.json)을 읽어 검증·동결한 뒤 제공한다.
 *
 * - validateGameData(raw)
 *   1) 구조 검사: 필수 키, 알 수 없는 키(기본 거부), 값 타입, 리터럴(열거) 값, 수치 범위, 무기 category/kind·적 attack.kind 별 필드.
 *      구조 스키마는 Shape<T> 매핑으로 GameData 타입과 컴파일 타임에 1:1 로 묶여 있고, 객체는 선언되지 않은 키를 거부하므로
 *      JSON ↔ 스키마 ↔ 타입의 키 집합이 런타임에도 1:1 로 맞는다.
 *      - 지원 값 고정: 현재 구현이 일부 값의 동작만 가진 규칙 값(fixedBool/fixedNum/supportedNum)은 다른 값을
 *        "지원하지 않는 값" 으로 거부한다. (읽는 코드가 없거나 구별되는 동작이 없어 조용히 무시되던 값.
 *        목록은 docs/IMPLEMENTATION_SPEC.md §3.1)
 *      - 저장·정산 수량(업그레이드 비용·레벨, saveDefault, 보상 금액)은 0 이상 안전 정수(Number.isSafeInteger)만 받는다.
 *      - 정의 id 는 객체 키로 쓸 수 없는 예약 이름(SaveManager 의 UNSAFE_KEYS 와 Object.prototype 이 물려주는 이름)을 받지 않는다.
 *        통화·업그레이드·캐릭터 id 는 저장 레코드의 키가 되므로, 검증을 통과한 데이터는 SaveManager 가 거부하지 않는다.
 *      - dungeon.normalCountOptions 의 값은 0..MAX_NORMAL_ROOMS 정수만 받는다 (HUD 가 감당하는 구현 지원 범위).
 *      - 규칙 간 검사: tickOrder ↔ 우선순위 플래그, defaultKeys 형식·중복·InputManager 보조 키 충돌·허브 보조 키 가림,
 *        공격 한 주기 시간 > 0 등.
 *   2) 교차 참조 검사: 무기/적/캐릭터/패턴 id 참조, saveDefault 키 집합과 초기 레벨(levelStart), 업그레이드 target 경로,
 *      대사 화자, 좌표 범위, 바닥 무기 자리(일반 방 정리 때 놓일 수 있는 dungeon.loot.rollsPerRoom 개의 자리가 모두 방 범위 안 —
 *      시뮬레이션과 같은 sim/lootSlots 로 계산), 적 거리 밴드 폭(한 틱 이동량 이상), 기본 무기 MP 비용, 한 런 최대 보상(안전 정수 이하).
 *      교차 검사는 구조가 일부 망가져 있어도 확인 가능한 항목은 모두 보고하도록 방어적으로 읽는다.
 *   3) 원본 전용 검사: 강화(mode add)가 바꾸지 않는 것만 보므로 강화 적용 사본에는 적용하지 않는다.
 *      - 설명용 사본: 런타임이 읽지 않는 weapons[].fireRate 가 실제 값(intervalMs)과 맞는지 본다 (강화는 실제 값만 바꾼다).
 *      - 텍스처 키 충돌: 1)·2) 가 통과하면 소비자인 에셋 매니페스트(buildAssetManifest)를 만들어 텍스처 키가 서로 겹치지 않는지 본다
 *        (예: 원거리 무기 id "enemy" 의 투사체 키 = 적 탄 공용 키. 키는 id 와 무기 kind 로만 정해지고 강화는 숫자만 바꾼다).
 *   4) 강화 적용 사본 검사: 1)~3) 이 모두 통과하면 런 시작과 같은 buildRunData 로 업그레이드를 적용한 사본
 *      (업그레이드마다 단독 Lv 1..maxLevel, 그 뒤 전부 최대 레벨)을 1)·2) 로 다시 검사한다.
 *   문제는 "경로: 설명" 형식의 한글 문자열 배열로 반환한다. 빈 배열 = 정상.
 * - DataManager.get(): JSON import 로 1회 생성하는 싱글톤. 검증 실패 시 console.error 후 DataError 를 던진다.
 * - data 는 깊게 동결(deep freeze)된 원본이다. 런마다 바뀌는 값은 createRunCopy()(applyTo: freshRunCopy) 사본에서만 다룬다.
 */
import raw from '../data/sunshower_mvp.json';
import { FLOOR_ITEM_SPREAD_PX, floorItemSlotPx } from '../sim/lootSlots';
import { msToTicksCeil } from '../sim/time';
import { DIALOGUE_CATEGORIES } from '../types/gameData';
import type {
  AimPriorityKey,
  AimRules,
  Appearance,
  ArtSpec,
  AttackRules,
  BossDef,
  BossPatternDef,
  CharacterDef,
  CharacterRole,
  CharacterStats,
  ChargeAttackDef,
  ChargePatternDef,
  ChargePatternPhase,
  ClearableAttackKind,
  ClearCancelKey,
  CombatResetKey,
  CurrencyDef,
  DamageRules,
  DefaultKeys,
  DialogueCondition,
  DialogueEntry,
  DialogueLine,
  DialoguePolicy,
  Dialogues,
  DodgeRules,
  DungeonDef,
  DungeonOrderToken,
  Economy,
  EdgeDistanceRule,
  EnemyAIRules,
  EnemyAttackDef,
  EnemyDef,
  FacingUpdateSource,
  GameData,
  GroundAttackDef,
  GroundPatternDef,
  GroundPatternPhase,
  Hub,
  LootRules,
  MascotDef,
  MeleeWeaponDef,
  Meta,
  MetaUnits,
  NoMeleeTargetFallback,
  Palette,
  ProjectileAttackDef,
  ProjectileEndCause,
  Px2,
  RadialPatternDef,
  RadialPatternPhase,
  RangedWeaponDef,
  Rarity,
  ResourceKey,
  ReturnOutcome,
  ReturnOutcomeByEvent,
  RewardDef,
  RoomKindKey,
  RouteStepDef,
  Rules,
  RunRules,
  ShopRules,
  ShotDef,
  SkillDef,
  SkillRangeRule,
  SlashSkillDef,
  TargetPulseSkillDef,
  TickPhase,
  UltimateDef,
  UltimateRules,
  UpgradeDef,
  WeaponDef,
  WeightedId,
} from '../types/gameData';
import { buildAssetManifest, type AssetEntry, type PlaceholderSpec } from './AssetManifest';
import { buildHubKeyMap, findHubKeyGaps, hubKeyActionFor, type HubKeyAction, type HubKeyLayoutName } from './hubKeys';
import { buildBindings, INPUT_ACTIONS, type InputAction } from './InputManager';
import { UNSAFE_KEYS } from './SaveManager';
import { buildRunData, resolvePath } from './UpgradeApplier';

// ---------------------------------------------------------------------------
// 오류 타입
// ---------------------------------------------------------------------------

/** 게임 데이터가 잘못되었거나, 요청한 정의(id)가 없을 때 던지는 오류 */
export class DataError extends Error {
  /** 검증 문제 목록 (조회 실패처럼 검증과 무관한 오류면 빈 배열) */
  readonly problems: readonly string[];

  constructor(message: string, problems: readonly string[] = []) {
    super(message);
    this.name = 'DataError';
    this.problems = problems;
  }
}

/** 검증 문제 목록을 콘솔/오류 메시지용 여러 줄 문자열로 만든다 */
export function formatDataProblems(problems: readonly string[]): string {
  return [`게임 데이터 검증 실패 (${problems.length}건)`, ...problems.map((problem) => ` - ${problem}`)].join('\n');
}

// ---------------------------------------------------------------------------
// 공통 헬퍼
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function joinPath(base: string, key: string): string {
  return base === '' ? key : `${base}.${key}`;
}

/** 배열 원소 경로. 원소가 id 를 가진 객체면 읽기 쉽도록 id 를 덧붙인다 (예: weapons[3:full_moon_jade]) */
function indexPath(base: string, index: number, element?: unknown): string {
  const id = isRecord(element) && typeof element.id === 'string' && element.id !== '' ? `:${element.id}` : '';
  return `${base}[${index}${id}]`;
}

function pathLabel(path: string): string {
  return path === '' ? '(루트)' : path;
}

function quote(text: string): string {
  return `"${text}"`;
}

/** 문제 메시지에 넣을 짧은 값 표현 */
function describe(value: unknown): string {
  if (value === undefined) return '없음';
  if (value === null) return 'null';
  if (isList(value)) return `배열(길이 ${value.length})`;
  if (typeof value === 'object') return '객체';
  if (typeof value === 'string') return quote(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  return String(value);
}

/** 문제를 기록하고 false 를 반환한다 */
function report(out: string[], path: string, message: string): false {
  out.push(`${pathLabel(path)}: ${message}`);
  return false;
}

// ---------------------------------------------------------------------------
// 구조 검사기 (미니 스키마)
// ---------------------------------------------------------------------------

type CheckFn = (value: unknown, path: string, out: string[]) => boolean;
type Refine<T> = (value: T, path: string, out: string[]) => void;

/**
 * 구조 검사기. check 는 문제를 out 에 쌓고, 값(하위 포함)에 문제가 없으면 true 를 반환한다.
 * __type 은 런타임에 존재하지 않는 유령 필드로, 검사기를 GameData 의 해당 필드 타입에 묶는다.
 */
interface Validator<T> {
  readonly check: CheckFn;
  /** 객체 키가 없어도 되는가 (DialogueCondition 의 선택 키) */
  readonly optional: boolean;
  readonly __type?: T;
}

/** 타입 T 의 모든 키에 대해 그 필드 타입의 검사기를 요구하는 매핑 (누락/초과 키는 컴파일 오류) */
type Shape<T> = { readonly [K in keyof T]-?: Validator<T[K]> };

/** 판별 유니온 T 에서 판별 키 K 의 값이 D 인 변형 */
type VariantOf<T, K extends keyof T, D> = T extends unknown ? (D extends T[K] ? T : never) : never;
type VariantTable<T, K extends keyof T> = { readonly [D in Extract<T[K], string>]: Validator<VariantOf<T, K, D>> };

interface NumberRule {
  int?: boolean;
  min?: number;
  max?: number;
  /** 초과(>) 하한 */
  gt?: number;
}

interface ListRule<T> {
  min?: number;
  /** 원소 객체의 id 중복 금지 */
  uniqueIds?: boolean;
  /** 원시값 원소 중복 금지 */
  uniqueValues?: boolean;
  /** 원소가 모두 유효할 때만 실행되는 추가 검사 */
  refine?: Refine<T[]>;
}

interface ObjectRule<T> {
  /**
   * 선언되지 않은 키를 문제로 보고 (기본 true).
   * 오타 키(예: critMultiplier, contactDamge)가 조용히 무시되지 않도록 JSON 키 집합을 타입과 1:1 로 맞춘다.
   */
  exact?: boolean;
  /** 모든 필드가 유효할 때만 실행되는 추가 검사 */
  refine?: Refine<T>;
}

function makeValidator<T>(check: CheckFn, optional = false): Validator<T> {
  return { check, optional };
}

function runRefine<T>(refine: Refine<T>, value: T, path: string, out: string[]): boolean {
  const before = out.length;
  refine(value, path, out);
  return out.length === before;
}

function reportDuplicates(keys: ReadonlyArray<string | null>, path: string, what: string, out: string[]): boolean {
  const firstIndex = new Map<string, number>();
  let ok = true;
  keys.forEach((key, index) => {
    if (key === null) return;
    const first = firstIndex.get(key);
    if (first === undefined) {
      firstIndex.set(key, index);
    } else {
      report(out, `${path}[${index}]`, `중복된 ${what}입니다: ${quote(key)} (처음 등장 위치 [${first}])`);
      ok = false;
    }
  });
  return ok;
}

function num(rule: NumberRule = {}): Validator<number> {
  return makeValidator<number>((value, path, out) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return report(out, path, `유한한 숫자여야 합니다 (받은 값: ${describe(value)})`);
    }
    if (rule.int === true && !Number.isInteger(value)) return report(out, path, `정수여야 합니다 (받은 값: ${value})`);
    if (rule.gt !== undefined && !(value > rule.gt)) return report(out, path, `${rule.gt}보다 커야 합니다 (받은 값: ${value})`);
    if (rule.min !== undefined && value < rule.min) return report(out, path, `${rule.min} 이상이어야 합니다 (받은 값: ${value})`);
    if (rule.max !== undefined && value > rule.max) return report(out, path, `${rule.max} 이하여야 합니다 (받은 값: ${value})`);
    return true;
  });
}

const anyNumber = (): Validator<number> => num();
const nonNegative = (): Validator<number> => num({ min: 0 });
const positive = (): Validator<number> => num({ gt: 0 });
const nonNegativeInt = (): Validator<number> => num({ int: true, min: 0 });
const positiveInt = (): Validator<number> => num({ int: true, min: 1 });
const probability = (): Validator<number> => num({ min: 0, max: 1 });

/** 문제 문구용 안전 정수 상한 표기 */
const SAFE_INTEGER_LIMIT_TEXT = `2^53 − 1 = ${Number.MAX_SAFE_INTEGER}`;

/** 0 이상 안전 정수인가 (교차 검사의 방어적 읽기용 — 구조 검사의 nonNegativeSafeInt 와 같은 기준) */
function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 0 이상 안전 정수(Number.isSafeInteger) — 업그레이드 비용·레벨, saveDefault, 보상 금액처럼 저장(SaveManager)과
 * 정산(GameSession·Economy)에서 정수로 쌓이는 수량. 저장은 0 이상 안전 정수만 받으므로(saveDefault 위반은 SaveManager 생성 RangeError,
 * 비용 위반은 구매 불가 noCost, 런 결과 위반은 0 으로 정규화), 1e21 처럼 Number.isInteger 로는 정수지만
 * 더하고 빼는 계산이 정확하지 않은 값을 부팅 검증에서 미리 거부한다.
 */
function nonNegativeSafeInt(): Validator<number> {
  const base = nonNegativeInt();
  return makeValidator<number>((value, path, out) => {
    if (!base.check(value, path, out)) return false;
    return isNonNegativeSafeInteger(value)
      ? true
      : report(out, path, `안전 정수 상한(${SAFE_INTEGER_LIMIT_TEXT}) 이하여야 합니다 — 저장·정산은 0 이상 안전 정수만 정확히 다룬다 (받은 값: ${describe(value)})`);
  });
}

function bool(): Validator<boolean> {
  return makeValidator<boolean>((value, path, out) =>
    typeof value === 'boolean' ? true : report(out, path, `true/false 여야 합니다 (받은 값: ${describe(value)})`),
  );
}

/** 지원 값 고정 규칙의 문제 문구 (현재 구현이 supported 에 적은 값의 동작만 가진 값) */
function unsupportedValue(supported: string, reason: string, received: string): string {
  return `지원하지 않는 값(현재 구현은 ${supported} 만 지원): ${reason} (받은 값: ${received})`;
}

/**
 * 현재 구현이 한 값의 동작만 가진 true/false 규칙.
 * 다른 값을 넣어도 읽는 코드가 없어 조용히 무시되므로, 데이터가 구현과 어긋나지 않게 검증에서 거부한다.
 */
function fixedBool(supported: boolean, reason: string): Validator<boolean> {
  const base = bool();
  return makeValidator<boolean>((value, path, out) => {
    if (!base.check(value, path, out)) return false;
    return value === supported ? true : report(out, path, unsupportedValue(String(supported), reason, describe(value)));
  });
}

/**
 * fixedBool 의 숫자판(여러 값): 현재 구현이 supported 에 든 값들만 서로 구별되는 동작으로 가진 수치 규칙.
 * 예: 횟수 상한 0 = 효과 없음, 1 = 한 번 — 2 이상이 1 과 같은 동작이면 구별되는 동작이 없으므로 거부한다.
 */
function supportedNum(supported: readonly number[], reason: string): Validator<number> {
  const base = num();
  const label = supported.map(String).join(' 또는 ');
  return makeValidator<number>((value, path, out) => {
    if (!base.check(value, path, out)) return false;
    return supported.some((allowed) => allowed === value) ? true : report(out, path, unsupportedValue(label, reason, describe(value)));
  });
}

/** fixedBool 의 숫자판: 현재 구현이 supported 한 값의 동작만 가진 수치 규칙 */
function fixedNum(supported: number, reason: string): Validator<number> {
  return supportedNum([supported], reason);
}

/** 0(효과 없음)과 1(한 번)만 서로 다른 동작을 가진 횟수·칸 수 규칙의 지원 값 */
const ZERO_OR_ONE: readonly number[] = [0, 1];

function str(nonEmpty: boolean): Validator<string> {
  return makeValidator<string>((value, path, out) => {
    if (typeof value !== 'string') return report(out, path, `문자열이어야 합니다 (받은 값: ${describe(value)})`);
    if (nonEmpty && value.trim() === '') return report(out, path, '비어 있지 않은 문자열이어야 합니다');
    return true;
  });
}

/** 자유 텍스트 (빈 문자열 허용) */
const text = (): Validator<string> => str(false);
/** 이름·대사·다른 정의를 가리키는 id 참조처럼 비어 있으면 안 되는 텍스트 (정의 id 는 idText) */
const nonEmptyText = (): Validator<string> => str(true);

/**
 * 정의 id 로 쓸 수 없는 예약 이름인가.
 * 데이터 id 는 일반 객체의 키가 된다 — 저장 레코드(economy 의 통화·업그레이드 id, hub.hubLineCursors 의 캐릭터 id)와
 * 조회용 레코드(업그레이드 레벨·구매 결과). 그래서 객체 키로 쓰면 안 되는 이름은 id 로 받지 않는다.
 * - SaveManager 가 저장 레코드 키로 거부하는 이름(UNSAFE_KEYS): 통화·업그레이드 id 면 SaveManager 생성자가,
 *   캐릭터 id 면 허브 대사 커서 쓰기가 RangeError 를 던진다. 같은 집합을 가져다 쓰므로 부팅 검증을 통과한 데이터는
 *   SaveManager 가 거부하지 않는다.
 * - Object.prototype 이 물려주는 이름(toString·valueOf·hasOwnProperty 등): 레코드에 그 키가 없어도 record[id] 가
 *   상속 속성을 돌려주므로 '없으면 기본값'(record[id] ?? 기본값) 조회와 in 연산이 틀어진다.
 */
function isReservedIdName(name: string): boolean {
  return UNSAFE_KEYS.has(name) || name in Object.prototype;
}

/** 예약 이름 문제 문구의 이유 (SaveManager 가 거부하는 이름은 그 집합에서 그대로 읽는다) */
const RESERVED_ID_REASON = `id 는 저장·조회 레코드의 키가 될 수 있어 ${[...UNSAFE_KEYS].join('·')} 와 Object.prototype 이 물려주는 이름(toString·valueOf·hasOwnProperty 등)은 받지 않는다`;

/**
 * 정의 id (meta·허브·통화·캐릭터·스킬·궁극기·마스코트·무기·적·보스·보스 패턴·던전·업그레이드·대사): 비어 있지 않고 예약 이름이 아닌 텍스트.
 * 다른 정의를 가리키는 참조(hub.selectableIds, startingWeaponId, 루팅 풀의 id, normalRosters, bossId, boss.cycle,
 * 대사 화자·조건)는 nonEmptyText 로만 보고 대상이 있는지는 교차 참조 검사가 확인한다 — 예약 이름은 그 이름을 정의한 자리에서
 * 한 번만 보고한다.
 */
function idText(): Validator<string> {
  const base = nonEmptyText();
  return makeValidator<string>((value, path, out) => {
    if (!base.check(value, path, out)) return false;
    if (typeof value !== 'string' || !isReservedIdName(value)) return true;
    return report(out, path, `객체 키로 쓸 수 없는 예약 이름입니다 — ${RESERVED_ID_REASON} (받은 값: ${describe(value)})`);
  });
}

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function hexColor(): Validator<string> {
  return makeValidator<string>((value, path, out) =>
    typeof value === 'string' && HEX_COLOR_PATTERN.test(value)
      ? true
      : report(out, path, `#RRGGBB 형식의 색이어야 합니다 (받은 값: ${describe(value)})`),
  );
}

/**
 * meta.rules.defaultKeys 에 쓸 수 있는 KeyboardEvent.code (InputManager·허브는 event.code 로 키를 비교한다).
 * 허용: KeyA~Z, Digit0~9, 숫자패드(Numpad0~9·NumpadEnter·NumpadAdd/Subtract/Multiply/Divide/Decimal), 방향키, Space, Enter,
 *       ShiftLeft/Right, 문장부호 키(Comma·Period·Slash·Semicolon·Quote·BracketLeft/Right·Backslash·Minus·Equal·Backquote).
 * 제외와 이유:
 * - ControlLeft/Right·AltLeft/Right·MetaLeft/Right: 이 키의 keydown 은 ctrlKey·altKey·metaKey 가 켜진 채 오고,
 *   InputManager·허브·대화창·결과창은 이런 입력을 브라우저 단축키로 보고 무시한다(눌러도 동작하지 않는다).
 *   한국어 배열에서는 오른쪽 Alt·Ctrl 이 한/영·한자 키로 쓰이기도 한다(IME).
 * - Escape: 대화 건너뛰기·상점 닫기 UI 키. Tab: 브라우저 포커스 이동. F1~F12: 브라우저 기능 키(도움말·새로고침·전체 화면 등).
 * - Backspace·Delete·Insert·Home·End·PageUp·PageDown: 글자 편집·페이지 탐색 키. Mac 키보드와 많은 노트북에는
 *   Insert·Home·End·PageUp·PageDown·(앞으로 지우는) Delete 가 따로 없거나 Fn 조합으로만 눌린다(배열 의존).
 *   Backspace 는 예전 브라우저·일부 브라우저 설정에서 '뒤로 가기'라, 그 키를 막지 않는 화면에서 누르면 게임을 떠난다.
 * - CapsLock·NumLock·ScrollLock: 켜짐/꺼짐을 바꾸는 토글 키. macOS 브라우저는 CapsLock 의 keydown·keyup 을 누르고 뗄 때가 아니라
 *   켜고 끌 때 보내고, 한국어 입력에서는 CapsLock 으로 한/영을 바꾸기도 한다(IME).
 * - ContextMenu: 브라우저 문맥 메뉴를 연다. PrintScreen: OS 가 가로채 keydown 이 오지 않는 경우가 많다. Pause: 대부분의 노트북에 없다.
 * - Lang1(한/영)·Lang2(한자)·KanaMode·Convert·NonConvert: IME 전환 키.
 *   IntlBackslash·IntlRo·IntlYen·NumpadEqual·NumpadComma: 일부 배열(ISO·JIS·Mac 숫자패드)에만 있는 키.
 */
const KEYBOARD_CODE_PATTERN =
  /^(?:Key[A-Z]|Digit[0-9]|Numpad(?:[0-9]|Enter|Add|Subtract|Multiply|Divide|Decimal)|Arrow(?:Up|Down|Left|Right)|Space|Enter|Shift(?:Left|Right)|Comma|Period|Slash|Semicolon|Quote|Bracket(?:Left|Right)|Backslash|Minus|Equal|Backquote)$/;
const KEYBOARD_CODE_HINT =
  'KeyA~KeyZ, Digit0~Digit9, Numpad0~Numpad9, NumpadEnter·NumpadAdd·NumpadSubtract·NumpadMultiply·NumpadDivide·NumpadDecimal, ' +
  'ArrowUp/Down/Left/Right, Space, Enter, ShiftLeft/ShiftRight, ' +
  'Comma·Period·Slash·Semicolon·Quote·BracketLeft·BracketRight·Backslash·Minus·Equal·Backquote';

/** 한 글자 키를 KeyboardEvent.code 로 바꿔 쓰는 방법 (예: "K" → "KeyK", "1" → "Digit1") */
function keyCodeSuggestion(value: string): string {
  if (/^[A-Za-z]$/.test(value)) return ` — 글자 키는 ${quote(`Key${value.toUpperCase()}`)} 처럼 씁니다`;
  if (/^[0-9]$/.test(value)) return ` — 숫자 키는 ${quote(`Digit${value}`)} 처럼 씁니다`;
  return '';
}

function keyCode(): Validator<string> {
  return makeValidator<string>((value, path, out) => {
    if (typeof value === 'string' && KEYBOARD_CODE_PATTERN.test(value)) return true;
    const suggestion = typeof value === 'string' ? keyCodeSuggestion(value) : '';
    return report(out, path, `KeyboardEvent.code 형식의 키여야 합니다 (허용: ${KEYBOARD_CODE_HINT})${suggestion} (받은 값: ${describe(value)})`);
  });
}

/** 단일 리터럴. hint 가 있으면 기본 문구 대신 사용한다 */
function lit<T extends string>(expected: T, hint?: string): Validator<T> {
  return makeValidator<T>((value, path, out) =>
    value === expected
      ? true
      : report(out, path, `${hint ?? `${quote(expected)} 여야 합니다`} (받은 값: ${describe(value)})`),
  );
}

/** 문자열 리터럴 유니온. Record<T, true> 로 받아 유니온의 모든 값을 빠짐없이 나열하도록 컴파일 타임에 강제한다 */
function oneOf<T extends string>(members: Readonly<Record<T, true>>): Validator<T> {
  const allowed: readonly string[] = Object.keys(members);
  return makeValidator<T>((value, path, out) =>
    typeof value === 'string' && allowed.includes(value)
      ? true
      : report(out, path, `${allowed.map(quote).join(' | ')} 중 하나여야 합니다 (받은 값: ${describe(value)})`),
  );
}

function list<T>(item: Validator<T>, rule: ListRule<T> = {}): Validator<T[]> {
  return makeValidator<T[]>((value, path, out) => {
    if (!isList(value)) return report(out, path, `배열이어야 합니다 (받은 값: ${describe(value)})`);
    let ok = true;
    if (rule.min !== undefined && value.length < rule.min) {
      report(out, path, `항목이 최소 ${rule.min}개 필요합니다 (현재 ${value.length}개)`);
      ok = false;
    }
    value.forEach((element, index) => {
      if (!item.check(element, indexPath(path, index, element), out)) ok = false;
    });
    if (rule.uniqueIds === true) {
      const ids = value.map((element) => (isRecord(element) && typeof element.id === 'string' ? element.id : null));
      if (!reportDuplicates(ids, path, 'id', out)) ok = false;
    }
    if (rule.uniqueValues === true) {
      const keys = value.map((element) =>
        typeof element === 'string' || typeof element === 'number' ? String(element) : null,
      );
      if (!reportDuplicates(keys, path, '값', out)) ok = false;
    }
    if (ok && rule.refine !== undefined) ok = runRefine(rule.refine, value as T[], path, out);
    return ok;
  });
}

function tuple<T extends readonly unknown[]>(items: { readonly [I in keyof T]: Validator<T[I]> }): Validator<T> {
  const validators = items as unknown as ReadonlyArray<Validator<unknown>>;
  return makeValidator<T>((value, path, out) => {
    if (!isList(value) || value.length !== validators.length) {
      return report(out, path, `길이 ${validators.length}의 배열이어야 합니다 (받은 값: ${describe(value)})`);
    }
    let ok = true;
    validators.forEach((validator, index) => {
      if (!validator.check(value[index], `${path}[${index}]`, out)) ok = false;
    });
    return ok;
  });
}

/** [x, y] 좌표/크기 */
function px2(rule: NumberRule = {}): Validator<Px2> {
  return tuple<Px2>([num(rule), num(rule)]);
}

/** 임의 키 → 값 레코드 */
function dict<V>(item: Validator<V>): Validator<Record<string, V>> {
  return makeValidator<Record<string, V>>((value, path, out) => {
    if (!isRecord(value)) return report(out, path, `객체여야 합니다 (받은 값: ${describe(value)})`);
    let ok = true;
    for (const key of Object.keys(value)) {
      if (!item.check(value[key], joinPath(path, key), out)) ok = false;
    }
    return ok;
  });
}

function obj<T extends object>(shape: Shape<T>, rule: ObjectRule<T> = {}): Validator<T> {
  const keys = Object.keys(shape) as Array<keyof T & string>;
  const keySet = new Set<string>(keys);
  return makeValidator<T>((value, path, out) => {
    if (!isRecord(value)) return report(out, path, `객체여야 합니다 (받은 값: ${describe(value)})`);
    let ok = true;
    for (const key of keys) {
      const field: Validator<unknown> = shape[key];
      const fieldPath = joinPath(path, key);
      const present = Object.hasOwn(value, key) && value[key] !== undefined;
      if (!present) {
        if (!field.optional) {
          report(out, fieldPath, '필수 키가 없습니다');
          ok = false;
        }
        continue;
      }
      if (!field.check(value[key], fieldPath, out)) ok = false;
    }
    if (rule.exact ?? true) {
      for (const key of Object.keys(value)) {
        if (!keySet.has(key)) {
          report(out, joinPath(path, key), `알 수 없는 키입니다 (허용: ${keys.join(', ')})`);
          ok = false;
        }
      }
    }
    if (ok && rule.refine !== undefined) ok = runRefine(rule.refine, value as unknown as T, path, out);
    return ok;
  });
}

/** 객체에서 생략 가능한 키 */
function optional<T>(inner: Validator<T>): Validator<T> {
  return makeValidator<T>(inner.check, true);
}

/** 판별 키 값에 따라 변형 검사기를 고른다 (예: weapons 의 category, 적 attack 의 kind) */
function tagged<T extends object, K extends keyof T & string>(key: K, variants: VariantTable<T, K>): Validator<T> {
  const table = variants as unknown as Readonly<Record<string, Validator<unknown>>>;
  const allowed = Object.keys(table);
  return makeValidator<T>((value, path, out) => {
    if (!isRecord(value)) return report(out, path, `객체여야 합니다 (받은 값: ${describe(value)})`);
    const tag = value[key];
    if (typeof tag !== 'string' || !Object.hasOwn(table, tag)) {
      return report(
        out,
        joinPath(path, key),
        `${allowed.map(quote).join(' | ')} 중 하나여야 합니다 (받은 값: ${describe(tag)})`,
      );
    }
    return table[tag].check(value, path, out);
  });
}

function nonDecreasing(values: number[], path: string, out: string[]): void {
  for (let index = 1; index < values.length; index++) {
    const previous = values[index - 1];
    const current = values[index];
    if (current < previous) {
      report(out, `${path}[${index}]`, `오름차순이어야 합니다 (${previous} 다음에 ${current})`);
    }
  }
}

function sumOf(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

const MS_PER_SECOND = 1000;

/** 문제 메시지용 소수 셋째 자리 반올림 */
function roundForMessage(value: number): number {
  return Math.round(value * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// 열거 값 목록 (Record 키 완전성으로 유니온과 1:1)
// ---------------------------------------------------------------------------

const TICK_PHASES: Readonly<Record<TickPhase, true>> = {
  skill: true,
  basic: true,
  eraseProjectiles: true,
  damageEnemies: true,
  checkClear: true,
  damagePlayer: true,
  recoverIfAlive: true,
};
const AIM_PRIORITY_KEYS: Readonly<Record<AimPriorityKey, true>> = { edgeDistance: true, spawnIndex: true };
const NO_MELEE_TARGET_FALLBACKS: Readonly<Record<NoMeleeTargetFallback, true>> = { move: true, facing: true };
const FACING_UPDATE_SOURCES: Readonly<Record<FacingUpdateSource, true>> = { move: true, aimOnAttack: true };
const PROJECTILE_END_CAUSES: Readonly<Record<ProjectileEndCause, true>> = { wall: true, range: true, targetCap: true };
const CLEARABLE_ATTACK_KINDS: Readonly<Record<ClearableAttackKind, true>> = { line: true, fan: true, radial: true };
const RESOURCE_KEYS: Readonly<Record<ResourceKey, true>> = { hp: true, shield: true, mp: true };
const COMBAT_RESET_KEYS: Readonly<Record<CombatResetKey, true>> = {
  attackCooldown: true,
  skillCooldown: true,
  dodgeCooldown: true,
  facing: true,
  invulnerability: true,
  shieldDelayClock: true,
};
const CLEAR_CANCEL_KEYS: Readonly<Record<ClearCancelKey, true>> = {
  attacks: true,
  skills: true,
  projectiles: true,
  telegraphs: true,
  scheduledEffects: true,
};
const RETURN_OUTCOMES: Readonly<Record<ReturnOutcome, true>> = { clear: true, defeat: true };
const CHARACTER_ROLES: Readonly<Record<CharacterRole, true>> = { melee: true, ranged: true };
const RARITIES: Readonly<Record<Rarity, true>> = { common: true, rare: true, epic: true };
const PROJECTILE_ATTACK_KINDS: Readonly<Record<ProjectileAttackDef['kind'], true>> = { line: true, fan: true };
const DUNGEON_ORDER_TOKENS: Readonly<Record<DungeonOrderToken, true>> = {
  start: true,
  normalUntilTreasure: true,
  treasure: true,
  remainingNormals: true,
  boss: true,
};

// ---------------------------------------------------------------------------
// 스키마: meta
// ---------------------------------------------------------------------------

const metaUnitsSchema = obj<MetaUnits>({
  cooldown: lit('ms'),
  duration: lit('ms'),
  timeSuffix: lit('Ms'),
  range: lit('px'),
  speed: lit('px/s'),
  projectileSpeed: lit('px/s'),
  fireRate: lit('attacks/s'),
  angle: lit('deg'),
  critRate: lit('0..1'),
  damage: lit('perHit'),
  mpCost: lit('perAttackOrCast'),
});

const artSchema = obj<ArtSpec>(
  {
    sdFramePx: px2({ int: true, min: 1 }),
    ldPortraitPx: px2({ int: true, min: 1 }),
    pixelFilter: lit('nearest'),
  },
  {
    refine: (art, path, out) => {
      const [width, height] = art.ldPortraitPx;
      if (width * 4 !== height * 3) {
        report(out, joinPath(path, 'ldPortraitPx'), `LD 포트레이트는 3:4 비율이어야 합니다 (받은 값: ${width}×${height})`);
      }
    },
  },
);

/** 입력 동작별 defaultKeys 안의 경로 (move = [위, 왼쪽, 아래, 오른쪽], InputManager.buildBindings 와 같은 순서) */
const DEFAULT_KEY_PATHS: Readonly<Record<InputAction, string>> = {
  up: 'move[0]',
  left: 'move[1]',
  down: 'move[2]',
  right: 'move[3]',
  attack: 'attack',
  skill: 'skill',
  dodge: 'dodge',
  ultimate: 'ultimate',
  interact: 'interact',
};

/** defaultKeys 를 입력 동작별 기본 키로 펼친다 */
function defaultKeyByAction(keys: DefaultKeys): Record<InputAction, string> {
  const [up, left, down, right] = keys.move;
  return { up, left, down, right, attack: keys.attack, skill: keys.skill, dodge: keys.dodge, ultimate: keys.ultimate, interact: keys.interact };
}

const defaultKeysSchema = obj<DefaultKeys>(
  {
    move: tuple<DefaultKeys['move']>([keyCode(), keyCode(), keyCode(), keyCode()]),
    attack: keyCode(),
    skill: keyCode(),
    dodge: keyCode(),
    ultimate: keyCode(),
    interact: keyCode(),
  },
  {
    refine: (keys, path, out) => {
      // 한 키가 두 동작에 묶이면 한 번 누를 때 두 동작이 함께 일어난다
      const byAction = defaultKeyByAction(keys);
      const firstAction = new Map<string, InputAction>();
      for (const action of INPUT_ACTIONS) {
        const code = byAction[action];
        const first = firstAction.get(code);
        if (first === undefined) {
          firstAction.set(code, action);
        } else {
          report(
            out,
            joinPath(path, DEFAULT_KEY_PATHS[action]),
            `${DEFAULT_KEY_PATHS[first]} 와 같은 키입니다 — 한 키는 한 동작에만 쓸 수 있습니다 (받은 값: ${quote(code)})`,
          );
        }
      }
    },
  },
);

/**
 * defaultKeys 가 InputManager 의 보조 키(Space = 공격, ShiftLeft/ShiftRight = 스킬, KeyC = 회피, KeyU = 궁극기)와 겹치는지 검사한다.
 * 보조 키는 buildBindings 가 기본 키 뒤에 덧붙이므로, 다른 동작의 기본 키로 쓰면 한 번 누를 때 두 동작이 함께 일어난다.
 * 같은 동작의 기본 키로 쓰는 것은 허용한다 (예: attack = "Space").
 */
function checkAuxKeyConflicts(rules: Rules, path: string, out: string[]): void {
  const byAction = defaultKeyByAction(rules.defaultKeys);
  const bindings = buildBindings(rules);
  for (const action of INPUT_ACTIONS) {
    const code = byAction[action];
    for (const other of INPUT_ACTIONS) {
      if (other === action || code === byAction[other] || !bindings.codes[other].includes(code)) continue;
      report(
        out,
        joinPath(path, `defaultKeys.${DEFAULT_KEY_PATHS[action]}`),
        `${quote(code)} 는 InputManager 가 ${other} 동작의 보조 키로 쓰는 키입니다 — 다른 키를 쓰세요 (보조 키: ${bindings.codes[other].filter((aux) => aux !== byAction[other]).join(', ')})`,
      );
    }
  }
}

/** 허브 키 배치 이름표 (검증 문구용 — hubKeys 의 room / shop 배치) */
const HUB_LAYOUT_LABELS: Readonly<Record<HubKeyLayoutName, string>> = {
  room: '서랍(강화 상점)이 닫혀 있을 때',
  shop: '서랍(강화 상점)이 열려 있을 때',
};

/** 허브 키보드 동작 이름표 (검증 문구용) */
const HUB_ACTION_LABELS: Readonly<Record<HubKeyAction, string>> = {
  selectPrev: '이전 캐릭터 선택',
  selectNext: '다음 캐릭터 선택',
  talk: '대화',
  depart: '출격',
  openShop: '상점 열기',
  closeShop: '상점 닫기',
  shopPrev: '이전 강화 항목 고르기',
  shopNext: '다음 강화 항목 고르기',
  buy: '구매',
};

/**
 * defaultKeys 가 허브 UI 보조 키(hubKeys.HUB_AUX_KEYS — ←/→ 선택, Q 서랍 열기·닫기, Esc 서랍 닫기, ↑/↓ 강화 항목 고르기,
 * Enter·NumpadEnter 구매)를 가려 어떤 허브 동작에 키가 하나도 남지 않는지 검사한다 (hubKeys.findHubKeyGaps).
 * 허브는 서랍 상태별 배치마다 데이터 키를 먼저 묶고 보조 키는 남은 것만 더한다. 그래서 예컨대 interact = "KeyQ" 면
 * 서랍이 닫혀 있을 때 Q 가 출격 키가 되어 키보드만으로는 상점을 열 수 없다.
 * 빈 동작마다 그 동작의 보조 키를 차지한 데이터 키의 경로로 보고한다. 기본 보조 키 표에서는 한 배치의 보조 키가 서로 겹치지 않고
 * 보조 키가 없는 동작(대화·출격)은 늘 자기 데이터 키를 가지므로, 빈 동작에는 늘 그런 데이터 키가 있다.
 * 그런 키가 없는 빈 동작(보조 키 표가 바뀐 경우)도 빠뜨리지 않도록 defaultKeys 경로로 보고한다.
 * rulesSchema refine 에서 돌므로 defaultKeys 의 형식·중복 검사가 통과한 뒤에만 실행된다.
 */
function checkHubKeyGaps(rules: Rules, path: string, out: string[]): void {
  const gaps = findHubKeyGaps(rules);
  if (gaps.length === 0) return;
  const byAction = defaultKeyByAction(rules.defaultKeys);
  const map = buildHubKeyMap(rules);
  for (const gap of gaps) {
    const layoutLabel = HUB_LAYOUT_LABELS[gap.layout];
    const actionLabel = HUB_ACTION_LABELS[gap.action];
    const auxText = `${actionLabel} 허브 보조 키: ${gap.auxCodes.length > 0 ? gap.auxCodes.join(', ') : '없음'}`;
    const covering = INPUT_ACTIONS.filter((action) => gap.auxCodes.includes(byAction[action]));
    if (covering.length === 0) {
      report(out, joinPath(path, 'defaultKeys'), `허브에서 ${layoutLabel} ${actionLabel} 키가 하나도 없습니다 (${auxText})`);
      continue;
    }
    for (const action of covering) {
      const code = byAction[action];
      const holder = hubKeyActionFor(map, code, gap.layout === 'shop');
      const becomes = holder === null ? '' : ` 이 키는 ${HUB_ACTION_LABELS[holder]} 키가 되어`;
      report(
        out,
        joinPath(path, `defaultKeys.${DEFAULT_KEY_PATHS[action]}`),
        `${quote(code)} 는 허브 보조 키(${actionLabel})와 겹칩니다 — 허브는 데이터 키를 먼저 묶으므로 ${layoutLabel}${becomes} ${actionLabel} 키가 하나도 남지 않습니다. 다른 키를 쓰세요 (${auxText})`,
      );
    }
  }
}

/** tickOrder 로 실행 순서가 정해지는 우선순위 플래그: true 면 first 단계가 second 단계보다 먼저 실행된다 */
interface TickOrderFlag {
  readonly path: string;
  readonly read: (rules: Rules) => boolean;
  readonly first: TickPhase;
  readonly second: TickPhase;
}

const TICK_ORDER_FLAGS: readonly TickOrderFlag[] = [
  { path: 'run.skillPriorityOverBasic', read: (rules) => rules.run.skillPriorityOverBasic, first: 'skill', second: 'basic' },
  {
    path: 'damage.playerAttacksBeforeEnemyDamage',
    read: (rules) => rules.damage.playerAttacksBeforeEnemyDamage,
    first: 'damageEnemies',
    second: 'damagePlayer',
  },
];

/** 실행 순서는 tickOrder 로만 정해지므로, 같은 내용을 설명하는 플래그가 tickOrder 와 어긋나면 거부한다 */
function checkTickOrderFlags(rules: Rules, path: string, out: string[]): void {
  for (const flag of TICK_ORDER_FLAGS) {
    const firstIndex = rules.tickOrder.indexOf(flag.first);
    const secondIndex = rules.tickOrder.indexOf(flag.second);
    const runsFirst = firstIndex < secondIndex;
    const value = flag.read(rules);
    if (value !== runsFirst) {
      report(
        out,
        joinPath(path, flag.path),
        `tickOrder 와 맞지 않습니다 — tickOrder 에서 ${quote(flag.first)}(인덱스 ${firstIndex})가 ${quote(flag.second)}(인덱스 ${secondIndex})보다 ${runsFirst ? '앞' : '뒤'}이므로 ${String(runsFirst)} 여야 합니다 (받은 값: ${String(value)})`,
      );
    }
  }
}

const dodgeSchema = obj<DodgeRules>({
  distancePx: positive(),
  durationMs: positive(),
  invulnerableMs: positive(),
  cooldownMs: positive(),
});

const chargePercent = num({ gt: 0, max: 100 });
const ultimateRulesSchema = obj<UltimateRules>({
  invulnerableMs: positiveInt(),
  basicPerSecond: chargePercent,
  skillPerHit: chargePercent,
  skillCastCap: chargePercent,
  killBonus: chargePercent,
});

const edgeDistanceSchema = obj<EdgeDistanceRule>({
  from: lit('attackerCenter'),
  to: lit('targetCenter'),
  subtract: lit('targetRadius'),
  minPx: nonNegative(),
});

const aimSchema = obj<AimRules>({
  metric: lit('edgeDistance'),
  includeBoundary: bool(),
  priority: list(oneOf<AimPriorityKey>(AIM_PRIORITY_KEYS), { min: 1, uniqueValues: true }),
  retarget: lit('onAttackStart'),
  noMeleeTarget: list(oneOf<NoMeleeTargetFallback>(NO_MELEE_TARGET_FALLBACKS), { uniqueValues: true }),
  noRangedTarget: lit('noFire'),
  facingUpdates: list(oneOf<FacingUpdateSource>(FACING_UPDATE_SOURCES), { uniqueValues: true }),
  zeroDirectionFallback: lit('facingOrPositiveX'),
  holdToRepeat: bool(),
  edgeDistance: edgeDistanceSchema,
});

const attacksSchema = obj<AttackRules>({
  firstAttackDelayMs: nonNegative(),
  intervalOrigin: lit('attackStart'),
  swingFollowsPosition: bool(),
  swingTurns: bool(),
  projectileRadiusPx: nonNegative(),
  shotOrigin: lit('bodyCenter'),
  projectileEnd: list(oneOf<ProjectileEndCause>(PROJECTILE_END_CAUSES), { uniqueValues: true }),
  enemyOwnerDeathCancelsShots: fixedBool(false, '적이 죽어도 이미 쏜 탄은 그대로 날아간다'),
  contactDamage: nonNegative(),
  allowBodyOverlap: fixedBool(true, '몸체끼리 밀어내는 충돌은 구현되지 않아 플레이어와 적은 겹칠 수 있다'),
  weaponTiming: lit('intervalMs'),
  skillRange: obj<SkillRangeRule>({ slash: lit('sectorRadius'), targetPulse: lit('targetSearchRadius') }),
  meleeRepeat: lit('oncePerTargetPerSwing'),
  areaTest: lit('circleOverlap'),
  canClearAttackKinds: list(oneOf<ClearableAttackKind>(CLEARABLE_ATTACK_KINDS), { uniqueValues: true }),
  clearMode: lit('destroyWithoutReflection'),
});

const damageSchema = obj<DamageRules>({
  shieldFirst: bool(),
  overflowToHp: bool(),
  hitInvulnerableMs: nonNegative(),
  shieldDelayMs: nonNegative(),
  shieldTickMs: nonNegative(),
  shieldPerTick: nonNegative(),
  firstTickAtDelay: bool(),
  hpRegen: nonNegative(),
  passiveMpRegen: nonNegative(),
  /** tickOrder 의 damageEnemies → damagePlayer 순서와 일치해야 한다 (rulesSchema refine) */
  playerAttacksBeforeEnemyDamage: bool(),
  simultaneousEnemyHits: lit('highestDamageOnly'),
  consumeEnemyShotOnTouch: bool(),
  resetShieldDelayOn: lit('acceptedHit'),
  ignoreHitDuringInvulnerability: bool(),
  critEnabled: fixedBool(false, '치명타는 구현되지 않았다'),
});

const runRulesSchema = obj<RunRules>({
  fullAtStart: list(oneOf<ResourceKey>(RESOURCE_KEYS), { uniqueValues: true }),
  mpOnCombatClear: nonNegative(),
  fullWhenEnteringBoss: list(oneOf<ResourceKey>(RESOURCE_KEYS), { uniqueValues: true }),
  resetEachCombat: list(oneOf<CombatResetKey>(COMBAT_RESET_KEYS), { uniqueValues: true }),
  shieldDelayClockInitialMs: nonNegative(),
  freezeResourcesOutsideCombat: bool(),
  enterCombatInvulnerableMs: nonNegative(),
  clearRoomCancels: list(oneOf<ClearCancelKey>(CLEAR_CANCEL_KEYS), { uniqueValues: true }),
  /** tickOrder 의 skill → basic 순서와 일치해야 한다 (rulesSchema refine) */
  skillPriorityOverBasic: bool(),
  skillCooldownOrigin: lit('cast'),
  skillCutInMs: nonNegative(),
  cutInPausesGame: fixedBool(false, '궁극기 컷인 연출 중에도 시뮬레이션은 멈추지 않는다'),
});

const rulesSchema = obj<Rules>(
  {
    tickHz: positiveInt(),
    clock: lit('simulation'),
    timeInterval: lit('startInclusiveEndExclusive'),
    tickOrder: list(oneOf<TickPhase>(TICK_PHASES), {
      uniqueValues: true,
      refine: (order, path, out) => {
        const missing = Object.keys(TICK_PHASES).filter((phase) => !order.some((step) => step === phase));
        if (missing.length > 0) report(out, path, `알려진 7단계가 모두 있어야 합니다 (누락: ${missing.join(', ')})`);
      },
    }),
    roomSizePx: px2({ int: true, min: 1 }),
    tilePx: positiveInt(),
    axes: lit('rightDown'),
    bounds: lit('keepBodyInside'),
    interiorObstacles: fixedBool(false, '방 안 장애물은 구현되지 않았다'),
    playerRadiusPx: positive(),
    initialFacingDeg: anyNumber(),
    defaultKeys: defaultKeysSchema,
    moveNormalized: bool(),
    dodge: dodgeSchema,
    ultimate: ultimateRulesSchema,
    aim: aimSchema,
    attacks: attacksSchema,
    damage: damageSchema,
    run: runRulesSchema,
  },
  {
    refine: (rules, path, out) => {
      const [width, height] = rules.roomSizePx;
      if (rules.playerRadiusPx * 2 > Math.min(width, height)) {
        report(out, joinPath(path, 'playerRadiusPx'), `플레이어 지름이 방 크기(${width}×${height})보다 큽니다 (받은 값: ${rules.playerRadiusPx})`);
      }
      const { dodge, tickHz } = rules;
      if (dodge.invulnerableMs > dodge.durationMs) {
        report(out, joinPath(path, 'dodge.invulnerableMs'), '무적 시간은 회피 지속 시간(durationMs) 이하여야 합니다');
      }
      // 60Hz에서 180ms와 181ms는 둘 다 11틱이다. 틱 올림 뒤에도 재사용 전 틈을 남긴다.
      if (msToTicksCeil(dodge.cooldownMs, tickHz) <= msToTicksCeil(dodge.durationMs, tickHz)) {
        report(out, joinPath(path, 'dodge.cooldownMs'), '쿨타임은 회피 지속 시간(durationMs)보다 한 틱 이상 길어야 합니다');
      }
      checkTickOrderFlags(rules, path, out);
      checkAuxKeyConflicts(rules, path, out);
      checkHubKeyGaps(rules, path, out);
    },
  },
);

const metaSchema = obj<Meta>({
  id: idText(),
  version: nonEmptyText(),
  title: nonEmptyText(),
  titleEn: text(),
  locale: nonEmptyText(),
  units: metaUnitsSchema,
  art: artSchema,
  rules: rulesSchema,
});

// ---------------------------------------------------------------------------
// 스키마: hub
// ---------------------------------------------------------------------------

const outcomeSchema = oneOf<ReturnOutcome>(RETURN_OUTCOMES);

const dialoguePolicySchema = obj<DialoguePolicy>({
  selection: lit('cycleMatching'),
  indexStart: nonNegativeInt(),
  match: lit('allConditions'),
  characterIdSource: lit('selectedCharacterId'),
  returnOutcomeByEvent: obj<ReturnOutcomeByEvent>({ bossDefeated: outcomeSchema, playerHpZero: outcomeSchema }),
  returnReplacesHubEnter: bool(),
  skipAllowed: bool(),
});

const economySchema = obj<Economy>({
  currency: obj<CurrencyDef>({ id: idText(), name: nonEmptyText() }),
  /**
   * 보상 금액(start/normalClear/bossClear/treasure/perKill)은 런 동안 shardsEarned 에 그대로 더해지는 조각 수다.
   * 조각은 정수로만 저장·표시되므로(HUD·방 정리 알림은 누계를 그대로 보여 주고, 정산 때 GameSession 이 0 이상 안전 정수로
   * 내림·정규화하며 안전 정수를 넘으면 0 으로 버린다) 0 이상 안전 정수만 받는다. 한 런 누계의 상한은 checkRunRewardLimit.
   * 보존율(deathRetention/clearRetention)은 정산 때 곱한 뒤 내림하는 비율이라 0 이상 실수다.
   */
  reward: obj<RewardDef>({
    normalClear: nonNegativeSafeInt(),
    bossClear: nonNegativeSafeInt(),
    start: nonNegativeSafeInt(),
    treasure: nonNegativeSafeInt(),
    perKill: nonNegativeSafeInt(),
    deathRetention: nonNegative(),
    clearRetention: nonNegative(),
  }),
  accountWide: fixedBool(true, '재화와 강화 레벨은 캐릭터 구분 없이 한 저장(계정)에 기록된다'),
  grantAt: lit('returnOnce'),
  shop: obj<ShopRules>({
    targetSyntax: lit('dotPathWithArrayWildcard'),
    /** 새 저장의 업그레이드 레벨 (= saveDefault 의 업그레이드 값) — 저장 값이므로 0 이상 안전 정수 */
    levelStart: nonNegativeSafeInt(),
    costIndex: lit('currentLevel'),
    buyLevelsAtOnce: positiveInt(),
    requireFunds: bool(),
    rejectAtMaxLevel: bool(),
    applyAt: lit('runStart'),
    applyTo: lit('freshRunCopy'),
    applyBeforeRefill: fixedBool(true, '강화는 런 사본에 먼저 적용되고 그 뒤 fullAtStart 로 자원을 채운다'),
  }),
  /**
   * 새 저장의 economy 값 — SaveManager 가 0 이상 안전 정수만 받으므로(위반은 생성자 RangeError) 값도 같은 규칙으로 검사한다.
   * 키 집합 = {통화 id} ∪ {업그레이드 id}, 업그레이드 기본 레벨 = shop.levelStart ≤ maxLevel (checkHubRefs)
   */
  saveDefault: dict(nonNegativeSafeInt()),
});

/** 선택 가능 캐릭터 수: 선택되지 않은 1명이 찻집 지킴이(keeper: unselectedCharacter)가 되고 허브 화면은 2열로 배치된다 */
const SELECTABLE_CHARACTER_COUNT = 2;

const hubSchema = obj<Hub>({
  id: idText(),
  name: nonEmptyText(),
  location: text(),
  description: text(),
  solo: fixedBool(true, '혼자 출격하는 흐름만 구현되어 있다'),
  partySize: fixedNum(1, '혼자 출격하는 흐름만 구현되어 있다'),
  selectableIds: list(nonEmptyText(), {
    uniqueValues: true,
    refine: (ids, path, out) => {
      if (ids.length !== SELECTABLE_CHARACTER_COUNT) {
        report(
          out,
          path,
          unsupportedValue(
            `캐릭터 ${SELECTABLE_CHARACTER_COUNT}명`,
            '선택되지 않은 1명이 찻집 지킴이(keeper: unselectedCharacter)가 되고 허브 화면은 2열로 배치된다',
            `${ids.length}명`,
          ),
        );
      }
    },
  }),
  firstSelection: lit('playerChoice'),
  nextDefault: lit('previousKeeper'),
  allowReselect: bool(),
  keeper: lit('unselectedCharacter'),
  talkOrder: lit('cyclePerCharacter'),
  initialDialogueIndex: nonNegativeInt(),
  dialoguePolicy: dialoguePolicySchema,
  economy: economySchema,
});

// ---------------------------------------------------------------------------
// 스키마: characters
// ---------------------------------------------------------------------------

const paletteSchema = obj<Palette>({ hair: hexColor(), outfit: hexColor(), dark: hexColor(), accent: hexColor() });
const appearanceSchema = obj<Appearance>({ sd: text(), ld: text() });
const statsSchema = obj<CharacterStats>({
  hp: positive(),
  shield: nonNegative(),
  mp: nonNegative(),
  speed: nonNegative(),
  critRate: fixedNum(0, '치명타는 구현되지 않았다 (meta.rules.damage.critEnabled 도 false 고정)'),
});

/** SkillBase 공통 필드 (slash / targetPulse 변형에 펼쳐 넣는다) */
function skillBaseShape() {
  return {
    id: idText(),
    name: nonEmptyText(),
    cooldown: nonNegative(),
    duration: nonNegative(),
    damage: nonNegative(),
    range: nonNegative(),
    vfxColor: hexColor(),
    mpCost: nonNegative(),
    canClearBullets: bool(),
    locksMovement: bool(),
    locksBasic: bool(),
    vfx: text(),
    description: text(),
  };
}

const slashSkillSchema = obj<SlashSkillDef>({
  ...skillBaseShape(),
  type: lit('slash'),
  duration: positive(),
  range: positive(),
  arcDeg: num({ gt: 0, max: 360 }),
  maxHitsPerEnemy: fixedNum(1, '참격 한 번에 각 적을 한 번씩만 맞힌다'),
  cancelActiveSwing: bool(),
  hitShape: lit('sector'),
  clearVfx: text(),
});

const pulseSkillSchema = obj<TargetPulseSkillDef>(
  {
    ...skillBaseShape(),
    canClearBullets: fixedBool(false, '탄 제거는 근접 부채꼴 휘두르기와 참격 스킬만 구현되어 있다'),
    type: lit('targetPulse'),
    requiresTargetOnCast: bool(),
    pulseTimesMs: list(nonNegative(), { min: 1, refine: nonDecreasing }),
    retargetEachPulse: bool(),
    missingTarget: lit('skipPulse'),
    areaRadiusPx: nonNegative(),
    maxHitsPerEnemyPerPulse: supportedNum(
      ZERO_OR_ONE,
      '펄스는 한 틱의 순간 판정이라 범위 안의 적을 펄스마다 1회씩 맞히거나(1) 하나도 맞히지 않는다(0, 연출만) — 2 이상이어도 1회다',
    ),
    targeting: lit('nearest'),
    hitShape: lit('targetCenteredCircle'),
  },
  {
    refine: (skill, path, out) => {
      // 스킬 상태는 duration 동안만 유지되므로 그 뒤의 펄스는 발동하지 못한다 (0ms 펄스는 시전 틱에 발동)
      skill.pulseTimesMs.forEach((time, index) => {
        if (time !== 0 && time >= skill.duration) {
          report(out, `${joinPath(path, 'pulseTimesMs')}[${index}]`, `스킬 지속시간(duration ${skill.duration}ms) 안이어야 합니다 (받은 값: ${time})`);
        }
      });
    },
  },
);

const skillSchema = tagged<SkillDef, 'type'>('type', { slash: slashSkillSchema, targetPulse: pulseSkillSchema });

const ultimateSchema = obj<UltimateDef>({
  id: idText(),
  name: nonEmptyText(),
  description: nonEmptyText(),
  type: oneOf<UltimateDef['type']>({ bloom: true, downpour: true }),
  damage: positive(),
  radiusPx: positive(),
  range: nonNegative(),
  duration: positiveInt(),
  pulseTimesMs: list(nonNegativeInt(), { min: 1 }),
  vfxColor: hexColor(),
  slowPercent: num({ min: 0, max: 90 }),
  slowLingerMs: nonNegativeInt(),
}, {
  refine: (ult, path, out) => {
    for (const key of ['range', 'slowPercent', 'slowLingerMs'] as const) {
      if (ult.type === 'bloom' && ult[key] !== 0) {
        report(out, joinPath(path, key), '개화는 대상 탐색·둔화를 사용하지 않으므로 0이어야 합니다');
      } else if (ult.type === 'downpour' && ult[key] === 0) {
        report(out, joinPath(path, key), '폭우의 대상 탐색 거리·둔화율·잔여 시간은 양수여야 합니다');
      }
    }
  },
});

/** 마스코트 고정 값 네 개(cosmeticOnly/hasCollision/targetable/canAttack)의 공통 이유 */
const MASCOT_COSMETIC_REASON = '마스코트는 캐릭터를 따라다니는 장식(cosmeticOnly)만 구현되어 있다';

const mascotSchema = obj<MascotDef>({
  id: idText(),
  name: nonEmptyText(),
  species: text(),
  mode: lit('cosmeticFollow'),
  cosmeticOnly: fixedBool(true, MASCOT_COSMETIC_REASON),
  hasCollision: fixedBool(false, MASCOT_COSMETIC_REASON),
  targetable: fixedBool(false, MASCOT_COSMETIC_REASON),
  canAttack: fixedBool(false, MASCOT_COSMETIC_REASON),
  offsetPx: px2(),
  visual: text(),
});

const characterSchema = obj<CharacterDef>({
  id: idText(),
  name: nonEmptyText(),
  nameEn: text(),
  title: text(),
  role: oneOf<CharacterRole>(CHARACTER_ROLES),
  style: text(),
  keywords: list(nonEmptyText()),
  palette: paletteSchema,
  appearance: appearanceSchema,
  stats: statsSchema,
  startingWeaponId: nonEmptyText(),
  skill: skillSchema,
  ultimate: ultimateSchema,
  mascot: mascotSchema,
  hubLines: list(nonEmptyText()),
});

// ---------------------------------------------------------------------------
// 스키마: weapons
// ---------------------------------------------------------------------------

/** WeaponBase 공통 필드 (category/kind 는 변형별 리터럴로 검사) */
function weaponBaseShape() {
  return {
    id: idText(),
    name: nonEmptyText(),
    rarity: oneOf<Rarity>(RARITIES),
    damage: nonNegative(),
    /** intervalMs 의 설명용 사본(초당 공격 수) — intervalMs 와 맞는지는 원본에서만 본다 (checkDescriptiveCopies) */
    fireRate: nonNegative(),
    intervalMs: positive(),
    range: positive(),
    projectileSpeed: nonNegative(),
    canClearBullets: bool(),
    color: hexColor(),
    description: text(),
    mpCost: nonNegative(),
    vfx: text(),
    hitsPerContact: positiveInt(),
  };
}

const meleeWeaponSchema = obj<MeleeWeaponDef>({
  ...weaponBaseShape(),
  projectileSpeed: fixedNum(0, '근접 무기는 투사체를 쏘지 않는다'),
  category: lit('melee'),
  kind: lit('sector', 'category "melee" 무기는 kind 가 "sector" 여야 합니다'),
  arcDeg: num({ gt: 0, max: 360 }),
  aimAssistDeg: optional(num({ min: 0, max: 10 })),
  activeMs: positive(),
  maxContactsPerEnemyPerSwing: positiveInt(),
});

const rangedWeaponSchema = obj<RangedWeaponDef>(
  {
    ...weaponBaseShape(),
    canClearBullets: fixedBool(false, '탄 제거는 근접 부채꼴 휘두르기와 참격 스킬만 구현되어 있다'),
    category: lit('ranged'),
    kind: lit('projectile', 'category "ranged" 무기는 kind 가 "projectile" 이어야 합니다'),
    shots: list(obj<ShotDef>({ angleDeg: anyNumber(), lateralPx: anyNumber() }), { min: 1 }),
    maxTargetsPerShot: positiveInt(),
    impactRadiusPx: nonNegative(),
    impactReplacesDirect: bool(),
  },
  {
    refine: (weapon, path, out) => {
      if (!(weapon.projectileSpeed > 0)) {
        report(out, joinPath(path, 'projectileSpeed'), `원거리 무기는 0보다 커야 합니다 (받은 값: ${weapon.projectileSpeed})`);
      }
    },
  },
);

const weaponSchema = tagged<WeaponDef, 'category'>('category', { melee: meleeWeaponSchema, ranged: rangedWeaponSchema });

// ---------------------------------------------------------------------------
// 스키마: enemies
// ---------------------------------------------------------------------------

/** 탄 제거(eraseProjectiles)는 투사체(line/fan/radial)만 대상으로 한다 — 돌진·지면 공격의 erasable 고정 이유 */
const NOT_PROJECTILE_ERASE_REASON = '탄 제거는 투사체(line/fan/radial)에만 적용되고 돌진·지면 공격은 지울 수 없다';
/** 지면 폭발은 한 틱의 순간 판정이라 범위 안의 대상을 폭발마다 1회 맞히거나(1) 맞히지 않는다(0, 예고·연출만) */
const GROUND_BLAST_HIT_REASON =
  '지면 폭발은 한 틱의 순간 판정이라 범위 안의 대상을 폭발마다 1회 맞히거나(1) 맞히지 않는다(0, 예고·연출만) — 2 이상이어도 1회다';

/**
 * 공격·패턴 한 주기(ms)가 0 이면 같은 틱 안에서 상태 전이 상한까지 공격이 반복된다.
 * 돌진 durationMs 는 벽에 막히면 첫 활성 틱에 끝나므로(wallStop) 주기에 넣지 않는다.
 */
function requirePositiveCycle(cycleMs: number, formula: string, path: string, out: string[]): void {
  if (!(cycleMs > 0)) {
    report(out, path, `한 주기(${formula})가 0보다 커야 합니다 — 0 이면 한 틱 안에서 공격이 여러 번 반복된다 (받은 값: ${cycleMs})`);
  }
}

const chargeAttackSchema = obj<ChargeAttackDef>({
  kind: lit('charge'),
  damage: nonNegative(),
  speedPxS: positive(),
  durationMs: nonNegative(),
  hitRadiusPx: nonNegative(),
  maxHits: nonNegativeInt(),
  name: nonEmptyText(),
  telegraph: text(),
  erasable: fixedBool(false, NOT_PROJECTILE_ERASE_REASON),
});

const projectileAttackSchema = obj<ProjectileAttackDef>(
  {
    kind: oneOf<ProjectileAttackDef['kind']>(PROJECTILE_ATTACK_KINDS),
    damage: nonNegative(),
    speedPxS: positive(),
    rangePx: positive(),
    anglesDeg: list(anyNumber(), { min: 1 }),
    erasable: bool(),
    name: nonEmptyText(),
    telegraph: text(),
  },
  {
    refine: (attack, path, out) => {
      if (attack.kind === 'line' && (attack.anglesDeg.length !== 1 || attack.anglesDeg[0] !== 0)) {
        report(
          out,
          joinPath(path, 'anglesDeg'),
          unsupportedValue(
            '[0]',
            '탄은 fan 과 같이 anglesDeg 항목마다 나가지만 line 의 예고선(aimLine)은 조준 방향 한 줄만 그린다 — 각도 오프셋·여러 갈래는 갈래마다 예고선을 그리는 kind "fan" 을 쓴다',
            `[${attack.anglesDeg.join(', ')}]`,
          ),
        );
      }
    },
  },
);

const groundAttackSchema = obj<GroundAttackDef>({
  kind: lit('ground'),
  damage: nonNegative(),
  radiusPx: nonNegative(),
  maxHits: supportedNum(ZERO_OR_ONE, GROUND_BLAST_HIT_REASON),
  name: nonEmptyText(),
  telegraph: text(),
  erasable: fixedBool(false, NOT_PROJECTILE_ERASE_REASON),
});

const enemyAttackSchema = tagged<EnemyAttackDef, 'kind'>('kind', {
  charge: chargeAttackSchema,
  line: projectileAttackSchema,
  fan: projectileAttackSchema,
  ground: groundAttackSchema,
});

const enemySchema = obj<EnemyDef>(
  {
    id: idText(),
    name: nonEmptyText(),
    hp: positive(),
    radiusPx: positive(),
    movePxS: nonNegative(),
    minPx: nonNegative(),
    maxPx: nonNegative(),
    windupMs: nonNegative(),
    recoveryMs: nonNegative(),
    attack: enemyAttackSchema,
    appearance: text(),
    color: hexColor(),
  },
  {
    refine: (enemy, path, out) => {
      if (enemy.maxPx < enemy.minPx) {
        report(out, joinPath(path, 'maxPx'), `minPx(${enemy.minPx}) 이상이어야 합니다 (받은 값: ${enemy.maxPx})`);
      }
      requirePositiveCycle(enemy.windupMs + enemy.recoveryMs, 'windupMs + recoveryMs', path, out);
    },
  },
);

// ---------------------------------------------------------------------------
// 스키마: boss
// ---------------------------------------------------------------------------

const radialPhaseSchema = obj<RadialPatternPhase>(
  {
    windupMs: nonNegative(),
    volleyTimesMs: list(nonNegative(), { min: 1, refine: nonDecreasing }),
    shotsPerVolley: positiveInt(),
    offsetsDeg: list(anyNumber()),
    speedPxS: positive(),
    recoveryMs: nonNegative(),
  },
  {
    refine: (phase, path, out) => {
      if (phase.offsetsDeg.length !== phase.volleyTimesMs.length) {
        report(out, joinPath(path, 'offsetsDeg'), `volleyTimesMs 와 길이가 같아야 합니다 (${phase.offsetsDeg.length} ≠ ${phase.volleyTimesMs.length})`);
      }
      // volleyTimesMs 는 오름차순이므로 마지막 값이 마지막 볼리 시각이다 (recoveryAfter: lastVolley)
      const lastVolleyMs = phase.volleyTimesMs[phase.volleyTimesMs.length - 1] ?? 0;
      requirePositiveCycle(phase.windupMs + lastVolleyMs + phase.recoveryMs, 'windupMs + 마지막 volleyTimesMs + recoveryMs', path, out);
    },
  },
);

const chargePhaseSchema = obj<ChargePatternPhase>(
  {
    windupMs: nonNegative(),
    speedPxS: positive(),
    durationMs: nonNegative(),
    recoveryMs: nonNegative(),
  },
  {
    refine: (phase, path, out) => {
      requirePositiveCycle(phase.windupMs + phase.recoveryMs, 'windupMs + recoveryMs', path, out);
    },
  },
);

const groundPhaseSchema = obj<GroundPatternPhase>({
  windupPerBlastMs: nonNegative(),
  radiusPx: nonNegative(),
  blasts: positiveInt(),
  recoveryMs: nonNegative(),
});

const radialPatternSchema = obj<RadialPatternDef>({
  id: idText(),
  name: nonEmptyText(),
  kind: lit('radial'),
  damage: nonNegative(),
  erasable: bool(),
  rangePx: positive(),
  baseDeg: anyNumber(),
  volleyTimeOrigin: lit('firstVolley'),
  recoveryAfter: lit('lastVolley'),
  phase1: radialPhaseSchema,
  phase2: radialPhaseSchema,
  telegraph: text(),
  vfxColor: hexColor(),
});

const chargePatternSchema = obj<ChargePatternDef>({
  id: idText(),
  name: nonEmptyText(),
  kind: lit('charge'),
  lockAt: lit('windupStart'),
  damage: nonNegative(),
  hitRadiusPx: nonNegative(),
  maxHits: nonNegativeInt(),
  phase1: chargePhaseSchema,
  phase2: chargePhaseSchema,
  telegraph: text(),
  vfxColor: hexColor(),
  erasable: fixedBool(false, NOT_PROJECTILE_ERASE_REASON),
});

const GROUND_PHASE_KEYS = ['phase1', 'phase2'] as const;

const groundPatternSchema = obj<GroundPatternDef>(
  {
    id: idText(),
    name: nonEmptyText(),
    kind: lit('ground'),
    lockAt: lit('eachWindupStart'),
    damage: nonNegative(),
    maxHitsPerBlast: supportedNum(ZERO_OR_ONE, GROUND_BLAST_HIT_REASON),
    gapAfterBlastMs: nonNegative(),
    phase1: groundPhaseSchema,
    phase2: groundPhaseSchema,
    telegraph: text(),
    vfxColor: hexColor(),
    erasable: fixedBool(false, NOT_PROJECTILE_ERASE_REASON),
  },
  {
    refine: (pattern, path, out) => {
      for (const key of GROUND_PHASE_KEYS) {
        const phase = pattern[key];
        const cycleMs = phase.windupPerBlastMs * phase.blasts + pattern.gapAfterBlastMs * (phase.blasts - 1) + phase.recoveryMs;
        requirePositiveCycle(cycleMs, 'windupPerBlastMs × blasts + gapAfterBlastMs × (blasts − 1) + recoveryMs', joinPath(path, key), out);
      }
    },
  },
);

const bossPatternSchema = tagged<BossPatternDef, 'kind'>('kind', {
  radial: radialPatternSchema,
  charge: chargePatternSchema,
  ground: groundPatternSchema,
});

const bossSchema = obj<BossDef>(
  {
    id: idText(),
    name: nonEmptyText(),
    appearance: text(),
    hp: positive(),
    radiusPx: positive(),
    spawnPx: px2(),
    baseMovePxS: fixedNum(0, '보스는 제자리에서 패턴을 쓰고 돌진(charge) 패턴으로만 움직인다'),
    phase2AtOrBelowHp: nonNegative(),
    transition: lit('finishCurrentThenUpgradeOnce'),
    cycle: list(nonEmptyText(), { min: 1 }),
    patterns: list(bossPatternSchema, { min: 1, uniqueIds: true }),
    clearVisual: text(),
    repeatCycle: bool(),
    phaseCheck: lit('patternStart'),
    onHpZero: lit('clearImmediately'),
  },
  {
    refine: (boss, path, out) => {
      if (boss.phase2AtOrBelowHp > boss.hp) {
        report(out, joinPath(path, 'phase2AtOrBelowHp'), `boss.hp(${boss.hp}) 이하여야 합니다 (받은 값: ${boss.phase2AtOrBelowHp})`);
      }
    },
  },
);

// ---------------------------------------------------------------------------
// 스키마: dungeon
// ---------------------------------------------------------------------------

/** 추첨 확률이 0보다 큰데 풀이 비었거나 가중치 합이 0 이면 런타임 추첨이 불가능하다 */
function requireDrawablePool(pool: readonly WeightedId[], path: string, reason: string, out: string[]): void {
  if (pool.length === 0) {
    report(out, path, `${reason} 항목이 1개 이상 필요합니다`);
  } else if (sumOf(pool.map((entry) => entry.weight)) <= 0) {
    report(out, path, `${reason} 가중치 합이 0보다 커야 합니다`);
  }
}

const routeStepSchema = obj<RouteStepDef>({ dir: nonEmptyText(), weight: nonNegative(), doorPx: px2() });
const weightedIdSchema = obj<WeightedId>({ id: nonEmptyText(), weight: nonNegative() });

/**
 * 한 런의 일반 방 수(dungeon.normalCountOptions 의 각 값)로 지원하는 최댓값 — 게임 수치가 아니라 HUD 가 감당하는 구현 지원 범위다.
 * HUD 상단 바는 방마다 진행 핍을 하나씩 그린다. 방 수는 dungeon.order 를 펼친 것이라 일반 방 N개면 최대 N + 3개다
 * (시작 + 보물 + 보스 + 일반 N — order 는 토큰 중복을 받지 않는다). 보스 방에서는 핍 줄과 보스 HP 바가 상단 바의 진행 영역을 나눠 쓴다.
 * 디자인 해상도 1280×720(동봉 roomSizePx 480×288 기준, DOM UI 는 늘 이 해상도로 배치하고 창 크기에 맞춰 통째로 확대·축소한다)에서
 * src/ui/ui.css 의 치수로 계산하고 브라우저에서 잰 값:
 * - 진행 영역 680px = 상단 바 안쪽 1232px − 방 이름 블록 320px − 획득 조각 블록 200px − 간격 16px × 2
 * - 보스 방의 핍 줄 = 84 + 28N px (핍 22px × (N + 2) + 보스 핍 28px + 핍 사이 6px × (N + 2)),
 *   보스 바 = 680 − 14(간격) − 핍 줄 = 582 − 28N px, 바 머리줄 안쪽 = 보스 바 − 24px(좌우 padding 12px)
 * - 동봉 데이터의 바 머리줄에 필요한 폭 246px (보스 이름 106 + 페이즈 칩 60 + HP 글자 "600 / 600" 64 + 간격 16)
 * - N = 10 → 머리줄 안쪽 278px(여유 32px), N = 11 → 250px(여유 4px), N = 12 → 222px(HP 글자가 바 밖으로 24px 넘친다),
 *   N ≥ 13 → 넘친 HP 글자가 획득 조각 블록 자리까지 들어간다.
 * - 보스 방이 아닌 방의 핍 줄(100 + 36N px)은 N = 16(676px)까지 진행 영역에 들어가고 17(712px)부터 넘친다 — 먼저 걸리는 쪽은 보스 바다.
 * 그래서 조금 더 긴 보스 이름에도 여유가 남는 10 을 상한으로 둔다 (방은 모두 13개 이하).
 * 동봉 방 크기 기준의 상한이다 — 디자인 해상도의 폭이 방 폭 W 에서 2W + 320px 라 진행 영역은 2W − 280px 이고,
 * 방 폭을 줄이면 같은 N 에서도 보스 바가 좁아진다 (방 폭 440 으로 재면 N = 10 에서 보스 바 222px). 이 조합은 따로 검사하지 않는다.
 * 이 상한 덕분에 planDungeon 이 만드는 방 슬롯 수도 작게 묶인다 (1e9 같은 값으로 런 시작이 멈추지 않는다).
 */
export const MAX_NORMAL_ROOMS = 10;

/** 일반 방 수 지원 범위의 문제 문구용 이유 */
const NORMAL_ROOM_COUNT_REASON = `HUD 상단 바는 방마다 진행 핍을 하나씩 그리고 보스 방에서는 그 옆에 보스 HP 바를 둔다 — 일반 방이 ${MAX_NORMAL_ROOMS}개를 넘으면 보스 바가 좁아져 이름·HP 글자가 넘친다`;

/** 지원하는 일반 방 수인가: 0..MAX_NORMAL_ROOMS 정수 (교차 검사의 방어적 읽기용 — 구조 검사의 normalRoomCount 와 같은 기준) */
function isSupportedNormalRoomCount(value: unknown): value is number {
  return isNonNegativeSafeInteger(value) && value <= MAX_NORMAL_ROOMS;
}

/**
 * dungeon.normalCountOptions 의 한 값: 0 이상 정수이면서 MAX_NORMAL_ROOMS 이하.
 * 상한이 안전 정수보다 훨씬 작으므로 2^53·1e21 처럼 Number.isInteger 로는 정수지만 안전 정수가 아닌 값도 같은 문구로 거부한다.
 * 0 은 받는다 (일반 방 없이 시작 → 보물 → 보스로 이어지는 런).
 */
function normalRoomCount(): Validator<number> {
  const base = nonNegativeInt();
  return makeValidator<number>((value, path, out) => {
    if (!base.check(value, path, out)) return false;
    return isSupportedNormalRoomCount(value)
      ? true
      : report(out, path, unsupportedValue(`0~${MAX_NORMAL_ROOMS}`, NORMAL_ROOM_COUNT_REASON, describe(value)));
  });
}

const enemyAiSchema = obj<EnemyAIRules>({
  distance: lit('center'),
  freezeOnWindup: bool(),
  freezeOnRecovery: bool(),
  lockAt: lit('windupStart'),
  moveUntilInBand: bool(),
  ifTooClose: lit('retreatIfPossibleElseWindup'),
  maxRetreatMs: nonNegative(),
  wallStop: lit('stopChargeAndStartRecovery'),
  zeroDirectionFallback: lit('positiveX'),
  noContactDamage: bool(),
});

const lootSchema = obj<LootRules>(
  {
    starterLocked: fixedBool(true, '기본 무기는 항상 유지되며 버리거나 바꿀 수 없다'),
    maxLootWeapons: supportedNum(
      ZERO_OR_ONE,
      '루팅 무기 슬롯은 1칸(1)과 슬롯 없음(0, 바닥 무기를 집을 수 없다)만 구현되어 있다 — 2칸 이상은 구현되지 않았다',
    ),
    manualSwitch: fixedBool(false, '무기 수동 전환은 구현되지 않았다 (MP 가 모자라면 그 공격만 기본 무기로 자동 대체)'),
    insufficientMp: lit('useStarterForThisAttack'),
    mpCostPerAttack: bool(),
    equipOnInteract: bool(),
    replaceDestroysOld: bool(),
    interactRangePx: nonNegative(),
    defaultFloorPositionPx: px2(),
    normalDropChance: probability(),
    normalPool: list(weightedIdSchema),
    treasurePool: list(weightedIdSchema),
    allowDuplicates: bool(),
    treasureDropChance: probability(),
    rollsPerRoom: nonNegativeInt(),
    discardFloorItemsOnRoomExit: fixedBool(true, '방을 나가면 바닥에 남은 무기는 항상 사라진다'),
    keepEquippedAcrossRooms: bool(),
    discardEquippedLootOnReturn: fixedBool(true, '귀환하면 런 사본과 함께 장착한 루팅 무기도 항상 사라진다'),
  },
  {
    refine: (loot, path, out) => {
      if (loot.normalDropChance > 0 && loot.rollsPerRoom > 0) {
        requireDrawablePool(loot.normalPool, joinPath(path, 'normalPool'), 'normalDropChance 가 0보다 크므로', out);
      }
      if (loot.treasureDropChance > 0) {
        requireDrawablePool(loot.treasurePool, joinPath(path, 'treasurePool'), 'treasureDropChance 가 0보다 크므로', out);
      }
    },
  },
);

const dungeonSchema = obj<DungeonDef>(
  {
    id: idText(),
    name: nonEmptyText(),
    theme: text(),
    normalCountOptions: list(normalRoomCount(), { min: 1 }),
    normalCountWeights: list(nonNegative(), { min: 1 }),
    treasureAfterNormal: nonNegativeInt(),
    routeSteps: list(routeStepSchema, {
      min: 1,
      refine: (steps, path, out) => {
        if (sumOf(steps.map((step) => step.weight)) <= 0) report(out, path, '가중치 합이 0보다 커야 합니다');
      },
    }),
    stepSelection: lit('independent'),
    returnAllowed: fixedBool(false, '이전 방으로 되돌아가는 문은 구현되지 않았다 — 출구는 항상 다음 방으로만 이어진다'),
    doorInteractRangePx: nonNegative(),
    spawnPx: px2(),
    bossRoomPlayerPx: px2(),
    normalEnemySlotsPx: list(px2(), { min: 1 }),
    slotOrder: lit('shuffleWithoutReplacement'),
    entryGraceMs: nonNegative(),
    lockExitUntilAllDead: bool(),
    normalRosters: list(list(nonEmptyText(), { min: 1 }), { min: 1 }),
    killAllForClear: fixedBool(true, '전투 방은 항상 모든 적을 쓰러뜨려야 정리된다'),
    zone: fixedNum(1, '구역 번호를 읽는 코드가 없어(진행·표시 모두) 다른 값은 조용히 무시된다 — MVP 던전은 1구역 하나뿐이다'),
    objective: text(),
    roomNames: obj<Record<RoomKindKey, string>>({
      start: nonEmptyText(),
      normal: nonEmptyText(),
      treasure: nonEmptyText(),
      boss: nonEmptyText(),
    }),
    order: list(oneOf<DungeonOrderToken>(DUNGEON_ORDER_TOKENS), {
      min: 1,
      uniqueValues: true,
      refine: (order, path, out) => {
        const last = order[order.length - 1];
        if (last !== 'boss') report(out, path, `마지막 토큰은 "boss" 여야 합니다 (받은 값: ${describe(last)})`);
      },
    }),
    bossId: nonEmptyText(),
    rosterSelection: lit('firstNInOrder'),
    enemyAI: enemyAiSchema,
    loot: lootSchema,
  },
  {
    refine: (dungeon, path, out) => {
      if (dungeon.normalCountOptions.length !== dungeon.normalCountWeights.length) {
        report(
          out,
          joinPath(path, 'normalCountWeights'),
          `normalCountOptions 와 길이가 같아야 합니다 (${dungeon.normalCountWeights.length} ≠ ${dungeon.normalCountOptions.length})`,
        );
      } else if (sumOf(dungeon.normalCountWeights) <= 0) {
        report(out, joinPath(path, 'normalCountWeights'), '가중치 합이 0보다 커야 합니다');
      }
    },
  },
);

// ---------------------------------------------------------------------------
// 스키마: upgrades / dialogues / 루트
// ---------------------------------------------------------------------------

const upgradeSchema = obj<UpgradeDef>(
  {
    id: idText(),
    name: nonEmptyText(),
    target: nonEmptyText(),
    mode: lit('add'),
    /** 업그레이드 레벨은 저장(economy)에 정수로 기록되므로 상한도 0 이상 안전 정수 */
    maxLevel: nonNegativeSafeInt(),
    /** 지갑은 0 이상 안전 정수로만 쌓이므로 비용도 0 이상 안전 정수 (Economy.getNextUpgradeCost 는 그 밖의 비용을 구매 불가로 본다) */
    costs: list(nonNegativeSafeInt()),
    perLevel: anyNumber(),
    description: text(),
  },
  {
    refine: (upgrade, path, out) => {
      if (upgrade.costs.length < upgrade.maxLevel) {
        report(out, joinPath(path, 'costs'), `maxLevel(${upgrade.maxLevel}) 개 이상의 비용이 필요합니다 (현재 ${upgrade.costs.length}개)`);
      }
    },
  },
);

const dialogueLineSchema = obj<DialogueLine>({ speakerId: nonEmptyText(), text: nonEmptyText() });

/** when 조건: 허용 키는 characterId / outcome 뿐 (obj 기본 규칙대로 알 수 없는 키는 문제로 보고) */
const dialogueConditionSchema = obj<DialogueCondition>({
  characterId: optional(nonEmptyText()),
  outcome: optional(outcomeSchema),
});

const dialogueEntrySchema = obj<DialogueEntry>({
  id: idText(),
  when: dialogueConditionSchema,
  lines: list(dialogueLineSchema, { min: 1 }),
});

const dialogueListSchema = list(dialogueEntrySchema, { uniqueIds: true });

const dialoguesSchema = obj<Dialogues>({
  hubEnter: dialogueListSchema,
  characterSelect: dialogueListSchema,
  beforeDeparture: dialogueListSchema,
  return: dialogueListSchema,
});

/** 같은 틱에 여러 파동이 겹치거나 마지막 파동이 종료 틱으로 밀리는 데이터를 거부한다. */
function checkUltimateTiming(data: GameData, _path: string, out: string[]): void {
  const { tickHz, ultimate } = data.meta.rules;
  const ticks = (timeMs: number) => msToTicksCeil(timeMs, tickHz);
  if (!Number.isSafeInteger(ticks(ultimate.invulnerableMs))) {
    report(out, 'meta.rules.ultimate.invulnerableMs', '무적 틱 수가 안전 정수 범위를 벗어납니다');
  }
  data.characters.forEach((character, i) => {
    const path = joinPath(indexPath('characters', i, character), 'ultimate');
    const { duration, pulseTimesMs, slowLingerMs } = character.ultimate;
    const end = ticks(duration);
    if (!Number.isSafeInteger(end)) report(out, path + '.duration', '지속 틱 수가 안전 정수 범위를 벗어납니다');
    if (!Number.isSafeInteger(ticks(slowLingerMs))) report(out, path + '.slowLingerMs', '둔화 틱 수가 안전 정수 범위를 벗어납니다');
    if (pulseTimesMs[0] !== 0) report(out, path + '.pulseTimesMs[0]', '첫 파동은 시전 즉시(0ms) 발동해야 합니다');
    pulseTimesMs.forEach((at, j) => {
      const tick = ticks(at);
      const field = path + '.pulseTimesMs[' + j + ']';
      if (tick >= end) report(out, field, '파동은 궁극기 종료 틱보다 먼저 발생해야 합니다');
      if (j > 0 && tick <= ticks(pulseTimesMs[j - 1])) report(out, field, '앞 파동보다 한 틱 이상 늦어야 합니다');
    });
  });
}

const gameDataSchema = obj<GameData>({
  meta: metaSchema,
  hub: hubSchema,
  characters: list(characterSchema, { min: 1, uniqueIds: true }),
  weapons: list(weaponSchema, { min: 1, uniqueIds: true }),
  enemies: list(enemySchema, { min: 1, uniqueIds: true }),
  boss: bossSchema,
  dungeon: dungeonSchema,
  upgrades: list(upgradeSchema, { uniqueIds: true }),
  dialogues: dialoguesSchema,
}, { refine: checkUltimateTiming });

// ---------------------------------------------------------------------------
// 교차 참조 검사 (방어적 접근: 구조가 망가진 부분은 건너뛰고 확인 가능한 항목만 보고)
// ---------------------------------------------------------------------------

function elementsOf(value: unknown): unknown[] {
  return isList(value) ? value : [];
}

function fieldOf(value: unknown, key: string): unknown {
  return isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

function stringFieldOf(value: unknown, key: string): string | null {
  const field = fieldOf(value, key);
  return typeof field === 'string' ? field : null;
}

function idSetOf(elements: readonly unknown[]): Set<string> {
  const ids = new Set<string>();
  for (const element of elements) {
    const id = stringFieldOf(element, 'id');
    if (id !== null) ids.add(id);
  }
  return ids;
}

function checkCharacterRefs(characters: readonly unknown[], weapons: readonly unknown[], out: string[]): void {
  const weaponIds = idSetOf(weapons);
  const checkedStarters = new Set<string>();
  const mascotOwner = new Map<string, number>();
  characters.forEach((character, index) => {
    const base = indexPath('characters', index, character);
    const weaponId = stringFieldOf(character, 'startingWeaponId');
    if (weaponId !== null && !weaponIds.has(weaponId)) {
      report(out, `${base}.startingWeaponId`, `존재하지 않는 무기 id 입니다 (받은 값: ${quote(weaponId)})`);
    } else if (weaponId !== null && !checkedStarters.has(weaponId)) {
      // 기본 무기는 MP 가 모자랄 때 대신 쓰는 무기(insufficientMp: useStarterForThisAttack)라 MP 를 쓰지 않아야 한다
      checkedStarters.add(weaponId);
      const weaponIndex = weapons.findIndex((weapon) => stringFieldOf(weapon, 'id') === weaponId);
      const mpCost = fieldOf(weapons[weaponIndex], 'mpCost');
      if (typeof mpCost === 'number' && mpCost !== 0) {
        report(
          out,
          `${indexPath('weapons', weaponIndex, weapons[weaponIndex])}.mpCost`,
          unsupportedValue(
            '0',
            `${base} 의 기본 무기다 — 기본 무기는 MP 가 모자랄 때 대신 쓰는 무기(insufficientMp: useStarterForThisAttack)라 MP 를 쓰지 않는다`,
            String(mpCost),
          ),
        );
      }
    }
    // 마스코트 텍스처 키(mascot.<id>)가 충돌하지 않도록 캐릭터 간 마스코트 id 도 유일해야 한다
    const mascotId = stringFieldOf(fieldOf(character, 'mascot'), 'id');
    if (mascotId !== null) {
      const owner = mascotOwner.get(mascotId);
      if (owner === undefined) {
        mascotOwner.set(mascotId, index);
      } else {
        report(out, `${base}.mascot.id`, `characters[${owner}] 의 마스코트 id 와 중복됩니다 (받은 값: ${quote(mascotId)})`);
      }
    }
  });
}

function checkHubRefs(
  hub: unknown,
  characterIds: ReadonlySet<string>,
  upgrades: readonly unknown[],
  out: string[],
): void {
  elementsOf(fieldOf(hub, 'selectableIds')).forEach((id, index) => {
    if (typeof id === 'string' && !characterIds.has(id)) {
      report(out, `hub.selectableIds[${index}]`, `존재하지 않는 캐릭터 id 입니다 (받은 값: ${quote(id)})`);
    }
  });

  const economy = fieldOf(hub, 'economy');
  const saveDefault = fieldOf(economy, 'saveDefault');
  if (!isRecord(saveDefault)) return;
  const currencyId = stringFieldOf(fieldOf(economy, 'currency'), 'id');
  const levelStart = fieldOf(fieldOf(economy, 'shop'), 'levelStart');
  checkSaveDefaultKeys(saveDefault, currencyId, upgrades, out);
  // 값 형식(0 이상 안전 정수)은 구조 검사(dict(nonNegativeSafeInt()))가 보고하므로 여기서는 키와 레벨 규칙만 본다.
  // 예약 이름 id 는 그 id 를 정의한 자리에서 구조 검사(idText)가 보고하므로 "키가 없습니다" 를 덧붙이지 않는다
  // ("__proto__" 는 JSON 을 객체 리터럴로 옮기는 번들러를 거치면 자기 속성으로 남지 않아, 키를 적어 두어도 없다고 보인다).
  if (currencyId !== null && !Object.hasOwn(saveDefault, currencyId) && !isReservedIdName(currencyId)) {
    report(out, 'hub.economy.saveDefault', `통화 id ${quote(currencyId)} 키가 없습니다`);
  }
  upgrades.forEach((upgrade, index) => {
    const id = stringFieldOf(upgrade, 'id');
    if (id === null) return;
    if (id === currencyId) {
      report(out, `${indexPath('upgrades', index, upgrade)}.id`, `통화 id 와 같은 업그레이드 id 는 쓸 수 없습니다 (받은 값: ${quote(id)})`);
      return;
    }
    if (!Object.hasOwn(saveDefault, id)) {
      if (!isReservedIdName(id)) report(out, 'hub.economy.saveDefault', `업그레이드 id ${quote(id)} 키가 없습니다`);
      return;
    }
    const level = saveDefault[id];
    // 0 이상 안전 정수가 아닌 레벨은 구조 검사가 보고한다
    if (!isNonNegativeSafeInteger(level)) return;
    const maxLevel = fieldOf(upgrade, 'maxLevel');
    if (typeof maxLevel === 'number' && level > maxLevel) {
      report(out, `hub.economy.saveDefault.${id}`, `0..maxLevel(${maxLevel}) 범위여야 합니다 (받은 값: ${level})`);
    } else if (isNonNegativeSafeInteger(levelStart) && level !== levelStart) {
      // 새 저장은 saveDefault 로 시작하므로, 두 값이 다르면 "처음 레벨" 규칙이 둘로 갈린다
      report(
        out,
        `hub.economy.saveDefault.${id}`,
        `hub.economy.shop.levelStart(${levelStart}) 와 같아야 합니다 — 새 저장의 업그레이드 레벨은 levelStart 에서 시작한다 (받은 값: ${level})`,
      );
    }
  });
}

/**
 * saveDefault 키 집합은 {통화 id} ∪ {업그레이드 id} 와 같아야 한다 (빠진 키는 checkHubRefs 가 보고).
 * 통화 id 나 업그레이드 id 가 깨져 있으면 허용 집합을 알 수 없으므로 건너뛴다 (구조 검사가 보고).
 */
function checkSaveDefaultKeys(
  saveDefault: Record<string, unknown>,
  currencyId: string | null,
  upgrades: readonly unknown[],
  out: string[],
): void {
  if (currencyId === null) return;
  const allowed = [currencyId];
  for (const upgrade of upgrades) {
    const id = stringFieldOf(upgrade, 'id');
    if (id === null) return;
    allowed.push(id);
  }
  for (const key of Object.keys(saveDefault)) {
    if (!allowed.includes(key)) {
      report(out, `hub.economy.saveDefault.${key}`, `알 수 없는 키입니다 (허용: ${allowed.join(', ')})`);
    }
  }
}

function checkDungeonRefs(
  dungeon: unknown,
  boss: unknown,
  enemyIds: ReadonlySet<string>,
  weaponIds: ReadonlySet<string>,
  out: string[],
): void {
  const bossId = stringFieldOf(dungeon, 'bossId');
  const actualBossId = stringFieldOf(boss, 'id');
  if (bossId !== null && actualBossId !== null && bossId !== actualBossId) {
    report(out, 'dungeon.bossId', `boss.id(${quote(actualBossId)}) 와 같아야 합니다 (받은 값: ${quote(bossId)})`);
  }

  elementsOf(fieldOf(dungeon, 'normalRosters')).forEach((roster, rosterIndex) => {
    elementsOf(roster).forEach((enemyId, slot) => {
      if (typeof enemyId === 'string' && !enemyIds.has(enemyId)) {
        report(out, `dungeon.normalRosters[${rosterIndex}][${slot}]`, `존재하지 않는 적 id 입니다 (받은 값: ${quote(enemyId)})`);
      }
    });
  });

  const loot = fieldOf(dungeon, 'loot');
  for (const poolKey of ['normalPool', 'treasurePool'] as const) {
    elementsOf(fieldOf(loot, poolKey)).forEach((entry, index) => {
      const weaponId = stringFieldOf(entry, 'id');
      if (weaponId !== null && !weaponIds.has(weaponId)) {
        report(out, `dungeon.loot.${poolKey}[${index}].id`, `존재하지 않는 무기 id 입니다 (받은 값: ${quote(weaponId)})`);
      }
    });
  }
}

/**
 * 움직이는 적의 거리 밴드(maxPx − minPx)는 한 틱 이동량(movePxS / tickHz) 이상이어야 한다.
 * 더 좁으면 밴드 밖에서 한 틱 이동할 때 밴드를 건너뛰어 앞뒤로 흔들리기만 하고 공격하지 못한다.
 */
function checkEnemyBands(root: unknown, out: string[]): void {
  const tickHz = fieldOf(fieldOf(fieldOf(root, 'meta'), 'rules'), 'tickHz');
  if (typeof tickHz !== 'number' || !Number.isFinite(tickHz) || !(tickHz > 0)) return;
  elementsOf(fieldOf(root, 'enemies')).forEach((enemy, index) => {
    const movePxS = fieldOf(enemy, 'movePxS');
    const minPx = fieldOf(enemy, 'minPx');
    const maxPx = fieldOf(enemy, 'maxPx');
    if (typeof movePxS !== 'number' || typeof minPx !== 'number' || typeof maxPx !== 'number') return;
    if (!Number.isFinite(movePxS) || !Number.isFinite(minPx) || !Number.isFinite(maxPx)) return;
    // 정지형(movePxS 0)은 밴드로 움직이지 않고, maxPx < minPx 는 구조 검사가 보고한다
    if (!(movePxS > 0) || maxPx < minPx) return;
    const stepPx = movePxS / tickHz;
    const bandPx = maxPx - minPx;
    if (bandPx < stepPx) {
      report(
        out,
        `${indexPath('enemies', index, enemy)}.maxPx`,
        `거리 밴드 폭(maxPx − minPx = ${roundForMessage(bandPx)}px)이 한 틱 이동량(movePxS / tickHz = ${roundForMessage(stepPx)}px) 이상이어야 합니다 — 좁으면 밴드를 건너뛰며 공격하지 못한다 (받은 값: ${maxPx})`,
      );
    }
  });
}

function checkBossRefs(boss: unknown, out: string[]): void {
  const patternIds = idSetOf(elementsOf(fieldOf(boss, 'patterns')));
  elementsOf(fieldOf(boss, 'cycle')).forEach((patternId, index) => {
    if (typeof patternId === 'string' && !patternIds.has(patternId)) {
      report(out, `boss.cycle[${index}]`, `boss.patterns 에 없는 패턴 id 입니다 (받은 값: ${quote(patternId)})`);
    }
  });
}

function checkUpgradeTargets(root: unknown, upgrades: readonly unknown[], out: string[]): void {
  upgrades.forEach((upgrade, index) => {
    const target = stringFieldOf(upgrade, 'target');
    if (target === null || target.trim() === '') return;
    const path = `${indexPath('upgrades', index, upgrade)}.target`;
    const matches = resolvePath(root, target);
    if (matches.length === 0) {
      report(out, path, `경로 ${quote(target)} 가 어떤 값도 가리키지 않습니다`);
      return;
    }
    const nonNumeric = matches.filter((match) => typeof match.value !== 'number' || !Number.isFinite(match.value));
    if (nonNumeric.length > 0) {
      report(out, path, `경로 ${quote(target)} 가 숫자가 아닌 값을 가리킵니다: ${nonNumeric.map((match) => match.path).join(', ')}`);
    }
  });
}

function checkDialogueRefs(dialogues: unknown, characterIds: ReadonlySet<string>, out: string[]): void {
  for (const category of DIALOGUE_CATEGORIES) {
    elementsOf(fieldOf(dialogues, category)).forEach((entry, index) => {
      const base = indexPath(`dialogues.${category}`, index, entry);
      const whenCharacter = fieldOf(fieldOf(entry, 'when'), 'characterId');
      if (typeof whenCharacter === 'string' && !characterIds.has(whenCharacter)) {
        report(out, `${base}.when.characterId`, `존재하지 않는 캐릭터 id 입니다 (받은 값: ${quote(whenCharacter)})`);
      }
      elementsOf(fieldOf(entry, 'lines')).forEach((line, lineIndex) => {
        const speakerId = stringFieldOf(line, 'speakerId');
        if (speakerId !== null && !characterIds.has(speakerId)) {
          report(out, `${base}.lines[${lineIndex}].speakerId`, `존재하지 않는 화자(캐릭터) id 입니다 (받은 값: ${quote(speakerId)})`);
        }
      });
    });
  }
}

/** 방 크기 [폭, 높이] (meta.rules.roomSizePx) — 양수 두 개가 아니면 null (구조 검사가 보고한다) */
function roomSizeOf(root: unknown): Px2 | null {
  const size = fieldOf(fieldOf(fieldOf(root, 'meta'), 'rules'), 'roomSizePx');
  if (!isList(size) || size.length !== 2) return null;
  const [width, height] = size;
  if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0)) return null;
  return [width, height];
}

/** 유한한 숫자 두 개로 된 좌표 [x, y] — 아니면 null (구조 검사가 보고한다) */
function pointOf(value: unknown): Px2 | null {
  if (!isList(value) || value.length !== 2) return null;
  const [x, y] = value;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

/** 좌표가 방 범위(0..폭, 0..높이 — 경계 포함) 안인가 (checkPositions 와 checkFloorItemSlots 가 같은 기준을 쓴다) */
function isInsideRoom(point: Readonly<Px2>, room: Readonly<Px2>): boolean {
  const [x, y] = point;
  const [width, height] = room;
  return !(x < 0 || x > width || y < 0 || y > height);
}

/** 데이터 좌표가 방(roomSizePx) 범위 안인지 확인 */
function checkPositions(root: unknown, out: string[]): void {
  const room = roomSizeOf(root);
  if (room === null) return;
  const [width, height] = room;

  const checkPoint = (value: unknown, path: string): void => {
    const point = pointOf(value);
    if (point === null || isInsideRoom(point, room)) return;
    report(out, path, `방 범위(0..${width}, 0..${height}) 밖의 좌표입니다 (받은 값: [${point[0]}, ${point[1]}])`);
  };

  const dungeon = fieldOf(root, 'dungeon');
  checkPoint(fieldOf(dungeon, 'spawnPx'), 'dungeon.spawnPx');
  checkPoint(fieldOf(dungeon, 'bossRoomPlayerPx'), 'dungeon.bossRoomPlayerPx');
  elementsOf(fieldOf(dungeon, 'normalEnemySlotsPx')).forEach((slot, index) => {
    checkPoint(slot, `dungeon.normalEnemySlotsPx[${index}]`);
  });
  elementsOf(fieldOf(dungeon, 'routeSteps')).forEach((step, index) => {
    checkPoint(fieldOf(step, 'doorPx'), `dungeon.routeSteps[${index}].doorPx`);
  });
  checkPoint(fieldOf(fieldOf(dungeon, 'loot'), 'defaultFloorPositionPx'), 'dungeon.loot.defaultFloorPositionPx');
  checkPoint(fieldOf(fieldOf(root, 'boss'), 'spawnPx'), 'boss.spawnPx');
}

/**
 * 방 범위 안에 놓이는 바닥 무기 자리 수 — 방 안의 기준 자리에서 순번대로 벌려 놓을 때 방을 벗어나지 않는 자리의 개수.
 * 자리는 +x 로만 벌어지므로(lootSlots.floorItemSlotPx) 남은 폭 ÷ 간격으로 어림한다. 어림은 부동소수 반올림 때문에
 * 실제 자리 계산과 한 칸 어긋날 수 있어, 시뮬레이션과 같은 계산으로 이웃한 순번만 확인해 맞춘다 (반복하지 않는다).
 */
function floorItemSlotsInRoom(base: Readonly<Px2>, room: Readonly<Px2>): number {
  const fits = (order: number): boolean => isInsideRoom(floorItemSlotPx(base, order), room);
  const estimate = Math.floor((room[0] - base[0]) / FLOOR_ITEM_SPREAD_PX);
  let last = estimate;
  if (fits(estimate + 1)) last = estimate + 1;
  else if (!fits(estimate)) last = estimate - 1;
  // 기준 자리(0번)가 방 안이므로 적어도 한 자리는 있다
  return Math.max(last, 0) + 1;
}

/**
 * 바닥 무기 자리 검사 — 일반 방을 정리할 때 놓일 수 있는 모든 바닥 무기 자리가 방 범위 안이어야 한다
 * (dungeon.loot.rollsPerRoom 의 지원 범위. 게임 수치가 아니라 방 폭·기준 자리·간격에서 나오는 구현 지원 범위다).
 * 시뮬레이션(rooms.ts 의 rollNormalLoot)은 일반 방을 정리할 때 rollsPerRoom 번 추첨하고, 떨어진 무기를 순서대로 기준 자리
 * (defaultFloorPositionPx)에서 +x 로 FLOOR_ITEM_SPREAD_PX 씩 벌려 놓는다 — 방 경계로 자르지 않으므로 많으면 방 밖에 놓인다.
 * 모두 떨어지면 순번은 0..rollsPerRoom − 1 이고 x 는 순번에 따라 늘기만 하므로 마지막 순번의 자리만 본다.
 * - 소비자와 같은 기준: 자리는 시뮬레이션이 쓰는 lootSlots.floorItemSlotPx 로 계산하고, 방 범위는 checkPositions 와 같은 isInsideRoom 이다.
 * - 반복 없이 산술로 판정한다 (값이 1e9 여도 바로 끝난다). 2^53·1e21 처럼 안전 정수가 아닌 정수도 같은 문구로 거부한다.
 * - 드롭 확률(normalDropChance)과 무관하게 본다 — 추첨 반복은 확률이 0 이어도 rollsPerRoom 번 돈다. 이 범위 덕분에 방 정리 한 틱의
 *   추첨 횟수도 방 폭 ÷ 간격 + 1 이하로 묶인다 (방 폭이 정상이면 1e9 같은 값으로 방 정리 틱이 멈추지 않는다 — 방 크기 자체에는 상한이 없다).
 * - 같은 원인을 두 번 보고하지 않는다: rollsPerRoom 이 0 이상 정수가 아니거나 방 크기·기준 자리가 구조 검사를 통과하지 못하면
 *   구조 검사가, 기준 자리가 방 밖이면 checkPositions 가 보고하므로 건너뛴다. 0 은 추첨하지 않으므로 놓이는 자리가 없다.
 * - 보물 방은 0번 자리(기준 자리) 하나만 쓰므로 checkPositions 로 충분하다.
 * 강화 적용 사본에도 실행되므로 rollsPerRoom 을 올리거나 기준 자리·방 폭을 옮기는 강화도 이 범위로 확인된다
 * (반대 방향으로 작용하는 강화의 중간 조합은 확인하지 않는다 — checkUpgradedRunCopies 의 한계).
 */
function checkFloorItemSlots(root: unknown, out: string[]): void {
  const room = roomSizeOf(root);
  // 방 크기는 구조 검사와 같은 기준(1 이상 정수)일 때만 쓴다
  if (room === null || !room.every((side) => Number.isInteger(side))) return;
  const loot = fieldOf(fieldOf(root, 'dungeon'), 'loot');
  const base = pointOf(fieldOf(loot, 'defaultFloorPositionPx'));
  if (base === null || !isInsideRoom(base, room)) return;
  const rolls = fieldOf(loot, 'rollsPerRoom');
  if (typeof rolls !== 'number' || !Number.isInteger(rolls) || rolls < 1) return;
  if (isInsideRoom(floorItemSlotPx(base, rolls - 1), room)) return;

  const supported = floorItemSlotsInRoom(base, room);
  report(
    out,
    'dungeon.loot.rollsPerRoom',
    unsupportedValue(
      `0~${supported}`,
      `일반 방을 정리하면 무기가 최대 rollsPerRoom 개 떨어지고, 떨어진 순서대로 defaultFloorPositionPx([${base[0]}, ${base[1]}])에서 ` +
        `x 로 ${FLOOR_ITEM_SPREAD_PX}px 씩 벌려 놓는다 — ${supported + 1}번째부터는 방 범위(0..${room[0]}, 0..${room[1]}) 밖에 놓인다`,
      describe(rolls),
    ),
  );
}

/** 값이 0 이상 안전 정수인 필드 (아니면 null — 구조 검사가 보고한다) */
function safeIntFieldOf(value: unknown, key: string): number | null {
  const field = fieldOf(value, key);
  return isNonNegativeSafeInteger(field) ? field : null;
}

/** 일반 방 rooms 개의 적 수 합 — 일반 방 i 의 로스터는 normalRosters[i % 로스터 수] (DungeonPlanner.rosterFor 와 같은 규칙) */
function normalRoomEnemyCount(rosterSizes: readonly number[], rooms: number): number {
  if (rosterSizes.length === 0) return 0;
  const remainder = rooms % rosterSizes.length;
  const cycles = (rooms - remainder) / rosterSizes.length;
  return cycles * sumOf(rosterSizes) + sumOf(rosterSizes.slice(0, remainder));
}

/**
 * 한 런에서 쌓일 수 있는 조각 수(shardsEarned)의 상한이 안전 정수 이하인지 본다.
 * 시뮬레이션은 보상 금액을 런 동안 그대로 더하고(start 로 시작, 보물 방 treasure, 전투 방 정리 normalClear/bossClear,
 * 적·보스 처치 perKill), 정산(GameSession.finishRun)은 런 결과를 0 이상 안전 정수로 정규화하면서 안전 정수를 넘는 값은
 * 0 으로 버린다 — 금액마다 안전 정수여도 누계가 넘으면 많이 벌수록 한 조각도 받지 못한다.
 * 상한 = start + treasure × 보물 방 수 + bossClear × 보스 방 수 + normalClear × n + perKill × (일반 방 n개의 적 수 + 보스 방 수).
 * n 은 가중치와 관계없이 normalCountOptions 의 최댓값이고, 일반 방은 order 토큰과 관계없이 n개 모두 있다고 크게 어림한다.
 * 보물·보스 방 수는 dungeon.order 의 토큰 수다. 구조가 망가진 값(보상 금액, 지원 범위 0..MAX_NORMAL_ROOMS 를 벗어난 일반 방 수)이
 * 있으면 건너뛴다 (구조 검사가 보고 — 같은 원인을 넘친 누계로 한 번 더 보고하지 않는다).
 * 강화 적용 사본에도 실행되므로 보상 금액을 올리는 강화의 최대 레벨도 이 상한으로 확인된다.
 */
function checkRunRewardLimit(root: unknown, out: string[]): void {
  const reward = fieldOf(fieldOf(fieldOf(root, 'hub'), 'economy'), 'reward');
  const start = safeIntFieldOf(reward, 'start');
  const treasure = safeIntFieldOf(reward, 'treasure');
  const normalClear = safeIntFieldOf(reward, 'normalClear');
  const bossClear = safeIntFieldOf(reward, 'bossClear');
  const perKill = safeIntFieldOf(reward, 'perKill');
  if (start === null || treasure === null || normalClear === null || bossClear === null || perKill === null) return;

  const dungeon = fieldOf(root, 'dungeon');
  const counts = elementsOf(fieldOf(dungeon, 'normalCountOptions'));
  if (counts.length === 0 || !counts.every(isSupportedNormalRoomCount)) return;
  const order = elementsOf(fieldOf(dungeon, 'order'));
  const treasureRooms = order.filter((token) => token === 'treasure').length;
  const bossRooms = order.filter((token) => token === 'boss').length;
  const normalRooms = Math.max(...counts);
  const rosterSizes = elementsOf(fieldOf(dungeon, 'normalRosters')).map((roster) => elementsOf(roster).length);
  const kills = normalRoomEnemyCount(rosterSizes, normalRooms) + bossRooms;

  // 모든 항이 0 이상 정수라 참값이 안전 정수 이하면 부동소수 계산도 정확하고, 넘으면 결과도 상한을 넘는다
  const total = start + treasure * treasureRooms + bossClear * bossRooms + normalClear * normalRooms + perKill * kills;
  if (total <= Number.MAX_SAFE_INTEGER) return;
  report(
    out,
    'hub.economy.reward',
    `한 런에서 쌓일 수 있는 조각 수가 안전 정수 상한(${SAFE_INTEGER_LIMIT_TEXT})을 넘습니다 — 정산은 안전 정수를 넘는 런 결과를 0 으로 버린다 ` +
      `(상한 어림: start ${start} + treasure ${treasure} × 보물 방 ${treasureRooms} + bossClear ${bossClear} × 보스 방 ${bossRooms} + ` +
      `normalClear ${normalClear} × 일반 방 ${normalRooms} + perKill ${perKill} × 처치 ${kills} = ${total})`,
  );
}

function checkCrossReferences(root: unknown, out: string[]): void {
  if (!isRecord(root)) return;
  const characters = elementsOf(root.characters);
  const weapons = elementsOf(root.weapons);
  const enemies = elementsOf(root.enemies);
  const upgrades = elementsOf(root.upgrades);
  const characterIds = idSetOf(characters);
  const weaponIds = idSetOf(weapons);
  const enemyIds = idSetOf(enemies);

  checkCharacterRefs(characters, weapons, out);
  checkHubRefs(root.hub, characterIds, upgrades, out);
  checkDungeonRefs(root.dungeon, root.boss, enemyIds, weaponIds, out);
  checkEnemyBands(root, out);
  checkBossRefs(root.boss, out);
  checkUpgradeTargets(root, upgrades, out);
  checkDialogueRefs(root.dialogues, characterIds, out);
  checkPositions(root, out);
  checkFloorItemSlots(root, out);
  checkRunRewardLimit(root, out);
}

/** 구조 검사 + 교차 참조 검사 (강화 적용 사본도 이 검사로 다시 확인한다) */
function checkStructure(raw: unknown, out: string[]): void {
  gameDataSchema.check(raw, '', out);
  checkCrossReferences(raw, out);
}

/** fireRate 허용 오차(초당 공격 수): 소수 둘째 자리 반올림까지 허용 */
const FIRE_RATE_TOLERANCE = 0.005;

/**
 * 원본 전용 검사(설명용 사본) — 런타임이 읽지 않는 설명용 사본이 실제 값과 맞는지 본다.
 * weapons[].fireRate 는 intervalMs 의 설명용 사본(초당 공격 수 = 1000 / intervalMs)이고 공격 간격은 intervalMs 로만 정해진다.
 * 업그레이드(mode add)는 실제 값(intervalMs)만 바꾸고 사본은 그대로 두므로 강화 적용 사본에는 이 검사를 하지 않는다
 * (강화로 바뀐 공격 간격은 fireRate 에 반영되지 않는다 — 1000 / intervalMs 는 레벨에 선형이 아니어서 fireRate 강화로 맞출 수도 없다).
 * 구조 검사가 거부할 값(0 이하 intervalMs, 음수·비숫자 fireRate)은 건너뛴다.
 */
function checkDescriptiveCopies(root: unknown, out: string[]): void {
  elementsOf(fieldOf(root, 'weapons')).forEach((weapon, index) => {
    const intervalMs = fieldOf(weapon, 'intervalMs');
    const fireRate = fieldOf(weapon, 'fireRate');
    if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || !(intervalMs > 0)) return;
    if (typeof fireRate !== 'number' || !Number.isFinite(fireRate) || fireRate < 0) return;
    const expected = MS_PER_SECOND / intervalMs;
    if (Math.abs(fireRate - expected) <= FIRE_RATE_TOLERANCE) return;
    report(
      out,
      `${indexPath('weapons', index, weapon)}.fireRate`,
      `intervalMs(${intervalMs}) 로 계산한 초당 공격 수 ${roundForMessage(expected)} 와 같아야 합니다 — 공격 간격은 intervalMs 로만 정해진다 (받은 값: ${fireRate})`,
    );
  });
}

/** 매니페스트 엔트리 종류의 이름표 (검증 문구용 — PlaceholderSpec 의 type 과 1:1) */
const TEXTURE_KIND_LABELS: Readonly<Record<PlaceholderSpec['type'], string>> = {
  sd: '캐릭터 SD 스프라이트',
  portrait: '캐릭터 포트레이트',
  mascot: '마스코트',
  enemy: '적',
  boss: '보스',
  weaponIcon: '무기 아이콘',
  projectile: '원거리 무기 투사체',
  common: '공용',
};

/** 텍스처 키를 만든 데이터 id 와 그 id 를 정의한 자리 */
interface TextureKeySource {
  readonly path: string;
  readonly id: string;
}

/** id 로 정의를 찾아 그 원소의 경로를 만든다 (예: weapons[4:crystal_brush]) */
function definitionPath(listPath: string, items: ReadonlyArray<{ readonly id: string }>, id: string): string {
  const index = items.findIndex((item) => item.id === id);
  return indexPath(listPath, index, items[index]);
}

/**
 * 매니페스트 엔트리의 텍스처 키가 어느 데이터 id 에서 나왔는가 (코드가 고정해 둔 공용 텍스처 키면 null).
 * PlaceholderSpec 의 모든 type 을 다뤄야 컴파일된다 — 매니페스트에 새 종류의 엔트리가 생기면 여기서 알아챈다.
 */
function textureKeySource(data: GameData, spec: PlaceholderSpec): TextureKeySource | null {
  switch (spec.type) {
    case 'sd':
    case 'portrait':
      return { path: `${definitionPath('characters', data.characters, spec.characterId)}.id`, id: spec.characterId };
    case 'mascot':
      return { path: `${definitionPath('characters', data.characters, spec.characterId)}.mascot.id`, id: spec.mascotId };
    case 'enemy':
      return { path: `${definitionPath('enemies', data.enemies, spec.enemyId)}.id`, id: spec.enemyId };
    case 'boss':
      return { path: 'boss.id', id: spec.bossId };
    case 'weaponIcon':
    case 'projectile':
      return { path: `${definitionPath('weapons', data.weapons, spec.weaponId)}.id`, id: spec.weaponId };
    case 'common':
      return null;
  }
}

/**
 * 텍스처 키 충돌 검사 (원본 전용) — 에셋 매니페스트(AssetManifest.buildAssetManifest)의 텍스처 키는 서로 겹치지 않아야 한다.
 * 텍스처는 키마다 하나만 등록된다 (같은 키의 둘째 엔트리는 플레이스홀더 생성을 건너뛰고, 실제 PNG 도 키 → 파일 매핑이라 한 파일이다).
 * 키가 겹치면 한쪽 그림이 다른 쪽에도 쓰인다 — 예: 원거리 무기 id 가 "enemy" 면 투사체 키(proj.<무기 id>)가 적 탄 공용 키와 같아진다.
 * - 소비자와 같은 기준: 겹치는 경우를 따로 적어 두지 않고 매니페스트를 직접 만들어 중복 키를 찾는다 (키 규칙이 바뀌어도 어긋나지 않는다).
 *   겹치지 않는 id 는 거부하지 않는다 (근접 무기 id "enemy" 는 투사체 키를 만들지 않는다).
 * - 문제는 겹친 키를 만든 id 를 정의한 자리에 한 건 보고한다. 코드가 고정해 둔 공용 키(textureKeys.ts)와 겹치면 데이터 쪽 자리에,
 *   데이터 id 로 만든 키끼리 겹치면 나중 것의 자리에 보고한다. 공용 키끼리의 중복은 데이터로 만들 수 없으므로 보지 않는다.
 * - 매니페스트는 GameData 형태를 전제하므로 구조·교차 검사를 통과한 데이터에만 실행한다. 그래서 id 중복(캐릭터·무기·적의 uniqueIds,
 *   캐릭터 간 마스코트 id)처럼 다른 검사가 이미 보고한 원인을 한 번 더 보고하지 않는다.
 * - 키는 id 와 무기 kind 로만 정해지고 강화(mode add)는 숫자만 바꾸므로 강화 적용 사본에는 실행하지 않는다.
 */
function checkTextureKeys(data: GameData, out: string[]): void {
  const usesByKey = new Map<string, AssetEntry[]>();
  for (const entry of buildAssetManifest(data)) {
    const uses = usesByKey.get(entry.key);
    if (uses === undefined) usesByKey.set(entry.key, [entry]);
    else uses.push(entry);
  }
  for (const [key, entries] of usesByKey) {
    if (entries.length < 2) continue;
    const uses = entries.map((entry) => ({ entry, source: textureKeySource(data, entry.placeholder) }));
    // 견줄 상대: 코드가 고정해 둔 공용 키가 있으면 그쪽(데이터가 피해야 한다), 없으면 먼저 나온 엔트리
    const anchor = uses.find((use) => use.source === null) ?? uses[0];
    const anchorText =
      anchor.source === null
        ? `코드가 고정해 둔 ${TEXTURE_KIND_LABELS[anchor.entry.placeholder.type]} 텍스처 키(textureKeys.ts)`
        : `${anchor.source.path} 로 만든 ${TEXTURE_KIND_LABELS[anchor.entry.placeholder.type]} 텍스처 키`;
    for (const use of uses) {
      if (use === anchor || use.source === null) continue;
      report(
        out,
        use.source.path,
        `이 id 로 만든 ${TEXTURE_KIND_LABELS[use.entry.placeholder.type]} 텍스처 키 ${quote(key)} 가 ${anchorText}와 겹칩니다 — ` +
          `텍스처는 키마다 하나만 등록되어 한쪽 그림이 다른 쪽에도 쓰인다 (받은 값: ${describe(use.source.id)})`,
      );
    }
  }
}

/** 사본 검사 문제에 어떤 업그레이드 조합을 적용한 사본인지 덧붙인다 */
function reportCopyProblems(label: string, problems: readonly string[], out: string[]): void {
  for (const problem of problems) out.push(`${label} ${problem}`);
}

/**
 * 강화 적용 사본 검사 — 구조·교차·원본 전용 검사를 모두 통과한 데이터에만 실행한다.
 * 런 시작과 같은 buildRunData 로 업그레이드를 적용한 사본을 checkStructure 로 다시 검사해,
 * 강화 때문에 범위를 벗어나는 값(예: 음수 shieldDelayMs, 0 이하 HP·intervalMs, 소수 보상 금액)을 부팅 시점에 잡는다.
 * 원본 전용 검사(설명용 사본 checkDescriptiveCopies, 텍스처 키 checkTextureKeys)는 하지 않는다 — 강화는 실제 숫자 값만 바꾼다.
 * 1) 업그레이드마다 단독으로 Lv 1..maxLevel (다른 업그레이드는 Lv 0) — 업그레이드별로 처음 실패한 레벨만 보고
 * 2) 단독 사본이 모두 통과하면, 모든 업그레이드를 maxLevel 로 함께 적용한 사본
 * mode 가 add 뿐이라 각 값은 레벨에 선형이다. 같은 값을 여러 업그레이드가 반대 부호로 바꾸는 중간 조합은 따로 확인하지 않는다
 * (한 규칙에 함께 걸린 여러 값을 서로 반대 방향으로 바꾸는 조합도 같다 — 예: rollsPerRoom 을 올리는 강화 둘과 기준 자리를 옮기는 강화 하나).
 */
function checkUpgradedRunCopies(data: GameData, out: string[]): void {
  const noUpgrades: Record<string, number> = {};
  for (const upgrade of data.upgrades) noUpgrades[upgrade.id] = 0;

  let singlesOk = true;
  data.upgrades.forEach((upgrade, index) => {
    for (let level = 1; level <= upgrade.maxLevel; level++) {
      const problems: string[] = [];
      checkStructure(buildRunData(data, { ...noUpgrades, [upgrade.id]: level }), problems);
      if (problems.length > 0) {
        reportCopyProblems(`${indexPath('upgrades', index, upgrade)} Lv ${level} 적용 후`, problems, out);
        singlesOk = false;
        return;
      }
    }
  });
  if (!singlesOk) return;

  const maxLevels: Record<string, number> = {};
  for (const upgrade of data.upgrades) maxLevels[upgrade.id] = upgrade.maxLevel;
  const problems: string[] = [];
  checkStructure(buildRunData(data, maxLevels), problems);
  const levelText = data.upgrades.map((upgrade) => `${upgrade.id} Lv ${upgrade.maxLevel}`).join(', ');
  reportCopyProblems(`upgrades[*] 전부 최대 레벨(${levelText}) 적용 후`, problems, out);
}

/**
 * 게임 데이터 전체를 검사해 문제 목록을 반환한다 (빈 배열 = 정상). 어떤 입력에도 예외를 던지지 않는다.
 * 구조(필수 키/알 수 없는 키/타입/리터럴/범위/지원 값) + 교차 참조 + 원본 전용(설명용 사본, 텍스처 키 충돌)을 검사하고,
 * 모두 통과하면 강화 적용 사본(checkUpgradedRunCopies)까지 검사한다.
 */
export function validateGameData(raw: unknown): string[] {
  const problems: string[] = [];
  try {
    checkStructure(raw, problems);
    // 구조·교차 검사가 통과했으면 raw 는 GameData 형태다 (매니페스트를 만드는 텍스처 키 검사와 강화 적용 사본 검사의 전제)
    const shapeOk = problems.length === 0;
    checkDescriptiveCopies(raw, problems);
    if (shapeOk) checkTextureKeys(raw as GameData, problems);
    if (problems.length === 0) checkUpgradedRunCopies(raw as GameData, problems);
  } catch (error) {
    problems.push(`${pathLabel('')}: 검증 중 예외가 발생했습니다 (${String(error)})`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// DataManager
// ---------------------------------------------------------------------------

/** 객체 트리를 깊게 동결한다 (순환 참조 안전) */
export function deepFreeze<T>(value: T): T {
  const visited = new WeakSet<object>();
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null || visited.has(node)) return;
    visited.add(node);
    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) visit(record[key]);
    Object.freeze(node);
  };
  visit(value);
  return value;
}

function indexById<T extends { id: string }>(items: readonly T[]): ReadonlyMap<string, T> {
  const map = new Map<string, T>();
  for (const item of items) map.set(item.id, item);
  return map;
}

export class DataManager {
  private static instance: DataManager | null = null;

  /** 번들된 JSON 으로 1회 생성하는 싱글톤. 검증 실패 시 console.error 후 DataError 를 던진다 */
  static get(): DataManager {
    if (DataManager.instance === null) {
      try {
        DataManager.instance = new DataManager(raw);
      } catch (error) {
        if (error instanceof DataError) {
          console.error(`[DataManager] ${error.message}`);
        } else {
          console.error('[DataManager] 게임 데이터를 불러오지 못했습니다.', error);
        }
        throw error;
      }
    }
    return DataManager.instance;
  }

  /** 깊게 동결된 원본 데이터 */
  readonly data: Readonly<GameData>;

  private readonly characterById: ReadonlyMap<string, CharacterDef>;
  private readonly weaponById: ReadonlyMap<string, WeaponDef>;
  private readonly enemyById: ReadonlyMap<string, EnemyDef>;
  private readonly upgradeById: ReadonlyMap<string, UpgradeDef>;
  private readonly bossPatternById: ReadonlyMap<string, BossPatternDef>;

  /** 검증 → 깊은 복사 → deep freeze. 입력 객체 자체는 동결하지 않는다 */
  constructor(source: unknown) {
    const problems = validateGameData(source);
    if (problems.length > 0) throw new DataError(formatDataProblems(problems), problems);

    let copy: GameData;
    try {
      copy = structuredClone(source) as GameData;
    } catch (error) {
      throw new DataError(`게임 데이터를 복사할 수 없습니다 (${String(error)})`);
    }
    this.data = deepFreeze(copy);

    this.characterById = indexById(this.data.characters);
    this.weaponById = indexById(this.data.weapons);
    this.enemyById = indexById(this.data.enemies);
    this.upgradeById = indexById(this.data.upgrades);
    this.bossPatternById = indexById(this.data.boss.patterns);
  }

  get rules(): Rules {
    return this.data.meta.rules;
  }

  getCharacter(id: string): CharacterDef {
    return this.getOrThrow(this.characterById, id, '캐릭터');
  }

  findCharacter(id: string): CharacterDef | undefined {
    return this.characterById.get(id);
  }

  /** hub.selectableIds 순서의 선택 가능 캐릭터 정의 */
  getSelectableCharacters(): CharacterDef[] {
    return this.data.hub.selectableIds.map((id) => this.getCharacter(id));
  }

  getWeapon(id: string): WeaponDef {
    return this.getOrThrow(this.weaponById, id, '무기');
  }

  findWeapon(id: string): WeaponDef | undefined {
    return this.weaponById.get(id);
  }

  getEnemy(id: string): EnemyDef {
    return this.getOrThrow(this.enemyById, id, '적');
  }

  findEnemy(id: string): EnemyDef | undefined {
    return this.enemyById.get(id);
  }

  getUpgrade(id: string): UpgradeDef {
    return this.getOrThrow(this.upgradeById, id, '업그레이드');
  }

  findUpgrade(id: string): UpgradeDef | undefined {
    return this.upgradeById.get(id);
  }

  getBossPattern(id: string): BossPatternDef {
    return this.getOrThrow(this.bossPatternById, id, '보스 패턴');
  }

  findBossPattern(id: string): BossPatternDef | undefined {
    return this.bossPatternById.get(id);
  }

  /** 원본의 깊은 복사본 (applyTo: freshRunCopy). 동결되지 않으며 원본과 참조를 공유하지 않는다 */
  createRunCopy(): GameData {
    return structuredClone(this.data);
  }

  private getOrThrow<T>(map: ReadonlyMap<string, T>, id: string, kind: string): T {
    const found = map.get(id);
    if (found === undefined) throw new DataError(`알 수 없는 ${kind} id 입니다: ${quote(id)}`);
    return found;
  }
}
