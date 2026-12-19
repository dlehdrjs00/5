import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { eventLines, individualLines } from '../src/ui/dialogueExpressions';

const data = raw as unknown as GameData;

describe('찻집 대사 연출', () => {
  it('손을 놓는 첫 대사는 소하의 당황과 연하의 수줍음으로 이어지고 나머지 24행도 지정 표정을 유지한다', () => {
    // 표정 설정 파일과 독립적인 기획 기준으로 실제 대사 순서와 화자까지 확인한다.
    const events = Object.values(data.dialogues).flat().map(entry => [
      entry.id,
      eventLines(entry).map(({ line, expression }) => `${line.speakerId}.${expression}`),
    ]);
    expect(Object.fromEntries(events)).toEqual({
      tea_for_two: ['soha.flustered', 'yeonha.shy'],
      fox_portrait: ['yeonha.default', 'soha.flustered'],
      select_soha: ['soha.wink', 'yeonha.smile'],
      select_yeonha: ['yeonha.default', 'soha.wink', 'yeonha.shy'],
      depart_soha: ['soha.wink', 'yeonha.smile', 'soha.flustered'],
      depart_yeonha: ['yeonha.smile', 'soha.flustered'],
      clear_sunshower: ['soha.default', 'yeonha.smile', 'soha.flustered'],
      defeat_tea: ['yeonha.default', 'soha.default', 'yeonha.smile'],
    });
    const solo = data.characters.map(({ id, hubLines }) => [
      id,
      hubLines.flatMap(text => individualLines(data.characters, { speakerId: id, text }))
        .map(row => row.expression),
    ]);
    expect(Object.fromEntries(solo)).toEqual({
      soha: ['wink', 'default', 'flustered'],
      yeonha: ['default', 'smile', 'shy'],
    });
  });

  it('PC 대화 패널을 설계 기준 4px 내리고 건너뛰기 버튼은 연하 겉옷 아래에 유지한다', async () => {
    const fsModule = 'node:fs';
    const fs = await import(/* @vite-ignore */ fsModule) as { readFileSync(path: URL, encoding: 'utf8'): string };
    const css = fs.readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.ss-hub__dialogue\s+\.ss-dialogue__panel\s*\{[^}]*\btop:\s*4px;/);
    expect(css).toMatch(/\.ss-dialogue__skip\s*\{[^}]*\btop:\s*-12px;/);
  });
});
