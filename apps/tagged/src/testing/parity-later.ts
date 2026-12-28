import type { TaggedDb } from '../domain/db';
import {
  checkWaits,
  createSnooze,
  type SnoozeDeps,
  UNTIL_LIMIT_MS,
  wakeDueSnoozes,
} from '../domain/snooze';
import { saveWorkspace } from '../domain/workspaces/store';
import type { createFakeChromeApi } from '../platform/chrome-api.fake';

type Api = ReturnType<typeof createFakeChromeApi>;

const HOUR = 3_600_000;

/** What the later states of the prototype show, for the test page only. */
export async function addLater(given: string, db: TaggedDb, now: number, api: Api): Promise<void> {
  if (/^pile$|pile of links/i.test(given)) {
    api.fake.addTab({
      url: 'https://timeout.com/lisbon/stay',
      title: 'Where to stay in Lisbon: a guide by area',
      active: false,
    });
  }
  if (/^until$|something happens|you waited for/i.test(given)) await addWaiting(db, now, api);
  if (/^when$|search by when/i.test(given)) await addEarlier(db, now);
}

const savePage = (db: TaggedDb, url: string, title: string, at: number) =>
  db.pages.put({
    key: url,
    url,
    title,
    tagIds: [],
    createdAt: at,
    updatedAt: at,
    retrievals: 0,
  });

/** The page to snooze, open twice, and the prototype's other workspaces. */
async function addWaiting(db: TaggedDb, now: number, api: Api) {
  const page = {
    url: 'https://developer.mozilla.org/docs/Web/HTTP/Cookies',
    title: 'Session cookies and SameSite',
    active: false,
  };
  api.fake.addTab(page);
  api.fake.addTab({ ...page, url: 'https://developer.mozilla.org/docs/Web/HTTP' });
  for (const [name, tag] of [
    ['Lisbon trip', 'travel'],
    ['Learning', 'research'],
  ] as const) {
    await saveWorkspace(db, { name, color: 'cyan', include: [tag], exclude: [] }, now);
  }
}

/** Snoozed until the pull request is merged, which it then is. */
export async function waitForMerge(
  deps: SnoozeDeps & { api: Api },
  merge: () => void,
  readGithub: () => Promise<unknown>
) {
  const tab = (await deps.api.tabs.query({})).find((t) =>
    (t.url || t.pendingUrl || '').endsWith('/HTTP/Cookies')
  );
  const item = await deps.db.githubItems.get('acme/tags#482');
  if (!tab || !item) throw new Error('No sample to wait with.');
  const { key, url, number } = item;
  await createSnooze(deps, {
    tabIds: [tab.id],
    wakeAt: deps.now() + UNTIL_LIMIT_MS,
    until: { kind: 'pr', key, url, number },
  });
  merge();
  await readGithub();
  await checkWaits(deps);
  await wakeDueSnoozes(deps);
}

/** Pages used on earlier days, and a session with pages nobody saved. */
async function addEarlier(db: TaggedDb, now: number) {
  await savePage(db, 'https://stay.example/lisbon', 'Where to stay in Lisbon', now - 20 * HOUR);
  await savePage(
    db,
    'https://github.example/trending',
    'Trending repositories',
    now - 8 * 24 * HOUR
  );
  const tabs = [
    { url: 'https://metrolisboa.pt/map', title: 'Lisbon metro map', pinned: false },
    { url: 'https://timeout.com/sintra', title: 'Day trips to Sintra', pinned: false },
  ];
  await db.snapshots.put({
    id: 'parity-yesterday',
    takenAt: Date.UTC(2026, 11, 23, 17, 41),
    reason: 'manual',
    windows: [{ windowId: 1, focused: true, tabs, groups: [] }],
    tabCount: tabs.length,
    hash: 'parity-yesterday',
    bytes: 100,
    seq: 1,
    restorable: tabs.length,
  } as never);
}
