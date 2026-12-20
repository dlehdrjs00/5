/**
 * 엔티티 레이어 — 플레이어·마스코트·일반 적·보스 스프라이트를 uid 기준 풀로 동기화한다.
 *
 * 플레이어: SD 시트(idle/walk 애니), facingDeg 의 cos < 0 이면 flipX, 무적이면 깜박임, 그림자,
 *          피격 시 붉은 플래시, 회피 중 잔상(skill vfxColor). 사망 시 회색으로 쓰러짐.
 *          우선순위 = 피격 플래시 > 무적 깜박임 > 기본 (플래시 중엔 알파 1, renderMath.playerFlashState).
 * 마스코트: cosmeticOnly 팔로워 (MascotFollower) — 방 안전 영역 안으로 들인다.
 * 적:      적 시트 애니, 피격 이벤트 기반 플래시·압축·반동, windup 떨림, 피해 입은 적은 HP 바.
 *          HP 바는 머리 위가 기본이고, 위쪽 벽에 붙어 자리가 없으면 몸 아래에 그린다 (renderMath.placeEnemyHpBar).
 * 보스:    보스 시트 애니, 2페이즈면 돌진(charge) 패턴 vfxColor 계열 틴트 + 오라, 피격 플래시.
 * 사라진 uid 는 제거하고, enemyKilled 이벤트를 받은 적은 짧은 소멸 연출 후 제거한다.
 */
import * as Phaser from 'phaser';
import type { CharacterDef, GameData } from '../types/gameData';
import type { BossState, EnemyState, PlayerState, RunSimView } from '../sim/simTypes';
import { DEG2RAD } from '../sim/geometry';
import { isWithin } from '../sim/time';
import { AnimKeys, SpriteFrames, TextureKeys } from '../systems/textureKeys';
import { DEPTH, entityDepth } from './depth';
import { FALLBACK_COLORS, RENDER_COLORS, darkenColor, hexToNumber, lightenColor, mixColor } from './colors';
import { MascotFollower } from './MascotFollower';
import { ENEMY_HP_BAR, SPRITE_ORIGIN_Y, placeEnemyHpBar, playerFlashState, type Box } from './renderMath';
import { SD_FOOT_ROW, faceSd, frameSize, loadedSdAxis, playLoop, resolveTexture, setAnimSpeed, textureOr } from './textures';
import type { VfxLayer } from './VfxLayer';

/** 피격·소멸은 시뮬레이션 틱과 분리된 표시 시간으로만 진행한다. */
const HIT_FLASH_MS = 70;
const HIT_RECOVERY_MS = 100;
const HIT_PUSH_PX = 2.5;
const DEATH_POP_MS = 60;
const DEATH_END_MS = 180;
/** 플레이어 피격 플래시(ms) */
const PLAYER_HURT_FLASH_MS = 120;
/** 등장 페이드(ms) */
const SPAWN_FADE_MS = 280;
/** 회피 잔상 간격/수명(ms) */
const AFTERIMAGE_INTERVAL_MS = 75;
const AFTERIMAGE_LIFE_MS = 155;
const AFTERIMAGE_POOL_MAX = 2;
/** windup 떨림 주기(ms) */
const SHAKE_PERIOD_MS = 50;
/** 좌우 반전 판단 임계값 (cos) */
const FLIP_EPS = 0.05;

interface CombatantVisual {
  uid: number;
  isBoss: boolean;
  defId: string;
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Image;
  aura: Phaser.GameObjects.Image | null;
  textureKey: string;
  animKey: string;
  color: number;
  bornMs: number;
  facingLeft: boolean;
  seen: boolean;
  /** 매번 새로 계산한 원래 표시 자세. 반동이 다음 프레임의 기준에 누적되지 않는다. */
  baseX: number;
  baseY: number;
  baseScale: number;
  baseTint: number | null;
  hit: { dx: number; dy: number; startMs: number } | null;
}

interface PlayerVisual {
  characterId: string;
  bodyAxis: number | null;
  character: CharacterDef;
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Image;
  aura: Phaser.GameObjects.Image;
  textureKey: string;
  idleKey: string;
  walkKey: string;
  skillColor: number;
  facingLeft: boolean;
  hurtUntilMs: number;
}

interface Afterimage {
  sprite: Phaser.GameObjects.Sprite;
  startMs: number;
  active: boolean;
}

