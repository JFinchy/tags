import { useCallback, useEffect, useRef, useState } from 'react';
import type { PopoverTagTarget } from '../background/messages';
import type { ShelfSettings } from '../domain/settings';
import { SHELF_CHOICES } from '../domain/settings';
import type { ShelfPreview } from '../domain/shelf';
import { normaliseTagName } from '../domain/tags/names';
import type { PaletteTransport } from './runtime-client';
import { choiceLabel, formatAge, formatNextSweep, formatShelvesIn } from './shelf-format';
import { TagEditor } from './tag-editor';

const REFRESH_MS = 30_000;

function domainOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type Toast = { kind: 'success' | 'info' | 'error'; text: string };

function useShelf(transport: PaletteTransport) {
  const [state, setState] = useState<ShelfPreview>();
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<Toast>();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await transport.send('shelf.state', {});
      if (alive.current) {
        setState(next);
        setError(undefined);
      }
    } catch {
      if (alive.current) setError('Could not read Shelf state from the extension.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      alive.current = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const act = useCallback(
    async (run: () => Promise<Toast>) => {
      setBusy(true);
      try {
        setToast(await run());
      } catch {
        setToast({ kind: 'error', text: 'That did not work. Nothing was changed.' });
      } finally {
        setBusy(false);
        await refresh();
      }
    },
    [refresh]
  );
  return { state, error, toast, busy, refresh, act };
}

