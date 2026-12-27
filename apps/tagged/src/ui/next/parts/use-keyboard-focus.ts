import { type RefObject, useEffect } from 'react';

const NAV_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Escape',
  'Enter',
  ' ',
]);

/**
 * Sets `data-keys="1"` on the container while the user is moving by keyboard and removes it on
 * pointer interaction, so focus rings appear strictly for keyboard navigation (`tags-bknm`).
 */
export function useKeyboardFocusRing(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const doc = el.ownerDocument;
    const onKeyDown = (e: KeyboardEvent) => {
      if (NAV_KEYS.has(e.key)) el.dataset.keys = '1';
    };
    const onPointerDown = () => {
      delete el.dataset.keys;
    };
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      doc.removeEventListener('keydown', onKeyDown, true);
      doc.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [ref]);
}
