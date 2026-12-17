/**
 * 업그레이드 적용기 (hub.economy.shop · upgrades[]).
 *
 * - targetSyntax = 'dotPathWithArrayWildcard'
 *   'characters.*.stats.hp' 처럼 점(.)으로 경로를 잇는다. '*' 는 배열의 모든 원소(객체라면 모든 값)에 매칭되고,
 *   음이 아닌 정수 세그먼트('0', '12')는 배열 인덱스로 해석한다. 존재하지 않는 경로는 빈 결과다.
 * - applyAt = 'runStart', applyTo = 'freshRunCopy'
 *   런 시작 시 원본 데이터의 깊은 복사본에만 적용한다. 원본(DataManager.data, 동결됨)은 절대 바꾸지 않는다.
 * - mode = 'add'
 *   대상 숫자 값에 perLevel × level 을 더한다. 숫자가 아닌 대상은 건너뛰고 경고를 남긴다.
 * - applyBeforeRefill = true
 *   HP/방어막/MP 풀 회복은 시뮬레이션 생성자(RunSimulation)가 이 사본의 (업그레이드 적용 후) 최대치로 수행한다.
 *   따라서 이 모듈은 수치만 바꾸고 회복은 하지 않는다.
 */
import type { GameData, UpgradeDef } from '../types/gameData';

/** resolvePath 의 매칭 결과. parent[key] === value 이며, parent[key] 에 쓰면 원본 트리가 바뀐다 */
export interface PathMatch {
  parent: Record<string, unknown> | unknown[];
  key: string | number;
  value: unknown;
  /** 와일드카드가 실제 인덱스/키로 치환된 구체 경로 (예: 'characters.0.stats.hp') */
  path: string;
}

/** applyUpgrades 가 실제로 바꾼 값 1건 */
export interface AppliedUpgradeChange {
  upgradeId: string;
  path: string;
  before: number;
  after: number;
}

/** 경로 구분자 */
export const PATH_SEPARATOR = '.';
/** 배열 전 원소(객체면 전 값) 와일드카드 */
export const PATH_WILDCARD = '*';

/** 배열 인덱스로 인정하는 세그먼트 (선행 0 없는 음이 아닌 정수) */
const ARRAY_INDEX_PATTERN = /^(0|[1-9]\d*)$/;

