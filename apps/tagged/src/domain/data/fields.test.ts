import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import type { LearnedRow } from '../context/learned';
import type {
  MetaRow,
  PageMeta,
  PendingClose,
  ShelfLogEntry,
  SiteNote,
  Snapshot,
  Snooze,
  SplitPairRow,
  StashedGroup,
  Tag,
} from '../db';
import type { Environment } from '../dev/environments';
import type { QueryPreset } from '../dev/presets';
import type { AuthProfile } from '../dev/profiles';
import type { GithubItem } from '../github/types';
import type { HistoryRow } from '../history/types';
import type { OpeningRow } from '../openings/store';
import type { PutAwayRow } from '../presenting/put-away';
import type { ReadingRow } from '../reading/types';
import type { RefusalRow } from '../refusals/store';
import type { EmbeddingRow, ExcerptRow, SummaryRow } from '../search/store';
import type {
  DeveloperSettings,
  DuplicateSettings,
  GroupSettings,
  LowPowerSettings,
  MemorySettings,
  SearchSettings,
  ShelfSettings,
  TagsSettings,
} from '../settings';
import { SETTINGS_KEY } from '../settings';
import type { DaySettings } from '../settings/day-settings';
import type { LookSettings } from '../settings/look-settings';
import { exportedSettings } from '../settings/portable';
import { UI_MOVED_KEY, UI_NEXT_KEY } from '../settings/ui-next';
import { PRIVATE_STORES } from '../sites/private-stores';
import type { SavedPath } from '../sites/saved-paths';
import type { SiteRule } from '../sites/types';
import type { LeftRow } from '../workspaces/left';
import type { Workspace } from '../workspaces/types';
import { buildExport, importExport, resetData } from './index';

/**
 * Every table and saved field: exported, or left out with a reason (§7.16; UI-0).
 *
 * A new table or storage key fails a test here until it has a line. A new field on a row or a
 * settings section fails `type-check` (each list is a `Record` of every key of its type), and a new
 * settings section fails a test too. "Exported" is proved by a round trip, not just claimed.
 */
type Line = 'exported' | { left: string };
type Fields<T> = Record<keyof Required<T>, Line>;
const x = 'exported' as const;
const left = (reason: string) => ({ left: reason });

const SIGN_INS = left('Test users hold sign-ins: they never leave this device.');
const DEVICE = left('Belongs to this device or its bookmarks; import finds them again by address.');
const SESSION = left('Ends with the browser session: tab, window or group ids of this run.');
const UNDO = left('An Undo of something that happened on this device.');
const CACHE = left('Derived or cached: rebuilt on the other device.');
const PROGRESS = left('Where a job or notice stands on this device.');
const DERIVED_KEY = left('Worked out from the name on import.');

const tag: Fields<Tag> = {
  id: x,
  name: x,
  key: x,
  color: x,
  colorSet: x,
  inherits: x,
  createdAt: x,
  emoji: x,
  about: x,
  slot: x,
};
const page: Fields<PageMeta> = {
  key: x,
  url: x,
  title: x,
  name: x,
  tagIds: x,
  note: x,
  quotes: x,
  archivedAt: x,
  keptAt: x,
  bookmarkId: DEVICE,
  createdAt: x,
  updatedAt: x,
  retrievals: x,
  source: x,
  titleBase: DEVICE,
  matchKey: left('Worked out from the URL on upgrade and write-side dedupe (tags-l5ci).'),
};
const reading: Fields<ReadingRow> = {
  key: x,
  status: x,
  addedAt: x,
  openedAt: x,
  finishedAt: x,
  progress: x,
  words: x,
  keptAt: x,
  suggested: left('Offers, worked out again from the page.'),
};
const stashedGroup: Fields<StashedGroup> = {
  id: x,
  title: x,
  color: x,
  pageKeys: x,
  stashedAt: x,
  shelf: UNDO,
  pending: SESSION,
};
const workspace: Fields<Workspace> = {
  id: left('Made again on import; the name identifies a workspace.'),
  name: x,
  key: DERIVED_KEY,
  color: x,
  include: x,
  exclude: x,
  emoji: x,
  note: x,
  kinds: x,
  steps: x,
  lastRun: x,
  createdAt: left('Set when imported.'),
  updatedAt: left('Set when imported.'),
};
const environment: Fields<Environment> = {
  id: x,
  label: x,
  origin: x,
  site: x,
  createdAt: x,
};
const savedPath: Fields<SavedPath> = {
  id: x,
  site: x,
  name: x,
  path: x,
  origin: x,
  params: x,
  tags: x,
  profileId: x,
  createdAt: x,
};
const refusal: Fields<RefusalRow> = { key: x, at: x };
const queryPreset: Fields<QueryPreset> = { id: x, name: x, params: x, createdAt: x };
const siteNote: Fields<SiteNote> = {
  id: left('Travels inside its rule, which gets a new id on import.'),
  description: x,
  updatedAt: left('Set when imported.'),
};
const authProfile: Fields<AuthProfile> = {
  id: SIGN_INS,
  name: SIGN_INS,
  pattern: SIGN_INS,
  port: SIGN_INS,
  localStorage: SIGN_INS,
  cookies: SIGN_INS,
  about: SIGN_INS,
  auto: SIGN_INS,
  createdAt: SIGN_INS,
};

