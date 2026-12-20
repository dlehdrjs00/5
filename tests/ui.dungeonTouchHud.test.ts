/** DOM·Phaser 출력 지점만 대역으로 두고 실제 표시 모드 전환 메서드를 실행한다. */
import { describe, expect, it, vi } from 'vitest';
import { DungeonRenderer } from '../src/render/DungeonRenderer';
import { HudView } from '../src/ui/HudView';
import { UI_TEXT } from '../src/ui/strings';

vi.mock('phaser', () => ({}));

describe('던전 터치 HUD', () => {
  it('표시 모드는 HUD 루트에서만 켜고 끈다. 파괴 후의 늦은 알림은 무시한다', () => {
    const toggle = vi.fn();
    const skillReset = vi.fn();
    const dodgeReset = vi.fn();
    const view = {
      root: { classList: { toggle } }, destroyed: false,
      skillBox: { icon: { reset: skillReset } }, dodgeBox: { icon: { reset: dodgeReset } },
    };
    const setMode = HudView.prototype.setTouchMode.bind(view as unknown as HudView);
    setMode(true);
    setMode(false);
    view.destroyed = true;
    setMode(true);
    expect(skillReset).toHaveBeenCalledOnce();
    expect(dodgeReset).toHaveBeenCalledOnce();
    expect(toggle.mock.calls).toEqual([['is-touch', true], ['is-touch', false]]);
  });

  it.each([['KeyE', 'E'], ['KeyF', 'F'], ['Numpad3', 'Num3']])(
    '문·무기 배지의 한글과 크기가 키 모드 복귀 시 %s 설정으로 돌아온다',
    (interact, label) => {
      const hint = { setText: vi.fn(), setFontSize: vi.fn() };
      const renderer = { hint, data: { meta: { rules: { defaultKeys: { interact } } } }, destroyed: false };
      const setMode = DungeonRenderer.prototype.setTouchMode.bind(renderer as unknown as DungeonRenderer);
      setMode(true);
      setMode(false);
      renderer.destroyed = true;
      setMode(true);
      expect(hint.setText.mock.calls).toEqual([[UI_TEXT.keyTap], [label]]);
      expect(hint.setFontSize.mock.calls).toEqual([[12], [6]]);
    },
  );
});

// vitest 의 CSS 모듈은 비어 있으므로 ui.hubTouchCss.test.ts 와 같은 방법으로 읽는다.
const NODE_FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ NODE_FS_MODULE)) as { readFileSync(path: URL, encoding: 'utf8'): string };
const css = fs.readFileSync(new URL('../src/ui/hudTouch.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
  (m[1] ?? '').split(',').map((selector) => ({ selector: selector.trim(), body: m[2] ?? '' })),
);
function styleOf(child: string): string {
  return rules.filter((r) => r.selector === '.ss-hud.is-touch .' + child).map((r) => r.body).join(';');
}

describe('hudTouch.css', () => {
  it('좁은 터치 화면의 궁극기 컷인 동안만 일반 알림을 가리고 결과 경고는 유지한다', () => {
    const rule = rules.find(({selector}) =>
      selector === '.ss-hud.is-touch ~ .ss-cutin-layer:not(:empty) ~ .ss-toasts:not(.is-raised)');
    expect(rule?.body).toMatch(/visibility:\s*hidden/);
    expect(css).toMatch(/top:\s*26%/);
  });

  it('작은 화면에서도 키 모드에는 적용되지 않는다', () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const { selector } of rules) expect(selector).toMatch(/^\.ss-hud\.is-touch /);
  });

  it('하단 바와 터치 버튼에 표시할 스킬·회피 패널만 감추고 양손 조작부 위에 좌우 패널을 모은다', () => {
    const hidden = rules.filter(({ body }) => /display:\s*none/.test(body)).map(({ selector }) => selector);
    expect(hidden.sort()).toEqual(['.ss-hud.is-touch .ss-hud__bottom', '.ss-hud.is-touch .ss-hud__section--abilities']);
    for (const side of ['left', 'right']) expect(styleOf('ss-hud__' + side)).toMatch(/height:\s*auto/);
  });
});
