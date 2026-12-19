/**
 * 허브 배경 — 물거울 찻집 (HubScene 의 캔버스 월드 레이어).
 *
 * 월드 = 캔버스 ÷ layout.world.zoom (1280×720 ÷ 2 → 640×360). 화면 구성(뒤 → 앞):
 *  - 창밖: 하늘 띠·해·무지개·구름·수상도시 지붕 위로 여우비(vfxRain)가 내린다 (벽의 창 구멍으로만 보인다)
 *  - 뒷벽: 한지 창살 벽(hubWall) + 들보·기둥·굽도리, 가운데 큰 창과 창턱, 창으로 든 햇살
 *  - 마루(hubFloor): 가운데 큰 물거울(hubMirror) — 출발 준비가 된 선택 캐릭터가 왼쪽 곁에 선다
 *    (거울빛 = 선택 캐릭터 palette.accent), 거울 오른쪽 찻상(hubTeaTable)+찻김 앞을 남는 캐릭터(keeper)가 지킨다
 *  - 소품: 들보에 매달려 흔들리는 청사초롱(hubLantern), 벽 밑·마루 끝의 수국(hubHydrangea)
 *  - 앞쪽 연못(hubWater): 수면 아래로 거울 미궁(던전 바닥·문)이 거꾸로 비치고, 여우비가 떨어져 물무늬·반짝임
 * DOM UI 가 좌우 포트레이트(384×512)와 하단(대화창·출격 안내)을 덮으므로 핵심(창·거울·찻상·두 캐릭터)은
 * 두 포트레이트 사이 가운데 위쪽(월드 x ≈ W×0.32~0.68, 하단 안내 위)에 모은다.
 *
 * - 모든 배치는 월드 크기와 rules.tilePx 비율로 계산한다 (게임 규칙 수치가 아닌 표시용 배치 값).
 * - 캐릭터·마스코트·색은 데이터(hub.selectableIds, characters[].palette/stats/mascot)에서 읽는다.
 *   들보·기둥·창틀·마루 끝(나무), 연못 반영·물무늬, 초롱 불빛, 거울 기본 빛은 environmentColors(data)
 *   — 캐릭터 색에서 파생한 환경 팔레트 — 를 쓰고, 창밖 하늘·구름·지붕만 연출 전용 HUB_COLORS 를 쓴다.
 * - 순수 장식이다. 게임 상태를 바꾸지 않으며 Math.random 은 파티클·물무늬 같은 장식에만 쓴다.
 */
import * as Phaser from 'phaser';
import type { CharacterDef, GameData } from '../types/gameData';
import type { ScreenLayout } from '../config/layout';
import { AnimKeys, SpriteFrames, TextureKeys } from '../systems/textureKeys';
import {
  FALLBACK_COLORS,
  HUB_COLORS,
  RENDER_COLORS,
  environmentColors,
  hexToNumber,
  lightenColor,
  toRgb,
  type EnvironmentColors,
} from './colors';
import { HUB_DEPTH, hubPropDepth } from './depth';
import { MascotFollower } from './MascotFollower';
import { SD_FOOT_ROW, faceSd, frameSize, loadedSdAxis, playLoop, resolveTexture, textureOr } from './textures';

type Emitter = Phaser.GameObjects.Particles.ParticleEmitter;
type ZoneSource = Phaser.Types.GameObjects.Particles.RandomZoneSource;

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 캐릭터가 서는 자리 (발끝 좌표) */
interface Spot {
  x: number;
  y: number;
  facingLeft: boolean;
}

/** 월드 크기 비율로 계산한 배치 */
interface HubGeometry {
  /** 벽과 마루의 경계 y */
  wallBottom: number;
  /** 마루 끝(연못 시작) y */
  pondTop: number;
  window: Rect;
  mirror: {
    x: number;
    /** 거울 중심 y */
    cy: number;
    /** 받침 다리 발끝 y (깊이 정렬 기준) */
    baseY: number;
    halfW: number;
    halfH: number;
    /** 거울면 타원 반지름 */
    surfaceRx: number;
    surfaceRy: number;
  };
  table: { x: number; baseY: number; halfW: number; h: number };
  lanternXs: number[];
  pillarXs: number[];
  /** 수국 덤불 (아래쪽 중심) */
  bushes: Point[];
  /** 선택 캐릭터 — 거울 곁 (거울을 바라본다) */
  mirrorSpot: Spot;
  /** 남는 캐릭터 — 찻상 곁 */
  keeperSpot: Spot;
  /** 찻상 곁 나머지 자리 (선택 전 / 추가 캐릭터) */
  sideSpots: Spot[];
  /** 거울을 가로질러 걸을 때 돌아가는 앞쪽 통로 y */
  frontLaneY: number;
}

interface HubCharacter {
  def: CharacterDef;
  bodyAxis: number | null;
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Image;
  /** 선택 표시: 발밑 물빛 고리 */
  ring: Phaser.GameObjects.Image;
  mascot: MascotFollower;
  textureKey: string;
  idleKey: string;
  walkKey: string;
  /** 걷기 속도(px/s) */
  speed: number;
  x: number;
  y: number;
  path: Point[];
  facingLeft: boolean;
  restFacingLeft: boolean;
  selected: boolean;
  ringAlpha: number;
}

interface Lantern {
  image: Phaser.GameObjects.Image;
  /** 흔들림 위상 (0..1) */
  phase: number;
  /** 매단 끝에서 초롱 몸통 중심까지 거리 */
  bodyOffset: number;
}

interface Ripple {
  x: number;
  y: number;
  age: number;
  life: number;
  maxR: number;
}

interface Cloud {
  /** 출발 위치 비율 (0..1) */
  start: number;
  /** 창 높이 비율 */
  y: number;
  r: number;
  speed: number;
}