/** A table left out whole still lists its fields, so a new one is looked at. */
const whole = <T>(line: Line, keys: Record<keyof Required<T>, 1>) =>
  Object.fromEntries(Object.keys(keys).map((k) => [k, line])) as Fields<T>;

const workspaceLeft: Fields<LeftRow> = {
  id: left('Travels inside its workspace, which gets a new id on import.'),
  at: x,
  url: x,
  title: x,
};

const TABLES: Record<string, Record<string, Line>> = {
  tags: tag,
  pages: page,
  reading,
  stashedGroups: stashedGroup,
  workspaces: workspace,
  workspaceLeft,
  devEnvironments: environment,
  savedPaths: savedPath,
  refusals: refusal,
  siteNotes: siteNote,
  authProfiles: authProfile,
  history: whole<HistoryRow>(
    left('The History log (tags-r9jv): Undo of what happened on this device.'),
    {
      id: 1,
      at: 1,
      expiresAt: 1,
      kind: 1,
      label: 1,
      place: 1,
      status: 1,
      parts: 1,
      undoneAt: 1,
      redoneAt: 1,
    }
  ),
  openings: whole<OpeningRow>(
    left(
      'Per-device opening times and opener page (tags-doek): cleared on reset and private purge.'
    ),
    { key: 1, url: 1, entries: 1 }
  ),
  meta: whole<MetaRow>(left('Listed row by row under STORED.'), { key: 1, value: 1 }),
  pendingClose: whole<PendingClose>(SESSION, {
    key: 1,
    sessionId: 1,
    tabId: 1,
    normalisedUrl: 1,
    url: 1,
    title: 1,
    reason: 1,
    windowId: 1,
    index: 1,
    status: 1,
    bookmarkId: 1,
    error: 1,
    attempts: 1,
    removing: 1,
    heldTags: 1,
    groupStashId: 1,
    createdAt: 1,
    updatedAt: 1,
  }),
  shelfLog: whole<ShelfLogEntry>(UNDO, {
    id: 1,
    sessionId: 1,
    url: 1,
    title: 1,
    bookmarkId: 1,
    windowId: 1,
    index: 1,
    shelvedAt: 1,
    undoneAt: 1,
    interrupted: 1,
    groupStashId: 1,
    tabCount: 1,
  }),
  snapshots: whole<Snapshot>(left('The open tabs of this device at one moment.'), {
    id: 1,
    takenAt: 1,
    reason: 1,
    windows: 1,
    tabCount: 1,
    hash: 1,
    bytes: 1,
    seq: 1,
    restorable: 1,
  }),
  putAway: whole<PutAwayRow>(
    left(
      'Tabs of this browser that are out of the way while presenting: they open again when it stops.'
    ),
    {
      id: 1,
      at: 1,
      sessionId: 1,
      tabId: 1,
      state: 1,
      had: 1,
      place: 1,
      url: 1,
      title: 1,
      windowId: 1,
      index: 1,
      groupId: 1,
      group: 1,
      pinned: 1,
      left: 1,
    }
  ),
  snoozes: whole<Snooze>(left('A wake-up set in this browser; the pages are saved pages.'), {
    id: 1,
    wakeAt: 1,
    createdAt: 1,
    items: 1,
    group: 1,
    windowId: 1,
    sessionId: 1,
    status: 1,
    attempts: 1,
    nextAttemptAt: 1,
    lastError: 1,
    wakeGroupId: 1,
    wakeSessionId: 1,
    wokenAt: 1,
    reopened: 1,
    until: 1,
    happened: 1,
    seen: 1,
    back: 1,
  }),
  queryPresets: queryPreset,
  learned: whole<LearnedRow>(left('Learned habits are kept per device.'), {
    id: 1,
    kind: 1,
    host: 1,
    value: 1,
    replacement: 1,
    status: 1,
    count: 1,
    lastPage: 1,
    updatedAt: 1,
  }),
  embeddings: whole<EmbeddingRow>(CACHE, { key: 1, model: 1, hash: 1, vector: 1 }),
  excerpts: whole<ExcerptRow>(CACHE, { key: 1, text: 1, capturedAt: 1 }),
  summaries: whole<SummaryRow>(CACHE, {
    key: 1,
    text: 1,
    hash: 1,
    source: 1,
    model: 1,
    createdAt: 1,
  }),
  githubItems: whole<GithubItem>(CACHE, {
    key: 1,
    url: 1,
    repo: 1,
    number: 1,
    kind: 1,
    title: 1,
    state: 1,
    mergedAt: 1,
    closedAt: 1,
    checks: 1,
    preview: 1,
    tickets: 1,
    links: 1,
    closes: 1,
    queue: 1,
    queuedAt: 1,
    queueUnsure: 1,
    unavailable: 1,
    movedTo: 1,
    failed: 1,
    fetchedAt: 1,
  }),
  splitPairs: whole<SplitPairRow>(SESSION, {
    id: 1,
    sessionId: 1,
    keys: 1,
    tabId: 1,
    partnerHash: 1,
    privateMark: 1,
    partnerTabId: 1,
    partnerFirst: 1,
    at: 1,
  }),
};

