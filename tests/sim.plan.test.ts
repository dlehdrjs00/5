import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { Rng } from '../src/core/Rng';
import { planDungeon } from '../src/sim/DungeonPlanner';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { autopilotInput, simState, snapshotState } from '../src/sim/testSupport';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

/** 자동 조종으로 n 틱 진행하며 이벤트 로그를 모은다 */
function runAutopilot(seed: number, characterId: string, ticks: number): { sim: RunSimulation; log: string[] } {
  const sim = new RunSimulation({ data: freshData(), characterId, seed });
  sim.queueDebug({ type: 'setGodMode', on: true });
  const log: string[] = [];
  for (let i = 0; i < ticks && sim.outcome === null; i++) {
    const events = sim.step(autopilotInput(sim));
    if (events.length > 0) log.push(`${sim.tick}:${JSON.stringify(events)}`);
  }
  return { sim, log };
}

describe('결정론 (같은 시드 + 같은 입력 → 같은 상태)', () => {
  it('갓 모드 자동 조종 2500틱: 두 시뮬레이션의 최종 상태 스냅샷과 틱별 이벤트 로그가 같다', () => {
    for (const characterId of ['soha', 'yeonha']) {
      const a = runAutopilot(12345, characterId, 2500);
      const b = runAutopilot(12345, characterId, 2500);
      expect(snapshotState(a.sim)).toBe(snapshotState(b.sim));
      expect(a.log).toEqual(b.log);
      expect(a.log.length).toBeGreaterThan(10);
    }
  });

  it('갓 모드 없이 런이 끝날 때까지 매 틱 상태 스냅샷·이벤트·RNG 상태가 같다 — 피격과 방어막 회복이 실제로 일어나는 런 (소하/연하 × 시드 3개)', () => {
    const MAX_TICKS = 4000; // 이 시드들은 그 전에 런이 끝난다 (자동 조종은 회피하지 않으므로 보통 패배)
    for (const characterId of ['soha', 'yeonha']) {
      for (const seed of [3, 77, 99]) {
        // 데이터 사본도 따로 둔다 (공유 객체에 기대지 않는 결정론)
        const a = new RunSimulation({ data: freshData(), characterId, seed });
        const b = new RunSimulation({ data: freshData(), characterId, seed });
        const counts = new Map<SimEvent['type'], number>();
        let ticks = 0;
        while (a.outcome === null && ticks < MAX_TICKS) {
          const ea = a.step(autopilotInput(a));
          const eb = b.step(autopilotInput(b));
          ticks += 1;
          const at = `${characterId}/${seed} tick ${a.tick}`;
          expect(snapshotState(b), at).toBe(snapshotState(a));
          expect(JSON.stringify(eb), at).toBe(JSON.stringify(ea));
          expect(simState(b).rng.state, at).toBe(simState(a).rng.state);
          for (const e of ea) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
        }
        expect(b.outcome).toBe(a.outcome);
        expect(a.outcome, `${characterId}/${seed}`).not.toBeNull();
        // 비교 구간에 피격·방어막 회복 경로가 실제로 들어 있어야 의미가 있다
        expect(counts.get('playerDamaged') ?? 0, `${characterId}/${seed} playerDamaged`).toBeGreaterThan(0);
        expect(counts.get('shieldRegen') ?? 0, `${characterId}/${seed} shieldRegen`).toBeGreaterThan(0);
        expect(counts.get('roomCleared') ?? 0, `${characterId}/${seed} roomCleared`).toBeGreaterThan(0);
      }
    }
  });

  it('다른 시드는 다른 계획을 만들 수 있다', () => {
    const data = freshData();
    const signatures = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const plan = new RunSimulation({ data, characterId: 'soha', seed }).plan;
      signatures.add(JSON.stringify(plan.rooms.map((r) => [r.kind, r.exit?.dir ?? null])));
    }
    expect(signatures.size).toBeGreaterThan(1);
  });
});

