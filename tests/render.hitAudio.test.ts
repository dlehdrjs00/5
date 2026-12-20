import type * as Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HitAudio } from '../src/render/HitAudio';

function makeVoice() {
  return {
    buffer: null as AudioBuffer | null, playbackRate: { value: 1 }, onended: null as (() => void) | null,
    start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
  };
}

class TestContext extends EventTarget {
  sampleRate = 48000;
  currentTime = 0;
  state = 'running';
  resume = vi.fn();
  shaper = { curve: new Float32Array(0), connect: vi.fn(), disconnect: vi.fn() };
  createWaveShaper = vi.fn(() => this.shaper);
  createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }));
  createBuffer = vi.fn((_channels: number, length: number, rate: number) => {
    const samples = new Float32Array(length);
    return { getChannelData: () => samples, duration: length / rate };
  });
  createBufferSource = vi.fn(makeVoice);
}

function setup() {
  const context = new TestContext();
  const manager = {
    context, destination: {}, volume: 0.6, locked: false, mute: false,
    pauseOnBlur: true, gameLostFocus: false,
  };
  const audio = new HitAudio(manager as unknown as Phaser.Sound.BaseSoundManager);
  const voices = () => context.createBufferSource.mock.results.map(r => r.value as ReturnType<typeof makeVoice>);
  return { audio, context, manager, voices };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('HitAudio', () => {
  it('네 종류를 별도 버퍼로 합성하고 Phaser의 마스터 출력에 연결한다', () => {
    const { audio, voices, manager, context } = setup();
    const kinds = ['normal', 'skill', 'kill', 'hurt'] as const;
    for (const kind of kinds) audio.play(kind);
    expect(voices().map(v => v.buffer?.duration)).toEqual([0.09, 0.15, 0.18, 0.178]);
    expect(context.shaper.connect.mock.calls[0][0]).toBe(manager.destination);
    for (const [index, v] of voices().entries()) {
      expect(v.connect.mock.calls[0][0]).toBe(context.shaper);
      expect(v.start).toHaveBeenCalledOnce();
      const data = v.buffer!.getChannelData(0);
      expect(data[0] === 0 && data.at(-1) === 0).toBe(true);
      expect(data.some(x => Math.abs(x) > 0.05)).toBe(true);
      const limit = kinds[index] === 'hurt' ? 0.27 : 0.25;
      expect(data.every(x => Math.abs(x) < limit)).toBe(true);
      v.onended!();
      expect(v.disconnect).toHaveBeenCalledOnce();
    }
    audio.destroy();
    for (const v of voices()) expect(v.stop).not.toHaveBeenCalled();
    expect(manager.volume).toBe(0.6);
  });

  it('회피 바람은 같은 틱의 참격을 가리지 않고 같은 믹서를 쓰며 잠금 중에는 밀리지 않는다', () => {
    const { audio, voices, manager, context } = setup();
    manager.locked = true;
    audio.play('dodge');
    manager.locked = false;
    audio.play('skill', 'petal_step');
    audio.play('dodge');
    audio.play('dodge');
    expect(voices().map(v => v.buffer?.duration)).toEqual([0.174, 0.136]);
    for (const v of voices()) expect(v.connect).toHaveBeenCalledWith(context.shaper);
    audio.destroy();
  });

  it.each([
    ['foxfire_bloom', 0.228, 14 / 60],
    ['sunshower_downpour', 0.246, 24 / 60],
  ] as const)('%s 시전과 첫 적중은 같은 소리 한 번, 다음 파동의 막타는 피니시와 함께 재생한다', (id, duration, next) => {
    const { audio, context, voices } = setup();
    audio.play('skill', id);
    audio.play('skill', id);
    expect(voices()).toHaveLength(1);
    context.currentTime = next;
    audio.play('kill', id);
    const played = voices();
    expect(played.map(v => v.buffer?.duration)).toEqual([duration, duration, 0.18]);
    expect(played[0].buffer).toBe(played[1].buffer);
    expect(played.every(v => v.connect.mock.calls[0][0] === context.shaper)).toBe(true);
    audio.destroy();
  });

  it('준비 차임은 명시적 완료 신호에만 한 번 울리고 중단·잠금·음소거 중 신호는 복귀 시 밀리지 않는다', () => {
    const { audio, context, manager, voices } = setup();
    const signal = () => audio.play('skill', 'ultimate_ready');
    expect(voices()).toHaveLength(0);
    for (const flag of ['locked', 'mute', 'gameLostFocus'] as const) {
      manager[flag] = true;
      signal();
      manager[flag] = false;
    }
    manager.volume = 0;
    signal();
    manager.volume = 1;
    expect(voices()).toHaveLength(0);
    signal();
    signal();
    expect(voices()).toHaveLength(1);
    expect(voices()[0].buffer?.duration).toBe(0.175);
    context.state = 'interrupted';
    context.dispatchEvent(new Event('statechange'));
    signal();
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    expect(voices()[0].stop).toHaveBeenCalledOnce();
    expect(voices()).toHaveLength(1);
    context.currentTime = 2;
    signal();
    expect(voices()).toHaveLength(2);
    expect(voices()[0].buffer).toBe(voices()[1].buffer);
    audio.destroy();
  });

  it('4음이 리미터 하나를 공유하며 평상시 음량과 양·음 대칭을 보존한다', () => {
    const { audio, context, voices } = setup();
    audio.play('normal', 'full_moon_jade');
    audio.play('normal', 'rain_chime');
    audio.play('skill', 'petal_step');
    audio.play('hurt');
    expect(voices()).toHaveLength(4);
    for (const v of voices()) expect(v.connect).toHaveBeenCalledWith(context.shaper);
    expect(context.createWaveShaper).toHaveBeenCalledOnce();
    expect(context.shaper.connect).toHaveBeenCalledOnce();
    const { curve } = context.shaper;
    expect(curve.length).toBeGreaterThan(1);
    expect(curve.every((y, i) => {
      const x = 2 * i / (curve.length - 1) - 1;
      return (i === 0 || y >= curve[i - 1]) && y === -curve[curve.length - 1 - i]
        && (Math.abs(x) > 0.75 || y === x);
    })).toBe(true);
    expect(curve.at(-1)).toBeGreaterThan(0.9);
    expect(curve.at(-1)).toBeLessThan(0.93);
    audio.stop();
    expect(context.shaper.disconnect).not.toHaveBeenCalled();
    audio.destroy();
    audio.destroy();
    expect(context.shaper.disconnect).toHaveBeenCalledOnce();
  });

  it('리미터 생성 실패 시 안전 게인으로 우회하고 두 경로 모두 실패하면 무음으로 진행한다', () => {
    const { manager, audio } = setup();
    const unavailable = () => { throw new Error('unavailable'); };
    const fallback = manager.context = new TestContext();
    fallback.createWaveShaper.mockImplementation(unavailable);
    audio.play('normal', 'full_moon_jade');
    const gain = fallback.createGain.mock.results[0].value;
    expect(gain.gain.value).toBe(0.8);
    expect(gain.connect).toHaveBeenCalledWith(manager.destination);
    expect(fallback.createBufferSource.mock.results[0].value.connect).toHaveBeenCalledWith(gain);
    const unsupported = manager.context = new TestContext();
    unsupported.createWaveShaper.mockImplementation(unavailable);
    unsupported.createGain.mockImplementation(unavailable);
    audio.play('kill', 'rain_chime');
    expect(gain.disconnect).toHaveBeenCalledOnce();
    expect(unsupported.createBufferSource).not.toHaveBeenCalled();
    audio.destroy();
  });

  it('같은 음색은 50ms 경계부터 버퍼를 재사용하고 피치를 ±6% 안에서 바꾼다', () => {
    const { audio, context, voices } = setup();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    audio.play('skill');
    context.currentTime = 0.049;
    audio.play('skill');
    expect(voices()).toHaveLength(1);
    random.mockReturnValue(1 - Number.EPSILON);
    context.currentTime = 0.05;
    audio.play('skill');
    expect(context.createBuffer).toHaveBeenCalledTimes(19);
    expect(voices()[0].buffer).toBe(voices()[1].buffer);
    expect(voices()[0].playbackRate.value).toBeCloseTo(0.94, 10);
    expect(voices()[1].playbackRate.value).toBeCloseTo(1.06, 10);
  });

  it('동시에 최대 4개, 정지·종료 후에는 소리나 타이머를 남기지 않는다', () => {
    const { audio, context, voices } = setup();
    for (const kind of ['normal', 'skill', 'kill', 'hurt'] as const) audio.play(kind);
    context.currentTime = 0.06;
    audio.play('normal');
    expect(voices().map(v => v.stop.mock.calls.length)).toEqual([1, 0, 0, 0, 0]);
    audio.stop();
    audio.play('normal');
    audio.destroy();
    audio.destroy();
    audio.play('skill');
    expect(voices()).toHaveLength(6);
    for (const v of voices()) {
      expect(v.stop).toHaveBeenCalledOnce();
      expect(v.disconnect).toHaveBeenCalledOnce();
      expect(v.onended).toBeNull();
    }
  });

  it('미지원·음소거·잠금·비활성 중에는 재생, 잠금 해제, 재생 예약을 하지 않는다', () => {
    const { audio, manager, context, voices } = setup();
    for (const override of [
      { context: undefined }, { destination: undefined }, { mute: true }, { locked: true },
      { volume: 0 }, { gameLostFocus: true },
    ]) {
      new HitAudio({ ...manager, ...override } as unknown as Phaser.Sound.BaseSoundManager).play('normal');
    }
    vi.stubGlobal('document', { hidden: true });
    audio.play('hurt');
    vi.unstubAllGlobals();
    for (const state of ['suspended', 'interrupted', 'closed']) {
      context.state = state;
      audio.play('kill');
    }
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    expect(voices()).toHaveLength(0);
    expect(context.resume).not.toHaveBeenCalled();
    audio.play('skill');
    context.state = 'interrupted';
    context.dispatchEvent(new Event('statechange'));
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    expect(voices()).toHaveLength(1);
    expect(voices()[0].stop).toHaveBeenCalledOnce();
  });

  it('재생 직전에 컨텍스트가 중단되어도 연결을 해제하고 다음 타격을 재생한다', () => {
    const { audio, context, voices } = setup();
    const bad = makeVoice();
    bad.start.mockImplementation(() => { throw new Error('interrupted'); });
    context.createBufferSource.mockReturnValueOnce(bad);
    audio.play('normal');
    expect(bad.disconnect).toHaveBeenCalledOnce();
    audio.play('normal');
    expect(voices()[1].start).toHaveBeenCalledOnce();
  });

  it('출격 시 전 음색을 준비하고 붓 42ms와 옥고리 60ms의 재생 제한을 따로 적용한다', () => {
    const { audio, context, voices } = setup();
    expect(context.createBuffer).toHaveBeenCalledTimes(19);
    for (const ms of [0, 41, 42, 59, 60]) {
      context.currentTime = ms / 1000;
      audio.play('normal', 'crystal_brush');
      audio.play('normal', 'full_moon_jade');
    }
    const [brush, jade, secondBrush, secondJade] = voices();
    expect(voices()).toHaveLength(4);
    expect(secondBrush.buffer).toBe(brush.buffer);
    expect(secondJade.buffer).toBe(jade.buffer);
    expect(brush.buffer).not.toBe(jade.buffer);
    expect(context.createBuffer).toHaveBeenCalledTimes(19);
  });

  it('막타 소리와 피니시는 독립적으로 제한하고 공격 출처 없는 처치는 한 번만 재생한다', () => {
    const { audio, context, voices } = setup();
    audio.play('kill', 'crystal_brush');
    context.currentTime = 0.025;
    audio.play('kill', 'petal_step');
    context.currentTime = 0.056;
    audio.play('kill', 'petal_step');
    context.currentTime = 0.2;
    audio.play('kill');
    expect(voices().map(v => v.buffer?.duration)).toEqual([0.063, 0.18, 0.174, 0.18, 0.18]);
    expect(voices()[0].stop).toHaveBeenCalledOnce();
  });

  it('알 수 없는 ID는 해당 종류의 공통 버퍼로 돌아간다', () => {
    const { audio, context, voices } = setup();
    audio.play('normal', '__proto__');
    audio.play('skill', 'unknown');
    context.currentTime = 1;
    audio.play('normal');
    audio.play('skill');
    expect(voices()[0].buffer).toBe(voices()[2].buffer);
    expect(voices()[1].buffer).toBe(voices()[3].buffer);
  });

  it('중단 중 난 소리는 폐기하고 복귀 뒤 첫 새 입력은 같은 시각이라도 받는다', () => {
    const { audio, context, voices } = setup();
    audio.play('skill', 'watercolor_garden');
    context.state = 'interrupted';
    context.dispatchEvent(new Event('statechange'));
    audio.play('kill', 'sunshower_parasol');
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    expect(voices()).toHaveLength(1);
    expect(voices()[0].disconnect).toHaveBeenCalledOnce();
    audio.play('skill', 'watercolor_garden');
    expect(voices()).toHaveLength(2);
    expect(voices()[0].buffer).toBe(voices()[1].buffer);
    expect(context.resume).not.toHaveBeenCalled();
  });

  it('컨텍스트 교체 시 이전 재생과 구독을 정리하고 새 표본율에 맞춰 한 번만 준비한다', () => {
    const { audio, manager, context, voices } = setup();
    const remove = vi.spyOn(context, 'removeEventListener');
    audio.play('normal', 'willow_bow');
    const next = manager.context = new TestContext();
    next.sampleRate = 44100;
    const detach = vi.spyOn(next, 'removeEventListener');
    audio.play('normal', 'willow_bow');
    expect(remove).toHaveBeenCalledOnce();
    expect(context.shaper.disconnect).toHaveBeenCalledOnce();
    expect(voices()[0].stop).toHaveBeenCalledOnce();
    expect(next.createBuffer).toHaveBeenCalledTimes(19);
    expect(next.createBuffer).toHaveBeenCalledWith(1, Math.round(0.103 * 44100), 44100);
    expect(next.createBufferSource).toHaveBeenCalledOnce();
    audio.destroy();
    expect(detach).toHaveBeenCalledOnce();
  });

  it('할당 실패 후 매번 재합성하지 않고 종료된 노드의 정리 예외도 흡수한다', () => {
    const { audio, manager, voices } = setup();
    audio.play('hurt', 'shield');
    const fail = () => { throw new Error('unavailable'); };
    voices()[0].stop.mockImplementation(fail);
    voices()[0].disconnect.mockImplementation(fail);
    manager.context = new TestContext();
    manager.context.createBuffer.mockImplementation(fail);
    audio.play('normal');
    audio.play('hurt');
    expect(manager.context.createBuffer).toHaveBeenCalledOnce();
    expect(manager.context.createBufferSource).not.toHaveBeenCalled();
    expect(voices()[0].onended).toBeNull();
    audio.destroy();
  });
});
