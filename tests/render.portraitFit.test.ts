/**
 * LD 포트레이트 표시 배율(R3-04) 회귀 테스트.
 * #ui-layer 는 캔버스(Scale.FIT)와 같은 연속 배율로 커지므로, 허브 LD(원본의 디자인 2배)는 기기 픽셀 정수 배율
 * k = floor(맞춤 배율 × UI 배율 × devicePixelRatio) 로 그려 텍셀 폭을 고르게 하고 프레임 가운데에 둔다.
 * 결과(1배)·HUD(0.5배)는 기본값('auto')에서 예전처럼 프레임을 꽉 채운다.
 * 원본 크기는 JSON meta.art.ldPortraitPx, 캔버스 크기는 computeLayout(rules) 에서 읽는다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { computeLayout } from '../src/config/layout';
import type { UiScaleInfo } from '../src/ui/UIRoot';
import {
  PORTRAIT_PIXEL_SCALE,
  computePortraitFit,
  snapDesignLength,
  snapPortraitFit,
  type PortraitFit,
} from '../src/ui/PortraitFrame';

/** node:fs 중 이 테스트가 쓰는 부분만 (tsconfig 에 @types/node 가 없어 필요한 모양만 적어 둔다) */
interface NodeFsLike {
  readFileSync(path: URL, encoding: 'utf8'): string;
}
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as NodeFsLike;

const data = raw as unknown as GameData;
const [NAT_W, NAT_H] = data.meta.art.ldPortraitPx;
const LAYOUT = computeLayout(data.meta.rules);
/** 프레임 폭 (HubView 384 · ResultOverlay 192 · HudView 96 = 원본의 2배 · 1배 · 0.5배), 세로는 3:4 */
const FRAMES = {
  hub: { w: NAT_W * 2, h: NAT_H * 2 },
  result: { w: NAT_W, h: NAT_H },
  hud: { w: NAT_W / 2, h: NAT_H / 2 },
} as const;
const EPS = 1e-6;

/** 창 크기 → Scale.FIT 배율 (캔버스 = computeLayout 크기) */
function fitScale(winW: number, winH: number): number {
  return Math.min(winW / LAYOUT.width, winH / LAYOUT.height);
}

/** 대표 창 크기·devicePixelRatio (리뷰에서 텍셀 폭이 어긋났던 1366·1536·1920×960·1440@2 포함) */
const SCREENS: ReadonlyArray<{ label: string; screen: UiScaleInfo }> = [
  [1280, 720, 1],
  [1366, 768, 1],
  [1536, 864, 1],
  [1600, 900, 1],
  [1920, 1080, 1],
  [1920, 960, 1],
  [2560, 1440, 1],
  [1024, 576, 1],
  [800, 600, 1],
  [1536, 864, 1.25],
  [1366, 768, 1.5],
  [1280, 720, 2],
  [1440, 900, 2],
  [1536, 864, 2],
].map(([w, h, d]) => ({ label: `${w}x${h}@${d}`, screen: { scale: fitScale(w, h), devicePixelRatio: d } }));

