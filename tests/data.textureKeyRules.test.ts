/**
 * 텍스처 키 충돌 규칙의 일반성 — 검증기는 겹치는 경우를 적어 두지 않고 매니페스트(buildAssetManifest)의 중복 키를 직접 찾는다.
 * 그래서 키 규칙(textureKeys.ts)이 바뀌어 겹칠 수 있는 경우가 달라져도 검증기는 고치지 않아도 된다.
 * 이 파일은 textureKeys.ts 를 가상의 규칙으로 바꿔 끼우고(vi.mock) 그 사실을 확인한다:
 *  - 가상 규칙 ①: 마스코트 키가 SD 캐릭터 키와 같은 접두사를 쓴다 → 마스코트 id 가 캐릭터 id 와 같으면 데이터 id 로 만든 키끼리 겹친다.
 *  - 가상 규칙 ②: 공용 키 하나가 보스 키와 같은 접두사를 쓴다 → 보스 id 가 그 꼬리와 같으면 공용 키와 겹친다.
 * 실제 규칙에서 가능한 충돌(원거리 무기 id 와 적 탄 공용 키)과 그 밖의 계약은 tests/data.textureKeys.test.ts 가 다룬다.
 */
import { describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import { buildAssetManifest } from '../src/systems/AssetManifest';
import { validateGameData } from '../src/systems/DataManager';
import { TextureKeys } from '../src/systems/textureKeys';
import type { GameData } from '../src/types/gameData';

vi.mock('../src/systems/textureKeys', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/systems/textureKeys')>();
  return {
    ...original,
    TextureKeys: {
      ...original.TextureKeys,
      // 가상 규칙 ①: 마스코트 키 = SD 캐릭터 키와 같은 접두사
      mascot: (mascotId: string): string => original.TextureKeys.sd(mascotId),
      // 가상 규칙 ②: 공용 키 하나가 보스 키와 같은 접두사
      tileWater: original.TextureKeys.boss('fixed_by_code'),
    },
  };
});

type RawData = typeof raw;

const RAW_TEXT = JSON.stringify(raw);
const COLLISION_TAIL = '텍스처는 키마다 하나만 등록되어 한쪽 그림이 다른 쪽에도 쓰인다';

/** id 를 데이터 전체에서 바꾼다 — 정의와 그 id 를 가리키는 참조까지 */
function renameId(from: string, to: string): RawData {
  return JSON.parse(RAW_TEXT.replaceAll(JSON.stringify(from), () => JSON.stringify(to))) as RawData;
}

/** 매니페스트에 두 번 이상 나오는 텍스처 키 */
function duplicateKeys(data: RawData): string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const entry of buildAssetManifest(data as unknown as GameData)) {
    if (seen.has(entry.key)) duplicated.add(entry.key);
    seen.add(entry.key);
  }
  return [...duplicated];
}

describe('텍스처 키 충돌 — 키 규칙을 바꿔 끼워도 검증기는 매니페스트의 중복을 그대로 잡는다', () => {
  it('가상 규칙이 실제로 끼워졌고, 동봉 JSON 은 이 규칙에서도 겹치지 않아 통과한다', () => {
    expect(TextureKeys.mascot('x')).toBe(TextureKeys.sd('x'));
    expect(TextureKeys.tileWater.startsWith(TextureKeys.boss(''))).toBe(true);
    expect(buildAssetManifest(raw as unknown as GameData).map((entry) => entry.key)).toContain(TextureKeys.tileWater);
    expect(duplicateKeys(raw)).toEqual([]);
    expect(validateGameData(raw)).toEqual([]);
  });

  it.each([0, 1])('가상 규칙 ①: characters[%d] 의 마스코트 id 가 첫 캐릭터 id 와 같으면 데이터 id 로 만든 키끼리 겹친다 — 나중 것을 정의한 자리 한 건', (ownerIndex) => {
    const data = structuredClone(raw);
    const [first] = data.characters;
    const owner = data.characters[ownerIndex];
    owner.mascot.id = first.id;
    const key = TextureKeys.sd(first.id);
    expect(duplicateKeys(data)).toEqual([key]);
    expect(validateGameData(data)).toEqual([
      `characters[${ownerIndex}:${owner.id}].mascot.id: 이 id 로 만든 마스코트 텍스처 키 ${JSON.stringify(key)} 가 ` +
        `characters[0:${first.id}].id 로 만든 캐릭터 SD 스프라이트 텍스처 키와 겹칩니다 — ${COLLISION_TAIL} (받은 값: ${JSON.stringify(first.id)})`,
    ]);
  });

  it('가상 규칙 ②: 보스 id 가 공용 키의 꼬리와 같으면 공용 키와 겹친다 — boss.id 한 건', () => {
    const collidingId = TextureKeys.tileWater.slice(TextureKeys.boss('').length);
    const data = renameId(raw.boss.id, collidingId);
    expect(data.boss.id).toBe(collidingId);
    expect(duplicateKeys(data)).toEqual([TextureKeys.tileWater]);
    expect(validateGameData(data)).toEqual([
      `boss.id: 이 id 로 만든 보스 텍스처 키 ${JSON.stringify(TextureKeys.tileWater)} 가 ` +
        `코드가 고정해 둔 공용 텍스처 키(textureKeys.ts)와 겹칩니다 — ${COLLISION_TAIL} (받은 값: ${JSON.stringify(collidingId)})`,
    ]);
  });

  it('실제 규칙의 충돌(원거리 무기 id 와 적 탄 공용 키)도 같은 검사가 잡는다', () => {
    const weaponIndex = raw.weapons.findIndex((weapon) => weapon.kind === 'projectile');
    const collidingId = TextureKeys.enemyBullet.slice(TextureKeys.projectile('').length);
    const data = renameId(raw.weapons[weaponIndex].id, collidingId);
    expect(duplicateKeys(data)).toEqual([TextureKeys.enemyBullet]);
    const problems = validateGameData(data);
    expect(problems).toHaveLength(1);
    expect(problems[0].startsWith(`weapons[${weaponIndex}:${collidingId}].id: `), problems[0]).toBe(true);
    expect(problems[0]).toContain(JSON.stringify(TextureKeys.enemyBullet));
  });
});
