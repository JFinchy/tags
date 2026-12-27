import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv, tabExists } from '../../test-support/env';
import { bulkClose } from '../bulk/close';
import { stashGroup } from './group';
import { CLOSE_WAIT, forgetCloseNotes, removeTab } from './remove';
import { replayJournal } from './replay';
import { type StashOptions, stashTabs, stashWindow } from './stash';

/** A second `tabs.remove` while "Leave site?" is up closes the tab. Tagged must never make one. */

let env: Env;
let options: StashOptions;
const wait = CLOSE_WAIT.ms;

beforeEach(() => {
  CLOSE_WAIT.ms = 20;
  env = makeEnv();
  options = { now: env.now, locks: env.locks };
});
afterEach(() => {
  CLOSE_WAIT.ms = wait;
  env.close();
});

const open = (path: string) =>
  env.api.fake.addTab({ url: `https://a.example/${path}`, title: path });
const asks = (path: string) => {
  const tab = open(path);
  env.api.fake.askBeforeClose(tab.id);
  return tab;
};
const removesOf = (id: number) =>
  env.api.fake.log.filter(
    (e) => e.op === 'tabs.remove' && (e.detail as { ids: number[] }).ids.includes(id)
  ).length;
const bulk = (host: { id: number }) =>
  env.api.tabs
    .get(host.id)
    .then((tab) =>
      bulkClose(
        { api: env.api, db: env.db, ...options, isPrivate: () => false, ready: async () => {} },
        { action: 'close-others', host: tab, protectedIds: new Set() }
      )
    );

/** Every way to ask for a close; each must leave a tab that already asked alone. */
const callers: Array<[string, (stuckId: number, host: { id: number }) => Promise<unknown>]> = [
  ['removeTab', (id) => removeTab(env.api, id)],
  ['stash', async (id) => stashTabs(env.api, env.db, [await env.api.tabs.get(id)], options)],
  [
    'stash window',
    async (id) =>
      stashWindow(env.api, env.db, (await env.api.tabs.get(id)).windowId, {
        now: env.now,
        locks: env.locks,
      }),
  ],
  [
    'stash group',
    async (id) =>
      stashGroup(env.api, env.db, await env.api.tabs.group({ tabIds: [id] }), {
        now: env.now,
        locks: env.locks,
      }),
  ],
  ['bulk close', (_id, host) => bulk(host)],
];

