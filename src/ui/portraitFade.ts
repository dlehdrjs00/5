/** 디코드된 LD 두 장만 겹친다. 각 프레임이 자기 전환과 임시 이미지 하나만 소유한다. */
const FADE = { duration: 120, easing: 'ease-out' };

export class PortraitFade {
  private stop?: () => void;

  cancel(): void {
    this.stop?.();
  }

  /** 기존 img의 src를 바꾸기 직전에 호출한다. */
  begin(image: HTMLImageElement): void {
    this.cancel();
    if (!image.complete || !image.naturalWidth || typeof image.animate !== 'function') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;

    const old = image.cloneNode(false) as HTMLImageElement;
    old.className = 'ss-portrait__outgoing';
    old.alt = '';
    old.setAttribute('aria-hidden', 'true');
    image.after(old);
    const incoming = image.animate([{ opacity: 0 }, { opacity: 1 }], FADE);
    const outgoing = old.animate([{ opacity: 1 }, { opacity: 0 }], { ...FADE, fill: 'forwards' });
    const finish = (): void => {
      if (this.stop !== finish) return;
      this.stop = undefined;
      reduced.removeEventListener('change', finish);
      outgoing.onfinish = null;
      outgoing.oncancel = null;
      outgoing.cancel();
      incoming.cancel();
      old.remove();
    };
    this.stop = finish;
    outgoing.onfinish = finish;
    outgoing.oncancel = finish;
    reduced.addEventListener('change', finish);
  }
}
