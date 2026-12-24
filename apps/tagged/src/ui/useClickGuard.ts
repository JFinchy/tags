import { type RefObject, useEffect, useRef } from 'react';

/**
 * Keeps `seen` saying whether `element` is really painted unobstructed. It stays undefined where
 * there is no element, or in a browser that cannot say. Returns what stops the watching.
 */
function watchVisibility(element: Element | null, seen: { current: boolean | undefined }) {
  const supported =
    typeof IntersectionObserverEntry !== 'undefined' &&
    'isVisible' in IntersectionObserverEntry.prototype;
  if (!element || !supported) return;
  seen.current = false;
  const observer = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1) as
        | (IntersectionObserverEntry & { isVisible?: boolean })
        | undefined;
      if (last) seen.current = last.isVisible === true;
    },
    { threshold: [0, 1], trackVisibility: true, delay: 100 } as IntersectionObserverInit
  );
  observer.observe(element);
  return () => {
    observer.disconnect();
    seen.current = undefined;
  };
}

/**
 * In the page, another element can be drawn over the palette while clicks pass through it
 * (`pointer-events: none`), so the person clicks what they see and hits what they do not.
 * IntersectionObserver v2 says whether the target is really painted unobstructed; a pointer click
 * is acted on only then. Keyboard activation (`detail` 0) is never held back.
 *
 * `menu` is a part of the palette that may reach past its edges: a cover there leaves the palette
 * itself unobstructed, so a click on the menu needs the menu to be visible as well.
 */
export function useClickGuard(
  active: boolean,
  target: RefObject<Element | null>,
  onBlocked: () => void,
  menu: Element | null = null
): void {
  const callback = useRef(onBlocked);
  callback.current = onBlocked;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const palette = useRef<boolean | undefined>(undefined);
  const floating = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (active) return watchVisibility(target.current, palette);
  }, [active, target]);
  useEffect(() => {
    if (active) return watchVisibility(menu, floating);
  }, [active, menu]);
  useEffect(() => {
    if (!active) return;
    const guard = (event: Event) => {
      if ((event as MouseEvent).detail === 0 || palette.current === undefined) return;
      const inMenu = menuRef.current?.contains(event.target as Node) === true;
      if (palette.current && (!inMenu || floating.current === true)) return;
      event.preventDefault();
      event.stopPropagation();
      callback.current();
    };
    window.addEventListener('click', guard, true);
    window.addEventListener('auxclick', guard, true);
    return () => {
      window.removeEventListener('click', guard, true);
      window.removeEventListener('auxclick', guard, true);
    };
  }, [active]);
}
