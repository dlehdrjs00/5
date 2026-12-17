/**
 * 씬 전환 데이터 계약 (팀장 소유).
 *
 * 흐름: BootScene → HubScene ⇄ DungeonScene
 * - HubScene → DungeonScene: `this.scene.start(SceneKeys.Dungeon, data satisfies DungeonSceneData)`
 *   출격 정보(선택 캐릭터·지킴이·시드·업그레이드 적용 런 데이터)는 GameSession.startRun() 의 결과를 그대로 넘긴다.
 * - DungeonScene → HubScene: 런 결과는 씬 데이터가 아니라 GameSession.finishRun() 의 보류 결과로 전달한다
 *   (grantAt = 'returnOnce': HubScene 이 입장 시 consumePendingReturn() 으로 1회만 정산).
 *   따라서 HubScene 은 씬 데이터 없이 시작해도 된다.
 */
import type { RunLaunchInfo } from '../systems/GameSession';

/** DungeonScene.init(data) 로 받는 출격 정보 */
export interface DungeonSceneData {
  launch: RunLaunchInfo;
}

/** 씬 데이터가 DungeonSceneData 형태인지 확인 (잘못된 전환 방어용) */
export function isDungeonSceneData(value: unknown): value is DungeonSceneData {
  if (typeof value !== 'object' || value === null) return false;
  const launch = (value as { launch?: unknown }).launch;
  if (typeof launch !== 'object' || launch === null) return false;
  const l = launch as Partial<RunLaunchInfo>;
  return (
    typeof l.characterId === 'string' &&
    typeof l.seed === 'number' &&
    typeof l.runData === 'object' &&
    l.runData !== null &&
    (l.keeperId === null || typeof l.keeperId === 'string')
  );
}