const SITE_RULE: Fields<SiteRule> = {
  id: left('Made again on import; the pattern identifies a rule.'),
  pattern: x,
  name: x,
  defaultTags: x,
  duplicates: x,
  shelf: x,
  memory: x,
  private: x,
  autoTags: x,
  openBeside: x,
  openIn: x,
  homeUrl: x,
  createdAt: x,
  updatedAt: x,
  extra: left('Fields of a newer Tagged: kept on this device, not checkable in a file.'),
};

const SWITCH = left('A switch of this device that needs access asked here.');
const SETTINGS = {
  shelf: {
    enabled: x,
    untaggedIdleMs: x,
    taggedIdleMs: x,
    warnLeadMs: x,
    sweepIntervalMin: x,
    groups: x,
  } satisfies Fields<ShelfSettings>,
  tags: { domainSuggestions: x, titleTags: x } satisfies Fields<TagsSettings>,
  search: { retrievalCounter: x, weekLine: x, keyTips: x } satisfies Fields<SearchSettings>,
  developer: {
    enabled: x,
    autoTags: x,
    subPagesAsOne: x,
    prefixes: x,
    providers: x,
  } satisfies Fields<DeveloperSettings>,
  duplicates: { action: x, match: x } satisfies Fields<DuplicateSettings>,
  groups: {
    suspendCollapsed: x,
    workspaceOpen: x,
    collapseOthers: x,
    linkByTitle: x,
  } satisfies Fields<GroupSettings>,
  memory: { freeThreshold: x, action: x, tabBudget: x } satisfies Fields<MemorySettings>,
  lowPower: {
    mode: x,
    cpuThreshold: x,
    battery: x,
    suspendIdleMin: x,
    lightenPages: SWITCH,
    pauseExtensions: SWITCH,
  } satisfies Fields<LowPowerSettings>,
  look: {
    theme: x,
    tint: x,
    sort: x,
    layout: x,
    pageSort: x,
    pageLayout: x,
  } satisfies Fields<LookSettings>,
  day: { remindAt: x } satisfies Fields<DaySettings>,
};
/** Which section each `DEFAULT_*_SETTINGS` in the source stands for (`null`: made of others). */
const DEFAULTS: Record<string, keyof typeof SETTINGS | null> = {
  SHELF: 'shelf',
  TAGS: 'tags',
  SEARCH: 'search',
  DEVELOPER: 'developer',
  DUPLICATE: 'duplicates',
  GROUP: 'groups',
  MEMORY: 'memory',
  LOW_POWER: 'lowPower',
  LOOK: 'look',
  DAY: 'day',
  PERFORMANCE: null,
  SITE: null,
};

