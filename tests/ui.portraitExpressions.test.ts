import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/sunshower_mvp.json';
import type { GameData } from '../src/types/gameData';
import { DIALOGUE_EXPRESSIONS, eventLines, HUB_LINE_EXPRESSIONS, individualLines } from '../src/ui/dialogueExpressions';
import { EXPRESSION_REGISTRY as registry, type ExpressionFile } from '../src/ui/expressionRegistry';
import { ExpressionCache } from '../src/ui/portraitExpressions';
import { PortraitFade } from '../src/ui/portraitFade';

const imageFor = async (file: ExpressionFile) => ({ src: file.path }) as HTMLImageElement;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('UI 표정 로더', () => {
  it('동시·반복 호출 시 기본 LD를 제외하고 경로당 한 번만 디코드하며 두 캐릭터를 독립적으로 순환한다', async () => {
    const decode = vi.fn(imageFor);
    const cache = new ExpressionCache(registry, decode);
    await Promise.all([cache.preload(), cache.preload()]);
    for (let round = 0; round < 3; round++) {
      await cache.preload();
      for (const [id, files] of Object.entries(registry)) {
        for (const [key, file] of Object.entries(files)) {
          expect(cache.url(id, key, 'base')).toBe(key === 'default' ? 'base' : file.path);
        }
      }
    }
    const extras = Object.values(registry).flatMap(({ default: _, ...rest }) => Object.values(rest));
    expect(decode.mock.calls.map(([file]) => file.path).sort()).toEqual(extras.map(file => file.path).sort());
  });

  it('다른 표정의 요청이 끝나지 않아도 현재 표정이 준비되면 알리고 구독 해제 뒤에는 호출하지 않는다', async () => {
    let resume!: () => void;
    const slow = new Promise<void>(resolve => { resume = resolve; });
    const cache = new ExpressionCache(registry, async file => {
      if (file === registry.yeonha.smile) await slow;
      return imageFor(file);
    });
    const ready = vi.fn(() => cache.url('soha', 'wink', 'base'));
    const unsubscribe = cache.onReady(ready);
    const done = cache.preload();
    expect(cache.url('soha', 'wink', 'base')).toBe('base');
    await vi.waitFor(() => expect(ready).toHaveReturnedWith(registry.soha.wink.path));
    expect(cache.url('yeonha', 'smile', 'base')).toBe('base');
    unsubscribe();
    ready.mockClear();
    resume();
    await done;
    expect(ready).not.toHaveBeenCalled();
    expect(cache.url('yeonha', 'smile', 'base')).toBe(registry.yeonha.smile.path);
  });

  it.each([true, false])('미등록·대소문자·다른 캐릭터·파일 오류는 원래 URL로 복귀하고 개발 빌드에서만 경고한다 (dev=%s)', async dev => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cache = new ExpressionCache(registry, async file => {
      if (file === registry.yeonha.shy) throw new Error('decode');
      return imageFor(file);
    }, dev);
    await cache.preload();
    for (let i = 0; i < 2; i++) {
      for (const key of ['Wink', 'missing', 'shy', '__proto__']) expect(cache.url('soha', key, 's')).toBe('s');
      expect(cache.url('yeonha', 'shy', 'y')).toBe('y');
      expect(cache.url('yeonha', 'smile', 'y')).toBe(registry.yeonha.smile.path);
      expect(cache.url('soha', undefined, null)).toBeNull();
    }
    expect(warn).toHaveBeenCalledTimes(dev ? 5 : 0);
  });

  it('레지스트리에만 추가한 가상 키도 같은 로더에서 해석한다', async () => {
    const future = { ...registry.soha.default, path: 'mock/future.png' };
    const cache = new ExpressionCache({ soha: { ...registry.soha, future } }, imageFor);
    await cache.preload();
    expect(cache.url('soha', 'future', 'base')).toBe(future.path);
  });
});

