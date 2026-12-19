import { ASSET_BASE_PATH } from '../systems/AssetManifest';
import { DEFAULT_EXPRESSION, EXPRESSION_REGISTRY, type ExpressionFile, type ExpressionRegistry } from './expressionRegistry';

/** 한 페이지의 찻집·던전이 같은 디코드 결과를 공유한다. 기본 LD는 Phaser가 담당한다. */
async function decodePortrait(file: ExpressionFile): Promise<HTMLImageElement> {
  const response = await fetch(ASSET_BASE_PATH + file.path);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  // 서버의 캐시 정책과 관계없이 이후 img.src 교체에서는 다시 요청하지 않는다.
  const image = new Image();
  const url = URL.createObjectURL(await response.blob());
  try {
    image.src = url;
    await image.decode();
    if (image.naturalWidth !== file.width || image.naturalHeight !== file.height) {
      throw new Error('LD 크기 불일치');
    }
    return image;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export class ExpressionCache {
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly warned = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private pending?: Promise<void>;

  constructor(
    private readonly registry: ExpressionRegistry,
    private readonly decode = decodePortrait,
    private readonly dev = import.meta.env.DEV,
  ) {}

  private warn(message: string): void {
    if (!this.dev || this.warned.has(message)) return;
    this.warned.add(message);
    console.warn('[LD] ' + message + ' → 기본 표정');
  }

  /** 한 표정의 지연이 다른 표정의 반영을 막지 않게 개별 디코드 완료를 알린다. */
  onReady(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  preload(): Promise<void> {
    if (!this.pending) {
      const files = new Map<string, ExpressionFile>();
      for (const entries of Object.values(this.registry)) {
        for (const [key, file] of Object.entries(entries)) {
          if (key !== DEFAULT_EXPRESSION) files.set(file.path, file);
        }
      }
      this.pending = Promise.all([...files.values()].map(async (file) => {
        try {
          this.images.set(file.path, await this.decode(file));
        } catch {
          this.warn('이미지를 읽지 못했습니다. ' + file.path);
          return;
        }
        for (const listener of this.listeners) listener();
      })).then(() => {});
    }
    return this.pending;
  }

  /** 대소문자를 구분한다. 실패·미등록·디코드 중인 경우 기다리지 않고 원래 URL을 반환한다. */
  url(id: string, key: string | undefined, defaultUrl: string | null): string | null {
    if (key === undefined || key === DEFAULT_EXPRESSION) return defaultUrl;
    const entries = Object.hasOwn(this.registry, id) ? this.registry[id] : undefined;
    if (!entries || !Object.hasOwn(entries, key)) {
      this.warn('등록되지 않은 표정 ' + id + '.' + key);
      return defaultUrl;
    }
    return this.images.get(entries[key].path)?.src ?? defaultUrl;
  }
}

const portraits = new ExpressionCache(EXPRESSION_REGISTRY);

export function onExpressionReady(listener: () => void): () => void {
  return portraits.onReady(listener);
}

export function preloadExpressions(): Promise<void> {
  return typeof Image === 'undefined' ? Promise.resolve() : portraits.preload();
}

export function expressionUrl(id: string, key: string | undefined, defaultUrl: string | null): string | null {
  return portraits.url(id, key, defaultUrl);
}