/** 한 프레임 dt 상한(ms) — 탭 전환 후 복귀 등에서 순간이동하지 않게 */
const MAX_FRAME_DT_MS = 100;
/** 거울 표시 배율 (캔버스 px 기준 정수 배율. 화면에서는 FIT 배율이 곱해져 1280×720 과 그 정수배 창에서만 정수배) */
const MIRROR_SCALE = 2;
/** 거울 받침 다리 높이 */
const MIRROR_LEG_PX = 6;
/** 거울면 타원 = 거울 반폭·반높이 × 이 비율 (테두리 안쪽) */
const MIRROR_SURFACE_RATIO = { x: 0.84, y: 0.79 } as const;
/** 허브 안 걷기 속도 = stats.speed × 이 값 (실내라 천천히 — 연출 값) */
const HUB_WALK_SPEED_SCALE = 0.6;
/** SD 발끝 위치 (32px 프레임에서 30px 줄) */
const SD_FEET_ORIGIN_Y = 0.94;
/** 몸 중심 ≈ 발끝 위 6px (마스코트 오프셋 기준점 — 던전의 플레이어 좌표와 같은 의미) */
const BODY_ABOVE_FEET_PX = 6;
/** 구조물 두께 */
const BEAM_PX = 8;
const PILLAR_PX = 8;
const BASEBOARD_PX = 6;
const WINDOW_FRAME_PX = 4;
const SILL_PX = 6;
const MULLION_PX = 2;
/** 창 칸 수 (세로 창살로 나뉨) */
const WINDOW_PANES = 3;
/** 마루 끝 말뚝 간격 */
const POST_SPACING_PX = 96;
/** 초롱 흔들림 */
const LANTERN_SWAY_DEG = 3;
const LANTERN_SWAY_PERIOD_MS = 2600;
const LANTERN_FLICKER_PERIOD_MS = 230;
/** 연못 흐름 / 수면 아래 반영 */
const WATER_FLOW_PX_PER_MS = 0.008;
const WATER_SWAY_PX = 1.5;
const WATER_SWAY_PERIOD_MS = 2100;
const REFLECTION_DRIFT_PX_PER_MS = 0.004;
const REFLECTION_ALPHA = 0.14;
const GATE_REFLECTION_ALPHA = 0.3;
const GATE_WOBBLE = { scale: 0.06, periodMs: 430, bobPx: 0.8, bobPeriodMs: 610 } as const;
/** 물무늬 */
const RIPPLE_MAX = 28;
const RIPPLE_LIFE_MS = { min: 650, max: 1050 } as const;
const RIPPLE_RADIUS_PX = { min: 4, max: 8 } as const;
/** 여우비 */
const WINDOW_RAIN_SPEED = { min: 250, max: 320 } as const;
const RAIN_ANGLE_DEG = { min: 98, max: 102 } as const;
/** 빗줄기 그림(+Y 방향)을 낙하 방향(≈100°)에 맞추는 회전 */
const RAIN_ROTATE_DEG = 10;
const FRONT_RAIN_SPEED = { min: 230, max: 290 } as const;
/** 햇살 맥동 */
const SUNBEAM = { base: 0.075, swing: 0.025, periodMs: 5200 } as const;
/** 거울빛 */
const MIRROR_GLOW = { base: 0.12, swing: 0.06, periodMs: 2400, colorTauMs: 220, idleStrength: 0.5 } as const;
/** 선택 고리 */
const SELECT_RING = { alpha: 0.5, swing: 0.2, periodMs: 1400, fadeTauMs: 160, scaleX: 0.9, scaleY: 0.36 } as const;
/** 구름 */
const CLOUDS: readonly Cloud[] = [
  { start: 0.08, y: 0.2, r: 7, speed: 0.0042 },
  { start: 0.52, y: 0.36, r: 5, speed: 0.0055 },
  { start: 0.86, y: 0.12, r: 6, speed: 0.0035 },
];

export class HubBackdrop {
  private readonly scene: Phaser.Scene;
  private readonly data: Readonly<GameData>;
  private readonly worldW: number;
  private readonly worldH: number;
  private readonly tile: number;
  private readonly geo: HubGeometry;
  /** 찻집 구조물·연못·초롱·거울 기본 빛 — 데이터 색에서 파생한 환경 팔레트 */
  private readonly env: EnvironmentColors;

  /** destroy() 때 일괄 정리할 게임 오브젝트 (파티클 이미터 포함) */
  private readonly objects: Phaser.GameObjects.GameObject[] = [];
  private readonly characters = new Map<string, HubCharacter>();
  private readonly lanterns: Lantern[] = [];
  private readonly ripples: Ripple[] = [];

  /** 구름 하나당 한 번만 그린 Graphics — 매 프레임 위치만 옮긴다 (CLOUDS 와 같은 순서) */
  private readonly cloudShapes: Phaser.GameObjects.Graphics[] = [];
  private sunbeams!: Phaser.GameObjects.Graphics;
  private water!: Phaser.GameObjects.TileSprite;
  private reflection: Phaser.GameObjects.TileSprite | null = null;
  private gateReflection: Phaser.GameObjects.Image | null = null;
  private gateBaseY = 0;
  private waterFx!: Phaser.GameObjects.Graphics;
  private waterGlow!: Phaser.GameObjects.Graphics;
  private lanternGlow!: Phaser.GameObjects.Graphics;
  private mirrorGlow!: Phaser.GameObjects.Graphics;
  private mirrorAura!: Phaser.GameObjects.Graphics;
  private mirrorSparkle!: Emitter;

  /** 거울빛 색 (실수 채널로 보간 — 반올림 정체 방지) */
  private readonly mirrorRgb: [number, number, number];
  private mirrorTargetRgb: [number, number, number];
  private mirrorStrength: number = MIRROR_GLOW.idleStrength;
  private mirrorTargetStrength: number = MIRROR_GLOW.idleStrength;

