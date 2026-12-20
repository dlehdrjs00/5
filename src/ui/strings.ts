/**
 * UI 라벨 문자열 모음 — 게임 데이터가 아닌 "화면 고정 문구"만 둔다.
 *
 * - 캐릭터·무기·방·통화 이름, 대사, 수치, 색 같은 게임 데이터는 절대 여기에 두지 않는다
 *   (JSON → 씬이 만든 뷰모델 → UI 컴포넌트 경로로만 흐른다).
 * - 통합 담당이 필요한 키를 자유롭게 추가할 수 있도록 평범한 객체 리터럴 + `as const` 로 유지한다.
 * - `{name}` 형태의 자리표시자는 formatText() 로 채운다. 받침에 따른 조사는 josa() 를 쓴다.
 */
export const UI_TEXT = {
  // ── 공통 스탯/단위 ───────────────────────────────────────────────
  statHp: 'HP',
  statShield: '방어막',
  statMp: 'MP',
  statSpeed: '속도',
  levelPrefix: 'Lv',
  maxLevel: '최대',
  secondsSuffix: '초',
  separator: ' · ',

  // ── 허브: 캐릭터 카드 ────────────────────────────────────────────
  status: {
    selected: '출격 준비',
    keeper: '찻집 지킴이',
    candidate: '선택 대기',
  },
  selectButton: '선택',
  selectedButton: '선택됨',
  weaponLabel: '무기',
  skillLabel: '스킬',
  mascotLabel: '마스코트',
  talkHint: '초상화를 누르면 말을 걸 수 있어요',
  role: {
    melee: '근접',
    ranged: '원거리',
  },

  // ── 허브: 중앙 열 ────────────────────────────────────────────────
  destinationLabel: '탐험지',
  objectiveLabel: '목표',
  walletLabel: '보유',
  shopTitle: '강화 상점',
  shopMaxed: '최대 강화',
  shopInsufficient: '재화가 부족해요',
  shopNextCost: '다음 강화 비용',
  shopClose: '닫기',
  // [강화 상점] 버튼 배지 설명 ({count} = 지금 살 수 있는 강화 수)
  shopAffordable: '지금 강화할 수 있는 항목 {count}개',
  departButton: '출격',
  /** 출격 키 표시 기본값 (HubView 옵션 departKeyLabel 로 데이터 키 라벨을 넘기면 대체된다) */
  departKeyDefault: 'E',
  resetSave: '저장 초기화',
  resetSaveConfirm: '저장된 진행(재화·강화 단계·대화 기록)을 모두 지우고 처음부터 시작할까요?',

  // ── 허브: 통합 담당용 안내 문구(제안) ─────────────────────────────
  departHintNeedSelect: '함께 내려갈 캐릭터를 먼저 선택하세요',
  departHintReady: '준비가 끝나면 출격하세요',
  departHintBusy: '대화가 끝나면 출격할 수 있어요',
  // {selected}/{keeper} 는 '이/가' 조사가 붙은 이름
  departHintReadyWith: '{selected} 내려가고 {keeper} 찻집을 지켜요',
  departHintReadySolo: '{selected} 내려갈 준비를 마쳤어요',

  // ── 허브: 키보드 조작 (키캡 옆 문구 — 키 라벨은 데이터 키·허브 UI 보조 키에서 만든다) ──
  hubKeyTalk: '대화',
  hubKeyShopMove: '고르기',
  hubKeyShopBuy: '강화',
  talkNeedSelect: '말을 걸 캐릭터를 먼저 선택하세요',

  // ── 허브: 강화 효과 문구 ({label} 대상 이름, {current}/{next} 누적 효과) ──
  // 대상 경로(upgrades[].target)의 마지막 키 → 표시 이름. 없는 키는 업그레이드 이름으로 대신한다
  upgradeTargets: {
    hp: '최대 HP',
    shield: '최대 방어막',
    mp: '최대 MP',
    speed: '이동 속도',
    shieldDelayMs: '방어막 회복 대기',
    shieldTickMs: '방어막 회복 간격',
    cooldown: '스킬 재사용 대기',
  },
  upgradeEffectFirst: '강화하면 {label} {next}',
  upgradeEffectNext: '{label} {current} (다음 {next})',
  upgradeEffectMaxed: '{label} {current} (최대 강화)',

  // ── 허브: 알림 (구매·출격·귀환 정산) ─────────────────────────────
  toastBuySuccess: '{name} 강화! {level}',
  // {currency} 는 '이/가' 조사가 붙은 이름
  toastBuyShort: '{currency} {amount}개 부족해요',
  // {name} 은 '은/는' 조사가 붙은 이름
  toastBuyMaxed: '{name} 이미 최대 강화예요',
  toastBuyUnavailable: '지금은 강화할 수 없어요',
  // 화면에 보인 구매 조건(단계·비용·구매 가능)이 구매 순간의 최신 저장과 달랐거나, 그 순간의 원본 확인이 기록하지 못한 진행을 버려 사지 않았다 — 다시 그린 상점을 보고 새로 눌러야 산다
  toastBuyChanged: '강화 정보가 바뀌었어요. 다시 확인해 주세요.',
  returnBannerLabel: '귀환 정산',
  // {name} 은 '은/는', {hub} 는 '으로/로' 조사가 붙은 이름
  returnClearLine: '{name} 무사히 {hub} 돌아왔다',
  returnDefeatLine: '{name} 쓰러졌지만 {hub} 돌아왔다',
  returnWallet: '보유 {wallet}',
  // 분모는 이번 런의 전투 방(일반 전투 + 보스) 수다 — 시작·보물 방은 세지 않는다
  returnRooms: '정리한 전투 방 {cleared} / {total}',
  // 저장 상태 (페이지 세션당 한 번)
  toastSaveUnavailable: '진행을 저장할 수 없어요 — 이번 세션에만 기록돼요',
  // 저장소 읽기 실패: 원본을 확인할 때까지 저장소에 쓰지 않는다 (SaveManager.lastReadFailed)
  toastSaveReadFailed: '저장된 진행을 읽을 수 없어요 — 원본은 건드리지 않고 이번 세션에만 기록돼요',
  toastSaveRecovered: '저장 데이터를 복구했어요',
  toastSaveRecoveredBackup: '저장 데이터를 복구했어요 — 읽을 수 없던 원본은 따로 백업해 두었어요',

  // ── 대화창 ───────────────────────────────────────────────────────
  dialogueSkip: '건너뛰기',
  dialogueSkipKey: 'Esc',
  dialogueNext: '▼',
  dialogueCounter: '{index} / {count}',

  // ── 던전 HUD ─────────────────────────────────────────────────────
  invulnerable: '무적',
  weaponsTitle: '무기',
  starterTag: '기본',
  lootTag: '루팅',
  lootEmpty: '빈 슬롯',
  lootEmptyHint: '바닥의 무기를 주우면 여기에 장착돼요',
  mpCostLabel: 'MP {cost}',
  mpFree: 'MP 소모 없음',
  mpShort: 'MP 부족',
  activeWeapon: '사용 중',
  skillTitle: '스킬',
  dodgeTitle: '회피',
  ultimateTitle: '궁극기',
  skillReady: '준비',
  skillActive: '발동 중',
  cooldownLabel: '쿨타임',
  runEarnedLabel: '이번 탐험',
  roomCounter: '{index} / {count}',
  enemiesLeft: '남은 적 {count}',
  roomCleared: '정리 완료',
  roomPeaceful: '안전',
  bossPhase: '{phase}페이즈',
  rarity: {
    common: '일반',
    rare: '희귀',
    epic: '영웅',
  },
  roomKind: {
    start: '시작',
    normal: '전투',
    treasure: '보물',
    boss: '보스',
  },
  pipStatus: {
    done: '지나옴',
    current: '현재',
    upcoming: '예정',
  },

  // ── 던전: 통합 담당용 안내/토스트 문구(제안) ───────────────────────
  keyHintsTemplate: '{move} 이동 · {attack} 공격 · {skill} 스킬 · {dodge} 회피 · {ultimate} 궁극기 · {interact} 상호작용',
  promptDoorOpen: '{key} 다음 방으로',
  promptDoorLocked: '적을 모두 쓰러뜨리면 문이 열려요',
  promptPickup: '{key} {weapon} 줍기',
  promptCombat: '적을 모두 쓰러뜨리세요',
  toastRoomCleared: '방 정리! {currency} +{amount}',
  toastLootDropped: '{weapon} 발견',
  toastLootEquipped: '{weapon} 장착',
  toastStarterFallback: 'MP 부족 — 기본 무기로 공격',
  toastSkillCooldown: '스킬 재사용 대기 중',
  toastSkillNoTarget: '스킬을 쓸 대상이 없어요',
  toastSkillNoMp: 'MP가 부족해요',
  toastSkillBusy: '이미 스킬이 발동 중이에요',
  toastDoorLocked: '문이 아직 잠겨 있어요',
  toastBossPhase: '{boss}의 기세가 거세졌다!',
  toastTreasure: '보물 방이다',
  // 키 표기: 안내 문구 속 키캡, 마우스 공격 표기, 같은 동작의 대체 키 구분자
  keyCap: '[{key}]',
  keyMouse: '클릭',
  keyAltJoin: '/',
  // 바닥 무기 안내 ({weapon} 은 교체일 때 '으로/로' 조사가 붙은 이름)
  promptPickupDetail: '{key} {weapon} 줍기 · {rarity} · {cost}',
  promptSwapDetail: '{key} {weapon} 교체 · {rarity} · {cost}',
  // 방 정리 보상 (MP 회복량이 있을 때 / 통화가 없을 때 / 둘 다 없을 때)
  toastRoomClearedMp: '방 정리! {currency} +{amount} · MP +{mp}',
  toastRoomClearedMpOnly: '방 정리! MP +{mp}',
  toastRoomClearedPlain: '방 정리!',
  // {boss} 는 '을/를' 조사가 붙은 이름
  toastBossCleared: '{boss} 물리쳤다! {currency} +{amount}',
  toastLootSwapped: '{old} 대신 {weapon} 장착',
  toastSkillNotInCombat: '전투 중에만 쓸 수 있어요',
  // 방 입장 안내: {note} = 던전 이름(시작) / '{kind} 방'(전투) / 보물 방 문구 / 보스 이름
  toastRoomEnter: '{room} · {note}',
  roomKindNote: '{kind} 방',

  // ── 결과 화면 ────────────────────────────────────────────────────
  resultEarned: '획득한 {currency}',
  // 정리한 전투 방(일반 전투 + 보스) 수 / 이번 런의 전투 방 수
  resultRooms: '정리한 전투 방',
  resultConfirmKey: 'Enter',
  resultClearTitle: '탐험 성공',
  resultDefeatTitle: '탐험 실패',
  resultClearSubtitle: '무사히 돌아왔다',
  resultDefeatSubtitle: '쓰러져 돌아왔다',
  // {name} 은 '은/는', {hub} 는 '으로/로' 조사가 붙은 이름
  resultClearSubtitleNamed: '{name} 무사히 {hub} 돌아왔다',
  resultDefeatSubtitleNamed: '{name} 쓰러졌지만 {hub} 돌아왔다',
  // 패배 결과 flavor 첫 줄: {room} = 쓰러진 방 이름
  resultDefeatWhere: '{room}에서 발걸음이 멈췄다.',
  // 귀환 정산 보존 안내(보존율 reward.deathRetention / clearRetention 적용 결과).
  // KeepAll·KeepNone 의 {currency} 는 '은/는' 조사가 붙은 이름, KeepSome 은 조사 없는 이름
  resultKeepAll: '모은 {currency} 하나도 잃지 않았다.',
  resultKeepSome: '모은 {currency} 중 {kept}개를 챙겼다.',
  resultKeepNone: '모은 {currency} 모두 흩어졌다.',
  resultButton: '돌아가기',

  // ── 궁극기 컷인 ────────────────────────────────────────────────────
  cutInTag: 'ULTIMATE',
  cutInLine: {
    bloom: '꽃잎아, 활짝!',
    downpour: '비를 그릴게.',
  },

  // ── 터치 조작 (스마트폰 가로 양손 조작) ─────────────────────────────
  // 안내 문구 속 입력 토큰: 터치 모드에서는 키 이름 대신 이 말을 키캡 자리({key})에 넣는다 (예: '[탭] 다음 방으로')
  keyTap: '탭',
  // 화면 좌표 조작부 버튼 이름 (상호작용 버튼은 getInteraction() 상태에 따라 줍기·교체·문)
  touchAttack: '공격',
  touchSkill: '스킬',
  touchInteractPickup: '줍기',
  touchInteractSwap: '교체',
  touchInteractDoor: '문',

  // ── 일시정지 / 회전 안내 ───────────────────────────────────────────
  pauseTitle: '잠시 멈췄어요',
  pauseResume: '계속하기',
  // '계속하기' 버튼 키캡 (키보드·마우스 표시 모드에서만 보인다)
  pauseResumeKey: 'Enter',
  rotateTitle: '기기를 가로로 돌려 주세요',
  rotateBody: '가로 화면에서 이어서 플레이할 수 있어요',
} as const;

