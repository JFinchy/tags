import { type RefObject, useEffect } from 'react';

const CONTROLS = 'button,input,select,textarea,summary,a';
/** After it went: long enough for a screen that opens to take the keyboard itself. */
const GONE_MS = 100;
/** While it is off: most things are saved sooner, and then it stays where it was. */
const OFF_MS = 1000;
const canUse = (e: Element) => e.isConnected && !e.matches(':disabled');

/**
 * The keyboard is never left on nothing (`tags-9oao`). When what had it is deleted, or is off while
 * something is saved, it goes back to the same control once that can be used, or else to what is in
 * the same place now: the next row's button, or the start of the screen under a closed one.
 */
export function useKeptFocus(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const box = ref.current as HTMLElement;
    const all = () => [...box.querySelectorAll<HTMLElement>(CONTROLS)];
    let had: HTMLElement | undefined;
    /** Where it was put meanwhile. */
    let put: HTMLElement | undefined;
    let panel: Element | null;
    /** The place of `had` among all controls, and of the first one of its panel. */
    let at = 0;
    let start = 0;
    let lost = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const take = (e: HTMLElement) => {
      had = e;
      put = undefined;
      lost = false;
      panel = e.closest('.panel');
      at = all().indexOf(e);
      start = all().findIndex((x) => panel?.contains(x));
    };
    const mend = () => {
      const now = document.activeElement;
      if (!had || (now === put ? !canUse(had) : now !== document.body)) return;
      const from = at >= 0 && panel?.isConnected ? at : start;
      // Focus does nothing on what is gone, hidden or off: the first one that takes it is right.
      [had, ...all().slice(from), ...all().slice(0, from).reverse()].some((e) => {
        put = e;
        e.focus();
        return document.activeElement === e;
      });
    };
    const watch = new MutationObserver(() => {
      clearTimeout(timer);
      if (!had) return;
      if (!canUse(had)) {
        lost = true;
        timer = setTimeout(mend, had.isConnected ? OFF_MS : GONE_MS);
      } else if (lost) mend();
    });
    watch.observe(box, { subtree: true, childList: true, attributeFilter: ['disabled'] });

    const stop = new AbortController();
    const early = { capture: true, signal: stop.signal };
    box.addEventListener(
      'focusin',
      ({ target }) => target !== put && take(target as HTMLElement),
      early
    );
    document.addEventListener(
      'keydown',
      (e) => {
        if (!put || e.target !== put) return;
        // Holding Enter must not press what came in the place of the button it was meant for.
        if (e.repeat) e.preventDefault();
        else take(put);
      },
      early
    );
    // Clicking beside everything leaves the keyboard on nothing on purpose.
    document.addEventListener(
      'pointerdown',
      () => {
        had = undefined;
      },
      early
    );
    return () => {
      stop.abort();
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [ref]);
}
