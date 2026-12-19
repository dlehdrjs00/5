/**
 * 에셋 로더 — 매니페스트의 실제 PNG(있으면)를 Phaser 로더로 불러오고,
 * 매핑이 없거나 로드에 실패한 텍스처는 같은 키의 플레이스홀더로 채운 뒤 애니메이션을 등록한다.
 *
 * 사용 순서 (BootScene):
 *   preload(): loader.queue()      — file 이 있는 엔트리만 load.image / load.spritesheet 로 큐에 넣는다
 *   create():  loader.finalize()   — 누락/실패 텍스처 플레이스홀더 생성 → 모든 AnimSpec 등록
 *                                    → 렌더러가 모르는 연출(vfx) 이름 경고 → 보고서 반환
 *
 * 실제 아트 교체는 AssetManifest.ts 의 ASSET_FILE_MAP 에 한 줄을 추가하는 것으로 끝난다.
 */
import * as Phaser from 'phaser';
import type { GameData } from '../types/gameData';
import { ASSET_BASE_PATH, buildAssetManifest, findUnknownVfxNames, sdAnimations } from './AssetManifest';
import type { AssetEntry } from './AssetManifest';
import { PlaceholderTextureFactory, applyPixelFilter, registerSheetFrames } from './PlaceholderTextureFactory';

export interface AssetReport {
  /** 실제 파일(PNG)에서 불러온 텍스처 키 */
  loaded: string[];
  /** 플레이스홀더로 생성된 텍스처 키 (로드 실패 후 대체된 키 포함) */
  placeholders: string[];
  /** 매핑된 파일 로드에 실패한 키 (플레이스홀더로 대체됨) */
  failed: string[];
}

/** BootScene 이 보고서를 저장하는 레지스트리 키 */
export const ASSET_REPORT_REGISTRY_KEY = 'assetReport';