export function ShelfView({ transport }: { transport: PaletteTransport }) {
  const { state, error, toast, busy, act } = useShelf(transport);

  const setSetting = (patch: Partial<ShelfSettings>) =>
    act(async () => {
      await transport.send('shelf.settings.set', { patch });
      return { kind: 'success', text: 'Saved' };
    });
  const sweep = () =>
    act(async () => {
      const r = await transport.send('shelf.sweep', {});
      return {
        kind: r.result.status === 'ok' && r.result.shelved > 0 ? 'success' : 'info',
        text: r.summary,
      };
    });
  const readLater = (args: { tabIds: number[] } | { pages: { url: string; title: string }[] }) =>
    act(async () => {
      if ('tabIds' in args) {
        const r = await transport.send('reading.add', args);
        return { kind: r.added > 0 ? 'success' : 'info', text: r.summary };
      }
      const r = await transport.send('reading.addLinks', args);
      const none = r.counts.already > 0 ? 'Already in Reading.' : 'Nothing was added to Reading.';
      return { kind: r.added > 0 ? 'success' : 'info', text: r.summary || none };
    });
  const shelveOne = (tabId: number) =>
    act(async () => {
      const r = await transport.send('shelf.shelve', { tabId });
      return { kind: r.result.status === 'shelved' ? 'success' : 'info', text: r.summary };
    });
  const [tagTarget, setTagTarget] = useState<PopoverTagTarget>();
  const [tagError, setTagError] = useState('');
  const addTag = async (rawName: string) => {
    const name = normaliseTagName(rawName);
    if (!tagTarget) return;
    if (!name) {
      setTagError('Type a tag name first.');
      return;
    }
    await act(async () => {
      await transport.send('tags.tagPage', {
        url: tagTarget.url,
        title: tagTarget.title,
        tags: [...new Set([...tagTarget.tagNames, name])],
      });
      return {
        kind: 'success',
        text: `Tagged ${tagTarget.title} #${name}. Tagged pages keep longer.`,
      };
    });
    setTagTarget(undefined);
    setTagError('');
  };
  const undo = (id: string) =>
    act(async () => {
      const r = await transport.send('shelf.undo', { id });
      return { kind: r.result.status === 'undone' ? 'success' : 'info', text: r.summary };
    });

  if (!state) {
    return (
      <div className="p-6 max-w-4xl mx-auto" data-testid="shelf-view">
        {error ? (
          <div role="alert" className="alert alert-error alert-soft">
            {error}
          </div>
        ) : (
          <span className="loading loading-spinner" role="img" aria-label="Loading Shelf" />
        )}
      </div>
    );
  }

  const { settings, now } = state;
  const off = !settings.enabled;
  const paused = state.lastSweep?.grace === 'sleep' || state.lastSweep?.grace === 'clock';
  const status = off
    ? 'Shelf off · nothing closes automatically'
    : `Shelf on · ${
        paused
          ? `paused one sweep after ${state.lastSweep?.grace === 'sleep' ? 'a long sleep' : 'a clock change'} · `
          : ''
      }${formatNextSweep(state.nextSweepAt, now)}`;
  const upcoming = state.upcoming;
  // A group that shelves as one unit is ONE row: every member carries the group's decision.
  const rows = foldGroups(upcoming);

  return (
    <div className="p-6 max-w-4xl mx-auto" data-testid="shelf-view">
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div>
          <h2 className="text-xl font-semibold">Shelf</h2>
          <p className="text-sm text-base-content/60">
            Idle tabs are saved as bookmarks first, then closed. Tagging buys time, not immunity.
          </p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-sm text-base-content/60" data-testid="shelf-status">
            {status}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || off}
            title={off ? 'Turn Shelf on first' : 'Shelve tabs that are past their idle time'}
            onClick={() => void sweep()}
          >
            Shelf now
          </button>
        </div>
      </div>

      {state.lowPower ? (
        <p className="text-sm mb-3" data-testid="shelf-low-power-note">
          Low power mode is on, so Shelf is running 4 times sooner than your settings.
        </p>
      ) : null}

      {state.groupsNotice ? (
        <output className="alert alert-info alert-soft mb-4" data-testid="groups-notice">
          <span>Shelf can now shelve idle tab groups as one unit.</span>
          <button
            type="button"
            className="btn btn-xs btn-primary"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await transport.send('shelf.settings.set', { patch: { groups: 'unit' } });
                await transport.send('shelf.groupsNotice.dismiss', {});
                return {
                  kind: 'success',
                  text: 'Shelf will now shelve idle tab groups as one unit.',
                };
              })
            }
          >
            Turn on
          </button>
          <button
            type="button"
            className="btn btn-xs"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await transport.send('shelf.groupsNotice.dismiss', {});
                return { kind: 'info', text: 'Tab groups stay open, as before.' };
              })
            }
          >
            Dismiss
          </button>
        </output>
      ) : null}

      {!state.settingsOk ? (
        <div role="alert" className="alert alert-warning alert-soft mb-4">
          Your synced settings could not be read, so Shelf is off. Nothing will close.
        </div>
      ) : null}
      {toast ? (
        <output
          className={`alert mb-4 alert-soft ${
            toast.kind === 'error' ? 'alert-error' : toast.kind === 'success' ? 'alert-success' : ''
          }`}
        >
          {toast.text}
        </output>
      ) : null}

      <h3 className="text-sm font-medium mb-2 flex items-center gap-2">
        Upcoming <span className="badge badge-sm badge-soft badge-warning">{rows.length}</span>
      </h3>
      <ul
        className="list bg-base-100 rounded-box border border-base-content/10 mb-6"
        aria-label="Upcoming"
      >
        {upcoming.length === 0 ? (
          <li className="list-row text-sm text-base-content/60">
            {off ? 'Shelf is off.' : 'No tab is close to its idle time.'}
          </li>
        ) : (
          rows.map((row) =>
            row.kind === 'group' ? (
              <li key={`group:${row.group.id}`} className="list-row items-center py-2.5">
                <div className="min-w-0">
                  <div className="text-sm truncate">
                    Group “{row.group.title.trim() || 'Untitled group'}” · {row.tabs.length}{' '}
                    {row.tabs.length === 1 ? 'tab' : 'tabs'}
                  </div>
                  <div className="text-xs font-mono text-base-content/45 truncate">
                    {[...new Set(row.tabs.map((t) => domainOf(t.url)))].join(', ')} · shelves as one
                    unit · {row.tabs.some((t) => t.tagged) ? 'tagged' : 'untagged'}
                  </div>
                </div>
                <span className="badge badge-sm badge-soft badge-warning gap-1 whitespace-nowrap shrink-0">
                  <span aria-hidden="true">⏳</span> {formatShelvesIn(row.shelvesAt - now)}
                </span>
              </li>
            ) : (
              <li key={row.tab.tabId} className="list-row items-center py-2.5">
                <div className="min-w-0">
                  <div className="text-sm truncate">{row.tab.title}</div>
                  <div className="text-xs font-mono text-base-content/45 truncate">
                    {domainOf(row.tab.url)} · idle {formatAge(row.tab.idleMs)} ·{' '}
                    {row.tab.tagged ? 'tagged' : 'untagged'}
                    {row.tab.split ? ' · split view' : ''}
                  </div>
                </div>
                <span className="badge badge-sm badge-soft badge-warning gap-1 whitespace-nowrap shrink-0">
                  <span aria-hidden="true">⏳</span> {formatShelvesIn(row.tab.shelvesAt - now)}
                </span>
                <div className="flex gap-1 shrink-0">
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    aria-label={`Tag to keep ${row.tab.title}`}
                    onClick={() => {
                      setTagError('');
                      setTagTarget({
                        key: `tab:${row.tab.tabId}`,
                        url: row.tab.url,
                        title: row.tab.title,
                        tagNames: row.tab.tagNames,
                      });
                    }}
                  >
                    Tag to keep
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    aria-label={`Read later ${row.tab.title}`}
                    onClick={() => void readLater({ tabIds: [row.tab.tabId] })}
                  >
                    Read later
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    aria-label={`${row.tab.split ? 'Shelve both panes' : 'Shelve now'} ${row.tab.title}`}
                    onClick={() => void shelveOne(row.tab.tabId)}
                  >
                    {row.tab.split ? 'Shelve both panes' : 'Shelve now'}
                  </button>
                </div>
              </li>
            )
          )
        )}
      </ul>

      <h3 className="text-sm font-medium mb-2 flex items-center gap-2">
        <span className="whitespace-nowrap">Recently shelved</span>
        <span className="text-xs text-base-content/50 font-normal truncate min-w-0">
          Other bookmarks › Tagged › Shelf · last 7 days
        </span>
      </h3>
      <ul
        className="list bg-base-100 rounded-box border border-base-content/10 mb-6"
        aria-label="Recently shelved"
      >
        {state.recent.length === 0 ? (
          <li className="list-row text-sm text-base-content/60">Nothing shelved yet.</li>
        ) : (
          state.recent.map((entry) => (
            <li key={entry.id} className="list-row items-center py-2.5">
              <div className="min-w-0">
                <div className="text-sm truncate">
                  {entry.groupStashId !== undefined
                    ? `Group “${entry.title.trim() || 'Untitled group'}”`
                    : entry.title}
                </div>
                <div className="text-xs font-mono text-base-content/45 truncate">
                  {entry.groupStashId !== undefined
                    ? `${entry.tabCount ?? 0} ${entry.tabCount === 1 ? 'tab' : 'tabs'} · dated subfolder in Shelf`
                    : domainOf(entry.url)}
                </div>
              </div>
              <span className="text-xs text-base-content/50 whitespace-nowrap shrink-0">
                {entry.undoneAt === undefined
                  ? `${formatAge(now - entry.shelvedAt)} ago`
                  : entry.interrupted
                    ? 'interrupted, tab left open'
                    : 'restored'}
              </span>
              {entry.interrupted || entry.groupStashId !== undefined ? null : (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  disabled={busy}
                  aria-label={`Read later ${entry.title}`}
                  onClick={() =>
                    void readLater({ pages: [{ url: entry.url, title: entry.title }] })
                  }
                >
                  Read later
                </button>
              )}
              {entry.interrupted ? null : (
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={busy || entry.undoneAt !== undefined}
                  aria-label={`Undo ${entry.title}`}
                  onClick={() => void undo(entry.id)}
                >
                  Undo
                </button>
              )}
            </li>
          ))
        )}
      </ul>

      {tagTarget ? (
        <div className="fixed inset-0 z-40 bg-base-300/60 p-6">
          <div className="relative mx-auto max-w-lg h-[28rem] rounded-box border border-base-content/10 bg-base-100 overflow-hidden">
            <TagEditor
              targets={[tagTarget]}
              transport={transport}
              busy={busy}
              error={tagError}
              onClearError={() => setTagError('')}
              onAdd={addTag}
              onClose={() => {
                setTagTarget(undefined);
                setTagError('');
              }}
            />
          </div>
        </div>
      ) : null}

      <ShelfSettingsCard settings={settings} busy={busy} onChange={(p) => void setSetting(p)} />
    </div>
  );
}

