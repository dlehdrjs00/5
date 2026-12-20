import { describe, expect, it } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { RunSimulation } from '../src/sim/RunSimulation';
import type { SimEvent } from '../src/sim/simTypes';
import { enterRoomForTest, findRoomIndex, makeInput, placeFloorItemForTest, simState } from '../src/sim/testSupport';
import { keyLabel } from '../src/systems/InputManager';
import { DIALOGUE_DEFAULT_ADVANCE_CODES } from '../src/ui/DialogueBox';
import { RESULT_DEFAULT_CONFIRM_CODES } from '../src/ui/ResultOverlay';
import { UI_TEXT, formatText } from '../src/ui/strings';
import {
  COMBAT_PROMPT_MS,
  DungeonToastPolicy,
  RESULT_UI_CONFIRM_CODES,
  TOAST_GATE_MS,
  buildCutInInfo,
  buildHudState,
  buildKeepLine,
  buildKeyHints,
  buildResultConfirmKeys,
  buildResultInfo,
  buildRunResult,
  countCombatRooms,
  createDungeonViewContext,
  interactionPromptText,
} from '../src/scenes/dungeonViewModel';

const freshData = (): GameData => structuredClone(raw) as unknown as GameData;
const NO_ASSETS = { portraitUrl: null, weaponIconUrl: (): string | null => null };

function setup(characterId = 'soha', seed = 3) {
  const data = freshData();
  const sim = new RunSimulation({ data, characterId, seed });
  const ctx = createDungeonViewContext(sim, NO_ASSETS);
  return { data, sim, ctx };
}

describe('dungeonViewModel: 맥락/키 안내', () => {
  it('키 안내는 defaultKeys + 보조 입력(Space·클릭, Shift)에서 만든다', () => {
    const data = freshData();
    const keys = data.meta.rules.defaultKeys;
    const hints = buildKeyHints(data.meta.rules);
    expect(hints).toBe('WASD 이동 · J/Space/클릭 공격 · K/Shift 스킬 · L/C 회피 · Q/U 궁극기 · E 상호작용');
    expect(hints).toContain(keys.move.map(keyLabel).join(''));
    expect(hints).toContain(keyLabel(keys.interact));
  });

  it('재지정한 궁극기 키와 보조키가 패널·하단 안내에 함께 표시된다', () => {
    const data = freshData();
    data.meta.rules.defaultKeys.ultimate = 'KeyR';
    const sim = new RunSimulation({ data, characterId: 'soha', seed: 5 });
    const hud = buildHudState(sim, createDungeonViewContext(sim, NO_ASSETS));
    expect(hud.ultimateKeyLabel).toBe('R/U');
    expect(hud.keyHints).toContain('R/U 궁극기');
    expect(hud.keyHints).not.toContain('Q/U');
  });

  it('맥락은 런 데이터의 캐릭터·통화·보스·전투 방 수를 담는다', () => {
    const { data, sim, ctx } = setup('yeonha');
    const yeonha = data.characters.find((c) => c.id === 'yeonha');
    expect(ctx.characterName).toBe(yeonha?.name);
    expect(ctx.characterColor).toBe(yeonha?.palette.accent);
    expect(ctx.skillName).toBe(yeonha?.skill.name);
    expect(ctx.currencyName).toBe(data.hub.economy.currency.name);
    expect(ctx.cutInMs).toBe(data.meta.rules.run.skillCutInMs);
    expect(ctx.combatRoomCount).toBe(sim.plan.rooms.filter((r) => r.isCombat).length);
    expect(ctx.combatRoomCount).toBe(countCombatRooms(sim.plan));
    expect(ctx.weapons.size).toBe(data.weapons.length);
  });
});

