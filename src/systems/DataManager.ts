/**
 * 게임 데이터 관리자 — 단일 진실 원천(src/data/sunshower_mvp.json)을 읽어 검증·동결한 뒤 제공한다.
 *
 * - validateGameData(raw)
 *   1) 구조 검사: 필수 키, 값 타입, 리터럴(열거) 값, 수치 범위, 무기 category/kind·적 attack.kind 별 필드.
 *      구조 스키마는 Shape<T> 매핑으로 GameData 타입과 컴파일 타임에 1:1 로 묶여 있다.
 *      (타입에 필드가 추가/삭제되면 스키마가 컴파일되지 않으므로 타입과 검사가 어긋나지 않는다.)
 *   2) 교차 참조 검사: 무기/적/캐릭터/패턴 id 참조, saveDefault 키, 업그레이드 target 경로, 대사 화자, 좌표 범위.
 *      교차 검사는 구조가 일부 망가져 있어도 확인 가능한 항목은 모두 보고하도록 방어적으로 읽는다.
 *   문제는 "경로: 설명" 형식의 한글 문자열 배열로 반환한다. 빈 배열 = 정상.
 * - DataManager.get(): JSON import 로 1회 생성하는 싱글톤. 검증 실패 시 console.error 후 DataError 를 던진다.
 * - data 는 깊게 동결(deep freeze)된 원본이다. 런마다 바뀌는 값은 createRunCopy()(applyTo: freshRunCopy) 사본에서만 다룬다.
 */
import raw from '../data/sunshower_mvp.json';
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
  DashAimSource,
  DashSkillDef,
  DefaultKeys,
  DialogueCondition,
  DialogueEntry,
  DialogueLine,
  DialoguePolicy,
  Dialogues,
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
  TargetPulseSkillDef,
  TickPhase,
  UpgradeDef,
  WeaponDef,
  WeightedId,
} from '../types/gameData';
import { resolvePath } from './UpgradeApplier';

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
  /** 선언되지 않은 키를 문제로 보고 */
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

function bool(): Validator<boolean> {
  return makeValidator<boolean>((value, path, out) =>
    typeof value === 'boolean' ? true : report(out, path, `true/false 여야 합니다 (받은 값: ${describe(value)})`),
  );
}

function str(nonEmpty: boolean): Validator<string> {
  return makeValidator<string>((value, path, out) => {
    if (typeof value !== 'string') return report(out, path, `문자열이어야 합니다 (받은 값: ${describe(value)})`);
    if (nonEmpty && value.trim() === '') return report(out, path, '비어 있지 않은 문자열이어야 합니다');
    return true;
  });
}

