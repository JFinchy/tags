import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCESS, type Place } from '../../background/access';
import { createMessageRouter, MESSAGE_TYPE, type MessageOp } from '../../background/messages';
import { mintPopoverUrl } from '../../background/popover';
import { getOrCreateSessionId } from '../../platform/session';
import { makeEnv } from '../../test-support/env';
import { TaggedDb } from '../db';
import { UI_NEXT_KEY } from '../settings/ui-next';
import { createHistoryAdapters, HISTORY_KINDS, type HistoryKind } from './adapters';
import { HISTORY_CHANGE_AUDIT } from './audit';
import { HISTORY_RETENTION_MS, recordHistoryInTx, redoHistoryStep, undoHistoryStep } from './store';

const ID = 'test-ext-id';
const ORIGIN = `chrome-extension://${ID}`;
const POLICY = { extensionId: ID, origin: ORIGIN };

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});

async function setupRouter(env: ReturnType<typeof makeEnv>) {
  await env.sites.ready();
  await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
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
  const webTab = env.api.fake.addTab({ url: 'https://news.example/home', active: true });
  await env.api.windows.update(webTab.windowId, { focused: true });
  const pageTab = await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: false });
  const popoverUrl = await mintPopoverUrl(env.api, webTab.id, 'palette', (p) => `${ORIGIN}${p}`);
  const senders: Record<Place, { id: string; url: string; frameId?: number; tab?: unknown }> = {
    dialog: { id: ID, url: popoverUrl, frameId: 5, tab: webTab },
    popup: { id: ID, url: `${ORIGIN}/popup.html` },
    page: { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab },
  };
  return { router, senders };
}