describe('dungeonViewModel: HUD 상태', () => {
  it('시작 방: 자원 최대, 기본 무기 사용 중, 루팅 없음, 첫 핍 current, 안내 없음', () => {
    const { data, sim, ctx } = setup('soha');
    sim.step(makeInput());
    const hud = buildHudState(sim, ctx);
    const soha = data.characters[0];
    expect(hud.characterName).toBe(soha?.name);
    expect([hud.hp, hud.maxHp, hud.shield, hud.maxShield, hud.mp, hud.maxMp]).toEqual([
      soha?.stats.hp,
      soha?.stats.hp,
      soha?.stats.shield,
      soha?.stats.shield,
      soha?.stats.mp,
      soha?.stats.mp,
    ]);
    expect(hud.starter).toMatchObject({ weaponId: soha?.startingWeaponId, active: true, usable: true });
    expect(hud.loot).toBeNull();
    expect(hud.roomIndex).toBe(0);
    expect(hud.roomCount).toBe(sim.plan.rooms.length);
    expect(hud.roomName).toBe(sim.plan.rooms[0]?.name);
    expect(hud.pips.map((p) => p.status)).toEqual(sim.plan.rooms.map((_, i) => (i === 0 ? 'current' : 'upcoming')));
    expect(hud.pips.map((p) => p.kind)).toEqual(sim.plan.rooms.map((r) => r.kind));
    expect(hud.roomPhase).toBe('peaceful');
    expect(hud.enemiesRemaining).toBe(0);
    expect(hud.boss).toBeNull();
    expect(hud.prompt).toBeNull();
    expect(hud.skillCooldownMs).toBe(0);
    expect(hud.skillCooldownTotalMs).toBe(soha?.skill.cooldown);
    expect(hud.skillKeyLabel).toBe(keyLabel(data.meta.rules.defaultKeys.skill));
    expect(hud.dodgeKeyLabel).toBe(keyLabel(data.meta.rules.defaultKeys.dodge));
    expect(hud.dodgeCooldownMs).toBe(0);
    expect(hud.dodgeCooldownTotalMs).toBe(data.meta.rules.dodge.cooldownMs);
    expect(hud.ultimateKeyLabel).toBe('Q/U');
    expect(hud.ultimateName).toBe(soha?.ultimate.name);
    expect(hud.ultimateGauge).toBe(0);
    expect(hud.currencyName).toBe(data.hub.economy.currency.name);
    expect(hud.shardsEarned).toBe(data.hub.economy.reward.start);
  });

  it('같은 상태에서 두 번 만들면 값이 같다 (HudView 가 DOM 을 건드리지 않을 조건)', () => {
    const { sim, ctx } = setup();
    sim.step(makeInput());
    expect(buildHudState(sim, ctx)).toEqual(buildHudState(sim, ctx));
  });

  it('전투 방: 남은 적 수, 핍 진행, 입장 직후에만 전투 안내', () => {
    const { sim, ctx } = setup();
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    const hud = buildHudState(sim, ctx);
    expect(hud.roomPhase).toBe('combat');
    expect(hud.enemiesRemaining).toBe(sim.plan.rooms[1]?.rosterIds.length);
    expect(hud.pips[0]?.status).toBe('done');
    expect(hud.pips[1]?.status).toBe('current');
    expect(hud.prompt).toBe(UI_TEXT.promptCombat);
    const ticks = Math.ceil((COMBAT_PROMPT_MS * sim.tickHz) / 1000);
    sim.queueDebug({ type: 'setGodMode', on: true });
    for (let i = 0; i < ticks; i++) sim.step(makeInput());
    expect(buildHudState(sim, ctx).prompt).toBeNull();
  });

  it('문 안내: 열린 문 / 닫힌 문', () => {
    const { sim, ctx } = setup();
    sim.step(makeInput());
    const door = sim.plan.rooms[0]?.exit?.doorPx ?? [0, 0];
    sim.queueDebug({ type: 'teleportPlayer', x: door[0], y: door[1] });
    sim.step(makeInput());
    const key = formatText(UI_TEXT.keyCap, { key: keyLabel(sim.data.meta.rules.defaultKeys.interact) });
    expect(buildHudState(sim, ctx).prompt).toBe(formatText(UI_TEXT.promptDoorOpen, { key }));

    enterRoomForTest(sim, 1);
    const door1 = sim.plan.rooms[1]?.exit?.doorPx ?? [0, 0];
    sim.queueDebug({ type: 'teleportPlayer', x: door1[0], y: door1[1] });
    sim.queueDebug({ type: 'setGodMode', on: true });
    sim.step(makeInput());
    expect(buildHudState(sim, ctx).prompt).toBe(UI_TEXT.promptDoorLocked);
  });

  it('바닥 무기: 줍기/교체 안내, 루팅 슬롯 활성·MP 부족 표시', () => {
    const { data, sim, ctx } = setup();
    sim.step(makeInput());
    const p = sim.player;
    placeFloorItemForTest(sim, 'crescent_hairpin', p.x, p.y);
    const hairpin = data.weapons.find((w) => w.id === 'crescent_hairpin');
    const pickup = buildHudState(sim, ctx).prompt ?? '';
    expect(pickup).toContain(hairpin?.name ?? '?');
    expect(pickup).toContain(UI_TEXT.rarity.rare);
    expect(pickup).toContain(formatText(UI_TEXT.mpCostLabel, { cost: hairpin?.mpCost ?? -1 }));

    const ev = sim.step(makeInput({ interactPressed: true }));
    expect(ev.some((e) => e.type === 'lootEquipped')).toBe(true);
    let hud = buildHudState(sim, ctx);
    expect(hud.loot).toMatchObject({ weaponId: 'crescent_hairpin', active: true, usable: true, rarity: 'rare' });
    expect(hud.starter.active).toBe(false);

    // 다른 무기를 밟으면 '교체' 안내 (조사 포함)
    placeFloorItemForTest(sim, 'lotus_fans', p.x, p.y);
    expect(buildHudState(sim, ctx).prompt).toContain('수련 쌍부채로 교체');

    // MP 부족 → 다음 공격은 기본 무기
    simState(sim).player.mp = 0;
    hud = buildHudState(sim, ctx);
    expect(hud.loot).toMatchObject({ active: false, usable: false });
    expect(hud.starter.active).toBe(true);
  });

  it('보스 방: 보스 정보와 2페이즈 임계 비율, 쓰러진 뒤 HP 0 유지 옵션', () => {
    const { data, sim, ctx } = setup();
    sim.step(makeInput());
    enterRoomForTest(sim, findRoomIndex(sim, 'boss'));
    const hud = buildHudState(sim, ctx);
    expect(hud.boss).toEqual({
      name: data.boss.name,
      hp: data.boss.hp,
      maxHp: data.boss.hp,
      phase: 1,
      thresholdRatio: data.boss.phase2AtOrBelowHp / data.boss.hp,
    });
    expect(hud.enemiesRemaining).toBe(1);
    const last = hud.boss;
    sim.queueDebug({ type: 'killAllEnemies' });
    const ev = sim.step(makeInput());
    expect(ev.some((e) => e.type === 'runEnded')).toBe(true);
    expect(sim.boss).toBeNull();
    expect(buildHudState(sim, ctx).boss).toBeNull();
    expect(buildHudState(sim, ctx, { defeatedBoss: last }).boss).toMatchObject({ name: data.boss.name, hp: 0 });
  });
});

