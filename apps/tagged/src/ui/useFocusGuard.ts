import { useEffect, useRef } from 'react';

/** Focus lost this soon after opening was not the user's doing. */
export const EARLY_FOCUS_LOSS_MS = 1_500;
/** By now the frame has been given focus; if it has none, something else took it first. */
const SETTLE_MS = 600;

/**
 * Calls `onLost` once, when this window no longer has the keyboard. Focus moving between the
 * palette's own controls fires no window blur, and `hasFocus` stays true.
 */
export function useFocusGuard(active: boolean, onLost: (early: boolean) => void): void {
  const callback = useRef(onLost);
  callback.current = onLost;
  useEffect(() => {
    if (!active) return;
    const opened = Date.now();
    let lost = false;
    const check = () => {
      if (lost || document.hasFocus()) return;
      lost = true;
      callback.current(Date.now() - opened < EARLY_FOCUS_LOSS_MS);
    };
    // Checked a tick later: a blur that comes straight back is not a loss.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      pending = setTimeout(check, 0);
    };
    window.addEventListener('blur', onBlur);
    const settle = setTimeout(check, SETTLE_MS);
    return () => {
      window.removeEventListener('blur', onBlur);
      clearTimeout(settle);
      clearTimeout(pending);
    };
  }, [active]);
}
