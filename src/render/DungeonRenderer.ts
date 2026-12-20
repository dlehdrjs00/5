/**
 * 던전 렌더러 — RunSimView(읽기 전용 상태)와 SimEvent(틱 이벤트)만으로 방을 그린다.
 *
 * - 카메라: setViewport(world.x, world.y, world.width, world.height).setZoom(world.zoom).centerOn(방 중심),
 *   setRoundPixels(true). SD 스프라이트/타일은 pixelArt(nearest).
 * - buildRoom(view): 방 생성 직후 + roomEntered 후 호출 (render 도 방이 바뀐 것을 감지하면 스스로 다시 만든다).
 * - beginFrame(dt): 연출 시계를 갱신하고 히트스톱을 제외한 누산 시간을 반환한다.
 * - render(view, dt): 매 프레임 상태 동기화 (uid 기반 스프라이트 풀).
 * - handleEvents(events, view): 일회성 VFX (데미지 숫자·파티클·플래시·카메라 흔들림).
 *   참격 스킬이 적탄을 지우면(bulletErased, by 'slash') skill.clearVfx 이름(SkillClearVfx)으로 연출을 고른다.
 * - 상호작용 키 힌트는 플레이어 스프라이트와 겹치지 않는 자리(문틀 바깥 양옆 → 머리 위, 아이템 위 → 옆 → 머리 위)
 *   가운데 고르고 방 안전 영역 안으로 들인다. 고른 자리는 자리 이름(HintSlot)으로 기억해 비어 있는 동안 유지한다
 *   (renderMath.chooseHintAnchor).
 * - 시각 연출은 렌더러 전용이며 시뮬레이션 상태를 바꾸지 않는다.
 *
 * 내부 구성 (깊이 순): RoomLayer(바닥·문) → FloorItemLayer → UltimateLayer → HitParticles → TelegraphLayer → VfxLayer(배경 연출) → EntityLayer(그림자·엔티티·HP 바)
 *                    → SwingLayer → ProjectileLayer (데미지 숫자는 탄 뒤)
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
import { HitAudio, HitSourceTracker, type HitSound } from './HitAudio';
import { HitFeel, kindOfHit, takesFocus, type HitEvent } from './HitFeel';
import { HitParticles } from './HitParticles';
import { EntityLayer } from './EntityLayer';
import { FloorItemLayer } from './FloorItemLayer';
import { ProjectileLayer } from './ProjectileLayer';
import { RoomLayer } from './RoomLayer';
import { SwingLayer } from './SwingLayer';
import { TelegraphLayer } from './TelegraphLayer';
import { UltimateLayer } from './UltimateLayer';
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
export class DungeonRenderer {
  private readonly scene: Phaser.Scene;
  private readonly data: Readonly<GameData>;
  private readonly layout: ScreenLayout;
  private readonly roomW: number;
  private readonly roomH: number;

  private readonly room: RoomLayer;
  private readonly floorItems: FloorItemLayer;
  private readonly telegraphs: TelegraphLayer;
  private readonly ultimate: UltimateLayer;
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

  private readonly hitFeel = new HitFeel();
  private readonly hitParticles: HitParticles;
  private readonly audio: HitAudio;
  private readonly hitSources = new HitSourceTracker();
  private readonly motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private readonly baseScrollX: number;
  private readonly baseScrollY: number;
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
    this.baseScrollX = cam.scrollX;
    this.baseScrollY = cam.scrollY;
    this.hitParticles = new HitParticles(scene);
    this.audio = new HitAudio(scene.sound);
    cam.setBackgroundColor(RENDER_COLORS.dungeonBg);

    for (const w of data.weapons) this.weaponColor.set(w.id, hexToNumber(w.color));
    for (const c of data.characters) this.skillColor.set(c.skill.id, hexToNumber(c.skill.vfxColor));
    for (const e of data.enemies) this.enemyColor.set(e.id, hexToNumber(e.color));
    for (const p of data.boss.patterns) this.patternColor.set(p.id, hexToNumber(p.vfxColor));

    this.room = new RoomLayer(scene, data);
    this.vfx = new VfxLayer(scene, roomW, roomH);
    this.floorItems = new FloorItemLayer(scene, data, this.vfx);
    this.telegraphs = new TelegraphLayer(scene);
    this.ultimate = new UltimateLayer(scene);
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
    this.pauseFeedback();
    this.hitSources.reset();
    this.vfx.clearTransient();
    this.ultimate.clear();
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

  /** 이벤트 처리보다 먼저 실제 경과 시간을 소비해, 이번 프레임의 새 타격은 0ms부터 보인다. */
  beginFrame(delta: number): number {
    const reduced = this.motion?.matches ?? false;
    this.vfx.setReducedMotion(reduced);
    this.entities.setReducedMotion(reduced);
    this.timeMs += Math.min(MAX_FRAME_DT_MS, Math.max(0, Number.isFinite(delta) ? delta : 0));
    return this.hitFeel.advance(delta, reduced);
  }

  get inHitStop(): boolean { return this.hitFeel.stopRemainingMs > 0; }

  pauseFeedback(): void {
    if (this.destroyed) return;
    this.audio.stop();
    this.hitFeel.reset();
    this.hitParticles.clear();
    this.scene.cameras.main.setScroll(this.baseScrollX, this.baseScrollY);
  }

  /** 매 프레임 */
  render(view: RunSimView, frameDtMs: number): void {
    if (this.destroyed) return;
    if (this.builtRoomKey !== this.roomKeyOf(view)) this.buildRoom(view);
    const dt = Math.min(MAX_FRAME_DT_MS, Math.max(0, Number.isFinite(frameDtMs) ? frameDtMs : 0));
    // 월드 카메라만 고정 원점으로부터 이동한다. HUD, 컷인, 터치 버튼은 DOM에 남는다.
    // Phaser의 roundPixels는 scroll을 내림한다. 음수의 미세 잔여값도 한 픽셀로 튀지 않게 먼저 반올림한다.
    this.scene.cameras.main.setScroll(this.baseScrollX + Math.round(this.hitFeel.offsetX),
      this.baseScrollY + Math.round(this.hitFeel.offsetY));
    const t = this.timeMs;
    this.room.update(view, t, dt);
    this.floorItems.render(view, t);
    this.ultimate.render(view, this.hitFeel.reduced);
    this.telegraphs.render(view, t);
    this.hitParticles.render(t);
    this.entities.render(view, t, dt);
    this.swings.render(view, t);
    this.projectiles.render(view);
    this.vfx.update(dt, view.player);
    this.updateHint(view, t);
  }

  /** 틱 이벤트 → 일회성 연출 */
  handleEvents(events: readonly SimEvent[], view: RunSimView): void {
    if (this.destroyed || events.length === 0) return;
    const numbersPerUid = new Map<number, number>();
    let focus: HitSound | null = null;
    let soundEvent: HitEvent | null = null;
    let focusX = 0, focusY = 0;
    let lethal: Extract<SimEvent, { type: 'enemyDamaged' }> | undefined;
    for (const ev of events) {
      if (ev.type === 'enemyDamaged' || ev.type === 'enemyKilled' || ev.type === 'playerDamaged') {
        const kind = kindOfHit(ev);
        if (kind !== null) {
          const source = ev.type === 'enemyKilled' && lethal?.uid === ev.uid ? lethal : ev;
          const { dx, dy } = this.react(source, kind, view);
          if (takesFocus(focus, kind)) {
            focus = kind;
            soundEvent = source;
            focusX = dx;
            focusY = dy;
          }
        } else if (ev.type === 'enemyDamaged') {
          lethal = ev;
        }
      }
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
          if (ev.by === 'slash') this.onSkillClearedBullet(ev, view);
          else if (ev.by === 'ultimate') {
            // 탄막 전체를 지울 때 기본 탄 소멸 효과와 중복하지 않는다.
            this.projectiles.suppressNextPops();
            if (!this.hitFeel.reduced) this.vfx.petals(ev.x, ev.y, hexToNumber(ev.color), 3);
          } else this.playBulletErased(ev.x, ev.y, hexToNumber(ev.color));
          break;
        case 'ultimateCast':
          this.swings.clear();
          this.vfx.cancelSlash();
          this.audio.play('skill', ev.ultimateId);
          break;
        case 'ultimateReady':
          this.audio.play('skill', 'ultimate_ready');
          break;
        case 'ultimatePulse':
          // 바닥 이펙트는 화면을 그릴 때 실제 파동의 진행 틱에서 복원한다.
          break;
        case 'skillCast':
          this.onSkillCast(ev, view);
          break;
        case 'dodgeStarted': {
          this.swings.clear();
          const skill = this.characterOf(view)?.skill;
          this.vfx.dodge(ev.x, ev.y, skill ? hexToNumber(skill.vfxColor) : RENDER_COLORS.white);
          this.audio.play('dodge');
          break;
        }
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
              if (ev.isBoss) this.hitFeel.kick(true, 0, 1);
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
          this.hitFeel.kick(true, 1, 0);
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
          this.vfx.screenFlash(RENDER_COLORS.playerHurt, 0.45, 600);
          break;
        }
        case 'doorUsed':
        case 'skillRejected':
        case 'runEnded':
          break;
      }
    }
    const profile = this.hitSources.resolve(events, view, soundEvent);
    if (focus !== null) {
      this.hitFeel.trigger(focus, focusX, focusY);
      this.audio.play(focus, profile);
      // 마지막 위치의 기존 탄 소멸 불꽃이 타격 파편과 이중으로 보이지 않게 한다.
      this.projectiles.suppressNextPops();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    this.hitSources.reset();
    this.audio.destroy();
    this.hitParticles.destroy();
    this.ultimate.destroy();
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

  /** 판정 위치는 읽기만 한다. 입사 방향을 알 수 없는 광역 피해는 플레이어→표적 방향으로 표현한다. */
  private react(ev: HitEvent, kind: HitSound, view: RunSimView): { dx: number; dy: number } {
    const p = view.player;
    const hurt = ev.type === 'playerDamaged';
    const { x, y } = hurt ? p : ev;
    const radius = hurt ? p.radius : this.radiusOf(view, ev);
    let angle: number | undefined;
    if (hurt) {
      angle = this.projectiles.incomingAngle('enemy', x, y, radius) ?? 90;
    } else if (ev.type === 'enemyDamaged') {
      if (ev.source === 'swing') angle = p.swing?.dirDeg;
      if (ev.source === 'slash' && p.skill?.type === 'slash') angle = p.skill.dirDeg;
      if (ev.source === 'ultimate' && p.ultimate) {
        angle = Math.atan2(y - p.ultimate.y, x - p.ultimate.x) * 180 / Math.PI;
      }
      if (ev.source === 'projectile') angle = this.projectiles.incomingAngle('player', x, y, radius);
    }
    const rad = angle !== undefined ? angle * Math.PI / 180 :
      x === p.x && y === p.y ? p.facingDeg * Math.PI / 180 : Math.atan2(y - p.y, x - p.x);
    const dx = Math.cos(rad), dy = Math.sin(rad);
    if (!hurt && kind !== 'kill') this.entities.hitCombatant(ev.uid, dx, dy, this.timeMs);
    this.hitParticles.burst(kind, view.characterId, x, y, radius, dx, dy, this.timeMs);
    return { dx, dy };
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
    const skillSource = ev.source === 'slash' || ev.source === 'pulse' || ev.source === 'ultimate';
    const character = this.characterOf(view);
    let color: number = RENDER_COLORS.white;
    if (skillSource && character !== undefined) {
      const def = ev.source === 'ultimate' ? character.ultimate : character.skill;
      color = lightenColor(hexToNumber(def.vfxColor), 0.35);
    }
    const radius = this.radiusOf(view, ev);
    this.vfx.damageNumber(ev.x, ev.y - radius - 2, ev.amount, skillSource ? numberToHex(color) : RENDER_COLORS.numberDefault, skillSource, stackIndex);
  }

  private radiusOf(view: RunSimView, ev: { uid: number; isBoss: boolean; defId: string }): number {
    // 처치 틱에는 대상이 이미 목록에서 빠져 있다. 막타도 원래 반경 밖에서 보이게 한다.
    if (ev.isBoss) return view.boss?.radius ?? this.data.boss.radiusPx;
    for (const e of view.enemies) if (e.uid === ev.uid) return e.radius;
    return this.data.enemies.find(e => e.id === ev.defId)?.radiusPx ?? 10;
  }

  private onEnemyKilled(ev: Extract<SimEvent, { type: 'enemyKilled' }>): void {
    this.entities.killCombatant(ev.uid, this.timeMs);
    if (ev.isBoss) {
      const colors = [...this.patternColor.values()];
      this.vfx.screenFlash(RENDER_COLORS.white, 0.6, 700);
      for (const c of colors) {
        this.vfx.ring(ev.x, ev.y, 8, 80, c, 900, { width: 3, additive: true });
      }
      this.vfx.rays(ev.x, ev.y, 16, 120, RENDER_COLORS.clearSparkle, 24, 900);
    }
  }

  /** 기본 적탄 지우기 연출 (무기로 베어 낸 탄, 알 수 없는 clearVfx) */
  private playBulletErased(x: number, y: number, color: number): void {
    this.vfx.petals(x, y, color, 5);
    this.vfx.sparks(x, y, lightenColor(color, 0.6), 2);
  }

  /**
   * 참격 스킬이 지운 적탄: 현재 캐릭터 skill.clearVfx 이름으로 연출을 고른다.
   * 알 수 없는 이름은 기본 연출(부팅 때 AssetLoader 가 경고).
   */
  private onSkillClearedBullet(ev: Extract<SimEvent, { type: 'bulletErased' }>, view: RunSimView): void {
    const skill = this.characterOf(view)?.skill;
    const color = hexToNumber(ev.color);
    const clearVfx = skill !== undefined && skill.type === 'slash' ? skill.clearVfx : '';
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

  private onSkillCast(ev: Extract<SimEvent, { type: 'skillCast' }>, view: RunSimView): void {
    const c = this.skillColor.get(ev.skillId) ?? RENDER_COLORS.white;
    if (ev.skillType === 'slash') {
      const skill = this.characterOf(view)?.skill;
      if (skill?.type === 'slash') {
        if (skill.cancelActiveSwing) this.swings.clear();
        this.vfx.foxFireSlash({ x: ev.x, y: ev.y, dirDeg: ev.dirDeg, color: c,
          range: skill.range, arcDeg: skill.arcDeg, duration: skill.duration });
      }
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
    const radius = this.radiusOf(view, ev);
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
