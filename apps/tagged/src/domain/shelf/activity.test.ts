import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { purgePrivateActivity, SEEN_LOCAL_KEY, saveActivity } from './activity';

describe('saving and purging the activity ledger', () => {
  it('a save already under way cannot write back what a purge removes', async () => {
    const api = createFakeChromeApi();
    const tab = api.fake.addTab({ url: 'https://secret.example/inbox', active: false });
    let isPrivate = false;

    // Hold the save after it has judged privacy and before it writes the URL.
    const set = api.storage.session.set.bind(api.storage.session);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached!: () => void;
    const writing = new Promise<void>((resolve) => {
      reached = resolve;
    });
    api.storage.session.set = async (items) => {
      reached();
      await held;
      await set(items);
    };

    const save = saveActivity(api, 's', [tab], new Map([[tab.id, 5]]), () => isPrivate);
    await writing;
    isPrivate = true; // the site rule arrives
    const purge = purgePrivateActivity(api, () => isPrivate);
    // Give an unlocked purge every chance to run first.
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await Promise.all([save, purge]);

    const stored = await api.storage.local.get(SEEN_LOCAL_KEY);
    expect(JSON.stringify(stored)).not.toContain('secret.example');
  });
});
