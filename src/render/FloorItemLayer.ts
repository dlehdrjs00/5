/**
 * 바닥 아이템(루팅 무기) 레이어 — view.floorItems 를 uid 기준으로 동기화한다.
 *
 * - 무기 아이콘(TextureKeys.weaponIcon) + 둥실 흔들림 + 무기 color 빛 + 주기적 반짝임.
 * - 새로 나타난 아이템은 위에서 떨어져 튀는 연출로 등장한다.
 * - 상호작용 대상(getInteraction 이 이 아이템을 가리킴)이면 빛이 강해지고 아이콘 네 귀퉁이에 강조 모서리가 뜬다.
 *   아이콘은 늘 배율 1(텍셀 = 캔버스 2px)로 그려 픽셀 폭이 고르게 유지된다 (확대로 강조하지 않는다).
 * - 방을 나가면 바닥 아이템이 사라지므로(discardFloorItemsOnRoomExit) 방 전환 시 모두 제거된다.
 */
import * as Phaser from 'phaser';
import type { GameData } from '../types/gameData';
import type { FloorItemState, RunSimView } from '../sim/simTypes';
import { TextureKeys } from '../systems/textureKeys';
import { DEPTH } from './depth';
import { RENDER_COLORS, hexToNumber, lightenColor } from './colors';
import { textureOr } from './textures';
import type { VfxLayer } from './VfxLayer';

/** 떨어지는 등장 연출(ms)과 높이(px) */
const DROP_MS = 420;
const DROP_HEIGHT_PX = 22;
/** 둥실 흔들림 */
const BOB_PERIOD_MS = 1400;
const BOB_PX = 2;
/** 반짝임 간격(ms) */
const TWINKLE_INTERVAL_MS = 700;
/** 상호작용 대상 강조 모서리 (연출 값): 아이콘 가장자리에서 떨어진 거리·팔 길이·두께, 맥동 주기 */
const FOCUS_BRACKET = { gapPx: 2, armPx: 3, thickPx: 1, pulsePeriodMs: 520 } as const;

interface FloorItemVisual {
  uid: number;
  weaponId: string;
  icon: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Image;
  color: number;
  bornMs: number;
  nextTwinkleMs: number;
  seen: boolean;
}

