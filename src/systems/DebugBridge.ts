/**
 * 디버그 브리지 (팀장 소유 계약) — 개발 서버(import.meta.env.DEV) 또는 URL 에 `?debug=1` 이 있을 때만
 * `window.__SUNSHOWER__` 로 상태 조회·디버그 명령·빠른 출격·자동 조종·배속을 노출한다.
 *
 * - 자동 플레이 테스트(Playwright)와 수동 디버깅용이다. 게임 규칙을 직접 바꾸지 않는다:
 *   시뮬레이션 조작은 RunSimulation.queueDebug() 경유(다음 step 시작 시 적용)로만 한다.
 * - 비활성(배포 빌드 + ?debug 없음)일 때 autopilot 은 항상 false, speed 는 항상 1 이며 window 에 아무것도 노출하지 않는다.
 *
 * 씬 연동 규약:
 * - DungeonScene: 런 생성 직후 `DebugBridge.setActiveRun(sim)`, 종료/SHUTDOWN 시 `DebugBridge.setActiveRun(null)`.
 *   매 프레임 `DebugBridge.speed` 배로 시간을 누산하고(프레임당 스텝 상한도 같은 배수), 매 스텝 입력은
 *   `DebugBridge.autopilot` 이 true 면 `autopilotInput(sim)` 으로 대체한다.
 * - HubScene: `game.events` 의 `DEBUG_EVENTS.saveChanged` 를 구독해 허브 화면(지갑·강화 단계)을 다시 그린다.
 */
import type * as Phaser from 'phaser';
import type { RunSimulation } from '../sim/RunSimulation';
import type { SimDebugCommand } from '../sim/simTypes';
import { SceneKeys } from '../scenes/sceneKeys';
import type { DungeonSceneData } from '../scenes/sceneData';
import { getCurrencyId } from './Economy';
import { GameSession } from './GameSession';

/** game.events 로 내보내는 디버그 이벤트 이름 */
export const DEBUG_EVENTS = {
  /** 디버그 명령으로 저장(지갑·강화·대화 커서)이 바뀌었다 */
  saveChanged: 'sunshower-debug:saveChanged',
} as const;

/** 배속 범위 */
const SPEED_MIN = 1;
const SPEED_MAX = 16;

/** state() 가 돌려주는 런 요약 (JSON 직렬화 가능) */
export interface DebugRunSnapshot {
  scenes: string[];
  tick: number;
  seed: number;
  characterId: string;
  roomIndex: number;
  roomCount: number;
  roomKind: string;
  roomName: string;
  roomPhase: string;
  exitOpen: boolean;
  exitDir: string | null;
  player: {
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    shield: number;
    maxShield: number;
    mp: number;
    maxMp: number;
    alive: boolean;
    starterWeaponId: string;
    lootWeaponId: string | null;
    invulnerable: boolean;
    skillCooldownMs: number;
    dodgeCooldownMs: number;
    ultimateGauge: number;
    activeUltimateId: string | null;
  };
  enemies: Array<{ uid: number; defId: string; x: number; y: number; hp: number; maxHp: number; ai: string }>;
  boss: { hp: number; maxHp: number; phase: number; patternId: string | null; stage: string } | null;
  projectiles: number;
  floorItems: Array<{ weaponId: string; x: number; y: number }>;
  interaction: unknown;
  shardsEarned: number;
  roomsCleared: number;
  outcome: string | null;
}

