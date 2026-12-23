import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMruTracker, type MruTracker } from '../domain/mru';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { noSites } from '../test-support/no-sites';
import { observeMruReady } from './startup';

describe('background MRU startup', () => {
  let mru: MruTracker | undefined;
  afterEach(() => {
    mru?.stop();
    mru = undefined;
    vi.restoreAllMocks();
  });

  it('observes an initial session-storage failure and still tracks later events', async () => {
    const api = createFakeChromeApi({ now: () => 1 });
    const failure = new Error('session storage unavailable');
    api.fake.failNext('storage.session.get', failure);
    const noise = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    mru = createMruTracker(api, { sites: noSites, now: () => 1 });
    observeMruReady(mru);
    await expect(mru.ready).rejects.toBe(failure);
    expect(noise).toHaveBeenCalledWith('[tagged] MRU load failed', failure);

    const tab = api.fake.addTab({ url: 'https://example.com/later', active: false });
    await api.tabs.update(tab.id, { active: true });
    await expect(mru.order()).resolves.toContain(tab.id);
  });
});
