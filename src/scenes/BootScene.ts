/**
 * BootScene — 에셋 준비 씬.
 *
 * preload: 간단한 로딩 화면 + AssetLoader.queue() (ASSET_FILE_MAP 에 매핑된 PNG 만 실제로 받는다)
 * create:  AssetLoader.finalize() → 레지스트리 'assetReport' 저장 → HubScene 시작
 *
 * HubScene 은 다른 모듈이 등록하므로 import 하지 않고 씬 키(SceneKeys.Hub)로만 전환한다.
 */
import * as Phaser from 'phaser';
import type { GameData } from '../types/gameData';
import { ASSET_REPORT_REGISTRY_KEY, AssetLoader } from '../systems/AssetLoader';
import { DataManager } from '../systems/DataManager';
import { SceneKeys } from './sceneKeys';

/** 로딩 화면 표시 문구 (UI 라벨) */
const BOOT_TEXT = {
  loading: '물거울을 닦는 중…',
  dataError: '게임 데이터를 불러오지 못했습니다',
  dataErrorHint: '개발자 도구 콘솔에서 자세한 내용을 확인하세요.',
} as const;

/** 로딩 화면 연출 값 */
const BOOT_STYLE = {
  fontFamily: 'Galmuri11, "Galmuri11", monospace',
  titleColor: '#eaf6ff',
  subColor: '#9fb7d8',
  errorColor: '#ff9aa8',
  barWidth: 320,
  barHeight: 6,
  barTrack: 0x1d2a4a,
  barFill: 0x8fe3f6,
} as const;

export class BootScene extends Phaser.Scene {
  private assetLoader: AssetLoader | null = null;
  private dataErrorMessage: string | null = null;
  private progressBar: Phaser.GameObjects.Rectangle | null = null;

  constructor() {
    super({ key: SceneKeys.Boot });
  }

  preload(): void {
    let data: Readonly<GameData>;
    try {
      data = DataManager.get().data;
    } catch (error) {
      this.dataErrorMessage = error instanceof Error ? error.message : String(error);
      return;
    }
    this.drawLoadingScreen(data);
    this.load.on(Phaser.Loader.Events.PROGRESS, this.onProgress, this);
    this.assetLoader = new AssetLoader(this, data);
    this.assetLoader.queue();
  }

  create(): void {
    this.load.off(Phaser.Loader.Events.PROGRESS, this.onProgress, this);
    if (this.assetLoader === null) {
      this.drawDataError(this.dataErrorMessage ?? '');
      return;
    }
    const report = this.assetLoader.finalize();
    this.registry.set(ASSET_REPORT_REGISTRY_KEY, report);
    this.scene.start(SceneKeys.Hub);
  }

  private drawLoadingScreen(data: Readonly<GameData>): void {
    const { width, height } = this.scale;
    const cx = width / 2;
    const cy = height / 2;
    this.add
      .text(cx, cy - 36, data.meta.title, {
        fontFamily: BOOT_STYLE.fontFamily,
        fontSize: '28px',
        color: BOOT_STYLE.titleColor,
      })
      .setOrigin(0.5);
    this.add
      .text(cx, cy - 4, data.meta.titleEn, {
        fontFamily: BOOT_STYLE.fontFamily,
        fontSize: '14px',
        color: BOOT_STYLE.subColor,
      })
      .setOrigin(0.5);
    this.add
      .rectangle(cx, cy + 30, BOOT_STYLE.barWidth, BOOT_STYLE.barHeight, BOOT_STYLE.barTrack)
      .setOrigin(0.5);
    this.progressBar = this.add
      .rectangle(cx - BOOT_STYLE.barWidth / 2, cy + 30, 0, BOOT_STYLE.barHeight, BOOT_STYLE.barFill)
      .setOrigin(0, 0.5);
    this.add
      .text(cx, cy + 52, BOOT_TEXT.loading, {
        fontFamily: BOOT_STYLE.fontFamily,
        fontSize: '12px',
        color: BOOT_STYLE.subColor,
      })
      .setOrigin(0.5);
  }

  private onProgress(value: number): void {
    if (this.progressBar === null) return;
    this.progressBar.setSize(BOOT_STYLE.barWidth * Phaser.Math.Clamp(value, 0, 1), BOOT_STYLE.barHeight);
  }

  private drawDataError(message: string): void {
    const { width, height } = this.scale;
    const lines = message.split('\n').slice(0, 14);
    this.add
      .text(width / 2, height / 2 - 40, BOOT_TEXT.dataError, {
        fontFamily: BOOT_STYLE.fontFamily,
        fontSize: '22px',
        color: BOOT_STYLE.errorColor,
      })
      .setOrigin(0.5);
    this.add
      .text(width / 2, height / 2, [...lines, '', BOOT_TEXT.dataErrorHint].join('\n'), {
        fontFamily: BOOT_STYLE.fontFamily,
        fontSize: '12px',
        color: BOOT_STYLE.subColor,
        align: 'center',
        wordWrap: { width: width - 120 },
      })
      .setOrigin(0.5, 0);
  }
}