describe('dungeonViewModel: 컷인 / 결과', () => {
  it('컷인은 궁극기 이름·색·한마디와 기존 skillCutInMs 를 쓴다', () => {
    const { data, ctx } = setup('yeonha');
    const yeonha = data.characters.find((c) => c.id === 'yeonha');
    expect(buildCutInInfo(ctx)).toEqual({
      portraitUrl: null,
      characterName: yeonha?.name,
      ultimateName: yeonha?.ultimate.name,
      line: UI_TEXT.cutInLine.downpour,
      color: yeonha?.ultimate.vfxColor,
      durationMs: data.meta.rules.run.skillCutInMs,
    });
  });

  it('결과: clear 는 boss.clearVisual, defeat 는 쓰러진 방 안내. roomsTotal = 전투 방 수', () => {
    const { data, sim, ctx } = setup('soha');
    sim.step(makeInput());
    const clear = buildResultInfo(sim, ctx, 'clear');
    expect(clear).toMatchObject({
      outcome: 'clear',
      title: UI_TEXT.resultClearTitle,
      subtitle: '소하는 무사히 물거울 찻집으로 돌아왔다',
      flavor: data.boss.clearVisual,
      roomsTotal: countCombatRooms(sim.plan),
      currencyName: data.hub.economy.currency.name,
      buttonLabel: UI_TEXT.resultButton,
    });
    const defeat = buildResultInfo(sim, ctx, 'defeat');
    expect(defeat.title).toBe(UI_TEXT.resultDefeatTitle);
    // 아직 얻은 조각이 없으면 보존 안내 없이 쓰러진 방(시작 방)만
    expect(sim.shardsEarned).toBe(0);
    expect(defeat.flavor).toBe(formatText(UI_TEXT.resultDefeatWhere, { room: data.dungeon.roomNames.start }));
    expect(buildRunResult(sim, ctx, 'defeat', 'yeonha')).toEqual({
      outcome: 'defeat',
      characterId: 'soha',
      keeperId: 'yeonha',
      shardsEarned: sim.shardsEarned,
      roomsCleared: sim.roomsCleared,
      roomsTotal: countCombatRooms(sim.plan),
    });
  });

  it('결과 flavor: 조각을 얻은 뒤 패배하면 쓰러진 방 + 보존 안내 (deathRetention 1 → 하나도 잃지 않음)', () => {
    const { data, sim, ctx } = setup('yeonha', 2);
    sim.step(makeInput());
    enterRoomForTest(sim, 1);
    sim.queueDebug({ type: 'killAllEnemies' });
    sim.step(makeInput());
    expect(sim.shardsEarned).toBe(data.hub.economy.reward.start + data.hub.economy.reward.normalClear);
    expect(data.hub.economy.reward.deathRetention).toBe(1);
    const defeat = buildResultInfo(sim, ctx, 'defeat');
    expect(defeat.flavor).toBe(
      [
        formatText(UI_TEXT.resultDefeatWhere, { room: data.dungeon.roomNames.normal }),
        formatText(UI_TEXT.resultKeepAll, { currency: '날씨의 조각은' }),
      ].join('\n'),
    );
    expect(defeat.flavor).toBe('거울 회랑에서 발걸음이 멈췄다.\n모은 날씨의 조각은 하나도 잃지 않았다.');
    // 클리어(clearRetention 1)는 전부 보존이 당연하므로 boss.clearVisual 만
    expect(buildResultInfo(sim, ctx, 'clear').flavor).toBe(data.boss.clearVisual);
  });

  it('보존 안내: 정산액(computeReturnGrant)에 따라 전부/일부/없음, 조각이 없으면 빈 문자열', () => {
    const { data, ctx } = setup('soha');
    expect(buildKeepLine(data, ctx, 0, 'defeat')).toBe('');
    expect(buildKeepLine(data, ctx, 8, 'defeat')).toBe('모은 날씨의 조각은 하나도 잃지 않았다.');
    expect(buildKeepLine(data, ctx, 8, 'clear')).toBe('');

    const half = freshData();
    half.hub.economy.reward.deathRetention = 0.5;
    half.hub.economy.reward.clearRetention = 0.5;
    // 7 × 0.5 = 3.5 → 내림 3 (GameSession 정산과 같은 계산)
    expect(buildKeepLine(half, ctx, 7, 'defeat')).toBe('모은 날씨의 조각 중 3개를 챙겼다.');
    expect(buildKeepLine(half, ctx, 12, 'clear')).toBe(formatText(UI_TEXT.resultKeepSome, { currency: '날씨의 조각', kept: 6 }));

    const none = freshData();
    none.hub.economy.reward.deathRetention = 0;
    expect(buildKeepLine(none, ctx, 5, 'defeat')).toBe('모은 날씨의 조각은 모두 흩어졌다.');
    // 1 × 0.5 = 0.5 → 내림 0 이면 '모두 흩어짐'
    expect(buildKeepLine(half, ctx, 1, 'defeat')).toBe(formatText(UI_TEXT.resultKeepNone, { currency: '날씨의 조각은' }));
  });
});