function isArrayValue(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 점 경로를 해석해 매칭되는 모든 위치를 반환한다.
 * - 빈 경로, 빈 세그먼트('a..b')가 있는 경로, 존재하지 않는 경로 → []
 * - 객체 키는 자기 소유 속성만 따라간다(프로토타입 체인은 무시).
 */
export function resolvePath(root: unknown, path: string): PathMatch[] {
  if (typeof path !== 'string' || path.length === 0) return [];
  const segments = path.split(PATH_SEPARATOR);
  if (segments.some((segment) => segment.length === 0)) return [];
  const matches: PathMatch[] = [];
  walkPath(root, segments, 0, '', matches);
  return matches;
}

function walkPath(
  node: unknown,
  segments: readonly string[],
  depth: number,
  prefix: string,
  out: PathMatch[],
): void {
  const segment = segments[depth];
  if (segment === undefined) return;
  const isLast = depth === segments.length - 1;

  const visit = (parent: Record<string, unknown> | unknown[], key: string | number, value: unknown): void => {
    const childPath = prefix === '' ? String(key) : `${prefix}${PATH_SEPARATOR}${String(key)}`;
    if (isLast) {
      out.push({ parent, key, value, path: childPath });
    } else {
      walkPath(value, segments, depth + 1, childPath, out);
    }
  };

  if (isArrayValue(node)) {
    if (segment === PATH_WILDCARD) {
      for (let index = 0; index < node.length; index++) visit(node, index, node[index]);
    } else if (ARRAY_INDEX_PATTERN.test(segment)) {
      const index = Number(segment);
      if (index < node.length) visit(node, index, node[index]);
    }
    return;
  }

  if (isObjectRecord(node)) {
    if (segment === PATH_WILDCARD) {
      for (const key of Object.keys(node)) visit(node, key, node[key]);
    } else if (Object.hasOwn(node, segment)) {
      visit(node, segment, node[segment]);
    }
  }
}

/** 업그레이드 레벨을 0..maxLevel 정수로 클램프한다 (NaN/비숫자 → 0, 소수 → 내림) */
export function clampUpgradeLevel(upgrade: UpgradeDef, level: number): number {
  const maxLevel = Number.isFinite(upgrade.maxLevel) ? Math.max(0, Math.floor(upgrade.maxLevel)) : 0;
  if (typeof level !== 'number' || !Number.isFinite(level)) return 0;
  return Math.min(maxLevel, Math.max(0, Math.floor(level)));
}

/** 레벨 level 에서의 누적 효과량 (mode = add 기준: perLevel × 클램프된 레벨) — UI 효과 문구용 */
export function upgradeBonusAt(upgrade: UpgradeDef, level: number): number {
  return upgrade.perLevel * clampUpgradeLevel(upgrade, level);
}

/** mode 별 적용 함수. Record 키 완전성으로 UpgradeDef['mode'] 의 모든 값을 다루도록 컴파일 타임에 강제한다 */
const UPGRADE_MODE_APPLIERS: Readonly<Record<UpgradeDef['mode'], (value: number, perLevel: number, level: number) => number>> = {
  add: (value, perLevel, level) => value + perLevel * level,
};

/**
 * 레벨 기록에서 업그레이드 레벨을 읽는다. 기록이 없으면 저장 기본 레벨(shop.levelStart).
 * 값은 변환하지 않는다 — 숫자가 아닌 값은 clampUpgradeLevel 에서 0 으로 처리된다.
 */
function readLevel(levels: Readonly<Record<string, number>>, upgradeId: string, levelStart: number): number {
  return Object.hasOwn(levels, upgradeId) ? levels[upgradeId] : levelStart;
}

function writeMatch(match: PathMatch, value: number): void {
  const { parent, key } = match;
  if (Object.isFrozen(parent)) {
    throw new TypeError(
      `[UpgradeApplier] '${match.path}' 는 동결된 데이터입니다. 업그레이드는 런 사본(freshRunCopy)에만 적용할 수 있습니다.`,
    );
  }
  if (isArrayValue(parent)) {
    if (typeof key === 'number') parent[key] = value;
  } else if (typeof key === 'string') {
    parent[key] = value;
  }
}

/**
 * 런 사본에 업그레이드를 적용한다 (사본을 직접 변경).
 * - levels: 업그레이드 id → 레벨. 저장 economy 레코드를 그대로 넘겨도 된다(통화 등 다른 키는 무시).
 * - 각 레벨은 0..maxLevel 로 클램프되며, 0 레벨은 아무것도 바꾸지 않는다.
 * - 적용 도중 대상이 upgrades 자체를 가리켜도 결과가 순서에 휘둘리지 않도록 정의를 먼저 복사해 둔다.
 * @returns 실제로 바뀐 값 목록
 */
export function applyUpgrades(runCopy: GameData, levels: Record<string, number>): AppliedUpgradeChange[] {
  const levelStart = runCopy.hub.economy.shop.levelStart;
  const plans = runCopy.upgrades.map((upgrade) => ({
    id: upgrade.id,
    target: upgrade.target,
    mode: upgrade.mode,
    perLevel: upgrade.perLevel,
    level: clampUpgradeLevel(upgrade, readLevel(levels, upgrade.id, levelStart)),
  }));

  const changes: AppliedUpgradeChange[] = [];
  for (const plan of plans) {
    if (plan.level <= 0) continue;
    const apply = Object.hasOwn(UPGRADE_MODE_APPLIERS, plan.mode) ? UPGRADE_MODE_APPLIERS[plan.mode] : undefined;
    if (apply === undefined) {
      console.warn(`[UpgradeApplier] 업그레이드 '${plan.id}': 지원하지 않는 mode '${String(plan.mode)}' — 건너뜁니다.`);
      continue;
    }
    const matches = resolvePath(runCopy, plan.target);
    if (matches.length === 0) {
      console.warn(`[UpgradeApplier] 업그레이드 '${plan.id}': 경로 '${plan.target}' 가 어떤 값도 가리키지 않습니다 — 건너뜁니다.`);
      continue;
    }
    for (const match of matches) {
      const before = match.value;
      if (typeof before !== 'number' || !Number.isFinite(before)) {
        console.warn(`[UpgradeApplier] 업그레이드 '${plan.id}': '${match.path}' 는 숫자가 아니어서 건너뜁니다.`);
        continue;
      }
      const after = apply(before, plan.perLevel, plan.level);
      writeMatch(match, after);
      changes.push({ upgradeId: plan.id, path: match.path, before, after });
    }
  }
  return changes;
}

/**
 * 원본 데이터의 깊은 복사본(freshRunCopy)을 만들고 업그레이드를 적용해 반환한다.
 * 원본은 바뀌지 않으며, 반환값은 동결되지 않은 런 전용 사본이다.
 */
export function buildRunData(base: Readonly<GameData>, levels: Record<string, number>): GameData {
  const runCopy: GameData = structuredClone(base);
  applyUpgrades(runCopy, levels);
  return runCopy;
}
