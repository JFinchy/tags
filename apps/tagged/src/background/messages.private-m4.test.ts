import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beat } from '../domain/context/crash';
import { LAST_GROUP_KEY, readTagOffers, registerGroupWatch } from '../domain/context/group-watch';
import { answerOffer, listLearned, recordCorrection } from '../domain/context/learned';
import { LINKS_KEY } from '../domain/workspaces/links';
import { PRIVATE_WINDOW_MESSAGE, type Tab } from '../platform/chrome-api';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

/** M3-3's private-window rule (§7.16), over everything M4-3a and M4-3b added. */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };
const fullTab = {
  id: ID,
  url: `${ORIGIN}/tagged.html`,
  frameId: 0,
  tab: { id: 999, url: `${ORIGIN}/tagged.html` },
};
const HIDDEN = 'https://hidden.test/diary';
const BOTH = 'https://both.test/page';

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
let asked: string[];
let normal: Tab;
let secret: Tab;

beforeEach(async () => {
  e = makeShelfEnv();
  await e.sites.ready();
  asked = [];
  const note = async (url: string) => {
    asked.push(url);
    return { tags: ['x'], available: true };
  };
  const ai = { suggestTags: note, summary: note, summarise: note, chain: async () => [] };
  router = createMessageRouter(
    {
      api: e.api,
      db: e.db,
      mru: e.mru,
      locks: e.locks,
      now: e.deps.now,
      sites: e.sites,
      ai: ai as never,
    },
    { extensionId: ID, origin: ORIGIN }
  );
  normal = e.api.fake.addTab({ url: BOTH, active: true, title: 'Public' });
  const w = e.api.fake.addWindow({ focused: false });
  secret = e.api.fake.addTab({ url: HIDDEN, windowId: w.id, active: true, title: 'Diary' });
  e.api.fake.addTab({ url: BOTH, windowId: w.id });
  for (const t of await e.api.tabs.query({ windowId: w.id })) e.api.fake.setIncognito(t.id, true);
});
afterEach(() => e.close());

const inPrivate = () => e.api.windows.update(secret.windowId, { focused: true });
const value = async (op: string, args: unknown, sender: unknown = popup) => {
  const r = (await router.handle(
    { type: MESSAGE_TYPE, op, args },
    sender as never
  )) as MessageResponse;
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value as never as Record<string, any>;
};

describe('models are told nothing from a private window', () => {
  it.each([
    ['ai.suggestTags', { url: BOTH, title: 'x', kind: 'model' }],
    ['ai.summary', { url: BOTH }],
    ['ai.summarise', { url: BOTH }],
  ])('%s from the popup of a private window', async (op, args) => {
    await value(op, args);
    expect(asked).toEqual([BOTH]);
    await inPrivate();
    await value(op, args);
    expect(asked).toEqual([BOTH]);
  });
});

describe('Tidy', () => {
  it('neither lists a private tab nor acts on one named by id', async () => {
    e.api.fake.addTab({ url: 'https://both.test/other', title: 'Other' });
    const plan = await value('tidy.plan', {}, fullTab);
    expect(plan.status).toBe('ok');
    expect(JSON.stringify(plan)).not.toContain('hidden.test');
    const forged = [{ name: 'Mine', tabs: [{ tabId: secret.id, url: HIDDEN }] }];
    for (const mode of ['group', 'stash']) {
      await value('tidy.apply', { windowId: secret.windowId, mode, groups: forged }, fullTab);
      await value('tidy.apply', { windowId: normal.windowId, mode, groups: forged }, fullTab);
    }
    const after = await e.api.tabs.query({ includePrivate: true });
    expect(after.find((t) => t.id === secret.id)?.groupId).toBe(-1);
    expect(await e.db.pages.get(HIDDEN)).toBeUndefined();
    expect(await e.db.stashedGroups.count()).toBe(0);
  });
});

describe('lineage, learned rules, tag on drag and crash counts', () => {
  it.each(['stash-tree', 'group-tree'])('%s is refused in a private window', async (id) => {
    await inPrivate();
    expect((await value('commands.run', { id })).summary).toBe(PRIVATE_WINDOW_MESSAGE);
  });

  it('learns no tag correction in a private window, or about a page only open there', async () => {
    await value('learned.tagCorrection', { url: HIDDEN, removed: 'a' });
    await inPrivate();
    await value('learned.tagCorrection', { url: BOTH, removed: 'a' });
    expect(await e.db.learned.count()).toBe(0);
  });

  it('keeps no group, offer or rule for a private tab that is moved', async () => {
    await e.db.workspaces.put({
      id: 'w',
      name: 'W',
      key: 'w',
      include: ['x'],
      exclude: [],
    } as never);
    const watch = registerGroupWatch({
      api: e.api,
      db: e.db,
      sites: e.sites,
      now: e.deps.now,
      isOwnMove: () => false,
    });
    const from = e.api.fake.addGroup(secret.id, { title: 'Diary group' });
    const late = e.api.fake.addTab({ url: HIDDEN, windowId: secret.windowId });
    e.api.fake.setIncognito(late.id, true);
    const to = e.api.fake.addGroup(late.id, { title: 'Other secret' });
    await e.api.storage.session.set({ [LINKS_KEY]: { [to.id]: 'w' } });
    await e.api.tabs.group({ tabIds: secret.id, groupId: to.id });
    await watch.idle();
    const stored = JSON.stringify(await e.api.storage.session.get(LAST_GROUP_KEY));
    expect(stored).not.toContain('Diary group');
    expect(stored).not.toContain('Other secret');
    expect(from.id).not.toBe(to.id);
    expect(await readTagOffers(e.api)).toEqual([]);
    expect(await e.db.learned.count()).toBe(0);
  });

  it('counts no private tab for the crash check', async () => {
    const state = await beat({ ...e.deps });
    expect(state.count).toBe(1);
  });
});

describe('Tidy and learned group rules', () => {
  const PAGES = ['https://docs.example/a', 'https://docs.example/b'];
  const offer = async () => {
    for (const [i, url] of PAGES.entries()) {
      await recordCorrection(e.db, { kind: 'group', url, value: 'Reading' }, i * 10_000);
    }
    return (await listLearned(e.db))[0]?.id as string;
  };
  const names = async () => {
    const plan = await value('tidy.plan', {}, fullTab);
    return ((plan.groups ?? []) as Array<{ name: string }>).map((g) => g.name);
  };
  beforeEach(() => {
    for (const url of PAGES) e.api.fake.addTab({ url, title: url });
  });

  it('names the group after an accepted rule', async () => {
    await answerOffer(e.db, await offer(), true, 1);
    expect(await names()).toContain('Reading');
  });

  it('ignores a rule still waiting for a yes', async () => {
    await offer();
    expect(await names()).not.toContain('Reading');
  });

  it('gives a private site nothing, rule or not', async () => {
    await answerOffer(e.db, await offer(), true, 1);
    await e.sites.create({ pattern: 'docs.example', private: true });
    expect(await names()).not.toContain('Reading');
  });
});
