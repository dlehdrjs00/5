/**
 * 저장 관리자 — localStorage 기반 계정 공용(hub.economy.accountWide) 저장.
 *
 * 저장 형식 (SaveData, 버전 1):
 *   {
 *     version: 1,
 *     economy: { [통화 id / 업그레이드 id]: number },   // 키 집합 = hub.economy.saveDefault 의 키, 값 = 0 이상 안전 정수
 *     hub: { lastKeeperId, lastSelectedId, dialogueCursors, hubLineCursors, pendingReturn }
 *   }
 *   - hub.pendingReturn: 정산을 기다리는 런 결과(GameSession.RunResult 와 같은 형태) 또는 null.
 *     런이 끝나는 즉시 기록되므로 결과 화면에서 새로고침하거나 탭을 닫아도 다음 허브 입장에서 1회 정산된다.
 *     이 필드가 생기기 전의 저장(같은 버전 1)은 null 로 읽으며 복구 내역으로 세지 않는다.
 *     SaveManager 는 형태만 검사한다 (outcome·캐릭터 id 가 현재 데이터에서 유효한지는 GameSession 이 확인한다).
 *
 * - 저장소: 주입된 storage → 없으면 globalThis.localStorage → 없거나 접근 예외면 메모리 저장소(canPersist = false).
 * - 저장소 읽기(getItem)는 세 가지로 구별한다.
 *   · 원문(문자열): 해석해 스냅샷으로 쓴다 (아래 load 규칙).
 *   · 저장 없음(null): 정상적인 빈 저장이다. 기본값으로 시작하고 첫 변경 때 새 저장을 쓴다.
 *     (규격 밖 저장소가 돌려준 undefined 도 저장 없음으로 본다)
 *   · 읽기 실패(예외): 최신 원문을 확인하지 못한 상태다(lastReadFailed = true, canPersist = false).
 * - 원본 보호 — 최신 원문을 확인하지 못한 동안에는 자동 저장(transact 와 그 위의 모든 변경 메서드)이 저장소에 쓰거나 지우지 않는다.
 *   변경은 이번 세션의 메모리 스냅샷에만 적용해 플레이를 이어 가고(hasUnsavedChanges), 쓰기는 다음 읽기가 성공할 때까지 보류한다.
 *   생성 때 첫 읽기가 실패하면 임시 기본값으로 시작한다. 이 임시 기본값과 그 위의 변경은 원본이 아니므로 저장소에 쓰지 않는다.
 * - 읽기 복구(원본 우선) — 읽기가 다시 성공하면(쓰기 직전의 확인·'storage' 이벤트·flush) 원본을 먼저 확인한다.
 *   (load 는 다시 읽으라는 요청이라 예외다 — 원본이 같아도 늘 원본을 따르며 보류 변경을 버린다. 아래 load)
 *   · 원본이 기준 원문(이 세션이 마지막으로 읽었거나 쓴 원문)과 같으면, 보류한 변경은 바로 그 원본 위에 쌓은 것이므로 그 자리에서 이어 쓴다
 *     (변경이 있는 transact 면 원본 + 보류 변경 + 이번 변경을 setItem 1회로, 변경이 없는 확인·'storage' 이벤트·flush 면 보류 변경을 1회로).
 *   · 기준 원문을 모르는데(첫 읽기부터 실패) 원본이 '저장 없음'이면 같은 경우로 본다 — 임시 기본값은 빈 저장을 해석한 상태와 같아서
 *     덮을 원본도, 두 번 정산할 결과도 없다. 기준 원문을 '키 없음'으로 정하고 이어 쓴다.
 *     단, 기준 원문을 모르는 동안 다른 탭의 저장 변경('storage' 이벤트)을 받았으면 그 '저장 없음'은 다른 탭의 초기화일 수 있으므로
 *     이 예외를 쓰지 않고 아래처럼 원본(저장 없음)을 따른다 — 다른 탭의 초기화를 이 탭의 임시 진행으로 되돌리지 않는다.
 *   · 그 밖에 다르거나(다른 탭의 변경) 기준 원문을 모르면(첫 읽기부터 실패해 임시 기본값으로 시작한 세션) 원본을 다시 읽어 따르고,
 *     보류한 변경은 버린다(console.warn, discardCount). 이번 변경만 그 원본 위에 다시 계산해 쓴다.
 *   · 두 상태를 섞지 않으므로 임시 기본값이 원본을 덮지 않고, 정산 대기 결과(hub.pendingReturn)는 저장소에 기록되는 쪽에서 한 번만 정산된다.
 * - flush: 기록하지 못한 변경이 있을 때만 위 규칙으로 확인해 기록한다
 *   (페이지를 떠나기 직전 등 — main.ts 가 pagehide 와 문서가 숨겨질 때(visibilitychange)에 부른다).
 * - 사용자가 확인한 reset 은 자동 저장이 아니므로 읽기 실패 중에도 저장 기록을 지운다 (아래 reset).
 * - load: JSON 파싱 실패 / 버전 불일치 / 필드 누락 / 비정상 값을 saveDefault·기본값으로 복구한다.
 *   · economy 값(통화·업그레이드 레벨)은 0 이상 안전 정수만 유효하다: 소수는 내림, 안전 정수를 넘거나 음수·비숫자면 기본값.
 *   · 읽기 전용: 복구 결과는 다음 저장 때 기록된다. 복구 내역은 loadIssues 와 console.warn 으로 알린다.
 *   · 원문 전체를 버린 경우(JSON 파싱 실패·객체 아님·버전 불일치)에는 그 원문을 덮어쓰거나 지우기 직전에
 *     `${storageKey}.backup` 키에 한 번 복사한다(backupKey). 백업에 실패하면 원문을 덮어쓰지 않는다.
 * - economy 는 saveDefault 키 집합 기준으로 유지한다. 저장소에 남은 알 수 없는 키는 버린다.
 * - 모든 변경은 저장소 최신 원문 기준의 읽기-수정-쓰기다(transact): 쓰기 직전에 저장소 원문을 읽어 마지막으로 읽거나 쓴
 *   원문과 다르면(다른 탭의 변경) 먼저 다시 읽고 그 위에 변경을 적용한다. addNumber 같은 상대 변경과
 *   transact 레시피(강화 구매·귀환 정산)는 최신 값으로 계산되므로 여러 탭이 번갈아 써도 지갑이 되돌아가지 않는다.
 * - 다른 탭의 변경: 같은 storageKey 의 window 'storage' 이벤트를 받아 스냅샷을 다시 읽고 onExternalChange 구독자에게 알린다.
 *   브라우저는 이 이벤트를 다른 문서의 변경에만, 작업 큐로(비동기) 보낸다. 쓰거나 지우는 도중(transact·reset·이벤트 처리)에
 *   동기로 다시 들어온 이벤트는 무시하고 다음 확인에 맡긴다(동기로 알리는 저장소 대역에서만 생기는 재진입).
 * - 저장 실패(용량 초과·보안 정책 등) 시 console.warn 후 메모리 상태를 그대로 유지한다 (lastWriteFailed · canPersist 로 공개).
 *   기록하지 못한 변경은 다음 확인에서 원본이 기준 원문과 같으면 함께 기록하고, 다르면(다른 탭의 변경) 원본을 따르며 버린다.
 * - data 는 동결된 스냅샷이다. 변경은 반드시 메서드로 한다 (직접 대입은 엄격 모드에서 TypeError).
 */

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/**
 * 정산을 기다리는 런 결과 (GameSession.RunResult 와 같은 형태).
 * 수량 값은 0 이상 안전 정수. outcome·characterId·keeperId 의 데이터 유효성은 GameSession 이 확인한다.
 */
