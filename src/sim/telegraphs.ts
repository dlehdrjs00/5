/**
 * 텔레그래프 재구성 (POST 단계에서 매 틱). 명세: IMPLEMENTATION_SPEC §2.17
 *
 * | 출처                         | kind         | 필드                                              |
 * | 적 charge / 보스 current_rush | chargePath   | x,y=현재 중심, dirDeg=고정각, length=speed×duration/1000, width=2×hitRadius |
 * | 적 line                      | aimLine      | dirDeg, length=rangePx                            |
 * | 적 fan                       | fanRays      | anglesDeg=고정각+각 상대각, length=rangePx         |
 * | 적 ground / 보스 sky_bloom    | groundCircle | x,y=고정 위치, radiusPx                            |
 * | 보스 pearl_rain              | radialRays   | anglesDeg=모든 볼리의 발사각, length=rangePx        |
 * progress = clamp(elapsed / windup, 0, 1)
 */
import type { BossPatternDef, EnemyDef } from '../types/gameData';
import { normalizeDeg } from './geometry';
import { clamp, type SimState } from './internalTypes';
import { phaseParams, radialShotDeg } from './bossAI';
import type { BossState, EnemyState, TelegraphState } from './simTypes';
import { elapsedMs } from './time';

function progressOf(s: SimState, startTick: number, windupMs: number): number {
  if (windupMs <= 0) return 1;
  return clamp(elapsedMs(s.tick, startTick, s.hz) / windupMs, 0, 1);
}

function baseTelegraph(ownerUid: number, isBoss: boolean, x: number, y: number, dirDeg: number, color: string): TelegraphState {
  return {
    ownerUid,
    isBoss,
    kind: 'aimLine',
    x,
    y,
    dirDeg,
    anglesDeg: [],
    lengthPx: 0,
    widthPx: 0,
    radiusPx: 0,
    progress: 0,
    color,
  };
}

function enemyTelegraph(s: SimState, e: EnemyState, def: EnemyDef): TelegraphState {
  const t = baseTelegraph(e.uid, false, e.x, e.y, e.lockedDirDeg, def.color);
  t.progress = progressOf(s, e.stateStartTick, def.windupMs);
  const atk = def.attack;
  switch (atk.kind) {
    case 'charge':
      t.kind = 'chargePath';
      t.lengthPx = (atk.speedPxS * atk.durationMs) / 1000;
      t.widthPx = 2 * atk.hitRadiusPx;
      break;
    case 'line':
      t.kind = 'aimLine';
      t.lengthPx = atk.rangePx;
      break;
    case 'fan':
      t.kind = 'fanRays';
      t.anglesDeg = atk.anglesDeg.map((a) => normalizeDeg(e.lockedDirDeg + a));
      t.lengthPx = atk.rangePx;
      break;
    case 'ground':
      t.kind = 'groundCircle';
      t.x = e.lockedX;
      t.y = e.lockedY;
      t.radiusPx = atk.radiusPx;
      break;
  }
  return t;
}

function bossTelegraph(s: SimState, b: BossState, pattern: BossPatternDef): TelegraphState {
  const t = baseTelegraph(b.uid, true, b.x, b.y, b.lockedDirDeg, pattern.vfxColor);
  switch (pattern.kind) {
    case 'radial': {
      const ph = phaseParams(pattern, b.patternPhase);
      t.kind = 'radialRays';
      t.dirDeg = normalizeDeg(pattern.baseDeg);
      const angles: number[] = [];
      for (let v = 0; v < ph.volleyTimesMs.length; v++) {
        for (let k = 0; k < ph.shotsPerVolley; k++) angles.push(normalizeDeg(radialShotDeg(pattern, ph, v, k)));
      }
      t.anglesDeg = angles;
      t.lengthPx = pattern.rangePx;
      t.progress = progressOf(s, b.stageStartTick, ph.windupMs);
      break;
    }
    case 'charge': {
      const ph = phaseParams(pattern, b.patternPhase);
      t.kind = 'chargePath';
      t.lengthPx = (ph.speedPxS * ph.durationMs) / 1000;
      t.widthPx = 2 * pattern.hitRadiusPx;
      t.progress = progressOf(s, b.stageStartTick, ph.windupMs);
      break;
    }
    case 'ground': {
      const ph = phaseParams(pattern, b.patternPhase);
      t.kind = 'groundCircle';
      t.x = b.lockedX;
      t.y = b.lockedY;
      t.radiusPx = ph.radiusPx;
      t.progress = progressOf(s, b.stageStartTick, ph.windupPerBlastMs);
      break;
    }
  }
  return t;
}

/** 선딜(windup) 중인 적/보스로부터 텔레그래프 목록을 다시 만든다 */
export function rebuildTelegraphs(s: SimState): void {
  const out = s.telegraphs;
  out.length = 0;
  if (s.room.phase !== 'combat') return;
  for (const e of s.enemies) {
    if (!e.alive || e.ai !== 'windup') continue;
    const def = s.defs.enemies.get(e.defId);
    if (def !== undefined) out.push(enemyTelegraph(s, e, def));
  }
  const b = s.boss;
  if (b !== null && b.alive && b.stage === 'windup' && b.patternId !== null) {
    const pattern = s.defs.bossPatterns.get(b.patternId);
    if (pattern !== undefined) out.push(bossTelegraph(s, b, pattern));
  }
}
