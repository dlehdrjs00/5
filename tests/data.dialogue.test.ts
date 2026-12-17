import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { DataManager } from '../src/systems/DataManager';
import { DialogueManager, linesOf } from '../src/systems/DialogueManager';
import type { DialogueContext } from '../src/systems/DialogueManager';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import type { DialogueEntry, GameData } from '../src/types/gameData';

const manager = new DataManager(raw);
const data = manager.data;

function makeDialogue(storage: MemoryStorage = new MemoryStorage(), source: Readonly<GameData> = data) {
  const save = new SaveManager({
    saveDefault: source.hub.economy.saveDefault,
    storageKey: saveKeyFor(source.meta.id),
    storage,
  });
  return { save, dialogue: new DialogueManager(source, save) };
}

const noContext: DialogueContext = { selectedCharacterId: null, outcome: null };
const ctx = (selectedCharacterId: string | null, outcome: DialogueContext['outcome'] = null): DialogueContext => ({
  selectedCharacterId,
  outcome,
});

const hubEnterIds = data.dialogues.hubEnter.map((entry) => entry.id);
const entryFor = (category: 'characterSelect' | 'beforeDeparture', characterId: string): DialogueEntry => {
  const found = data.dialogues[category].find((entry) => entry.when.characterId === characterId);
  if (found === undefined) throw new Error(`테스트 데이터에 ${category}/${characterId} 대사가 없습니다`);
  return found;
};
const returnFor = (outcome: 'clear' | 'defeat'): DialogueEntry => {
  const found = data.dialogues.return.find((entry) => entry.when.outcome === outcome);
  if (found === undefined) throw new Error(`테스트 데이터에 return/${outcome} 대사가 없습니다`);
  return found;
};

describe('cycleMatching — hubEnter', () => {
  it('조건 없는 hubEnter 2개가 번갈아 나온다', () => {
    const { dialogue } = makeDialogue();
    const picked = [0, 1, 2, 3].map(() => dialogue.pick('hubEnter', noContext)?.id);
    expect(hubEnterIds).toHaveLength(2);
    expect(picked).toEqual([hubEnterIds[0], hubEnterIds[1], hubEnterIds[0], hubEnterIds[1]]);
  });

  it('커서는 (고른 인덱스 + 1) % 길이 로 저장된다', () => {
    const { dialogue, save } = makeDialogue();
    expect(dialogue.getCursor('hubEnter')).toBe(data.hub.dialoguePolicy.indexStart);
    dialogue.pick('hubEnter', noContext);
    expect(save.data.hub.dialogueCursors.hubEnter).toBe(1);
    dialogue.pick('hubEnter', noContext);
    expect(save.data.hub.dialogueCursors.hubEnter).toBe(0);
  });

  it('커서는 저장소에 남아 다음 접속에서도 이어진다', () => {
    const storage = new MemoryStorage();
    expect(makeDialogue(storage).dialogue.pick('hubEnter', noContext)?.id).toBe(hubEnterIds[0]);
    expect(makeDialogue(storage).dialogue.pick('hubEnter', noContext)?.id).toBe(hubEnterIds[1]);
    expect(makeDialogue(storage).dialogue.pick('hubEnter', noContext)?.id).toBe(hubEnterIds[0]);
  });

  it('peek 은 커서를 바꾸지 않는다', () => {
    const { dialogue } = makeDialogue();
    expect(dialogue.peek('hubEnter', noContext)?.id).toBe(hubEnterIds[0]);
    expect(dialogue.peek('hubEnter', noContext)?.id).toBe(hubEnterIds[0]);
    expect(dialogue.pick('hubEnter', noContext)?.id).toBe(hubEnterIds[0]);
    expect(dialogue.peek('hubEnter', noContext)?.id).toBe(hubEnterIds[1]);
  });

  it('indexStart 부터 탐색을 시작한다', () => {
    const custom = manager.createRunCopy();
    custom.hub.dialoguePolicy.indexStart = 1;
    const { dialogue } = makeDialogue(new MemoryStorage(), custom);
    expect(dialogue.pick('hubEnter', noContext)?.id).toBe(hubEnterIds[1]);
  });
});

