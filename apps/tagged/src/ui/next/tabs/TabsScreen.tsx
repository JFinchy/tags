import {
  lazy,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FullSpot } from '../../../background/full-spots';
import type { PaletteCommandItem } from '../../../domain/commands';
import { matchActionKey } from '../../../domain/commands/catalog';
import type { TagColor } from '../../../domain/db';
import type { RankedResult } from '../../../domain/palette';
import { startsAsRequest } from '../../../domain/request/verbs';
import type { LookSettings } from '../../../domain/settings/look-settings';
import type {
  TabListFilter,
  TabListItem,
  TabListSort,
  TabsListResult,
} from '../../../domain/tabs/list';
import { whenOf, withoutDates } from '../../../domain/tabs/when';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import { Icon } from '../icons';
import { captureRowRects, glideRows, MotionController, swingTag } from '../motion';
import { Button, EmptyState, Fav, Menu, type MenuItem, Tag } from '../parts';
import { Held } from '../presenting/Held';
import { many } from '../Screen';
import { detectPlatform } from '../ShortcutsScreen';
import type { PageScreens } from '../settings/kit';
import type { SiteTab } from '../site/SiteScreen';
import type { TrailOf } from '../trail/TrailScreen';
import { useLoad } from '../use-rpc';
import {
  buildTabsHash,
  chipFromWord,
  chipToQueryArg,
  cycleValue,
  DIALOG_FILTER_KEYS,
  EMPTY_FILTER_TEXT,
  FILTER_LABELS,
  formatAge,
  formatWakeTime,
  hideEmpty,
  parseTabsHash,
  readingMinutes,
  renderHighlighted,
  type SearchChip,
  SORT_KEYS,
  searchWordsForHighlight,
  sortLabel,
  type TabsLayout,
  tagNamesFromInput,
} from './helpers';
import { PeekPanel } from './PeekPanel';
import { SelectionBar } from './SelectionBar';
import { TagRack } from './TagRack';
import { VirtualList } from './VirtualList';
import { resultCount, seenDetail, WhenLine } from './WhenLine';
import './tabs.css';

import type { SubModal } from './modals';

const TabsModalHost = lazy(() => import('./modals'));
const TrailScreen = lazy(() => import('../small').then((m) => ({ default: m.TrailScreen })));

const SAVED_PAGE_SIZE = 50;
const MOST_AT_ONCE = 20;
const LAYOUT_KEYS: readonly TabsLayout[] = ['big', 'short', 'grid'];

const openTabIds = (list: readonly TabListItem[]) =>
  list.filter((t) => t.open && t.tabId !== undefined).map((t) => t.tabId as number);

export type TagTarget = Pick<TabListItem, 'url' | 'title' | 'tags'>;

export interface TabsScreenProps {
  surface: PaletteSurface;
  transport: PaletteTransport;
  look?: LookSettings;
  onLook?: (next: LookSettings) => void;
  onOpenFull?: (spot: FullSpot) => Promise<void>;
  onSite?: (tab?: SiteTab) => void;
  loadPages?: () => Promise<PageScreens>;
  onAsk?: (text: string) => void;
  /** Opens the screen that chooses what to show, or starts and stops right away. */
  onPresent?: (choose: boolean) => void;
  /** Everything about a page; without one, about the page Tagged was opened over. */
  onAbout?: (url?: string) => void;
  /** The steps of a workspace. */
  onSteps?: (id: string) => void;
  /** Opens a screen about the day. */
  onDay?: (kind: 'today' | 'day') => void;
  /** The page to tag at once: Tagged was opened with the key for that. */
  tagNow?: TagTarget | undefined;
  /** Taken: coming back to this view must not ask again. */
  onTagNow?: () => void;
  /** The one line for news, above the list. */
  news?: ReactNode;
  onOpenShortcuts: () => void;
  onOpenSettings: () => void;
  onCloseDialog: () => Promise<void>;
  onSwitchWorkspace?: (wsId: string, wsName: string) => Promise<void>;
  /** The workspace the person is in: its pages and tags come first. */
  workspace?: { id: string; name: string; color: TagColor; emoji?: string } | undefined;
  onLeaveWorkspace?: () => void;
  /** `step`: the one in History that Undo takes back. */
  onSaid: (message: string, step?: string) => void;
  /** Its list is behind a screen of its own, or in front again. */
  onInside?: (inside: boolean) => void;
  onOpenWeek?: () => void;
  /** Open Peek on this tab's row. */
  peekAt?: { tabId: number };
  /** It is open: not again when this screen comes back. */
  onPeeked?: () => void;
  onProblem: (message: string) => void;
}

interface PrefixRow {
  id: string;
  title: string;
  detail?: string;
  shortcut?: string;
  run: () => Promise<void>;
}

/**
 * Tabs view for the new interface (`tags-rvhh`, `tags-s46q`, `tags-zhvf`, `tags-zrwy`,
 * `tags-257v`, `tags-hnf9`, `tags-mhr6`, `tags-pukj`, `tags-ozo1`, `tags-ydi2`,
 * plus UI-2 `tags-fhry`, `tags-sl0g`, `tags-yxb3`, `tags-pedc`).
 */
