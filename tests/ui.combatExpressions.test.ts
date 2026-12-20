import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import {
  buildCutInInfo, buildHudState, buildResultInfo, createDungeonViewContext,
} from '../src/scenes/dungeonViewModel';
import { RunSimulation } from '../src/sim/RunSimulation';
import { DataManager } from '../src/systems/DataManager';
import { GameSession } from '../src/systems/GameSession';
import { MemoryStorage, SaveManager, saveKeyFor } from '../src/systems/SaveManager';
import { COMBAT_EXPRESSIONS, hudCue, withCombatPortrait } from '../src/ui/combatExpressions';
import { EXPRESSION_REGISTRY } from '../src/ui/expressionRegistry';
import * as portraits from '../src/ui/portraitExpressions';

// 이미지 디코딩만 대역으로 두고, 실제 캐시와 게임 세션·던전 화면 모델을 통과시킨다.
async function primeCache(failPath?: string): Promise<void> {
  const cache = new portraits.ExpressionCache(EXPRESSION_REGISTRY, async ({ path }) => {
    if (path === failPath) throw new Error('테스트용 실패');
    return { src: path } as HTMLImageElement;
  }, false);
  await cache.preload();
  vi.spyOn(portraits, 'expressionUrl').mockImplementation(cache.url.bind(cache));
}

afterEach(() => vi.restoreAllMocks());

describe('던전 표시용 표정', () => {
  it('상황별 키가 모두 해당 화자의 레지스트리에 있다', () => {
    for (const [id, cues] of Object.entries(COMBAT_EXPRESSIONS)) {
      for (const key of Object.values(cues!)) expect(Object.hasOwn(EXPRESSION_REGISTRY[id], key)).toBe(true);
    }
  });

  it.each([
    [12, 12, false, 'normal'],
    [12, 12, true, 'hit'],
    [3, 12, false, 'danger'],
    [3, 12, true, 'hit'],
    [4, 12, false, 'normal'],
    [4, 16, false, 'danger'],
    [2, 8, false, 'danger'],
    [0, 8, false, 'danger'],
    [3, 10, false, 'danger'],
    [3, 10, true, 'hit'],
    [29, 100, false, 'danger'],
    [30, 100, false, 'danger'],
    [31, 100, false, 'normal'],
    [0, 0, false, 'normal'],
  ] as const)('HP %i/%i, 최근 피격 %s → %s', (hp, maxHp, recentlyHit, expected) => {
    expect(hudCue({ hp, maxHp }, recentlyHit)).toBe(expected);
  });

  it.each([
    ['soha', 'wink', 'flustered'],
    ['yeonha', 'smile', 'shy'],
  ])('%s HUD·컷인·결과는 독립적이고 플레이어·런·저장 상태를 바꾸지 않는다', async (id, happy, hurt) => {
    await primeCache();
    const data = new DataManager(raw);
    const storage = new MemoryStorage();
    const save = new SaveManager({
      saveDefault: data.data.hub.economy.saveDefault, storageKey: saveKeyFor(data.data.meta.id), storage,
    });
    const session = new GameSession(data, save);
    session.selectCharacter(id);
    const launch = session.startRun(42);
    const sim = new RunSimulation({ data: launch.runData, characterId: id, seed: launch.seed });
    const ctx = Object.freeze(createDungeonViewContext(sim, { portraitUrl: 'base', weaponIconUrl: () => null }));
    const snapshot = () => structuredClone([sim.tick, sim.player, sim.outcome, launch.runData, save.data]);
    const original = snapshot();
    const write = vi.spyOn(storage, 'setItem');

    const hud = Object.freeze(buildHudState(sim, ctx));
    const cutIn = Object.freeze(buildCutInInfo(ctx));
    const clear = Object.freeze(buildResultInfo(sim, ctx, 'clear'));
    const defeat = Object.freeze(buildResultInfo(sim, ctx, 'defeat'));
    const images = EXPRESSION_REGISTRY[id];
    expect(withCombatPortrait(hud, id, hudCue(hud, true))).toEqual({ ...hud, portraitUrl: images[hurt].path });
    expect(withCombatPortrait(cutIn, id, 'ultimate')).toEqual({ ...cutIn, portraitUrl: images[happy].path });
    expect(withCombatPortrait(clear, id, clear.outcome)).toEqual({ ...clear, portraitUrl: images[happy].path });
    expect(withCombatPortrait(defeat, id, defeat.outcome)).toEqual({ ...defeat, portraitUrl: images[hurt].path });
    expect(withCombatPortrait(hud, id, 'danger').portraitUrl).toBe(images[hurt].path);
    expect(withCombatPortrait(hud, id, hudCue(hud, false))).toBe(hud);
    expect(ctx.portraitUrl).toBe('base');
    expect(snapshot()).toEqual(original);
    expect(write).not.toHaveBeenCalled();
    save.dispose();
  });

  it('한 슬롯의 이미지 실패 시 해당 슬롯의 원래 기본 초상화로 복귀한다', async () => {
    const model = { portraitUrl: 'base' };
    await primeCache(EXPRESSION_REGISTRY.soha.wink.path);
    expect(withCombatPortrait(model, 'soha', 'ultimate')).toBe(model);
    expect(withCombatPortrait(model, 'soha', 'defeat').portraitUrl).toBe(EXPRESSION_REGISTRY.soha.flustered.path);
    expect(withCombatPortrait(model, 'other', 'defeat')).toBe(model);
  });
});