type UpcomingRow =
  | { kind: 'tab'; tab: ShelfPreview['upcoming'][number] }
  | {
      kind: 'group';
      group: { id: number; title: string; color: string };
      tabs: ShelfPreview['upcoming'];
      shelvesAt: number;
    };

/** One row per group that shelves as a unit; every other tab keeps its own row, in order. */
export function foldGroups(upcoming: ShelfPreview['upcoming']): UpcomingRow[] {
  const rows: UpcomingRow[] = [];
  const seen = new Map<number, Extract<UpcomingRow, { kind: 'group' }>>();
  for (const tab of upcoming) {
    if (!tab.group) {
      rows.push({ kind: 'tab', tab });
      continue;
    }
    const existing = seen.get(tab.group.id);
    if (existing) {
      existing.tabs.push(tab);
      continue;
    }
    const row = {
      kind: 'group' as const,
      group: tab.group,
      tabs: [tab],
      shelvesAt: tab.shelvesAt,
    };
    seen.set(tab.group.id, row);
    rows.push(row);
  }
  return rows;
}

const GROUP_MODE_LABEL = {
  unit: 'Shelve a group as one unit',
  tab: 'Shelve each tab on its own',
  never: 'Never shelve grouped tabs',
} as const;

function ChoiceSelect<T extends number | string | null>({
  label,
  value,
  choices,
  disabled,
  format,
  onChange,
}: {
  label: string;
  value: T;
  choices: readonly T[];
  disabled: boolean;
  format: (v: T) => string;
  onChange: (v: T) => void;
}) {
  return (
    <select
      className="select select-sm min-w-36"
      aria-label={label}
      disabled={disabled}
      value={String(value)}
      onChange={(e) => {
        const picked = choices.find((c) => String(c) === e.target.value);
        if (picked !== undefined) onChange(picked);
      }}
    >
      {choices.map((c) => (
        <option key={String(c)} value={String(c)}>
          {format(c)}
        </option>
      ))}
    </select>
  );
}

