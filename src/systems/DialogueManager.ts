/**
 * 대사 관리자 (hub.dialoguePolicy · dialogues · characters[].hubLines).
 *
 * - selection = 'cycleMatching'
 *   카테고리별 커서(저장: hub.dialogueCursors[category], 없으면 indexStart)부터 순환 탐색하여
 *   when 조건이 일치하는 첫 항목을 고른다. 고르면 커서 = (그 인덱스 + 1) % 항목 수 로 저장한다.
 *   일치하는 항목이 없으면 null 이며 커서는 바뀌지 않는다.
 * - match = 'allConditions'
 *   when 의 모든 키가 일치해야 한다. characterId ← 컨텍스트의 선택 캐릭터(characterIdSource = selectedCharacterId),
 *   outcome ← 컨텍스트의 귀환 결과. 알 수 없는 키는 불일치로 본다. 빈 when 은 항상 일치한다.
 * - talkOrder = 'cyclePerCharacter'
 *   포트레이트를 눌러 듣는 허브 라인은 캐릭터별 커서(저장: hub.hubLineCursors[id], 없으면 initialDialogueIndex)로 순환한다.
 * - returnReplacesHubEnter: 런에서 돌아왔을 때는 hubEnter 대신 return 대사를 재생한다 (pickHubArrival 참고).
 */
import type {
  DialogueCategory,
  DialogueCondition,
  DialogueEntry,
  DialogueLine,
  DialoguePolicy,
  GameData,
  ReturnOutcome,
} from '../types/gameData';
import type { SaveManager } from './SaveManager';

export interface DialogueContext {
  selectedCharacterId: string | null;
  outcome: ReturnOutcome | null;
}

/** 고른 대사와 그 카테고리 */
export interface PickedDialogue {
  category: DialogueCategory;
  entry: DialogueEntry;
}

interface FoundEntry {
  entry: DialogueEntry;
  index: number;
  nextCursor: number;
}

