import { afterEach, describe, expect, it } from 'vitest';
import { createMessageRouter, MESSAGE_TYPE, type MessageOp } from '../../background/messages';
import { mintPopoverUrl } from '../../background/popover';
import { makeEnv } from '../../test-support/env';
import { UI_NEXT_KEY } from '../settings/ui-next';

const ID = 'test-ext-id';
const ORIGIN = `chrome-extension://${ID}`;
const POLICY = { extensionId: ID, origin: ORIGIN };
const PRIV_HOST = 'bank-secret.example';
const PRIV_URL = `https://${PRIV_HOST}/account`;
const INCOG_HOST = 'incognito-only.example';
const INCOG_URL = `https://${INCOG_HOST}/private`;
const PUB_URL = 'https://public-news.example/story';

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});

const PAGE_RETURNING_OPS: ReadonlyArray<{ op: MessageOp; args: Record<string, unknown> }> = [
  { op: 'tabs.list', args: { filter: 'all', sort: 'order' } },
  { op: 'palette.query', args: { input: '' } },
  { op: 'meaning.query', args: { input: 'account' } },
  { op: 'reading.list', args: {} },
  { op: 'snooze.list', args: {} },
  { op: 'history.list', args: {} },
  { op: 'workspaces.list', args: {} },
  { op: 'workspaces.preview', args: { include: ['finance'], exclude: [] } },
  { op: 'health.duplicates', args: {} },
  { op: 'offers.get', args: {} },
  { op: 'dev.list', args: { filter: '' } },
];

describe('unified privacy filter audit across page-returning messages (tags-qgz7)', () => {
  it('never leaks private-site or incognito URLs from page, popup, or dialog', async () => {
    const env = makeEnv();
    envs.push(env);
    await env.sites.ready();
    await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
    await env.sites.create({ pattern: PRIV_HOST, private: true });

    await env.db.tags.put({
      id: 't-fin',
      name: 'finance',
      key: 'finance',
      color: 'blue',
      createdAt: 1,
    });
    await env.db.workspaces.put({
      id: 'ws-fin',
      name: 'Finance',
      key: 'finance',
      color: 'blue',
      include: ['finance'],
      exclude: [],
      createdAt: 1,
      updatedAt: 1,
    });
    await env.db.pages.bulkPut([
      {
        key: PRIV_URL,
        url: PRIV_URL,
        title: 'Secret Bank',
        tagIds: ['t-fin'],
        note: 'secret balance',
        createdAt: 1,
        updatedAt: 1,
        retrievals: 0,
      },
      {
        key: PUB_URL,
        url: PUB_URL,
        title: 'Public News',
        tagIds: ['t-fin'],
        createdAt: 1,
        updatedAt: 1,
        retrievals: 0,
      },
    ]);
    await env.db.reading.bulkPut([
      { key: PRIV_URL, status: 'unread', addedAt: 1 },
      { key: PUB_URL, status: 'unread', addedAt: 1 },
    ]);
    await env.db.snoozes.put({
      id: 's-mixed',
      wakeAt: env.now() + 3_600_000,
      createdAt: env.now(),
      sessionId: 'sess',
      status: 'sleeping',
      items: [
        { url: PRIV_URL, title: 'Secret Bank', pinned: false, index: 0 },
        { url: PUB_URL, title: 'Public News', pinned: false, index: 1 },
      ],
    });
    await env.db.history.put({
      id: 'h-priv',
      at: env.now(),
      expiresAt: env.now() + 86_400_000,
      kind: 'tags.change',
      label: `Tagged ${PRIV_HOST}`,
      place: 'dialog',
      status: 'done',
      parts: [{ id: 'p1', done: true, undone: false, payload: { url: PRIV_URL } }],
    });

    const pubTab = env.api.fake.addTab({ url: PUB_URL, title: 'Public News', active: true });
    await env.api.windows.update(pubTab.windowId, { focused: true });
    env.api.fake.addTab({ url: PRIV_URL, title: 'Secret Bank', active: false });
    const incogTab = env.api.fake.addTab({
      url: INCOG_URL,
      title: 'Incognito Only',
      active: false,
    });
    env.api.fake.setIncognito(incogTab.id, true);

    const router = createMessageRouter(
      {
        api: env.api,
        db: env.db,
        mru: env.mru,
        locks: env.locks,
        now: env.now,
        sites: env.sites,
      },
      POLICY
    );
    await router.warm();

    const pageTab = await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: true });
    const popoverUrl = await mintPopoverUrl(env.api, pubTab.id, 'palette', (p) => `${ORIGIN}${p}`);
    const senders = {
      page: { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab },
      popup: { id: ID, url: `${ORIGIN}/popup.html` },
      dialog: { id: ID, url: popoverUrl, frameId: 5, tab: pubTab },
    };

    for (const [place, sender] of Object.entries(senders)) {
      for (const { op, args } of PAGE_RETURNING_OPS) {
        const res = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
        if (!res?.ok) continue;
        const json = JSON.stringify(res.value);
        expect(json, `${op} from ${place} leaked private host`).not.toContain(PRIV_HOST);
        expect(json, `${op} from ${place} leaked incognito host`).not.toContain(INCOG_HOST);
      }
    }
  });
});