export interface SavedRunResult {
  outcome: string;
  characterId: string;
  keeperId: string | null;
  shardsEarned: number;
  roomsCleared: number;
  roomsTotal: number;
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
  /** 정산을 기다리는 런 결과 (없으면 null). 귀환 정산(returnOnce) 때 지갑 반영과 같은 쓰기로 비운다 */
  pendingReturn: SavedRunResult | null;
}

export interface SaveData {
  version: 1;
  economy: Record<string, number>;
  hub: HubProgress;
}

/** 한 번의 저장 쓰기로 적용할 변경 (transact 레시피가 돌려준다) */
export interface SaveChange {
  /** economy 값 교체 — 키는 saveDefault 에 있어야 하고 값은 0 이상 안전 정수 */
  economy?: Readonly<Record<string, number>>;
  /** 허브 진행 패치 — updateHub 와 같은 규칙 */
  hub?: Partial<HubProgress>;
}

/** transact 레시피의 반환값 */
export interface SaveTransaction<T> {
  /** transact 가 그대로 돌려줄 값 */
  value: T;
  /** 저장할 변경. 생략하거나 null 이면 아무것도 쓰지 않는다 */
  change?: SaveChange | null;
}

/** window 'storage' 이벤트(StorageEvent)에서 쓰는 필드 */
export interface StorageChangeEventLike {
  /** 바뀐 키 (null 이면 저장소 전체를 비웠다) */
  readonly key: string | null;
}

/** 'storage' 이벤트를 보내는 대상 (window 와 호환된다. 테스트에서는 가짜 대상을 주입한다) */
export interface StorageEventSource {
  addEventListener(type: 'storage', listener: (event: StorageChangeEventLike) => void): void;
  removeEventListener(type: 'storage', listener: (event: StorageChangeEventLike) => void): void;
}

export interface SaveManagerOptions {
  /** hub.economy.saveDefault — 통화 id 와 업그레이드 id 를 키로 하는 기본값 (0 이상 안전 정수) */
  saveDefault: Record<string, number>;
  /** 저장 키 (saveKeyFor(meta.id)) */
  storageKey: string;
  /** 생략(undefined) → globalThis.localStorage, null → 메모리 저장소 */
  storage?: StorageLike | null;
  /**
   * 다른 탭의 저장 변경을 알리는 'storage' 이벤트 대상.
   * 생략(undefined) → 저장소가 globalThis.localStorage 이고 window 가 있으면 window, 아니면 구독하지 않는다.
   * null → 구독하지 않는다.
   */
  storageEvents?: StorageEventSource | null;
}

/** 실제로 사용 중인 저장소 종류 */
export type SaveStorageKind = 'injected' | 'localStorage' | 'memory';

/** 저장 형식 버전 */
export const SAVE_FORMAT_VERSION = 1;

/** 복구할 수 없어 버린 저장 원문을 보관하는 키의 접미사 */
export const SAVE_BACKUP_SUFFIX = '.backup';

/**
 * 저장 레코드(economy · 대사 커서)의 키로 쓸 수 없는 이름 — 객체 프로토타입을 오염시킬 수 있는 키.
 * saveDefault 의 키(생성자)나 커서 쓰기의 키면 RangeError 이고, 저장소에서 읽은 커서 키면 그 항목을 지운다.
 * 부팅 검증(DataManager 의 id 규칙)이 이 집합을 그대로 가져다 통화·업그레이드·캐릭터 id 에서 먼저 거부하므로,
 * 검증을 통과한 데이터의 id 가 이 이름이어서 여기서 거부되는 일은 없다 — 이쪽의 거부는 2차 방어선이다.
 */
export const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

/** meta.id 로부터 저장 키를 만든다 (예: 'sunshower_mvp' → 'sunshower_mvp.save.v1') */
export function saveKeyFor(metaId: string): string {
  return `${metaId}.save.v${SAVE_FORMAT_VERSION}`;
}

