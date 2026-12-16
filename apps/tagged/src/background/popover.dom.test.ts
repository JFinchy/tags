// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountPopoverFrame, POPOVER_HOST_ID, removePopoverFrame } from './popover';

describe('mountPopoverFrame / removePopoverFrame DOM isolation', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('creates one closed-shadow host, replaces duplicates, isolates host styles, and focuses iframe on load (kills M10, M11)', () => {
    const rules: string[] = [];
    const originalReplaceSync = CSSStyleSheet.prototype.replaceSync;
    vi.spyOn(CSSStyleSheet.prototype, 'replaceSync').mockImplementation(function (
      this: CSSStyleSheet,
      text: string
    ) {
      rules.push(text);
      return originalReplaceSync.call(this, text);
    });

    const frames: HTMLIFrameElement[] = [];
    const origAttachShadow = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
      this: Element,
      init: ShadowRootInit
    ) {
      const shadow = origAttachShadow.call(this, init);
      const origAppend = shadow.append.bind(shadow);
      shadow.append = (...nodes: (Node | string)[]) => {
        for (const n of nodes) {
          if (n instanceof HTMLIFrameElement) frames.push(n);
        }
        return origAppend(...nodes);
      };
      return shadow;
    });

    mountPopoverFrame('about:blank?capability=first&mode=palette');
    const firstHost = document.getElementById(POPOVER_HOST_ID);
    expect(firstHost).not.toBeNull();
    // Closed shadow root must not be exposed to host page JS (kills M11).
    expect(firstHost?.shadowRoot).toBeNull();

    mountPopoverFrame('about:blank?capability=second&mode=tag');
    const hosts = document.querySelectorAll(`#${POPOVER_HOST_ID}`);
    // Re-mounting replaces the previous host instead of leaving duplicates (kills M10).
    expect(hosts).toHaveLength(1);
    expect(hosts[0]).not.toBe(firstHost);

    expect(rules.at(-1)).toContain('all:initial!important');
    expect(rules.at(-1)).toContain('position:fixed!important');
    expect(rules.at(-1)).toContain('max-width:none!important');
    expect(rules.at(-1)).toContain('max-height:none!important');

    const activeFrame = frames.at(-1) as HTMLIFrameElement;
    expect(activeFrame.src).toContain('capability=second');
    expect(activeFrame.allow).toBe('clipboard-write *');
    const focusSpy = vi.spyOn(activeFrame, 'focus');
    activeFrame.dispatchEvent(new Event('load'));
    expect(focusSpy).toHaveBeenCalledTimes(1);

    removePopoverFrame();
    expect(document.getElementById(POPOVER_HOST_ID)).toBeNull();
  });
});
