// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountPopoverFrame, removePopoverFrame } from './popover';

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
    const firstHost = document.documentElement.lastElementChild;
    expect(firstHost).not.toBeNull();
    // Closed shadow root must not be exposed to host page JS (kills M11).
    expect(firstHost?.shadowRoot).toBeNull();

    mountPopoverFrame('about:blank?capability=second&mode=tag');
    const hosts = [...document.documentElement.querySelectorAll(':scope > div')];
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
    expect(document.documentElement.querySelectorAll(':scope > div')).toHaveLength(0);
  });

  it('has a new id each opening, and closing removes it whatever the page has put there', () => {
    mountPopoverFrame('about:blank?one');
    const first = document.documentElement.lastElementChild?.id as string;
    mountPopoverFrame('about:blank?two');
    const host = document.documentElement.lastElementChild as HTMLElement;
    expect(host.id).not.toBe(first);

    // A page's decoy with the same id, earlier in the document.
    const decoy = document.createElement('div');
    decoy.id = host.id;
    document.documentElement.prepend(decoy);
    const byId = vi.spyOn(document, 'getElementById');
    removePopoverFrame();
    // Never found by anything the page can see or imitate.
    expect(byId).not.toHaveBeenCalled();
    expect(host.isConnected).toBe(false);
    expect(decoy.isConnected).toBe(true);
    decoy.remove();
  });
});
