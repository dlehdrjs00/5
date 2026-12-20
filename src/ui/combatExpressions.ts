/** 전투 표정은 이미 만든 표시 정보의 URL만 교체한다. 캐릭터 기본 URL은 각 화면의 폴백으로 남긴다. */
import type { ReturnOutcome } from '../types/gameData';
import type { HudState } from './uiTypes';
import { expressionUrl } from './portraitExpressions';

type HudCue = 'normal' | 'hit' | 'danger';
type CombatCue = HudCue | 'ultimate' | ReturnOutcome;
type CueMap = Readonly<Record<CombatCue, string>>;

/** 새 표정을 등록한 뒤 표시할 상황의 키만 바꾸면 된다. */
export const COMBAT_EXPRESSIONS: Readonly<Partial<Record<string, CueMap>>> = {
  soha: { normal: 'default', hit: 'flustered', danger: 'flustered', ultimate: 'wink', clear: 'wink', defeat: 'flustered' },
  yeonha: { normal: 'default', hit: 'shy', danger: 'shy', ultimate: 'smile', clear: 'smile', defeat: 'shy' },
};

/** 위기는 강화 반영 최대 HP의 30% 이하. 방어막 잔량과 무관한 화면 표시 기준이다. */
export function hudCue(state: Readonly<Pick<HudState, 'hp' | 'maxHp'>>, recentlyHit: boolean): HudCue {
  if (recentlyHit) return 'hit';
  return state.maxHp > 0 && state.hp * 10 <= state.maxHp * 3 ? 'danger' : 'normal';
}

/** 세 화면 모두 기준 URL에서 파생한다. HUD의 피격 표정이 컷인·결과에 전달되지 않는다. */
export function withCombatPortrait<T extends { portraitUrl: string | null }>(
  state: T,
  characterId: string,
  cue: CombatCue,
): T {
  const url = expressionUrl(characterId, COMBAT_EXPRESSIONS[characterId]?.[cue], state.portraitUrl);
  return url === state.portraitUrl ? state : { ...state, portraitUrl: url };
}