describe('cycleMatching — 조건 매칭', () => {
  it('characterSelect 는 선택 캐릭터와 일치하는 대사만 고른다', () => {
    const { dialogue } = makeDialogue();
    const soha = entryFor('characterSelect', 'soha');
    const yeonha = entryFor('characterSelect', 'yeonha');
    expect(dialogue.pick('characterSelect', ctx('soha'))?.id).toBe(soha.id);
    expect(dialogue.pick('characterSelect', ctx('soha'))?.id).toBe(soha.id);
    expect(dialogue.pick('characterSelect', ctx('yeonha'))?.id).toBe(yeonha.id);
    expect(dialogue.pick('characterSelect', ctx('yeonha'))?.id).toBe(yeonha.id);
  });

  it('beforeDeparture 도 캐릭터별로 고른다', () => {
    const { dialogue } = makeDialogue();
    expect(dialogue.pick('beforeDeparture', ctx('yeonha'))?.id).toBe(entryFor('beforeDeparture', 'yeonha').id);
    expect(dialogue.pick('beforeDeparture', ctx('soha'))?.id).toBe(entryFor('beforeDeparture', 'soha').id);
  });

  it('return 은 귀환 결과와 일치하는 대사를 고른다', () => {
    const { dialogue } = makeDialogue();
    expect(dialogue.pick('return', ctx('soha', 'clear'))?.id).toBe(returnFor('clear').id);
    expect(dialogue.pick('return', ctx('yeonha', 'defeat'))?.id).toBe(returnFor('defeat').id);
    expect(dialogue.pick('return', ctx(null, 'defeat'))?.id).toBe(returnFor('defeat').id);
  });

  it('일치하는 대사가 없으면 null 이고 커서는 그대로다', () => {
    const { dialogue, save } = makeDialogue();
    dialogue.pick('return', ctx('soha', 'clear'));
    const before = save.data.hub.dialogueCursors.return;
    expect(dialogue.pick('return', noContext)).toBeNull();
    expect(dialogue.pick('characterSelect', noContext)).toBeNull();
    expect(dialogue.pick('characterSelect', ctx('haru'))).toBeNull();
    expect(save.data.hub.dialogueCursors.return).toBe(before);
    expect(Object.hasOwn(save.data.hub.dialogueCursors, 'characterSelect')).toBe(false);
  });

  it('matches: 빈 when 은 항상 일치, 모든 키가 맞아야 일치, 알 수 없는 키는 불일치', () => {
    const { dialogue } = makeDialogue();
    const line = { speakerId: 'soha', text: '…' };
    const always: DialogueEntry = { id: 'a', when: {}, lines: [line] };
    const both: DialogueEntry = { id: 'b', when: { characterId: 'soha', outcome: 'clear' }, lines: [line] };
    const unknownKey = JSON.parse('{"id":"c","when":{"mood":"happy"},"lines":[]}') as DialogueEntry;
    expect(dialogue.matches(always, noContext)).toBe(true);
    expect(dialogue.matches(both, ctx('soha', 'clear'))).toBe(true);
    expect(dialogue.matches(both, ctx('soha', 'defeat'))).toBe(false);
    expect(dialogue.matches(both, ctx('yeonha', 'clear'))).toBe(false);
    expect(dialogue.matches(both, ctx(null, 'clear'))).toBe(false);
    expect(dialogue.matches(unknownKey, ctx('soha', 'clear'))).toBe(false);
  });
});

