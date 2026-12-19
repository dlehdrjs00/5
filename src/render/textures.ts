/**
 * 렌더러 텍스처 보조 함수.
 *
 * - 텍스처가 없으면(scene.textures.exists = false) 단색 도형 텍스처를 Graphics 로 즉석 생성해 대신 쓴다.
 *   (실제 PNG 교체 중 누락·로드 실패가 있어도 렌더러가 절대 크래시하지 않게)
 * - 애니메이션은 scene.anims.exists 로 확인한 뒤에만 재생한다.
 */
import * as Phaser from 'phaser';
import { ASSET_REPORT_REGISTRY_KEY, type AssetReport } from '../systems/AssetLoader';
import { WALK_SHEET_AXIS_X } from '../systems/AssetManifest';

/** 원본 SD 둘의 마지막 불투명 행. 하단 1px은 비어 있다. */
export const SD_FOOT_ROW = 30;

/** 부팅 때 실제 PNG가 채택된 경우에만 그 시트의 몸통 기준을 사용한다. */
export function loadedSdAxis(scene: Phaser.Scene, key: string): number | null {
  const report: AssetReport | undefined = scene.registry.get(ASSET_REPORT_REGISTRY_KEY);
  return report?.loaded.includes(key) ? WALK_SHEET_AXIS_X[key] ?? null : null;
}

/** Phaser의 일반 시트는 프레임 가운데를 기준으로 반전하므로 원점도 함께 반전한다. */
export function faceSd(sprite: Phaser.GameObjects.Sprite, left: boolean, axis: number | null): void {
  sprite.setFlipX(left);
  if (axis === null) return;
  const x = left ? sprite.width - axis : axis;
  if (sprite.displayOriginX !== x) sprite.setOrigin(x / sprite.width, sprite.originY);
}

export type FallbackShape = 'rect' | 'circle' | 'ellipse' | 'diamond' | 'ring';

export interface FallbackSpec {
  width: number;
  height: number;
  /** 0xRRGGBB */
  color: number;
  shape: FallbackShape;
}

export interface ResolvedTexture {
  key: string;
  /** 시트의 숫자 프레임(있을 때만). 폴백·단일 이미지면 undefined */
  frame: number | undefined;
  isFallback: boolean;
}

/** 폴백 도형 텍스처 키 접두사 */
const FALLBACK_PREFIX = 'render.fallback';

/** 도형 폴백 텍스처를 (없으면) 생성하고 키를 돌려준다 */
export function ensureFallbackTexture(scene: Phaser.Scene, spec: FallbackSpec): string {
  const w = Math.max(1, Math.round(spec.width));
  const h = Math.max(1, Math.round(spec.height));
  const color = spec.color & 0xffffff;
  const key = `${FALLBACK_PREFIX}.${spec.shape}.${w}x${h}.${color.toString(16).padStart(6, '0')}`;
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  g.fillStyle(color, 1);
  switch (spec.shape) {
    case 'rect':
      g.fillRect(0, 0, w, h);
      break;
    case 'circle':
      g.fillCircle(w / 2, h / 2, Math.min(w, h) / 2);
      break;
    case 'ellipse':
      g.fillEllipse(w / 2, h / 2, w, h);
      break;
    case 'diamond':
      g.fillPoints(
        [new Phaser.Math.Vector2(w / 2, 0), new Phaser.Math.Vector2(w, h / 2), new Phaser.Math.Vector2(w / 2, h), new Phaser.Math.Vector2(0, h / 2)],
        true,
      );
      break;
    case 'ring':
      g.lineStyle(Math.max(1, Math.round(Math.min(w, h) / 8)), color, 1);
      g.strokeCircle(w / 2, h / 2, Math.min(w, h) / 2 - 1);
      break;
  }
  g.generateTexture(key, w, h);
  g.destroy();
  return key;
}

/**
 * 텍스처 키를 실제 사용 가능한 키로 바꾼다. 없으면 폴백 도형 텍스처.
 * frame 을 주면 그 프레임이 텍스처에 있을 때만 돌려준다.
 */
export function resolveTexture(scene: Phaser.Scene, key: string, fallback: FallbackSpec, frame?: number): ResolvedTexture {
  const textures = scene.textures;
  if (textures.exists(key)) {
    let resolvedFrame: number | undefined;
    if (frame !== undefined && textures.get(key).has(String(frame))) resolvedFrame = frame;
    return { key, frame: resolvedFrame, isFallback: false };
  }
  return { key: ensureFallbackTexture(scene, fallback), frame: undefined, isFallback: true };
}

/** 텍스처 키가 있으면 그 키, 없으면 폴백 키 (프레임 불필요한 단일 이미지용) */
export function textureOr(scene: Phaser.Scene, key: string, fallback: FallbackSpec): string {
  return scene.textures.exists(key) ? key : ensureFallbackTexture(scene, fallback);
}

/** 텍스처의 첫 프레임 크기 (없으면 기본값) */
export function frameSize(scene: Phaser.Scene, key: string, fallbackW: number, fallbackH: number): { w: number; h: number } {
  if (!scene.textures.exists(key)) return { w: fallbackW, h: fallbackH };
  const texture = scene.textures.get(key);
  const frame = texture.has('0') ? texture.get(0) : texture.get();
  return { w: frame.width, h: frame.height };
}

/**
 * 애니메이션이 등록되어 있고 스프라이트 텍스처가 그 애니의 텍스처와 같을 때만 재생한다.
 * 이미 같은 애니를 재생 중이면 그대로 둔다. 재생할 수 없으면 정지 + 기본 프레임.
 */
export function playLoop(sprite: Phaser.GameObjects.Sprite, animKey: string, textureKey: string): void {
  const anims = sprite.scene.anims;
  if (sprite.texture.key === textureKey && anims.exists(animKey)) {
    const current = sprite.anims.currentAnim;
    if (current === null || current.key !== animKey || !sprite.anims.isPlaying) sprite.play(animKey, true);
    return;
  }
  if (sprite.anims.isPlaying) sprite.anims.stop();
}

/** 애니메이션 재생 속도 배율 (애니가 있을 때만 의미 있음) */
export function setAnimSpeed(sprite: Phaser.GameObjects.Sprite, timeScale: number): void {
  if (sprite.anims.timeScale !== timeScale) sprite.anims.timeScale = timeScale;
}
