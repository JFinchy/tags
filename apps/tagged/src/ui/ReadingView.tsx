import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PasteCounts, ReadingItem } from '../background/messages.reading';
import type { TagColor } from '../domain/db';
import { MAX_PASTE_CHARS, MAX_PASTE_LINKS } from '../domain/reading/links';
import type { ReadingPrefs } from '../domain/reading/prefs';
import { ancestorNames, leafName } from '../domain/tags/match';
import { colorForName, fold, naturalCompare } from '../domain/tags/names';
import {
  END_REACHED,
  filterAndSort,
  LENGTHS,
  type Length,
  minutesOf,
  NO_FILTERS,
  type ReadingFilters,
  type Sort,
} from './reading-format';
import type { PaletteTransport } from './runtime-client';

const PAGE_SIZE = 60;
const STATUS_TABS = { all: 'All', unread: 'Unread', reading: 'Reading', finished: 'Finished' };

interface State {
  items: ReadingItem[];
  tagColors: Record<string, TagColor>;
  prefs: ReadingPrefs;
  undo?: string;
  undoLabel?: string;
}

/** The tick beside a selected button: selection is not told by colour alone. */
function Tick({ on }: { on: boolean }) {
  return on ? (
    <span aria-hidden="true" className="mr-1">
      ✓
    </span>
  ) : null;
}
const SELECTED = 'font-semibold ring-2 ring-inset ring-primary';

function Icon({ item }: { item: ReadingItem }) {
  const box = 'size-8 shrink-0 rounded-lg';
  return item.icon ? (
    <img className={`${box} object-contain`} src={item.icon} alt="" />
  ) : (
    <span
      className={`${box} grid place-items-center bg-base-300 text-sm font-bold`}
      aria-hidden="true"
    >
      {(item.site[0] ?? item.title[0] ?? '?').toUpperCase()}
    </span>
  );
}

interface ItemProps {
  item: ReadingItem;
  tiles: boolean;
  tagColors: Record<string, TagColor>;
  tabStop: boolean;
  removing: boolean;
  onFocus(): void;
  onKey(event: KeyboardEvent<HTMLLIElement>): void;
  onOpen(): void;
  onStatus(status: ReadingItem['status']): void;
  onTag(tags: string[]): void;
  onAskRemove(open: boolean): void;
  onRemove(deletePages: boolean): void;
}

function Chip({ name, colors }: { name: string; colors: Record<string, TagColor> }) {
  return (
    <span className={`tg tg-${colors[name] ?? colorForName(name)}`} title={`#${name}`}>
      #{leafName(name)}
    </span>
  );
}

