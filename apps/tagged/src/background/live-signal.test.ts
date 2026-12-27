import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeEnv } from '../test-support/env';
import { LIVE_CHANGE_MESSAGE, type LiveChangeSignal, registerLiveSignal } from './live-signal';

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  vi.useRealTimers();
  for (const env of envs.splice(0)) env.close();
});

describe('registerLiveSignal (tags-qgz7)', () => {
  it('coalesces rapid bursts into at most a few signals per second and stops on dispose', async () => {
    vi.useFakeTimers();
    const env = makeEnv();
    envs.push(env);
    const received: LiveChangeSignal[] = [];
    const handle = registerLiveSignal({
      api: env.api,
      broadcast: (signal) => received.push(signal),
      intervalMs: 250,
      now: () => Date.now(),
    });

    for (let i = 0; i < 50; i += 1) {
      env.api.fake.addTab({ url: `https://example.com/${i}` });
    }
    await env.api.bookmarks.create({ title: 'BM', url: 'https://example.com/bm' });

    // Leading edge fires immediately once; remaining burst waits for trailing edge.
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ type: LIVE_CHANGE_MESSAGE, rev: 1, areas: ['tabs'] });

    vi.advanceTimersByTime(250);
    expect(received).toHaveLength(2);
    expect(received[1]?.rev).toBe(2);
    expect(received[1]?.areas).toEqual(expect.arrayContaining(['tabs', 'saved']));

    // Site rule change emits 'sites'.
    await env.api.storage.sync.set({ 'site:r1': { id: 'r1', pattern: 'bank.example' } });
    vi.advanceTimersByTime(250);
    expect(received.at(-1)?.areas).toContain('sites');

    // Dispose stops further notifications.
    const countBeforeDispose = received.length;
    handle.dispose();
    env.api.fake.addTab({ url: 'https://after-dispose.example' });
    vi.advanceTimersByTime(1_000);
    expect(received).toHaveLength(countBeforeDispose);
  });
});
