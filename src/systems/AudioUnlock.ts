/**
 * 오디오 잠금 해제 보완 — 첫 실제 사용자 제스처 안에서 기존 Phaser 오디오 컨텍스트의 resume() 을 시도한다(iOS Safari 등).
 *
 * - Phaser(WebAudioSoundManager)도 document.body 버블 단계에서 잠금 해제를 시도하지만, 성공해도 실패해도 리스너를 떼어
 *   실패 뒤 다시 시도하지 않는다. 또 대화창·결과 화면·정지 화면이 일부 이벤트의 전파를 멈추면 body 까지 닿지 않는다.
 *   그래서 window capture 단계(pointerup·touchend·click·keydown·mousedown)에서, 컨텍스트가 running 이 아니면
 *   그 핸들러 안에서 곧바로 resume() 을 부른다. 예외·거부는 삼키고 다음 제스처에서 다시 시도한다.
 *   iOS 는 앱 전환 뒤 컨텍스트를 다시 멈출 수 있어(suspended·interrupted) 리스너는 떼지 않는다(running 이면 아무것도 안 한다).
 *   (Phaser 도 잠금이 풀린 뒤에는 게임에 포커스가 있으면 매 step 에 resume() 을 다시 부르지만, 사용자 제스처 밖의 호출이라
 *   제스처를 요구하는 브라우저에서는 거부될 수 있다 — 그래서 제스처 핸들러 안에서 한 번 더 부른다.)
 * - 새 컨텍스트를 만들지 않고, 소리·시험음을 재생하지 않고, 이벤트를 소비하지 않는다(passive, preventDefault·전파 중단 없음).
 * - 컨텍스트가 없는 매니저(HTML5Audio·NoAudio)면 아무것도 하지 않는다.
 * - resume() 이 성공했는데 Phaser 가 아직 잠긴 것으로 알고 있으면(locked) Phaser 자신의 성공 경로와 같게 unlocked 를 켠다 —
 *   다음 step 에서 Phaser 가 locked 를 풀어야 창 blur/focus 때의 자동 suspend·resume 이 다시 동작한다.
 */
import type * as Phaser from 'phaser';

/** 쓰는 만큼만 본 AudioContext */
interface AudioContextLike {
  readonly state: string;
  resume(): Promise<void>;
}

/** 쓰는 만큼만 본 WebAudioSoundManager */
interface WebAudioManagerLike {
  readonly context?: AudioContextLike | null;
  locked?: boolean;
  unlocked?: boolean;
}

const GESTURE_EVENTS = ['pointerup', 'touchend', 'click', 'keydown', 'mousedown'] as const;
const OBSERVE: AddEventListenerOptions = { capture: true, passive: true };

export function installAudioUnlock(game: Phaser.Game): () => void {
  const manager = (): WebAudioManagerLike | null => {
    const sound = (game as { sound?: unknown }).sound;
    return typeof sound === 'object' && sound !== null ? (sound as WebAudioManagerLike) : null;
  };

  const contextOf = (sound: WebAudioManagerLike | null): AudioContextLike | null => {
    const context = sound?.context;
    return context && typeof context.resume === 'function' && typeof context.state === 'string' ? context : null;
  };

  const onGesture = (): void => {
    const sound = manager();
    const context = contextOf(sound);
    if (context === null || context.state === 'running') return;
    try {
      const result = context.resume();
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            if (sound !== null && sound.locked === true && context.state === 'running') sound.unlocked = true;
          },
          () => {
            // 거부되면 다음 제스처에서 다시 시도한다
          },
        );
      }
    } catch {
      // 지원하지 않거나 실패해도 플레이를 막지 않는다 (다음 제스처에서 다시 시도)
    }
  };

  for (const type of GESTURE_EVENTS) window.addEventListener(type, onGesture, OBSERVE);
  return () => {
    for (const type of GESTURE_EVENTS) window.removeEventListener(type, onGesture, OBSERVE);
  };
}