export function TabsScreen({
  surface,
  transport,
  look,
  onLook,
  onOpenFull,
  onSite,
  loadPages,
  onAsk,
  onPresent,
  onAbout,
  onSteps,
  onDay,
  tagNow,
  onTagNow,
  news,
  onOpenShortcuts,
  onCloseDialog,
  onSwitchWorkspace,
  workspace,
  onLeaveWorkspace,
  onSaid,
  onInside,
  onPeeked,
  onOpenWeek,
  peekAt,
  onProblem,
}: TabsScreenProps) {
  const isFull = surface === 'full-tab';
  const isDialog = surface === 'popover';
  const [pageTools, setPageTools] = useState<PageScreens | undefined>();
  useEffect(() => {
    if (!loadPages) return;
    let alive = true;
    loadPages().then(
      (p) => {
        if (alive) setPageTools(p);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [loadPages]);

  const initialHash = useMemo(
    () => (isFull && typeof window !== 'undefined' ? parseTabsHash(window.location.hash) : {}),
    [isFull]
  );

  const [filter, setFilter] = useState<TabListFilter>(initialHash.filter ?? 'all');
  const [query, setQuery] = useState(initialHash.query ?? '');
  const [chips, setChips] = useState<SearchChip[]>([]);
  /** Date words that are meant as words, for as long as they are in the search. */
  const [plainWords, setPlainWords] = useState<string[]>([]);
  const [includedTag, setIncludedTag] = useState<string | undefined>(initialHash.tag);
  const [excludedTags, setExcludedTags] = useState<string[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(initialHash.workspaceId);
  const [includeSaved, setIncludeSaved] = useState<boolean>(initialHash.includeSaved ?? true);
  const [savedLimit, setSavedLimit] = useState(SAVED_PAGE_SIZE);

  /** The dialog shows what is open or what is saved, one at a time. A search finds both. */
  const [side, setSide] = useState<'open' | 'saved'>('open');
  const [everything, setEverything] = useState(false);
  const [allTags, setAllTags] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [anchorId, setAnchorId] = useState<string | undefined>();
  const [peekOpen, setPeekOpen] = useState(false);
  const [hoverTag, setHoverTag] = useState<string | undefined>();
  const [sub, setSub] = useState<SubModal | { kind: 'addlinks' } | { kind: 'trail'; of: TrailOf }>({
    kind: 'none',
  });
  useEffect(() => {
    if (!tagNow) return;
    setSub({ kind: 'tags', targets: [tagNow as TabListItem] });
    onTagNow?.();
  }, [tagNow, onTagNow]);
  const [rowMenu, setRowMenu] = useState<{ item: TabListItem; x: number; y: number } | null>(null);
  const [dragId, setDragId] = useState<string | undefined>();
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [dropWinId, setDropWinId] = useState<number | undefined>();
  const [confirmClose, setConfirmClose] = useState<{
    tabIds: number[];
    token: string;
    message: string;
  } | null>(null);
  const [switchWarn, setSwitchWarn] = useState<{
    id: string;
    name: string;
    summary: string;
  } | null>(null);

  const [prefixRows, setPrefixRows] = useState<PrefixRow[]>([]);
  const [meaningRows, setMeaningRows] = useState<TabListItem[]>([]);
  const [workspaces, setWorkspaces] = useState<
    Array<{
      id: string;
      name: string;
      color?: TagColor;
      count: number;
      steps?: { total: number; done?: number };
    }>
  >([]);

  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => {
    queueMicrotask(() => searchRef.current?.focus());
  }, []);
  const listWrapRef = useRef<HTMLDivElement>(null);
  const motionRef = useRef<MotionController>(new MotionController());
  const seqRef = useRef(0);
  const typingRef = useRef(false);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const sort: TabListSort = (isFull ? look?.pageSort : look?.sort) ?? 'order';
  const layout: TabsLayout = (isFull ? look?.pageLayout : look?.layout) ?? 'short';

  const persistLook = useCallback(
    (patch: { sort?: TabListSort; layout?: TabsLayout }) => {
      const mapped = isFull
        ? {
            ...(patch.sort ? { pageSort: patch.sort } : {}),
            ...(patch.layout ? { pageLayout: patch.layout } : {}),
          }
        : patch;
      if (look && onLook) onLook({ ...look, ...mapped });
      void transport
        .send('settings.set', { section: 'look', patch: mapped })
        .catch(() => undefined);
    },
    [isFull, look, onLook, transport]
  );

  // Focus the search input on open.
  useEffect(() => {
    if (sub.kind === 'none') {
      searchRef.current?.focus();
    }
  }, [sub.kind]);

  // Cancel in-flight motion and typing timer on unmount.
  useEffect(() => {
    const controller = motionRef.current;
    return () => {
      controller.cancelAll();
      if (typingTimerRef.current !== undefined) clearTimeout(typingTimerRef.current);
    };
  }, []);

  // Keep full-page filters in the URL hash so reload and Back/Forward restore state.
  useEffect(() => {
    if (!isFull || typeof window === 'undefined') return;
    const nextHash = buildTabsHash({
      filter,
      query,
      tag: includedTag,
      workspaceId,
      includeSaved,
    });
    if (
      window.location.hash !== nextHash &&
      (!window.location.hash || window.location.hash.startsWith('#tabs'))
    ) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [filter, includeSaved, includedTag, isFull, query, workspaceId]);

  const isPrefix = /^[>@!]/.test(query);
  const searched = withoutDates(query, plainWords);
  const dated = !isPrefix && whenOf(searched, 0) !== undefined;
  const chipArgs = useMemo(() => chips.map(chipToQueryArg), [chips]);

  const plain =
    !query.trim() &&
    chips.length === 0 &&
    !includedTag &&
    excludedTags.length === 0 &&
    !workspaceId;
  const split = !isFull && plain && filter === 'all';
  const inWorkspace = workspace?.id;
  const onlyWorkspace = inWorkspace !== undefined && plain && !everything;

  const listArgs = useMemo(
    () => ({
      filter: split ? side : filter,
      ...(inWorkspace ? { inWorkspace, onlyWorkspace } : {}),
      sort,
      ...(searched && !isPrefix ? { query: searched } : {}),
      ...(chipArgs.length > 0 ? { chips: chipArgs } : {}),
      ...(includedTag ? { tag: includedTag } : {}),
      ...(excludedTags.length > 0 ? { excludeTags: excludedTags } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      includeSaved,
      savedOffset: 0,
      savedLimit,
    }),
    [
      chipArgs,
      excludedTags,
      filter,
      includeSaved,
      includedTag,
      isPrefix,
      inWorkspace,
      onlyWorkspace,
      savedLimit,
      searched,
      side,
      sort,
      split,
      workspaceId,
    ]
  );

  const loaded = useLoad(
    transport,
    'tabs.list',
    ['tabs', 'groups', 'saved', 'sites', 'settings', 'history'],
    listArgs
  );
  const data: TabsListResult | undefined = loaded.value;
  const reload = loaded.load;
  const presenting = data?.presenting === true;
  const when = dated ? whenOf(searched, data?.now ?? Date.now()) : undefined;

  // Load workspace names for sidebar & @ prefix.
  useEffect(() => {
    let alive = true;
    transport.send('workspaces.list', {}).then(
      (res) => {
        if (!alive || !res?.workspaces) return;
        setWorkspaces(
          res.workspaces.map((w) => ({
            id: w.id,
            name: w.name,
            color: w.color,
            count: w.preview.matched.length,
            ...(w.steps ? { steps: w.steps } : {}),
          }))
        );
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport]);

  // Prefix search (>, @, !) and meaning search (stale-response guarded).
  useEffect(() => {
    seqRef.current += 1;
    const seq = seqRef.current;

    if (!query) {
      setPrefixRows([]);
      setMeaningRows([]);
      return;
    }

    if (query.startsWith('>')) {
      const f = query.slice(1).trim();
      transport.send('commands.list', { filter: f }).then(
        (res) => {
          if (seq !== seqRef.current) return;
          const local: PrefixRow[] = [
            ...(onAsk
              ? [
                  {
                    id: 'local:ask',
                    title: 'Do something in your own words',
                    run: async () => onAsk(''),
                  },
                ]
              : []),
            ...(onPresent
              ? [
                  {
                    id: 'local:present',
                    title: presenting ? 'Stop presenting' : 'Start presenting',
                    shortcut: '⌥K',
                    run: async () => onPresent(false),
                  },
                  {
                    id: 'local:present-choose',
                    title: 'Choose what to show while presenting',
                    run: async () => onPresent(true),
                  },
                ]
              : []),
            ...(onAbout
              ? [
                  {
                    id: 'local:about',
                    title: 'Everything about this page',
                    shortcut: '⌥J',
                    run: async () => onAbout(),
                  },
                ]
              : []),
            ...(onSteps && !presenting
              ? workspaces
                  .filter((w) => w.steps)
                  .map((w) => ({
                    id: `local:steps:${w.id}`,
                    title: `${w.steps?.done === undefined ? 'Start' : 'Continue'} ${w.name}`,
                    run: async () => onSteps(w.id),
                  }))
              : []),
            {
              id: 'local:why',
              title: 'Why is this page open?',
              shortcut: '⌥Y',
              run: async () => setSub({ kind: 'trail', of: {} }),
            },
            ...(onOpenWeek
              ? [{ id: 'local:week', title: 'Your week', run: async () => onOpenWeek() }]
              : []),
            ...(onDay
              ? [
                  {
                    id: 'local:today',
                    title: 'What I did today',
                    run: async () => onDay('today'),
                  },
                  { id: 'local:day', title: 'End of day', run: async () => onDay('day') },
                ]
              : []),
            {
              id: 'local:reading',
              title: 'Show to read',
              run: async () => {
                setFilter('reading');
                setQuery('');
              },
            },
            {
              id: 'local:sessions',
              title: 'Earlier sessions',
              run: async () => {
                setSub({ kind: 'sessions' });
                setQuery('');
              },
            },
            {
              id: 'local:pile',
              title: 'Paste a pile of links',
              run: async () => {
                setSub({ kind: 'pile', text: '' });
                setQuery('');
              },
            },
            ...(isFull
              ? []
              : [
                  {
                    id: 'local:full',
                    title: 'Open as a full page',
                    shortcut: '⌥E',
                    run: async () => {
                      await onOpenFull?.('news');
                    },
                  },
                ]),
          ].filter((r) => !f || r.title.toLowerCase().includes(f.toLowerCase()));
          const remote: PrefixRow[] = ((res.commands ?? []) as PaletteCommandItem[]).map((c) => ({
            id: `cmd:${c.id}`,
            title: c.title,
            detail: c.subtitle,
            shortcut: c.hint,
            run: async () => {
              const reply = await transport.send('commands.run', { id: c.id });
              onSaid(reply.summary);
              await reload();
              if (reply.closeSurface && isDialog) await onCloseDialog();
            },
          }));
          setPrefixRows([...local, ...remote]);
        },
        () => undefined
      );
      return;
    }

    if (query.startsWith('@')) {
      const f = query.slice(1).trim().toLowerCase();
      setPrefixRows(
        workspaces
          .filter((w) => !f || w.name.toLowerCase().includes(f))
          .map((w) => ({
            id: `ws:${w.id}`,
            title: `Switch to ${w.name}`,
            detail: `${w.count} pages`,
            run: async () => {
              if (onSwitchWorkspace) {
                await onSwitchWorkspace(w.id, w.name);
                setQuery('');
                await reload();
                return;
              }
              const res = await transport.send('workspaces.switch', { id: w.id });
              if (res.status === 'warn') {
                setSwitchWarn({ id: w.id, name: w.name, summary: res.summary });
                setQuery('');
                return;
              }
              setSwitchWarn(null);
              onSaid(res.summary ?? `Switched to ${w.name}.`);
              setQuery('');
              await reload();
            },
          }))
      );
      return;
    }

    if (query.startsWith('!')) {
      const f = query.slice(1).trim();
      transport.send('dev.list', { filter: f }).then(
        (res) => {
          if (seq !== seqRef.current) return;
          setPrefixRows(
            (res.items ?? []).map((it) => ({
              id: `dev:${it.kind}:${it.id}`,
              title: it.name,
              detail: it.detail,
              run: async () => {
                const reply = await transport.send('dev.run', { kind: it.kind, id: it.id });
                onSaid(reply.summary);
                setQuery('');
                if (isDialog) await onCloseDialog();
              },
            }))
          );
        },
        () => undefined
      );
      return;
    }

    setPrefixRows([]);
    if (query.trim().length >= 3 && !dated) {
      transport.send('meaning.query', { input: query, chips: chipArgs }).then(
        (res) => {
          if (seq !== seqRef.current) return;
          const mapped = ((res?.results ?? []) as RankedResult[]).flatMap((r): TabListItem[] => {
            if (r.kind === 'workspace') return [];
            const isTab = r.kind === 'tab';
            const url = isTab ? r.tab.url : r.page.url;
            if (!url) return [];
            let site = '';
            try {
              site = new URL(url).host;
            } catch {
              site = '';
            }
            const title = isTab ? r.tab.title : r.page.title;
            return [
              {
                id: isTab ? `tab:${r.tab.id}` : `saved:${r.key}`,
                kind: isTab ? 'tab' : 'saved',
                ...(isTab ? { tabId: r.tab.id } : {}),
                key: r.key,
                url,
                title: title || url,
                site,
                open: isTab,
                tags: r.tagNames,
                workspaceIds: [],
                lastUsed: 0,
              },
            ];
          });
          setMeaningRows(mapped);
        },
        () => undefined
      );
    } else {
      setMeaningRows([]);
    }
  }, [
    chipArgs,
    dated,
    isDialog,
    isFull,
    onCloseDialog,
    onOpenFull,
    onAbout,
    onSteps,
    onAsk,
    onDay,
    onPresent,
    presenting,
    onSaid,
    onSwitchWorkspace,
    query,
    reload,
    transport,
    onOpenWeek,
    workspaces,
  ]);

  const openItems = useMemo(() => (Array.isArray(data?.open) ? data.open : []), [data]);
  const savedItems = useMemo(() => (Array.isArray(data?.saved) ? data.saved : []), [data]);
  const tagSlots = useMemo(() => (Array.isArray(data?.tagSlots) ? data.tagSlots : []), [data]);
  const winList = useMemo(() => (Array.isArray(data?.windows) ? data.windows : []), [data]);

  const items = useMemo<TabListItem[]>(() => {
    if (!data || isPrefix) return [];
    const { front } = data;
    const all = [...openItems, ...savedItems];
    const combined = split && front ? [front, ...all.filter((it) => it.id !== front.id)] : all;
    if (meaningRows.length === 0) return combined;
    const seen = new Set(combined.map((it) => it.key));
    const extras = meaningRows.filter((it) => !seen.has(it.key));
    return [...combined, ...extras];
  }, [data, isPrefix, meaningRows, openItems, savedItems, split]);

  // Prune stale selections when tabs close beneath us.
  useEffect(() => {
    if (!data) return;
    const liveIds = new Set(
      [...openItems, ...savedItems, ...(data.front ? [data.front] : [])].map((it) => it.id)
    );
    setSelectedIds((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((id) => liveIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [data, openItems, savedItems]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleSelected = useMemo(
    () => items.filter((it) => selectedSet.has(it.id)),
    [items, selectedSet]
  );
  const unseenCount = selectedIds.length - visibleSelected.length;

  const listLen = isPrefix ? prefixRows.length : items.length;
  const safeActiveIndex = listLen === 0 ? 0 : Math.max(0, Math.min(activeIndex, listLen - 1));
  const activeItem = items[safeActiveIndex];
  useEffect(() => {
    if (!peekAt) return;
    const at = items.findIndex((it) => it.tabId === peekAt.tabId);
    if (at < 0) return;
    setActiveIndex(at);
    setPeekOpen(true);
    onPeeked?.();
  }, [peekAt, items, onPeeked]);
  // The mark goes along with a tab that is moved by keys, in the same step as the new list.
  const moved = useRef<number>(undefined);
  const moving = useRef(false);
  useLayoutEffect(() => {
    const at = items.findIndex((it) => it.open && it.tabId === moved.current);
    if (at >= 0) setActiveIndex(at);
  }, [items]);
  const targets = useMemo<TabListItem[]>(() => {
    if (visibleSelected.length > 0) return visibleSelected;
    if (activeItem) return [activeItem];
    return [];
  }, [activeItem, visibleSelected]);

  // Create offers when typing non-prefix text (`tags-pukj`).
  const seen = useMemo(() => (dated ? (data?.seen ?? []) : []), [data, dated]);
  const canCreate = !dated && Boolean(query.trim()) && !isPrefix && !query.trim().startsWith('-');
  const createOffers = useMemo(() => {
    if (dated)
      return seen.map((p) => ({
        id: `seen:${p.key}`,
        title: p.title,
        sub: seenDetail(p, data?.now ?? 0),
        run: async () => {
          const { id, windowId, tabIndex } = p;
          try {
            onSaid(
              (await transport.send('snapshots.restoreTab', { id, windowId, tabIndex })).summary
            );
            if (isDialog) await onCloseDialog();
            else await reload();
          } catch {
            onProblem('Could not open that page.');
          }
        },
      }));
    if (!canCreate) return [];
    const raw = query.trim();
    const label = raw.replace(/^#+/, '');
    const names = tagNamesFromInput(raw);
    const offers: Array<{ id: string; title: string; sub: string; run: () => Promise<void> }> = [];
    if (onAsk && startsAsRequest(raw)) {
      offers.push({
        id: 'make:ask',
        title: `Do this: “${raw}”`,
        sub: 'Shows what would change first',
        run: async () => onAsk(raw),
      });
    }
    const who =
      targets.length === 0
        ? 'your pages'
        : targets.length === 1
          ? `“${targets[0]!.title}”`
          : `${targets.length} pages`;
    if (names.length > 0 && targets.length > 0) {
      offers.push({
        id: 'make:tag',
        title: `Create and add ${names.map((n) => `#${n}`).join(' ')}`,
        sub: `to ${who}`,
        run: async () => {
          for (const t of targets) {
            await transport.send('tags.tagPage', {
              url: t.url,
              title: t.title,
              tags: [...new Set([...t.tags, ...names])],
            });
          }
          setQuery('');
          onSaid(`Added ${names.map((n) => `#${n}`).join(' ')}.`);
          await reload();
        },
      });
    }
    if (!raw.includes(',') && !raw.startsWith('#')) {
      if (targets.some((t) => t.open)) {
        offers.push({
          id: 'make:group',
          title: `Create tab group “${label}”`,
          sub: `with ${who}`,
          run: async () => {
            setSub({ kind: 'group', targets: targets.filter((t) => t.open), initialName: label });
          },
        });
      }
      offers.push({
        id: 'make:space',
        title: `Create workspace “${label}”`,
        sub: `with ${who}`,
        run: async () => {
          setSub({ kind: 'space', targets, initialName: label });
        },
      });
    }
    return offers;
  }, [
    canCreate,
    data,
    dated,
    isDialog,
    onAsk,
    onCloseDialog,
    onProblem,
    onSaid,
    query,
    reload,
    seen,
    targets,
    transport,
  ]);

  const openItem = useCallback(
    async (item: TabListItem) => {
      try {
        await transport.send('results.open', {
          target:
            item.open && item.tabId !== undefined
              ? { kind: 'tab', tabId: item.tabId }
              : { kind: 'archive', key: item.key },
        });
        if (isDialog) await onCloseDialog();
      } catch {
        onProblem('Could not open that page.');
      }
    },
    [isDialog, onCloseDialog, onProblem, transport]
  );

  /** All of them; the first one ends up in front. */
  const openAll = useCallback(
    async (list: readonly TabListItem[]) => {
      const [first, ...rest] = list;
      if (!first) return;
      const saved = rest.filter((it) => !it.open);
      if (saved.length >= MOST_AT_ONCE)
        return onProblem(`Select ${MOST_AT_ONCE} saved pages or fewer to open them together.`);
      let missed = 0;
      for (const it of saved) {
        await transport
          .send('results.open', { target: { kind: 'archive', key: it.key } })
          .catch(() => {
            missed += 1;
          });
      }
      if (missed > 0) onProblem(`Could not open ${many(missed, 'page')}.`);
      await openItem(first);
    },
    [onProblem, openItem, transport]
  );

  const toggleSelect = useCallback(
    (item: TabListItem, idx: number, shift: boolean) => {
      const from = shift && anchorId ? items.findIndex((it) => it.id === anchorId) : -1;
      if (from >= 0) {
        const [a, b] = from < idx ? [from, idx] : [idx, from];
        const range = items.slice(a, b + 1).map((it) => it.id);
        setSelectedIds((prev) => [...new Set([...prev, ...range])]);
      } else {
        setSelectedIds((prev) =>
          prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
        );
      }
      setAnchorId(item.id);
    },
    [anchorId, items]
  );

  const toggleTagOnTargets = useCallback(
    async (tagName: string) => {
      if (targets.length === 0) return;
      const listEl = listWrapRef.current;
      const prev = listEl ? captureRowRects(listEl) : undefined;
      const allHave = targets.every((t) => t.tags.includes(tagName));
      try {
        const res = await transport.send('tabs.toggleTag', {
          pages: targets.map((t) => ({ url: t.url, title: t.title })),
          tag: tagName,
          remove: allHave,
        });
        onSaid(res.summary);
        await reload();
        if (listEl && prev) {
          requestAnimationFrame(() => {
            glideRows(motionRef.current, listEl, prev, { typing: typingRef.current });
            if (!allHave) {
              const chip = listEl.querySelector(`[data-part="tag"][data-n="${tagName}"]`);
              swingTag(motionRef.current, tagName, chip, { typing: typingRef.current });
            }
          });
        }
      } catch {
        onProblem('Could not update tags.');
      }
    },
    [onProblem, onSaid, reload, targets, transport]
  );

  const runTabOp = useCallback(
    async (
      list: readonly TabListItem[],
      op: 'stash.tabs' | 'tabs.suspend' | 'tabs.close',
      failMsg: string,
      opts?: { skipActive?: boolean; confirmToken?: string }
    ) => {
      const tabIds = openTabIds(opts?.skipActive ? list.filter((t) => !t.active) : list);
      if (tabIds.length === 0) {
        if (op === 'stash.tabs') onSaid('Only open tabs can be saved and closed.');
        return;
      }
      try {
        const res =
          op === 'tabs.close'
            ? await transport.send('tabs.close', {
                tabIds,
                ...(opts?.confirmToken ? { confirm: opts.confirmToken } : {}),
              })
            : await transport.send(op, { tabIds });
        if ('confirm' in res && res.confirm) {
          setConfirmClose({ tabIds, token: res.confirm.token, message: res.confirm.message });
          return;
        }
        if (op === 'tabs.close') setConfirmClose(null);
        setSelectedIds([]);
        onSaid(res.summary);
        await reload();
      } catch {
        onProblem(failMsg);
      }
    },
    [onProblem, onSaid, reload, transport]
  );

  const runRpc = useCallback(
    <T extends { summary: string }>(p: Promise<T>, failMsg: string, after?: () => void) => {
      void p
        .then((r) => {
          after?.();
          onSaid(r.summary);
          return reload();
        })
        .catch(() => onProblem(failMsg));
    },
    [onProblem, onSaid, reload]
  );

  const inside = sub.kind !== 'none';
  useEffect(() => {
    onInside?.(inside);
    return () => onInside?.(false);
  }, [inside, onInside]);
  const closeSub = useCallback(() => setSub({ kind: 'none' }), []);
  useEffect(() => {
    if (!inside) return;
    // Before the frame, which would close the whole dialog, and after the fields and lists.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      closeSub();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [inside, closeSub]);
  const showTrail = useCallback(
    (it?: TabListItem) =>
      setSub({
        kind: 'trail',
        of: it ? { url: it.url, ...(it.tabId === undefined ? {} : { tabId: it.tabId }) } : {},
      }),
    []
  );

  const saveAndClose = useCallback(
    (list: readonly TabListItem[]) =>
      runTabOp(list, 'stash.tabs', 'Could not save and close those tabs.'),
    [runTabOp]
  );
  const closeTabs = useCallback(
    (list: readonly TabListItem[], confirmToken?: string) =>
      runTabOp(list, 'tabs.close', 'Could not close those tabs.', { confirmToken }),
    [runTabOp]
  );
  const toggleSleep = useCallback(
    (list: readonly TabListItem[]) =>
      runTabOp(list, 'tabs.suspend', 'Could not suspend those tabs.', { skipActive: true }),
    [runTabOp]
  );

  const toggleReading = useCallback(
    async (list: readonly TabListItem[]) => {
      if (list.length === 0) return;
      try {
        const allUnread = list.every((t) => t.reading?.status === 'unread');
        if (allUnread) {
          const res = await transport.send('reading.status', {
            keys: list.map((t) => t.key),
            status: 'finished',
          });
          onSaid(res.summary);
        } else {
          const res = await transport.send('reading.add', {
            tabIds: openTabIds(list),
            keys: list.filter((t) => !t.open).map((t) => t.key),
          });
          onSaid(res.summary);
        }
        setSelectedIds([]);
        await reload();
      } catch {
        onProblem('Could not update To read.');
      }
    },
    [onProblem, onSaid, reload, transport]
  );

  const copyLinks = useCallback(
    async (list: readonly TabListItem[], markdown: boolean) => {
      const text = markdown
        ? list.map((t) => `[${t.title}](${t.url})`).join('\n')
        : list.map((t) => t.url).join('\n');
      try {
        await navigator.clipboard.writeText(text);
        onSaid(`Copied ${list.length} ${list.length === 1 ? 'link' : 'links'}.`);
      } catch {
        onProblem('Could not copy to clipboard.');
      }
    },
    [onProblem, onSaid]
  );

  const nudgeRow = useCallback(
    async (step: number) => {
      // In tab order: this page is listed first, but that is not where it is.
      const next = openItems[openItems.findIndex((it) => it.id === activeItem?.id) + step];
      if (
        moving.current ||
        sort !== 'order' ||
        filter === 'reading' ||
        !activeItem?.open ||
        activeItem.tabId === undefined ||
        // Past the ends of its window, or of the pinned tabs, there is nowhere to go.
        !next?.open ||
        next.windowId !== activeItem.windowId ||
        !next.pinned !== !activeItem.pinned
      )
        return;
      moving.current = true;
      moved.current = activeItem.tabId;
      await transport
        .send('tabs.reorder', {
          tabIds: [activeItem.tabId],
          windowId: activeItem.windowId ?? 0,
          index: next.index ?? 0,
        })
        .then(reload)
        .catch(() => undefined);
      moving.current = false;
    },
    [activeItem, filter, openItems, reload, sort, transport]
  );

  const showSide = useCallback(
    (next: 'open' | 'saved') => {
      if (next !== side) {
        setSide(next);
        setActiveIndex(1);
      }
      focusSearch();
    },
    [focusSearch, side]
  );
  const openSmall = useCallback(
    (it: TabListItem) =>
      runRpc(
        transport.send('tabs.smallWindow', { key: it.key, url: it.url }),
        'Could not open that page in a small window.'
      ),
    [runRpc, transport]
  );
  const offered = workspace && !allTags ? data?.offeredTags : undefined;
  const within = useMemo(
    () => (workspace && offered ? { name: workspace.name, tags: offered } : undefined),
    [offered, workspace]
  );
  const addTagsTo = useCallback(
    (list: TabListItem[]) => setSub({ kind: 'tags', targets: list, ...(within ? { within } : {}) }),
    [within]
  );

  // Keyboard navigation across the Tabs list.
  useEffect(() => {
    if (sub.kind !== 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      // A menu has moved to its next item, for example.
      if (e.defaultPrevented) return;
      const { altKey, code, key } = e;
      if (!altKey) moved.current = undefined;
      const target = e.target as HTMLElement | null;
      const inSearch = target === searchRef.current;
      const on = (what: string) => !inSearch && target?.closest?.(what);
      if (on('input:not([type="checkbox"]), textarea, select')) return;
      // A button that has the focus is pressed by these keys, and a box is ticked by Space.
      const button = on('button, a, summary, [role="menuitem"]');
      if (!altKey && (button ? /^(Enter| )$/.test(key) : key === ' ' && on('input'))) return;

      if (key === 'Escape') {
        if (!rowMenu && !peekOpen && selectedIds.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (rowMenu) setRowMenu(null);
        else if (peekOpen) setPeekOpen(false);
        else return setSelectedIds([]);
        focusSearch();
        return;
      }

      if (matchActionKey(e, { platform: detectPlatform() })?.id === 'open-menu') {
        e.preventDefault();
        // What is ticked comes first, as for every other key. Pressed again, it closes.
        const more = (where: string) => document.querySelector<HTMLElement>(where);
        if (rowMenu) setRowMenu(null);
        else (more('[data-more]') ?? more('[data-on] [data-part="row-more"]'))?.click();
        return;
      }

      const step = { ArrowDown: 1, ArrowUp: -1 }[key];
      if (step && !altKey) {
        e.preventDefault();
        // On from a button too, so that Enter then opens a page.
        if (button) focusSearch();
        const max = isPrefix ? prefixRows.length - 1 : items.length + createOffers.length - 1;
        setActiveIndex((i) => Math.max(0, Math.min(max, i + step)));
        return;
      }

      // Space toggles Peek when search is empty (or focus is outside the search field).
      // When typing inside a non-empty search box, Space still types a normal space.
      if (
        split &&
        /^Arrow(Left|Right)$/.test(key) &&
        layout !== 'grid' &&
        (inSearch || target?.closest?.('.sides')) &&
        !(altKey || e.metaKey || e.ctrlKey || e.shiftKey)
      ) {
        e.preventDefault();
        showSide(key === 'ArrowLeft' ? 'open' : 'saved');
        return;
      }

      if (code === 'Space' && !altKey && !e.metaKey && !e.ctrlKey && (!inSearch || query === '')) {
        if (!isPrefix && activeItem) {
          e.preventDefault();
          if (e.shiftKey) openSmall(activeItem);
          else setPeekOpen((o) => !o);
        }
        return;
      }

      if (key === 'Enter' && !altKey && !e.shiftKey) {
        const row = isPrefix
          ? prefixRows[safeActiveIndex]
          : createOffers[activeIndex - items.length];
        const item = !isPrefix && activeItem;
        if (row || item || visibleSelected.length > 0) e.preventDefault();
        if (row) void row.run();
        else if (visibleSelected.length > 0) void openAll(visibleSelected);
        else if (item) void openItem(item);
        return;
      }

      if (altKey && !e.metaKey && !e.ctrlKey) {
        // With Shift it switches workspaces, which the frame does.
        if (/^Digit[1-9]$/.test(code) && !e.shiftKey) {
          const slot = tagSlots.find((s) => s.slot === Number(code[5]));
          if (slot) {
            e.preventDefault();
            void toggleTagOnTargets(slot.name);
          } else if (presenting) onSaid('Not shown while you present.');
          return;
        }
        const stop = (fn: () => void) => {
          e.preventDefault();
          fn();
        };
        if (code === 'Enter' && activeItem)
          return stop(() => {
            toggleSelect(activeItem, activeIndex, false);
            setActiveIndex((i) => Math.min(items.length - 1, i + 1));
          });
        if (step) return stop(() => void nudgeRow(step));
        if (code === 'KeyO')
          return stop(() => {
            const next = cycleValue(SORT_KEYS, sort);
            persistLook({ sort: next });
            onSaid(`Sorted by ${sortLabel(next, filter).toLowerCase()}`);
          });
        if (code === 'KeyV')
          return stop(() => persistLook({ layout: cycleValue(LAYOUT_KEYS, layout) }));
        if (code === 'KeyA') return stop(() => setSelectedIds(items.map((it) => it.id)));
        const first = targets[0];
        if (code === 'KeyJ' && onAbout)
          return stop(() => onAbout(isPrefix ? undefined : first?.url));
        if (code === 'KeyY') return stop(() => showTrail(first));
        if (!first) return;
        if (code === 'KeyL') return stop(() => addTagsTo(targets));
        if (code === 'KeyG')
          return stop(() => setSub({ kind: 'group', targets: targets.filter((t) => t.open) }));
        if (code === 'KeyS') return stop(() => void saveAndClose(targets));
        if (code === 'KeyX')
          return stop(() => {
            if (targets.some((t) => t.open)) void closeTabs(targets);
            else onSaid('Only open tabs can be closed.');
          });
        if (code === 'KeyC') return stop(() => void copyLinks(targets, false));
        if (code === 'KeyM') return stop(() => void copyLinks(targets, true));
        if (code === 'KeyW') return stop(() => setSub({ kind: 'space', targets }));
        if (code === 'KeyI' && onSite) return stop(() => onSite('rules'));
        if (code === 'KeyQ' && first.tabId !== undefined && first.audible)
          return stop(() =>
            runRpc(
              transport.send('tabs.mute', { tabId: first.tabId!, muted: !first.muted }),
              'Could not update mute state.'
            )
          );
        if (code === 'KeyZ') return stop(() => setSub({ kind: 'snooze', targets }));
        if (code === 'KeyR') return stop(() => void toggleReading(targets));
        if (code === 'KeyF') return stop(() => void toggleSleep(targets));
        if (code === 'KeyN') return stop(() => setSub({ kind: 'meta', item: first }));
        if (code === 'KeyP' && first.open && first.tabId !== undefined)
          return stop(() =>
            runRpc(
              transport.send('tabs.pin', { tabId: first.tabId!, pinned: !first.pinned }),
              'Could not update pin state.'
            )
          );
        if (code === 'KeyB')
          return stop(() =>
            runRpc(
              transport.send(
                'layouts.openBeside',
                first.open && first.tabId !== undefined
                  ? { tabId: first.tabId }
                  : { key: first.key }
              ),
              'Could not open side by side.'
            )
          );
      }
    };
    // Below the frame's own on `window`, so that Escape clears what is ticked before it closes all.
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    activeIndex,
    activeItem,
    addTagsTo,
    closeTabs,
    copyLinks,
    onSite,
    openAll,
    openSmall,
    showSide,
    split,
    visibleSelected,
    createOffers,
    tagSlots,
    filter,
    isPrefix,
    items,
    layout,
    nudgeRow,
    onAbout,
    onSaid,
    openItem,
    peekOpen,
    persistLook,
    prefixRows,
    query,
    rowMenu,
    runRpc,
    safeActiveIndex,
    saveAndClose,
    selectedIds.length,
    sort,
    presenting,
    sub.kind,
    targets,
    toggleReading,
    toggleSelect,
    toggleSleep,
    toggleTagOnTargets,
    transport,
    focusSearch,
    showTrail,
  ]);

  const words = useMemo(() => (dated ? [] : searchWordsForHighlight(query)), [dated, query]);
  const tagColors = data?.tagColors ?? {};
  const counts = data?.counts ?? {
    all: 0,
    open: 0,
    saved: 0,
    reading: 0,
    untagged: 0,
    dup: 0,
    idle: 0,
    asleep: 0,
    pinned: 0,
    snoozed: 0,
    finished: 0,
    quotes: 0,
    archived: 0,
  };

  /** This page is on top, outside the list that scrolls. */
  const pinned = split && data?.front !== undefined;
  const canReorder = sort === 'order' && filter !== 'reading' && !query && chips.length === 0;

  const renderRow = (item: TabListItem, idx: number) => {
    const highlighted = idx === safeActiveIndex;
    const selected = selectedSet.has(item.id);
    const dimmed = hoverTag !== undefined && !item.tags.includes(hoverTag);
    const mins = readingMinutes(item);
    const titleParts = renderHighlighted(item.title, words);
    const dragCls =
      dropTarget?.id === item.id ? (dropTarget.after ? 'drag-after' : 'drag-before') : '';
    const ageText = item.snooze
      ? item.snooze.failed
        ? 'Could not wake'
        : `Until ${item.snooze.until ?? formatWakeTime(item.snooze.wakeAt)}`
      : formatAge(item, data?.now ?? Date.now());

    return (
      <li
        key={item.id}
        className={[
          'row',
          layout === 'big' ? 'big' : '',
          highlighted ? 'on' : '',
          selected ? 'picked' : '',
          selectedIds.length > 0 ? 'picking' : '',
          dimmed ? 'dim' : '',
          dragCls,
        ]
          .filter(Boolean)
          .join(' ')}
        data-part="row"
        data-tab={item.id}
        data-on={highlighted ? '' : undefined}
        data-selected={selected ? 'true' : 'false'}
        tabIndex={-1}
        draggable={canReorder && item.open}
        onDragStart={() => setDragId(item.id)}
        onDragEnd={() => {
          setDragId(undefined);
          setDropTarget(null);
          setDropWinId(undefined);
        }}
        onDragOver={(e) => {
          if (!canReorder || !dragId || dragId === item.id || !item.open) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          setDropTarget({ id: item.id, after: e.clientY > rect.top + rect.height / 2 });
        }}
        onDrop={(e) => {
          if (!canReorder || !dragId || dragId === item.id || !item.open) return;
          e.preventDefault();
          const dragged = items.find((it) => it.id === dragId);
          setDragId(undefined);
          setDropTarget(null);
          if (!dragged?.open || dragged.tabId === undefined || item.windowId === undefined) return;
          const targetIdx = (item.index ?? 0) + (dropTarget?.after ? 1 : 0);
          void transport
            .send('tabs.reorder', {
              tabIds: [dragged.tabId],
              windowId: item.windowId,
              index: targetIdx,
            })
            .then(() => reload())
            .catch(() => onProblem('Could not reorder tab.'));
        }}
        onClick={(e: ReactMouseEvent) => {
          setActiveIndex(idx);
          toggleSelect(item, idx, e.shiftKey);
        }}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && e.key === 'Enter') void openItem(item);
        }}
        onDoubleClick={() => void openItem(item)}
        onContextMenu={(e) => {
          e.preventDefault();
          setActiveIndex(idx);
          setRowMenu({ item, x: e.clientX, y: e.clientY });
        }}
      >
        <div className="lead">
          <Fav site={item.site} url={item.url} own={item.favIconUrl} part="row-icon" />
          <input
            type="checkbox"
            className="cb"
            data-part="row-check"
            checked={selected}
            aria-label={`Select ${item.title}`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) =>
              toggleSelect(item, idx, e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey)
            }
          />
        </div>

        <div className="what">
          <b data-part="row-title" dir="auto">
            {item.pinned ? <Icon name="pin" /> : null}
            {item.audible ? <Icon name="sound" /> : null}
            {item.asleep ? <Icon name="leaf" /> : null}
            <span className="t">
              {titleParts.map((part) => {
                const k = `${part.mark ? 'm' : 't'}:${part.text}`;
                return part.mark ? (
                  <mark key={k}>{part.text}</mark>
                ) : (
                  <span key={k}>{part.text}</span>
                );
              })}
            </span>
          </b>
          <small data-part="row-detail" dir="auto">
            {item.site}
            {item.workLabel ? ` · ${item.workLabel}` : ''}
            {!item.open && !item.snooze ? ' · saved' : ''}
            {item.asleep ? ' · suspended' : ''}
          </small>
          {layout !== 'short' && item.note ? (
            <span className="note-text" data-part="row-note" dir="auto">
              {item.note}
            </span>
          ) : null}
        </div>

        {(() => {
          const badges: Array<[string, string?]> = [];
          if (item.archived && filter !== 'archived') badges.push(['Archived']);
          if (item.quotes) badges.push([many(item.quotes, 'quote')]);
          if (item.duplicate) badges.push([item.duplicateCount === 2 ? 'twice' : 'Duplicate']);
          if (item.heavy) badges.push(['idle, memory is low']);
          if (item.reading?.status === 'unread' && mins !== undefined)
            badges.push([`${mins} min read`]);
          if (item.reading?.status === 'finished') badges.push(['Read']);
          if (item.group) badges.push([item.group.title, `fill c-${item.group.color}`]);
          if (!item.open && !item.snooze && !item.archived && !split) badges.push(['Saved']);
          if (item.snooze?.failed) badges.push(['Could not wake']);
          return badges.map(([label, extra]) => (
            <span key={label} className={extra ? `badge ${extra}` : 'badge'} data-part="badge">
              {label}
            </span>
          ));
        })()}

        {item.tags.length > 0 ? (
          <div className="tags" data-part="row-tags">
            {(isFull ? item.tags : item.tags.slice(0, 2)).map((name) => (
              <Tag key={name} name={name} color={tagColors[name]} size="sm" />
            ))}
            {!isFull && item.tags.length > 2 ? <small>+{item.tags.length - 2}</small> : null}
          </div>
        ) : null}

        {item.snooze ? (
          <span className="row-actions">
            <Button
              onClick={(e) => {
                e.stopPropagation();
                runRpc(
                  transport.send('snooze.wakeNow', { id: item.snooze!.id }),
                  'Could not wake that tab.'
                );
              }}
            >
              Wake now
            </Button>
            <Button
              onClick={(e) => {
                e.stopPropagation();
                runRpc(
                  transport.send('snooze.cancel', { id: item.snooze!.id }),
                  'Could not cancel snooze.'
                );
              }}
            >
              Cancel
            </Button>
          </span>
        ) : null}

        {ageText ? (
          <span
            className={`meta${item.idle || item.snooze?.failed ? ' late' : ''}`}
            data-part="row-age"
          >
            {ageText}
          </span>
        ) : null}

        <button
          type="button"
          className="icon"
          data-part="row-more"
          aria-label={`More for ${item.title}`}
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            setActiveIndex(idx);
            setRowMenu({ item, x: rect.left, y: rect.bottom });
          }}
        >
          <Icon name="more" />
        </button>
      </li>
    );
  };

  if ((sub.kind === 'sessions' || sub.kind === 'pile' || sub.kind === 'trail') && presenting)
    return <Held onBack={closeSub} />;

  // Sub-screens (single lazy chunk keeps the dialog small)
  if (sub.kind === 'addlinks') {
    const AddLinks = pageTools?.AddLinksScreen;
    if (AddLinks) {
      return (
        <AddLinks
          transport={transport}
          onBack={() => setSub({ kind: 'none' })}
          onDone={(msg) => {
            setSub({ kind: 'none' });
            onSaid(msg);
            void reload();
          }}
        />
      );
    }
    return (
      <section className="panel" data-part="panel" aria-label="Add links">
        <p className="soft">Add links opens in the full page.</p>
        <div className="panel-actions">
          <Button variant="go" onClick={() => void onOpenFull?.('news')}>
            Open full page
          </Button>
          <Button onClick={() => setSub({ kind: 'none' })}>Back</Button>
        </div>
      </section>
    );
  }
  if (sub.kind === 'trail') {
    return (
      <Suspense>
        <TrailScreen
          transport={transport}
          of={sub.of}
          onBack={closeSub}
          onOpened={() => {
            if (isDialog) void onCloseDialog();
          }}
          onSpace={(pages) => setSub({ kind: 'space', targets: pages })}
          onSaveAndClose={saveAndClose}
          onPin={(tabId) =>
            transport.send('tabs.pin', { tabId, pinned: true }).then(
              (r) => onSaid(r.summary),
              () => onProblem('Could not update pin state.')
            )
          }
          onProblem={onProblem}
        />
      </Suspense>
    );
  }
  if (sub.kind !== 'none') {
    const done = (msg: string, clear = false, step?: string) => {
      closeSub();
      if (clear) setSelectedIds([]);
      onSaid(msg, step);
      void reload();
    };
    return (
      <Suspense>
        <TabsModalHost
          sub={sub}
          transport={transport}
          onBack={closeSub}
          onDone={done}
          onSaid={onSaid}
          onGithub={() => void onOpenFull?.('github')}
          onGroupOrSpace={async (mode, name, color, list) => {
            if (mode === 'group') {
              const res = await transport.send('tabs.group', {
                tabIds: openTabIds(list),
                title: name,
                color,
              });
              done(res.summary, true);
            } else {
              const tagName = tagNamesFromInput(name)[0] ?? name.toLowerCase();
              for (const t of list) {
                await transport.send('tags.tagPage', {
                  url: t.url,
                  title: t.title,
                  tags: [...new Set([...t.tags, tagName])],
                });
              }
              await transport.send('workspaces.save', {
                name,
                color,
                include: [tagName],
                exclude: [],
              });
              setQuery('');
              done(`Made workspace “${name}”.`, true);
            }
          }}
        />
      </Suspense>
    );
  }

  const mi = (
    id: string,
    label: string,
    shortcut: string,
    onSelect: () => void,
    danger?: boolean
  ): MenuItem => ({ id, label, shortcut, onSelect, ...(danger ? { danger } : {}) });
  const rm = rowMenu?.item;
  const rowMenuItems: MenuItem[] = rm
    ? [
        mi('open', 'Open', '↵', () => void openItem(rm)),
        mi('peek', 'Peek', 'space', () => setPeekOpen(true)),
        ...(/^https?:/.test(rm.url)
          ? [mi('small', 'Open in a small window', '⇧space', () => openSmall(rm))]
          : []),
        ...(onAbout ? [mi('about', 'Everything about this', 'J', () => onAbout(rm.url))] : []),
        mi('tags', 'Add tags', 'L', () => addTagsTo([rm])),
        mi(
          'read',
          rm.reading?.status === 'unread' ? 'Mark as read' : 'Read later',
          'R',
          () => void toggleReading([rm])
        ),
        mi('snooze', 'Snooze', 'Z', () => setSub({ kind: 'snooze', targets: [rm] })),
        mi('meta', 'Rename or add a note', 'N', () => setSub({ kind: 'meta', item: rm })),
        ...(rm.open && rm.tabId !== undefined
          ? [
              mi('pin', rm.pinned ? 'Unpin' : 'Pin', 'P', () =>
                runRpc(
                  transport.send('tabs.pin', { tabId: rm.tabId!, pinned: !rm.pinned }),
                  'Could not update pin state.'
                )
              ),
              mi('sleep', rm.asleep ? 'Wake' : 'Suspend', 'F', () => void toggleSleep([rm])),
              ...(rm.audible
                ? [
                    mi('mute', rm.muted ? 'Unmute' : 'Mute', 'Q', () =>
                      runRpc(
                        transport.send('tabs.mute', { tabId: rm.tabId!, muted: !rm.muted }),
                        'Could not update mute state.'
                      )
                    ),
                  ]
                : []),
            ]
          : []),
        mi('why', 'Why is this open?', 'Y', () => showTrail(rm)),
        mi('beside', 'Open beside this page', 'B', () =>
          runRpc(
            transport.send(
              'layouts.openBeside',
              rm.open && rm.tabId !== undefined ? { tabId: rm.tabId } : { key: rm.key }
            ),
            'Could not open side by side.'
          )
        ),
        mi('copy', 'Copy link', 'C', () => void copyLinks([rm], false)),
        mi('site', 'Rules for this site', 'I', () => onSite?.('rules')),
        ...(rm.open
          ? [
              mi('save', 'Save and close', 'S', () => void saveAndClose([rm])),
              mi('close', 'Close', 'X', () => void closeTabs([rm]), true),
            ]
          : rm.snooze
            ? []
            : [
                mi('archive', rm.archived ? 'Bring back to the list' : 'Archive', '', () =>
                  runRpc(
                    transport.send('old.do', {
                      keys: [rm.key],
                      action: rm.archived ? 'back' : 'archive',
                    }),
                    'That did not work. Nothing was changed.'
                  )
                ),
              ]),
      ]
    : [];

  const allTagList = Object.entries(tagColors).map(([name, color]) => ({
    name,
    color,
    count: openItems.concat(savedItems).filter((it) => it.tags.includes(name)).length,
  }));

  const handleKeyPress = (e: { key: string; preventDefault: () => void }) => {
    if (e.key === ' ' && query.trim()) {
      const last = query.trim().split(/\s+/).at(-1) ?? '';
      // Quoted words stay as they are typed, and so does a space between quotes.
      const chip = query.includes('"') ? undefined : chipFromWord(last);
      if (chip) {
        e.preventDefault();
        setChips((p) => [...p, chip]);
        setQuery(query.slice(0, Math.max(0, query.lastIndexOf(last))).trimStart());
      }
    } else if (e.key === 'Backspace' && !query && chips.length > 0) {
      setChips((p) => p.slice(0, -1));
    }
  };

  const isToRead = filter === 'reading' && sort === 'order' && !query.trim() && !isPrefix;
  const onSaved = filter === 'saved' || (split && side === 'saved');
  const openListAction = () => setSub({ kind: onSaved ? 'sessions' : 'addlinks' });
  const listActionLabel = onSaved
    ? 'Earlier sessions'
    : filter === 'reading'
      ? 'Add links'
      : undefined;

  const selectAllBox = (
    <input
      type="checkbox"
      className="cb"
      data-part="checkbox"
      aria-label="Select all"
      checked={items.length > 0 && visibleSelected.length === items.length}
      onChange={(e) => setSelectedIds(e.target.checked ? items.map((it) => it.id) : [])}
    />
  );

  const sortLayoutControls = (
    <span className="tools-right">
      <select
        className="quiet"
        data-part="sort"
        aria-label="Sort by"
        value={sort}
        onChange={(e) => persistLook({ sort: e.target.value as TabListSort })}
      >
        {SORT_KEYS.map((k) => (
          <option key={k} value={k}>
            {sortLabel(k, filter)}
          </option>
        ))}
      </select>
      <fieldset className="seg layouts" data-part="layouts" aria-label="Layout">
        {LAYOUT_KEYS.map((k) => (
          <button
            key={k}
            type="button"
            data-part="layout"
            aria-label={k === 'big' ? 'Detailed' : k === 'short' ? 'Compact' : 'Grid'}
            aria-pressed={layout === k}
            onClick={() => persistLook({ layout: k })}
          >
            <Icon name={k === 'big' ? 'big' : k === 'short' ? 'short' : 'grid'} />
          </button>
        ))}
      </fieldset>
    </span>
  );

  const peekNode =
    peekOpen && activeItem ? (
      <PeekPanel
        key={activeItem.key}
        transport={transport}
        item={activeItem}
        onClose={() => {
          setPeekOpen(false);
          focusSearch();
        }}
        onTrail={() => showTrail(activeItem)}
        onSmall={/^https?:/.test(activeItem.url) ? () => openSmall(activeItem) : undefined}
        onSaid={onSaid}
        onOpened={() => {
          if (isDialog) void onCloseDialog();
        }}
        onOpenRelated={(url, key) => {
          void transport.send('results.open', { target: { kind: 'archive', key } }).catch(() => {
            window.open(url, '_blank', 'noopener');
          });
        }}
      />
    ) : null;

  const newsNode = query ? null : news;
  const whenLine =
    when || searched !== query ? (
      <WhenLine
        when={when}
        onWord={(word) => {
          setPlainWords((p) => [...p, word.toLowerCase()]);
          setActiveIndex(0);
          focusSearch();
        }}
        onDate={() => {
          setPlainWords([]);
          setActiveIndex(0);
          focusSearch();
        }}
      />
    ) : null;
  const mainColumn = (
    <div className="tabs-main">
      {isFull ? newsNode : null}
      <div className="ask" data-part="search">
        <Icon name="search" />
        <div className="chips">
          {chips.map((c, i) => (
            <Tag
              key={`${c.tag ? '#' : ''}${c.text}-${i}`}
              name={c.not ? `not ${c.text}` : c.text}
              color={c.tag ? tagColors[c.text] : c.not ? 'red' : 'green'}
              negated={c.not}
              onClick={() =>
                setChips((prev) => prev.map((x, j) => (j === i ? { ...x, not: !x.not } : x)))
              }
              onRemove={() => setChips((prev) => prev.filter((_, j) => j !== i))}
            />
          ))}
        </div>
        <input
          ref={searchRef}
          type="text"
          data-part="search-input"
          value={query}
          autoComplete="off"
          spellCheck={false}
          aria-label="Search tabs"
          placeholder="Search tabs, -word to leave out, > commands"
          onChange={(e) => {
            const next = e.target.value;
            typingRef.current = true;
            setQuery(next);
            // Set aside for this word only: once it is gone, the next one is a date again.
            if (plainWords.length > 0 && withoutDates(next, plainWords) === next) setPlainWords([]);
            setActiveIndex(0);
            setMeaningRows([]);
            if (!/^[>@!]/.test(next)) setPrefixRows([]);
            if (typingTimerRef.current !== undefined) clearTimeout(typingTimerRef.current);
            typingTimerRef.current = setTimeout(() => {
              typingRef.current = false;
            }, 150);
          }}
          onKeyDown={handleKeyPress}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            if (new Set(text.match(/https?:\/\/[^\s<>"'`,;)\]]+/gi)).size < 2) return;
            e.preventDefault();
            setSub({ kind: 'pile', text });
          }}
        />
      </div>
      {workspace && !isPrefix ? (
        <output className={`wsbar c-${workspace.color}`} data-part="workspace-bar">
          {workspace.emoji ? <span aria-hidden="true">{workspace.emoji}</span> : null}
          <span className="what">
            <b>{workspace.name}</b>
            <small>{onlyWorkspace ? 'Only its pages and its tags' : 'Showing everything'}</small>
          </span>
          {plain ? (
            <Button
              onClick={() => {
                setEverything((v) => !v);
                setActiveIndex(0);
                focusSearch();
              }}
            >
              {everything ? `Only ${workspace.name}` : 'Show everything'}
            </Button>
          ) : null}
          <Button aria-label="Leave this workspace" onClick={onLeaveWorkspace}>
            Leave
          </Button>
        </output>
      ) : null}
      {isFull ? null : newsNode}

      {switchWarn ? (
        <div
          className="said"
          data-part="message"
          role="alertdialog"
          aria-label="Switch workspace warning"
        >
          <span>{switchWarn.summary}</span>
          <Button
            variant="go"
            onClick={() =>
              void transport
                .send('workspaces.switch', { id: switchWarn.id, acknowledge: true })
                .then((res) => {
                  setSwitchWarn(null);
                  onSaid(res.summary);
                  void reload();
                  focusSearch();
                })
                .catch(() => onProblem('Could not switch workspace.'))
            }
          >
            Switch to {switchWarn.name}
          </Button>
          <Button
            onClick={() => {
              setSwitchWarn(null);
              focusSearch();
            }}
          >
            Cancel
          </Button>
        </div>
      ) : null}

      {!isPrefix && !isFull ? (
        <div className="filters" data-part="filters">
          {selectAllBox}
          <fieldset className="pills" aria-label="Filters">
            {DIALOG_FILTER_KEYS.filter(
              (k) => k === filter || (k !== 'saved' && (!hideEmpty(k) || counts[k] > 0))
            ).map((k) => (
              <button
                key={k}
                type="button"
                className="pill"
                data-part="filter"
                aria-pressed={filter === k}
                onClick={() => {
                  setFilter(k);
                  setActiveIndex(0);
                }}
              >
                {FILTER_LABELS[k]}
                <span className="n">{counts[k]}</span>
              </button>
            ))}
          </fieldset>
          {sortLayoutControls}
        </div>
      ) : null}

      {isFull && !isPrefix ? (
        <div className="list-head" data-part="list-head">
          {selectAllBox}
          <strong>
            {items.length} {items.length === 1 ? 'page' : 'pages'}
          </strong>
          {whenLine}
          {listActionLabel ? (
            <button type="button" className="link" data-part="link" onClick={openListAction}>
              {listActionLabel}
            </button>
          ) : null}
          {sortLayoutControls}
        </div>
      ) : null}

      {!isFull && !isPrefix && whenLine ? (
        <div className="list-head" data-part="list-head">
          {items.length + seen.length > 0 ? (
            <strong>{resultCount(items.length, seen.length)}</strong>
          ) : (
            <span className="soft">
              {when
                ? 'Nothing open or saved from then'
                : 'Nothing found. Name something new below.'}
            </span>
          )}
          {whenLine}
        </div>
      ) : null}

      {confirmClose ? (
        <div className="bulk" role="alertdialog" aria-label="Confirm close">
          <span>{confirmClose.message}</span>
          <Button
            variant="bad"
            onClick={() => {
              const { tabIds, token } = confirmClose;
              runRpc(
                transport.send('tabs.close', { tabIds, confirm: token }),
                'Could not close tabs.',
                () => {
                  setConfirmClose(null);
                  setSelectedIds([]);
                  focusSearch();
                }
              );
            }}
          >
            Close {confirmClose.tabIds.length} tabs
          </Button>
          <Button
            onClick={() => {
              setConfirmClose(null);
              focusSearch();
            }}
          >
            Cancel
          </Button>
        </div>
      ) : null}

      {split && data ? (
        <>
          {pinned ? (
            <section className="this-page" aria-label="This page">
              <h3 className="win" data-part="group-head">
                This page
              </h3>
              <ul>{renderRow(items[0]!, 0)}</ul>
            </section>
          ) : null}
          <fieldset className="sides" data-part="sides" aria-label="What to show">
            {(['open', 'saved'] as const).map((s) => (
              <button
                key={s}
                type="button"
                data-part="side"
                aria-pressed={side === s}
                title="Left and right arrows switch"
                onClick={() => showSide(s)}
              >
                {s === 'open' ? <span className="livedot" aria-hidden="true" /> : null}
                {s === 'open' ? 'Open now' : 'Saved'}
                <span className="n">
                  {s === 'open' ? counts.open - (data.front ? 1 : 0) : counts.saved}
                </span>
              </button>
            ))}
          </fieldset>
        </>
      ) : null}

      <div className="tabs-list" data-part="list" ref={listWrapRef}>
        {isPrefix ? (
          <ul>
            {prefixRows.map((row, idx) => (
              <li
                key={row.id}
                className={`row${idx === safeActiveIndex ? ' on' : ''}`}
                data-part="row"
                data-on={idx === safeActiveIndex ? '' : undefined}
                onClick={() => void row.run()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void row.run();
                }}
              >
                <span className="what">
                  <b data-part="row-title">{row.title}</b>
                  {row.detail ? <small data-part="row-detail">{row.detail}</small> : null}
                </span>
                {row.shortcut ? (
                  <kbd className="kbd cmd-key" data-part="kbd">
                    {row.shortcut}
                  </kbd>
                ) : null}
              </li>
            ))}
            {prefixRows.length === 0 ? <EmptyState message="No command like that." /> : null}
          </ul>
        ) : loaded.failed && !data ? (
          <output className="tabs-form">
            <p className="soft">Could not load your tabs.</p>
            <Button onClick={() => void reload()}>Try again</Button>
          </output>
        ) : !data ? (
          <p className="soft" aria-busy="true">
            Loading…
          </p>
        ) : items.length === (pinned ? 1 : 0) && createOffers.length === 0 ? (
          when && !isFull ? null : (
            <EmptyState
              message={
                when
                  ? 'Nothing open or saved from then.'
                  : query || chips.length > 0 || workspaceId || includedTag
                    ? 'Nothing matches.'
                    : (EMPTY_FILTER_TEXT[split ? side : filter] ??
                      (pinned ? 'Nothing else is open.' : 'Nothing here.'))
              }
              actionLabel={listActionLabel}
              onAction={listActionLabel ? openListAction : undefined}
            />
          )
        ) : isToRead && pageTools?.ToReadView ? (
          <pageTools.ToReadView
            items={items}
            now={data.now}
            renderRow={renderRow}
            onMarkRead={(it) => void toggleReading([it])}
            onKeep={(it) =>
              runRpc(transport.send('reading.keep', { keys: [it.key] }), 'Could not keep.')
            }
            onLetGo={(it) =>
              runRpc(
                transport.send('reading.remove', { keys: [it.key], deletePages: false }),
                'Could not remove.'
              )
            }
            onOpenAddLinks={() => setSub({ kind: 'addlinks' })}
          />
        ) : (
          <>
            {listActionLabel && !(isFull && filter === 'reading') ? (
              <div className="list-head" data-part="list-head">
                <button type="button" className="link" data-part="link" onClick={openListAction}>
                  {listActionLabel}
                </button>
              </div>
            ) : null}

            {isFull &&
            sort === 'order' &&
            !query &&
            chips.length === 0 &&
            pageTools?.WindowGroupsList ? (
              <pageTools.WindowGroupsList
                windows={winList}
                items={items}
                dragId={dragId}
                dropWinId={dropWinId}
                onDropWinId={setDropWinId}
                onMoveToWindow={(tabId, windowId) => {
                  setDragId(undefined);
                  void transport
                    .send('tabs.moveToWindow', { tabIds: [tabId], windowId })
                    .then(() => reload())
                    .catch(() => onProblem('Could not move tab.'));
                }}
                renderRow={renderRow}
              />
            ) : (
              <VirtualList
                items={pinned ? items.slice(1) : items}
                className={split ? `side-${side}${layout === 'grid' ? ' grid' : ''}` : undefined}
                layout={layout}
                activeIndex={safeActiveIndex - (pinned ? 1 : 0)}
                renderItem={pinned ? (it, i) => renderRow(it, i + 1) : renderRow}
                onNearEnd={() => {
                  if (data.hasMoreSaved) setSavedLimit((l) => l + SAVED_PAGE_SIZE);
                }}
                aria-label="Tabs and saved pages"
              />
            )}

            {data.hasMoreSaved ? (
              <div className="list-head">
                <Button onClick={() => setSavedLimit((l) => l + SAVED_PAGE_SIZE)}>
                  Load more saved pages ({data.totalSaved - savedItems.length} remaining)
                </Button>
              </div>
            ) : null}

            {createOffers.length > 0 ? (
              <ul>
                {createOffers.map((offer, i) => {
                  const idx = items.length + i;
                  return (
                    <li
                      key={offer.id}
                      className={`row make-row${idx === activeIndex ? ' on' : ''}`}
                      data-part="row"
                      onClick={() => void offer.run()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void offer.run();
                      }}
                    >
                      <span className="plus" aria-hidden="true">
                        <Icon name="plus" />
                      </span>
                      <span className="what">
                        <b data-part="row-title">{offer.title}</b>
                        <small>{offer.sub}</small>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </>
        )}
      </div>

      {!isFull ? peekNode : null}

      <SelectionBar
        selectedItems={visibleSelected}
        unseenCount={unseenCount}
        windows={winList}
        onShowSelected={() => {
          setQuery('');
          setChips([]);
          setFilter('all');
          setIncludedTag(undefined);
          setExcludedTags([]);
          setWorkspaceId(undefined);
        }}
        onOpen={() => void openAll(visibleSelected)}
        onTag={() => addTagsTo(visibleSelected)}
        onGroup={() => setSub({ kind: 'group', targets: visibleSelected.filter((t) => t.open) })}
        onSaveAndClose={() => void saveAndClose(visibleSelected)}
        onReadToggle={() => void toggleReading(visibleSelected)}
        onSnooze={() => setSub({ kind: 'snooze', targets: visibleSelected })}
        onSleepToggle={() => void toggleSleep(visibleSelected)}
        onWorkspace={() => setSub({ kind: 'space', targets: visibleSelected })}
        onCopyLinks={() => void copyLinks(visibleSelected, false)}
        onCopyMarkdown={() => void copyLinks(visibleSelected, true)}
        onMoveToWindow={(target) => {
          const tabIds = openTabIds(visibleSelected);
          if (tabIds.length === 0) return;
          runRpc(
            transport.send(
              'tabs.moveToWindow',
              target === 'new' ? { tabIds, newWindow: true } : { tabIds, windowId: target }
            ),
            'Could not move tabs.',
            () => setSelectedIds([])
          );
        }}
        onCloseWithoutSaving={() => void closeTabs(visibleSelected)}
        onClear={() => setSelectedIds([])}
      />

      {!isPrefix && tagSlots.length > 0 ? (
        <TagRack
          slots={offered ? tagSlots.filter((s) => offered.includes(s.name)) : tagSlots}
          others={
            workspace && data?.offeredTags
              ? {
                  count: offered ? tagSlots.filter((s) => !offered.includes(s.name)).length : 0,
                  name: workspace.name,
                  onToggle: () => {
                    setAllTags((v) => !v);
                    focusSearch();
                  },
                }
              : undefined
          }
          targets={targets}
          onToggleTag={(name) => void toggleTagOnTargets(name)}
          onHoverTag={setHoverTag}
          onDropTag={(name) => {
            const dragged = dragId ? items.find((it) => it.id === dragId) : undefined;
            if (!dragged) return;
            runRpc(
              transport.send('tabs.toggleTag', {
                pages: [{ url: dragged.url, title: dragged.title }],
                tag: name,
                remove: false,
              }),
              'Could not update tags.'
            );
          }}
          onOpenShortcuts={onOpenShortcuts}
        />
      ) : null}

      <Menu
        open={rowMenu !== null}
        anchorRect={rowMenu ? { left: rowMenu.x, top: rowMenu.y, width: 1, height: 1 } : undefined}
        items={rowMenuItems}
        onClose={() => {
          setRowMenu(null);
          focusSearch();
        }}
      />
    </div>
  );

  if (isFull) {
    const Sidebar = pageTools?.FullTabsSidebar;
    return (
      <div className={`tabs-cols${peekOpen && activeItem ? ' with-peek' : ''}`}>
        {Sidebar ? (
          <Sidebar
            filter={filter}
            onFilter={(f) => {
              setFilter(f);
              setActiveIndex(0);
            }}
            counts={counts}
            includeSaved={includeSaved}
            onIncludeSaved={setIncludeSaved}
            workspaces={workspaces}
            activeWorkspaceId={workspaceId}
            onWorkspace={setWorkspaceId}
            tags={allTagList}
            includedTag={includedTag}
            excludedTags={excludedTags}
            onTagClick={(name) => {
              if (includedTag === name) {
                setIncludedTag(undefined);
                setExcludedTags((prev) => [...new Set([...prev, name])]);
              } else if (excludedTags.includes(name)) {
                setExcludedTags((prev) => prev.filter((x) => x !== name));
              } else {
                setIncludedTag(name);
                setExcludedTags((prev) => prev.filter((x) => x !== name));
              }
            }}
          />
        ) : (
          <div />
        )}
        {mainColumn}
        {peekNode}
      </div>
    );
  }

  return <div className="tabs-shell">{mainColumn}</div>;
}