export class FloorItemLayer {
  private readonly scene: Phaser.Scene;
  private readonly vfx: VfxLayer;
  private readonly weaponColors = new Map<string, number>();
  private readonly visuals = new Map<number, FloorItemVisual>();
  /** 상호작용 대상 강조 모서리 (아이콘 바로 위) */
  private readonly focusGfx: Phaser.GameObjects.Graphics;
  private destroyed = false;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>, vfx: VfxLayer) {
    this.scene = scene;
    this.vfx = vfx;
    for (const w of data.weapons) this.weaponColors.set(w.id, hexToNumber(w.color));
    this.focusGfx = scene.add.graphics().setDepth(DEPTH.floorItem + 0.1);
  }

  /** 아이템의 현재 표시 위치(아이콘 중심) */
  positionOf(uid: number): { x: number; y: number } | null {
    const v = this.visuals.get(uid);
    return v === undefined ? null : { x: v.icon.x, y: v.icon.y };
  }

  /** 아이콘의 현재 표시 중심과 반폭 (상호작용 힌트 배치용, 없으면 null) */
  iconBoundsOf(uid: number): { x: number; y: number; halfWidth: number } | null {
    const v = this.visuals.get(uid);
    return v === undefined ? null : { x: v.icon.x, y: v.icon.y, halfWidth: v.icon.displayWidth / 2 };
  }

  render(view: RunSimView, timeMs: number): void {
    if (this.destroyed) return;
    const prompt = view.getInteraction();
    const focusUid = prompt !== null && prompt.kind === 'loot' ? prompt.floorUid : -1;
    this.focusGfx.clear();
    for (const v of this.visuals.values()) v.seen = false;
    for (const item of view.floorItems) {
      let v = this.visuals.get(item.uid);
      if (v === undefined) {
        v = this.create(item, timeMs);
        this.visuals.set(item.uid, v);
      }
      v.seen = true;
      this.place(v, item, timeMs, item.uid === focusUid);
    }
    for (const [uid, v] of this.visuals) {
      if (v.seen) continue;
      // 장착(사라짐) 순간의 작은 반짝임
      this.vfx.twinkles(v.icon.x, v.icon.y, lightenColor(v.color, 0.4), 4, 6);
      this.destroyVisual(v);
      this.visuals.delete(uid);
    }
  }

  clear(): void {
    for (const v of this.visuals.values()) this.destroyVisual(v);
    this.visuals.clear();
    if (!this.destroyed) this.focusGfx.clear();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.clear();
    this.destroyed = true;
    this.focusGfx.destroy();
  }

  // -------------------------------------------------------------------------

  private create(item: FloorItemState, timeMs: number): FloorItemVisual {
    const scene = this.scene;
    const color = this.weaponColors.get(item.weaponId) ?? RENDER_COLORS.white;
    const iconKey = textureOr(scene, TextureKeys.weaponIcon(item.weaponId), { width: 12, height: 12, color, shape: 'diamond' });
    const glowKey = textureOr(scene, TextureKeys.vfxRipple, { width: 32, height: 32, color: RENDER_COLORS.white, shape: 'ring' });
    const shadowKey = textureOr(scene, TextureKeys.vfxShadow, { width: 16, height: 6, color: RENDER_COLORS.shadow, shape: 'ellipse' });
    const shadow = scene.add.image(item.x, item.y + 7, shadowKey).setDepth(DEPTH.floorItem - 0.2);
    shadow.setScale(0.8);
    const glow = scene.add.image(item.x, item.y, glowKey).setDepth(DEPTH.floorItem - 0.1);
    glow.setTint(color);
    glow.setBlendMode(Phaser.BlendModes.ADD);
    const icon = scene.add.image(item.x, item.y, iconKey).setDepth(DEPTH.floorItem);
    // 등장 반짝임
    this.vfx.ring(item.x, item.y, 2, 16, lightenColor(color, 0.3), 380, { additive: true });
    return {
      uid: item.uid,
      weaponId: item.weaponId,
      icon,
      glow,
      shadow,
      color,
      bornMs: timeMs,
      nextTwinkleMs: timeMs + DROP_MS,
      seen: true,
    };
  }

  private place(v: FloorItemVisual, item: FloorItemState, timeMs: number, focused: boolean): void {
    const age = timeMs - v.bornMs;
    let lift: number;
    if (age < DROP_MS) {
      // 떨어져 한 번 튀기
      const k = age / DROP_MS;
      lift = k < 0.7 ? DROP_HEIGHT_PX * (1 - (k / 0.7) * (k / 0.7)) : DROP_HEIGHT_PX * 0.18 * Math.sin(((k - 0.7) / 0.3) * Math.PI);
    } else {
      lift = 2 + BOB_PX * Math.sin(((age - DROP_MS) / BOB_PERIOD_MS) * Math.PI * 2);
    }
    const pulse = 0.5 + 0.5 * Math.sin((timeMs / BOB_PERIOD_MS) * Math.PI * 2 * 1.5);
    v.icon.setPosition(item.x, Math.round(item.y - lift));
    if (focused) this.drawFocusBrackets(v, timeMs);
    v.glow.setPosition(item.x, item.y);
    v.glow.setScale((focused ? 0.95 : 0.7) + 0.08 * pulse, ((focused ? 0.95 : 0.7) + 0.08 * pulse) * 0.55);
    v.glow.setAlpha((focused ? 0.7 : 0.4) + 0.2 * pulse);
    v.shadow.setPosition(item.x, item.y + 7);
    v.shadow.setAlpha(0.5 + 0.3 * Math.min(1, age / DROP_MS));
    if (timeMs >= v.nextTwinkleMs) {
      v.nextTwinkleMs = timeMs + TWINKLE_INTERVAL_MS * (focused ? 0.5 : 1);
      this.vfx.twinkles(item.x, item.y - lift, lightenColor(v.color, 0.5), 1, 7);
    }
  }

  /** 아이콘 네 귀퉁이의 ㄱ자 모서리 — 정수 좌표 사각형이라 픽셀 폭이 고르다. 1px 씩 들숨날숨 */
  private drawFocusBrackets(v: FloorItemVisual, timeMs: number): void {
    const g = this.focusGfx;
    const { gapPx, armPx, thickPx, pulsePeriodMs } = FOCUS_BRACKET;
    const breathe = Math.floor(timeMs / pulsePeriodMs) % 2;
    const halfW = Math.ceil(v.icon.displayWidth / 2);
    const halfH = Math.ceil(v.icon.displayHeight / 2);
    const cx = Math.round(v.icon.x);
    const cy = Math.round(v.icon.y);
    const left = cx - halfW - gapPx - breathe;
    const right = cx + halfW + gapPx + breathe;
    const top = cy - halfH - gapPx - breathe;
    const bottom = cy + halfH + gapPx + breathe;
    g.fillStyle(lightenColor(v.color, 0.55), 1);
    for (const [x, sx] of [
      [left, 1],
      [right - thickPx, -1],
    ] as const) {
      for (const [y, sy] of [
        [top, 1],
        [bottom - thickPx, -1],
      ] as const) {
        // 가로 팔 / 세로 팔 (모서리에서 안쪽으로)
        g.fillRect(sx > 0 ? x : x - armPx + thickPx, y, armPx, thickPx);
        g.fillRect(x, sy > 0 ? y : y - armPx + thickPx, thickPx, armPx);
      }
    }
  }

  private destroyVisual(v: FloorItemVisual): void {
    v.icon.destroy();
    v.glow.destroy();
    v.shadow.destroy();
  }
}
