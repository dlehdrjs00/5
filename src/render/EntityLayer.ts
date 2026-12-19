/**
 * 엔티티 레이어 — 플레이어·마스코트·일반 적·보스 스프라이트를 uid 기준 풀로 동기화한다.
 *
 * 플레이어: SD 시트(idle/walk 애니), facingDeg 의 cos < 0 이면 flipX, 무적이면 깜박임, 그림자,
 *          피격 시 붉은 플래시, 대시 중 잔상(skill vfxColor). 사망 시 회색으로 쓰러짐.
 *          우선순위 = 피격 플래시 > 무적 깜박임 > 기본 (플래시 중엔 알파 1, renderMath.playerFlashState).
 * 마스코트: cosmeticOnly 팔로워 (MascotFollower) — 방 안전 영역 안으로 들인다.
 * 적:      적 시트 애니, 최근 피격(lastHitTick 6틱 이내) 흰색 플래시, windup 떨림, 피해 입은 적은 HP 바.
 *          HP 바는 머리 위가 기본이고, 위쪽 벽에 붙어 자리가 없으면 몸 아래에 그린다 (renderMath.placeEnemyHpBar).
 * 보스:    보스 시트 애니, 2페이즈면 돌진(charge) 패턴 vfxColor 계열 틴트 + 오라, 피격 플래시.
 * 사라진 uid 는 제거하고, enemyKilled 이벤트를 받은 적은 짧은 소멸 연출 후 제거한다.
 */
import * as Phaser from 'phaser';
import type { CharacterDef, GameData } from '../types/gameData';
import type { BossState, EnemyState, PlayerState, RunSimView } from '../sim/simTypes';
import { DEG2RAD } from '../sim/geometry';
import { AnimKeys, SpriteFrames, TextureKeys } from '../systems/textureKeys';
import { DEPTH, entityDepth } from './depth';
import { FALLBACK_COLORS, RENDER_COLORS, darkenColor, hexToNumber, lightenColor, mixColor } from './colors';
import { MascotFollower } from './MascotFollower';
import { ENEMY_HP_BAR, SPRITE_ORIGIN_Y, placeEnemyHpBar, playerFlashState, type Box } from './renderMath';
import { SD_FOOT_ROW, faceSd, frameSize, loadedSdAxis, playLoop, resolveTexture, setAnimSpeed, textureOr } from './textures';
import type { VfxLayer } from './VfxLayer';