describe('던전 계획 (dungeon.order)', () => {
  const data = freshData();
  const d = data.dungeon;

  it('start → normal×2 → treasure → 나머지 normal → boss, 일반 방 3 또는 4', () => {
    const counts = new Set<number>();
    for (let seed = 0; seed < 300; seed++) {
      const plan = planDungeon(data, new Rng(seed), seed);
      expect(plan.seed).toBe(seed);
      expect(d.normalCountOptions).toContain(plan.normalCount);
      counts.add(plan.normalCount);
      const expected = [
        'start',
        'normal',
        'normal',
        'treasure',
        ...Array.from({ length: plan.normalCount - d.treasureAfterNormal }, () => 'normal'),
        'boss',
      ];
      expect(plan.rooms.map((r) => r.kind)).toEqual(expected);
    }
    expect([...counts].sort()).toEqual([3, 4]);
  });

  it('로스터 firstNInOrder, 방 이름, 전투 여부, 인덱스', () => {
    for (let seed = 0; seed < 50; seed++) {
      const plan = planDungeon(data, new Rng(seed), seed);
      let normalSeen = 0;
      plan.rooms.forEach((room, i) => {
        expect(room.index).toBe(i);
        expect(room.name).toBe(d.roomNames[room.kind]);
        expect(room.isCombat).toBe(room.kind === 'normal' || room.kind === 'boss');
        if (room.kind === 'normal') {
          expect(room.normalIndex).toBe(normalSeen);
          expect(room.rosterIds).toEqual(d.normalRosters[normalSeen % d.normalRosters.length]);
          normalSeen += 1;
        } else {
          expect(room.normalIndex).toBeNull();
          expect(room.rosterIds).toEqual([]);
        }
      });
      expect(normalSeen).toBe(plan.normalCount);
    }
  });

  it('보스 방을 제외한 모든 방의 출구는 routeSteps 중 하나 (E 또는 N), 보스 방은 출구 없음', () => {
    const dirs = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      const plan = planDungeon(data, new Rng(seed), seed);
      for (const room of plan.rooms) {
        if (room.kind === 'boss') {
          expect(room.exit).toBeNull();
          continue;
        }
        expect(room.exit).not.toBeNull();
        const step = d.routeSteps.find((r) => r.dir === room.exit?.dir);
        expect(step).toBeDefined();
        expect(room.exit?.doorPx).toEqual(step?.doorPx);
        dirs.add(room.exit?.dir ?? '');
      }
    }
    expect([...dirs].sort()).toEqual(['E', 'N']);
  });

  it('생성자는 RNG 를 계획 생성에 먼저 사용한다 (planDungeon 과 동일 결과)', () => {
    for (const seed of [1, 2, 3, 777, 2024]) {
      const sim = new RunSimulation({ data: freshData(), characterId: 'yeonha', seed });
      expect(sim.plan).toEqual(planDungeon(freshData(), new Rng(seed), seed));
    }
  });
});

describe('생성자 초기 상태', () => {
  it('0번 방 입장 이벤트가 첫 step 결과에 포함되고 자원이 가득 찬다', () => {
    const data = freshData();
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 5 });
    const soha = data.characters.find((c) => c.id === 'soha');
    expect(sim.player.hp).toBe(soha?.stats.hp);
    expect(sim.player.shield).toBe(soha?.stats.shield);
    expect(sim.player.mp).toBe(soha?.stats.mp);
    expect(sim.shardsEarned).toBe(data.hub.economy.reward.start);
    expect(sim.player.x).toBe(data.dungeon.spawnPx[0]);
    expect(sim.player.y).toBe(data.dungeon.spawnPx[1]);
    expect(sim.player.facingDeg).toBe(data.meta.rules.initialFacingDeg);
    expect(sim.tick).toBe(0);
    const first = sim.step(autopilotInput(sim));
    expect(first[0]).toEqual({ type: 'roomEntered', roomIndex: 0, kind: 'start', name: data.dungeon.roomNames.start });
    expect(sim.tick).toBe(1);
    expect(sim.room.phase).toBe('peaceful');
    expect(sim.room.exitOpen).toBe(true);
    expect(sim.step(autopilotInput(sim)).some((e) => e.type === 'roomEntered')).toBe(false);
  });
});