export class AssetLoader {
  readonly manifest: AssetEntry[];
  private readonly scene: Phaser.Scene;
  private readonly data: Readonly<GameData>;
  private readonly queued = new Set<string>();
  private readonly failed = new Set<string>();
  private listening = false;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>) {
    this.scene = scene;
    this.data = data;
    this.manifest = buildAssetManifest(data);
  }

  /** preload 단계에서 호출: 파일이 매핑된 엔트리만 로더 큐에 넣는다 */
  queue(): void {
    const load = this.scene.load;
    if (!this.listening) {
      load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, this.onLoadError, this);
      this.listening = true;
    }
    for (const entry of this.manifest) {
      if (entry.file === null) continue;
      // 이미 등록된 텍스처(씬 재시작 등)는 다시 받지 않는다
      if (this.scene.textures.exists(entry.key)) continue;
      const url = ASSET_BASE_PATH + entry.file;
      if (entry.kind === 'spritesheet') {
        load.spritesheet(entry.key, url, {
          frameWidth: entry.frameWidth ?? entry.width,
          frameHeight: entry.frameHeight ?? entry.height,
          endFrame: Math.max(0, (entry.frameCount ?? 1) - 1),
        });
      } else {
        load.image(entry.key, url);
      }
      this.queued.add(entry.key);
    }
  }

  /**
   * create 단계에서 호출: 누락·실패 텍스처를 플레이스홀더로 채우고 애니메이션을 등록한 뒤 보고서를 반환한다.
   */
  finalize(): AssetReport {
    if (this.listening) {
      this.scene.load.off(Phaser.Loader.Events.FILE_LOAD_ERROR, this.onLoadError, this);
      this.listening = false;
    }
    const textures = this.scene.textures;
    const factory = new PlaceholderTextureFactory(this.scene, this.data);
    const report: AssetReport = { loaded: [], placeholders: [], failed: [] };

    for (const entry of this.manifest) {
      const status = this.classify(entry);
      if (status === 'loaded') {
        const texture = textures.get(entry.key);
        this.checkLoadedSize(entry, texture);
        registerSheetFrames(texture, entry);
        applyPixelFilter(texture, this.data);
        report.loaded.push(entry.key);
        continue;
      }
      if (status === 'failed') {
        report.failed.push(entry.key);
        if (textures.exists(entry.key)) textures.remove(entry.key);
      }
      factory.generate(entry);
      if (textures.exists(entry.key)) report.placeholders.push(entry.key);
    }

    this.registerAnims(report);
    for (const message of findUnknownVfxNames(this.data)) console.warn(`[AssetLoader] ${message}`);
    console.info(
      `[AssetLoader] 텍스처 ${this.manifest.length}개 준비 — PNG ${report.loaded.length}개, ` +
        `플레이스홀더 ${report.placeholders.length}개` +
        (report.failed.length > 0 ? `, 로드 실패 ${report.failed.length}개(${report.failed.join(', ')})` : ''),
    );
    return report;
  }

  /**
   * 엔트리 하나의 로드 결과를 판정한다.
   * - 'loaded': 매핑된 PNG 가 텍스처로 등록됨
   * - 'failed': 매핑된 PNG 를 받지 못했거나(로드 오류), 이미지로 해석하지 못했거나(처리 오류),
   *             스프라이트시트 프레임을 하나도 잘라낼 수 없음 → 플레이스홀더로 대체
   * - 'placeholder': 매핑이 없거나 이전 부팅의 플레이스홀더가 남아 있음 → 플레이스홀더 사용
   */
  private classify(entry: AssetEntry): 'loaded' | 'failed' | 'placeholder' {
    const textures = this.scene.textures;
    if (entry.file === null) return 'placeholder';
    if (this.failed.has(entry.key)) return 'failed';
    if (this.queued.has(entry.key)) {
      const url = ASSET_BASE_PATH + entry.file;
      if (!textures.exists(entry.key)) {
        // Phaser 는 디코드(처리) 단계 실패에는 loaderror 를 내지 않는다.
        // 예: 개발 서버가 없는 경로에 index.html 을 200 으로 돌려주는 경우 — 큐에 넣었는데 텍스처가 없으면 실패로 본다.
        console.warn(`[AssetLoader] '${entry.key}' 이미지 처리 실패 (${url}) → 플레이스홀더로 대체합니다.`);
        return 'failed';
      }
      if (entry.kind === 'spritesheet' && !textures.get(entry.key).has('0')) {
        // 이미지가 프레임 한 장보다 작아 잘라낼 프레임이 없다 → 애니메이션을 만들 수 없으므로 실패로 본다
        console.warn(
          `[AssetLoader] '${entry.key}' (${url}) 에서 ${entry.frameWidth}×${entry.frameHeight} 프레임을 잘라낼 수 없어 플레이스홀더로 대체합니다.`,
        );
        return 'failed';
      }
      return 'loaded';
    }
    // 큐에 넣지 않은 매핑 엔트리: 씬 재시작으로 텍스처가 이미 있거나, queue() 없이 finalize() 가 호출된 경우
    if (textures.exists(entry.key)) {
      // 이전 부팅에서 만든 플레이스홀더는 캔버스 텍스처, 실제 PNG 는 이미지 텍스처다
      return textures.get(entry.key) instanceof Phaser.Textures.CanvasTexture ? 'placeholder' : 'loaded';
    }
    console.warn(`[AssetLoader] '${entry.key}' 는 파일이 매핑되어 있지만 큐에 들어가지 않아 플레이스홀더를 사용합니다.`);
    return 'placeholder';
  }

  private onLoadError(file: Phaser.Loader.File): void {
    this.failed.add(file.key);
    console.warn(`[AssetLoader] '${file.key}' 로드 실패 (${file.src}) → 플레이스홀더로 대체합니다.`);
  }

  /** 실제 PNG 의 크기가 규격과 다르면 알린다 (화면 배치는 규격 기준) */
  private checkLoadedSize(entry: AssetEntry, texture: Phaser.Textures.Texture): void {
    const source = texture.source[0];
    if (source === undefined) return;
    if (source.width !== entry.width || source.height !== entry.height) {
      console.warn(
        `[AssetLoader] '${entry.key}' 크기 ${source.width}×${source.height} 가 규격 ${entry.width}×${entry.height} 와 다릅니다.` +
          (entry.kind === 'spritesheet'
            ? ` (프레임 ${entry.frameWidth}×${entry.frameHeight} × ${entry.frameCount}, 가로 1줄)`
            : ''),
      );
    }
  }

  /** 모든 AnimSpec 을 전역 애니메이션 매니저에 등록 (이미 있으면 건너뜀) */
  private registerAnims(report: AssetReport): void {
    const anims = this.scene.anims;
    const textures = this.scene.textures;
    for (const entry of this.manifest) {
      if (!entry.anims || !textures.exists(entry.key)) continue;
      const texture = textures.get(entry.key);
      const specs = entry.placeholder.type === 'sd' && !report.loaded.includes(entry.key)
        ? sdAnimations(entry.placeholder.characterId, false)
        : entry.anims;
      for (const spec of specs) {
        if (anims.exists(spec.key)) continue;
        let frames = spec.frames.filter((f) => texture.has(String(f)));
        if (frames.length === 0) {
          // 프레임 수가 모자란 실제 시트: 첫 프레임으로라도 재생되게 한다
          console.warn(`[AssetLoader] 애니메이션 '${spec.key}' 의 프레임 [${spec.frames.join(', ')}] 이 '${entry.key}' 에 없습니다.`);
          if (!texture.has('0')) continue;
          frames = [0];
        }
        anims.create({
          key: spec.key,
          frames: anims.generateFrameNumbers(entry.key, { frames }),
          frameRate: spec.frameRate,
          repeat: spec.repeat,
        });
      }
    }
  }
}