describe('dungeonViewModel: 결과 화면 확인 키 (UI 공용 키 + 데이터 키)', () => {
  it('확인 키 = Enter·NumpadEnter·Space + defaultKeys.interact, 키캡은 상호작용 키 라벨', () => {
    const data = freshData();
    const interact = data.meta.rules.defaultKeys.interact;
    const keys = buildResultConfirmKeys(data.meta.rules);
    expect(keys.codes).toEqual([...RESULT_UI_CONFIRM_CODES, interact]);
    // 허브 출격 키캡과 같은 기준(데이터 상호작용 키 라벨)
    expect(keys.keyLabel).toBe(keyLabel(interact));
  });

  it('상호작용 키를 KeyF 로 바꾼 데이터: F 로 닫히고 E 는 확인 키가 아니며 키캡도 F', () => {
    const data = freshData();
    data.meta.rules.defaultKeys.interact = 'KeyF';
    const keys = buildResultConfirmKeys(data.meta.rules);
    expect(keys.codes).toContain('KeyF');
    expect(keys.codes).not.toContain('KeyE');
    expect(keys.keyLabel).toBe('F');
  });

  it('상호작용 키가 UI 공용 키와 같으면 중복 없이 한 번만 담는다', () => {
    const data = freshData();
    data.meta.rules.defaultKeys.interact = 'Enter';
    const keys = buildResultConfirmKeys(data.meta.rules);
    expect(keys.codes).toEqual([...RESULT_UI_CONFIRM_CODES]);
    expect(keys.keyLabel).toBe(keyLabel('Enter'));
  });

  it('결과 화면·대화창의 기본 키에는 게임 동작 키(데이터 defaultKeys)가 없고 UI 공용 키만 있다', () => {
    const uiKeys = ['Enter', 'NumpadEnter', 'Space'];
    expect([...RESULT_DEFAULT_CONFIRM_CODES].sort()).toEqual([...uiKeys].sort());
    expect([...DIALOGUE_DEFAULT_ADVANCE_CODES].sort()).toEqual([...uiKeys].sort());
    expect([...RESULT_UI_CONFIRM_CODES].sort()).toEqual([...uiKeys].sort());
    const keys = raw.meta.rules.defaultKeys;
    for (const code of [...keys.move, keys.attack, keys.skill, keys.dodge, keys.ultimate, keys.interact]) {
      expect(RESULT_DEFAULT_CONFIRM_CODES).not.toContain(code);
      expect(DIALOGUE_DEFAULT_ADVANCE_CODES).not.toContain(code);
    }
  });
});

