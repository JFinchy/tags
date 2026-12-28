import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { PRIVATE_STORES } from '../sites/private-stores';
import { stashTabs } from '../stash';
import { followUpHeld } from '../stash/held';
import { CLOSE_WAIT } from '../stash/remove';
import { resetData } from './reset';

let e: Env;
beforeEach(() => {
  e = makeEnv();
});
afterEach(() => e.close());
const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now });

const TABS = 'About tabs, groups or windows that are open right now; a reset closes none.';
const FOLDER = 'Which bookmark folder is ours: the folder and its bookmarks stay.';
const RULES = 'Site rules stay, private sites among them.';
const LIVE = 'What this browser is doing right now: times, ids or switches, no page.';

/** Everything a Reset leaves, each with its reason. A new key is cleared, or gets a line here. */
const KEPT: Record<string, string> = {
  'meta:tagged.meaning.generation': 'Goes up so a late answer cannot write into empty tables.',
  'meta:taggedFolderId': FOLDER,
  'meta:shelfFolderId': FOLDER,
  'meta:shelfGroupsNoticeDismissed': 'The notice is about an old version; it was read.',
  'meta:snoozeBackWhy': 'Beside the badge: which of those snoozes, by id.',
  'meta:snoozeBackBadge': 'Snoozed pages stay, and so does their badge.',
  'local:closeAsked:': 'Closing that tab again would throw away unsaved work.',
  'session:closeAsked:': 'Closing that tab again would throw away unsaved work.',
  'local:tagged.mru.local': TABS,
  'session:tagged.mru.session': TABS,
  'local:tagged.shelf.seen': TABS,
  'session:tagged.shelf.firstSeen': TABS,
  'local:tagged.memory.claims': 'Tabs Tagged still has to let Chrome unload again.',
  'session:tagged.memory.kept': 'Tabs Tagged still has to let Chrome unload again.',
  'local:tagged.sites.mirror': RULES,
  'local:tagged.sites.localOnly': RULES,
  'sync:site:': RULES,
  'local:tagged.calm.lightened': 'Pages still to be put back as they were.',
  'local:tagged.calm.paused': 'Extensions still to be turned on again.',
  'session:tagged.been.restored': LIVE,
  'session:tagged.calm.active': LIVE,
  'session:tagged.dup.opening': LIVE,
  'session:tagged.dup.of': TABS,
  'session:tagged.dup.sessionSeen': LIVE,
  'session:tagged.noTwins': LIVE,
  'session:tagged.route.started': LIVE,
  'session:tagged.setup.pressed': LIVE,
  'session:tagged.popoverCap.v1.': LIVE,
  'session:taggedSessionId': LIVE,
  'session:tagged.popupTagAt': LIVE,
  'session:tagged.crash.session': LIVE,
  'local:ui.moved': 'Said once to a person who knew the old interface, never again.',
  'session:tagged.lastGroup': TABS,
  'session:tagged.groups.collapsed': TABS,
  'session:taggedWorkspaceRelinked': LIVE,
  'session:tagged.perf.primed': LIVE,
  'session:tagged.perf.steps': LIVE,
  'session:tagged.perf.cpu': LIVE,
  'session:tagged.tabs.activity': TABS,
  'session:tagged.flagged': TABS,
  'session:tagged.lowpower.state': LIVE,
  'session:tagged.lowpower.battery': LIVE,
  'session:tagged.lowpower.muted': 'Tabs Tagged muted and still has to unmute.',
  'session:tagged.offscreen.reasons': LIVE,
  // Without it, tabs in the minimized window would not go back.
  'session:tagged.putAside': TABS,
  'session:tagged.putBack': TABS,
  'session:tagged:small-windows': 'Ids of windows that are open to look at a page.',
  'session:tagged.e2e.toolbarPopupReply': 'Only in the test build.',
};

/** A store as its area and one key in it. */
function keyOf(id: string): ['meta' | 'local' | 'session' | 'sync', string] {
  const at = id.indexOf(':');
  const key = id.slice(at + 1);
  return [id.slice(0, at) as 'meta', /[:|.]$/.test(key) ? `${key}probe` : key];
}

it('leaves no stored key behind, except those with a reason', async () => {
  const ids = Object.keys(PRIVATE_STORES).filter((id) => !id.startsWith('db:'));
  for (const [area, key] of ids.map(keyOf)) {
    if (area === 'meta') await e.db.meta.put({ key, value: 'probe' });
    else await e.api.storage[area].set({ [key]: 'probe' });
  }
  expect((await resetData(deps())).status).toBe('reset');
  const left: string[] = [];
  for (const id of ids) {
    const [area, key] = keyOf(id);
    const found =
      area === 'meta' ? await e.db.meta.get(key) : (await e.api.storage[area].get(key))[key];
    if (found !== undefined) left.push(id);
  }
  expect(left.sort()).toEqual(Object.keys(KEPT).sort());
});

describe('a page still asking "Leave site?"', () => {
  const wait = CLOSE_WAIT.ms;
  beforeEach(() => {
    CLOSE_WAIT.ms = 20;
  });
  afterEach(() => {
    CLOSE_WAIT.ms = wait;
  });

  it('does not bring its tags back when it closes after the reset', async () => {
    const tab = e.api.fake.addTab({ url: 'https://a.example/draft', title: 'Draft' });
    e.api.fake.askBeforeClose(tab.id);
    await stashTabs(e.api, e.db, [tab], {
      now: e.now,
      locks: e.locks,
      defaultTagsFor: async () => ['secret-plan'],
    });
    expect((await e.db.pendingClose.toArray())[0]?.heldTags).toEqual(['secret-plan']);
    expect((await resetData(deps())).status).toBe('reset');
    expect(await e.db.pendingClose.count()).toBe(0);

    e.api.fake.answerClose(tab.id, 'leave');
    await followUpHeld(deps(), tab.id);
    expect(await e.db.tags.count()).toBe(0);
    // The page itself is safe: its bookmark was written before the close.
    const saved = await e.api.bookmarks.search({ url: 'https://a.example/draft' });
    expect(saved).toHaveLength(1);
  });

  it('a snoozed one keeps its row, without the tags', async () => {
    await e.db.pendingClose.put({
      key: 's|1',
      sessionId: 's',
      tabId: 1,
      normalisedUrl: 'u',
      url: 'https://j.test/',
      title: 'J',
      reason: 'snooze',
      status: 'bookmarked',
      bookmarkId: '9',
      removing: true,
      heldTags: ['x'],
      groupStashId: 'g',
      createdAt: 1,
      updatedAt: 1,
    });
    expect((await resetData(deps())).status).toBe('reset');
    const [row] = await e.db.pendingClose.toArray();
    expect(row).toMatchObject({ reason: 'snooze', removing: true });
    expect(row?.heldTags ?? row?.groupStashId).toBeUndefined();
  });
});