const OWN_KEY = left('The address and key of this device only.');
const WEEKS = x;
/** Every `meta` row and storage key (the list `private-stores.ts` must hold them all). */
const STORED: Record<string, Line> = {
  'sync:tagged.settings': x,
  'sync:site:': x,
  'meta:retrievals.weekly': WEEKS,
  'local:tagged.adopted': left(
    'Folder ids differ by device; their names are listed for reference.'
  ),
  [`local:${UI_NEXT_KEY}`]: left('Each device chooses its own interface.'),
  [`local:${UI_MOVED_KEY}`]: left('Whether this device was told what moved.'),
  'meta:reading.undo': UNDO,
  'meta:importers.job': PROGRESS,
  'meta:importers.items': PROGRESS,
  'meta:importers.batch.': UNDO,
  'meta:importers.made': UNDO,
  'meta:importers.next': PROGRESS,
  'meta:importers.undone': PROGRESS,
  'meta:folderTags.job': PROGRESS,
  'meta:folderTags.items': PROGRESS,
  'meta:folderTags.batch.': UNDO,
  'meta:setup.state': PROGRESS,
  'meta:bulkUndo': UNDO,
  'meta:tagged.tidy.undo': UNDO,
  'meta:archive.mergeUndo': UNDO,
  'meta:tagged.meaning.failed': CACHE,
  'meta:tagged.meaning.generation': CACHE,
  'meta:groupUndo': UNDO,
  'meta:tags.undo': UNDO,
  'meta:tags.pending': PROGRESS,
  'meta:tags.nestedNote': PROGRESS,
  'meta:news.later': PROGRESS,
  'meta:bookmarks.kept': DEVICE,
  'meta:workspaces.run': PROGRESS,
  'meta:day.left': x,
  'meta:notice': PROGRESS,
  'meta:taggedFolderId': DEVICE,
  'meta:shelfFolderId': DEVICE,
  'meta:shelfGroupTrim|': PROGRESS,
  'meta:shelfGroupsNoticeDismissed': PROGRESS,
  'meta:snoozeBackBadge': PROGRESS,
  'meta:snoozeBackWhy': PROGRESS,
  'local:tagged.mru.local': DEVICE,
  'local:tagged.shelf.seen': DEVICE,
  'local:tagged.memory.claims': DEVICE,
  'local:tagged.shelf.lastSweep': PROGRESS,
  'local:tagged.keyTips': PROGRESS,
  'local:tagged.crash': PROGRESS,
  'local:tagged.ai': OWN_KEY,
  'local:tagged.meaning': left('Needs a model downloaded on this device.'),
  'local:tagged.meaning.model': CACHE,
  'local:tagged.reading': left('How the Reading page was last filtered on this device.'),
  'local:tagged.calm.switches': SWITCH,
  'local:tagged.calm.lightened': SESSION,
  'local:tagged.calm.picked': left('Ids of extensions installed on this device.'),
  'local:tagged.calm.paused': DEVICE,
  'local:tagged.github.token': left('A secret.'),
  'local:tagged.github.state': CACHE,
  'local:tagged.lowpower.log': DEVICE,
  'local:tagged.sites.mirror': left('A copy of the rules, which are exported.'),
  'local:tagged.sites.localOnly': left('Rules waiting to sync; exported with the rules.'),
  'local:taggedWorkspaceLinkRecords': DEVICE,
  'local:workspace.switchWarned': PROGRESS,
  'local:tagged.presenting': left('Whether you are presenting on this device now.'),
  'local:closeAsked:': DEVICE,
  'session:tagged.autoUsers': SESSION,
  'session:tagged.activeWorkspace': SESSION,
  'session:tagged.openedWorkspace': SESSION,
  'session:tagged.pickup': SESSION,
  'session:tagged.putAside': SESSION,
  'session:tagged.putBack': SESSION,
  'session:tagged:small-windows': SESSION,
  'session:tagged.tagOffers': SESSION,
  'session:tagged.dup.closed': SESSION,
  'session:tagged.dup.opening': SESSION,
  'session:tagged.linkHosts': SESSION,
  'session:devPreset:': SESSION,
  'session:tagged.layout.undo': SESSION,
  'session:tagged.calm.spell': SESSION,
  'session:tagged.calm.active': SESSION,
  'session:tagged.route.seen': SESSION,
  'session:tagged.route.started': SESSION,
  'session:tagged.mru.session': SESSION,
  'session:tagged.setup.pressed': SESSION,
  'session:tagged.popoverCap.v1.': SESSION,
  'session:tagged.shelf.firstSeen': SESSION,
  'session:taggedSessionId': SESSION,
  'session:closeAsked:': SESSION,
  'session:tagged.popupTagAt': SESSION,
  'session:tagged.storedUndo.': SESSION,
  'session:tagged.crash.session': SESSION,
  'session:tagged.lastGroup': SESSION,
  'session:tagged.groups.collapsed': SESSION,
  'session:taggedWorkspaceLinks': SESSION,
  'session:taggedWorkspaceRenames': SESSION,
  'session:taggedWorkspaceUngrouped': SESSION,
  'session:taggedWorkspaceRelinked': SESSION,
  'session:tagged.dup.of': SESSION,
  'session:tagged.dup.sessionSeen': SESSION,
  'session:tagged.noTwins': SESSION,
  'session:tagged.memory.kept': SESSION,
  'session:tagged.perf.primed': SESSION,
  'session:tagged.perf.cpu': SESSION,
  'session:tagged.perf.steps': SESSION,
  'session:tagged.tabs.activity': SESSION,
  'session:tagged.flagged': SESSION,
  'session:tagged.lowpower.state': SESSION,
  'session:tagged.lowpower.battery': SESSION,
  'session:tagged.lowpower.muted': SESSION,
  'session:tagged.offscreen.reasons': SESSION,
  'session:tagged.been.restored': SESSION,
  'session:tagged.e2e.toolbarPopupReply': SESSION,
};