describe('a tab that has asked is never removed again', () => {
  it('the fake closes on a second remove, as Chrome does', async () => {
    const stuck = asks('stuck');
    const first = env.api.tabs.remove(stuck.id);
    await env.api.tabs.remove(stuck.id);
    await first;
    expect(await tabExists(env.api, stuck.id)).toBe(false);
  });

  for (const [firstName, first] of callers) {
    for (const [secondName, second] of callers) {
      it(`${firstName}, then ${secondName}`, async () => {
        // Pinned, so that stashing the window leaves it.
        const host = env.api.fake.addTab({ url: 'https://a.example/host', pinned: true });
        const stuck = asks('stuck');
        await first(stuck.id, host);
        expect(removesOf(stuck.id)).toBe(1);
        await second(stuck.id, host);
        expect(removesOf(stuck.id)).toBe(1);
        expect(await tabExists(env.api, stuck.id)).toBe(true);
      });
    }
  }

  it('after Cancel: still no second remove, the answer is "asking" at once', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    env.api.fake.answerClose(stuck.id, 'cancel');
    CLOSE_WAIT.ms = 60_000;
    expect(await removeTab(env.api, stuck.id)).toBe('asking');
    expect(removesOf(stuck.id)).toBe(1);
  });

  it('two callers at the same moment, with no lock between them, make one remove', async () => {
    CLOSE_WAIT.ms = 60_000;
    const stuck = asks('stuck');
    const one = removeTab(env.api, stuck.id);
    const two = removeTab(env.api, stuck.id);
    expect(await two).toBe('asking');
    expect(removesOf(stuck.id)).toBe(1);
    expect(await tabExists(env.api, stuck.id)).toBe(true);
    env.api.fake.answerClose(stuck.id, 'leave');
    expect(await one).toBe('closed');
  });

  it('the note is there before the call, so a worker killed during the wait leaves it', async () => {
    const stuck = asks('stuck');
    let noted: unknown;
    env.api.fake.beforeCall('tabs.remove', async () => {
      noted = (await env.api.storage.local.get(`closeAsked:${stuck.id}`))[`closeAsked:${stuck.id}`];
    });
    await removeTab(env.api, stuck.id);
    expect(noted).toBe(true);
  });

  it('a note that cannot be written means no close', async () => {
    const tab = open('x');
    env.api.fake.failNext('storage.local.set', 'quota');
    await expect(removeTab(env.api, tab.id)).rejects.toThrow('quota');
    expect(removesOf(tab.id)).toBe(0);
    expect(await tabExists(env.api, tab.id)).toBe(true);
  });

  it('a note that cannot be read means no close', async () => {
    const tab = open('x');
    env.api.fake.failNext('storage.local.get', 'gone');
    await expect(removeTab(env.api, tab.id)).rejects.toThrow('gone');
    expect(removesOf(tab.id)).toBe(0);
  });

  it('a refused remove clears the note, so the tab can be closed next time', async () => {
    const tab = open('x');
    env.api.fake.failNext('tabs.remove', 'Tabs cannot be edited right now');
    await expect(removeTab(env.api, tab.id)).rejects.toThrow('cannot be edited');
    expect(await removeTab(env.api, tab.id)).toBe('closed');
  });

  it('a tab that moved to another page is closed normally again', async () => {
    const stuck = asks('stuck');
    await removeTab(env.api, stuck.id);
    env.api.fake.answerClose(stuck.id, 'cancel');
    await env.api.tabs.update(stuck.id, { url: 'https://a.example/next' });
    env.api.fake.completeLoad(stuck.id);
    CLOSE_WAIT.ms = 60_000;
    const again = removeTab(env.api, stuck.id);
    await new Promise((r) => setTimeout(r, 10));
    expect(removesOf(stuck.id)).toBe(2);
    env.api.fake.answerClose(stuck.id, 'leave');
    expect(await again).toBe('closed');
  });

  it('a reload of the same address cannot be told from the same page, so it stays', async () => {
    const stuck = asks('stuck');
    await removeTab(env.api, stuck.id);
    env.api.fake.answerClose(stuck.id, 'cancel');
    await env.api.tabs.update(stuck.id, { url: stuck.url as string });
    env.api.fake.completeLoad(stuck.id);
    expect(await removeTab(env.api, stuck.id)).toBe('asking');
    expect(removesOf(stuck.id)).toBe(1);
  });

  it('after the extension reloads there is still no second remove, and unsaved work stays', async () => {
    const stuck = asks('stuck');
    await removeTab(env.api, stuck.id);
    // What a reload or an update of the extension does.
    await env.api.storage.session.remove(Object.keys(await env.api.storage.session.get()));
    expect(await removeTab(env.api, stuck.id)).toBe('asking');
    expect(removesOf(stuck.id)).toBe(1);
    expect(await tabExists(env.api, stuck.id)).toBe(true);
  });

  it('a browser start forgets the notes and nothing else', async () => {
    const stuck = asks('stuck');
    await removeTab(env.api, stuck.id);
    await env.api.storage.local.set({ 'tagged.crash': 1 });
    await forgetCloseNotes(env.api);
    expect(await env.api.storage.local.get()).toMatchObject({ 'tagged.crash': 1 });
    expect(await env.api.storage.local.get(`closeAsked:${stuck.id}`)).toEqual({});
  });

  it('nothing made from the address reaches the disk, for any site', async () => {
    const pages = [asks('one'), asks('two')];
    for (const tab of pages) await removeTab(env.api, tab.id);
    const disk = await env.api.storage.local.get();
    expect(pages.map((t) => disk[`closeAsked:${t.id}`])).toEqual([true, true]);
  });

  it('after a reload of the extension, a tab that asked is left alone on any page', async () => {
    const stuck = asks('stuck');
    await removeTab(env.api, stuck.id);
    await env.api.storage.session.remove(Object.keys(await env.api.storage.session.get()));
    env.api.fake.pushStateUrl(stuck.id, 'https://a.example/next');
    expect(await removeTab(env.api, stuck.id)).toBe('asking');
    expect(removesOf(stuck.id)).toBe(1);
  });

  it('a browser start lets the tab be closed again', async () => {
    const stuck = asks('stuck');
    await removeTab(env.api, stuck.id);
    env.api.fake.answerClose(stuck.id, 'cancel');
    await forgetCloseNotes(env.api);
    await removeTab(env.api, stuck.id);
    expect(removesOf(stuck.id)).toBe(2);
  });

  it('a normal close leaves nothing behind', async () => {
    const tab = open('x');
    expect(await removeTab(env.api, tab.id)).toBe('closed');
    const key = `closeAsked:${tab.id}`;
    expect(await env.api.storage.local.get(key)).toEqual({});
    expect(await env.api.storage.session.get(key)).toEqual({});
  });

  it('a private window leaves no note on the disk', async () => {
    const stuck = asks('stuck');
    env.api.fake.setIncognito(stuck.id, true);
    await removeTab(env.api, stuck.id);
    expect(await env.api.storage.local.get(`closeAsked:${stuck.id}`)).toEqual({});
    expect(await removeTab(env.api, stuck.id)).toBe('asking');
    expect(removesOf(stuck.id)).toBe(1);
  });

  it('a late end of an old call does not clear the note of a newer one', async () => {
    const tab = open('x');
    const ends: Array<() => void> = [];
    const api = {
      ...env.api,
      tabs: {
        ...env.api.tabs,
        get: (id: number) => env.api.tabs.get(id),
        remove: () => new Promise<void>((_, reject) => ends.push(() => reject(new Error('late')))),
      },
    } as Env['api'];
    await removeTab(api, tab.id);
    env.api.fake.pushStateUrl(tab.id, 'https://a.example/next');
    await removeTab(api, tab.id);
    ends[0]?.();
    await new Promise((r) => setTimeout(r, 10));
    const stuck = tab;
    const note = await env.api.storage.local.get(`closeAsked:${stuck.id}`);
    expect(Object.keys(note)).toHaveLength(1);
  });

  it('a tab that moved between the note and the call is left open', async () => {
    const tab = open('x');
    env.api.fake.beforeCall('storage.local.set', () => {
      env.api.fake.pushStateUrl(tab.id, 'https://a.example/y');
    });
    expect(await removeTab(env.api, tab.id)).toBe('changed');
    expect(removesOf(tab.id)).toBe(0);
  });

  it('replay does not remove a tab that asked, even with its row unmarked', async () => {
    const stuck = asks('stuck');
    await stashTabs(env.api, env.db, [stuck], options);
    await env.api.tabs.update(open('front').id, { active: true });
    const [row] = await env.db.pendingClose.toArray();
    await env.db.pendingClose.update(row?.key as string, { removing: false });
    await replayJournal(env.api, env.db, options);
    expect(removesOf(stuck.id)).toBe(1);
  });
});

