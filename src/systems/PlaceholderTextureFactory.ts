/**
 * 플레이스홀더 텍스처 생성기.
 *
 * 매니페스트 엔트리 규격(키·크기·프레임 배치)대로 오프스크린 캔버스(document.createElement('canvas'))에
 * 픽셀아트를 그려 Phaser 텍스처로 등록한다. 그리기 자체는 Phaser 에 의존하지 않는 placeholderArt.ts 가 담당한다.
 *
 * - 이미 같은 키의 텍스처가 있으면(실제 PNG 로드 성공 등) 건너뛴다.
 * - 스프라이트시트는 load.spritesheet 와 동일하게 숫자 프레임 0..n-1 을 가로 1줄로 등록한다.
 * - meta.art.pixelFilter 가 'nearest' 이면 텍스처 필터를 NEAREST 로 둔다(게임 설정 pixelArt 와 동일).
 */
import * as Phaser from 'phaser';
import type { GameData } from '../types/gameData';
import type { AssetEntry } from './AssetManifest';
import { paintPlaceholder } from './placeholderArt';

/** 가로 1줄 스프라이트시트의 숫자 프레임(0..n-1)을 등록한다 (이미 있는 프레임은 유지) */
export function registerSheetFrames(texture: Phaser.Textures.Texture, entry: AssetEntry): void {
  if (entry.kind !== 'spritesheet') return;
  const fw = entry.frameWidth ?? entry.width;
  const fh = entry.frameHeight ?? entry.height;
  const count = entry.frameCount ?? Math.max(1, Math.floor(entry.width / Math.max(1, fw)));
  // 원본 이미지 밖으로 나가는 프레임은 만들지 않는다 (규격보다 짧은 실제 PNG 시트 대비)
  const source = texture.source[0];
  const sourceW = source === undefined ? entry.width : source.width;
  const sourceH = source === undefined ? entry.height : source.height;
  for (let i = 0; i < count; i++) {
    if (texture.has(String(i))) continue;
    if ((i + 1) * fw > sourceW || fh > sourceH) break;
    texture.add(i, 0, i * fw, 0, fw, fh);
  }
}

/** 데이터의 픽셀 필터 규칙을 텍스처에 적용 */
export function applyPixelFilter(texture: Phaser.Textures.Texture, data: Readonly<GameData>): void {
  if (data.meta.art.pixelFilter === 'nearest') {
    texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
  }
}

/** 엔트리 규격의 캔버스를 만들어 플레이스홀더를 그린다 (Phaser 등록 없이 DOM 미리보기 등에 사용 가능) */
export function createPlaceholderCanvas(entry: AssetEntry, data: Readonly<GameData>): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, entry.width);
  canvas.height = Math.max(1, entry.height);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  ctx.imageSmoothingEnabled = false;
  const ok = paintPlaceholder(ctx, entry, data);
  if (!ok) {
    console.warn(`[PlaceholderTextureFactory] '${entry.key}' 에 해당하는 데이터 항목이 없어 체크무늬로 대체합니다.`);
  }
  return canvas;
}

export class PlaceholderTextureFactory {
  private readonly scene: Phaser.Scene;
  private readonly data: Readonly<GameData>;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>) {
    this.scene = scene;
    this.data = data;
  }

  /**
   * 엔트리 하나를 플레이스홀더 텍스처로 등록한다.
   * 같은 키의 텍스처가 이미 있으면 건너뛴다. opts.replace 면 기존 텍스처를 지우고 다시 만든다.
   */
  generate(entry: AssetEntry, opts: { replace?: boolean } = {}): void {
    const textures = this.scene.textures;
    if (textures.exists(entry.key)) {
      if (!opts.replace) return;
      textures.remove(entry.key);
    }
    const canvas = createPlaceholderCanvas(entry, this.data);
    if (canvas === null) {
      console.warn(`[PlaceholderTextureFactory] 2D 캔버스를 만들 수 없어 '${entry.key}' 를 생성하지 못했습니다.`);
      return;
    }
    const texture = textures.addCanvas(entry.key, canvas);
    if (texture === null) {
      console.warn(`[PlaceholderTextureFactory] '${entry.key}' 텍스처 등록에 실패했습니다.`);
      return;
    }
    registerSheetFrames(texture, entry);
    applyPixelFilter(texture, this.data);
  }

  generateAll(entries: AssetEntry[]): void {
    for (const entry of entries) this.generate(entry);
  }
}