function facingLeftOf(deg: number, previous: boolean): boolean {
  const c = Math.cos(deg * DEG2RAD);
  if (c < -FLIP_EPS) return true;
  if (c > FLIP_EPS) return false;
  return previous;
}

export class EntityLayer {
  private readonly scene: Phaser.Scene;
  private readonly data: Readonly<GameData>;
  private readonly vfx: VfxLayer;
  private readonly shadowKey: string;
  private readonly hpGfx: Phaser.GameObjects.Graphics;
  /** 2페이즈 틴트 색 (돌진 패턴 vfxColor — 없으면 첫 패턴) */
  private readonly bossPhase2Color: number;
  /** HP 바·마스코트를 들여놓는 영역 (방 − 위쪽 벽 앞단) */
  private readonly safeArea: Box;

  private player: PlayerVisual | null = null;
  private mascot: MascotFollower | null = null;
  private readonly combatants = new Map<number, CombatantVisual>();
  private readonly afterimages: Afterimage[] = [];
  private lastAfterimageMs = -Infinity;
  private readonly dying = new Map<CombatantVisual, number>();
  private reducedMotion = false;
  private destroyed = false;

  constructor(scene: Phaser.Scene, data: Readonly<GameData>, vfx: VfxLayer, safeArea: Box) {
    this.scene = scene;
    this.data = data;
    this.vfx = vfx;
    this.safeArea = { ...safeArea };
    const rush = data.boss.patterns.find((p) => p.kind === 'charge') ?? data.boss.patterns[0];
    this.bossPhase2Color = rush !== undefined ? hexToNumber(rush.vfxColor) : RENDER_COLORS.white;
    this.shadowKey = textureOr(scene, TextureKeys.vfxShadow, { width: 16, height: 6, color: RENDER_COLORS.shadow, shape: 'ellipse' });
    this.hpGfx = scene.add.graphics().setDepth(DEPTH.hpBar);
  }

  /** 플레이어 스프라이트 위치 (VFX 기준점) */
  get playerSprite(): Phaser.GameObjects.Sprite | null {
    return this.player?.sprite ?? null;
  }

  /** uid 의 현재 표시 위치 (없으면 null) */
  positionOf(uid: number): { x: number; y: number } | null {
    const v = this.combatants.get(uid);
    return v === undefined ? null : { x: v.sprite.x, y: v.sprite.y };
  }

  /** 매 프레임 동기화 */
  render(view: RunSimView, timeMs: number, dtMs: number): void {
    if (this.destroyed) return;
    this.syncPlayer(view, timeMs, dtMs);
    this.syncCombatants(view, timeMs);
    this.updateDeaths(timeMs);
    this.updateAfterimages(timeMs);
    this.drawHpBars(view);
  }

  /** 방 입장: 적 풀을 비우고 마스코트를 플레이어 곁으로 붙인다 */
  resetRoom(view: RunSimView): void {
    for (const v of this.combatants.values()) this.destroyCombatant(v);
    this.combatants.clear();
    this.clearDeaths();
    this.clearAfterimages();
    this.hpGfx.clear();
    const p = view.player;
    const pv = this.ensurePlayer(view);
    if (pv !== null) {
      pv.facingLeft = facingLeftOf(p.facingDeg, false);
      this.mascot?.snap(p.x, p.y, pv.facingLeft);
    }
  }

  /** 플레이어 피격 → 붉은 플래시 */
  flashPlayerHurt(timeMs: number): void {
    if (!this.reducedMotion && this.player !== null) this.player.hurtUntilMs = timeMs + PLAYER_HURT_FLASH_MS;
  }

  /** 정지 중 설정을 바꿔도 이전 플래시·잔상이 다음 방 또는 재개 시점까지 남지 않게 한다. */
  setReducedMotion(value: boolean): void {
    if (this.reducedMotion === value) return;
    this.reducedMotion = value;
    if (!value) return;
    for (const v of this.combatants.values()) {
      if (v.hit === null) continue;
      v.hit = null;
      this.applyReaction(v, 0);
    }
    this.clearDeaths();
    this.clearAfterimages();
    if (this.player !== null) {
      this.player.hurtUntilMs = 0;
      if (this.player.sprite.tintFill) this.player.sprite.clearTint();
    }
  }

