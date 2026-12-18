/**
 * TextureBridge — Phaser 텍스처(플레이스홀더 캔버스 또는 로드된 PNG)를 DOM(<img>)에서 쓸 수 있는 data URL 로 바꾼다.
 *
 * - LD 포트레이트(192×256)·무기 아이콘·SD 프레임 등을 DOM UI 레이어에 그대로 표시할 때 사용한다.
 *   여기서는 원본 크기 그대로 바꾸기만 하고, 표시 배율은 DOM 쪽이 정한다 (디자인 px 기준):
 *   · 허브 LD 포트레이트 384×512 = 원본의 2배, image-rendering: pixelated. 화면에서는 #ui-layer 배율
 *     (캔버스 FIT 과 같은 연속값)이 더 곱해지므로 PortraitFrame 이 기기 픽셀 정수 배율로 다시 맞춘다.
 *   · 결과 화면 포트레이트 192×256 = 1배, pixelated (화면 배율은 FIT 연속값 그대로).
 *   · HUD 포트레이트 96×128 = 0.5배 축소 — HUD 블록 CSS 가 image-rendering: auto 로 부드럽게 줄인다
 *     (최근접 축소는 1px 선을 버린다).
 *   · 스킬 컷인 포트레이트 192×256 = 1배, 무기 아이콘은 HUD 무기 칸 32×32 (원본 16×16 의 2배), 모두 pixelated.
 * - 결과는 (key|frame) 으로 캐시한다. 텍스처를 교체·재생성했다면 clearTextureDataUrlCache() 를 호출한다.
 */
import type * as Phaser from 'phaser';
import { TextureKeys } from './textureKeys';

const BASE_FRAME = '__BASE';
const cache = new Map<string, string>();

/**
 * 텍스처 key 의 frame(없거나 존재하지 않으면 '__BASE' = 전체 이미지)을 PNG data URL 로 반환한다.
 * 텍스처가 없거나 읽을 수 없으면 null.
 */
export function getTextureDataUrl(
  textures: Phaser.Textures.TextureManager,
  key: string,
  frame?: string | number,
): string | null {
  if (!textures.exists(key)) return null;
  const texture = textures.get(key);
  const frameName = frame !== undefined && texture.has(String(frame)) ? String(frame) : BASE_FRAME;
  const cacheKey = `${key}|${frameName}`;
  const hit = cache.get(cacheKey);
  if (hit !== undefined) return hit;

  const f = texture.get(frameName);
  const image = f.source.image;
  if (!(image instanceof HTMLImageElement) && !(image instanceof HTMLCanvasElement)) return null;
  const w = Math.round(f.cutWidth);
  const h = Math.round(f.cutHeight);
  if (w <= 0 || h <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  ctx.imageSmoothingEnabled = false;
  try {
    ctx.drawImage(image, f.cutX, f.cutY, w, h, 0, 0, w, h);
    const url = canvas.toDataURL('image/png');
    cache.set(cacheKey, url);
    return url;
  } catch (error) {
    // 교차 출처 이미지 등으로 캔버스가 오염된 경우
    console.warn(`[TextureBridge] '${key}' (${frameName}) 를 data URL 로 바꾸지 못했습니다.`, error);
    return null;
  }
}

export function clearTextureDataUrlCache(): void {
  cache.clear();
}

/** LD 포트레이트(portrait.<characterId>) data URL */
export function getPortraitDataUrl(textures: Phaser.Textures.TextureManager, characterId: string): string | null {
  return getTextureDataUrl(textures, TextureKeys.portrait(characterId));
}

/** 무기 아이콘(weapon.<weaponId>) data URL */
export function getWeaponIconDataUrl(textures: Phaser.Textures.TextureManager, weaponId: string): string | null {
  return getTextureDataUrl(textures, TextureKeys.weaponIcon(weaponId));
}