/** 저장 키의 백업 키 (예: 'sunshower_mvp.save.v1' → 'sunshower_mvp.save.v1.backup') */
export function backupKeyFor(storageKey: string): string {
  return `${storageKey}${SAVE_BACKUP_SUFFIX}`;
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

/** 런 결과의 수량 필드 */
const RUN_RESULT_COUNT_KEYS = ['shardsEarned', 'roomsCleared', 'roomsTotal'] as const;
type RunResultCountKey = (typeof RUN_RESULT_COUNT_KEYS)[number];

interface LoadResult {
  data: SaveData;
  issues: string[];
  /** 원문 전체를 버리고 기본값으로 시작했는가 (JSON 파싱 실패·객체 아님·버전 불일치) — 덮어쓰기 전에 원문을 백업한다 */
  discarded: boolean;
}

/** 저장소 읽기 결과 (getItem 예외는 ok: false — 정상적인 빈 저장 null 과 구별한다) */
type RawRead = { ok: true; text: string | null } | { ok: false; error: unknown };

/** 쓰기 직전·'storage' 이벤트 때 저장소 최신 원문을 확인한 결과 */
interface SyncResult {
  /** 이번 읽기가 성공해 최신 원문을 확인했는가 (false 면 저장소에 쓰지 않는다) */
  confirmed: boolean;
  /** 원본을 따라 스냅샷을 다시 읽었는가 (구독자에게 외부 변경으로 알린다) */
  reloaded: boolean;
}

/** 저장에서 읽은 수량 값의 해석 */
type StoredAmount =
  | { kind: 'ok'; value: number }
  | { kind: 'floored'; value: number }
  | { kind: 'outOfRange' }
  | { kind: 'invalid' };

/** 외부 변경 구독 항목 (같은 함수를 여러 번 등록해도 해제 함수가 서로 독립이도록 감싼다) */
interface ExternalChangeEntry {
  readonly listener: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 이미 타입이 정해진 인자가 실제로 객체인지 런타임에 확인한다 (타입은 좁히지 않는다) */
function isObjectArgument(value: unknown): boolean {
  return isRecord(value);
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

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/** 0 이상의 안전한 정수 (economy 값·커서·런 결과 수량 공통 규칙) */
function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 저장에서 읽은 수량 값을 해석한다: 0 이상 안전 정수만 유효, 소수는 내림, 안전 정수를 넘으면 범위 밖 */
function readStoredAmount(value: unknown): StoredAmount {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) return { kind: 'invalid' };
  if (value > Number.MAX_SAFE_INTEGER) return { kind: 'outOfRange' };
  if (Number.isInteger(value)) return { kind: 'ok', value };
  return { kind: 'floored', value: Math.floor(value) };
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
  if (data.hub.pendingReturn !== null) Object.freeze(data.hub.pendingReturn);
  Object.freeze(data.hub);
  return Object.freeze(data);
}

/**
 * 두 스냅샷의 내용이 같은가 (저장 원문으로 비교한다 — applyChange 는 기존 키 순서를 그대로 두므로 같은 내용이면 같은 원문이다.
 * 순서만 다른 같은 내용을 다르다고 볼 수는 있지만, 그 경우에도 '기록하지 못한 변경'을 보수적으로 남길 뿐이다)
 */
function sameSave(a: SaveData, b: SaveData): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function defaultHub(): HubProgress {
  return { lastKeeperId: null, lastSelectedId: null, dialogueCursors: {}, hubLineCursors: {}, pendingReturn: null };
}

function createDefaultSave(defaults: Readonly<Record<string, number>>): SaveData {
  return freezeSave({ version: SAVE_FORMAT_VERSION, economy: { ...defaults }, hub: defaultHub() });
}

function copyRunResult(value: Readonly<SavedRunResult> | null): SavedRunResult | null {
  return value === null ? null : { ...value };
}

/** economy 값. 스냅샷에 없으면 saveDefault 값, 그것도 없으면 0 */
function amountOf(
  economy: Readonly<Record<string, number>>,
  defaults: Readonly<Record<string, number>>,
  key: string,
): number {
  if (Object.hasOwn(economy, key)) return economy[key];
  if (Object.hasOwn(defaults, key)) return defaults[key];
  return 0;
}

/** saveDefault 를 복사·검증한다 (데이터 검증을 통과한 값이 들어오므로 위반은 프로그래밍 오류) */
function copyDefaults(saveDefault: Record<string, number>): Record<string, number> {
  if (!isRecord(saveDefault)) throw new TypeError('[SaveManager] saveDefault 는 객체여야 합니다.');
  const copy: Record<string, number> = {};
  for (const key of Object.keys(saveDefault)) {
    if (UNSAFE_KEYS.has(key)) throw new RangeError(`[SaveManager] saveDefault 에 쓸 수 없는 키입니다: ${key}`);
    const value = saveDefault[key];
    if (!isNonNegativeSafeInteger(value)) {
      throw new RangeError(`[SaveManager] saveDefault.${key} 는 0 이상의 안전 정수여야 합니다 (받은 값: ${describe(value)})`);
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

function resolveEventSource(
  option: StorageEventSource | null | undefined,
  kind: SaveStorageKind,
): StorageEventSource | null {
  if (option !== undefined) return option;
  // 다른 탭의 변경 알림(window 'storage' 이벤트)은 브라우저의 localStorage 에 대해서만 온다
  if (kind !== 'localStorage' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return null;
  return window;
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
    const amount = readStoredAmount(stored);
    switch (amount.kind) {
      case 'ok':
        economy[key] = amount.value;
        break;
      case 'floored':
        economy[key] = amount.value;
        issues.push(`economy.${key}: 소수 값(${describe(stored)}) → 내림 ${amount.value}`);
        break;
      case 'outOfRange':
        economy[key] = fallback;
        issues.push(`economy.${key}: 안전 정수 범위를 넘는 값(${describe(stored)}) → 기본값 ${fallback}`);
        break;
      case 'invalid':
        economy[key] = fallback;
        issues.push(`economy.${key}: 비정상 값(${describe(stored)}) → 기본값 ${fallback}`);
        break;
      default: {
        const unknownKind: never = amount;
        throw new Error(`[SaveManager] 알 수 없는 수량 해석: ${String(unknownKind)}`);
      }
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
  if (isNonEmptyString(value)) return value;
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
    } else if (isNonNegativeSafeInteger(cursor)) {
      cursors[cursorKey] = cursor;
    } else {
      issues.push(`hub.${key}.${cursorKey}: 비정상 값(${describe(cursor)}) → 제거`);
    }
  }
  return cursors;
}

/** 정산 대기 결과의 형태를 검사한다. 하나라도 틀리면 결과 전체를 버린다(null) */
function sanitizePendingReturn(hub: Record<string, unknown>, issues: string[]): SavedRunResult | null {
  // 이 필드가 생기기 전의 저장(같은 버전 1)에는 없다 — 정산 대기 없음으로 읽고 복구 내역으로 세지 않는다
  if (!Object.hasOwn(hub, 'pendingReturn')) return null;
  const value = hub.pendingReturn;
  if (value === null) return null;
  const discard = (field: string, received: unknown): null => {
    issues.push(`hub.pendingReturn${field}: 비정상 값(${describe(received)}) → 정산 대기 결과를 버림(null)`);
    return null;
  };
  if (!isRecord(value)) return discard('', value);
  const { outcome, characterId, keeperId } = value;
  if (!isNonEmptyString(outcome)) return discard('.outcome', outcome);
  if (!isNonEmptyString(characterId)) return discard('.characterId', characterId);
  if (keeperId !== null && !isNonEmptyString(keeperId)) return discard('.keeperId', keeperId);
  const counts: Record<RunResultCountKey, number> = { shardsEarned: 0, roomsCleared: 0, roomsTotal: 0 };
  for (const key of RUN_RESULT_COUNT_KEYS) {
    const stored = value[key];
    const amount = readStoredAmount(stored);
    if (amount.kind === 'invalid' || amount.kind === 'outOfRange') return discard(`.${key}`, stored);
    if (amount.kind === 'floored') issues.push(`hub.pendingReturn.${key}: 소수 값(${describe(stored)}) → 내림 ${amount.value}`);
    counts[key] = amount.value;
  }
  return { outcome, characterId, keeperId, ...counts };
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
    pendingReturn: sanitizePendingReturn(value, issues),
  };
}

/** 파싱된 저장 데이터를 검증·복구한다 */
function sanitizeSave(parsed: unknown, defaults: Readonly<Record<string, number>>): LoadResult {
  if (!isRecord(parsed)) {
    return {
      data: createDefaultSave(defaults),
      issues: [`저장 데이터가 객체가 아닙니다(${describe(parsed)}) → 기본값으로 복구`],
      discarded: true,
    };
  }
  if (parsed.version !== SAVE_FORMAT_VERSION) {
    return {
      data: createDefaultSave(defaults),
      issues: [`저장 형식 버전 불일치 (받은 값: ${describe(parsed.version)}, 기대 값: ${SAVE_FORMAT_VERSION}) → 기본값으로 복구`],
      discarded: true,
    };
  }
  const issues: string[] = [];
  const economy = sanitizeEconomy(parsed.economy, defaults, issues);
  const hub = sanitizeHub(parsed.hub, issues);
  return { data: freezeSave({ version: SAVE_FORMAT_VERSION, economy, hub }), issues, discarded: false };
}

/** 저장소 원문을 해석한다 (키 없음 → 기본값) */
function parseSave(text: string | null, defaults: Readonly<Record<string, number>>): LoadResult {
  if (text === null) return { data: createDefaultSave(defaults), issues: [], discarded: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { data: createDefaultSave(defaults), issues: ['저장 데이터 JSON 파싱 실패 → 기본값으로 복구'], discarded: true };
  }
  return sanitizeSave(parsed, defaults);
}

function checkIdArgument(name: string, value: string | null): string | null {
  if (value === null || isNonEmptyString(value)) return value;
  throw new TypeError(`[SaveManager] hub.${name} 는 비어 있지 않은 문자열 또는 null 이어야 합니다 (받은 값: ${describe(value)})`);
}

function checkAmountArgument(key: string, value: unknown): number {
  if (isNonNegativeSafeInteger(value)) return value;
  throw new RangeError(`[SaveManager] economy.${key} 는 0 이상의 안전 정수여야 합니다 (받은 값: ${describe(value)})`);
}

/** 정산 대기 결과 인자를 검사해 사본을 만든다 (null 은 비우기) */
function checkRunResultArgument(value: unknown): SavedRunResult | null {
  if (value === null) return null;
  if (!isRecord(value)) {
    throw new TypeError(`[SaveManager] hub.pendingReturn 은 런 결과 객체 또는 null 이어야 합니다 (받은 값: ${describe(value)})`);
  }
  const { outcome, characterId, keeperId } = value;
  if (!isNonEmptyString(outcome)) {
    throw new TypeError(`[SaveManager] hub.pendingReturn.outcome 은 비어 있지 않은 문자열이어야 합니다 (받은 값: ${describe(outcome)})`);
  }
  if (!isNonEmptyString(characterId)) {
    throw new TypeError(
      `[SaveManager] hub.pendingReturn.characterId 는 비어 있지 않은 문자열이어야 합니다 (받은 값: ${describe(characterId)})`,
    );
  }
  if (keeperId !== null && !isNonEmptyString(keeperId)) {
    throw new TypeError(
      `[SaveManager] hub.pendingReturn.keeperId 는 비어 있지 않은 문자열 또는 null 이어야 합니다 (받은 값: ${describe(keeperId)})`,
    );
  }
  const counts: Record<RunResultCountKey, number> = { shardsEarned: 0, roomsCleared: 0, roomsTotal: 0 };
  for (const key of RUN_RESULT_COUNT_KEYS) {
    const count = value[key];
    if (!isNonNegativeSafeInteger(count)) {
      throw new RangeError(`[SaveManager] hub.pendingReturn.${key} 는 0 이상의 안전 정수여야 합니다 (받은 값: ${describe(count)})`);
    }
    counts[key] = count;
  }
  return { outcome, characterId, keeperId, ...counts };
}

function mergeCursors(
  base: Readonly<Record<string, number>>,
  patch: Readonly<Record<string, number>>,
  name: string,
): Record<string, number> {
  if (!isObjectArgument(patch)) throw new TypeError(`[SaveManager] hub.${name} 는 객체여야 합니다.`);
  const merged: Record<string, number> = { ...base };
  for (const key of Object.keys(patch)) {
    if (UNSAFE_KEYS.has(key)) throw new RangeError(`[SaveManager] hub.${name} 에 쓸 수 없는 키입니다: ${key}`);
    const cursor = patch[key];
    if (!isNonNegativeSafeInteger(cursor)) {
      throw new RangeError(`[SaveManager] hub.${name}.${key} 는 0 이상의 정수여야 합니다 (받은 값: ${describe(cursor)})`);
    }
    merged[key] = cursor;
  }
  return merged;
}

/** economy 패치를 검증해 base 에 적용한 새 economy (하나라도 틀리면 예외 — 아무것도 바뀌지 않는다) */
function applyEconomyPatch(
  base: Readonly<Record<string, number>>,
  patch: Readonly<Record<string, number>>,
  defaults: Readonly<Record<string, number>>,
): Record<string, number> {
  if (!isObjectArgument(patch)) throw new TypeError('[SaveManager] economy 패치는 객체여야 합니다.');
  const next: Record<string, number> = { ...base };
  for (const key of Object.keys(patch)) {
    if (!Object.hasOwn(defaults, key)) throw new RangeError(`[SaveManager] saveDefault 에 없는 economy 키입니다: ${key}`);
    next[key] = checkAmountArgument(key, patch[key]);
  }
  return next;
}

/**
 * 허브 패치를 검증해 base 에 적용한 새 허브 진행 상황 (하나라도 틀리면 예외 — 아무것도 바뀌지 않는다).
 * - lastKeeperId / lastSelectedId / pendingReturn: 값이 주어지면 교체 (undefined 는 변경 없음, null 은 비우기)
 * - dialogueCursors / hubLineCursors: 기존 레코드에 병합 (주어진 키만 덮어쓴다)
 */
function applyHubPatch(base: Readonly<HubProgress>, patch: Partial<HubProgress>): HubProgress {
  if (!isObjectArgument(patch)) throw new TypeError('[SaveManager] 허브 패치는 객체여야 합니다.');
  return {
    lastKeeperId: patch.lastKeeperId === undefined ? base.lastKeeperId : checkIdArgument('lastKeeperId', patch.lastKeeperId),
    lastSelectedId:
      patch.lastSelectedId === undefined ? base.lastSelectedId : checkIdArgument('lastSelectedId', patch.lastSelectedId),
    dialogueCursors:
      patch.dialogueCursors === undefined
        ? { ...base.dialogueCursors }
        : mergeCursors(base.dialogueCursors, patch.dialogueCursors, 'dialogueCursors'),
    hubLineCursors:
      patch.hubLineCursors === undefined
        ? { ...base.hubLineCursors }
        : mergeCursors(base.hubLineCursors, patch.hubLineCursors, 'hubLineCursors'),
    pendingReturn:
      patch.pendingReturn === undefined ? copyRunResult(base.pendingReturn) : checkRunResultArgument(patch.pendingReturn),
  };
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
  /**
   * 기준 원문 — 스냅샷이 바탕으로 삼은 저장소 원문 (마지막으로 읽었거나 이 세션이 쓰거나 지운 결과).
   * null: 키 없음(정상적인 빈 저장), undefined: 첫 읽기가 실패해 아직 모름 → 다음 읽기가 성공하면 원본을 따른다.
   */
  private lastRaw: string | null | undefined = undefined;
  /** 통째로 버린 원문 — 덮어쓰거나 지우기 전에 백업해야 한다 (없으면 null) */
  private discardedRaw: string | null = null;
  /** 이번 세션에 손상 원본을 백업한 키 */
  private backedUpKey: string | null = null;
  private writeFailed = false;
  /** 가장 최근의 저장소 읽기가 실패했는가 — 최신 원문을 확인하지 못한 동안 자동 저장은 원본을 쓰거나 지우지 않는다 */
  private readFailed = false;
  /** 스냅샷에 저장소에 아직 기록하지 못한 변경이 있는가 (읽기 실패로 보류했거나 쓰기·지우기가 실패했다) */
  private unsaved = false;
  /**
   * 기준 원문을 모르는 동안(첫 읽기 실패) 다른 탭의 저장 변경('storage' 이벤트)을 받았는가.
   * 받았으면 원본의 '저장 없음'이 다른 탭의 초기화일 수 있어, 임시 진행을 이어 쓰지 않고 원본을 따른다.
   */
  private foreignChangeSeen = false;
  /** 원본을 따르며 기록하지 못한 변경을 버린 횟수 (discardCount) */
  private discards = 0;
  /** transact 레시피 실행 중이거나 저장소를 쓰거나 지우는 중 (재진입 금지 — 이벤트 처리기는 이때 들어온 이벤트를 무시한다) */
  private transacting = false;
  private eventSource: StorageEventSource | null;
  private readonly externalListeners = new Set<ExternalChangeEntry>();

  constructor(opts: SaveManagerOptions) {
    if (typeof opts.storageKey !== 'string' || opts.storageKey === '') {
      throw new TypeError('[SaveManager] storageKey 가 비어 있습니다.');
    }
    this.storageKey = opts.storageKey;
    this.defaults = Object.freeze(copyDefaults(opts.saveDefault));
    const resolved = resolveStorage(opts.storage);
    this.storage = resolved.storage;
    this.storageKind = resolved.kind;

    this.snapshot = createDefaultSave(this.defaults);
    this.issues = Object.freeze([]);
    const read = this.readRaw();
    if (read.ok) {
      this.replaceFromStorage(read.text, 'init');
      this.warnIssues();
    } else {
      // 원본을 모른다 — 임시 기본값으로 시작한다(기준 원문 undefined). 이 상태로는 저장소에 쓰지 않는다
      this.noteReadFailure(read.error);
    }

    this.eventSource = resolveEventSource(opts.storageEvents, this.storageKind);
    this.eventSource?.addEventListener('storage', this.handleStorageEvent);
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

  /**
   * 지금의 진행이 새로고침 뒤에도 남는가. 다음 가운데 하나라도 해당하면 false:
   * 메모리 저장소로 대체했다 · 가장 최근의 읽기가 실패했다(원본을 확인하지 못해 쓰기를 보류) ·
   * 마지막 쓰기·지우기가 실패했다 · 저장소에 아직 기록하지 못한 변경이 있다.
   */
  get canPersist(): boolean {
    return this.storageKind !== 'memory' && !this.readFailed && !this.writeFailed && !this.unsaved;
  }

  /** 마지막 저장 쓰기(또는 지우기)가 실패했는가. 다음 쓰기가 성공하면 false 로 돌아온다 */
  get lastWriteFailed(): boolean {
    return this.writeFailed;
  }

  /**
   * 가장 최근의 저장소 읽기(getItem)가 예외로 실패했는가 — 최신 원문을 확인하지 못해 자동 저장을 보류하고 있다.
   * 다음 읽기가 성공하면 false 로 돌아온다. (정상적인 빈 저장 null 은 실패가 아니다)
   */
  get lastReadFailed(): boolean {
    return this.readFailed;
  }

  /** 스냅샷에 저장소에 아직 기록하지 못한 변경이 있는가 (읽기 실패로 보류했거나 쓰기·지우기가 실패했다) */
  get hasUnsavedChanges(): boolean {
    return this.unsaved;
  }

  /**
   * 이 관리자가 원본을 따르며(다른 탭의 변경·기준 원문을 모름·load) 기록하지 못한 변경을 버린 횟수.
   * 버릴 때마다 1씩 늘고 줄지 않는다 — 어떤 시점 뒤에 보류한 진행이 버려졌는지 비교하는 데 쓴다 (결과 화면 저장 경고).
   */
  get discardCount(): number {
    return this.discards;
  }

  /** 이번 세션에 복구할 수 없는 저장 원본을 백업한 키 (없으면 null) */
  get backupKey(): string | null {
    return this.backedUpKey;
  }

  /**
   * 저장소에서 다시 읽는다 (손상 시 기본값으로 복구). 원본을 따르므로 기록하지 못한 변경은 버린다.
   * 읽기가 실패하면 지금 스냅샷을 그대로 두고(확인한 진행을 임시 기본값으로 바꾸지 않는다) lastReadFailed 만 표시한다.
   */
  load(): SaveData {
    this.assertNotTransacting();
    const read = this.readRaw();
    if (!read.ok) {
      this.noteReadFailure(read.error);
      return this.snapshot;
    }
    this.noteReadSuccess();
    this.replaceFromStorage(read.text, 'load');
    this.warnIssues();
    return this.snapshot;
  }

  /**
   * 현재 상태를 저장소에 기록한다. 다른 탭이 저장을 바꿨으면 먼저 그 상태를 다시 읽어 기록한다(덮어쓰지 않는다).
   * 실패하면 경고만 남기고 메모리 상태를 유지한다 (lastWriteFailed). 읽기가 실패하면 쓰지 않는다 (lastReadFailed).
   */
  save(): void {
    this.transact(() => ({ value: undefined, change: {} }));
  }

  /**
   * 저장소에 아직 기록하지 못한 변경(hasUnsavedChanges)이 있으면, 최신 원문을 확인해 기록할 수 있을 때 기록한다
   * (페이지를 떠나기 직전 등 — main.ts 가 pagehide·숨김 전환에서 부른다).
   * 규칙은 transact 와 같다: 읽기가 실패하면 아무것도 쓰지 않고, 원본이 기준 원문과 같으면 이어 쓰고, 다르면 원본을 따르며 보류 변경을 버린다.
   * 기록할 것이 없거나 저장 작업 도중(transact 레시피·'storage' 이벤트 처리·reset — 재진입 구간)이면 저장소를 읽지도 않는다.
   */
  flush(): void {
    if (!this.unsaved || this.transacting) return;
    this.transact(() => ({ value: undefined }));
  }

  /**
   * 모든 진행 상황을 기본값으로 초기화하고 저장소의 기록을 지운다 (손상 원본이 남아 있으면 먼저 백업한다).
   * 사용자가 확인한 요청이므로 자동 저장과 달리 읽기 실패 중에도 지운다. 지우기에 성공하면 기준 원문은 '키 없음'이 된다.
   */
  reset(): SaveData {
    this.assertNotTransacting();
    // 지우는 동안 동기로 다시 들어온 'storage' 이벤트는 무시하고 다음 확인에 맡긴다 (스냅샷과 기준 원문이 어긋나지 않게)
    this.transacting = true;
    try {
      // 사용자가 요청한 초기화이므로 백업에 실패해도 초기화는 진행한다
      this.backupDiscardedOriginal();
      this.discardedRaw = null;
      this.snapshot = createDefaultSave(this.defaults);
      this.issues = Object.freeze([]);
      try {
        this.storage.removeItem(this.storageKey);
      } catch (error) {
        this.writeFailed = true;
        this.unsaved = true;
        console.warn('[SaveManager] 저장 기록을 지우지 못했습니다. 메모리 상태만 초기화합니다.', error);
        return this.snapshot;
      }
      this.lastRaw = null;
      this.writeFailed = false;
      this.unsaved = false;
      return this.snapshot;
    } finally {
      this.transacting = false;
    }
  }

  /** economy 값. 저장에 없으면 saveDefault 값, 그것도 없으면 0 */
  getNumber(key: string): number {
    return amountOf(this.snapshot.economy, this.defaults, key);
  }

  /**
   * economy 값을 설정하고 저장한다 (키는 saveDefault 에 있어야 하며 값은 0 이상의 안전 정수).
   * 절대값 설정이다 — data·getNumber 로 읽은 스냅샷에서 계산한 값을 넘기지 않는다(읽기 실패 중의 스냅샷은 임시일 수 있어,
   * 복구 순간 그 값이 원본 위에 기록된다). 현재 값 기준 계산은 addNumber·transact 레시피 안에서 한다.
   */
  setNumber(key: string, v: number): void {
    this.updateEconomy({ [key]: v });
  }

  /**
   * 저장소 최신 값에 d(안전 정수, 음수 가능)를 더해 저장하고 새 값을 반환한다.
   * 결과가 음수이거나 안전 정수를 넘으면 RangeError (아무것도 바뀌지 않는다).
   */
  addNumber(key: string, d: number): number {
    if (typeof d !== 'number' || !Number.isSafeInteger(d)) {
      throw new RangeError(`[SaveManager] 더할 값은 안전 정수여야 합니다 (받은 값: ${describe(d)})`);
    }
    if (!Object.hasOwn(this.defaults, key)) {
      throw new RangeError(`[SaveManager] saveDefault 에 없는 economy 키입니다: ${key}`);
    }
    return this.transact((current) => {
      const next = amountOf(current.economy, this.defaults, key) + d;
      return { value: next, change: { economy: { [key]: next } } };
    });
  }

  /**
   * 여러 economy 값을 한 번에(원자적으로) 설정하고 1회 저장한다 (값은 0 이상의 안전 정수).
   * 절대값 설정이므로 최신 값 기준 계산(구매·정산)이 필요하면 transact 를 쓴다 — 스냅샷에서 미리 계산한 값을 넘기지 않는다
   * (setNumber 와 같은 이유: 읽기 실패 중의 임시 스냅샷에서 계산한 값이 복구 순간 원본 위에 기록된다).
   */
  updateEconomy(patch: Readonly<Record<string, number>>): void {
    if (!isObjectArgument(patch)) throw new TypeError('[SaveManager] economy 패치는 객체여야 합니다.');
    // 키·값 검증은 쓰기 전에 한 번에 한다 (하나라도 틀리면 아무것도 바꾸지 않는다)
    applyEconomyPatch(this.snapshot.economy, patch, this.defaults);
    if (Object.keys(patch).length === 0) return;
    this.transact(() => ({ value: undefined, change: { economy: patch } }));
  }

  /**
   * 허브 진행 상황을 갱신하고 저장한다.
   * - lastKeeperId / lastSelectedId / pendingReturn: 값이 주어지면 교체 (undefined 는 변경 없음)
   * - dialogueCursors / hubLineCursors: 저장소 최신 레코드에 병합 (주어진 키만 덮어쓴다)
   * 주어진 값을 그대로 쓰는 절대값 갱신이다 — 스냅샷(data)에서 계산한 커서·결과를 넘기지 말고 transact 레시피 안에서 계산한다
   * (읽기 실패 중의 임시 스냅샷에서 계산한 값이 복구 순간 원본 위에 기록되지 않도록. 사용자 입력 id 처럼 스냅샷과 무관한 값은 괜찮다).
   */
  updateHub(patch: Partial<HubProgress>): void {
    this.transact(() => ({ value: undefined, change: { hub: patch } }));
  }

  /**
   * 저장소 최신 원문 기준의 읽기-수정-쓰기 (한 번의 저장 쓰기).
   * 먼저 저장소 원문을 확인한다: 기준 원문(마지막으로 읽거나 쓴 원문)과 다르면(다른 탭의 변경, 읽기 복구) 원본을 다시 읽는다.
   * 그 최신 스냅샷으로 recipe 를 부르고, recipe 가 돌려준 change 를 검증해 한 번에 저장한 뒤 value 를 그대로 돌려준다.
   * - change 가 없으면 이번 변경은 쓰지 않는다. 단, 원본이 기준 원문과 같음을 확인했고 기록하지 못한 변경(보류·쓰기 실패)이
   *   남아 있으면 그 변경을 이어 쓴다.
   * - 이번 읽기가 실패했으면 change 를 메모리 스냅샷에만 적용하고 저장소에는 쓰지 않는다 (보류 — 원본 보호).
   *   실제로 바뀐 것이 없는 change(예: save() 의 빈 change)는 기록하지 못한 변경으로 치지 않는다.
   * - recipe 나 검증이 예외를 던지면 이번 change 는 적용되지 않는다. 그 전에 한 원본 확인(다시 읽기·보류 변경 버림·읽기 실패 표시)은
   *   그대로 남고, 원본이 기준 원문과 같음을 확인했으면 기록하지 못한 변경은 예외를 다시 던지기 전에 그 자리에서 이어 쓴다.
   *   recipe 안에서 저장을 다시 바꾸거나 load·reset 을 부르면 Error (재진입 금지 — 'storage' 이벤트 처리·reset 도중도 같다).
   * 다시 읽은 경우에는 쓰기를 마친 뒤 onExternalChange 구독자에게 알린다.
   */
  transact<T>(recipe: (current: SaveData) => SaveTransaction<T>): T {
    this.assertNotTransacting();
    this.transacting = true;
    let reloaded = false;
    let confirmed = false;
    try {
      const sync = this.syncFromStorage();
      reloaded = sync.reloaded;
      confirmed = sync.confirmed;
      const { value, change } = recipe(this.snapshot);
      if (change !== undefined && change !== null) {
        const next = this.applyChange(this.snapshot, change);
        if (sync.confirmed) {
          this.snapshot = next;
          this.persist();
        } else {
          // 최신 원문을 확인하지 못했다 — 원본을 쓰지 않고 이번 세션의 메모리에만 둔다 (다음 읽기가 성공하면 복구 규칙을 따른다)
          if (!sameSave(next, this.snapshot)) this.unsaved = true;
          this.snapshot = next;
        }
      } else if (sync.confirmed && this.unsaved) {
        // 원본이 기준 원문과 같음을 확인했다 — 보류했거나 기록하지 못한 변경을 그 원본 위에 이어 쓴다
        this.persist();
      }
      return value;
    } catch (error) {
      // 이번 change 는 버린다. 원본이 기준 원문과 같음을 이미 확인했으면 보류했던 변경만 그 자리에서 이어 쓴다 (확인한 곳에서 기록)
      if (confirmed && this.unsaved) this.persist();
      throw error;
    } finally {
      this.transacting = false;
      if (reloaded) this.notifyExternalChange();
    }
  }

  /**
   * 다른 탭의 변경으로 스냅샷을 다시 읽은 뒤 불릴 함수를 등록한다 (window 'storage' 이벤트 또는 쓰기 직전 확인).
   * 반환값을 부르면 등록을 해제한다.
   */
  onExternalChange(listener: () => void): () => void {
    if (typeof listener !== 'function') throw new TypeError('[SaveManager] onExternalChange 에는 함수를 넘겨야 합니다.');
    const entry: ExternalChangeEntry = { listener };
    this.externalListeners.add(entry);
    return () => {
      this.externalListeners.delete(entry);
    };
  }

  /** window 'storage' 이벤트 구독과 외부 변경 구독자를 모두 해제한다 (여러 번 불러도 안전) */
  dispose(): void {
    this.eventSource?.removeEventListener('storage', this.handleStorageEvent);
    this.eventSource = null;
    this.externalListeners.clear();
  }

  // -------------------------------------------------------------------------
  // 내부
  // -------------------------------------------------------------------------

  /** 같은 storageKey 의 'storage' 이벤트 (key === null 은 저장소 전체 비우기) */
  private readonly handleStorageEvent = (event: StorageChangeEventLike): void => {
    if (event.key !== null && event.key !== this.storageKey) return;
    // 기준 원문을 모르는 동안 다른 탭이 저장을 바꿨다 — 이제 원본의 '저장 없음'은 다른 탭의 초기화일 수 있다 (5a' 를 쓰지 않는다)
    // 표시는 일부러 넓다: key null(같은 출처 다른 코드의 clear())·storageArea 를 가리지 않은 이벤트·첫 읽기 전에 끝난 변경의 늦은 이벤트도
    // 표시한다 — 이벤트만으로는 초기화와 구별할 수 없고, 그때 버려지는 것은 '이번 세션에만 기록'을 알린 임시 진행뿐이다 (잔여 한계)
    if (this.lastRaw === undefined) this.foreignChangeSeen = true;
    // 쓰거나 지우는 중이면(transact·reset·이 처리기) 그 작업이 최신 원문을 다루고 있다 — 다음 확인에서 다시 본다
    // (브라우저는 다른 문서의 변경만 비동기로 알리므로, 동기로 알리는 저장소 대역에서만 여기에 온다)
    if (this.transacting) return;
    this.transacting = true;
    let reloaded = false;
    try {
      const sync = this.syncFromStorage();
      reloaded = sync.reloaded;
      // 원본이 기준 원문과 같음을 확인했다 — 보류했거나 기록하지 못한 변경을 그 원본 위에 이어 쓴다 (transact 와 같은 규칙)
      if (sync.confirmed && !sync.reloaded && this.unsaved) this.persist();
    } finally {
      this.transacting = false;
    }
    if (reloaded) this.notifyExternalChange();
  };

  private assertNotTransacting(): void {
    if (this.transacting) {
      throw new Error('[SaveManager] 저장 작업 도중(transact 레시피·storage 이벤트 처리·초기화)에는 저장을 다시 읽거나 바꿀 수 없습니다. 레시피에서 바꿀 내용은 change 로 돌려주세요.');
    }
  }

  private readRaw(): RawRead {
    try {
      const raw: unknown = this.storage.getItem(this.storageKey);
      // 규격(Storage.getItem)은 문자열 또는 null 이다. 규격 밖 저장소의 undefined 는 '저장 없음'으로, 그 밖의 값은 문자열로 본다
      // (기준 원문을 모른다는 표지 undefined 와 섞이지 않게 — 문자열이 아닌 원문은 해석에 실패하므로 덮어쓰기 전에 백업된다).
      // 문자열로 바꿀 수 없는 값(String() 이 던짐)은 원문을 확인하지 못한 것이므로 읽기 실패로 본다
      if (raw === undefined || raw === null) return { ok: true, text: null };
      return { ok: true, text: typeof raw === 'string' ? raw : String(raw) };
    } catch (error) {
      return { ok: false, error };
    }
  }

  /**
   * 저장소 원문으로 스냅샷·복구 내역·기준 원문을 바꾼다 (원본을 따른다).
   * 저장소에 기록하지 못한 변경(읽기 실패로 보류했거나 쓰기가 실패한 변경)이 있었으면 버린다 (이유: sync = 원본이 기준 원문과
   * 다르거나 기준 원문을 모른다, load = 다시 읽기 요청).
   */
  private replaceFromStorage(text: string | null, reason: 'init' | 'sync' | 'load'): void {
    if (this.unsaved) {
      this.discards += 1;
      console.warn(
        reason === 'load'
          ? '[SaveManager] 저장소에서 다시 읽으라는 요청에 따라 원본을 따릅니다. 저장소에 기록하지 못한 이 세션의 변경은 버립니다.'
          : '[SaveManager] 저장소의 원본이 이 세션의 기준 원문과 다르거나 기준 원문을 확인한 적이 없어 원본을 따릅니다. ' +
              '저장소에 기록하지 못한 이 세션의 변경은 버립니다.',
      );
    }
    const loaded = parseSave(text, this.defaults);
    this.snapshot = loaded.data;
    this.issues = Object.freeze(loaded.issues);
    this.lastRaw = text;
    this.discardedRaw = loaded.discarded ? text : null;
    this.unsaved = false;
  }

  /**
   * 저장소의 최신 원문을 확인한다 (쓰기 직전과 'storage' 이벤트 때).
   * - 읽기 예외: 최신 원문을 확인하지 못했다. 스냅샷은 그대로 두고 confirmed = false (호출한 쪽은 쓰지 않는다).
   * - 원문이 기준 원문과 같다: 스냅샷(보류·실패로 기록하지 못한 변경 포함)이 바로 그 원문 위에 있으므로 그대로 둔다
   *   (호출한 쪽이 이어 쓴다).
   * - 기준 원문을 모르는데(첫 읽기 실패) 원문이 '저장 없음': 임시 기본값은 빈 저장을 해석한 상태와 같다 — 덮을 원본도, 두 번 정산할
   *   결과도 없으므로 기준 원문을 '키 없음'으로 정하고 같은 경우로 본다. 단, 그동안 다른 탭의 저장 변경 이벤트를 받았으면
   *   그 '저장 없음'은 다른 탭의 초기화일 수 있으므로 같은 경우로 보지 않는다(아래처럼 원본을 따른다).
   * - 그 밖에 다르다(다른 탭의 변경, 또는 첫 읽기가 실패해 기준 원문을 모른다): 원본을 따른다 — 다시 읽고 reloaded = true.
   */
  private syncFromStorage(): SyncResult {
    const read = this.readRaw();
    if (!read.ok) {
      this.noteReadFailure(read.error);
      return { confirmed: false, reloaded: false };
    }
    this.noteReadSuccess();
    if (read.text === this.lastRaw) return { confirmed: true, reloaded: false };
    if (this.lastRaw === undefined && read.text === null && !this.foreignChangeSeen) {
      this.lastRaw = null;
      return { confirmed: true, reloaded: false };
    }
    this.replaceFromStorage(read.text, 'sync');
    this.warnIssues();
    return { confirmed: true, reloaded: true };
  }

  /** 읽기 실패를 기록한다 (경고는 실패가 시작될 때 한 번) */
  private noteReadFailure(error: unknown): void {
    if (!this.readFailed) {
      console.warn(
        '[SaveManager] 저장소를 읽을 수 없습니다. 원본을 확인할 때까지 저장소에 쓰거나 지우지 않고, ' +
          '진행은 이번 세션의 메모리에만 둡니다.',
        error,
      );
    }
    this.readFailed = true;
  }

  /** 읽기 성공을 기록한다 (실패 뒤 처음 성공하면 알린다) */
  private noteReadSuccess(): void {
    if (this.readFailed) {
      console.warn('[SaveManager] 저장소를 다시 읽을 수 있습니다. 원본을 먼저 확인한 뒤 저장을 이어 갑니다.');
    }
    this.readFailed = false;
  }

  private applyChange(base: SaveData, change: SaveChange): SaveData {
    if (!isObjectArgument(change)) throw new TypeError('[SaveManager] 저장 변경은 객체여야 합니다.');
    const economy = change.economy === undefined ? { ...base.economy } : applyEconomyPatch(base.economy, change.economy, this.defaults);
    const hub = change.hub === undefined ? applyHubPatch(base.hub, {}) : applyHubPatch(base.hub, change.hub);
    return freezeSave({ version: SAVE_FORMAT_VERSION, economy, hub });
  }

  /**
   * 현재 스냅샷을 저장소에 쓴다 (같은 transact 안에서 최신 원문을 확인한 뒤에만 부른다).
   * 통째로 버린 원문이 남아 있으면 먼저 백업하고, 백업에 실패하면 원문을 덮어쓰지 않는다.
   */
  private persist(): void {
    if (!this.backupDiscardedOriginal()) {
      this.writeFailed = true;
      this.unsaved = true;
      return;
    }
    const text = JSON.stringify(this.snapshot);
    try {
      this.storage.setItem(this.storageKey, text);
    } catch (error) {
      this.writeFailed = true;
      this.unsaved = true;
      console.warn('[SaveManager] 저장에 실패했습니다. 진행 상황은 이번 세션의 메모리에만 유지됩니다.', error);
      return;
    }
    this.lastRaw = text;
    this.writeFailed = false;
    this.unsaved = false;
  }

  /** 통째로 버린 원문을 백업 키에 한 번 복사한다. 백업할 것이 없거나 성공하면 true */
  private backupDiscardedOriginal(): boolean {
    const original = this.discardedRaw;
    if (original === null) return true;
    const key = backupKeyFor(this.storageKey);
    try {
      this.storage.setItem(key, original);
    } catch (error) {
      console.warn('[SaveManager] 복구할 수 없는 저장 원본을 백업하지 못했습니다. 원본을 지키기 위해 이번 변경은 메모리에만 둡니다.', error);
      return false;
    }
    this.discardedRaw = null;
    this.backedUpKey = key;
    console.warn(`[SaveManager] 복구할 수 없는 저장 원본을 ${key} 에 백업했습니다.`);
    return true;
  }

  private notifyExternalChange(): void {
    for (const entry of [...this.externalListeners]) {
      try {
        entry.listener();
      } catch (error) {
        console.error('[SaveManager] 외부 변경 구독자에서 오류가 났습니다.', error);
      }
    }
  }

  private warnIssues(): void {
    if (this.issues.length === 0) return;
    console.warn(`[SaveManager] 저장 데이터를 복구했습니다 (${this.issues.length}건)\n - ${this.issues.join('\n - ')}`);
  }
}
