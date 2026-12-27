import { browser } from 'wxt/browser';
import type { ChangeArea, LiveChangeSignal } from '../../background/live-signal';

/**
 * Calls `listener` when something Tagged shows has changed elsewhere: the worker's `tagged:changed`
 * signal, and coming back to this window (a signal sent while the page slept is lost).
 */
export function onLiveChange(areas: readonly ChangeArea[], listener: () => void): () => void {
  const onMessage = (message: unknown) => {
    const signal = message as Partial<LiveChangeSignal> | null;
    if (signal?.type === 'tagged:changed' && signal.areas?.some((a) => areas.includes(a))) {
      listener();
    }
  };
  const events = browser?.runtime?.onMessage;
  events?.addListener(onMessage as never);
  window.addEventListener('focus', listener);
  return () => {
    events?.removeListener(onMessage as never);
    window.removeEventListener('focus', listener);
  };
}