/** window.__SUNSHOWER__ 로 노출되는 API */
export interface SunshowerDebugApi {
  readonly version: string;
  /** 현재 활성 씬 키 목록 */
  scenes(): string[];
  /** 진행 중인 런 요약 (던전 밖이면 null) */
  state(): DebugRunSnapshot | null;
  /** 시뮬레이션 디버그 명령을 다음 step 에 적용하도록 예약. 활성 런이 없으면 false */
  cmd(command: SimDebugCommand): boolean;
  /** 허브를 건너뛰고 즉시 출격 (캐릭터 선택 → startRun → DungeonScene). 허브/던전이 활성일 때만 가능 */
  quickStart(characterId?: string, seed?: number): boolean;
  /** 자동 조종 on/off (DungeonScene 이 키 입력 대신 결정론적 자동 조종 입력을 사용) */
  setAutopilot(on: boolean): void;
  /** 시뮬레이션 배속 (1~16, 정수로 반올림) */
  setSpeed(multiplier: number): number;
  /** 저장 데이터 사본 */
  save(): unknown;
  /** 지갑에 통화를 더한다 (상점 테스트용, 소수는 내림·잔액은 안전 정수 상한에서 멈춤). 반환: 잔액 */
  grantCurrency(amount: number): number;
  /** 저장을 초기화하고 허브로 돌아간다 */
  resetSave(): void;
  /** 게임 세션 (고급 디버깅용) */
  readonly session: GameSession;
}

declare global {
  interface Window {
    __SUNSHOWER__?: SunshowerDebugApi;
  }
}

/** URL 쿼리(?debug=1 / ?debug=true)로 디버그 모드를 켰는지 */
function debugRequestedByUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const value = new URLSearchParams(window.location.search).get('debug');
  return value === '1' || value === 'true';
}

class DebugBridgeImpl {
  /** 디버그 기능 활성 여부 (install 시 결정) */
  enabled = false;
  private game: Phaser.Game | null = null;
  private run: RunSimulation | null = null;
  private autopilotOn = false;
  private speedMultiplier = 1;

  /** main.ts 에서 게임 생성 직후 1회 호출 */
  install(game: Phaser.Game): void {
    this.game = game;
    this.enabled = import.meta.env.DEV || debugRequestedByUrl();
    if (!this.enabled || typeof window === 'undefined') return;
    window.__SUNSHOWER__ = this.createApi();
    console.info('[DebugBridge] window.__SUNSHOWER__ 디버그 API 활성화');
  }

  /** DungeonScene 이 진행 중인 런을 등록/해제한다 */
  setActiveRun(sim: RunSimulation | null): void {
    this.run = sim;
  }

  /** 진행 중인 런 (없으면 null) */
  get activeRun(): RunSimulation | null {
    return this.run;
  }

  /** 자동 조종 여부 (비활성 시 항상 false) */
  get autopilot(): boolean {
    return this.enabled && this.autopilotOn;
  }

  /** 시뮬레이션 배속 (비활성 시 항상 1) */
  get speed(): number {
    return this.enabled ? this.speedMultiplier : 1;
  }

  private activeSceneKeys(): string[] {
    if (this.game === null) return [];
    return this.game.scene.getScenes(true).map((scene) => scene.scene.key);
  }

  private snapshot(): DebugRunSnapshot | null {
    const sim = this.run;
    if (sim === null) return null;
    const p = sim.player;
    const room = sim.room;
    const plan = room.plan;
    const boss = sim.boss;
    const interaction = sim.getInteraction();
    return {
      scenes: this.activeSceneKeys(),
      tick: sim.tick,
      seed: sim.plan.seed,
      characterId: sim.characterId,
      roomIndex: sim.roomIndex,
      roomCount: sim.plan.rooms.length,
      roomKind: plan.kind,
      roomName: plan.name,
      roomPhase: room.phase,
      exitOpen: room.exitOpen,
      exitDir: plan.exit === null ? null : plan.exit.dir,
      player: {
        x: p.x,
        y: p.y,
        hp: p.hp,
        maxHp: p.maxHp,
        shield: p.shield,
        maxShield: p.maxShield,
        mp: p.mp,
        maxMp: p.maxMp,
        alive: p.alive,
        starterWeaponId: p.starterWeaponId,
        lootWeaponId: p.lootWeaponId,
        invulnerable: sim.isPlayerInvulnerable(),
        skillCooldownMs: sim.getSkillCooldownRemainingMs(),
        dodgeCooldownMs: sim.getDodgeCooldownRemainingMs(),
        ultimateGauge: p.ultimateGauge,
        activeUltimateId: p.ultimate?.id ?? null,
      },
      enemies: sim.enemies.map((e) => ({ uid: e.uid, defId: e.defId, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, ai: e.ai })),
      boss:
        boss === null
          ? null
          : { hp: boss.hp, maxHp: boss.maxHp, phase: boss.phase, patternId: boss.patternId, stage: boss.stage },
      projectiles: sim.projectiles.length,
      floorItems: sim.floorItems.map((f) => ({ weaponId: f.weaponId, x: f.x, y: f.y })),
      interaction: interaction === null ? null : { ...interaction },
      shardsEarned: sim.shardsEarned,
      roomsCleared: sim.roomsCleared,
      outcome: sim.outcome,
    };
  }