/** 피격 플래시 지속(틱) — lastHitTick 기준 */
const HIT_FLASH_TICKS = 6;
/** 플레이어 피격 플래시(ms) */
const PLAYER_HURT_FLASH_MS = 120;
/** 등장 페이드(ms) */
const SPAWN_FADE_MS = 280;
/** 대시 잔상 간격/수명(ms) */
const AFTERIMAGE_INTERVAL_MS = 26;
const AFTERIMAGE_LIFE_MS = 220;
const AFTERIMAGE_POOL_MAX = 18;
/** windup 떨림 주기(ms) */
const SHAKE_PERIOD_MS = 50;
/** 소멸 연출(ms) */
const DEATH_FADE_MS = 220;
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
  private readonly dying = new Set<Phaser.GameObjects.GameObject>();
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
    this.updateAfterimages(timeMs);
    this.drawHpBars(view);
  }

  /** 방 입장: 적 풀을 비우고 마스코트를 플레이어 곁으로 붙인다 */
  resetRoom(view: RunSimView): void {
    for (const v of this.combatants.values()) this.destroyCombatant(v);
    this.combatants.clear();
    for (const obj of this.dying) {
      this.scene.tweens.killTweensOf(obj);
      obj.destroy();
    }
    this.dying.clear();
    for (const a of this.afterimages) {
      a.active = false;
      a.sprite.setVisible(false);
    }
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
    if (this.player !== null) this.player.hurtUntilMs = timeMs + PLAYER_HURT_FLASH_MS;
  }

  /** enemyKilled → 스프라이트를 풀에서 빼서 소멸 연출 */
  killCombatant(uid: number): void {
    const v = this.combatants.get(uid);
    if (v === undefined) return;
    this.combatants.delete(uid);
    const scene = this.scene;
    v.sprite.anims.stop();
    v.sprite.setTintFill(RENDER_COLORS.white);
    if (v.aura !== null) {
      v.aura.destroy();
      v.aura = null;
    }
    this.dying.add(v.sprite);
    this.dying.add(v.shadow);
    scene.tweens.add({
      targets: v.sprite,
      alpha: 0,
      scaleX: 1.35,
      scaleY: 0.7,
      duration: DEATH_FADE_MS,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        this.dying.delete(v.sprite);
        v.sprite.destroy();
      },
    });
    scene.tweens.add({
      targets: v.shadow,
      alpha: 0,
      duration: DEATH_FADE_MS,
      onComplete: () => {
        this.dying.delete(v.shadow);
        v.shadow.destroy();
      },
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const v of this.combatants.values()) this.destroyCombatant(v);
    this.combatants.clear();
    for (const obj of this.dying) {
      this.scene.tweens.killTweensOf(obj);
      obj.destroy();
    }
    this.dying.clear();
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
    const dashing = p.skill !== null && p.skill.type === 'dash';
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
    playLoop(sprite, p.moving || dashing ? pv.walkKey : pv.idleKey, pv.textureKey);
    setAnimSpeed(sprite, dashing ? 2 : 1);

    // 피격 플래시 > 무적 깜박임 > 기본 (플래시 중에는 깜박임 알파를 적용하지 않는다)
    const flash = playerFlashState(timeMs, pv.hurtUntilMs, view.isPlayerInvulnerable(), dashing);
    if (flash.hurtFlash) sprite.setTintFill(RENDER_COLORS.playerHurt);
    else sprite.clearTint();
    sprite.setAlpha(flash.alpha);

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

    // 대시 잔상 + 꽃잎 자취
    if (dashing && timeMs - this.lastAfterimageMs >= AFTERIMAGE_INTERVAL_MS) {
      this.lastAfterimageMs = timeMs;
      this.spawnAfterimage(pv, timeMs);
      this.vfx.trailPetals(p.x, p.y, pv.skillColor, 2);
    }

    this.mascot?.setAlpha(1);
    this.mascot?.update(dtMs, timeMs, p.x, p.y, pv.facingLeft, sprite.depth);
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
    s.setDepth(src.depth - 0.002);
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
    if (view.boss !== null && view.boss.alive) this.syncBoss(view, view.boss, timeMs);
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
    this.placeCombatant(v, e.x + shakeX, e.y, e.radius, timeMs);
    this.applyHitFlash(v, view.tick, e.lastHitTick, null);
    playLoop(v.sprite, v.animKey, v.textureKey);
    setAnimSpeed(v.sprite, e.ai === 'charge' ? 2.5 : e.ai === 'windup' ? 1.8 : 1);
    if (e.ai === 'charge' && Math.random() < 0.5) this.vfx.droplets(e.x, e.y + e.radius * 0.5, lightenColor(v.color, 0.4), 1);
  }

  private syncBoss(view: RunSimView, b: BossState, timeMs: number): void {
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
    this.placeCombatant(v, b.x + shakeX, b.y, b.radius, timeMs);
    const phase2Tint = b.phase === 2 ? mixColor(RENDER_COLORS.white, this.bossPhase2Color, 0.38) : null;
    this.applyHitFlash(v, view.tick, b.lastHitTick, phase2Tint);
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
    sprite.setPosition(x, y);
    sprite.setFlipX(v.facingLeft);
    sprite.setDepth(entityDepth(y));
    const age = timeMs - v.bornMs;
    const appear = Math.min(1, Math.max(0, age / SPAWN_FADE_MS));
    sprite.setAlpha(appear);
    sprite.setScale(0.6 + 0.4 * appear);
    const shadowW = frameSize(this.scene, this.shadowKey, 16, 6).w;
    v.shadow.setPosition(x, y + radius * 0.75);
    v.shadow.setScale(((radius * 2.1) / Math.max(1, shadowW)) * (0.6 + 0.4 * appear));
    v.shadow.setAlpha(appear);
  }

  private applyHitFlash(v: CombatantVisual, tick: number, lastHitTick: number, baseTint: number | null): void {
    const flashing = lastHitTick >= 0 && tick - lastHitTick <= HIT_FLASH_TICKS;
    if (flashing) v.sprite.setTintFill(RENDER_COLORS.white);
    else if (baseTint !== null) v.sprite.setTint(baseTint);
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
    for (const e of view.enemies) {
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
}