function Item(p: ItemProps) {
  const { item, tiles } = p;
  const meta = [
    item.site,
    item.words === undefined ? '' : `${minutesOf(item.words)} min`,
    item.status === 'unread' ? '' : item.status,
    item.status === 'reading' && item.progress !== undefined
      ? `${Math.round(item.progress * 100)}% read`
      : '',
  ].filter(Boolean);
  const offer = item.status === 'reading' && (item.progress ?? 0) >= END_REACHED;
  return (
    <li
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move between the articles
      tabIndex={p.tabStop ? 0 : -1}
      data-reading-item=""
      data-key={item.key}
      data-testid="reading-item"
      aria-label={item.title}
      onFocus={(e) => e.target === e.currentTarget && p.onFocus()}
      onKeyDown={p.onKey}
      className={
        tiles
          ? 'card card-border bg-base-100 p-4 flex flex-col gap-2 focus-visible:outline-2 focus-visible:outline-primary'
          : 'list-row flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 focus-visible:outline-2 focus-visible:outline-primary'
      }
    >
      <div className={`flex items-start gap-3 min-w-0 ${tiles ? '' : 'flex-1 basis-80'}`}>
        <Icon item={item} />
        <div className="min-w-0">
          <button
            type="button"
            className={`text-sm font-medium text-left cursor-pointer hover:underline ${
              tiles ? 'line-clamp-2' : 'block truncate max-w-full'
            } ${item.status === 'finished' ? 'text-base-content/60' : ''}`}
            title={item.url}
            onClick={p.onOpen}
          >
            {item.title}
          </button>
          <div className="text-xs font-mono text-base-content/50 truncate">{meta.join(' · ')}</div>
        </div>
      </div>
      {item.status === 'reading' && item.progress !== undefined ? (
        <progress
          className={`progress progress-primary h-1 ${tiles ? 'w-full' : 'w-24'}`}
          value={item.progress}
          max={1}
          aria-label="How far"
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {item.tags.map((name) => (
          <Chip key={name} name={name} colors={p.tagColors} />
        ))}
        {item.suggested.length > 0 ? (
          <>
            <span className="text-base-content/50">Suggested</span>
            {item.suggested.map((name) => (
              <button
                key={name}
                type="button"
                className={`tg tg-${p.tagColors[name] ?? colorForName(name)} opacity-70 cursor-pointer`}
                aria-label={`Add #${name} to ${item.title}`}
                onClick={() => p.onTag([name])}
              >
                + #{name}
              </button>
            ))}
          </>
        ) : null}
      </div>
      <div className={`flex flex-wrap items-center gap-1 ${tiles ? 'mt-auto pt-1' : ''}`}>
        {p.removing ? (
          <>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              // biome-ignore lint/a11y/noAutofocus: the person just asked to remove this one
              autoFocus
              onClick={() => p.onRemove(false)}
            >
              Remove, keep the saved page
            </button>
            <button
              type="button"
              className="btn btn-xs h-auto py-1 text-left"
              onClick={() => p.onRemove(true)}
            >
              Delete the saved page, its tags and note (the bookmark stays, so the page can reappear
              without them)
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={(e) => {
                e.currentTarget.closest('li')?.focus();
                p.onAskRemove(false);
              }}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            {offer ? (
              <>
                <span className="text-xs text-base-content/60">Reached the end.</span>
                <button
                  type="button"
                  className="btn btn-xs btn-primary"
                  onClick={() => p.onStatus('finished')}
                >
                  Finished
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => p.onStatus(item.status === 'finished' ? 'unread' : 'finished')}
              >
                {item.status === 'finished' ? 'Mark unread' : 'Mark finished'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              aria-label={`Remove ${item.title}`}
              onClick={() => p.onAskRemove(true)}
            >
              Remove
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function countLine(c: PasteCounts): string {
  return [
    `${c.found} ${c.found === 1 ? 'link' : 'links'} found`,
    `${c.fresh} to add`,
    c.already > 0 ? `${c.already} already in Reading` : '',
    c.repeated > 0 ? `${c.repeated} repeated` : '',
    c.private > 0 ? `${c.private} private, will not be added` : '',
    c.notLinks === 1 ? '1 not a web link' : c.notLinks > 1 ? `${c.notLinks} not web links` : '',
    c.over > 0 ? `${c.over} more than the ${MAX_PASTE_LINKS} limit, not added` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function AddLinks(p: {
  transport: PaletteTransport;
  onClose(): void;
  /** `left`: some links are still in the box, over the limit. */
  onAdded(summary: string, left: boolean): void;
  onError(): void;
}) {
  const [text, setText] = useState('');
  const [counts, setCounts] = useState<PasteCounts>();
  const [busy, setBusy] = useState(false);
  const tooLong = text.length > MAX_PASTE_CHARS;
  const run = async (preview: boolean) => {
    setBusy(true);
    try {
      const r = await p.transport.send('reading.addLinks', { text, preview });
      if (preview) setCounts(r.counts);
      else {
        if (r.rest !== undefined) {
          setText(r.rest);
          setCounts(undefined);
        }
        p.onAdded(r.summary, r.rest !== undefined);
      }
    } catch {
      p.onError();
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="rounded-box bg-base-200 p-4 grid gap-2"
      aria-label="Add links"
      onSubmit={(e) => {
        e.preventDefault();
        if (!tooLong) void run(!counts || counts.fresh === 0);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') p.onClose();
      }}
    >
      <textarea
        className="textarea textarea-sm w-full font-mono"
        rows={5}
        // biome-ignore lint/a11y/noAutofocus: opened by the person's own click
        autoFocus
        aria-label="Links to add"
        placeholder="Paste links, one per line. Markdown links keep their titles."
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setCounts(undefined);
        }}
      />
      {tooLong ? (
        <p className="text-sm text-error" role="alert">
          That is {text.length.toLocaleString('en-US')} characters; the limit is{' '}
          {MAX_PASTE_CHARS.toLocaleString('en-US')}. Add it in smaller parts.
        </p>
      ) : null}
      {counts ? (
        <p className="text-sm" data-testid="paste-counts">
          {countLine(counts)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={busy || tooLong || !text.trim() || counts?.fresh === 0}
        >
          {counts && counts.fresh > 0 ? `Add ${counts.fresh}` : 'Preview'}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={p.onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Empty() {
  return (
    <div
      className="rounded-box bg-base-200 p-6 grid gap-2 text-sm"
      data-testid="reading-empty"
      data-reading-none=""
      tabIndex={-1}
    >
      <h3 className="font-medium">Nothing to read yet</h3>
      <p className="text-base-content/60">
        Put articles here to read later. Adding one keeps its tab open.
      </p>
      <ul className="list-disc pl-5 text-base-content/70 grid gap-1">
        <li>
          On the page you want, open the palette, type <kbd className="kbd kbd-xs">&gt;</kbd> and
          choose “Add to Reading”.
        </li>
        <li>
          Select tabs or saved pages in the palette, press{' '}
          <kbd className="kbd kbd-xs">⌘/Ctrl K</kbd> and choose “Add to Reading”.
        </li>
        <li>Use “Read later” on a tab in the Shelf view.</li>
        <li>Paste a list of links with “Add links” above.</li>
      </ul>
    </div>
  );
}

/** The arrow keys' next article. Up and down go by row in a grid. */
function stepTo(key: string, from: HTMLElement, all: HTMLElement[]): HTMLElement | undefined {
  const at = all.indexOf(from);
  const columns = Math.max(1, all.filter((el) => el.offsetTop === all[0]?.offsetTop).length);
  const step: Record<string, number> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: columns,
    ArrowUp: -columns,
    Home: -at,
    End: all.length - 1 - at,
  };
  return step[key] === undefined ? undefined : all[at + step[key]];
}

/** The Reading page (§7.18): the articles the person means to read. */
export function ReadingView({ transport }: { transport: PaletteTransport }) {
  const [state, setState] = useState<State>();
  const [filters, setFilters] = useState<ReadingFilters>(NO_FILTERS);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [current, setCurrent] = useState<string>();
  const list = useRef<HTMLUListElement>(null);
  const output = useRef<HTMLOutputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  // The article an action was on, and its place, until the list has been read again.
  const acting = useRef<{ key: string; at: number } | undefined>(undefined);
  const [settled, setSettled] = useState(0);

  const load = useCallback(
    () =>
      transport.send('reading.list', {}).then(
        (r) => {
          setState(r);
          setFailed(false);
        },
        () => setFailed(true)
      ),
    [transport]
  );
  const refresh = useCallback(async () => {
    await load();
    const measured = await transport.send('reading.measure', {}).catch(() => undefined);
    if (measured?.changed) await load();
  }, [load, transport]);
  useEffect(() => {
    void refresh();
    // Coming back from an article: how far it got is read then.
    const onShow = () => {
      if (document.visibilityState !== 'hidden') void refresh();
    };
    window.addEventListener('focus', onShow);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.removeEventListener('focus', onShow);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [refresh]);

  const sort: Sort = state?.prefs.sort ?? 'added';
  const items = state?.items;
  const visible = useMemo(() => filterAndSort(items ?? [], filters, sort), [items, filters, sort]);
  const options = useMemo(() => {
    const tags = new Map<string, string>();
    const sites = new Set<string>();
    const counts = { all: 0, unread: 0, reading: 0, finished: 0 };
    for (const i of items ?? []) {
      counts.all += 1;
      counts[i.status] += 1;
      if (i.site) sites.add(i.site);
      for (const t of i.tags) {
        for (const name of [...ancestorNames(t), t]) tags.set(fold(name), name);
      }
    }
    return {
      tags: [...tags.values()].sort((a, b) => naturalCompare(fold(a), fold(b))),
      sites: [...sites].sort(),
      counts,
    };
  }, [items]);

  const filter = (patch: Partial<ReadingFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setShown(PAGE_SIZE);
  };

  const act = async (work: () => Promise<{ summary: string }>) => {
    try {
      setStatus((await work()).summary);
    } catch {
      setStatus('That did not work.');
    }
    await load();
    setSettled((n) => n + 1);
  };
  const prefs = async (patch: Partial<ReadingPrefs>) => {
    setState((s) => s && { ...s, prefs: { ...s.prefs, ...patch } });
    await transport.send('reading.prefs', patch).catch(() => setStatus('That did not work.'));
  };
  const open = (key: string) =>
    actOn(key, async () => {
      await transport.send('reading.open', { key });
      return { summary: '' };
    });
  const elements = () => [
    ...(list.current?.querySelectorAll<HTMLElement>('[data-reading-item]') ?? []),
  ];
  const actOn = (key: string, work: () => Promise<{ summary: string }>) => {
    acting.current = { key, at: elements().findIndex((el) => el.dataset.key === key) };
    return act(work);
  };
  // What was focused may have left the list, or been replaced: focus goes to the article, else
  // the one now in its place, else the one before, else the empty list's message.
  useEffect(() => {
    const was = acting.current;
    if (!settled || !was) return;
    acting.current = undefined;
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-reading-item]') ?? [])];
    const same = all.find((el) => el.dataset.key === was.key);
    // Focus the person has since put elsewhere stays there.
    const at = document.activeElement;
    if (at && at !== document.body) return;
    const next =
      same ??
      all[Math.min(Math.max(was.at, 0), all.length - 1)] ??
      root.current?.querySelector<HTMLElement>('[data-reading-none]');
    next?.focus();
  }, [settled]);
  const setItemStatus = (key: string, next: ReadingItem['status']) =>
    actOn(key, () => transport.send('reading.status', { keys: [key], status: next }));
  const onKey = (item: ReadingItem, event: KeyboardEvent<HTMLLIElement>) => {
    if (event.key === 'Escape' && removing) {
      setRemoving(undefined);
      event.currentTarget.focus();
      return;
    }
    // Keys typed on a button inside the article are the button's.
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const next = stepTo(event.key, event.currentTarget, elements());
    if (next) {
      event.preventDefault();
      next.focus();
      // The end of what is drawn: draw more before it is needed.
      if (elements().indexOf(next) >= shown - 4) setShown((n) => n + PAGE_SIZE);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void open(item.key);
    } else if (event.key === 'f') void setItemStatus(item.key, 'finished');
    else if (event.key === 'u') void setItemStatus(item.key, 'unread');
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setRemoving(item.key);
    }
  };

  const tiles = state?.prefs.layout !== 'list';
  const drawn = visible.slice(0, shown);
  const tabStop = drawn.some((i) => i.key === current) ? current : drawn[0]?.key;

  return (
    <div ref={root} className="p-6 max-w-5xl mx-auto grid gap-3" data-testid="reading-view">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold grow">Reading</h2>
        <fieldset className="join" aria-label="Layout">
          {(['tiles', 'list'] as const).map((layout) => (
            <button
              key={layout}
              type="button"
              className={`btn btn-sm join-item ${
                tiles === (layout === 'tiles') ? `btn-active ${SELECTED}` : ''
              }`}
              aria-pressed={tiles === (layout === 'tiles')}
              onClick={() => void prefs({ layout })}
            >
              <Tick on={tiles === (layout === 'tiles')} />
              {layout === 'tiles' ? 'Tiles' : 'List'}
            </button>
          ))}
        </fieldset>
        <button
          ref={addButton}
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => setAdding(true)}
        >
          Add links
        </button>
      </div>
      {adding ? (
        <AddLinks
          transport={transport}
          onClose={() => {
            setAdding(false);
            addButton.current?.focus();
          }}
          onError={() => setStatus('That did not work.')}
          onAdded={(summary, left) => {
            setStatus(summary);
            if (!left) {
              setAdding(false);
              output.current?.focus();
            }
            void load();
          }}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <fieldset className="tabs tabs-box tabs-sm" aria-label="Status">
          {(Object.keys(STATUS_TABS) as Array<keyof typeof STATUS_TABS>).map((id) => (
            <button
              key={id}
              type="button"
              className={`tab ${filters.status === id ? `tab-active ${SELECTED}` : ''}`}
              aria-pressed={filters.status === id}
              onClick={() => filter({ status: id })}
            >
              <Tick on={filters.status === id} />
              {STATUS_TABS[id]} {options.counts[id]}
            </button>
          ))}
        </fieldset>
        <select
          className="select select-sm w-auto"
          aria-label="Tag"
          value={filters.tag}
          onChange={(e) => filter({ tag: e.target.value })}
        >
          <option value="">Any tag</option>
          {options.tags.map((t) => (
            <option key={t} value={t}>
              #{t}
            </option>
          ))}
        </select>
        <select
          className="select select-sm w-auto"
          aria-label="Site"
          value={filters.site}
          onChange={(e) => filter({ site: e.target.value })}
        >
          <option value="">Any site</option>
          {options.sites.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          className="select select-sm w-auto"
          aria-label="Length"
          value={filters.length}
          onChange={(e) => filter({ length: e.target.value as Length | '' })}
        >
          <option value="">Any length</option>
          {(Object.keys(LENGTHS) as Length[]).map((l) => (
            <option key={l} value={l}>
              {LENGTHS[l]}
            </option>
          ))}
        </select>
        <select
          className="select select-sm w-auto"
          aria-label="Sort by"
          value={sort}
          onChange={(e) => void prefs({ sort: e.target.value as Sort })}
        >
          <option value="added">Newest first</option>
          <option value="length">Shortest first</option>
          <option value="opened">Last opened</option>
        </select>
      </div>
      <label className="flex items-center gap-2 text-sm text-base-content/70">
        <input
          type="checkbox"
          className="toggle toggle-sm toggle-primary"
          checked={state?.prefs.autoApply ?? false}
          onChange={(e) => void prefs({ autoApply: e.target.checked })}
        />
        Add tags automatically when they clearly match
      </label>
      <div className="flex items-center gap-2 text-sm min-h-6">
        <output ref={output} tabIndex={-1} aria-live="polite" className="empty:-mr-2">
          {status}
        </output>
        {state?.undo ? (
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => {
              // This button goes with what it takes back.
              output.current?.focus();
              void act(() => transport.send('reading.undo', { id: state.undo as string }));
            }}
          >
            {state.undoLabel}
          </button>
        ) : null}
      </div>
      {failed ? (
        <div role="alert" className="alert alert-error text-sm">
          <span>Could not load your reading list.</span>
          <button type="button" className="btn btn-xs" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      ) : null}
      {!state ? (
        failed ? null : (
          <span className="loading loading-spinner" role="img" aria-label="Loading Reading" />
        )
      ) : state.items.length === 0 ? (
        <Empty />
      ) : visible.length === 0 ? (
        <p className="text-sm text-base-content/60" data-reading-none="" tabIndex={-1}>
          Nothing matches.{' '}
          <button type="button" className="link" onClick={() => filter(NO_FILTERS)}>
            Clear filters
          </button>
        </p>
      ) : (
        <ul
          ref={list}
          aria-label="Articles"
          data-layout={tiles ? 'tiles' : 'list'}
          className={
            tiles
              ? 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]'
              : 'list bg-base-100 rounded-box border border-base-content/10'
          }
        >
          {drawn.map((item) => (
            <Item
              key={item.key}
              item={item}
              tiles={tiles}
              tagColors={state.tagColors}
              tabStop={item.key === tabStop}
              removing={removing === item.key}
              onFocus={() => setCurrent(item.key)}
              onKey={(e) => onKey(item, e)}
              onOpen={() => void open(item.key)}
              onStatus={(next) => void setItemStatus(item.key, next)}
              onTag={(tags) =>
                void actOn(item.key, () => transport.send('reading.tag', { key: item.key, tags }))
              }
              onAskRemove={(ask) => setRemoving(ask ? item.key : undefined)}
              onRemove={(deletePages) => {
                setRemoving(undefined);
                void actOn(item.key, () =>
                  transport.send('reading.remove', { keys: [item.key], deletePages })
                );
              }}
            />
          ))}
        </ul>
      )}
      {visible.length > drawn.length ? (
        <button type="button" className="btn btn-sm" onClick={() => setShown((n) => n + PAGE_SIZE)}>
          Show more ({visible.length - drawn.length} more)
        </button>
      ) : null}
    </div>
  );
}