const storeIds = Object.keys(PRIVATE_STORES).filter((id) => !id.startsWith('db:'));

describe('the list of saved things', () => {
  let env: ReturnType<typeof makeEnv>;
  afterEach(() => env?.close());

  it('has a line for every table, and no other', () => {
    env = makeEnv();
    expect(Object.keys(TABLES).sort()).toEqual(env.db.tables.map((t) => t.name).sort());
  });

  it('has a line for every storage key and meta row, and no other', () => {
    expect(Object.keys(STORED).sort()).toEqual(storeIds.sort());
  });

  it('has a section for every default settings object in the source', () => {
    const src = join(__dirname, '../..');
    const names = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
      .flatMap((f) =>
        [...readFileSync(join(src, f), 'utf8').matchAll(/const DEFAULT_(\w+)_SETTINGS\b/g)].map(
          (m) => m[1] as string
        )
      );
    expect([...new Set(names)].sort()).toEqual(Object.keys(DEFAULTS).sort());
    expect(
      Object.values(DEFAULTS)
        .filter((s) => s !== null)
        .sort()
    ).toEqual(Object.keys(SETTINGS).sort());
  });

  it('has a line for every section the export writes, and no other', () => {
    expect(Object.keys(exportedSettings(undefined)).sort()).toEqual(Object.keys(SETTINGS).sort());
  });

  it('seeds every exported field, so the round trip below proves each one', () => {
    for (const [table, lines] of Object.entries(TABLES)) {
      const exported = Object.keys(lines).filter((f) => lines[f] === x);
      // `siteNotes` travels inside its rule, checked with the rules.
      if (exported.length === 0 || table === 'siteNotes') continue;
      const seed = SEED[table as keyof typeof SEED] as Record<string, unknown> | undefined;
      for (const field of exported) expect(seed?.[field], `${table}.${field}`).toBeDefined();
    }
    for (const [section, lines] of Object.entries(SETTINGS)) {
      const seed = SETTINGS_SEED[section as keyof typeof SETTINGS] as Record<string, unknown>;
      for (const field of Object.keys(lines)) {
        expect(seed[field], `${section}.${field}`).toBeDefined();
      }
    }
  });

  it('gives a reason for everything left out', () => {
    const lines = [
      ...Object.values(TABLES).flatMap((t) => Object.values(t)),
      ...Object.values(SITE_RULE),
      ...Object.values(SETTINGS).flatMap((s) => Object.values(s)),
      ...Object.values(STORED),
    ];
    for (const line of lines) if (line !== x) expect(line.left.length).toBeGreaterThan(8);
  });
});

