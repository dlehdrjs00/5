/** Phaser 씬 키 계약 */
export const SceneKeys = {
  Boot: 'BootScene',
  Hub: 'HubScene',
  Dungeon: 'DungeonScene',
} as const;

export type SceneKey = (typeof SceneKeys)[keyof typeof SceneKeys];
