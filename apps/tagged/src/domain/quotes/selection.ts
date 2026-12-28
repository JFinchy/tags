import type { ChromeApi } from '../../platform/chrome-api';

const TIMEOUT_MS = 1500;

/**
 * Injected into the page Tagged was opened over: no closure, so Chrome can serialise it.
 *
 * Only text of the page itself. What is selected in a field belongs to the person, not to the page,
 * and may be a password: Chrome gives such a selection no range in the page (it is `collapsed`), and
 * an editable part of the page is left alone too.
 */
export function readSelection(max: number): { href: string; text: string } | null {
  const s = window.getSelection();
  if (!s || s.isCollapsed || s.rangeCount === 0) return null;
  const written = 'textarea, [contenteditable=""], [contenteditable^="t"], [contenteditable^="p"]';
  for (const node of [s.anchorNode, s.focusNode]) {
    const at = node instanceof Element ? node : node?.parentElement;
    if (!at || at.closest(written)) return null;
  }
  // One in the middle of a longer selection.
  for (const el of document.querySelectorAll(written)) if (s.containsNode(el, true)) return null;
  return { href: location.href, text: s.toString().slice(0, max) };
}

/** Injected like the one above: scrolls the page to a text and selects it. */
export function showText(text: string): boolean {
  window.getSelection()?.removeAllRanges();
  const page = window as unknown as {
    find(text: string, exact: boolean, back: boolean, wrap: boolean): boolean;
  };
  return page.find(text, true, false, true);
}

/**
 * The selected text, when the person gave access by opening Tagged on that tab. Nothing for a page
 * Chrome keeps to itself (its own pages, the store), one that does not answer, or no selection.
 */
export async function selectionOf(
  api: ChromeApi,
  tabId: number,
  max: number
): Promise<{ href: string; text: string } | undefined> {
  let timer: ReturnType<typeof setTimeout> | number | undefined;
  try {
    const frames = await Promise.race([
      api.scripting.executeScript({ target: { tabId }, func: readSelection, args: [max] }),
      new Promise<undefined>((done) => {
        timer = setTimeout(done, TIMEOUT_MS);
      }),
    ]);
    const read = frames?.[0]?.result as { href?: unknown; text?: unknown } | null | undefined;
    if (typeof read?.href !== 'string' || typeof read.text !== 'string') return undefined;
    return { href: read.href, text: read.text };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
