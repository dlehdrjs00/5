/** UI 전용 LD 원본 목록. 경로는 public/assets 기준, bbox는 우측·하단 미포함. */
export interface ExpressionFile {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly bbox: readonly [number, number, number, number];
}

export type ExpressionRegistry = Readonly<Record<string, Readonly<Record<string, ExpressionFile>>>>;
export const DEFAULT_EXPRESSION = 'default';

const soha = { width: 192, height: 256, bbox: [18, 4, 174, 256] } as const;
const yeonha = { width: 192, height: 256, bbox: [26, 4, 166, 256] } as const;

// 기본 2장은 기존 Phaser 텍스처를 사용한다. 추가 키는 이 목록에서만 로드한다.
export const EXPRESSION_REGISTRY: ExpressionRegistry = {
  soha: {
    default: {
      ...soha, path: 'portraits/soha_ld_default.png', bytes: 68404,
      sha256: '63d00e111ec702c3179cc2c8009b3692251eb991b4522b2ced8e0ad2c80fdc2e',
    },
    wink: {
      ...soha, path: 'portraits/soha_ld_wink.png', bytes: 68603,
      sha256: '42af33ea6dff28b4fdd7882393eec83e9a6ff810ab1af2f8b4375d835ad486ec',
    },
    flustered: {
      ...soha, path: 'portraits/soha_ld_flustered.png', bytes: 68625,
      sha256: '4b6a1ee5bd838b6d69d9fb08d1246be4c62134613b2f9cb91f9f0e203e90a57f',
    },
  },
  yeonha: {
    default: {
      ...yeonha, path: 'portraits/yeonha_ld_default.png', bytes: 54431,
      sha256: '3553646affe26f4d5f1fde8ac69f888b19acf5d9deca4323269921dea4856126',
    },
    smile: {
      ...yeonha, path: 'portraits/yeonha_ld_smile.png', bytes: 54375,
      sha256: '46c94534af32c0af7fa73282e2b706f6f6f87b675a4325bfdec955025e5e03d0',
    },
    shy: {
      ...yeonha, path: 'portraits/yeonha_ld_shy.png', bytes: 54467,
      sha256: 'bce89a86e8dd8d079c30d0f977bd698204dbd2d3f8cba1db1cb3e3390b40a5f5',
    },
  },
};