describe('dungeonViewModel: 이벤트 → 토스트', () => {
  it('방 입장 안내 (시작=던전 이름, 보물=보물 방 문구, 보스=보스 이름)', () => {
    const { data, sim, ctx } = setup();
    const policy = new DungeonToastPolicy(ctx);
    const first = policy.collect(sim.step(makeInput()), sim);
    expect(first[0]).toEqual({ text: `${sim.plan.rooms[0]?.name} · ${data.dungeon.name}`, kind: 'info' });
    const t = findRoomIndex(sim, 'treasure');
    const treasure = policy.collect(enterRoomForTest(sim, t), sim);
    expect(treasure[0]).toMatchObject({ kind: 'reward', text: `${data.dungeon.roomNames.treasure} · ${UI_TEXT.toastTreasure}` });
    const boss = policy.collect(enterRoomForTest(sim, findRoomIndex(sim, 'boss')), sim);
    expect(boss[0]).toMatchObject({ kind: 'boss', text: `${data.dungeon.roomNames.boss} · ${data.boss.name}` });
  });

  it('방 정리 보상: 통화 + MP 회복을 한 알림으로', () => {
    const { data, sim, ctx } = setup();
    const policy = new DungeonToastPolicy(ctx);
    const ev: SimEvent = { type: 'roomCleared', roomIndex: 1, kind: 'normal', shardsAwarded: 4, mpRestored: 20 };
    expect(policy.collect([ev], sim)).toEqual([
      { text: `방 정리! ${data.hub.economy.currency.name} +4 · MP +20`, kind: 'reward' },
    ]);
    const noMp: SimEvent = { ...ev, mpRestored: 0 };
    expect(policy.collect([noMp], sim)[0]?.text).toBe(
      formatText(UI_TEXT.toastRoomCleared, { currency: data.hub.economy.currency.name, amount: 4 }),
    );
  });

  it('기본 무기 대체 공격은 MP 부족 상황마다 한 번만 알린다', () => {
    const { sim, ctx } = setup();
    const policy = new DungeonToastPolicy(ctx);
    const fallback: SimEvent = { type: 'starterFallback', lootWeaponId: 'willow_bow', mp: 0, cost: 2 };
    expect(policy.collect([fallback], sim)).toHaveLength(1);
    expect(policy.collect([fallback, fallback], sim)).toHaveLength(0);
    // 루팅 무기로 다시 공격 = 상황 종료 → 다음 부족은 다시 알림
    const lootAttack: SimEvent = {
      type: 'basicAttack',
      weaponId: 'willow_bow',
      usedLoot: true,
      category: 'ranged',
      dirDeg: 0,
      x: 0,
      y: 0,
      targetUid: 1,
    };
    expect(policy.collect([lootAttack, fallback], sim)).toHaveLength(1);
  });

  it('스킬 거부·잠긴 문 알림은 시뮬레이션 시간 간격으로 거른다', () => {
    const { sim, ctx } = setup();
    const policy = new DungeonToastPolicy(ctx);
    sim.step(makeInput());
    const rejected: SimEvent = { type: 'skillRejected', skillId: 'petal_step', reason: 'cooldown' };
    expect(policy.collect([rejected], sim)).toEqual([{ text: UI_TEXT.toastSkillCooldown, kind: 'warn' }]);
    expect(policy.collect([rejected], sim)).toHaveLength(0);
    const gateTicks = Math.ceil((TOAST_GATE_MS.skillRejected * sim.tickHz) / 1000);
    for (let i = 0; i < gateTicks; i++) sim.step(makeInput());
    const noTarget: SimEvent = { type: 'skillRejected', skillId: 'petal_step', reason: 'noTarget' };
    expect(policy.collect([noTarget], sim)).toEqual([{ text: UI_TEXT.toastSkillNoTarget, kind: 'warn' }]);
    const locked: SimEvent = { type: 'doorLocked', dir: 'E' };
    expect(policy.collect([locked, locked], sim)).toHaveLength(1);
  });

  it('자동 조종 step(playerInput=false)은 입력 거부 알림을 띄우지 않고 간격 기록도 남기지 않는다', () => {
    const { sim, ctx } = setup();
    const policy = new DungeonToastPolicy(ctx);
    sim.step(makeInput());
    const rejected: SimEvent = { type: 'skillRejected', skillId: 'petal_step', reason: 'cooldown' };
    const locked: SimEvent = { type: 'doorLocked', dir: 'E' };
    const cleared: SimEvent = { type: 'roomCleared', roomIndex: 1, kind: 'normal', shardsAwarded: 4, mpRestored: 0 };
    const auto = policy.collect([rejected, locked, cleared], sim, { playerInput: false });
    const clearedText = formatText(UI_TEXT.toastRoomCleared, { currency: ctx.currencyName, amount: 4 });
    expect(auto).toEqual([{ text: clearedText, kind: 'reward' }]);
    // 같은 시각이라도 플레이어 조작이면 바로 알린다 (자동 조종이 간격을 소모하지 않았다)
    expect(policy.collect([rejected, locked], sim, { playerInput: true })).toHaveLength(2);
  });

  it('루팅 교체·보스 국면 전환 알림', () => {
    const { data, sim, ctx } = setup();
    const policy = new DungeonToastPolicy(ctx);
    const swap: SimEvent = { type: 'lootEquipped', weaponId: 'lotus_fans', replacedWeaponId: 'crescent_hairpin' };
    expect(policy.collect([swap], sim)[0]?.text).toBe('초승달 비녀 대신 수련 쌍부채 장착');
    const phase: SimEvent = { type: 'bossPhaseChanged', phase: 2 };
    expect(policy.collect([phase], sim)[0]).toMatchObject({
      kind: 'boss',
      text: formatText(UI_TEXT.toastBossPhase, { boss: data.boss.name }),
    });
  });

  it('상호작용이 없으면 안내 문구도 없다', () => {
    const { ctx } = setup();
    expect(interactionPromptText(null, ctx, null)).toBeNull();
  });
});
