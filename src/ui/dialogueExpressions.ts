import type { CharacterDef, DialogueEntry, DialogueLine } from '../types/gameData';
import { DEFAULT_EXPRESSION } from './expressionRegistry';

/** 이벤트 ID → 0부터 시작하는 행 순서 → [예상 화자, 표정]. 대사 원문·저장 순번에는 쓰지 않는다. */
export const DIALOGUE_EXPRESSIONS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  tea_for_two: [['soha', 'flustered'], ['yeonha', 'shy']],
  fox_portrait: [['yeonha', 'default'], ['soha', 'flustered']],
  select_soha: [['soha', 'wink'], ['yeonha', 'smile']],
  select_yeonha: [['yeonha', 'default'], ['soha', 'wink'], ['yeonha', 'shy']],
  depart_soha: [['soha', 'wink'], ['yeonha', 'smile'], ['soha', 'flustered']],
  depart_yeonha: [['yeonha', 'smile'], ['soha', 'flustered']],
  clear_sunshower: [['soha', 'default'], ['yeonha', 'smile'], ['soha', 'flustered']],
  defeat_tea: [['yeonha', 'default'], ['soha', 'default'], ['yeonha', 'smile']],
};

export const HUB_LINE_EXPRESSIONS: Readonly<Record<string, readonly string[]>> = {
  soha: ['wink', 'default', 'flustered'],
  yeonha: ['default', 'smile', 'shy'],
};

export interface PresentedLine {
  line: DialogueLine;
  expression: string;
}

export function eventLines(entry: DialogueEntry | null): PresentedLine[] {
  if (!entry) return [];
  const cues = Object.hasOwn(DIALOGUE_EXPRESSIONS, entry.id) ? DIALOGUE_EXPRESSIONS[entry.id] : undefined;
  return entry.lines.map((line, index) => {
    const cue = cues?.[index];
    return { line, expression: cue && cue[0] === line.speakerId ? cue[1] : DEFAULT_EXPRESSION };
  });
}

/** nextHubLine은 이미 커서를 넘긴 뒤 문자열만 준다. 저장을 다시 읽지 않고 원문에서 유일한 행을 찾는다. */
export function individualLines(characters: readonly CharacterDef[], line: DialogueLine | null): PresentedLine[] {
  if (!line) return [];
  const id = line.speakerId;
  const lines = characters.find((character) => character.id === id)?.hubLines;
  const index = lines?.indexOf(line.text) ?? -1;
  const cue = index >= 0 && lines?.lastIndexOf(line.text) === index && Object.hasOwn(HUB_LINE_EXPRESSIONS, id)
    ? HUB_LINE_EXPRESSIONS[id][index] : undefined;
  return [{ line, expression: cue ?? DEFAULT_EXPRESSION }];
}