describe('허브 LD 포트레이트: 기기 픽셀 정수 배율', () => {
  it('모든 대표 화면에서 텍셀 = 기기 픽셀 k 개(정수), 프레임 안에 들어가는 가장 큰 k, 가운데 정렬', () => {
    const { w: fw, h: fh } = FRAMES.hub;
    for (const { label, screen } of SCREENS) {
      const unit = screen.scale * screen.devicePixelRatio;
      const fit = computePortraitFit(fw, fh, NAT_W, NAT_H, screen);
      const k = Math.floor((fw / NAT_W) * unit + EPS);
      expect({ label, mode: fit.mode, k: fit.devicePxPerTexel }).toEqual({ label, mode: 'integer', k });
      expect(Number.isInteger(fit.devicePxPerTexel)).toBe(true);
      // 원본 1텍셀이 정확히 k 기기 픽셀
      expect((fit.width / NAT_W) * unit).toBeCloseTo(k, 9);
      expect((fit.height / NAT_H) * unit).toBeCloseTo(k, 9);
      // 프레임을 넘지 않고, k + 1 이면 넘친다
      expect(fit.width).toBeLessThanOrEqual(fw + EPS);
      expect(fit.height).toBeLessThanOrEqual(fh + EPS);
      expect(((k + 1) / unit) * NAT_W).toBeGreaterThan(fw + EPS);
      expect(fit.x).toBeCloseTo((fw - fit.width) / 2, 9);
      expect(fit.y).toBeCloseTo((fh - fit.height) / 2, 9);
    }
  });

  it('1280×720 과 그 정수배 화면에서는 예전처럼 프레임을 꽉 채운다', () => {
    const { w: fw, h: fh } = FRAMES.hub;
    for (const screen of [
      { scale: 1, devicePixelRatio: 1 },
      { scale: fitScale(1920, 1080), devicePixelRatio: 1 },
      { scale: 1, devicePixelRatio: 2 },
      { scale: fitScale(2560, 1440), devicePixelRatio: 1 },
      { scale: fitScale(1536, 864), devicePixelRatio: 1.25 },
    ]) {
      const fit = computePortraitFit(fw, fh, NAT_W, NAT_H, screen);
      expect(fit.mode).toBe('integer');
      expect(fit.width).toBeCloseTo(fw, 9);
      expect(fit.height).toBeCloseTo(fh, 9);
      expect(fit.x).toBeCloseTo(0, 9);
    }
  });

  it('정수배가 아닌 화면은 조금 작아진다 (1366×768 은 약 94%, 1920×960 은 75%)', () => {
    const { w: fw, h: fh } = FRAMES.hub;
    const at1366 = computePortraitFit(fw, fh, NAT_W, NAT_H, { scale: fitScale(1366, 768), devicePixelRatio: 1 });
    expect(at1366.devicePxPerTexel).toBe(2);
    // 2 텍셀 = 2 기기 px → 디자인 px 로는 2 / 1.0667 (FIT 은 세로 768/720 에 맞춘다)
    expect(at1366.width / fw).toBeCloseTo(1 / fitScale(1366, 768), 9);
    expect(at1366.width / fw).toBeCloseTo(0.9375, 9);
    const at1920x960 = computePortraitFit(fw, fh, NAT_W, NAT_H, { scale: fitScale(1920, 960), devicePixelRatio: 1 });
    expect(at1920x960.devicePxPerTexel).toBe(2);
    expect(at1920x960.width / fw).toBeCloseTo(0.75, 9);
  });

  it('부동소수 오차로 k 가 하나 내려가지 않는다 (2 × 1.2 × 1.25 = 3)', () => {
    const fit = computePortraitFit(FRAMES.hub.w, FRAMES.hub.h, NAT_W, NAT_H, { scale: 1.2, devicePixelRatio: 1.25 });
    expect(fit.devicePxPerTexel).toBe(3);
  });

  it("'fill' 을 고르면 허브도 프레임을 꽉 채운다", () => {
    const fit = computePortraitFit(FRAMES.hub.w, FRAMES.hub.h, NAT_W, NAT_H, { scale: fitScale(1366, 768), devicePixelRatio: 1 }, 'fill');
    expect(fit).toMatchObject({ mode: 'fill', x: 0, y: 0, width: FRAMES.hub.w, height: FRAMES.hub.h });
  });
});

