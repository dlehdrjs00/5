import { describe, expect, it } from 'vitest';
import { ASSET_FILE_MAP, WALK_SHEET_AXIS_X, sdAnimations } from '../src/systems/AssetManifest';

const fs = 'node:fs';
const zlib = 'node:zlib';
const { readFileSync } = await import(/* @vite-ignore */ fs) as { readFileSync(path: URL): Uint8Array };
const { inflateSync } = await import(/* @vite-ignore */ zlib) as { inflateSync(b: Uint8Array): Uint8Array };
const key = 'sd.yeonha';
const png = readFileSync(new URL('../public/assets/' + ASSET_FILE_MAP[key], import.meta.url));

/** 128×32 RGBA 시트에서 행 필터를 풀어 알파 채널만 읽는다. */
function alphaMask(): Uint8Array {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([view.getUint32(16), view.getUint32(20), ...png.subarray(24, 29)]).toEqual([128, 32, 8, 6, 0, 0, 0]);
  const payload = new Uint8Array(png.length);
  let size = 0;
  for (let pos = 8; pos < png.length; ) {
    const length = view.getUint32(pos);
    if (String.fromCharCode(...png.subarray(pos + 4, pos + 8)) === 'IDAT') {
      payload.set(png.subarray(pos + 8, pos + 8 + length), size);
      size += length;
    }
    pos += length + 12;
  }
  const rows = inflateSync(payload.subarray(0, size));
  const stride = 128 * 4 + 1;
  expect(rows.length).toBe(stride * 32);
  const alpha = new Uint8Array(128 * 32);
  for (let i = 0; i < alpha.length; i++) {
    const x = i % 128;
    const start = Math.floor(i / 128) * stride;
    const left = x ? alpha[i - 1] : 0;
    const up = alpha[i - 128] ?? 0;
    const corner = x ? alpha[i - 129] ?? 0 : 0;
    const p = left + up - corner;
    const distances = [left, up, corner].map(v => Math.abs(p - v));
    const paeth = [left, up, corner][distances.indexOf(Math.min(...distances))];
    const predictor = [0, left, up, (left + up) >> 1, paeth][rows[start]];
    if (predictor === undefined) throw new Error('지원하지 않는 PNG 필터');
    alpha[i] = predictor + rows[start + 4 * (x + 1)];
  }
  return alpha;
}

describe('연하 SD 걷기 윤곽', () => {
  it('보정본 SHA-256을 고정한다', async () => {
    const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(png));
    expect(Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join(''))
      .toBe('91b3f87001fbcdc9ea69cfb9aafb03b0989d173424d66a38cdbfce440ca1e63e');
  });

  it('8fps 네 프레임의 몸통 축·발끝과 머리·겉옷 외곽이 일치한다', () => {
    const [, walk] = sdAnimations('yeonha', true);
    expect(walk).toMatchObject({ frameRate: 8, frames: [0, 1, 2, 3] });
    const alpha = alphaMask();
    expect(new Set(alpha)).toEqual(new Set([0, 255]));
    const profiles = walk.frames.map(frame => {
      const rows = Array.from({ length: 32 }, (_, y) =>
        Array.from({ length: 32 }, (_, x) => x).filter(x => alpha[y * 128 + frame * 32 + x]),
      );
      expect(rows[30].length).toBeGreaterThan(0);
      expect(rows[31]).toHaveLength(0);
      for (const row of rows.slice(9, 13)) {
        // 붓을 제외한 머리의 좌우 경계 중점으로 고정 몸통 축을 교차 검증한다.
        expect((Math.min(...row) + Math.max(...row) + 1) / 2).toBe(18);
      }
      // 머리 위 수환, 붓과 손의 움직임, 걸음에 따른 발 모양은 비교하지 않는다.
      return {
        right: rows.slice(6, 28).map(row => Math.max(...row)),
        leftHair: rows.slice(6, 17).map(row => Math.min(...row)),
        leftSleeve: rows.slice(21, 26).map(row => row.find(x => x >= 9)),
      };
    });
    expect(WALK_SHEET_AXIS_X[key]).toBe(18);
    for (const profile of profiles.slice(1)) expect(profile).toEqual(profiles[0]);
  });
});