/** One of everything, every optional field set to a value that is not the default. */
const P = 'https://docs.example/a';
const SEED = {
  tags: {
    id: 't1',
    name: 'work',
    key: 'work',
    color: 'pink',
    colorSet: true,
    inherits: true,
    createdAt: 3,
    emoji: '💼',
    about: 'The client site',
    slot: 2,
  },
  pages: {
    key: P,
    url: P,
    title: 'Real title',
    name: 'My name for it',
    tagIds: ['t1'],
    note: 'a note',
    quotes: [{ text: 'a sentence', at: 6 }],
    archivedAt: 7,
    keptAt: 5,
    bookmarkId: 'bm',
    createdAt: 4,
    updatedAt: 5,
    retrievals: 6,
    source: 'adopted',
    titleBase: 'Real title',
  },
  reading: {
    key: P,
    status: 'finished',
    addedAt: 7,
    openedAt: 8,
    finishedAt: 9,
    progress: 0.5,
    words: 100,
    keptAt: 10,
    suggested: [{ name: 'x' }],
  },
  stashedGroups: { id: 'g', title: 'G', color: 'red', pageKeys: [P], stashedAt: 11 },
  workspaces: {
    id: 'w',
    name: 'Client',
    key: 'client',
    color: 'cyan',
    include: ['work'],
    exclude: ['later'],
    emoji: '🏗️',
    note: 'Waiting on a review',
    kinds: true,
    steps: [{ id: 's1', url: P, title: 'Page', text: 'Read it' }],
    lastRun: { at: 9, done: 1, total: 1 },
    createdAt: 12,
    updatedAt: 13,
  },
  workspaceLeft: { id: 'w', at: 12, url: P, title: 'Real title' },
  devEnvironments: {
    id: 'e',
    label: 'staging',
    origin: 'https://staging.example.com',
    site: 'localhost:3000',
    createdAt: 14,
  },
  savedPaths: {
    id: 's',
    site: 'localhost:3000',
    name: 'Dashboard',
    path: '/dashboard',
    origin: 'http://localhost:3000',
    params: { view: 'list' },
    tags: ['work'],
    profileId: 'a',
    createdAt: 15,
  },
  refusals: { key: 'https://docs.example/refused', at: 16 },
  queryPresets: { id: 'q', name: 'debug', params: { debug: '1' }, createdAt: 17 },
} as const;