describe('대사 원문과 저장 커서를 건드리지 않는 표시 매핑', () => {
  const data = raw as unknown as GameData;
  it('모든 이벤트 20행의 ID·행 순서·화자와 각 hubLines 6행을 등록된 표정에 연결한다', () => {
    const entries = Object.values(data.dialogues).flat();
    expect(Object.keys(DIALOGUE_EXPRESSIONS).sort()).toEqual(entries.map(e => e.id).sort());
    const lines = entries.flatMap(entry => {
      const presented = eventLines(entry);
      expect(presented.map(({ line, expression }) => [line.speakerId, expression])).toEqual(DIALOGUE_EXPRESSIONS[entry.id]);
      expect(presented.map(item => item.line)).toEqual(entry.lines);
      return presented;
    });
    expect(lines).toHaveLength(20);
    for (const { id, hubLines } of data.characters) {
      const solo = hubLines.flatMap(text => individualLines(data.characters, { speakerId: id, text }));
      expect(solo.map(item => item.expression)).toEqual(HUB_LINE_EXPRESSIONS[id]);
      lines.push(...solo);
    }
    expect(lines).toHaveLength(26);
    for (const { line, expression } of lines) expect(Object.hasOwn(registry[line.speakerId], expression)).toBe(true);
  });

  it('미지정·행 초과·화자 불일치·중복 원문에는 다른 행의 표정을 재사용하지 않는다', () => {
    const line = { speakerId: 'soha', text: '새 대사' };
    const entry = { id: 'tea_for_two', when: {}, lines: [line, line, line] };
    expect(eventLines(entry).map(row => row.expression)).toEqual(['flustered', 'default', 'default']);
    expect(eventLines({ ...entry, id: 'toString' })[0].expression).toBe('default');
    expect(individualLines(data.characters, line)[0].expression).toBe('default');
    const duplicate = { ...data.characters[0], id: line.speakerId, hubLines: [line.text, line.text] };
    expect(individualLines([duplicate], line)[0].expression).toBe('default');
    expect(individualLines([], null)).toEqual([]);
    expect(eventLines(null)).toEqual([]);
  });
});

function fadeHarness() {
  const motion = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('window', { matchMedia: () => motion });
  const copies = new Set<HTMLImageElement>();
  const animations: { cancel: () => void; onfinish: (() => void) | null }[] = [];
  const animate = vi.fn(() => {
    const animation = { cancel: vi.fn(), onfinish: null };
    animations.push(animation);
    return animation;
  });
  const image = {
    complete: true, naturalWidth: 192, animate,
    after: (node: HTMLImageElement) => copies.add(node),
    cloneNode() {
      const copy = { animate, setAttribute: vi.fn(), remove: () => copies.delete(copy) } as unknown as HTMLImageElement;
      return copy;
    },
  } as unknown as HTMLImageElement;
  return { image, copies, animations, animate, motion };
}

describe('표정 크로스페이드 수명', () => {
  it('연타 시 이전 레이어를 없애며 늦은 종료 이벤트가 최신 전환을 지우지 않는다', () => {
    const { image, copies, animations, animate } = fadeHarness();
    const fade = new PortraitFade();
    fade.begin(image);
    expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
    const stale = animations[1].onfinish!;
    for (let i = 0; i < 40; i++) {
      fade.begin(image);
      stale();
      expect(copies.size).toBe(1);
    }
    animations.at(-1)!.onfinish!();
    expect(copies.size).toBe(0);
    for (const animation of animations) expect(animation.cancel).toHaveBeenCalledTimes(1);
  });

  it('두 카드의 전환을 독립 취소하고 모션 감소를 켜면 즉시 현재 그림 하나만 남긴다', () => {
    const { image, copies, motion } = fadeHarness();
    const left = new PortraitFade();
    const right = new PortraitFade();
    left.begin(image);
    right.begin(image);
    left.cancel();
    left.cancel();
    expect(copies.size).toBe(1);
    motion.matches = true;
    motion.dispatchEvent(new Event('change'));
    expect(copies.size).toBe(0);
    right.begin(image);
    expect(copies.size).toBe(0);
  });
});