  private quickStart(characterId?: string, seed?: number): boolean {
    const game = this.game;
    if (game === null) return false;
    const active = game.scene.getScenes(true);
    const host = active.find((scene) => scene.scene.key === SceneKeys.Hub || scene.scene.key === SceneKeys.Dungeon);
    if (host === undefined) {
      const paused = game.scene.getScenes(false).some((scene) => scene.sys.isPaused());
      console.warn(paused
        ? '[DebugBridge] quickStart: 일시정지 중입니다. 계속하기 후에 호출하세요.'
        : '[DebugBridge] quickStart: 허브나 던전이 활성화된 뒤에 호출하세요 (부팅 중).');
      return false;
    }
    const session = GameSession.get();
    const id = characterId ?? session.selectedCharacterId ?? session.data.hub.selectableIds[0];
    if (id === undefined) return false;
    session.selectCharacter(id);
    const launch = session.startRun(seed);
    const data: DungeonSceneData = { launch };
    host.scene.start(SceneKeys.Dungeon, data);
    return true;
  }

  private notifySaveChanged(): void {
    this.game?.events.emit(DEBUG_EVENTS.saveChanged);
  }

  private createApi(): SunshowerDebugApi {
    const session = GameSession.get();
    return {
      version: session.data.meta.version,
      scenes: () => this.activeSceneKeys(),
      state: () => this.snapshot(),
      cmd: (command: SimDebugCommand) => {
        if (this.run === null) return false;
        this.run.queueDebug(command);
        return true;
      },
      quickStart: (characterId?: string, seed?: number) => this.quickStart(characterId, seed),
      setAutopilot: (on: boolean) => {
        this.autopilotOn = on;
      },
      setSpeed: (multiplier: number) => {
        const value = Number.isFinite(multiplier) ? Math.round(multiplier) : 1;
        this.speedMultiplier = Math.min(SPEED_MAX, Math.max(SPEED_MIN, value));
        return this.speedMultiplier;
      },
      save: () => structuredClone(session.save.data),
      grantCurrency: (amount: number) => {
        const currencyId = getCurrencyId(session.data);
        const delta = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
        // 저장 값 규칙(0 이상 안전 정수)을 넘지 않도록 저장소 최신 잔액 기준으로 상한을 둔다
        const after = session.save.transact(() => {
          const wallet = session.save.getNumber(currencyId);
          const next = wallet + Math.min(delta, Number.MAX_SAFE_INTEGER - wallet);
          return { value: next, change: { economy: { [currencyId]: next } } };
        });
        this.notifySaveChanged();
        return after;
      },
      resetSave: () => {
        session.resetSave();
        this.notifySaveChanged();
        const game = this.game;
        if (game === null) return;
        const host = game.scene
          .getScenes(true)
          .find((scene) => scene.scene.key === SceneKeys.Hub || scene.scene.key === SceneKeys.Dungeon);
        host?.scene.start(SceneKeys.Hub);
      },
      session,
    };
  }
}

/** 전역 디버그 브리지 (싱글톤) */
export const DebugBridge = new DebugBridgeImpl();
