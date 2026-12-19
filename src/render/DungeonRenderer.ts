/**
 * 던전 렌더러 — RunSimView(읽기 전용 상태)와 SimEvent(틱 이벤트)만으로 방을 그린다.
 *
 * - 카메라: setViewport(world.x, world.y, world.width, world.height).setZoom(world.zoom).centerOn(방 중심),
 *   setRoundPixels(true). SD 스프라이트/타일은 pixelArt(nearest).
 * - buildRoom(view): 방 생성 직후 + roomEntered 후 호출 (render 도 방이 바뀐 것을 감지하면 스스로 다시 만든다).
 * - render(view, dt): 매 프레임 상태 동기화 (uid 기반 스프라이트 풀).
 * - handleEvents(events, view): 일회성 VFX (데미지 숫자·파티클·플래시·카메라 흔들림).
 *   대시 스킬이 적탄을 지우면(bulletErased, by 'dash') skill.clearVfx 이름(SkillClearVfx)으로 연출을 고른다.
 * - 상호작용 키 힌트는 플레이어 스프라이트와 겹치지 않는 자리(문틀 바깥 양옆 → 머리 위, 아이템 위 → 옆 → 머리 위)
 *   가운데 고르고 방 안전 영역 안으로 들인다. 고른 자리는 자리 이름(HintSlot)으로 기억해 비어 있는 동안 유지한다
 *   (renderMath.chooseHintAnchor).
 * - 시각 연출은 렌더러 전용이며 시뮬레이션 상태를 바꾸지 않는다.
 *
 * 내부 구성 (깊이 순): RoomLayer(바닥·문) → FloorItemLayer → TelegraphLayer → EntityLayer(그림자·엔티티·HP 바)
 *                    → SwingLayer → ProjectileLayer → VfxLayer(파티클·숫자·플래시)
 */
import * as Phaser from 'phaser';
import type { CharacterDef, GameData } from '../types/gameData';
import type { ScreenLayout } from '../config/layout';
import type { RunSimView, SimEvent } from '../sim/simTypes';
import { SkillClearVfx, TextureKeys } from '../systems/textureKeys';
import { keyLabel } from '../systems/InputManager';
import { UI_TEXT } from '../ui/strings';
import { DEPTH } from './depth';
import { RENDER_COLORS, hexToNumber, lightenColor, numberToHex, toRgb } from './colors';
import {
  chooseHintAnchor,
  doorHintCandidates,
  headHintCandidate,
  lootHintCandidates,
  nearestWall,
  spriteAvoidBox,
  type Box,
  type HintCandidate,
  type HintSlot,
} from './renderMath';
import { EntityLayer } from './EntityLayer';
import { FloorItemLayer } from './FloorItemLayer';
import { ProjectileLayer } from './ProjectileLayer';
import { RoomLayer } from './RoomLayer';
import { SwingLayer } from './SwingLayer';
import { TelegraphLayer } from './TelegraphLayer';
import { VfxLayer } from './VfxLayer';

export interface DungeonRendererOptions {
  layout: ScreenLayout;
}

/** 한 프레임 dt 상한(ms) — 탭 전환 후 복귀 등 큰 점프를 연출 시간에서 잘라낸다 */
const MAX_FRAME_DT_MS = 100;
/** 방 입장 페이드 인(ms) */
const ROOM_FADE_IN_MS = 240;
/** 상호작용 키 힌트 글꼴 */
const HINT_FONT_FAMILY = 'Galmuri11, monospace';
const HINT_FONT_SIZE_PX = 6;
const HINT_RESOLUTION = 4;
/** 힌트 둥실 흔들림 (renderMath.INTERACT_HINT_PLACEMENT.bobPx 이내) */
const HINT_BOB = { amplitudePx: 1.5, periodMs: 180 } as const;
/** 카메라 흔들림 (연출 값) */
const SHAKE = {
  playerHit: { ms: 140, intensity: 0.0022 },
  playerDied: { ms: 360, intensity: 0.004 },
  bossPhase: { ms: 320, intensity: 0.0035 },
  bossKilled: { ms: 420, intensity: 0.0045 },
  bossWall: { ms: 160, intensity: 0.0025 },
} as const;