  /** 공격 방향 단위 벡터. 같은 uid 연타는 마지막 방향 하나로 대체한다. */
  hitCombatant(uid: number, dx: number, dy: number, timeMs: number): void {
    const v = this.combatants.get(uid);
    if (!this.reducedMotion && v !== undefined) v.hit = { dx, dy, startMs: timeMs };
  }

  /** enemyKilled → 스프라이트를 풀에서 빼서 소멸 연출 */
  killCombatant(uid: number, timeMs: number): void {
    const v = this.combatants.get(uid);
    if (v === undefined) return;
    this.combatants.delete(uid);
    if (this.reducedMotion) {
      this.destroyCombatant(v);
      return;
    }
    v.sprite.anims.stop();
    v.hit = null;
    v.sprite.setPosition(v.baseX, v.baseY).setDepth(DEPTH.entity - 1);
    if (v.aura !== null) {
      v.aura.destroy();
      v.aura = null;
    }
    this.dying.set(v, timeMs);
  }

  /** 멈춘 마지막 프레임을 확대하고, 플레이어와 탄환 아래에서 그 프레임 자체를 잔상으로 지운다. */
  private updateDeaths(timeMs: number): void {
    for (const [v, startMs] of this.dying) {
      const age = timeMs - startMs;
      if (age >= DEATH_END_MS) {
        this.destroyCombatant(v);
        this.dying.delete(v);
        continue;
      }
      const pop = Math.min(1, age / DEATH_POP_MS);
      const fade = Math.max(0, age - DEATH_POP_MS) / (DEATH_END_MS - DEATH_POP_MS);
      this.setHitTint(v, age < DEATH_POP_MS);
      v.sprite.setScale(v.baseScale * (1 + 0.24 * pop * (2 - pop))).setAlpha(1 - fade);
      v.shadow.setAlpha(1 - pop);
    }
  }

