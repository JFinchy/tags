import { type RefObject, useEffect, useRef } from 'react';

/**
 * In the page, another element can be drawn over the palette while clicks pass through it
 * (`pointer-events: none`), so the person clicks what they see and hits what they do not.
 * IntersectionObserver v2 says whether the target is really painted unobstructed; a pointer click
 * is acted on only then. Keyboard activation (`detail` 0) is never held back.
 */
export function useClickGuard(
  active: boolean,
  target: RefObject<Element | null>,
  onBlocked: () => void
): void {
  const callback = useRef(onBlocked);
  callback.current = onBlocked;
  useEffect(() => {
    const element = target.current;
    const supported =
      typeof IntersectionObserverEntry !== 'undefined' &&
      'isVisible' in IntersectionObserverEntry.prototype;
    if (!active || !element || !supported) return;
    let visible = false;
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1) as
          | (IntersectionObserverEntry & { isVisible?: boolean })
          | undefined;
        if (last) visible = last.isVisible === true;
      },
      { threshold: [0, 1], trackVisibility: true, delay: 100 } as IntersectionObserverInit
    );
    observer.observe(element);
    const guard = (event: Event) => {
      if ((event as MouseEvent).detail === 0 || visible) return;
      event.preventDefault();
      event.stopPropagation();
      callback.current();
    };
    window.addEventListener('click', guard, true);
    window.addEventListener('auxclick', guard, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('click', guard, true);
      window.removeEventListener('auxclick', guard, true);
    };
  }, [active, target]);
}