export class DungeonRenderer {
  private readonly scene: Phaser.Scene;
  private readonly data: Readonly<GameData>;
  private readonly layout: ScreenLayout;
  private readonly roomW: number;
  private readonly roomH: number;

  private readonly room: RoomLayer;
  private readonly floorItems: FloorItemLayer;
  private readonly telegraphs: TelegraphLayer;
  private readonly entities: EntityLayer;
  private readonly swings: SwingLayer;
  private readonly projectiles: ProjectileLayer;
  private readonly vfx: VfxLayer;
  private readonly hint: Phaser.GameObjects.Text;

  /** 무기 id → 색 / 스킬 id → vfxColor / 적 id → 색 / 보스 패턴 id → vfxColor */
  private readonly weaponColor = new Map<string, number>();
  private readonly skillColor = new Map<string, number>();
  private readonly enemyColor = new Map<string, number>();
  private readonly patternColor = new Map<string, number>();

  private timeMs = 0;
  private builtRoomKey: string | null = null;
  /** 힌트 대상(문/아이템 uid) — 대상이 바뀌면 자리 유지를 풀고 처음부터 고른다 */
  private hintTargetKey = '';
  /** 지금 힌트가 놓인 자리 이름 (다음 프레임에 그 자리를 유지하는 데 쓴다) */
  private hintSlot: HintSlot | null = null;
  private destroyed = false;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>, opts: DungeonRendererOptions) {
    this.scene = scene;
    this.data = data;
    this.layout = opts.layout;
    const [roomW, roomH] = data.meta.rules.roomSizePx;
    this.roomW = roomW;
    this.roomH = roomH;

    const world = this.layout.world;
    const cam = scene.cameras.main;
    cam.setViewport(world.x, world.y, world.width, world.height);
    cam.setZoom(world.zoom);
    cam.centerOn(roomW / 2, roomH / 2);
    cam.setRoundPixels(true);
    cam.setBackgroundColor(RENDER_COLORS.dungeonBg);

    for (const w of data.weapons) this.weaponColor.set(w.id, hexToNumber(w.color));
    for (const c of data.characters) this.skillColor.set(c.skill.id, hexToNumber(c.skill.vfxColor));
    for (const e of data.enemies) this.enemyColor.set(e.id, hexToNumber(e.color));
    for (const p of data.boss.patterns) this.patternColor.set(p.id, hexToNumber(p.vfxColor));

    this.room = new RoomLayer(scene, data);
    this.vfx = new VfxLayer(scene, roomW, roomH);
    this.floorItems = new FloorItemLayer(scene, data, this.vfx);
    this.telegraphs = new TelegraphLayer(scene);
    this.entities = new EntityLayer(scene, data, this.vfx, this.room.safeArea);
    this.swings = new SwingLayer(scene, data);
    this.projectiles = new ProjectileLayer(scene, this.vfx, world.zoom);

    this.hint = scene.add.text(0, 0, keyLabel(data.meta.rules.defaultKeys.interact), {
      fontFamily: HINT_FONT_FAMILY,
      fontSize: `${HINT_FONT_SIZE_PX}px`,
      color: RENDER_COLORS.hintText,
      backgroundColor: RENDER_COLORS.hintBack,
      padding: { left: 2, right: 2, top: 1, bottom: 1 },
      resolution: HINT_RESOLUTION,
    });
    this.hint.setOrigin(0.5, 1);
    this.hint.setDepth(DEPTH.interactHint);
    this.hint.setVisible(false);

    // 씬이 destroy() 호출 없이 종료되어도 리스너·풀이 남지 않게 (중복 호출은 무시된다)
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  /** 프롬프트의 키캡과 같은 입력 표기. 다음 render 에서 새 배지 크기로 회피 위치를 고른다. */
  setTouchMode(touch: boolean): void {
    if (this.destroyed) return;
    this.hint.setText(touch ? UI_TEXT.keyTap : keyLabel(this.data.meta.rules.defaultKeys.interact));
    this.hint.setFontSize(touch ? HINT_FONT_SIZE_PX * 2 : HINT_FONT_SIZE_PX);
  }

  /** 방을 새로 그린다 (이전 방 오브젝트·일회성 효과는 모두 정리) */
  buildRoom(view: RunSimView): void {
    if (this.destroyed) return;
    this.builtRoomKey = this.roomKeyOf(view);
    this.vfx.clearTransient();
    this.swings.clear();
    this.telegraphs.clear();
    this.projectiles.clear();
    this.floorItems.clear();
    this.room.build(view);
    this.entities.resetRoom(view);
    this.hint.setVisible(false);
    this.hintTargetKey = '';
    this.hintSlot = null;
    const [r, g, b] = toRgb(RENDER_COLORS.dungeonBg);
    this.scene.cameras.main.fadeIn(ROOM_FADE_IN_MS, r, g, b);
  }

  /** 매 프레임 */
  render(view: RunSimView, frameDtMs: number): void {
    if (this.destroyed) return;
    if (this.builtRoomKey !== this.roomKeyOf(view)) this.buildRoom(view);
    const dt = Math.min(MAX_FRAME_DT_MS, Math.max(0, Number.isFinite(frameDtMs) ? frameDtMs : 0));
    this.timeMs += dt;
    const t = this.timeMs;
    this.room.update(view, t, dt);
    this.floorItems.render(view, t);
    this.telegraphs.render(view, t);
    this.entities.render(view, t, dt);
    this.swings.render(view, t);
    this.projectiles.render(view);
    this.vfx.update(dt);
    this.updateHint(view, t);
  }

  /** 틱 이벤트 → 일회성 연출 */
  handleEvents(events: readonly SimEvent[], view: RunSimView): void {
    if (this.destroyed || events.length === 0) return;
    const numbersPerUid = new Map<number, number>();
    for (const ev of events) {
      switch (ev.type) {
        case 'roomEntered':
          if (this.builtRoomKey !== this.roomKeyOf(view)) this.buildRoom(view);
          break;
        case 'combatStarted':
          this.onCombatStarted(view);
          break;
        case 'doorLocked':
          this.room.playDoorLocked();
          break;
        case 'basicAttack':
          if (ev.category === 'ranged') {
            const c = this.weaponColor.get(ev.weaponId) ?? RENDER_COLORS.white;
            const rad = (ev.dirDeg * Math.PI) / 180;
            this.vfx.sparks(ev.x + Math.cos(rad) * 8, ev.y + Math.sin(rad) * 8, lightenColor(c, 0.4), 3);
          }
          break;
        case 'starterFallback':
          this.vfx.puff(view.player.x, view.player.y - 6, RENDER_COLORS.starterPuff, 2);
          break;
        case 'enemyDamaged': {
          const k = numbersPerUid.get(ev.uid) ?? 0;
          numbersPerUid.set(ev.uid, k + 1);
          this.onEnemyDamaged(ev, view, k);
          break;
        }
        case 'enemyKilled':
          this.onEnemyKilled(ev);
          break;
        case 'impact':
          this.vfx.ring(ev.x, ev.y, 3, ev.radiusPx, hexToNumber(ev.color), 360, { width: 2 });
          this.vfx.disc(ev.x, ev.y, 2, ev.radiusPx * 0.8, lightenColor(hexToNumber(ev.color), 0.3), 260, 0.35);
          this.vfx.droplets(ev.x, ev.y, lightenColor(hexToNumber(ev.color), 0.35), 8);
          break;
        case 'bulletErased':
          if (ev.by === 'dash') this.onSkillClearedBullet(ev, view);
          else this.playBulletErased(ev.x, ev.y, hexToNumber(ev.color));
          break;
        case 'skillCast':
          this.onSkillCast(ev);
          break;
        case 'dashEnded':
          if (ev.reason !== 'canceled') {
            const character = this.characterOf(view);
            const c = character !== undefined ? hexToNumber(character.skill.vfxColor) : RENDER_COLORS.white;
            this.vfx.petals(ev.x, ev.y, c, 6);
          }
          break;
        case 'pulse':
          this.onPulse(ev);
          break;
        case 'pulseSkipped': {
          const c = this.skillColor.get(ev.skillId) ?? RENDER_COLORS.white;
          this.vfx.ring(view.player.x, view.player.y, 4, 12, c, 260, { alpha: 0.4, width: 1 });
          break;
        }
        case 'enemyWindup':
          this.onEnemyWindup(ev, view);
          break;
        case 'enemyAttack':
          this.onEnemyAttack(ev);
          break;
        case 'chargeEnded':
          if (ev.reason === 'wall') {
            const pos = this.entities.positionOf(ev.uid);
            if (pos !== null) {
              this.vfx.droplets(pos.x, pos.y, RENDER_COLORS.white, ev.isBoss ? 10 : 5);
              this.vfx.ring(pos.x, pos.y, 4, ev.isBoss ? 34 : 18, RENDER_COLORS.white, 260, { alpha: 0.6 });
              if (ev.isBoss) this.shake(SHAKE.bossWall);
            }
          }
          break;
        case 'groundBlast': {
          const c = hexToNumber(ev.color);
          this.vfx.splashColumn(ev.x, ev.y, c, ev.radiusPx);
          this.vfx.ring(ev.x, ev.y, ev.radiusPx * 0.4, ev.radiusPx * 1.1, c, 380, { width: 2 });
          this.vfx.disc(ev.x, ev.y, ev.radiusPx * 0.5, ev.radiusPx, lightenColor(c, 0.25), 300, 0.4);
          this.vfx.droplets(ev.x, ev.y, lightenColor(c, 0.4), 12);
          break;
        }
        case 'bossPattern': {
          const b = view.boss;
          const c = this.patternColor.get(ev.patternId) ?? RENDER_COLORS.white;
          if (b !== null) this.vfx.ring(b.x, b.y, b.radius, b.radius + 14, c, 420, { alpha: 0.7, additive: true });
          break;
        }
        case 'bossPhaseChanged': {
          const b = view.boss;
          const rush = this.data.boss.patterns.find((p) => p.kind === 'charge') ?? this.data.boss.patterns[0];
          const c = rush !== undefined ? hexToNumber(rush.vfxColor) : RENDER_COLORS.white;
          this.vfx.screenFlash(c, 0.42, 520);
          this.shake(SHAKE.bossPhase);
          if (b !== null) {
            this.vfx.ring(b.x, b.y, b.radius, b.radius * 3.2, c, 650, { width: 3, additive: true });
            this.vfx.rays(b.x, b.y, b.radius, b.radius * 3, lightenColor(c, 0.3), 16, 560);
            this.vfx.petals(b.x, b.y, c, 16);
          }
          break;
        }
        case 'playerDamaged': {
          const p = view.player;
          this.entities.flashPlayerHurt(this.timeMs);
          this.shake(SHAKE.playerHit);
          if (ev.hpLost > 0) this.vfx.sparks(p.x, p.y, RENDER_COLORS.playerHurt, 6);
          if (ev.shieldLost > 0) this.vfx.ring(p.x, p.y, 6, 18, RENDER_COLORS.shield, 280, { width: 2, additive: true });
          this.vfx.screenFlash(RENDER_COLORS.playerHurt, ev.hpLost > 0 ? 0.18 : 0.08, 200);
          break;
        }
        case 'playerHitIgnored':
          this.vfx.ring(view.player.x, view.player.y, 5, 14, RENDER_COLORS.white, 200, { alpha: 0.55, width: 1, additive: true });
          break;
        case 'shieldRegen':
          this.vfx.twinkles(view.player.x, view.player.y - 4, RENDER_COLORS.shield, 2, 8);
          break;
        case 'roomCleared':
          this.onRoomCleared();
          break;
        case 'lootDropped': {
          const c = this.weaponColor.get(ev.weaponId) ?? RENDER_COLORS.white;
          this.vfx.twinkles(ev.x, ev.y, lightenColor(c, 0.5), 6, 12);
          this.vfx.rays(ev.x, ev.y, 4, 18, lightenColor(c, 0.3), 8, 420);
          break;
        }
        case 'lootEquipped': {
          const c = this.weaponColor.get(ev.weaponId) ?? RENDER_COLORS.white;
          const p = view.player;
          this.vfx.ring(p.x, p.y, 4, 20, c, 320, { width: 2, additive: true });
          this.vfx.twinkles(p.x, p.y - 6, lightenColor(c, 0.5), 6, 10);
          break;
        }
        case 'playerDied': {
          const p = view.player;
          this.vfx.screenFlash(RENDER_COLORS.playerHurt, 0.45, 600);
          this.shake(SHAKE.playerDied);
          this.vfx.puff(p.x, p.y, RENDER_COLORS.white, 8);
          break;
        }
        case 'doorUsed':
        case 'skillRejected':
        case 'runEnded':
          break;
      }
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    this.projectiles.destroy();
    this.swings.destroy();
    this.entities.destroy();
    this.telegraphs.destroy();
    this.floorItems.destroy();
    this.room.destroy();
    this.vfx.destroy();
    this.hint.destroy();
  }

  // -------------------------------------------------------------------------

  private roomKeyOf(view: RunSimView): string {
    return `${view.roomIndex}:${view.room.enterTick}`;
  }

  private characterOf(view: RunSimView): CharacterDef | undefined {
    return view.data.characters.find((c) => c.id === view.characterId);
  }

  private shake(s: { ms: number; intensity: number }): void {
    this.scene.cameras.main.shake(s.ms, s.intensity);
  }

  private onCombatStarted(view: RunSimView): void {
    for (const e of view.enemies) {
      const c = this.enemyColor.get(e.defId) ?? RENDER_COLORS.white;
      this.vfx.ring(e.x, e.y, 2, e.radius + 10, lightenColor(c, 0.4), 420, { width: 2, additive: true });
      this.vfx.droplets(e.x, e.y + e.radius * 0.5, lightenColor(c, 0.5), 4);
    }
    const b = view.boss;
    if (b !== null) {
      const first = this.data.boss.patterns[0];
      const c = first === undefined ? RENDER_COLORS.white : (this.patternColor.get(first.id) ?? RENDER_COLORS.white);
      this.vfx.ring(b.x, b.y, 4, b.radius * 2.2, lightenColor(c, 0.3), 650, { width: 3, additive: true });
      this.vfx.droplets(b.x, b.y + b.radius * 0.5, RENDER_COLORS.white, 12);
    }
  }

  private onEnemyDamaged(ev: Extract<SimEvent, { type: 'enemyDamaged' }>, view: RunSimView, stackIndex: number): void {
    const skillSource = ev.source === 'dash' || ev.source === 'pulse';
    const character = this.characterOf(view);
    let color: number = RENDER_COLORS.white;
    if (skillSource && character !== undefined) color = lightenColor(hexToNumber(character.skill.vfxColor), 0.35);
    else if (ev.source === 'swing' && view.player.swing !== null) color = lightenColor(hexToNumber(view.player.swing.color), 0.55);
    const radius = this.radiusOf(view, ev.uid);
    this.vfx.damageNumber(ev.x, ev.y - radius - 2, ev.amount, skillSource ? numberToHex(color) : RENDER_COLORS.numberDefault, skillSource, stackIndex);
    this.vfx.sparks(ev.x, ev.y, color, ev.isBoss ? 5 : 4);
  }

  private radiusOf(view: RunSimView, uid: number): number {
    if (view.boss !== null && view.boss.uid === uid) return view.boss.radius;
    for (const e of view.enemies) if (e.uid === uid) return e.radius;
    return 10;
  }

  private onEnemyKilled(ev: Extract<SimEvent, { type: 'enemyKilled' }>): void {
    this.entities.killCombatant(ev.uid);
    if (ev.isBoss) {
      const colors = [...this.patternColor.values()];
      this.vfx.screenFlash(RENDER_COLORS.white, 0.6, 700);
      this.shake(SHAKE.bossKilled);
      for (const c of colors) {
        this.vfx.petals(ev.x, ev.y, c, 10);
        this.vfx.ring(ev.x, ev.y, 8, 80, c, 900, { width: 3, additive: true });
      }
      this.vfx.rays(ev.x, ev.y, 16, 120, RENDER_COLORS.clearSparkle, 24, 900);
      this.vfx.puff(ev.x, ev.y, RENDER_COLORS.white, 14);
      return;
    }
    const c = this.enemyColor.get(ev.defId) ?? RENDER_COLORS.white;
    this.vfx.puff(ev.x, ev.y, lightenColor(c, 0.5), 7);
    this.vfx.droplets(ev.x, ev.y, lightenColor(c, 0.35), 6);
    this.vfx.ring(ev.x, ev.y, 3, 18, lightenColor(c, 0.4), 300, { width: 2 });
  }

  /** 기본 적탄 지우기 연출 (무기로 베어 낸 탄, 알 수 없는 clearVfx) */
  private playBulletErased(x: number, y: number, color: number): void {
    this.vfx.petals(x, y, color, 5);
    this.vfx.sparks(x, y, lightenColor(color, 0.6), 2);
  }

  /**
   * 대시 스킬이 지운 적탄: 현재 캐릭터 skill.clearVfx 이름으로 연출을 고른다.
   * 알 수 없는 이름은 기본 연출(부팅 때 AssetLoader 가 경고).
   */
  private onSkillClearedBullet(ev: Extract<SimEvent, { type: 'bulletErased' }>, view: RunSimView): void {
    const skill = this.characterOf(view)?.skill;
    const color = hexToNumber(ev.color);
    const clearVfx = skill !== undefined && skill.type === 'dash' ? skill.clearVfx : '';
    switch (clearVfx) {
      case SkillClearVfx.cherryPetalBurst:
        // 벚꽃잎 다발: 꽃잎을 더 많이 흩고 연한 꽃빛 고리가 퍼진다
        this.vfx.petals(ev.x, ev.y, color, 8);
        this.vfx.petals(ev.x, ev.y, lightenColor(color, 0.45), 4);
        this.vfx.ring(ev.x, ev.y, 2, 12, lightenColor(color, 0.35), 260, { alpha: 0.7, width: 1, additive: true });
        break;
      default:
        this.playBulletErased(ev.x, ev.y, color);
        break;
    }
  }

  private onSkillCast(ev: Extract<SimEvent, { type: 'skillCast' }>): void {
    const c = this.skillColor.get(ev.skillId) ?? RENDER_COLORS.white;
    if (ev.skillType === 'dash') {
      this.vfx.petals(ev.x, ev.y, c, 10);
      this.vfx.ring(ev.x, ev.y, 4, 22, lightenColor(c, 0.3), 260, { width: 2, additive: true });
      return;
    }
    // targetPulse: 시전자 주위로 물빛이 번진다
    this.vfx.ring(ev.x, ev.y, 6, 28, lightenColor(c, 0.3), 420, { width: 2, additive: true });
    this.vfx.twinkles(ev.x, ev.y, lightenColor(c, 0.5), 6, 14);
  }

  private onPulse(ev: Extract<SimEvent, { type: 'pulse' }>): void {
    const c = this.skillColor.get(ev.skillId) ?? RENDER_COLORS.white;
    const d = ev.radiusPx * 2;
    this.vfx.expandSprite(ev.x, ev.y, TextureKeys.vfxRipple, lightenColor(c, 0.2), d * 0.25, d * 1.05, 520, { additive: true });
    this.vfx.ring(ev.x, ev.y, ev.radiusPx * 0.3, ev.radiusPx, c, 460, { width: 2 });
    this.vfx.bloom(ev.x, ev.y, c, Math.min(d, 36), 700);
    this.vfx.petals(ev.x, ev.y, lightenColor(c, 0.3), 5);
  }

  private onEnemyWindup(ev: Extract<SimEvent, { type: 'enemyWindup' }>, view: RunSimView): void {
    const pos = this.entities.positionOf(ev.uid);
    if (pos === null) return;
    const radius = this.radiusOf(view, ev.uid);
    const c = ev.isBoss ? RENDER_COLORS.white : (this.enemyColor.get(ev.defId) ?? RENDER_COLORS.white);
    // 머리 위 작은 반짝 (선딜 시작 신호)
    this.vfx.twinkles(pos.x, pos.y - radius - 4, lightenColor(c, 0.6), 2);
  }

  private onEnemyAttack(ev: Extract<SimEvent, { type: 'enemyAttack' }>): void {
    const c = ev.isBoss ? RENDER_COLORS.white : (this.enemyColor.get(ev.defId) ?? RENDER_COLORS.white);
    const rad = (ev.dirDeg * Math.PI) / 180;
    switch (ev.attackKind) {
      case 'line':
      case 'fan':
        this.vfx.sparks(ev.x + Math.cos(rad) * 8, ev.y + Math.sin(rad) * 8, lightenColor(c, 0.5), 4);
        break;
      case 'charge':
        this.vfx.droplets(ev.x, ev.y, lightenColor(c, 0.5), ev.isBoss ? 10 : 5);
        break;
      case 'radial':
        this.vfx.ring(ev.x, ev.y, 6, 30, RENDER_COLORS.white, 300, { alpha: 0.6, additive: true });
        break;
      default:
        break;
    }
  }

  private onRoomCleared(): void {
    this.projectiles.suppressNextPops();
    this.vfx.screenFlash(RENDER_COLORS.clearSparkle, 0.16, 420);
    this.vfx.twinkles(this.roomW / 2, this.roomH / 2, RENDER_COLORS.clearSparkle, 14, Math.min(this.roomW, this.roomH) * 0.45);
    const door = this.room.doorPosition;
    if (door !== null) {
      const glow = this.room.doorGlowColor;
      this.room.playDoorOpen();
      this.vfx.ring(door.x, door.y, 6, 34, glow, 600, { width: 2, additive: true });
      this.vfx.rays(door.x, door.y, 10, 30, glow, 10, 520);
      this.vfx.droplets(door.x, door.y, glow, 10);
    }
  }

  private updateHint(view: RunSimView, timeMs: number): void {
    const prompt = view.getInteraction();
    const hintW = this.hint.displayWidth;
    const hintH = this.hint.displayHeight;
    let candidates: HintCandidate[] | null = null;
    let targetKey = '';
    if (prompt !== null && view.player.alive) {
      if (prompt.kind === 'loot') {
        const item = this.floorItems.iconBoundsOf(prompt.floorUid);
        if (item !== null) {
          candidates = lootHintCandidates(item, item.halfWidth, hintW, hintH);
          targetKey = `loot:${prompt.floorUid}`;
        }
      } else if (prompt.open) {
        const door = this.room.doorPosition;
        if (door !== null) {
          const wall = nearestWall(door.x, door.y, this.roomW, this.roomH);
          candidates = doorHintCandidates(door, this.room.doorHalfSize, wall, hintW, hintH, view.player);
          targetKey = 'door';
        }
      }
    }
    if (candidates === null) {
      this.hint.setVisible(false);
      this.hintTargetKey = '';
      this.hintSlot = null;
      return;
    }
    // 플레이어 스프라이트(얼굴)를 가리지 않는 자리 — 모든 후보가 겹치면 머리 위
    const sprite = this.entities.playerSprite;
    const avoid = sprite !== null ? this.hintAvoidBox(sprite) : null;
    if (sprite !== null && avoid !== null) candidates.push(headHintCandidate(sprite.x, avoid.top));
    if (targetKey !== this.hintTargetKey) {
      this.hintTargetKey = targetKey;
      this.hintSlot = null;
    }
    const choice = chooseHintAnchor(candidates, hintW, hintH, avoid, this.room.safeArea, this.hintSlot);
    if (choice === null) {
      this.hint.setVisible(false);
      return;
    }
    this.hintSlot = choice.slot;
    const bob = Math.round(Math.sin(timeMs / HINT_BOB.periodMs) * HINT_BOB.amplitudePx);
    this.hint.setPosition(Math.round(choice.x), Math.round(choice.y) + bob);
    this.hint.setVisible(true);
  }

  /** 힌트가 피할 플레이어 영역 (SD 프레임에서 좌우 투명 여백을 뺀 사각형, renderMath.spriteAvoidBox) */
  private hintAvoidBox(sprite: Phaser.GameObjects.Sprite): Box {
    return spriteAvoidBox(sprite.x, sprite.y, sprite.displayWidth, sprite.displayHeight, sprite.originX, sprite.originY);
  }
}