  private timeMs = 0;
  /** 첫 setCharacters 는 즉시 배치, 이후는 걸어서 이동 */
  private laidOut = false;
  private lastSelectedId: string | null = null;
  private lastKeeperId: string | null = null;
  private destroyed = false;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>, layout: ScreenLayout) {
    this.scene = scene;
    this.data = data;
    const zoom = layout.world.zoom > 0 ? layout.world.zoom : 1;
    this.worldW = Math.round(layout.width / zoom);
    this.worldH = Math.round(layout.height / zoom);
    this.tile = Math.max(1, data.meta.rules.tilePx);
    this.env = environmentColors(data);

    const cam = scene.cameras.main;
    cam.setViewport(0, 0, layout.width, layout.height);
    cam.setZoom(zoom);
    cam.centerOn(this.worldW / 2, this.worldH / 2);
    cam.setRoundPixels(true);
    cam.setBackgroundColor(RENDER_COLORS.hubBg);

    this.mirrorRgb = toRgb(this.env.mirrorNeutral);
    this.mirrorTargetRgb = toRgb(this.env.mirrorNeutral);

    this.geo = this.computeGeometry();
    this.buildOutside();
    this.buildShell();
    this.buildSunbeams();
    this.buildPond();
    this.buildLanterns();
    this.buildBushes();
    this.buildMirror();
    this.buildTeaTable();
    this.buildCharacters();
    // setCharacters 전까지는 모두 찻상 곁에 둔다 (첫 setCharacters 는 그 자리에서 바로 배치)
    this.assign(null, null, true);
    this.update(0);

    // 씬이 destroy() 호출 없이 종료되어도 남는 오브젝트가 없게 (중복 호출은 무시된다)
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  /**
   * 선택 캐릭터(거울 곁, 출발 준비)와 찻집지기(찻상 곁)를 정한다.
   * 둘 다 null 이면 모두 찻상 곁. 같은 id 를 주면 선택이 우선한다.
   * 첫 호출은 즉시 배치, 이후 호출은 새 자리로 걸어간다.
   */
  setCharacters(selectedId: string | null, keeperId: string | null): void {
    if (this.destroyed) return;
    // 같은 값으로 매 프레임 불러도 경로를 다시 짜지 않는다
    if (this.laidOut && selectedId === this.lastSelectedId && keeperId === this.lastKeeperId) return;
    this.lastSelectedId = selectedId;
    this.lastKeeperId = keeperId;
    this.assign(selectedId, keeperId, !this.laidOut);
    this.laidOut = true;
  }

  /** 매 프레임 (dtMs = 프레임 경과 시간) */
  update(dtMs: number): void {
    if (this.destroyed) return;
    const dt = Math.min(MAX_FRAME_DT_MS, Math.max(0, Number.isFinite(dtMs) ? dtMs : 0));
    this.timeMs += dt;
    const t = this.timeMs;
    this.updateClouds(t);
    this.updateLanterns(t);
    this.sunbeams.setAlpha(SUNBEAM.base + SUNBEAM.swing * Math.sin((t / SUNBEAM.periodMs) * Math.PI * 2));
    this.updateWater(t);
    this.updateRipples(dt);
    this.updateMirror(t, dt);
    for (const c of this.characters.values()) this.updateCharacter(c, t, dt);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    for (const c of this.characters.values()) c.mascot.destroy();
    this.characters.clear();
    for (const o of this.objects) o.destroy();
    this.objects.length = 0;
    this.cloudShapes.length = 0;
    this.lanterns.length = 0;
    this.ripples.length = 0;
  }

  // -------------------------------------------------------------------------
  // 배치
  // -------------------------------------------------------------------------

  private computeGeometry(): HubGeometry {
    const W = this.worldW;
    const H = this.worldH;
    const T = this.tile;
    const snap = (v: number): number => Math.round(v / T) * T;

    const wallBottom = Math.max(T * 6, snap(H * 0.4));
    const pondTop = Math.min(H - T * 2, Math.max(wallBottom + T * 6, snap(H * 0.845)));
    const floorH = pondTop - wallBottom;

    const winW = Math.max(T * 4, snap(W * 0.3));
    const win: Rect = {
      x: snap((W - winW) / 2),
      y: T,
      w: winW,
      h: Math.max(T * 2, wallBottom - T * 3),
    };

    const mirrorSize = frameSize(this.scene, TextureKeys.hubMirror, 64, 48);
    const halfW = (mirrorSize.w * MIRROR_SCALE) / 2;
    const halfH = (mirrorSize.h * MIRROR_SCALE) / 2;
    // 거울은 창 가운데에서 한 칸 왼쪽 — 오른쪽에 찻상이 포트레이트에 가리지 않고 들어갈 자리를 낸다
    const mirrorX = Math.round(W / 2) - T;
    const mirrorBase = wallBottom + Math.round(floorH * 0.62);
    const mirrorCy = mirrorBase - MIRROR_LEG_PX - halfH;

    const tableSize = frameSize(this.scene, TextureKeys.hubTeaTable, 48, 32);
    const tableX = Math.round(W / 2 + W * 0.125);
    const tableBase = wallBottom + Math.round(floorH * 0.36);
    const tableHalfW = tableSize.w / 2;

    return {
      wallBottom,
      pondTop,
      window: win,
      mirror: {
        x: mirrorX,
        cy: mirrorCy,
        baseY: mirrorBase,
        halfW,
        halfH,
        surfaceRx: halfW * MIRROR_SURFACE_RATIO.x,
        surfaceRy: halfH * MIRROR_SURFACE_RATIO.y,
      },
      table: { x: tableX, baseY: tableBase, halfW: tableHalfW, h: tableSize.h },
      lanternXs: [Math.round(W * 0.15), win.x - T, win.x + win.w + T, Math.round(W * 0.85)],
      pillarXs: [0, snap(W * 0.25), W - snap(W * 0.25) - PILLAR_PX, W - PILLAR_PX],
      bushes: [
        { x: win.x - T * 3, y: wallBottom + 6 },
        { x: win.x + win.w + T * 3, y: wallBottom + 6 },
        { x: Math.round(T * 1.5), y: pondTop + 4 },
        { x: Math.round(W * 0.2), y: pondTop + 6 },
        { x: W - Math.round(W * 0.2), y: pondTop + 6 },
        { x: W - Math.round(T * 1.5), y: pondTop + 4 },
      ],
      mirrorSpot: { x: Math.round(mirrorX - halfW - 10), y: mirrorBase + 2, facingLeft: false },
      // 찻상 바로 앞. 왼쪽을 볼 때 보슬의 꼬리까지 오른쪽 LD 카드 안쪽에 들어오도록 여유를 둔다.
      keeperSpot: { x: tableX + 8, y: tableBase + 16, facingLeft: true },
      sideSpots: [
        { x: tableX - 14, y: tableBase + 18, facingLeft: false },
        { x: tableX - 2, y: tableBase + 34, facingLeft: false },
        { x: tableX + 22, y: tableBase + 36, facingLeft: true },
      ],
      // 하단 출격 안내(캔버스 y 520~) 위로 지나가게 거울 받침 바로 앞
      frontLaneY: Math.min(pondTop - 14, mirrorBase + 14),
    };
  }

  /** 오브젝트를 정리 목록에 넣고 그대로 돌려준다 */
  private track<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.objects.push(o);
    return o;
  }

  // -------------------------------------------------------------------------
  // 창밖 (하늘·해·무지개·구름·지붕·여우비)
  // -------------------------------------------------------------------------

  private buildOutside(): void {
    const scene = this.scene;
    const win = this.geo.window;

    const sky = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.sky);
    const bands = HUB_COLORS.sky;
    const bandH = win.h / Math.max(1, bands.length);
    bands.forEach((c, i) => {
      sky.fillStyle(c, 1);
      sky.fillRect(win.x - 2, Math.floor(win.y + i * bandH), win.w + 4, Math.ceil(bandH) + 1);
    });
    // 해와 햇무리
    const sunX = win.x + win.w * 0.78;
    const sunY = win.y + win.h * 0.26;
    sky.fillStyle(HUB_COLORS.sunGlow, 0.25);
    sky.fillCircle(sunX, sunY, 20);
    sky.fillStyle(HUB_COLORS.sunGlow, 0.45);
    sky.fillCircle(sunX, sunY, 12);
    sky.fillStyle(HUB_COLORS.sun, 1);
    sky.fillCircle(sunX, sunY, 7);
    // 여우비 무지개 (해 반대편)
    const rbX = win.x + win.w * 0.32;
    const rbY = win.y + win.h * 1.05;
    const rbR = win.w * 0.42;
    HUB_COLORS.rainbow.forEach((c, i) => {
      sky.lineStyle(2, c, 0.22);
      sky.beginPath();
      sky.arc(rbX, rbY, rbR - i * 2, Math.PI, Math.PI * 2, false);
      sky.strokePath();
    });

    // 구름 모양은 한 번만 그리고(원점 기준) 매 프레임 위치만 옮긴다 — 매 프레임 clear/fill 하지 않는다
    for (const c of CLOUDS) {
      const g = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.clouds);
      g.fillStyle(HUB_COLORS.cloudShade, 0.9);
      g.fillEllipse(0, c.r * 0.45, c.r * 3.2, c.r * 1.1);
      g.fillStyle(HUB_COLORS.cloud, 0.92);
      g.fillCircle(0, 0, c.r);
      g.fillCircle(c.r * 0.95, c.r * 0.25, c.r * 0.75);
      g.fillCircle(-c.r * 0.95, c.r * 0.3, c.r * 0.65);
      this.cloudShapes.push(g);
    }

    // 수상도시 지붕 실루엣 + 물길
    const roofs = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.roofs);
    const bottom = win.y + win.h;
    let i = 0;
    for (let x = win.x - 12; x < win.x + win.w + 16; x += 30, i++) {
      this.drawRoof(roofs, x, bottom - 12 - ((i * 3) % 4), 11 + ((i * 7) % 5), 8 + ((i * 5) % 4), HUB_COLORS.roofFar);
    }
    i = 0;
    for (let x = win.x + 8; x < win.x + win.w + 24; x += 52, i++) {
      this.drawRoof(roofs, x, bottom - 4, 18 + ((i * 5) % 6), 12, HUB_COLORS.roofNear);
    }
    roofs.fillStyle(HUB_COLORS.cityWater, 1);
    roofs.fillRect(win.x - 4, bottom - 4, win.w + 8, 4);

    // 창밖 여우비: 창 위쪽(벽 뒤)에서 생겨 창을 가로질러 떨어진다
    const rainKey = textureOr(scene, TextureKeys.vfxRain, { width: 2, height: 8, color: HUB_COLORS.rain, shape: 'rect' });
    const fallMs = ((win.h + 16) / WINDOW_RAIN_SPEED.min) * 1000;
    const zone: ZoneSource = {
      getRandomPoint: (p) => {
        p.x = Phaser.Math.FloatBetween(win.x - 24, win.x + win.w + 8);
        p.y = Phaser.Math.FloatBetween(win.y - 12, win.y - 2);
      },
    };
    const rain = scene.add.particles(0, 0, rainKey, {
      frequency: 28,
      quantity: 1,
      lifespan: { min: fallMs, max: fallMs * 1.2 },
      speed: { min: WINDOW_RAIN_SPEED.min, max: WINDOW_RAIN_SPEED.max },
      angle: { min: RAIN_ANGLE_DEG.min, max: RAIN_ANGLE_DEG.max },
      rotate: RAIN_ROTATE_DEG,
      scaleY: { min: 1, max: 1.6 },
      alpha: { min: 0.45, max: 0.8 },
      tint: HUB_COLORS.rain,
      emitZone: { type: 'random', source: zone },
      maxParticles: 96,
    });
    rain.setDepth(HUB_DEPTH.windowRain);
    this.track(rain);
  }

  /** 기와지붕 (처마 끝이 살짝 들린 실루엣) + 몸채 */
  private drawRoof(g: Phaser.GameObjects.Graphics, cx: number, baseY: number, hw: number, h: number, color: number): void {
    g.fillStyle(color, 1);
    g.fillRect(cx - hw * 0.62, baseY - h * 0.45, hw * 1.24, h * 0.45 + 6);
    g.fillPoints(
      [
        { x: cx - hw, y: baseY - h * 0.62 },
        { x: cx - hw * 0.55, y: baseY - h },
        { x: cx + hw * 0.55, y: baseY - h },
        { x: cx + hw, y: baseY - h * 0.62 },
        { x: cx + hw * 0.78, y: baseY - h * 0.42 },
        { x: cx - hw * 0.78, y: baseY - h * 0.42 },
      ],
      true,
    );
  }

  private updateClouds(t: number): void {
    const win = this.geo.window;
    const span = win.w + 60;
    CLOUDS.forEach((c, i) => {
      const cx = win.x - 30 + ((c.start * span + t * c.speed) % span);
      const cy = win.y + win.h * c.y;
      this.cloudShapes[i]?.setPosition(cx, cy);
    });
  }

  // -------------------------------------------------------------------------
  // 벽·마루·구조물
  // -------------------------------------------------------------------------

  private buildShell(): void {
    const scene = this.scene;
    const W = this.worldW;
    const T = this.tile;
    const g = this.geo;
    const win = g.window;

    const wallKey = textureOr(scene, TextureKeys.hubWall, { width: T, height: T, color: FALLBACK_COLORS.hubWall, shape: 'rect' });
    const floorKey = textureOr(scene, TextureKeys.hubFloor, { width: T, height: T, color: FALLBACK_COLORS.hubFloor, shape: 'rect' });
    const wallSize = frameSize(scene, wallKey, T, T);
    const floorSize = frameSize(scene, floorKey, T, T);

    const rt = this.track(scene.add.renderTexture(0, 0, W, g.pondTop));
    rt.setOrigin(0, 0);
    rt.setDepth(HUB_DEPTH.wall);
    rt.beginDraw();
    for (let y = 0; y < g.wallBottom; y += wallSize.h) {
      for (let x = 0; x < W; x += wallSize.w) rt.batchDrawFrame(wallKey, undefined, x, y);
    }
    for (let y = g.wallBottom; y < g.pondTop; y += floorSize.h) {
      for (let x = 0; x < W; x += floorSize.w) rt.batchDrawFrame(floorKey, undefined, x, y);
    }
    rt.endDraw();
    // 창 구멍: 이 구멍으로만 뒤쪽 하늘·빗줄기가 보인다
    const hole = scene.make.graphics({ x: 0, y: 0 }, false);
    hole.fillStyle(RENDER_COLORS.white, 1);
    hole.fillRect(win.x, win.y, win.w, win.h);
    rt.erase(hole);
    hole.destroy();

    const s = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.structure);
    // 들보
    s.fillStyle(this.env.beam, 1);
    s.fillRect(0, 0, W, BEAM_PX);
    s.fillStyle(this.env.frameLight, 1);
    s.fillRect(0, BEAM_PX - 2, W, 1);
    s.fillStyle(this.env.frameDark, 1);
    s.fillRect(0, BEAM_PX - 1, W, 1);
    // 기둥
    const pillarH = g.wallBottom - BEAM_PX;
    for (const px of g.pillarXs) {
      s.fillStyle(this.env.frame, 1);
      s.fillRect(px, BEAM_PX, PILLAR_PX, pillarH);
      s.fillStyle(this.env.frameLight, 1);
      s.fillRect(px + 1, BEAM_PX, 1, pillarH);
      s.fillStyle(this.env.frameDark, 1);
      s.fillRect(px + PILLAR_PX - 1, BEAM_PX, 1, pillarH);
    }
    // 굽도리 + 벽 밑 그늘
    s.fillStyle(this.env.baseboard, 1);
    s.fillRect(0, g.wallBottom - BASEBOARD_PX, W, BASEBOARD_PX);
    s.fillStyle(this.env.frameLight, 1);
    s.fillRect(0, g.wallBottom - BASEBOARD_PX, W, 1);
    s.fillStyle(HUB_COLORS.occlusion, 0.22);
    s.fillRect(0, g.wallBottom, W, 3);
    s.fillStyle(HUB_COLORS.occlusion, 0.1);
    s.fillRect(0, g.wallBottom + 3, W, 5);

    // 창틀
    const f = WINDOW_FRAME_PX;
    s.fillStyle(this.env.frame, 1);
    s.fillRect(win.x - f, win.y - f, win.w + f * 2, f);
    s.fillRect(win.x - f, win.y + win.h, win.w + f * 2, f);
    s.fillRect(win.x - f, win.y, f, win.h);
    s.fillRect(win.x + win.w, win.y, f, win.h);
    s.fillStyle(this.env.frameLight, 1);
    s.fillRect(win.x - f, win.y - f, win.w + f * 2, 1);
    s.fillRect(win.x - f, win.y - f, 1, win.h + f * 2);
    s.fillStyle(this.env.frameDark, 1);
    s.fillRect(win.x, win.y, win.w, 1);
    s.fillRect(win.x, win.y, 1, win.h);
    // 창살 (세로 칸 나눔 + 가로 살 하나)
    const paneW = win.w / WINDOW_PANES;
    s.fillStyle(this.env.frame, 1);
    for (let k = 1; k < WINDOW_PANES; k++) {
      s.fillRect(Math.round(win.x + paneW * k - MULLION_PX / 2), win.y, MULLION_PX, win.h);
    }
    s.fillRect(win.x, Math.round(win.y + win.h * 0.42), win.w, 1);
    // 유리 반사 사선
    s.lineStyle(1, HUB_COLORS.glassSheen, 0.12);
    for (let k = 0; k < WINDOW_PANES; k++) {
      const px = win.x + paneW * k;
      s.lineBetween(px + 6, win.y + win.h - 4, px + 20, win.y + 6);
      s.lineBetween(px + 11, win.y + win.h - 4, px + 22, win.y + 14);
    }
    // 창턱
    const sillX = win.x - f - 4;
    const sillW = win.w + (f + 4) * 2;
    const sillY = win.y + win.h + f;
    s.fillStyle(this.env.frameLight, 1);
    s.fillRect(sillX, sillY, sillW, 2);
    s.fillStyle(this.env.frame, 1);
    s.fillRect(sillX, sillY + 2, sillW, SILL_PX - 2);
    s.fillStyle(HUB_COLORS.occlusion, 0.18);
    s.fillRect(sillX + 2, sillY + SILL_PX, sillW - 4, 2);
  }

  /** 창으로 든 햇살 (가산 합성, 소품 뒤) */
  private buildSunbeams(): void {
    const g = this.geo;
    const win = g.window;
    const beams = this.track(this.scene.add.graphics()).setDepth(HUB_DEPTH.sunbeam);
    beams.setBlendMode(Phaser.BlendModes.ADD);
    const topY = win.y + win.h + WINDOW_FRAME_PX + SILL_PX;
    const bottomY = g.wallBottom + Math.round((g.pondTop - g.wallBottom) * 0.55);
    const slant = -(bottomY - topY) * 0.35;
    const paneW = win.w / WINDOW_PANES;
    beams.fillStyle(HUB_COLORS.sunbeam, 1);
    for (let k = 0; k < WINDOW_PANES; k++) {
      const x0 = win.x + paneW * k + 4;
      const x1 = win.x + paneW * (k + 1) - 4;
      const spread = 6 + k * 2;
      beams.fillPoints(
        [
          { x: x0, y: topY },
          { x: x1, y: topY },
          { x: x1 + slant + spread, y: bottomY },
          { x: x0 + slant - spread, y: bottomY },
        ],
        true,
      );
    }
    this.sunbeams = beams;
  }

  // -------------------------------------------------------------------------
  // 연못 (물·반영·물무늬·반짝임·앞쪽 빗줄기)
  // -------------------------------------------------------------------------

  private buildPond(): void {
    const scene = this.scene;
    const W = this.worldW;
    const H = this.worldH;
    const T = this.tile;
    const g = this.geo;
    const pondH = H - g.pondTop;

    const waterKey = textureOr(scene, TextureKeys.hubWater, { width: T, height: T, color: FALLBACK_COLORS.hubWater, shape: 'rect' });
    this.water = this.track(scene.add.tileSprite(0, g.pondTop, W, pondH, waterKey));
    this.water.setOrigin(0, 0);
    this.water.setDepth(HUB_DEPTH.water);

    // 수면 아래 거울 미궁 — 던전 바닥 무늬가 거꾸로 비친다
    if (scene.textures.exists(TextureKeys.tileFloorAlt)) {
      const refl = this.track(scene.add.tileSprite(0, g.pondTop + 4, W, Math.max(1, pondH - 4), TextureKeys.tileFloorAlt));
      refl.setOrigin(0, 0);
      refl.setFlipY(true);
      refl.setAlpha(REFLECTION_ALPHA);
      refl.setTint(this.env.reflectionTint);
      refl.setDepth(HUB_DEPTH.waterReflection);
      this.reflection = refl;
    }
    // 거울 바로 앞 수면에 미궁의 문이 비친다
    if (scene.textures.exists(TextureKeys.doorOpen)) {
      this.gateBaseY = g.pondTop + pondH * 0.55;
      const gate = this.track(scene.add.image(g.mirror.x, this.gateBaseY, TextureKeys.doorOpen));
      gate.setFlipY(true);
      gate.setAlpha(GATE_REFLECTION_ALPHA);
      gate.setTint(this.env.reflectionTint);
      gate.setDepth(HUB_DEPTH.waterReflection + 0.1);
      this.gateReflection = gate;
    }

    this.waterGlow = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.waterFx);
    this.waterGlow.setBlendMode(Phaser.BlendModes.ADD);
    this.waterFx = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.waterFx + 0.1);

    // 마루 끝 테두리 + 말뚝
    const deck = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.deck);
    deck.fillStyle(this.env.deckEdge, 1);
    deck.fillRect(0, g.pondTop - 2, W, 5);
    deck.fillStyle(this.env.deckEdgeLight, 1);
    deck.fillRect(0, g.pondTop - 2, W, 1);
    for (let x = POST_SPACING_PX / 2; x < W; x += POST_SPACING_PX) {
      deck.fillStyle(this.env.deckEdge, 1);
      deck.fillRect(x - 3, g.pondTop + 3, 6, 9);
      deck.fillStyle(this.env.deckEdgeLight, 1);
      deck.fillRect(x - 3, g.pondTop + 3, 1, 9);
      deck.fillStyle(this.env.ripple, 0.35);
      deck.fillRect(x - 5, g.pondTop + 12, 10, 1);
    }

    // 수면 반짝임 (햇빛)
    const sparkKey = textureOr(scene, TextureKeys.vfxSpark, { width: 4, height: 4, color: RENDER_COLORS.white, shape: 'circle' });
    const pondZone: ZoneSource = {
      getRandomPoint: (p) => {
        p.x = Phaser.Math.FloatBetween(0, W);
        p.y = Phaser.Math.FloatBetween(g.pondTop + 6, H - 2);
      },
    };
    const glitter = scene.add.particles(0, 0, sparkKey, {
      frequency: 120,
      quantity: 1,
      lifespan: { min: 500, max: 900 },
      speedX: { min: -4, max: 4 },
      scale: { start: 1, end: 0 },
      alpha: { start: 0.9, end: 0 },
      tint: HUB_COLORS.sunGlow,
      blendMode: Phaser.BlendModes.ADD,
      emitZone: { type: 'random', source: pondZone },
      maxParticles: 48,
    });
    glitter.setDepth(HUB_DEPTH.waterFx + 0.2);
    this.track(glitter);

    // 연못에 떨어지는 여우비 → 떨어진 자리에 물무늬
    const rainKey = textureOr(scene, TextureKeys.vfxRain, { width: 2, height: 8, color: HUB_COLORS.rain, shape: 'rect' });
    const dropZone: ZoneSource = {
      getRandomPoint: (p) => {
        p.x = Phaser.Math.FloatBetween(0, W);
        p.y = Phaser.Math.FloatBetween(g.pondTop - 8, g.pondTop + 4);
      },
    };
    const maxFallMs = ((pondH + 4) / FRONT_RAIN_SPEED.max) * 1000;
    const drops = scene.add.particles(0, 0, rainKey, {
      frequency: 70,
      quantity: 1,
      lifespan: { min: maxFallMs * 0.25, max: maxFallMs },
      speed: { min: FRONT_RAIN_SPEED.min, max: FRONT_RAIN_SPEED.max },
      angle: { min: RAIN_ANGLE_DEG.min, max: RAIN_ANGLE_DEG.max },
      rotate: RAIN_ROTATE_DEG,
      alpha: { min: 0.35, max: 0.6 },
      tint: HUB_COLORS.rain,
      emitZone: { type: 'random', source: dropZone },
      maxParticles: 32,
      deathCallback: (p: Phaser.GameObjects.Particles.Particle) => this.addRipple(p.x, p.y),
    });
    drops.setDepth(HUB_DEPTH.frontRain);
    this.track(drops);
  }

  private addRipple(x: number, y: number): void {
    if (this.destroyed || y < this.geo.pondTop + 4 || y > this.worldH) return;
    if (this.ripples.length >= RIPPLE_MAX) this.ripples.shift();
    this.ripples.push({
      x,
      y,
      age: 0,
      life: Phaser.Math.Between(RIPPLE_LIFE_MS.min, RIPPLE_LIFE_MS.max),
      maxR: Phaser.Math.FloatBetween(RIPPLE_RADIUS_PX.min, RIPPLE_RADIUS_PX.max),
    });
  }

  private updateWater(t: number): void {
    this.water.tilePositionX = t * WATER_FLOW_PX_PER_MS;
    this.water.tilePositionY = Math.sin((t / WATER_SWAY_PERIOD_MS) * Math.PI * 2) * WATER_SWAY_PX;
    if (this.reflection !== null) {
      this.reflection.tilePositionX = -t * REFLECTION_DRIFT_PX_PER_MS;
      this.reflection.setAlpha(REFLECTION_ALPHA * (0.85 + 0.15 * Math.sin((t / 1700) * Math.PI * 2)));
    }
    if (this.gateReflection !== null) {
      this.gateReflection.setScale(1 + GATE_WOBBLE.scale * Math.sin((t / GATE_WOBBLE.periodMs) * Math.PI * 2), 1);
      this.gateReflection.setY(this.gateBaseY + Math.sin((t / GATE_WOBBLE.bobPeriodMs) * Math.PI * 2) * GATE_WOBBLE.bobPx);
    }
  }

  private updateRipples(dt: number): void {
    const g = this.waterFx;
    g.clear();
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += dt;
      if (r.age >= r.life) {
        this.ripples.splice(i, 1);
        continue;
      }
      const k = r.age / r.life;
      const radius = 1 + r.maxR * Phaser.Math.Easing.Quadratic.Out(k);
      g.lineStyle(1, this.env.ripple, 0.55 * (1 - k));
      g.strokeEllipse(r.x, r.y, radius * 2, radius * 0.8);
    }
  }

  // -------------------------------------------------------------------------
  // 소품 (초롱·수국·거울·찻상)
  // -------------------------------------------------------------------------

  private buildLanterns(): void {
    const scene = this.scene;
    const key = textureOr(scene, TextureKeys.hubLantern, { width: 10, height: 20, color: FALLBACK_COLORS.lantern, shape: 'ellipse' });
    const size = frameSize(scene, key, 10, 20);
    this.geo.lanternXs.forEach((x, i) => {
      const img = this.track(scene.add.image(x, BEAM_PX - 1, key));
      img.setOrigin(0.5, 0);
      img.setDepth(hubPropDepth(BEAM_PX + size.h));
      this.lanterns.push({ image: img, phase: (i * 0.37) % 1, bodyOffset: size.h * 0.47 });
    });
    this.lanternGlow = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.lanternGlow);
    this.lanternGlow.setBlendMode(Phaser.BlendModes.ADD);
  }

  private updateLanterns(t: number): void {
    const g = this.lanternGlow;
    g.clear();
    for (const l of this.lanterns) {
      const angle = Math.sin((t / LANTERN_SWAY_PERIOD_MS + l.phase) * Math.PI * 2) * LANTERN_SWAY_DEG;
      l.image.setAngle(angle);
      const rad = Phaser.Math.DegToRad(angle);
      const gx = l.image.x - Math.sin(rad) * l.bodyOffset;
      const gy = l.image.y + Math.cos(rad) * l.bodyOffset;
      const flicker = 0.85 + 0.15 * Math.sin((t / LANTERN_FLICKER_PERIOD_MS + l.phase * 7) * Math.PI * 2);
      g.fillStyle(this.env.lanternGlow, 0.1 * flicker);
      g.fillCircle(gx, gy, 16);
      g.fillStyle(this.env.lanternGlow, 0.16 * flicker);
      g.fillCircle(gx, gy, 9);
    }
  }

  private buildBushes(): void {
    const scene = this.scene;
    const key = textureOr(scene, TextureKeys.hubHydrangea, { width: 20, height: 16, color: FALLBACK_COLORS.hydrangea, shape: 'ellipse' });
    this.geo.bushes.forEach((p, i) => {
      const bush = this.track(scene.add.image(p.x, p.y, key));
      bush.setOrigin(0.5, 0.85);
      bush.setFlipX(i % 2 === 1);
      bush.setDepth(hubPropDepth(p.y));
    });
  }

  private buildMirror(): void {
    const scene = this.scene;
    const m = this.geo.mirror;
    const depth = hubPropDepth(m.baseY);

    // 은은한 거울빛 (소품 뒤 벽·마루에 번지는 빛)
    this.mirrorAura = this.track(scene.add.graphics()).setDepth(HUB_DEPTH.glow);
    this.mirrorAura.setBlendMode(Phaser.BlendModes.ADD);

    const shadowKey = this.shadowKey();
    const shadow = this.track(scene.add.image(m.x, m.baseY, shadowKey));
    shadow.setDisplaySize(m.halfW * 1.6, 8);
    shadow.setDepth(depth - 0.003);

    // 받침 다리
    const legs = this.track(scene.add.graphics()).setDepth(depth - 0.002);
    for (const side of [-1, 1]) {
      const lx = m.x + side * m.halfW * 0.5;
      legs.fillStyle(this.env.frameDark, 1);
      legs.fillRect(lx - 3, m.baseY - MIRROR_LEG_PX - 4, 6, MIRROR_LEG_PX + 4);
      legs.fillStyle(this.env.frame, 1);
      legs.fillRect(lx - 6, m.baseY - 2, 12, 2);
    }

    const key = textureOr(scene, TextureKeys.hubMirror, { width: 64, height: 48, color: FALLBACK_COLORS.mirror, shape: 'ellipse' });
    const mirror = this.track(scene.add.image(m.x, m.cy, key));
    mirror.setDisplaySize(m.halfW * 2, m.halfH * 2);
    mirror.setDepth(depth);

    this.mirrorGlow = this.track(scene.add.graphics()).setDepth(depth + 0.001);
    this.mirrorGlow.setBlendMode(Phaser.BlendModes.ADD);

    const sparkKey = textureOr(scene, TextureKeys.vfxSpark, { width: 4, height: 4, color: RENDER_COLORS.white, shape: 'circle' });
    const surface: ZoneSource = {
      getRandomPoint: (p) => {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * 0.9;
        p.x = m.x + Math.cos(a) * r * m.surfaceRx;
        p.y = m.cy + Math.sin(a) * r * m.surfaceRy;
      },
    };
    this.mirrorSparkle = scene.add.particles(0, 0, sparkKey, {
      frequency: 380,
      quantity: 1,
      lifespan: { min: 600, max: 1000 },
      speedY: { min: -6, max: -2 },
      scale: { start: 1, end: 0 },
      alpha: { start: 0.9, end: 0 },
      tint: this.env.mirrorNeutral,
      blendMode: Phaser.BlendModes.ADD,
      emitZone: { type: 'random', source: surface },
      maxParticles: 16,
    });
    this.mirrorSparkle.setDepth(depth + 0.002);
    this.track(this.mirrorSparkle);
  }

  private updateMirror(t: number, dt: number): void {
    const m = this.geo.mirror;
    const k = 1 - Math.exp(-dt / MIRROR_GLOW.colorTauMs);
    for (let i = 0; i < 3; i++) this.mirrorRgb[i] += (this.mirrorTargetRgb[i] - this.mirrorRgb[i]) * k;
    this.mirrorStrength += (this.mirrorTargetStrength - this.mirrorStrength) * k;
    const color = (Math.round(this.mirrorRgb[0]) << 16) | (Math.round(this.mirrorRgb[1]) << 8) | Math.round(this.mirrorRgb[2]);
    const pulse = 0.5 + 0.5 * Math.sin((t / MIRROR_GLOW.periodMs) * Math.PI * 2);
    const s = this.mirrorStrength;

    const glow = this.mirrorGlow;
    glow.clear();
    glow.fillStyle(color, (MIRROR_GLOW.base + MIRROR_GLOW.swing * pulse) * s);
    glow.fillEllipse(m.x, m.cy, m.surfaceRx * 2, m.surfaceRy * 2);
    glow.fillStyle(lightenColor(color, 0.5), 0.1 * s * (0.6 + 0.4 * pulse));
    glow.fillEllipse(m.x - m.surfaceRx * 0.18, m.cy - m.surfaceRy * 0.22, m.surfaceRx * 0.9, m.surfaceRy * 0.7);

    const aura = this.mirrorAura;
    aura.clear();
    aura.fillStyle(color, 0.07 * s * (0.8 + 0.2 * pulse));
    aura.fillEllipse(m.x, m.cy, m.halfW * 2.7, m.halfH * 2.5);

    const water = this.waterGlow;
    water.clear();
    water.fillStyle(color, 0.12 * s * (0.75 + 0.25 * pulse));
    water.fillEllipse(m.x, this.geo.pondTop + 12, m.surfaceRx * 2.6, 8);

    this.mirrorSparkle.particleTint = lightenColor(color, 0.4);
  }

  private buildTeaTable(): void {
    const scene = this.scene;
    const tb = this.geo.table;
    const depth = hubPropDepth(tb.baseY);

    const shadow = this.track(scene.add.image(tb.x, tb.baseY, this.shadowKey()));
    shadow.setDisplaySize(tb.halfW * 2.2, 8);
    shadow.setDepth(depth - 0.002);

    const key = textureOr(scene, TextureKeys.hubTeaTable, { width: 48, height: 32, color: FALLBACK_COLORS.teaTable, shape: 'rect' });
    const table = this.track(scene.add.image(tb.x, tb.baseY, key));
    table.setOrigin(0.5, 1);
    table.setDepth(depth);

    // 찻김: 그림자 타원을 흰색으로 칠해(tintFill) 부드러운 김 뭉치로 쓴다
    const top = tb.baseY - tb.h;
    const steamZone: ZoneSource = {
      getRandomPoint: (p) => {
        p.x = Phaser.Math.FloatBetween(tb.x - tb.halfW * 0.55, tb.x + tb.halfW * 0.55);
        p.y = Phaser.Math.FloatBetween(top + 5, top + 9);
      },
    };
    const steam = scene.add.particles(0, 0, this.shadowKey(), {
      frequency: 480,
      quantity: 1,
      lifespan: { min: 1500, max: 2300 },
      speedX: { min: -2, max: 2 },
      speedY: { min: -12, max: -6 },
      scaleX: { start: 0.2, end: 0.55 },
      scaleY: { start: 0.6, end: 1.6 },
      alpha: { start: 0.3, end: 0 },
      tint: HUB_COLORS.steam,
      tintFill: true,
      emitZone: { type: 'random', source: steamZone },
      maxParticles: 12,
    });
    steam.setDepth(depth + 0.001);
    this.track(steam);
  }

  private shadowKey(): string {
    return textureOr(this.scene, TextureKeys.vfxShadow, { width: 16, height: 6, color: RENDER_COLORS.shadow, shape: 'ellipse' });
  }

  // -------------------------------------------------------------------------
  // 캐릭터 (SD + 마스코트)
  // -------------------------------------------------------------------------

  private buildCharacters(): void {
    const scene = this.scene;
    const shadowKey = this.shadowKey();
    const ringKey = textureOr(scene, TextureKeys.vfxRipple, { width: 32, height: 32, color: RENDER_COLORS.white, shape: 'ring' });
    for (const id of this.data.hub.selectableIds) {
      if (this.characters.has(id)) continue;
      const def = this.data.characters.find((c) => c.id === id);
      if (def === undefined) continue;
      const textureKey = TextureKeys.sd(id);
      const resolved = resolveTexture(
        scene,
        textureKey,
        { width: 14, height: 22, color: hexToNumber(def.palette.outfit), shape: 'rect' },
        SpriteFrames.sd.idle[0],
      );
      const sprite = this.track(scene.add.sprite(0, 0, resolved.key, resolved.frame));
      const bodyAxis = loadedSdAxis(scene, resolved.key);
      const feetOrigin = bodyAxis === null ? SD_FEET_ORIGIN_Y : SD_FOOT_ROW / sprite.height;
      sprite.setOrigin(0.5, resolved.isFallback ? 1 : feetOrigin);
      const shadow = this.track(scene.add.image(0, 0, shadowKey));
      const ring = this.track(scene.add.image(0, 0, ringKey));
      ring.setBlendMode(Phaser.BlendModes.ADD);
      ring.setTint(hexToNumber(def.palette.accent));
      ring.setScale(SELECT_RING.scaleX, SELECT_RING.scaleY);
      ring.setAlpha(0);
      this.characters.set(id, {
        def,
        bodyAxis,
        sprite,
        shadow,
        ring,
        mascot: new MascotFollower(scene, def, bodyAxis !== null),
        textureKey,
        idleKey: AnimKeys.sdIdle(id),
        walkKey: AnimKeys.sdWalk(id),
        speed: Math.max(1, def.stats.speed * HUB_WALK_SPEED_SCALE),
        x: 0,
        y: 0,
        path: [],
        facingLeft: false,
        restFacingLeft: false,
        selected: false,
        ringAlpha: 0,
      });
    }
  }

  /** 자리 배정. snap = true 면 즉시 그 자리에 둔다 */
  private assign(selectedId: string | null, keeperId: string | null, snap: boolean): void {
    const g = this.geo;
    const sel = selectedId !== null && this.characters.has(selectedId) ? selectedId : null;
    const keep = keeperId !== null && keeperId !== sel && this.characters.has(keeperId) ? keeperId : null;
    // 찻상 곁 빈자리: 찻집지기가 없으면 찻집지기 자리부터 채운다
    const free: Spot[] = keep === null ? [g.keeperSpot, ...g.sideSpots] : [...g.sideSpots];
    let freeIndex = 0;
    for (const [id, c] of this.characters) {
      let spot: Spot;
      if (id === sel) spot = g.mirrorSpot;
      else if (id === keep) spot = g.keeperSpot;
      else {
        spot = free[freeIndex] ?? this.extraSpot(freeIndex - free.length);
        freeIndex++;
      }
      c.selected = id === sel;
      c.restFacingLeft = spot.facingLeft;
      if (snap) {
        c.x = spot.x;
        c.y = spot.y;
        c.path = [];
        c.facingLeft = spot.facingLeft;
        c.ringAlpha = 0;
        c.mascot.snap(c.x, c.y - BODY_ABOVE_FEET_PX, c.facingLeft);
      } else {
        c.path = this.planPath(c.x, c.y, spot);
      }
    }
    const selected = sel !== null ? this.characters.get(sel) : undefined;
    this.mirrorTargetRgb = toRgb(selected !== undefined ? hexToNumber(selected.def.palette.accent) : this.env.mirrorNeutral);
    this.mirrorTargetStrength = selected !== undefined ? 1 : MIRROR_GLOW.idleStrength;
    if (snap) {
      for (let i = 0; i < 3; i++) this.mirrorRgb[i] = this.mirrorTargetRgb[i];
      this.mirrorStrength = this.mirrorTargetStrength;
    }
  }

  /** 준비된 자리보다 캐릭터가 많을 때: 찻상 앞에 줄지어 선다 */
  private extraSpot(index: number): Spot {
    const tb = this.geo.table;
    return { x: tb.x - tb.halfW + index * 20, y: Math.min(this.geo.pondTop - 8, tb.baseY + 46), facingLeft: index % 2 === 1 };
  }

  /** 거울을 가로지르면 앞쪽 통로로 돌아간다 (거울 뒤로 숨지 않게) */
  private planPath(x: number, y: number, spot: Spot): Point[] {
    const m = this.geo.mirror;
    const left = m.x - m.halfW - 6;
    const right = m.x + m.halfW + 6;
    const crossesX = Math.min(x, spot.x) < right && Math.max(x, spot.x) > left;
    const nearMirror = y < m.baseY + 6 || spot.y < m.baseY + 6;
    if (!crossesX || !nearMirror) return [{ x: spot.x, y: spot.y }];
    const lane = this.geo.frontLaneY;
    return [
      { x, y: lane },
      { x: spot.x, y: lane },
      { x: spot.x, y: spot.y },
    ];
  }

  private updateCharacter(c: HubCharacter, t: number, dt: number): void {
    let moving = false;
    let budget = (c.speed * dt) / 1000;
    while (budget > 0 && c.path.length > 0) {
      const target = c.path[0];
      const dx = target.x - c.x;
      const dy = target.y - c.y;
      const dist = Math.hypot(dx, dy);
      if (Math.abs(dx) > 0.01) c.facingLeft = dx < 0;
      moving = true;
      if (dist <= budget) {
        c.x = target.x;
        c.y = target.y;
        budget -= dist;
        c.path.shift();
      } else {
        c.x += (dx / dist) * budget;
        c.y += (dy / dist) * budget;
        budget = 0;
      }
    }
    if (c.path.length === 0) c.facingLeft = c.restFacingLeft;

    const depth = hubPropDepth(c.y);
    c.sprite.setPosition(c.x, c.y);
    faceSd(c.sprite, c.facingLeft, c.bodyAxis);
    c.sprite.setDepth(depth);
    playLoop(c.sprite, moving ? c.walkKey : c.idleKey, c.textureKey);

    c.shadow.setPosition(c.x, c.bodyAxis === null ? c.y + 1 : c.y);
    c.shadow.setDepth(depth - 0.002);

    const pulse = Math.sin((t / SELECT_RING.periodMs) * Math.PI * 2);
    const targetAlpha = c.selected ? SELECT_RING.alpha + SELECT_RING.swing * pulse : 0;
    c.ringAlpha += (targetAlpha - c.ringAlpha) * (1 - Math.exp(-dt / SELECT_RING.fadeTauMs));
    c.ring.setPosition(c.x, c.y);
    c.ring.setAlpha(Math.max(0, c.ringAlpha));
    c.ring.setVisible(c.ringAlpha > 0.01);
    c.ring.setDepth(depth - 0.001);

    c.mascot.update(dt, t, c.x, c.y - BODY_ABOVE_FEET_PX, c.facingLeft, depth);
  }
}