/** `tabs.remove` belongs to `remove.ts`. The rest close only a tab Tagged has just opened. */
const DIRECT_REMOVES: Record<string, number> = {
  'domain/stash/remove.ts': 1,
  // The blank tab of a window made for moving a site into.
  'domain/bulk/move.ts': 1,
  // The rollback of a group restore: the tabs it has just created.
  'domain/stash/group.ts': 1,
  // The second pane, when the split could not be made.
  'domain/dev/compare.ts': 1,
  // The adapter itself: `tabs.remove` and `windows.remove`.
  'platform/chrome-api.real.ts': 2,
};
/** Test code: it closes tabs on purpose. */
const NOT_SHIPPED = /\.test\.tsx?$|^test-support\/|^testing\/|chrome-api\.(contract|fake)\.ts$/;
/** Any spelling of removing a tab, or of taking `remove` off `tabs` to call it elsewhere. */
const DIRECT =
  /tabs\s*\??\.\s*remove\b|tabs\s*(\?\.)?\s*\[\s*['"`]remove|\{[^{}]*\bremove\b[^{}]*\}\s*=\s*[\w.]*\btabs\b|windows\s*\??\.\s*remove\b/g;

describe('nothing else removes tabs', () => {
  const src = join(__dirname, '../..');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((f) => relative(src, join(src, f)))
    .filter((f) => /\.tsx?$/.test(f) && !NOT_SHIPPED.test(f));

  it('the pattern sees each spelling', () => {
    for (const code of [
      'api.tabs.remove(1)',
      'api.tabs\n  .remove(1)',
      'chrome.tabs?.remove(1)',
      "api.tabs['remove'](1)",
      'const { remove } = api.tabs;',
      'api.windows.remove(1)',
    ]) {
      expect(code.match(DIRECT), code).not.toBeNull();
    }
  });

  it('only the listed files call it, as often as listed', () => {
    const found: Record<string, number> = {};
    for (const file of files) {
      const code = readFileSync(join(src, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      const n = code.match(DIRECT)?.length ?? 0;
      if (n > 0) found[file] = n;
    }
    expect(found).toEqual(DIRECT_REMOVES);
  });
});
