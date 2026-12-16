import type { MruTracker } from '../domain/mru';

/** Observes the initial load immediately so a storage failure cannot become an unhandled rejection. */
export function observeMruReady(mru: Pick<MruTracker, 'ready'>): void {
  void mru.ready.catch((e) => console.error('[tagged] MRU load failed', e));
}