function Row({
  title,
  help,
  children,
}: {
  title: string;
  help: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-2.5 border-b border-base-content/10 last:border-0">
      <div className="flex-1 min-w-48">
        <div className="text-sm">{title}</div>
        <div className="text-xs text-base-content/60">{help}</div>
      </div>
      {children}
    </div>
  );
}

export function ShelfSettingsCard({
  settings,
  busy,
  onChange,
}: {
  settings: ShelfSettings;
  busy: boolean;
  onChange: (patch: Partial<ShelfSettings>) => void;
}) {
  const off = !settings.enabled;
  return (
    <section className="card card-border bg-base-100" aria-label="Shelf settings">
      <div className="card-body p-5 gap-1">
        <h3 className="card-title text-base">Shelf settings</h3>
        <p className="text-xs text-base-content/60 -mt-0.5 mb-1">
          Idle tabs are saved as bookmarks in Other bookmarks › Tagged › Shelf, then closed.
        </p>
        <Row title="Shelf" help="Off means nothing closes automatically.">
          <input
            type="checkbox"
            className="toggle toggle-primary"
            aria-label="Shelf"
            checked={settings.enabled}
            disabled={busy}
            onChange={(e) => onChange({ enabled: e.target.checked })}
          />
        </Row>
        <Row title="Untagged tabs" help="Shelve after this long without being opened">
          <ChoiceSelect
            label="Untagged idle"
            value={settings.untaggedIdleMs}
            choices={SHELF_CHOICES.untaggedIdleMs}
            disabled={busy || off}
            format={choiceLabel}
            onChange={(v) => onChange({ untaggedIdleMs: v })}
          />
        </Row>
        <Row title="Tagged tabs" help="Shelve after this long without being opened">
          <ChoiceSelect<number | null>
            label="Tagged idle"
            value={settings.taggedIdleMs}
            choices={SHELF_CHOICES.taggedIdleMs}
            disabled={busy || off}
            format={choiceLabel}
            onChange={(v) => onChange({ taggedIdleMs: v })}
          />
        </Row>
        <Row title="Warn before shelving" help="Rows show ⏳ “shelves in 2h” this far ahead">
          <ChoiceSelect
            label="Warning"
            value={settings.warnLeadMs}
            choices={SHELF_CHOICES.warnLeadMs}
            disabled={busy || off}
            format={choiceLabel}
            onChange={(v) => onChange({ warnLeadMs: v })}
          />
        </Row>
        <Row
          title="Tab groups"
          help="A group goes only when every tab in it is idle and none is pinned, playing or in use. Groups shared with other people never go."
        >
          <ChoiceSelect<ShelfSettings['groups']>
            label="Tab groups"
            value={settings.groups}
            choices={SHELF_CHOICES.groups}
            disabled={busy || off}
            format={(g) => GROUP_MODE_LABEL[g]}
            onChange={(v) => onChange({ groups: v })}
          />
        </Row>
        <Row
          title="Never shelved"
          help="Pinned tabs, tabs playing sound, PDFs, tabs another extension keeps loaded, and tabs that may be in a call. Fixed."
        >
          <span className="text-xs text-base-content/50">always on</span>
        </Row>
        <Row title="Sweep interval" help="How often the background checks">
          <ChoiceSelect
            label="Sweep"
            value={settings.sweepIntervalMin}
            choices={SHELF_CHOICES.sweepIntervalMin}
            disabled={busy || off}
            format={(m) => (m === 60 ? '1 hour' : `${m} minutes`)}
            onChange={(v) => onChange({ sweepIntervalMin: v })}
          />
        </Row>
      </div>
    </section>
  );
}