const SETTINGS_SEED = {
  shelf: {
    enabled: true,
    untaggedIdleMs: 43_200_000,
    taggedIdleMs: null,
    warnLeadMs: 3_600_000,
    sweepIntervalMin: 60,
    groups: 'tab',
  },
  tags: { domainSuggestions: false, titleTags: false },
  search: { retrievalCounter: false, weekLine: false, keyTips: false },
  developer: {
    enabled: false,
    autoTags: false,
    subPagesAsOne: false,
    prefixes: ['ENG'],
    providers: { github: false },
  },
  duplicates: { action: 'allow', match: 'exact' },
  groups: {
    suspendCollapsed: '1h',
    workspaceOpen: 'window',
    collapseOthers: true,
    linkByTitle: false,
  },
  memory: { freeThreshold: 0.1, action: 'suspend', tabBudget: 50 },
  lowPower: {
    mode: 'on',
    cpuThreshold: 0.85,
    battery: 'unplugged',
    suspendIdleMin: 30,
    lightenPages: true,
    pauseExtensions: true,
  },
  look: {
    theme: 'porcelain',
    tint: false,
    sort: 'name',
    layout: 'grid',
    pageSort: 'site',
    pageLayout: 'big',
  },
  day: { remindAt: '17:30' },
} satisfies Record<keyof typeof SETTINGS, object>;