  private clearDeaths(): void {
    for (const v of this.dying.keys()) this.destroyCombatant(v);
    this.dying.clear();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const v of this.combatants.values()) this.destroyCombatant(v);
    this.combatants.clear();
    this.clearDeaths();
    for (const a of this.afterimages) a.sprite.destroy();
    this.afterimages.length = 0;
    if (this.player !== null) {
      this.player.sprite.destroy();
      this.player.shadow.destroy();
      this.player.aura.destroy();
      this.player = null;
    }
    this.mascot?.destroy();
    this.mascot = null;
    this.hpGfx.destroy();
  }

  // -------------------------------------------------------------------------
  // 플레이어
  // -------------------------------------------------------------------------

  private ensurePlayer(view: RunSimView): PlayerVisual | null {
    const id = view.characterId;
    if (this.player !== null && this.player.characterId === id) return this.player;
    const character = view.data.characters.find((c) => c.id === id) ?? this.data.characters.find((c) => c.id === id);
    if (character === undefined) return null;
    if (this.player !== null) {
      this.player.sprite.destroy();
      this.player.shadow.destroy();
      this.player.aura.destroy();
    }
    this.mascot?.destroy();
    const scene = this.scene;
    const textureKey = TextureKeys.sd(id);
    const resolved = resolveTexture(
      scene,
      textureKey,
      { width: 14, height: 22, color: hexToNumber(character.palette.outfit), shape: 'rect' },
      SpriteFrames.sd.idle[0],
    );
    const sprite = scene.add.sprite(view.player.x, view.player.y, resolved.key, resolved.frame);
    sprite.setOrigin(0.5, resolved.isFallback ? 0.5 : SPRITE_ORIGIN_Y.sd);
    const shadow = scene.add.image(0, 0, this.shadowKey).setDepth(DEPTH.shadow);
    const auraKey = textureOr(scene, TextureKeys.vfxRipple, { width: 32, height: 32, color: RENDER_COLORS.white, shape: 'ring' });
    const aura = scene.add.image(0, 0, auraKey);
    aura.setBlendMode(Phaser.BlendModes.ADD);
    aura.setVisible(false);
    aura.setDepth(DEPTH.shadow + 0.5);
    this.player = {
      characterId: id,
      bodyAxis: loadedSdAxis(scene, resolved.key),
      character,
      sprite,
      shadow,
      aura,
      textureKey,
      idleKey: AnimKeys.sdIdle(id),
      walkKey: AnimKeys.sdWalk(id),
      skillColor: hexToNumber(character.skill.vfxColor),
      facingLeft: false,
      hurtUntilMs: 0,
    };
    this.mascot = new MascotFollower(scene, character, this.player.bodyAxis !== null);
    this.mascot.setBounds(this.safeArea);
    return this.player;
  }

  private syncPlayer(view: RunSimView, timeMs: number, dtMs: number): void {
    const pv = this.ensurePlayer(view);
    if (pv === null) return;
    const p: PlayerState = view.player;
    const sprite = pv.sprite;
    pv.facingLeft = facingLeftOf(p.facingDeg, pv.facingLeft);
    sprite.setPosition(p.x, p.y);
    faceSd(sprite, pv.facingLeft, pv.bodyAxis);
    sprite.setDepth(entityDepth(p.y));
    const dodging = p.dodge != null;
    const pulsing = p.skill !== null && p.skill.type === 'targetPulse';

    if (!p.alive) {
      // 쓰러짐
      if (sprite.anims.isPlaying) sprite.anims.stop();
      sprite.setTint(RENDER_COLORS.deadTint);
      sprite.setAngle(pv.facingLeft ? -90 : 90);
      sprite.setAlpha(0.85);
      pv.shadow.setPosition(p.x, p.y + p.radius * 0.6).setScale(1.4, 1).setAlpha(0.6);
      pv.aura.setVisible(false);
      this.mascot?.update(dtMs, timeMs, p.x, p.y - 4, pv.facingLeft, sprite.depth);
      this.mascot?.setAlpha(0.6);
      return;
    }
    sprite.setAngle(0);
    const walking = dodging || (p.moving && p.skill?.type !== 'slash');
    playLoop(sprite, walking ? pv.walkKey : pv.idleKey, pv.textureKey);
    setAnimSpeed(sprite, dodging ? 2 : 1);

    // 피격 플래시 > 무적 깜박임 > 기본 (플래시 중에는 깜박임 알파를 적용하지 않는다)
    const invulnerable = view.isPlayerInvulnerable();
    const flash = this.reducedMotion
      ? { hurtFlash: false, alpha: invulnerable && !dodging ? 0.75 : 1 }
      : playerFlashState(timeMs, pv.hurtUntilMs, invulnerable, dodging);
    if (flash.hurtFlash) sprite.setTintFill(RENDER_COLORS.playerHurt);
    else sprite.clearTint();
    // 큰 바닥 문양 위에서 시전자를 잃지 않도록 궁극기 무적 때만 점멸의 최저 불투명도를 높인다.
    const protectedCast = p.ultimate && isWithin(view.tick, p.ultimate.startTick,
      view.data.meta.rules.ultimate.invulnerableMs, view.tickHz);
    sprite.setAlpha(protectedCast ? Math.max(0.75, flash.alpha) : flash.alpha);

    // 그림자 (발밑)
    const shadowW = frameSize(this.scene, this.shadowKey, 16, 6).w;
    const shadowScale = (p.radius * 2) / Math.max(1, shadowW);
    const footOffset = pv.bodyAxis === null ? p.radius * 0.7 : SD_FOOT_ROW - sprite.displayOriginY;
    pv.shadow.setPosition(p.x, p.y + footOffset).setScale(shadowScale).setAlpha(1);

    // 수채화 정원(targetPulse) 지속 중: 발밑 물빛 고리
    if (pulsing) {
      const pulse = 0.5 + 0.5 * Math.sin(timeMs / 120);
      pv.aura.setVisible(true);
      pv.aura.setTint(pv.skillColor);
      pv.aura.setPosition(p.x, p.y + p.radius * 0.5);
      pv.aura.setScale(0.9 + 0.15 * pulse, (0.9 + 0.15 * pulse) * 0.5);
      pv.aura.setAlpha(0.35 + 0.25 * pulse);
    } else {
      pv.aura.setVisible(false);
    }

    // 두 장만 재사용하고 동작 줄이기에서는 자취를 남기지 않는다.
    if (dodging && !this.reducedMotion && timeMs - this.lastAfterimageMs >= AFTERIMAGE_INTERVAL_MS) {
      this.lastAfterimageMs = timeMs;
      this.spawnAfterimage(pv, timeMs);
    }

    this.mascot?.setAlpha(1);
    this.mascot?.update(dtMs, timeMs, p.x, p.y, pv.facingLeft, sprite.depth);
  }

  private clearAfterimages(): void {
    this.lastAfterimageMs = -Infinity;
    for (const a of this.afterimages) {
      a.active = false;
      a.sprite.setVisible(false);
    }
  }

  private spawnAfterimage(pv: PlayerVisual, timeMs: number): void {
    let slot: Afterimage | undefined = this.afterimages.find((a) => !a.active);
    if (slot === undefined) {
      if (this.afterimages.length < AFTERIMAGE_POOL_MAX) {
        const sprite = this.scene.add.sprite(0, 0, pv.sprite.texture.key);
        sprite.setVisible(false);
        slot = { sprite, startMs: 0, active: false };
        this.afterimages.push(slot);
      } else {
        slot = this.afterimages.reduce((a, b) => (a.startMs <= b.startMs ? a : b));
      }
    }
    const src = pv.sprite;
    const s = slot.sprite;
    s.setTexture(src.texture.key, src.frame.name);
    s.setOrigin(src.originX, src.originY);
    s.setPosition(src.x, src.y);
    s.setFlipX(src.flipX);
    s.setTintFill(pv.skillColor);
    s.setDepth(DEPTH.ambient + 1);
    s.setAlpha(0.55);
    s.setVisible(true);
    slot.startMs = timeMs;
    slot.active = true;
  }

  private updateAfterimages(timeMs: number): void {
    for (const a of this.afterimages) {
      if (!a.active) continue;
      const k = (timeMs - a.startMs) / AFTERIMAGE_LIFE_MS;
      if (k >= 1) {
        a.active = false;
        a.sprite.setVisible(false);
        continue;
      }
      a.sprite.setAlpha(0.55 * (1 - k));
    }
  }

  // -------------------------------------------------------------------------
  // 적 / 보스
  // -------------------------------------------------------------------------

  private syncCombatants(view: RunSimView, timeMs: number): void {
    for (const v of this.combatants.values()) v.seen = false;
    for (const e of view.enemies) {
      if (!e.alive) continue;
      this.syncEnemy(view, e, timeMs);
    }
    if (view.boss !== null && view.boss.alive) this.syncBoss(view.boss, timeMs, view.tick);
    for (const [uid, v] of this.combatants) {
      if (v.seen) continue;
      this.destroyCombatant(v);
      this.combatants.delete(uid);
    }
  }

  private createCombatant(
    uid: number,
    isBoss: boolean,
    defId: string,
    textureKey: string,
    animKey: string,
    color: number,
    radius: number,
    timeMs: number,
  ): CombatantVisual {
    const scene = this.scene;
    const resolved = resolveTexture(
      scene,
      textureKey,
      { width: radius * 2, height: radius * 2, color, shape: 'circle' },
      SpriteFrames.enemy.idle[0],
    );
    const sprite = scene.add.sprite(0, 0, resolved.key, resolved.frame);
    sprite.setOrigin(0.5, resolved.isFallback ? 0.5 : isBoss ? SPRITE_ORIGIN_Y.boss : SPRITE_ORIGIN_Y.enemy);
    const shadow = scene.add.image(0, 0, this.shadowKey).setDepth(DEPTH.shadow);
    let aura: Phaser.GameObjects.Image | null = null;
    if (isBoss) {
      const auraKey = textureOr(scene, TextureKeys.vfxRipple, { width: 32, height: 32, color: RENDER_COLORS.white, shape: 'ring' });
      aura = scene.add.image(0, 0, auraKey);
      aura.setBlendMode(Phaser.BlendModes.ADD);
      aura.setTint(this.bossPhase2Color);
      aura.setDepth(DEPTH.shadow + 0.5);
      aura.setVisible(false);
    }
    const v: CombatantVisual = {
      uid,
      isBoss,
      defId,
      sprite,
      shadow,
      aura,
      textureKey,
      animKey,
      color,
      bornMs: timeMs,
      facingLeft: false,
      seen: true,
      baseX: 0,
      baseY: 0,
      baseScale: 1,
      baseTint: null,
      hit: null,
    };
    this.combatants.set(uid, v);
    playLoop(sprite, animKey, textureKey);
    return v;
  }

  private syncEnemy(view: RunSimView, e: EnemyState, timeMs: number): void {
    let v = this.combatants.get(e.uid);
    if (v === undefined) {
      const def = view.data.enemies.find((d) => d.id === e.defId);
      const color = def !== undefined ? hexToNumber(def.color) : FALLBACK_COLORS.enemy;
      v = this.createCombatant(e.uid, false, e.defId, TextureKeys.enemy(e.defId), AnimKeys.enemyIdle(e.defId), color, e.radius, timeMs);
    }
    v.seen = true;
    // windup/charge 중엔 고정 조준 방향, 그 외엔 facingDeg
    const dirDeg = e.ai === 'windup' || e.ai === 'charge' ? e.lockedDirDeg : e.facingDeg;
    v.facingLeft = facingLeftOf(dirDeg, v.facingLeft);
    const shakeX = e.ai === 'windup' ? (Math.floor(timeMs / SHAKE_PERIOD_MS) % 2 === 0 ? -1 : 1) : 0;
    v.baseTint = view.tick < e.slowEndTick ? 0x94fff4 : null;
    this.placeCombatant(v, e.x + shakeX, e.y, e.radius, timeMs);
    playLoop(v.sprite, v.animKey, v.textureKey);
    setAnimSpeed(v.sprite, e.ai === 'charge' ? 2.5 : e.ai === 'windup' ? 1.8 : 1);
    if (e.ai === 'charge' && Math.random() < 0.5) this.vfx.droplets(e.x, e.y + e.radius * 0.5, lightenColor(v.color, 0.4), 1);
  }

  private syncBoss(b: BossState, timeMs: number, tick: number): void {
    let v = this.combatants.get(b.uid);
    if (v === undefined) {
      v = this.createCombatant(
        b.uid,
        true,
        b.defId,
        TextureKeys.boss(b.defId),
        AnimKeys.bossIdle(b.defId),
        this.bossPhase2Color,
        b.radius,
        timeMs,
      );
    }
    v.seen = true;
    const charging = b.patternKind === 'charge' && (b.stage === 'windup' || b.stage === 'active');
    const dirDeg = charging ? b.lockedDirDeg : b.facingDeg;
    v.facingLeft = facingLeftOf(dirDeg, v.facingLeft);
    const shakeX = b.stage === 'windup' ? (Math.floor(timeMs / SHAKE_PERIOD_MS) % 2 === 0 ? -1 : 1) : 0;
    v.baseTint = b.phase === 2 ? mixColor(RENDER_COLORS.white, this.bossPhase2Color, 0.38) : null;
    if (tick < b.slowEndTick) v.baseTint = mixColor(v.baseTint ?? RENDER_COLORS.white, 0x56fbed, 0.62);
    this.placeCombatant(v, b.x + shakeX, b.y, b.radius, timeMs);
    playLoop(v.sprite, v.animKey, v.textureKey);
    setAnimSpeed(v.sprite, b.stage === 'windup' ? 2 : b.stage === 'active' ? 1.6 : 1);
    if (v.aura !== null) {
      if (b.phase === 2) {
        const pulse = 0.5 + 0.5 * Math.sin(timeMs / 160);
        const base = (b.radius * 2.6) / Math.max(1, v.aura.width);
        v.aura.setVisible(true);
        v.aura.setPosition(b.x, b.y);
        v.aura.setScale(base * (0.95 + 0.1 * pulse));
        v.aura.setAlpha(0.3 + 0.25 * pulse);
      } else {
        v.aura.setVisible(false);
      }
    }
    if (b.patternKind === 'charge' && b.stage === 'active' && Math.random() < 0.7) {
      this.vfx.droplets(b.x, b.y + b.radius * 0.6, lightenColor(this.bossPhase2Color, 0.3), 1);
    }
  }

  private placeCombatant(v: CombatantVisual, x: number, y: number, radius: number, timeMs: number): void {
    const sprite = v.sprite;
    v.baseX = x;
    v.baseY = y;
    sprite.setFlipX(v.facingLeft);
    sprite.setDepth(entityDepth(y));
    const age = timeMs - v.bornMs;
    const appear = Math.min(1, Math.max(0, age / SPAWN_FADE_MS));
    sprite.setAlpha(appear);
    v.baseScale = 0.6 + 0.4 * appear;
    this.applyReaction(v, timeMs);
    const shadowW = frameSize(this.scene, this.shadowKey, 16, 6).w;
    v.shadow.setPosition(x, y + radius * 0.75);
    v.shadow.setScale(((radius * 2.1) / Math.max(1, shadowW)) * v.baseScale);
    v.shadow.setAlpha(appear);
  }

  private applyReaction(v: CombatantVisual, timeMs: number): void {
    const age = v.hit === null ? HIT_RECOVERY_MS : Math.max(0, timeMs - v.hit.startMs);
    if (age >= HIT_RECOVERY_MS) v.hit = null;
    if (v.hit === null) {
      v.sprite.setPosition(v.baseX, v.baseY).setScale(v.baseScale);
    } else {
      const remaining = 1 - age / HIT_RECOVERY_MS;
      const push = HIT_PUSH_PX * remaining;
      const squash = 0.12 * remaining;
      v.sprite.setPosition(v.baseX + v.hit.dx * push, v.baseY + v.hit.dy * push);
      v.sprite.setScale(v.baseScale * (1 + squash), v.baseScale * (1 - squash));
    }
    this.setHitTint(v, age < HIT_FLASH_MS);
  }

  private setHitTint(v: CombatantVisual, flashing: boolean): void {
    // Phaser Canvas 렌더러는 tintFill을 무시하므로 그 경우에만 밝은 합성을 쓴다.
    if (this.scene.game.renderer.type === Phaser.CANVAS) {
      v.sprite.setBlendMode(flashing ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
    } else if (flashing) v.sprite.setTintFill(RENDER_COLORS.white);
    else if (v.baseTint !== null) v.sprite.setTint(v.baseTint);
    else v.sprite.clearTint();
  }

  private destroyCombatant(v: CombatantVisual): void {
    this.scene.tweens.killTweensOf(v.sprite);
    v.sprite.destroy();
    v.shadow.destroy();
    v.aura?.destroy();
  }

  // -------------------------------------------------------------------------
  // HP 바
  // -------------------------------------------------------------------------

  private drawHpBars(view: RunSimView): void {
    const g = this.hpGfx;
    g.clear();
    if (view.boss?.alive && view.tick < view.boss.slowEndTick) this.drawSlowMark(view.boss);
    for (const e of view.enemies) {
      if (e.alive && view.tick < e.slowEndTick) this.drawSlowMark(e);
      if (!e.alive || e.hp >= e.maxHp || e.maxHp <= 0) continue;
      const v = this.combatants.get(e.uid);
      if (v === undefined) continue;
      // 머리 위가 기본, 위쪽 벽에 붙어 자리가 없으면 몸 아래 (좌우·아래도 방 안으로)
      const { x, y, width: w } = placeEnemyHpBar(e.x, e.y, e.radius, this.safeArea);
      const { barPx, framePx } = ENEMY_HP_BAR;
      const ratio = Math.max(0, Math.min(1, e.hp / e.maxHp));
      const fillW = Math.max(1, Math.round(w * ratio));
      g.fillStyle(RENDER_COLORS.hpBarFrame, 0.9);
      g.fillRect(x - framePx, y - framePx, w + framePx * 2, barPx + framePx * 2);
      g.fillStyle(RENDER_COLORS.hpBarBack, 1);
      g.fillRect(x, y, w, barPx);
      g.fillStyle(lightenColor(v.color, 0.35), 1);
      g.fillRect(x, y, fillW, barPx);
      g.fillStyle(darkenColor(v.color, 0.2), 1);
      g.fillRect(x, y + barPx - 1, fillW, 1);
    }
  }

  /** Canvas에서는 틴트가 보이지 않아 체력 바 옆에 작은 도트 물방울도 표시한다. */
  private drawSlowMark(e: BossState | EnemyState): void {
    const bar = placeEnemyHpBar(e.x, e.y, e.radius, this.safeArea);
    const right = bar.x + bar.width + 6;
    const x = right + 4 <= this.safeArea.right ? right : bar.x - 6;
    const y = Math.max(this.safeArea.top, Math.min(this.safeArea.bottom - 9, bar.y - 4));
    const g = this.hpGfx;
    g.fillStyle(0x082349, 1);
    g.fillRect(x - 1, y, 3, 9);
    g.fillRect(x - 2, y + 2, 5, 6);
    g.fillRect(x - 3, y + 4, 7, 3);
    g.fillStyle(0x4ae5ec, 1);
    g.fillRect(x, y + 1, 1, 7);
    g.fillRect(x - 1, y + 3, 3, 4);
    g.fillRect(x - 2, y + 5, 5, 1);
    g.fillStyle(0xd5ffff, 1);
    g.fillRect(x - 1, y + 4, 1, 2);
  }
}