/** The last step of the setup: one sentence about Shelf, off unless accepted. */
export function WelcomeCard({
  transport,
  onDone,
  title = 'Welcome to Tagged',
  decline = 'Not now',
}: {
  transport: PaletteTransport;
  onDone: () => void;
  /** '' when the page already says it. */
  title?: string;
  decline?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The one opt-in beyond Shelf (§7.10). Off by default: nothing changes unless it is ticked.
  const [jump, setJump] = useState(false);
  // Also opt-in and off by default (§7.12): suspend (never close) tabs you have not used in a while
  // when memory runs low. It never offers shelve-untagged and never touches the threshold.
  const [suspend, setSuspend] = useState(false);
  // What is set already, so that running the setup again shows it and keeps it.
  const [now, setNow] = useState({ shelf: false, jump: false, suspend: false });
  // A tick made before the settings arrived is the person's: it is not overwritten.
  const touched = useRef({ jump: false, suspend: false });
  useEffect(() => {
    let alive = true;
    const ask = <T,>(p: Promise<T>) => p.catch(() => undefined);
    void Promise.all([
      ask(transport.send('shelf.state', {})),
      ask(transport.send('duplicates.get', {})),
      ask(transport.send('performance.get', {})),
    ]).then(([shelf, duplicates, performance]) => {
      if (!alive) return;
      const found = {
        shelf: shelf?.settings.enabled === true,
        jump: duplicates?.settings.action === 'jump',
        suspend: performance?.view.settings.memory.action === 'suspend',
      };
      setNow(found);
      if (!touched.current.jump) setJump(found.jump);
      if (!touched.current.suspend) setSuspend(found.suspend);
    });
    return () => {
      alive = false;
    };
  }, [transport]);
  // Only what the person changed is written.
  const saveExtras = async () => {
    if (jump !== now.jump) {
      await transport.send('duplicates.set', { patch: { action: jump ? 'jump' : 'flag' } });
    }
    if (suspend !== now.suspend) {
      await transport.send('performance.set', {
        patch: { memory: { action: suspend ? 'suspend' : 'flag' } },
      });
    }
  };
  // The tick is independent of Shelf: it applies on either button.
  const notNow = async () => {
    setBusy(true);
    try {
      await saveExtras();
      setBusy(false);
      onDone();
    } catch {
      setError('Could not save that. Nothing was changed.');
      setBusy(false);
    }
  };
  const turnOff = async () => {
    setBusy(true);
    try {
      await transport.send('shelf.settings.set', { patch: { enabled: false } });
      await saveExtras();
      onDone();
    } catch {
      setError('Could not turn Shelf off.');
      setBusy(false);
    }
  };
  const turnOn = async () => {
    setBusy(true);
    try {
      if (!now.shelf) await transport.send('shelf.settings.set', { patch: { enabled: true } });
      await saveExtras();
      setBusy(false);
      onDone();
    } catch {
      setError('Could not turn Shelf on. It stays off.');
      setBusy(false);
    }
  };
  return (
    <div className="p-6 max-w-xl mx-auto" data-testid="welcome">
      <div className="card card-border bg-base-100">
        <div className="card-body gap-3">
          {title ? <h2 className="card-title">{title}</h2> : null}
          <p className="text-sm">
            Shelf can tidy your tabs for you: a tab you have not opened for a day is saved as a
            bookmark first, then closed, and you can undo it from the Shelf page.
          </p>
          <p className="text-xs text-base-content/60">
            {now.shelf ? 'Shelf is on.' : 'It is off until you turn it on.'} Pinned and playing tabs
            are never touched.
          </p>
          <label className="flex items-center gap-3 cursor-pointer text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={jump}
              disabled={busy}
              onChange={(e) => {
                touched.current.jump = true;
                setJump(e.target.checked);
              }}
            />
            When I open a page that's already open, jump to it.
          </label>
          <label className="flex items-center gap-3 cursor-pointer text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={suspend}
              disabled={busy}
              onChange={(e) => {
                touched.current.suspend = true;
                setSuspend(e.target.checked);
              }}
            />
            Suspend tabs I haven't used in a while when memory runs low.
          </label>
          {error ? (
            <div role="alert" className="alert alert-error alert-soft">
              {error}
            </div>
          ) : null}
          <div className="card-actions justify-end">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void (now.shelf ? turnOff() : notNow())}
            >
              {now.shelf ? 'Turn Shelf off' : decline}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void turnOn()}
            >
              {now.shelf ? 'Keep Shelf on' : 'Turn on Shelf'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
