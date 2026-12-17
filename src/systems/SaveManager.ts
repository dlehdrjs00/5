/**
 * 저장 관리자 — localStorage 기반 계정 공용(hub.economy.accountWide) 저장.
 *
 * 저장 형식 (SaveData, 버전 1):
 *   {
 *     version: 1,
 *     economy: { [통화 id / 업그레이드 id]: number },   // 키 집합 = hub.economy.saveDefault 의 키
 *     hub: { lastKeeperId, lastSelectedId, dialogueCursors, hubLineCursors }
 *   }
 *
 * - 저장소: 주입된 storage → 없으면 globalThis.localStorage → 없거나 접근 예외면 메모리 저장소.
 * - load: JSON 파싱 실패 / 버전 불일치 / 필드 누락 / 비정상 값(NaN·음수·비숫자)을 saveDefault·기본값으로 복구한다.
 *   (읽기 전용: 복구 결과는 다음 저장 때 기록된다. 복구 내역은 loadIssues 와 console.warn 으로 알린다.)
 * - economy 는 saveDefault 키 집합 기준으로 유지한다. 저장소에 남은 알 수 없는 키는 버린다.
 * - 모든 변경(setNumber/addNumber/updateEconomy/updateHub)은 즉시 저장한다.
 *   저장 실패(용량 초과·보안 정책 등) 시 console.warn 후 메모리 상태를 그대로 유지한다.
 * - data 는 동결된 스냅샷이다. 변경은 반드시 메서드로 한다 (직접 대입은 엄격 모드에서 TypeError).
 */

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface HubProgress {
  /** 직전 출격 때의 찻집 지킴이 (다음 기본 선택: nextDefault = previousKeeper) */
  lastKeeperId: string | null;
  /** 마지막으로 플레이어가 고른 캐릭터 */
  lastSelectedId: string | null;
  /** 대사 카테고리별 다음 탐색 시작 인덱스 (cycleMatching) */
  dialogueCursors: Record<string, number>;
  /** 캐릭터별 다음 허브 라인 인덱스 (cyclePerCharacter) */
  hubLineCursors: Record<string, number>;
}

export interface SaveData {
  version: 1;
  economy: Record<string, number>;
  hub: HubProgress;
}

export interface SaveManagerOptions {
  /** hub.economy.saveDefault — 통화 id 와 업그레이드 id 를 키로 하는 기본값 */
  saveDefault: Record<string, number>;
  /** 저장 키 (saveKeyFor(meta.id)) */
  storageKey: string;
  /** 생략(undefined) → globalThis.localStorage, null → 메모리 저장소 */
  storage?: StorageLike | null;
}

/** 실제로 사용 중인 저장소 종류 */
export type SaveStorageKind = 'injected' | 'localStorage' | 'memory';

/** 저장 형식 버전 */
export const SAVE_FORMAT_VERSION = 1;

/** meta.id 로부터 저장 키를 만든다 (예: 'sunshower_mvp' → 'sunshower_mvp.save.v1') */
export function saveKeyFor(metaId: string): string {
  return `${metaId}.save.v${SAVE_FORMAT_VERSION}`;
}

/** 프로세스 메모리에만 보관하는 저장소 (localStorage 를 쓸 수 없을 때의 대체 및 테스트용) */
export class MemoryStorage implements StorageLike {
  private readonly items = new Map<string, string>();

  getItem(k: string): string | null {
    return this.items.get(k) ?? null;
  }

  setItem(k: string, v: string): void {
    this.items.set(k, String(v));
  }

  removeItem(k: string): void {
    this.items.delete(k);
  }

  clear(): void {
    this.items.clear();
  }

  get size(): number {
    return this.items.size;
  }
}

// ---------------------------------------------------------------------------
// 내부 헬퍼
// ---------------------------------------------------------------------------

/** 저장소에서 읽은 키 중 객체 프로토타입을 오염시킬 수 있는 키 */
const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

