import { describe, expect, it } from 'vitest';
import { ASSET_FILE_MAP } from '../src/systems/AssetManifest';
import { EXPRESSION_REGISTRY } from '../src/ui/expressionRegistry';

// 기존 Node 테스트와 동일하게 사용하는 API만 선언한다.
const fsModule = 'node:fs';
const zlibModule = 'node:zlib';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readFileSync(path: URL): Uint8Array;
};
const { inflateSync } = (await import(/* @vite-ignore */ zlibModule)) as {
  inflateSync(bytes: Uint8Array): Uint8Array;
};

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
}

function paeth(left: number, up: number, corner: number): number {
  const p = left + up - corner;
  const a = Math.abs(p - left);
  const b = Math.abs(p - up);
  const c = Math.abs(p - corner);
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

/** 8비트 RGBA PNG에서 알파만 복원한다. bbox의 우측·하단은 미포함 좌표다. */
function alphaBounds(png: Uint8Array): number[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(String.fromCharCode(...png.subarray(12, 16))).toBe('IHDR');
  const w = view.getUint32(16);
  const h = view.getUint32(20);
  expect([w, h]).toEqual([192, 256]);
  expect([...png.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);

  const compressed = new Uint8Array(png.length);
  let size = 0;
  for (let at = 8; at < png.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === 'IDAT') {
      compressed.set(png.subarray(at + 8, at + 8 + length), size);
      size += length;
    }
    at += 12 + length;
  }
  const rows = inflateSync(compressed.subarray(0, size));
  const stride = 1 + 4 * w;
  expect(rows.length).toBe(stride * h);
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const filter = rows[y * stride];
    if (filter > 4) throw new Error(`잘못된 PNG 필터 ${filter}`);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const left = x ? alpha[i - 1] : 0;
      const up = y ? alpha[i - w] : 0;
      const corner = x && y ? alpha[i - w - 1] : 0;
      const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
      alpha[i] = rows[y * stride + 4 * (x + 1)] + predictor;
      if (!alpha[i]) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + 1);
      y1 = Math.max(y1, y + 1);
    }
  }
  return [x0, y0, x1, y1];
}

const files = Object.entries(EXPRESSION_REGISTRY).flatMap(([character, expressions]) =>
  Object.entries(expressions).map(([key, file]) => ({ character, key, file })),
);

describe('LD 표정 원본과 게임 데이터 무결성', () => {
  it('2.1-B 전투 데이터의 해시 및 기존 Phaser 매핑을 고정한다', async () => {
    const bytes = readFileSync(new URL('../src/data/sunshower_mvp.json', import.meta.url));
    expect(await sha256(bytes)).toBe('e665a18d51508b0d61a94ddf2f19e4248373b1edbc4528ce2d05e9f8fe565ca8');
    expect(ASSET_FILE_MAP).toEqual({
      'sd.soha': 'sd/soha_sd.png',
      'sd.yeonha': 'sd/yeonha_sd.png',
      'portrait.soha': 'portraits/soha_ld_default.png',
      'portrait.yeonha': 'portraits/yeonha_ld_default.png',
    });
    for (const id of ['soha', 'yeonha']) {
      expect(EXPRESSION_REGISTRY[id].default.path).toBe(ASSET_FILE_MAP['portrait.' + id]);
    }
  });

  it('기준 ZIP의 6종을 누락·복제하지 않고 새 표정을 허용한다', () => {
    expect(EXPRESSION_REGISTRY).toMatchObject({
      soha: {
        default: { sha256: '63d00e111ec702c3179cc2c8009b3692251eb991b4522b2ced8e0ad2c80fdc2e' },
        wink: { sha256: '42af33ea6dff28b4fdd7882393eec83e9a6ff810ab1af2f8b4375d835ad486ec' },
        flustered: { sha256: '4b6a1ee5bd838b6d69d9fb08d1246be4c62134613b2f9cb91f9f0e203e90a57f' },
      },
      yeonha: {
        default: { sha256: '3553646affe26f4d5f1fde8ac69f888b19acf5d9deca4323269921dea4856126' },
        smile: { sha256: '46c94534af32c0af7fa73282e2b706f6f6f87b675a4325bfdec955025e5e03d0' },
        shy: { sha256: 'bce89a86e8dd8d079c30d0f977bd698204dbd2d3f8cba1db1cb3e3390b40a5f5' },
      },
    });
    expect(new Set(files.map(({ file }) => file.sha256)).size).toBe(files.length);
  });

  it.each(files)('$character.$key PNG의 바이트, SHA-256, RGBA 규격, 알파 경계와 하단을 확인한다', async ({ file }) => {
    const bytes = readFileSync(new URL('../public/assets/' + file.path, import.meta.url));
    expect([file.width, file.height]).toEqual([192, 256]);
    expect(bytes.byteLength).toBe(file.bytes);
    expect(await sha256(bytes)).toBe(file.sha256);
    const bbox = alphaBounds(bytes);
    expect(bbox).toEqual(file.bbox);
    expect(bbox[3]).toBe(256);
  });
});