describe('pickHubArrival (returnReplacesHubEnter)', () => {
  it('귀환하면 hubEnter 대신 return 대사', () => {
    const { dialogue, save } = makeDialogue();
    const picked = dialogue.pickHubArrival(ctx('soha', 'clear'));
    expect(picked.map((item) => [item.category, item.entry.id])).toEqual([['return', returnFor('clear').id]]);
    expect(Object.hasOwn(save.data.hub.dialogueCursors, 'hubEnter')).toBe(false);
    expect(linesOf(picked)).toEqual(returnFor('clear').lines);
  });

  it('귀환이 아니면 hubEnter 대사', () => {
    const { dialogue } = makeDialogue();
    const picked = dialogue.pickHubArrival(noContext);
    expect(picked.map((item) => [item.category, item.entry.id])).toEqual([['hubEnter', hubEnterIds[0]]]);
  });

  it('returnReplacesHubEnter=false 면 hubEnter 다음에 return', () => {
    const custom = manager.createRunCopy();
    custom.hub.dialoguePolicy.returnReplacesHubEnter = false;
    const { dialogue } = makeDialogue(new MemoryStorage(), custom);
    const picked = dialogue.pickHubArrival(ctx('yeonha', 'defeat'));
    expect(picked.map((item) => item.category)).toEqual(['hubEnter', 'return']);
    expect(linesOf(picked)).toHaveLength(picked[0].entry.lines.length + picked[1].entry.lines.length);
  });

  it('일치하는 return 대사가 없으면 hubEnter 로 대체한다', () => {
    const custom = manager.createRunCopy();
    custom.dialogues.return = custom.dialogues.return.filter((entry) => entry.when.outcome !== 'clear');
    const { dialogue } = makeDialogue(new MemoryStorage(), custom);
    expect(dialogue.pickHubArrival(ctx('soha', 'clear')).map((item) => item.category)).toEqual(['hubEnter']);
  });
});

describe('허브 라인 (talkOrder: cyclePerCharacter)', () => {
  it('캐릭터별로 독립적으로 순환한다', () => {
    const { dialogue } = makeDialogue();
    const sohaLines = data.characters.find((character) => character.id === 'soha')?.hubLines ?? [];
    const yeonhaLines = data.characters.find((character) => character.id === 'yeonha')?.hubLines ?? [];
    expect(sohaLines.length).toBeGreaterThan(1);

    expect(dialogue.nextHubLine('soha')).toEqual({ speakerId: 'soha', text: sohaLines[0] });
    expect(dialogue.nextHubLine('soha')).toEqual({ speakerId: 'soha', text: sohaLines[1] });
    expect(dialogue.nextHubLine('yeonha')).toEqual({ speakerId: 'yeonha', text: yeonhaLines[0] });
    expect(dialogue.nextHubLine('soha')).toEqual({ speakerId: 'soha', text: sohaLines[2] });
    expect(dialogue.nextHubLine('soha')).toEqual({ speakerId: 'soha', text: sohaLines[0] });
    expect(dialogue.nextHubLine('yeonha')).toEqual({ speakerId: 'yeonha', text: yeonhaLines[1] });
  });

  it('커서는 저장되어 다음 접속에서도 이어지고 peek 은 진행하지 않는다', () => {
    const storage = new MemoryStorage();
    const first = makeDialogue(storage).dialogue;
    first.nextHubLine('yeonha');
    const second = makeDialogue(storage).dialogue;
    const lines = data.characters.find((character) => character.id === 'yeonha')?.hubLines ?? [];
    expect(second.peekHubLine('yeonha')?.text).toBe(lines[1]);
    expect(second.peekHubLine('yeonha')?.text).toBe(lines[1]);
    expect(second.nextHubLine('yeonha')?.text).toBe(lines[1]);
  });

  it('initialDialogueIndex 부터 시작하고, 없는 캐릭터는 null', () => {
    const custom = manager.createRunCopy();
    custom.hub.initialDialogueIndex = 2;
    const { dialogue } = makeDialogue(new MemoryStorage(), custom);
    const lines = custom.characters.find((character) => character.id === 'soha')?.hubLines ?? [];
    expect(dialogue.nextHubLine('soha')?.text).toBe(lines[2]);
    expect(dialogue.nextHubLine('haru')).toBeNull();
  });
});

describe('정책 값', () => {
  it('귀환 결과는 returnOutcomeByEvent 를 따른다', () => {
    const { dialogue } = makeDialogue();
    expect(dialogue.outcomeForEvent('bossDefeated')).toBe(raw.hub.dialoguePolicy.returnOutcomeByEvent.bossDefeated);
    expect(dialogue.outcomeForEvent('playerHpZero')).toBe(raw.hub.dialoguePolicy.returnOutcomeByEvent.playerHpZero);
    expect(dialogue.skipAllowed).toBe(raw.hub.dialoguePolicy.skipAllowed);
  });
});
