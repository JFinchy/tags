import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import {
  handleGroupUpdated,
  LINKS_KEY,
  RELINKED_KEY,
  readLinks,
  setLink,
  syncLinks,
} from './links';

/** A thread's group (`>open`) links like a workspace's (§7.17). */

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now });
const group = async (title: string) => {
  const tab = e.api.fake.addTab({ url: `https://a.test/${Math.random()}`, active: false });
  const id = await e.api.tabs.group({ tabIds: [tab.id] });
  return e.api.tabGroups.update(id, { title, color: 'blue' });
};
/** Group ids and session storage die with the browser session. */
const restart = () => e.api.storage.session.remove([LINKS_KEY, RELINKED_KEY]);

describe('thread links', () => {
  it('are found again after a restart, including on the second try', async () => {
    const g = await group('tags#1');
    await setLink(e.api, g, 'thread:a/tags#1');
    await restart();
    await e.api.tabGroups.update(g.id, { title: '' });
    await syncLinks(deps());
    await e.api.tabGroups.update(g.id, { title: 'tags#1' });
    // The alarm's relink, a while after browser start.
    await e.api.storage.session.remove(RELINKED_KEY);
    await syncLinks(deps());
    expect((await readLinks(e.api))[g.id]).toBe('thread:a/tags#1');
  });

  it('follow a rename and recolour made in Chrome', async () => {
    const g = await group('tags#1');
    await setLink(e.api, g, 'thread:a/tags#1');
    const renamed = await e.api.tabGroups.update(g.id, { title: 'mine', color: 'red' });
    await handleGroupUpdated(deps(), renamed);
    expect((await readLinks(e.api))[g.id]).toBe('thread:a/tags#1');
    await restart();
    await syncLinks(deps());
    expect((await readLinks(e.api))[g.id]).toBe('thread:a/tags#1');
  });

  it('are not guessed when two threads look alike', async () => {
    const a = await group('tags#1');
    const b = await group('tags#1');
    await setLink(e.api, a, 'thread:a/tags#1');
    await setLink(e.api, b, 'thread:b/tags#1');
    await e.api.tabs.ungroup((await e.api.tabs.query({ groupId: b.id })).map((t) => t.id));
    await restart();
    await syncLinks(deps());
    expect(await readLinks(e.api)).toEqual({});
  });
});
