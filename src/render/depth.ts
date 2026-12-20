/**
 * 렌더링 깊이(depth) 상수 — 던전 렌더러 전용 (표시 순서는 게임 규칙이 아니라 연출 값).
 *
 * 바닥 0 → 문 5 → 바닥 아이템 8 → 텔레그래프 10 → 그림자 15 → 엔티티 20 + y×0.01
 * → 위쪽 벽 앞단 30 → HP 바 52 → 휘두르기 55 → 데미지 숫자 58 → 투사체 60.
 * 타격 파편은 예고보다 뒤, 스킬·환경 효과도 본체와 탄환 뒤에 둔다.
 * 엔티티는 y 가 클수록(화면 아래일수록) 앞에 그려진다 (방 높이 288 → 최대 22.88).
 */
export const DEPTH = {
  floor: 0,
  floorDecor: 2,
  door: 5,
  doorGlow: 6,
  floorItem: 8,
  /** 넓은 궁극기 바닥 문양은 적의 예고·파편·캐릭터·탄환보다 항상 뒤. */
  ultimate: 8.5,
  hitParticles: 9,
  telegraph: 10,
  shadow: 15,
  /** 방 안을 거슬러 오르는 여우비 (엔티티 뒤) */
  ambient: 17,
  /** 엔티티 기준값 (+ y × ENTITY_Y_FACTOR) */
  entity: 20,
  /** 위쪽 벽 앞단(갓돌) — 위 벽에 붙은 캐릭터 머리를 가린다 (모든 엔티티 앞, HP 바·연출 뒤) */
  wallFront: 30,
  /** 적 HP 바 (엔티티 위, 휘두르기 아래) */
  hpBar: 52,
  swing: 55,
  /** 적 탄 외곽(어두운 테두리) — 투사체 바로 아래 */
  projectileHalo: 59,
  projectile: 60,
  vfx: 11,
  vfxTop: 14,
  interactHint: 80,
  number: 58,
  screenFlash: 16,
} as const;

/** y 1px 당 엔티티 깊이 증가량 */
export const ENTITY_Y_FACTOR = 0.01;

/** y 정렬된 엔티티 깊이 */
export function entityDepth(y: number): number {
  return DEPTH.entity + y * ENTITY_Y_FACTOR;
}

/**
 * 허브(물거울 찻집) 배경 깊이 — 허브 월드는 HubBackdrop 만 그린다.
 * 창밖(하늘·구름·지붕·빗줄기)은 벽 RenderTexture 보다 뒤에 있어 창 구멍으로만 보인다.
 */
export const HUB_DEPTH = {
  sky: 0,
  clouds: 1,
  roofs: 1.5,
  windowRain: 2,
  /** 벽 + 마루 RenderTexture */
  wall: 3,
  water: 3,
  waterReflection: 4,
  waterFx: 5,
  /** 기둥·들보·창틀 */
  structure: 6,
  /** 마루 끝 테두리·말뚝 */
  deck: 6,
  sunbeam: 7,
  /** 거울 주변 은은한 빛 (소품 뒤) */
  glow: 9,
  /** 소품·캐릭터 기준값 (+ y × ENTITY_Y_FACTOR) */
  prop: 10,
  /** 초롱 불빛 (소품 위, 가산 합성) */
  lanternGlow: 16,
  /** 연못에 떨어지는 앞쪽 빗줄기 */
  frontRain: 31,
} as const;

/** 허브 소품/캐릭터 y 정렬 깊이 */
export function hubPropDepth(y: number): number {
  return HUB_DEPTH.prop + y * ENTITY_Y_FACTOR;
}