describe('결과·HUD 포트레이트: 기본은 꽉 채움', () => {
  it("'auto' 에서 맞춤 배율이 autoIntegerMinFit 보다 작으면 꽉 채운다", () => {
    expect(FRAMES.result.w / NAT_W).toBeLessThan(PORTRAIT_PIXEL_SCALE.autoIntegerMinFit);
    for (const { label, screen } of SCREENS) {
      for (const frame of [FRAMES.result, FRAMES.hud]) {
        const fit = computePortraitFit(frame.w, frame.h, NAT_W, NAT_H, screen);
        expect({ label, mode: fit.mode, w: fit.width, h: fit.height }).toEqual({ label, mode: 'fill', w: frame.w, h: frame.h });
      }
    }
  });

  it("결과를 'integer' 로 강제하면 1920×1080 에서 2/3 크기로 줄어든다 (기본을 꽉 채움으로 둔 이유)", () => {
    const fit = computePortraitFit(FRAMES.result.w, FRAMES.result.h, NAT_W, NAT_H, { scale: fitScale(1920, 1080), devicePixelRatio: 1 }, 'integer');
    expect(fit.mode).toBe('integer');
    expect(fit.devicePxPerTexel).toBe(1);
    expect(fit.width / FRAMES.result.w).toBeCloseTo(2 / 3, 9);
  });

  it("'integer' 라도 기기 픽셀 1배가 안 들어가면(HUD 1280×720) 꽉 채움으로 물러난다", () => {
    const fit = computePortraitFit(FRAMES.hud.w, FRAMES.hud.h, NAT_W, NAT_H, { scale: 1, devicePixelRatio: 1 }, 'integer');
    expect(fit).toMatchObject({ mode: 'fill', width: FRAMES.hud.w, height: FRAMES.hud.h });
  });

  it('잘못된 입력은 프레임 크기 그대로 꽉 채움', () => {
    const screen = { scale: 1, devicePixelRatio: 1 };
    for (const fit of [
      computePortraitFit(0, 512, NAT_W, NAT_H, screen),
      computePortraitFit(384, 512, 0, NAT_H, screen),
      computePortraitFit(384, 512, NAT_W, NAT_H, { scale: Number.NaN, devicePixelRatio: 1 }),
      computePortraitFit(384, 512, NAT_W, NAT_H, { scale: 1, devicePixelRatio: 0 }),
    ]) {
      expect(fit.mode).toBe('fill');
      expect(fit.x).toBe(0);
      expect(fit.y).toBe(0);
    }
  });
});

describe('기기 픽셀 경계 맞춤', () => {
  const positions = [0, 0.5, 13.37, 160.25, 427.999, 1023.6];

  it("'integer' 배치의 왼쪽 위 모서리를 가장 가까운 기기 픽셀 경계로 옮긴다 (크기는 그대로)", () => {
    for (const { label, screen } of SCREENS) {
      const unit = screen.scale * screen.devicePixelRatio;
      const fit = computePortraitFit(FRAMES.hub.w, FRAMES.hub.h, NAT_W, NAT_H, screen);
      for (const px of positions) {
        for (const py of positions) {
          const snapped = snapPortraitFit(fit, px, py, screen);
          const devX = px + snapped.x * unit;
          const devY = py + snapped.y * unit;
          expect({ label, x: Math.abs(devX - Math.round(devX)) < 1e-6, y: Math.abs(devY - Math.round(devY)) < 1e-6 }).toEqual({
            label,
            x: true,
            y: true,
          });
          expect(Math.abs(snapped.x - fit.x) * unit).toBeLessThanOrEqual(0.5 + 1e-9);
          expect(Math.abs(snapped.y - fit.y) * unit).toBeLessThanOrEqual(0.5 + 1e-9);
          expect([snapped.width, snapped.height, snapped.devicePxPerTexel]).toEqual([fit.width, fit.height, fit.devicePxPerTexel]);
        }
      }
    }
  });

  it("'fill' 이나 위치를 모르면 그대로 둔다", () => {
    const screen = { scale: fitScale(1366, 768), devicePixelRatio: 1 };
    const fill: PortraitFit = computePortraitFit(FRAMES.result.w, FRAMES.result.h, NAT_W, NAT_H, screen);
    expect(snapPortraitFit(fill, 10.3, 20.7, screen)).toEqual(fill);
    const integer = computePortraitFit(FRAMES.hub.w, FRAMES.hub.h, NAT_W, NAT_H, screen);
    expect(snapPortraitFit(integer, Number.NaN, 0, screen)).toEqual(integer);
  });

  it('말하는 중 들어 올림은 기기 픽셀 정수(최소 1)이고, 기본값은 ui.css 의 var(--portrait-lift) 기본값과 같다', () => {
    const lift = PORTRAIT_PIXEL_SCALE.speakingLiftPx;
    for (const { screen } of SCREENS) {
      const unit = screen.scale * screen.devicePixelRatio;
      const snapped = snapDesignLength(lift, screen);
      expect(Math.abs(snapped * unit - Math.round(snapped * unit))).toBeLessThan(1e-9);
      expect(Math.abs(snapped * unit - lift * unit)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
    expect(snapDesignLength(0.1, { scale: 1, devicePixelRatio: 1 })).toBe(1);
    const css = fs.readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');
    expect(css).toContain(`var(--portrait-lift, ${lift}px)`);
  });
});
