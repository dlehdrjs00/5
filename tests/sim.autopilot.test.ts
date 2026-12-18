/**
 * 디버그 브리지 자동 조종(src/sim/autopilot.ts) 경계 검사.
 * - 게임 코드가 쓰는 자동 조종은 테스트 보조 모듈(testSupport)과 분리되어 있고, testSupport 는 같은 함수를 다시 내보낼 뿐이다.
 *   게임 코드(src/) 전체가 testSupport 를 import 하지 않는다는 정적 계약은 tests/contracts.imports.test.ts 가 검사한다.
 * - 자동 조종은 읽기 전용 뷰만 읽는다: 시뮬레이션 내부 상태·테스트 보조 모듈·비결정 API 에 기대지 않고, 호출이 상태를 바꾸지 않는다.
 */
import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import { autopilotInput } from '../src/sim/autopilot';
import { autopilotInput as reexported, snapshotState } from '../src/sim/testSupport';
import autopilotSource from '../src/sim/autopilot.ts?raw';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;

/** 주석을 뺀 소스 (금지어 검사는 코드에만 적용한다) */
const code = autopilotSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('자동 조종 모듈 경계 (src/sim/autopilot.ts)', () => {
  it('testSupport 의 autopilotInput 은 autopilot 모듈의 같은 함수를 다시 내보낸 것이다', () => {
    expect(reexported).toBe(autopilotInput);
  });

  it('소스가 테스트 보조 모듈·내부 상태 타입·internals()·비결정 API 를 쓰지 않는다', () => {
    expect(autopilotSource.length).toBeGreaterThan(0);
    // 읽기 전용 뷰 타입과 순수 계산 모듈만 허용한다
    const allowed = ['./simTypes', './geometry', './time'];
    const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] ?? '');
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((m) => !allowed.includes(m))).toEqual([]);
    for (const banned of ['testSupport', 'internalTypes', 'internals(', 'Math.random', 'Date', 'performance']) {
      expect(code.includes(banned), banned).toBe(false);
    }
  });

  it('호출은 뷰를 바꾸지 않고, 같은 뷰에는 같은 입력을 낸다 (소하/연하 런 전체)', () => {
    for (const characterId of ['soha', 'yeonha']) {
      const sim = new RunSimulation({ data: freshData(), characterId, seed: 4242 });
      sim.queueDebug({ type: 'setGodMode', on: true });
      for (let i = 0; i < 60000 && sim.outcome === null; i++) {
        const before = snapshotState(sim);
        const first = autopilotInput(sim);
        const second = autopilotInput(sim);
        expect(second).toEqual(first);
        expect(snapshotState(sim)).toBe(before);
        sim.step(first);
      }
      expect(sim.outcome).toBe('clear');
    }
  });
});
