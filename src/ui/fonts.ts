/**
 * UI 픽셀 폰트(Galmuri11) 로더.
 *
 * - Vite 의 `?url` 임포트로 woff2 경로를 받아 FontFace 로 등록한다(빌드 시 해시 경로로 자동 변환).
 * - 실패해도 게임은 계속된다: CSS font-family 의 대체 글꼴(Apple SD Gothic Neo / Malgun Gothic / Noto Sans KR)로 표시.
 * - Galmuri11 은 12px 의 배수(12, 24, 36…)에서 가장 선명하다.
 * - 굵은 글씨가 흐릿한 합성 볼드로 그려지지 않도록 Bold 굵기도 함께 등록한다.
 */
import galmuri11Url from 'galmuri/dist/Galmuri11.woff2?url';
import galmuri11BoldUrl from 'galmuri/dist/Galmuri11-Bold.woff2?url';

export const UI_FONT_NAME = 'Galmuri11';
export const UI_FONT_STACK = "'Galmuri11', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";

let loading: Promise<void> | null = null;

function cssUrl(url: string): string {
  return `url("${url.replace(/"/g, '%22')}")`;
}

async function loadFace(url: string, weight: string): Promise<void> {
  const face = new FontFace(UI_FONT_NAME, cssUrl(url), { weight, style: 'normal', display: 'swap' });
  document.fonts.add(face);
  await face.load();
}

/**
 * Galmuri11 을 등록하고 로드한다. 여러 번 호출해도 한 번만 로드한다.
 * 어떤 실패(미지원 브라우저, 네트워크 오류)도 밖으로 던지지 않는다.
 */
export function loadUiFonts(): Promise<void> {
  if (loading) return loading;
  loading = (async (): Promise<void> => {
    if (typeof document === 'undefined' || typeof FontFace === 'undefined' || !('fonts' in document)) return;
    const results = await Promise.allSettled([loadFace(galmuri11Url, '400'), loadFace(galmuri11BoldUrl, '700')]);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.warn('[ui] Galmuri11 폰트를 불러오지 못해 대체 글꼴을 사용합니다.', result.reason);
      }
    }
  })().catch(() => undefined);
  return loading;
}