describe('History adapters, audit, migration, and place rules (tags-2c32)', () => {
  it('accounts for every changes:true message op with a registered adapter or stated reason', () => {
    const env = makeEnv();
    envs.push(env);
    const adapters = createHistoryAdapters({
      api: env.api,
      db: env.db,
      locks: env.locks,
      sites: env.sites,
      now: env.now,
      isPrivate: (u) => env.sites.isPrivateUrl(u),
    });

    const changingOps = (Object.entries(ACCESS) as Array<[MessageOp, (typeof ACCESS)[MessageOp]]>)
      .filter(([, access]) => access.changes)
      .map(([op]) => op);

    for (const op of changingOps) {
      const entry = HISTORY_CHANGE_AUDIT[op];
      expect(entry, `Missing HISTORY_CHANGE_AUDIT entry for ${op}`).toBeDefined();
      if ('historyKind' in entry) {
        expect(
          adapters[entry.historyKind],
          `Missing adapter for ${entry.historyKind}`
        ).toBeDefined();
      } else {
        expect(entry.reason.length, `Reason too short for ${op}`).toBeGreaterThan(10);
      }
    }
    expect(Object.keys(adapters).sort()).toEqual([...HISTORY_KINDS].sort());
  });

  it('enforces place permissions across dialog, popup, and page for every History kind', async () => {
    const env = makeEnv();
    envs.push(env);
    const { router, senders } = await setupRouter(env);

    const minPlace: Record<HistoryKind, Place> = {
      'bulk.close': 'dialog',
      'stash.save': 'dialog',
      'snooze.create': 'dialog',
      'tabs.arrange': 'dialog',
      'tabs.meta': 'dialog',
      'groups.change': 'dialog',
      'layouts.change': 'dialog',
      'tidy.apply': 'popup',
      'tags.change': 'dialog',
      'tags.subtree': 'dialog',
      'reading.change': 'dialog',
      'links.pile': 'dialog',
      'shelf.shelve': 'dialog',
      'archive.merge': 'popup',
      'workspaces.delete': 'dialog',
      'workspaces.switch': 'dialog',
      'workspaces.change': 'dialog',
      'workspaces.note': 'dialog',
      'presenting.start': 'dialog',
      'sites.delete': 'dialog',
      'sites.private': 'page',
      'import.run': 'page',
      'dev.profile': 'popup',
      'site.storage': 'page',
      'quotes.change': 'dialog',
      'day.change': 'dialog',
      'stored.change': 'page',
      'pages.old': 'dialog',
    };
    const rank: Record<Place, number> = { dialog: 0, popup: 1, page: 2 };

    for (const kind of HISTORY_KINDS) {
      const id = `h-${kind}`;
      await env.db.history.put({
        id,
        at: env.now(),
        expiresAt: env.now() + HISTORY_RETENTION_MS,
        kind,
        label: `Action ${kind}`,
        place: minPlace[kind],
        status: 'done',
        parts: [{ id: 'p0', done: true, undone: false, payload: {} }],
      });

      for (const caller of ['dialog', 'popup', 'page'] as Place[]) {
        const listed = await router.handle(
          { type: MESSAGE_TYPE, op: 'history.list', args: { limit: 100 } },
          senders[caller]
        );
        expect(listed?.ok).toBe(true);
        const ids = (
          listed as { ok: true; value: { entries: Array<{ id: string }> } }
        ).value.entries.map((e) => e.id);
        const shouldSee = rank[caller] >= rank[minPlace[kind]];
        expect(ids.includes(id), `${kind} list from ${caller}`).toBe(shouldSee);

        if (!shouldSee) {
          const refused = await router.handle(
            { type: MESSAGE_TYPE, op: 'history.undo', args: { id } },
            senders[caller]
          );
          expect(refused).toMatchObject({ ok: true, value: { ok: false, status: 'refused' } });
        }
      }
    }
  });

  it('never names a private site in dialog History after sites.markPrivate', async () => {
    const env = makeEnv();
    envs.push(env);
    const { router, senders } = await setupRouter(env);
    const privHost = 'top-secret-bank.example';
    const res = await router.handle(
      { type: MESSAGE_TYPE, op: 'sites.markPrivate', args: { url: `https://${privHost}/login` } },
      senders.dialog
    );
    expect(res?.ok).toBe(true);

    const dialogList = await router.handle(
      { type: MESSAGE_TYPE, op: 'history.list', args: {} },
      senders.dialog
    );
    expect(JSON.stringify(dialogList)).not.toContain(privHost);
    expect((dialogList as { ok: true; value: { entries: unknown[] } }).value.entries).toEqual([]);

    const pageList = await router.handle(
      { type: MESSAGE_TYPE, op: 'history.list', args: {} },
      senders.page
    );
    expect(
      (pageList as { ok: true; value: { entries: Array<{ kind: string; label: string }> } }).value
        .entries[0]
    ).toMatchObject({
      kind: 'sites.private',
      label: 'Updated a private site rule',
    });
  });

  it('bulk.close History undo outlives >2 hours and a simulated browser restart', async () => {
    const idb = new IDBFactory();
    const db1 = new TaggedDb('bulk-restart', { indexedDB: idb, IDBKeyRange });
    const env = makeEnv();
    envs.push(env);
    try {
      const t0 = 1_800_000_000_000;
      const oldSession = await getOrCreateSessionId(env.api);
      await recordHistoryInTx(db1, {
        id: 'bulk-1',
        kind: 'bulk.close',
        label: 'Closed 1 tab',
        place: 'dialog',
        at: t0,
        urls: ['https://reopen.example/doc'],
        parts: [
          {
            id: 't-0',
            payload: {
              url: 'https://reopen.example/doc',
              title: 'Reopen Doc',
              windowId: 999,
              index: 0,
              sessionId: oldSession,
            },
          },
        ],
      });
      db1.close();

      // Simulate browser restart (> 2 hours later, new session id).
      const db2 = new TaggedDb('bulk-restart', { indexedDB: idb, IDBKeyRange });
      try {
        await env.sites.ready();
        await env.api.storage.session.set({ taggedSessionId: 'brand-new-session' });
        const adapters = createHistoryAdapters({
          api: env.api,
          db: db2,
          locks: env.locks,
          sites: env.sites,
          now: () => t0 + 3 * 3_600_000,
          isPrivate: (u) => env.sites.isPrivateUrl(u),
        });
        const undone = await undoHistoryStep(
          { db: db2, locks: env.locks, now: () => t0 + 3 * 3_600_000, adapters },
          'bulk-1',
          'dialog'
        );
        expect(undone.ok).toBe(true);
        expect(undone.status).toBe('undone');
        expect(undone.notes).toEqual([]);
        const open = await env.api.tabs.query({});
        expect(
          open.some(
            (t) =>
              t.url === 'https://reopen.example/doc' ||
              t.pendingUrl === 'https://reopen.example/doc'
          )
        ).toBe(true);
      } finally {
        db2.close();
      }
    } finally {
      db1.close();
    }
  });

  it('keeps Undo idempotent when pressed in both old and new interfaces', async () => {
    const env = makeEnv();
    envs.push(env);
    const { router, senders } = await setupRouter(env);
    const now = env.now();
    await recordHistoryInTx(env.db, {
      id: 'shared-bulk-1',
      kind: 'bulk.close',
      label: 'Closed 1 tab',
      place: 'dialog',
      at: now,
      urls: ['https://both.example/p'],
      parts: [
        {
          id: 't-0',
          payload: { url: 'https://both.example/p', title: 'Both', windowId: 1, index: 0 },
        },
      ],
    });

    // Undo from new interface first.
    const first = await router.handle(
      { type: MESSAGE_TYPE, op: 'history.undo', args: { id: 'shared-bulk-1' } },
      senders.dialog
    );
    expect(first).toMatchObject({ ok: true, value: { ok: true, status: 'undone' } });

    // Pressing Undo in old interface afterwards is a safe no-op (no duplicate tab).
    const second = await router.handle(
      { type: MESSAGE_TYPE, op: 'tabs.bulkUndo', args: { id: 'shared-bulk-1' } },
      senders.dialog
    );
    expect(second).toMatchObject({ ok: true, value: { summary: 'Already undone.', restored: 0 } });
    const tabs = (await env.api.tabs.query({})).filter(
      (t) => t.url === 'https://both.example/p' || t.pendingUrl === 'https://both.example/p'
    );
    expect(tabs).toHaveLength(1);
  });

  it('retries only failed parts on a half-succeeded multi-part undo', async () => {
    const env = makeEnv();
    envs.push(env);
    await env.sites.ready();
    let failFirst = true;
    const calls: string[] = [];
    const entry = await recordHistoryInTx(env.db, {
      id: 'partial-1',
      kind: 'flaky.test',
      label: 'Two-part action',
      place: 'dialog',
      at: env.now(),
      parts: [
        { id: 'p1', payload: {} },
        { id: 'p2', payload: {} },
      ],
    });
    const adapters = {
      'flaky.test': {
        async undoPart(part: { id: string }) {
          calls.push(part.id);
          if (part.id === 'p1' && failFirst) {
            failFirst = false;
            return { status: 'failed' as const, note: 'temporary failure' };
          }
          return { status: 'ok' as const };
        },
        async redoPart() {
          return { status: 'ok' as const };
        },
      },
    };
    const first = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      entry!.id,
      'dialog'
    );
    expect(first.ok).toBe(false);
    expect(first.status).toBe('partial');
    expect(calls).toEqual(['p2', 'p1']);

    const second = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      entry!.id,
      'dialog'
    );
    expect(second.ok).toBe(true);
    expect(second.status).toBe('undone');
    expect(calls).toEqual(['p2', 'p1', 'p1']);
  });

  it('refuses incomplete reading/merge/tidy history entries instead of deleting data or throwing', async () => {
    const env = makeEnv();
    envs.push(env);
    await env.sites.ready();
    await env.db.reading.put({
      key: 'https://keep.example/article',
      status: 'unread',
      addedAt: 1,
    });
    const adapters = createHistoryAdapters({
      api: env.api,
      db: env.db,
      locks: env.locks,
      sites: env.sites,
      now: env.now,
      isPrivate: (u) => env.sites.isPrivateUrl(u),
    });

    const badReading = await recordHistoryInTx(env.db, {
      id: 'bad-read',
      kind: 'reading.change',
      label: 'Incomplete reading entry',
      place: 'dialog',
      at: env.now(),
      parts: [
        {
          id: 'r1',
          payload: { key: 'https://keep.example/article', url: 'https://keep.example/article' },
        },
      ],
    });
    const readRes = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      badReading!.id,
      'dialog'
    );
    expect(readRes.ok).toBe(false);
    expect(await env.db.reading.get('https://keep.example/article')).toBeDefined();

    const badMerge = await recordHistoryInTx(env.db, {
      id: 'bad-merge',
      kind: 'archive.merge',
      label: 'Incomplete merge',
      place: 'popup',
      at: env.now(),
      parts: [{ id: 'm1', payload: { keptKey: 'a', url: 'https://a.example' } }],
    });
    const mergeRes = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      badMerge!.id,
      'popup'
    );
    expect(mergeRes.ok).toBe(false);

    const badTidy = await recordHistoryInTx(env.db, {
      id: 'bad-tidy',
      kind: 'tidy.apply',
      label: 'Empty tidy',
      place: 'popup',
      at: env.now(),
      parts: [{ id: 't1', payload: { mode: 'stash', sessionId: 's' } }],
    });
    const tidyRes = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      badTidy!.id,
      'popup'
    );
    expect(tidyRes.notes[0]).toContain('Nothing left to undo');
  });

  it('recreates a deleted private site rule on sites.private undo', async () => {
    const env = makeEnv();
    envs.push(env);
    await env.sites.ready();
    const created = await env.sites.create({ pattern: 'deleted-priv.example', private: true });
    await env.sites.remove(created!.rule.id);
    expect(env.sites.isPrivateUrl('https://deleted-priv.example/a')).toBe(false);

    const adapters = createHistoryAdapters({
      api: env.api,
      db: env.db,
      locks: env.locks,
      sites: env.sites,
      now: env.now,
      isPrivate: (u) => env.sites.isPrivateUrl(u),
    });
    const row = await recordHistoryInTx(env.db, {
      id: 'sp-del',
      kind: 'sites.private',
      label: 'Updated a private site rule',
      place: 'page',
      at: env.now(),
      parts: [
        {
          id: 'p0',
          payload: {
            ruleId: created!.rule.id,
            beforeRule: created!.rule,
            afterRule: created!.rule,
          },
        },
      ],
    });
    const undone = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      row!.id,
      'page'
    );
    expect(undone.ok).toBe(true);
    expect(env.sites.isPrivateUrl('https://deleted-priv.example/a')).toBe(true);
  });

  it('deletes the page again on redo of reading.remove with deletePages', async () => {
    const env = makeEnv();
    envs.push(env);
    await env.sites.ready();
    const key = 'https://rm-redo.example/article';
    const page = {
      key,
      url: key,
      title: 'Article',
      tagIds: [],
      createdAt: 1,
      updatedAt: 1,
      retrievals: 0,
    };
    const reading = { key, status: 'unread' as const, addedAt: 1 };
    const adapters = createHistoryAdapters({
      api: env.api,
      db: env.db,
      locks: env.locks,
      sites: env.sites,
      now: env.now,
      isPrivate: (u) => env.sites.isPrivateUrl(u),
    });
    const row = await recordHistoryInTx(env.db, {
      id: 'rd-rm-redo',
      kind: 'reading.change',
      label: 'Removed 1 article from Reading',
      place: 'dialog',
      at: env.now(),
      urls: [key],
      parts: [{ id: 'p0', payload: { key, url: key, beforeReading: reading, beforePage: page } }],
    });
    const undone = await undoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      row!.id,
      'dialog'
    );
    expect(undone.ok).toBe(true);
    expect(await env.db.reading.get(key)).toEqual(reading);
    expect(await env.db.pages.get(key)).toEqual(page);

    const redone = await redoHistoryStep(
      { db: env.db, locks: env.locks, now: env.now, adapters },
      row!.id,
      'dialog'
    );
    expect(redone.ok).toBe(true);
    expect(await env.db.reading.get(key)).toBeUndefined();
    expect(await env.db.pages.get(key)).toBeUndefined();
  });
});