interface LoadResult {
  data: SaveData;
  issues: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStorageLike(value: unknown): value is StorageLike {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Record<keyof StorageLike, unknown>>;
  return (
    typeof candidate.getItem === 'function' &&
    typeof candidate.setItem === 'function' &&
    typeof candidate.removeItem === 'function'
  );
}

/** economy 값으로 허용: 유한한 0 이상의 숫자 */
function isValidAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 커서로 허용: 0 이상의 안전한 정수 */
function isValidCursor(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function describe(value: unknown): string {
  if (value === undefined) return '없음';
  if (value === null) return 'null';
  if (Array.isArray(value)) return '배열';
  if (typeof value === 'object') return '객체';
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  return String(value);
}

function freezeSave(data: SaveData): SaveData {
  Object.freeze(data.economy);
  Object.freeze(data.hub.dialogueCursors);
  Object.freeze(data.hub.hubLineCursors);
  Object.freeze(data.hub);
  return Object.freeze(data);
}

function defaultHub(): HubProgress {
  return { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {} };
}

function createDefaultSave(defaults: Readonly<Record<string, number>>): SaveData {
  return freezeSave({ version: SAVE_FORMAT_VERSION, economy: { ...defaults }, hub: defaultHub() });
}

/** saveDefault 를 복사·검증한다 (데이터 검증을 통과한 값이 들어오므로 위반은 프로그래밍 오류) */
function copyDefaults(saveDefault: Record<string, number>): Record<string, number> {
  if (!isRecord(saveDefault)) throw new TypeError('[SaveManager] saveDefault 는 객체여야 합니다.');
  const copy: Record<string, number> = {};
  for (const key of Object.keys(saveDefault)) {
    if (UNSAFE_KEYS.has(key)) throw new RangeError(`[SaveManager] saveDefault 에 쓸 수 없는 키입니다: ${key}`);
    const value = saveDefault[key];
    if (!isValidAmount(value)) {
      throw new RangeError(`[SaveManager] saveDefault.${key} 는 0 이상의 유한한 숫자여야 합니다 (받은 값: ${describe(value)})`);
    }
    copy[key] = value;
  }
  return copy;
}

function resolveStorage(storage: StorageLike | null | undefined): { storage: StorageLike; kind: SaveStorageKind } {
  if (storage !== undefined && storage !== null) return { storage, kind: 'injected' };
  if (storage === null) return { storage: new MemoryStorage(), kind: 'memory' };
  try {
    // 일부 브라우저(쿠키 차단, 샌드박스 iframe)는 localStorage 접근 자체에서 SecurityError 를 던진다
    const candidate: unknown = (globalThis as unknown as Record<string, unknown>)['localStorage'];
    if (isStorageLike(candidate)) return { storage: candidate, kind: 'localStorage' };
  } catch {
    // 접근 예외 → 메모리 저장소로 대체
  }
  return { storage: new MemoryStorage(), kind: 'memory' };
}

function sanitizeEconomy(value: unknown, defaults: Readonly<Record<string, number>>, issues: string[]): Record<string, number> {
  const economy: Record<string, number> = {};
  if (!isRecord(value)) {
    issues.push(`economy: ${value === undefined ? '누락' : `비정상 값(${describe(value)})`} → 기본값으로 복구`);
    return { ...defaults };
  }
  for (const key of Object.keys(defaults)) {
    const fallback = defaults[key];
    if (!Object.hasOwn(value, key)) {
      economy[key] = fallback;
      issues.push(`economy.${key}: 누락 → 기본값 ${fallback}`);
      continue;
    }
    const stored = value[key];
    if (isValidAmount(stored)) {
      economy[key] = stored;
    } else {
      economy[key] = fallback;
      issues.push(`economy.${key}: 비정상 값(${describe(stored)}) → 기본값 ${fallback}`);
    }
  }
  return economy;
}

function sanitizeId(hub: Record<string, unknown>, key: 'lastKeeperId' | 'lastSelectedId', issues: string[]): string | null {
  if (!Object.hasOwn(hub, key)) {
    issues.push(`hub.${key}: 누락 → null`);
    return null;
  }
  const value = hub[key];
  if (value === null) return null;
  if (typeof value === 'string' && value !== '') return value;
  issues.push(`hub.${key}: 비정상 값(${describe(value)}) → null`);
  return null;
}

function sanitizeCursorMap(
  hub: Record<string, unknown>,
  key: 'dialogueCursors' | 'hubLineCursors',
  issues: string[],
): Record<string, number> {
  const cursors: Record<string, number> = {};
  if (!Object.hasOwn(hub, key)) {
    issues.push(`hub.${key}: 누락 → 빈 값`);
    return cursors;
  }
  const value = hub[key];
  if (!isRecord(value)) {
    issues.push(`hub.${key}: 비정상 값(${describe(value)}) → 빈 값`);
    return cursors;
  }
  for (const cursorKey of Object.keys(value)) {
    const cursor = value[cursorKey];
    if (UNSAFE_KEYS.has(cursorKey)) {
      issues.push(`hub.${key}.${cursorKey}: 쓸 수 없는 키 → 제거`);
    } else if (isValidCursor(cursor)) {
      cursors[cursorKey] = cursor;
    } else {
      issues.push(`hub.${key}.${cursorKey}: 비정상 값(${describe(cursor)}) → 제거`);
    }
  }
  return cursors;
}

function sanitizeHub(value: unknown, issues: string[]): HubProgress {
  if (!isRecord(value)) {
    issues.push(`hub: ${value === undefined ? '누락' : `비정상 값(${describe(value)})`} → 기본값으로 복구`);
    return defaultHub();
  }
  return {
    lastKeeperId: sanitizeId(value, 'lastKeeperId', issues),
    lastSelectedId: sanitizeId(value, 'lastSelectedId', issues),
    dialogueCursors: sanitizeCursorMap(value, 'dialogueCursors', issues),
    hubLineCursors: sanitizeCursorMap(value, 'hubLineCursors', issues),
  };
}

/** 파싱된 저장 데이터를 검증·복구한다 */
function sanitizeSave(parsed: unknown, defaults: Readonly<Record<string, number>>): LoadResult {
  if (!isRecord(parsed)) {
    return { data: createDefaultSave(defaults), issues: [`저장 데이터가 객체가 아닙니다(${describe(parsed)}) → 기본값으로 복구`] };
  }
  if (parsed.version !== SAVE_FORMAT_VERSION) {
    return {
      data: createDefaultSave(defaults),
      issues: [`저장 형식 버전 불일치 (받은 값: ${describe(parsed.version)}, 기대 값: ${SAVE_FORMAT_VERSION}) → 기본값으로 복구`],
    };
  }
  const issues: string[] = [];
  const economy = sanitizeEconomy(parsed.economy, defaults, issues);
  const hub = sanitizeHub(parsed.hub, issues);
  return { data: freezeSave({ version: SAVE_FORMAT_VERSION, economy, hub }), issues };
}

function checkIdArgument(name: string, value: string | null): string | null {
  if (value === null || (typeof value === 'string' && value !== '')) return value;
  throw new TypeError(`[SaveManager] hub.${name} 는 비어 있지 않은 문자열 또는 null 이어야 합니다 (받은 값: ${describe(value)})`);
}

function mergeCursors(
  base: Readonly<Record<string, number>>,
  patch: Readonly<Record<string, number>>,
  name: string,
): Record<string, number> {
  if (!isRecord(patch)) throw new TypeError(`[SaveManager] hub.${name} 는 객체여야 합니다.`);
  const merged: Record<string, number> = { ...base };
  for (const key of Object.keys(patch)) {
    if (UNSAFE_KEYS.has(key)) throw new RangeError(`[SaveManager] hub.${name} 에 쓸 수 없는 키입니다: ${key}`);
    const cursor = patch[key];
    if (!isValidCursor(cursor)) {
      throw new RangeError(`[SaveManager] hub.${name}.${key} 는 0 이상의 정수여야 합니다 (받은 값: ${describe(cursor)})`);
    }
    merged[key] = cursor;
  }
  return merged;
}

// ---------------------------------------------------------------------------
// SaveManager
// ---------------------------------------------------------------------------

export class SaveManager {
  readonly storageKey: string;
  /** 실제로 사용 중인 저장소 종류 ('memory' 면 새로고침 시 사라진다) */
  readonly storageKind: SaveStorageKind;

  private readonly storage: StorageLike;
  private readonly defaults: Readonly<Record<string, number>>;
  private snapshot: SaveData;
  private issues: readonly string[];

  constructor(opts: SaveManagerOptions) {
    if (typeof opts.storageKey !== 'string' || opts.storageKey === '') {
      throw new TypeError('[SaveManager] storageKey 가 비어 있습니다.');
    }
    this.storageKey = opts.storageKey;
    this.defaults = Object.freeze(copyDefaults(opts.saveDefault));
    const resolved = resolveStorage(opts.storage);
    this.storage = resolved.storage;
    this.storageKind = resolved.kind;

    const loaded = this.readFromStorage();
    this.snapshot = loaded.data;
    this.issues = Object.freeze(loaded.issues);
    this.warnIssues();
  }

  /** 현재 저장 상태 (동결된 스냅샷) */
  get data(): SaveData {
    return this.snapshot;
  }

  /** 마지막 load 에서 복구한 항목 설명 (없으면 빈 배열) */
  get loadIssues(): readonly string[] {
    return this.issues;
  }

  /** 기본값 (hub.economy.saveDefault 사본) */
  get saveDefault(): Readonly<Record<string, number>> {
    return this.defaults;
  }

  /** 저장소에서 다시 읽는다 (손상 시 기본값으로 복구) */
  load(): SaveData {
    const loaded = this.readFromStorage();
    this.snapshot = loaded.data;
    this.issues = Object.freeze(loaded.issues);
    this.warnIssues();
    return this.snapshot;
  }

  /** 현재 상태를 저장소에 기록한다. 실패하면 경고만 남기고 메모리 상태를 유지한다 */
  save(): void {
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.snapshot));
    } catch (error) {
      console.warn('[SaveManager] 저장에 실패했습니다. 진행 상황은 이번 세션의 메모리에만 유지됩니다.', error);
    }
  }

  /** 모든 진행 상황을 기본값으로 초기화하고 저장소의 기록을 지운다 */
  reset(): SaveData {
    this.snapshot = createDefaultSave(this.defaults);
    this.issues = Object.freeze([]);
    try {
      this.storage.removeItem(this.storageKey);
    } catch (error) {
      console.warn('[SaveManager] 저장 기록을 지우지 못했습니다. 메모리 상태만 초기화합니다.', error);
    }
    return this.snapshot;
  }

  /** economy 값. 저장에 없으면 saveDefault 값, 그것도 없으면 0 */
  getNumber(key: string): number {
    const economy = this.snapshot.economy;
    if (Object.hasOwn(economy, key)) return economy[key];
    if (Object.hasOwn(this.defaults, key)) return this.defaults[key];
    return 0;
  }

  /** economy 값을 설정하고 저장한다 (키는 saveDefault 에 있어야 하며 값은 0 이상의 유한한 숫자) */
  setNumber(key: string, v: number): void {
    this.updateEconomy({ [key]: v });
  }

  /** economy 값에 d 를 더하고 저장한 뒤 새 값을 반환한다 (결과가 음수면 RangeError) */
  addNumber(key: string, d: number): number {
    if (typeof d !== 'number' || !Number.isFinite(d)) {
      throw new RangeError(`[SaveManager] 더할 값은 유한한 숫자여야 합니다 (받은 값: ${describe(d)})`);
    }
    const next = this.getNumber(key) + d;
    this.setNumber(key, next);
    return next;
  }

  /** 여러 economy 값을 한 번에(원자적으로) 설정하고 1회 저장한다 */
  updateEconomy(patch: Readonly<Record<string, number>>): void {
    const keys = Object.keys(patch);
    for (const key of keys) {
      if (!Object.hasOwn(this.defaults, key)) {
        throw new RangeError(`[SaveManager] saveDefault 에 없는 economy 키입니다: ${key}`);
      }
      const value = patch[key];
      if (!isValidAmount(value)) {
        throw new RangeError(`[SaveManager] economy.${key} 는 0 이상의 유한한 숫자여야 합니다 (받은 값: ${describe(value)})`);
      }
    }
    if (keys.length === 0) return;
    this.commit({ ...this.snapshot, economy: { ...this.snapshot.economy, ...patch } });
  }

  /**
   * 허브 진행 상황을 갱신하고 저장한다.
   * - lastKeeperId / lastSelectedId: 값이 주어지면 교체 (undefined 는 변경 없음)
   * - dialogueCursors / hubLineCursors: 기존 레코드에 병합 (주어진 키만 덮어쓴다)
   */
  updateHub(patch: Partial<HubProgress>): void {
    const hub = this.snapshot.hub;
    const next: HubProgress = {
      lastKeeperId: patch.lastKeeperId === undefined ? hub.lastKeeperId : checkIdArgument('lastKeeperId', patch.lastKeeperId),
      lastSelectedId:
        patch.lastSelectedId === undefined ? hub.lastSelectedId : checkIdArgument('lastSelectedId', patch.lastSelectedId),
      dialogueCursors:
        patch.dialogueCursors === undefined
          ? { ...hub.dialogueCursors }
          : mergeCursors(hub.dialogueCursors, patch.dialogueCursors, 'dialogueCursors'),
      hubLineCursors:
        patch.hubLineCursors === undefined
          ? { ...hub.hubLineCursors }
          : mergeCursors(hub.hubLineCursors, patch.hubLineCursors, 'hubLineCursors'),
    };
    this.commit({ ...this.snapshot, hub: next });
  }

  private commit(next: SaveData): void {
    this.snapshot = freezeSave({
      version: SAVE_FORMAT_VERSION,
      economy: { ...next.economy },
      hub: {
        lastKeeperId: next.hub.lastKeeperId,
        lastSelectedId: next.hub.lastSelectedId,
        dialogueCursors: { ...next.hub.dialogueCursors },
        hubLineCursors: { ...next.hub.hubLineCursors },
      },
    });
    this.save();
  }

  private readFromStorage(): LoadResult {
    let text: string | null;
    try {
      text = this.storage.getItem(this.storageKey);
    } catch (error) {
      return { data: createDefaultSave(this.defaults), issues: [`저장소를 읽을 수 없습니다(${String(error)}) → 기본값으로 시작`] };
    }
    if (text === null) return { data: createDefaultSave(this.defaults), issues: [] };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { data: createDefaultSave(this.defaults), issues: ['저장 데이터 JSON 파싱 실패 → 기본값으로 복구'] };
    }
    return sanitizeSave(parsed, this.defaults);
  }

  private warnIssues(): void {
    if (this.issues.length === 0) return;
    console.warn(`[SaveManager] 저장 데이터를 복구했습니다 (${this.issues.length}건)\n - ${this.issues.join('\n - ')}`);
  }
}