export type UiText = typeof UI_TEXT;

/**
 * `{key}` 자리표시자를 params 로 채운다. 없는 키는 원문 그대로 둔다.
 * 예) formatText(UI_TEXT.mpCostLabel, { cost: 4 }) → 'MP 4'
 */
export function formatText(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (whole: string, key: string) => {
    const value = params[key];
    return value === undefined ? whole : String(value);
  });
}

/** 조사 쌍: 앞쪽 = 받침 있음, 뒤쪽 = 받침 없음 ('으로/로' 는 ㄹ 받침도 '로') */
export type JosaPair = '이/가' | '을/를' | '은/는' | '과/와' | '아/야' | '으로/로' | '이에요/예요';

/** 아라비아 숫자 끝자리의 한국어 읽기 받침 여부 (0 영, 1 일, 3 삼, 6 육, 7 칠, 8 팔) */
const DIGIT_BATCHIM: Readonly<Record<string, { has: boolean; rieul: boolean }>> = {
  '0': { has: true, rieul: false },
  '1': { has: true, rieul: true },
  '2': { has: false, rieul: false },
  '3': { has: true, rieul: false },
  '4': { has: false, rieul: false },
  '5': { has: false, rieul: false },
  '6': { has: true, rieul: false },
  '7': { has: true, rieul: true },
  '8': { has: true, rieul: true },
  '9': { has: false, rieul: false },
};

/** 단어 마지막 글자의 받침 정보 */
function finalConsonant(word: string): { has: boolean; rieul: boolean } {
  const trimmed = word.replace(/[\s)\]}"'」』”’.,!?…]+$/u, '');
  const chars = Array.from(trimmed);
  const last = chars[chars.length - 1];
  if (last === undefined) return { has: false, rieul: false };
  const code = last.codePointAt(0) ?? 0;
  // 한글 음절: (code - 0xAC00) % 28 이 종성 인덱스 (0 = 없음, 8 = ㄹ)
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return { has: jong !== 0, rieul: jong === 8 };
  }
  return DIGIT_BATCHIM[last] ?? { has: false, rieul: false };
}

/**
 * 받침에 맞는 조사를 붙인다.
 * 예) josa('바다', '이/가') → '바다가', josa('찻집', '으로/로') → '찻집으로', josa('물', '으로/로') → '물로'
 */
export function josa(word: string, pair: JosaPair): string {
  const [withBatchim, withoutBatchim] = pair.split('/') as [string, string];
  const info = finalConsonant(word);
  if (pair === '으로/로') return word + (info.has && !info.rieul ? withBatchim : withoutBatchim);
  return word + (info.has ? withBatchim : withoutBatchim);
}