/** 자유 텍스트 (빈 문자열 허용) */
const text = (): Validator<string> => str(false);
/** id·이름·대사처럼 비어 있으면 안 되는 텍스트 */
const nonEmptyText = (): Validator<string> => str(true);

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function hexColor(): Validator<string> {
  return makeValidator<string>((value, path, out) =>
    typeof value === 'string' && HEX_COLOR_PATTERN.test(value)
      ? true
      : report(out, path, `#RRGGBB 형식의 색이어야 합니다 (받은 값: ${describe(value)})`),
  );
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
    if (rule.exact === true) {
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
const DASH_AIM_SOURCES: Readonly<Record<DashAimSource, true>> = { move: true, nearest: true, facing: true };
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

const defaultKeysSchema = obj<DefaultKeys>({
  move: tuple<DefaultKeys['move']>([nonEmptyText(), nonEmptyText(), nonEmptyText(), nonEmptyText()]),
  attack: nonEmptyText(),
  skill: nonEmptyText(),
  interact: nonEmptyText(),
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
  enemyOwnerDeathCancelsShots: bool(),
  contactDamage: nonNegative(),
  allowBodyOverlap: bool(),
  weaponTiming: lit('intervalMs'),
  skillRange: obj<SkillRangeRule>({ dash: lit('travelDistance'), targetPulse: lit('targetSearchRadius') }),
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
  playerAttacksBeforeEnemyDamage: bool(),
  simultaneousEnemyHits: lit('highestDamageOnly'),
  consumeEnemyShotOnTouch: bool(),
  resetShieldDelayOn: lit('acceptedHit'),
  ignoreHitDuringInvulnerability: bool(),
  critEnabled: bool(),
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
  skillPriorityOverBasic: bool(),
  skillCooldownOrigin: lit('cast'),
  skillCutInMs: nonNegative(),
  cutInPausesGame: bool(),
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
    interiorObstacles: bool(),
    playerRadiusPx: positive(),
    initialFacingDeg: anyNumber(),
    defaultKeys: defaultKeysSchema,
    moveNormalized: bool(),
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
    },
  },
);

const metaSchema = obj<Meta>({
  id: nonEmptyText(),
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
  currency: obj<CurrencyDef>({ id: nonEmptyText(), name: nonEmptyText() }),
  reward: obj<RewardDef>({
    normalClear: nonNegative(),
    bossClear: nonNegative(),
    start: nonNegative(),
    treasure: nonNegative(),
    perKill: nonNegative(),
    deathRetention: nonNegative(),
    clearRetention: nonNegative(),
  }),
  accountWide: bool(),
  grantAt: lit('returnOnce'),
  shop: obj<ShopRules>({
    targetSyntax: lit('dotPathWithArrayWildcard'),
    levelStart: nonNegativeInt(),
    costIndex: lit('currentLevel'),
    buyLevelsAtOnce: positiveInt(),
    requireFunds: bool(),
    rejectAtMaxLevel: bool(),
    applyAt: lit('runStart'),
    applyTo: lit('freshRunCopy'),
    applyBeforeRefill: bool(),
  }),
  saveDefault: dict(nonNegative()),
});

const hubSchema = obj<Hub>(
  {
    id: nonEmptyText(),
    name: nonEmptyText(),
    location: text(),
    description: text(),
    solo: bool(),
    partySize: positiveInt(),
    selectableIds: list(nonEmptyText(), { min: 1, uniqueValues: true }),
    firstSelection: lit('playerChoice'),
    nextDefault: lit('previousKeeper'),
    allowReselect: bool(),
    keeper: lit('unselectedCharacter'),
    talkOrder: lit('cyclePerCharacter'),
    initialDialogueIndex: nonNegativeInt(),
    dialoguePolicy: dialoguePolicySchema,
    economy: economySchema,
  },
  {
    refine: (hub, path, out) => {
      if (hub.solo && hub.partySize !== 1) {
        report(out, joinPath(path, 'partySize'), `solo 허브는 partySize 가 1 이어야 합니다 (받은 값: ${hub.partySize})`);
      }
      if (hub.partySize > hub.selectableIds.length) {
        report(out, joinPath(path, 'partySize'), `선택 가능 캐릭터 수(${hub.selectableIds.length})보다 클 수 없습니다 (받은 값: ${hub.partySize})`);
      }
    },
  },
);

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
  critRate: probability(),
});

