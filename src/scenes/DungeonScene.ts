/**
 * [임시 골격] DungeonScene — 2단계 dungeon 담당이 이 파일 전체를 실제 구현으로 교체한다.
 * main.ts 가 컴파일되고 다른 씬 담당이 브라우저에서 시험할 수 있도록 씬 키만 등록해 둔다.
 */
import * as Phaser from 'phaser';
import { SceneKeys } from './sceneKeys';

export class DungeonScene extends Phaser.Scene {
  constructor() {
    super({ key: SceneKeys.Dungeon });
  }
}
