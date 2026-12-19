import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { RunSimulation } from '../src/sim/RunSimulation';
import { clearCombatantsForTest, enterRoomForTest, makeInput, spawnEnemyForTest, stepN } from '../src/sim/testSupport';
import type { GameData } from '../src/types/gameData';

const current = raw as unknown as GameData;

/** 제품 데이터는 그대로 두고 우산만 단계별로 되돌린 대조군. */
function control(range: number, arcDeg: number): GameData {
  const data = structuredClone(current);
  const weapon = data.weapons.find((w) => w.id === 'sunshower_parasol');
  if (weapon?.kind !== 'sector') throw new Error('시작 무기 누락');
  weapon.range = range;
  weapon.arcDeg = arcDeg;
  delete weapon.aimAssistDeg;
  return data;
}

const offsets = Array.from({ length: 81 }, (_, i) => i + 20);

/**
 * 가로 중심 간격 20~100px을 1px씩 바꿔 가며 소하가 오른쪽으로 달리는 첫 휘두르기(9틱)를 측정한다.
 * dy = 0이면 물총새(반경 9)가 55px/s로 후퇴한다. 나머지는 해치(반경 12)의 돌진을
 * 수직으로 시작시켜 320px/s로 소하 앞을 가로지르거나 측면에서 부채꼴로 진입하게 한다.
 * 초기 배치 이후에는 두 객체 모두 실제 시뮬레이션이 이동시키며 매 틱 위치를 덮어쓰지 않는다.
 */
function landedAt(data: GameData, dy: number): number[] {
  return offsets.filter((dx) => {
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 4242 });
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    clearCombatantsForTest(sim);
    const x = sim.player.x + dx;
    const y = sim.player.y + dy;
    const enemy = spawnEnemyForTest(sim, dy === 0 ? 'ink_kingfisher' : 'rain_haechi', x, y, { active: true });
    if (dy !== 0) {
      enemy.ai = 'charge';
      enemy.lockedDirX = 0;
      enemy.lockedDirY = -Math.sign(dy);
      enemy.lockedDirDeg = enemy.lockedDirY * 90;
    }
    const events = stepN(sim, 9, makeInput({ moveX: 1, attackHeld: true }));
    const hits = events.filter(({ ev }) => ev.type === 'enemyDamaged' && ev.source === 'swing' && ev.uid === enemy.uid);
    expect(hits.length).toBeLessThanOrEqual(1);
    return hits.length === 1;
  });
}

function positions(from: number, through: number): number[] {
  return offsets.filter((dx) => dx >= from && dx <= through);
}

describe('장우산 추격 평타 — 같은 위치에서 시작한 이동 표적에 대한 1회 휘두르기', () => {
  const previous = control(52, 120);

  it('후퇴하는 물총새 56/81 → 66/81, 바깥 15개는 도달하지 않는다', () => {
    expect(landedAt(previous, 0)).toEqual(positions(20, 75));
    expect(landedAt(current, 0)).toEqual(positions(20, 85));
  });

  it.each([-32, 32])('정면을 횡단하는 해치 (dy=%i) 65/81 → 75/81', (dy) => {
    expect(landedAt(previous, dy)).toEqual(positions(20, 84));
    expect(landedAt(current, dy)).toEqual(positions(20, 94));
  });

  it.each([-96, 96])('측면에서 들어오는 해치 (dy=%i) 28/81 → 58/81, 사거리·부채꼴·보정 효과 분리', (dy) => {
    expect(landedAt(previous, dy)).toEqual(positions(37, 64));
    expect(landedAt(control(62, 120), dy)).toEqual(positions(37, 78));
    expect(landedAt(control(62, 136), dy)).toEqual(positions(29, 78));
    expect(landedAt(current, dy)).toEqual(positions(21, 78));
  });
});