function isCursor(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function unsupported(what: string, value: never): never {
  throw new Error(`[DialogueManager] 지원하지 않는 ${what}: ${String(value)}`);
}

/** 고른 대사들의 대사 줄을 순서대로 이어 붙인다 (대화창 재생용) */
export function linesOf(picked: readonly PickedDialogue[]): DialogueLine[] {
  return picked.flatMap((item) => item.entry.lines);
}

export class DialogueManager {
  private readonly data: Readonly<GameData>;
  private readonly save: SaveManager;

  constructor(data: Readonly<GameData>, save: SaveManager) {
    this.data = data;
    this.save = save;
  }

  /** hub.dialoguePolicy */
  get policy(): DialoguePolicy {
    return this.data.hub.dialoguePolicy;
  }

  /** 대화 스킵 허용 여부 (dialoguePolicy.skipAllowed) */
  get skipAllowed(): boolean {
    return this.data.hub.dialoguePolicy.skipAllowed;
  }

  /** entry 의 when 조건이 컨텍스트와 일치하는가 */
  matches(entry: DialogueEntry, ctx: DialogueContext): boolean {
    const when: DialogueCondition = entry.when;
    const keys = Object.keys(when);
    const match = this.policy.match;
    switch (match) {
      case 'allConditions':
        return keys.every((key) => this.conditionHolds(key, when, ctx));
      default:
        return unsupported('dialoguePolicy.match', match);
    }
  }

  /**
   * 조건이 일치하는 다음 대사를 고르고 커서를 진행·저장한다 (없으면 null, 커서 불변).
   * 커서는 save.transact 안에서 읽는다 — 그 안의 스냅샷은 읽기에 성공했으면 저장소 최신 상태라서, 다른 탭의 변경이나 읽기 복구로
   * 원본을 다시 읽었으면 그 원본의 커서에서 이어 간다(임시 스냅샷에서 계산한 커서로 원본을 덮지 않는다). 읽기에 실패했으면 이번 세션의
   * 메모리 스냅샷에서 이어 가고, 그 커서는 저장소에 기록하지 않는다(SaveManager 원본 보호).
   */
  pick(category: DialogueCategory, ctx: DialogueContext): DialogueEntry | null {
    return this.save.transact<DialogueEntry | null>(() => {
      const found = this.find(category, ctx);
      if (found === null) return { value: null };
      return { value: found.entry, change: { hub: { dialogueCursors: { [category]: found.nextCursor } } } };
    });
  }

  /** pick 과 같은 항목을 고르되 커서는 바꾸지 않는다 */
  peek(category: DialogueCategory, ctx: DialogueContext): DialogueEntry | null {
    return this.find(category, ctx)?.entry ?? null;
  }

  /** 카테고리의 현재 커서 (저장값이 없거나 비정상이면 dialoguePolicy.indexStart) */
  getCursor(category: DialogueCategory): number {
    const cursors = this.save.data.hub.dialogueCursors;
    const stored: unknown = Object.hasOwn(cursors, category) ? cursors[category] : undefined;
    return isCursor(stored) ? stored : this.policy.indexStart;
  }

  /**
   * 허브 입장 시 재생할 대사 목록 (returnReplacesHubEnter 정책 반영, 고른 카테고리의 커서는 진행된다).
   * - 귀환(ctx.outcome 있음) + returnReplacesHubEnter: return 대사. 일치하는 return 대사가 없으면 hubEnter.
   * - 귀환 + !returnReplacesHubEnter: hubEnter 다음에 return.
   * - 그 외: hubEnter.
   */
  pickHubArrival(ctx: DialogueContext): PickedDialogue[] {
    const picked: PickedDialogue[] = [];
    const take = (category: DialogueCategory): boolean => {
      const entry = this.pick(category, ctx);
      if (entry !== null) picked.push({ category, entry });
      return entry !== null;
    };
    if (ctx.outcome === null) {
      take('hubEnter');
    } else if (this.policy.returnReplacesHubEnter) {
      if (!take('return')) take('hubEnter');
    } else {
      take('hubEnter');
      take('return');
    }
    return picked;
  }

  /**
   * 캐릭터의 다음 허브 라인을 반환하고 캐릭터별 커서를 진행·저장한다 (talkOrder = cyclePerCharacter).
   * pick 과 같이 커서는 save.transact 안의 최신 스냅샷에서 읽는다.
   */
  nextHubLine(characterId: string): DialogueLine | null {
    return this.save.transact<DialogueLine | null>(() => {
      const found = this.findHubLine(characterId);
      if (found === null) return { value: null };
      return { value: found.line, change: { hub: { hubLineCursors: { [characterId]: found.nextCursor } } } };
    });
  }

  /** nextHubLine 과 같은 라인을 커서 변경 없이 반환한다 */
  peekHubLine(characterId: string): DialogueLine | null {
    return this.findHubLine(characterId)?.line ?? null;
  }

  /** 런 종료 이벤트 → 귀환 결과 (dialoguePolicy.returnOutcomeByEvent) */
  outcomeForEvent(event: 'bossDefeated' | 'playerHpZero'): ReturnOutcome {
    return this.policy.returnOutcomeByEvent[event];
  }

  private conditionHolds(key: string, when: DialogueCondition, ctx: DialogueContext): boolean {
    switch (key) {
      case 'characterId': {
        const expected = when.characterId;
        if (expected === undefined) return true;
        const actual = this.characterIdFrom(ctx);
        return actual !== null && actual === expected;
      }
      case 'outcome': {
        const expected = when.outcome;
        if (expected === undefined) return true;
        return ctx.outcome !== null && ctx.outcome === expected;
      }
      default:
        // 알 수 없는 조건 키는 불일치 (allConditions)
        return false;
    }
  }

  private characterIdFrom(ctx: DialogueContext): string | null {
    const source = this.policy.characterIdSource;
    switch (source) {
      case 'selectedCharacterId':
        return ctx.selectedCharacterId;
      default:
        return unsupported('dialoguePolicy.characterIdSource', source);
    }
  }

  private find(category: DialogueCategory, ctx: DialogueContext): FoundEntry | null {
    const entries: readonly DialogueEntry[] = this.data.dialogues[category];
    const count = entries.length;
    if (count === 0) return null;
    const selection = this.policy.selection;
    switch (selection) {
      case 'cycleMatching': {
        const start = this.getCursor(category) % count;
        for (let step = 0; step < count; step++) {
          const index = (start + step) % count;
          const entry = entries[index];
          if (this.matches(entry, ctx)) return { entry, index, nextCursor: (index + 1) % count };
        }
        return null;
      }
      default:
        return unsupported('dialoguePolicy.selection', selection);
    }
  }

  private findHubLine(characterId: string): { line: DialogueLine; nextCursor: number } | null {
    const character = this.data.characters.find((candidate) => candidate.id === characterId);
    if (character === undefined || character.hubLines.length === 0) return null;
    const talkOrder = this.data.hub.talkOrder;
    switch (talkOrder) {
      case 'cyclePerCharacter': {
        const count = character.hubLines.length;
        const cursors = this.save.data.hub.hubLineCursors;
        const stored: unknown = Object.hasOwn(cursors, characterId) ? cursors[characterId] : undefined;
        const cursor = isCursor(stored) ? stored : this.data.hub.initialDialogueIndex;
        const index = cursor % count;
        return { line: { speakerId: character.id, text: character.hubLines[index] }, nextCursor: (index + 1) % count };
      }
      default:
        return unsupported('hub.talkOrder', talkOrder);
    }
  }
}