/** SkillBase 공통 필드 (dash / targetPulse 변형에 펼쳐 넣는다) */
function skillBaseShape() {
  return {
    id: nonEmptyText(),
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

const dashSkillSchema = obj<DashSkillDef>({
  ...skillBaseShape(),
  type: lit('dash'),
  targetRangePx: nonNegative(),
  invulnerableFromCastMs: nonNegative(),
  aimOrder: list(oneOf<DashAimSource>(DASH_AIM_SOURCES), { min: 1, uniqueValues: true }),
  speedPxS: positive(),
  stopAt: lit('wallOrDuration'),
  hitRadiusPx: nonNegative(),
  maxHitsPerEnemy: nonNegativeInt(),
  cancelActiveSwing: bool(),
  hitShape: lit('sweptCircle'),
  clearVfx: text(),
});

const pulseSkillSchema = obj<TargetPulseSkillDef>(
  {
    ...skillBaseShape(),
    type: lit('targetPulse'),
    requiresTargetOnCast: bool(),
    pulseTimesMs: list(nonNegative(), { min: 1, refine: nonDecreasing }),
    retargetEachPulse: bool(),
    missingTarget: lit('skipPulse'),
    areaRadiusPx: nonNegative(),
    maxHitsPerEnemyPerPulse: nonNegativeInt(),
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

const skillSchema = tagged<SkillDef, 'type'>('type', { dash: dashSkillSchema, targetPulse: pulseSkillSchema });

const mascotSchema = obj<MascotDef>(
  {
    id: nonEmptyText(),
    name: nonEmptyText(),
    species: text(),
    mode: lit('cosmeticFollow'),
    cosmeticOnly: bool(),
    hasCollision: bool(),
    targetable: bool(),
    canAttack: bool(),
    offsetPx: px2(),
    visual: text(),
  },
  {
    refine: (mascot, path, out) => {
      if (mascot.cosmeticOnly && (mascot.hasCollision || mascot.targetable || mascot.canAttack)) {
        report(out, path, 'cosmeticOnly 마스코트는 hasCollision/targetable/canAttack 이 모두 false 여야 합니다');
      }
    },
  },
);

const characterSchema = obj<CharacterDef>({
  id: nonEmptyText(),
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
  mascot: mascotSchema,
  hubLines: list(nonEmptyText()),
});

// ---------------------------------------------------------------------------
// 스키마: weapons
// ---------------------------------------------------------------------------

/** WeaponBase 공통 필드 (category/kind 는 변형별 리터럴로 검사) */
function weaponBaseShape() {
  return {
    id: nonEmptyText(),
    name: nonEmptyText(),
    rarity: oneOf<Rarity>(RARITIES),
    damage: nonNegative(),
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
  category: lit('melee'),
  kind: lit('sector', 'category "melee" 무기는 kind 가 "sector" 여야 합니다'),
  arcDeg: num({ gt: 0, max: 360 }),
  activeMs: positive(),
  maxContactsPerEnemyPerSwing: positiveInt(),
});

const rangedWeaponSchema = obj<RangedWeaponDef>(
  {
    ...weaponBaseShape(),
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

const chargeAttackSchema = obj<ChargeAttackDef>({
  kind: lit('charge'),
  damage: nonNegative(),
  speedPxS: positive(),
  durationMs: nonNegative(),
  hitRadiusPx: nonNegative(),
  maxHits: nonNegativeInt(),
  name: nonEmptyText(),
  telegraph: text(),
  erasable: bool(),
});

const projectileAttackSchema = obj<ProjectileAttackDef>({
  kind: oneOf<ProjectileAttackDef['kind']>(PROJECTILE_ATTACK_KINDS),
  damage: nonNegative(),
  speedPxS: positive(),
  rangePx: positive(),
  anglesDeg: list(anyNumber(), { min: 1 }),
  erasable: bool(),
  name: nonEmptyText(),
  telegraph: text(),
});

const groundAttackSchema = obj<GroundAttackDef>({
  kind: lit('ground'),
  damage: nonNegative(),
  radiusPx: nonNegative(),
  maxHits: nonNegativeInt(),
  name: nonEmptyText(),
  telegraph: text(),
  erasable: bool(),
});

const enemyAttackSchema = tagged<EnemyAttackDef, 'kind'>('kind', {
  charge: chargeAttackSchema,
  line: projectileAttackSchema,
  fan: projectileAttackSchema,
  ground: groundAttackSchema,
});

const enemySchema = obj<EnemyDef>(
  {
    id: nonEmptyText(),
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
    },
  },
);

const chargePhaseSchema = obj<ChargePatternPhase>({
  windupMs: nonNegative(),
  speedPxS: positive(),
  durationMs: nonNegative(),
  recoveryMs: nonNegative(),
});

const groundPhaseSchema = obj<GroundPatternPhase>({
  windupPerBlastMs: nonNegative(),
  radiusPx: nonNegative(),
  blasts: positiveInt(),
  recoveryMs: nonNegative(),
});

const radialPatternSchema = obj<RadialPatternDef>({
  id: nonEmptyText(),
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
  id: nonEmptyText(),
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
  erasable: bool(),
});

const groundPatternSchema = obj<GroundPatternDef>({
  id: nonEmptyText(),
  name: nonEmptyText(),
  kind: lit('ground'),
  lockAt: lit('eachWindupStart'),
  damage: nonNegative(),
  maxHitsPerBlast: nonNegativeInt(),
  gapAfterBlastMs: nonNegative(),
  phase1: groundPhaseSchema,
  phase2: groundPhaseSchema,
  telegraph: text(),
  vfxColor: hexColor(),
  erasable: bool(),
});

const bossPatternSchema = tagged<BossPatternDef, 'kind'>('kind', {
  radial: radialPatternSchema,
  charge: chargePatternSchema,
  ground: groundPatternSchema,
});

const bossSchema = obj<BossDef>(
  {
    id: nonEmptyText(),
    name: nonEmptyText(),
    appearance: text(),
    hp: positive(),
    radiusPx: positive(),
    spawnPx: px2(),
    baseMovePxS: nonNegative(),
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
    starterLocked: bool(),
    maxLootWeapons: nonNegativeInt(),
    manualSwitch: bool(),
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
    discardFloorItemsOnRoomExit: bool(),
    keepEquippedAcrossRooms: bool(),
    discardEquippedLootOnReturn: bool(),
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
    id: nonEmptyText(),
    name: nonEmptyText(),
    theme: text(),
    normalCountOptions: list(nonNegativeInt(), { min: 1 }),
    normalCountWeights: list(nonNegative(), { min: 1 }),
    treasureAfterNormal: nonNegativeInt(),
    routeSteps: list(routeStepSchema, {
      min: 1,
      refine: (steps, path, out) => {
        if (sumOf(steps.map((step) => step.weight)) <= 0) report(out, path, '가중치 합이 0보다 커야 합니다');
      },
    }),
    stepSelection: lit('independent'),
    returnAllowed: bool(),
    doorInteractRangePx: nonNegative(),
    spawnPx: px2(),
    bossRoomPlayerPx: px2(),
    normalEnemySlotsPx: list(px2(), { min: 1 }),
    slotOrder: lit('shuffleWithoutReplacement'),
    entryGraceMs: nonNegative(),
    lockExitUntilAllDead: bool(),
    normalRosters: list(list(nonEmptyText(), { min: 1 }), { min: 1 }),
    killAllForClear: bool(),
    zone: nonNegativeInt(),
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
    id: nonEmptyText(),
    name: nonEmptyText(),
    target: nonEmptyText(),
    mode: lit('add'),
    maxLevel: nonNegativeInt(),
    costs: list(nonNegative()),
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

/** when 조건: 허용 키는 characterId / outcome 뿐 (알 수 없는 키는 문제로 보고) */
const dialogueConditionSchema = obj<DialogueCondition>(
  { characterId: optional(nonEmptyText()), outcome: optional(outcomeSchema) },
  { exact: true },
);

const dialogueEntrySchema = obj<DialogueEntry>({
  id: nonEmptyText(),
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
});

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

function checkCharacterRefs(characters: readonly unknown[], weaponIds: ReadonlySet<string>, out: string[]): void {
  const mascotOwner = new Map<string, number>();
  characters.forEach((character, index) => {
    const base = indexPath('characters', index, character);
    const weaponId = stringFieldOf(character, 'startingWeaponId');
    if (weaponId !== null && !weaponIds.has(weaponId)) {
      report(out, `${base}.startingWeaponId`, `존재하지 않는 무기 id 입니다 (받은 값: ${quote(weaponId)})`);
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
  if (currencyId !== null) {
    if (!Object.hasOwn(saveDefault, currencyId)) {
      report(out, 'hub.economy.saveDefault', `통화 id ${quote(currencyId)} 키가 없습니다`);
    } else {
      const amount = saveDefault[currencyId];
      if (typeof amount === 'number' && !Number.isInteger(amount)) {
        report(out, `hub.economy.saveDefault.${currencyId}`, `통화 기본값은 정수여야 합니다 (받은 값: ${amount})`);
      }
    }
  }
  upgrades.forEach((upgrade, index) => {
    const id = stringFieldOf(upgrade, 'id');
    if (id === null) return;
    if (id === currencyId) {
      report(out, `${indexPath('upgrades', index, upgrade)}.id`, `통화 id 와 같은 업그레이드 id 는 쓸 수 없습니다 (받은 값: ${quote(id)})`);
      return;
    }
    if (!Object.hasOwn(saveDefault, id)) {
      report(out, 'hub.economy.saveDefault', `업그레이드 id ${quote(id)} 키가 없습니다`);
      return;
    }
    const level = saveDefault[id];
    const maxLevel = fieldOf(upgrade, 'maxLevel');
    if (typeof level === 'number' && typeof maxLevel === 'number' && (!Number.isInteger(level) || level > maxLevel)) {
      report(out, `hub.economy.saveDefault.${id}`, `0..maxLevel(${maxLevel}) 범위의 정수여야 합니다 (받은 값: ${level})`);
    }
  });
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

/** 데이터 좌표가 방(roomSizePx) 범위 안인지 확인 */
function checkPositions(root: unknown, out: string[]): void {
  const size = fieldOf(fieldOf(fieldOf(root, 'meta'), 'rules'), 'roomSizePx');
  if (!isList(size) || size.length !== 2) return;
  const [width, height] = size;
  if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0)) return;

  const checkPoint = (value: unknown, path: string): void => {
    if (!isList(value) || value.length !== 2) return;
    const [x, y] = value;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < 0 || x > width || y < 0 || y > height) {
      report(out, path, `방 범위(0..${width}, 0..${height}) 밖의 좌표입니다 (받은 값: [${x}, ${y}])`);
    }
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

function checkCrossReferences(root: unknown, out: string[]): void {
  if (!isRecord(root)) return;
  const characters = elementsOf(root.characters);
  const weapons = elementsOf(root.weapons);
  const enemies = elementsOf(root.enemies);
  const upgrades = elementsOf(root.upgrades);
  const characterIds = idSetOf(characters);
  const weaponIds = idSetOf(weapons);
  const enemyIds = idSetOf(enemies);

  checkCharacterRefs(characters, weaponIds, out);
  checkHubRefs(root.hub, characterIds, upgrades, out);
  checkDungeonRefs(root.dungeon, root.boss, enemyIds, weaponIds, out);
  checkBossRefs(root.boss, out);
  checkUpgradeTargets(root, upgrades, out);
  checkDialogueRefs(root.dialogues, characterIds, out);
  checkPositions(root, out);
}

/**
 * 게임 데이터 전체를 검사해 문제 목록을 반환한다 (빈 배열 = 정상).
 * 구조(필수 키/타입/리터럴/범위) + 교차 참조를 모두 검사하며, 어떤 입력에도 예외를 던지지 않는다.
 */
export function validateGameData(raw: unknown): string[] {
  const problems: string[] = [];
  try {
    gameDataSchema.check(raw, '', problems);
    checkCrossReferences(raw, problems);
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