describe('everything listed as exported comes back from a round trip', () => {
  it('rows, rules and settings', async () => {
    const from = makeEnv();
    const to = makeEnv();
    try {
      for (const [table, row] of Object.entries(SEED)) await from.db.table(table).add(row);
      await from.db.meta.put({
        key: 'retrievals.weekly',
        value: { v: 1, weeks: { '2026-12-21': 4 }, recent: {} },
      });
      const dayLeft = {
        at: 18,
        note: 'the login bug',
        sessionId: 'theirs',
        tabs: [
          {
            url: P,
            title: 'Real title',
            windowId: 3,
            index: 4,
            groupId: 5,
            group: { title: 'Work', color: 'blue', collapsed: true },
            current: true,
          },
        ],
      };
      await from.db.meta.put({ key: 'day.left', value: dayLeft });
      await from.api.storage.sync.set({ [SETTINGS_KEY]: SETTINGS_SEED });
      await from.sites.ready();
      const made = await from.sites.create({
        pattern: 'docs.example',
        name: 'Docs',
        defaultTags: ['work'],
        // Closing actions are left out of an import (`closers.test.ts`).
        duplicates: { action: 'flag', match: 'exact' },
        shelf: 'slow',
        memory: 'keep-loaded',
        private: false,
        autoTags: false,
        openBeside: true,
        openIn: 'group:read',
        homeUrl: '/inbox',
      });
      await from.sites.setNote(made.rule.id, 'Reference');

      const { json } = await buildExport(from.api, from.db, {
        now: () => 1_800_000_000_000,
        appVersion: '1',
        sites: from.sites,
      });
      const report = await importExport(
        { api: to.api, db: to.db, locks: to.locks, now: to.now, sites: to.sites },
        json,
        { includeSettings: true }
      );
      expect(report).toMatchObject({ ok: true });

      for (const [table, lines] of Object.entries(TABLES)) {
        const seed = SEED[table as keyof typeof SEED] as Record<string, unknown> | undefined;
        if (!seed) continue;
        const [got] = (await to.db.table(table).toArray()) as Array<Record<string, unknown>>;
        for (const [field, line] of Object.entries(lines)) {
          if (line === x) expect(got?.[field], `${table}.${field}`).toEqual(seed[field]);
          else if (field === 'bookmarkId' || field === 'titleBase' || field === 'suggested') {
            expect(got?.[field], `${table}.${field}`).toBeUndefined();
          }
        }
      }
      const { sessionId: _own, ...sentLeft } = dayLeft;
      expect((await to.db.meta.get('day.left'))?.value).toEqual(sentLeft);
      expect(await to.db.authProfiles.count()).toBe(0);
      expect((await to.db.meta.get('retrievals.weekly'))?.value).toMatchObject({
        weeks: { '2026-12-21': 4 },
      });

      await to.sites.ready();
      const rule = to.sites.rules().find((r) => r.pattern === 'docs.example') as SiteRule;
      const [original] = from.sites.rules().filter((r) => r.pattern === 'docs.example');
      for (const [field, line] of Object.entries(SITE_RULE)) {
        const k = field as keyof SiteRule;
        // `updatedAt` travels; a new rule here starts with its creation time.
        if (line !== x) continue;
        expect(original?.[k], k).toBeDefined();
        if (k !== 'updatedAt') expect(rule[k], k).toEqual(original?.[k]);
      }
      expect(JSON.parse(json).sites.at(-1).updatedAt).toBe(original?.updatedAt);
      expect(await to.sites.getNote(rule.id)).toBe('Reference');

      const stored = (await to.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
        string,
        Record<string, unknown>
      >;
      for (const [section, lines] of Object.entries(SETTINGS)) {
        const sent = SETTINGS_SEED[section as keyof typeof SETTINGS] as Record<string, unknown>;
        for (const [field, line] of Object.entries(lines as Record<string, Line>)) {
          const name = `${section}.${field}`;
          // Turning Shelf on closes tabs: it is in the file and is never applied from one.
          if (name === 'shelf.enabled') expect(stored[section]?.[field] ?? false).toBe(false);
          else if (name === 'developer.providers') {
            expect(stored[section]?.[field], name).toMatchObject(sent[field] as object);
          } else if (line === x) expect(stored[section]?.[field], name).toEqual(sent[field]);
          else expect(stored[section]?.[field], name).toBeUndefined();
        }
      }
      expect(JSON.parse(json).settings.lowPower).not.toHaveProperty('lightenPages');
      expect(json).not.toContain('localStorage');
    } finally {
      from.close();
      to.close();
    }
  });
});

describe('export, reset, import, with everything filled in, twice', () => {
  it('gives back every table, rule and setting', async () => {
    const env = makeEnv();
    try {
      const deps = { api: env.api, db: env.db, locks: env.locks, now: env.now, sites: env.sites };
      for (const [table, row] of Object.entries(SEED)) await env.db.table(table).add(row);
      await env.db.meta.put({
        key: 'retrievals.weekly',
        value: { v: 1, weeks: { '2026-12-21': 4 }, recent: {} },
      });
      await env.api.storage.sync.set({ [SETTINGS_KEY]: SETTINGS_SEED });
      await env.sites.ready();
      const made = await env.sites.create({
        pattern: 'docs.example',
        name: 'Docs',
        duplicates: { action: 'jump', match: 'exact' },
        shelf: 'slow',
        openIn: 'group:read',
      });
      await env.sites.setNote(made.rule.id, 'Reference');

      const exportNow = async () => {
        const { json } = await buildExport(env.api, env.db, {
          now: () => 1,
          appVersion: '1',
          sites: env.sites,
        });
        return json;
      };
      /** Every exported field of every table, and the file without what is set on import. */
      const everything = async () => {
        const rows: Record<string, unknown> = {};
        for (const [table, lines] of Object.entries(TABLES)) {
          if (table === 'siteNotes' || !SEED[table as keyof typeof SEED]) continue;
          rows[table] = (await env.db.table(table).toArray()).map((row) =>
            Object.fromEntries(Object.entries(row).filter(([f]) => lines[f] === x))
          );
        }
        return { rows, file: JSON.parse(await exportNow()) };
      };
      const before = await everything();
      // Shelf is never switched on or off by a file.
      before.file.settings.shelf.enabled = false;

      const json = await exportNow();
      for (const round of [1, 2]) {
        await resetData(deps);
        expect(await env.db.tags.count()).toBe(0);
        const report = await importExport(deps, json, { includeSettings: true });
        expect(report, `round ${round}`).toMatchObject({ ok: true });
        expect(await everything(), `round ${round}`).toEqual(before);
        // The same file over what it just made changes nothing and leaves nothing out.
        const again = await importExport(deps, json, { includeSettings: true });
        expect(again).toMatchObject({ ok: true, pagesUnchanged: 1, sitesKept: 0 });
        expect(again).not.toHaveProperty('keptYours');
        expect(again).not.toHaveProperty('savedPathsElsewhere');
        expect(await everything(), `round ${round} again`).toEqual(before);
      }
      // Reset keeps site rules, so the closing one is still the person's own.
      expect(env.sites.rules().find((r) => r.pattern === 'docs.example')?.duplicates?.action).toBe(
        'jump'
      );
    } finally {
      env.close();
    }
  });
});
