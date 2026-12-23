import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCommitPolls, takeSnapshot } from '../domain/snapshots';
import { type Env, makeEnv } from '../test-support/env';
import { runRestoreLast } from './snapshots';

setCommitPolls(0);

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

describe('"Restore last snapshot" confirmation', () => {
  it('a confirmation older than a minute asks again instead of restoring', async () => {
    let clock = 9_000_000;
    const deps = { api: e.api, db: e.db, locks: e.locks, now: () => clock, isPrivate: () => false };
    const tab = e.api.fake.addTab({ url: 'https://gone.test/', active: false });
    e.api.fake.addTab({ url: 'https://keep.test/', active: true });
    await takeSnapshot(deps, 'manual');
    await e.api.tabs.remove(tab.id);

    const ask = await runRestoreLast(deps, undefined);
    expect(ask.status).toBe('confirm');
    const token = (ask as { token: string }).token;

    clock += 61_000;
    const stale = await runRestoreLast(deps, token);
    expect(stale.status).toBe('confirm');
    expect(
      (await e.api.tabs.query({})).some((t) => (t.url || t.pendingUrl) === 'https://gone.test/')
    ).toBe(false);

    const fresh = (await runRestoreLast(deps, undefined)) as { token: string };
    clock += 30_000;
    expect((await runRestoreLast(deps, fresh.token)).status).toBe('restored');
  });
});
