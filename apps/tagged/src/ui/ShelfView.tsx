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
        Upcoming <span className="badge badge-sm badge-soft badge-warning">{upcoming.length}</span>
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
          upcoming.map((tab) => (
            <li key={tab.tabId} className="list-row items-center py-2.5">
              <div className="min-w-0">
                <div className="text-sm truncate">{tab.title}</div>
                <div className="text-xs font-mono text-base-content/45 truncate">
                  {domainOf(tab.url)} · idle {formatAge(tab.idleMs)} ·{' '}
                  {tab.tagged ? 'tagged' : 'untagged'}
                </div>
              </div>
              <span className="badge badge-sm badge-soft badge-warning gap-1 whitespace-nowrap shrink-0">
                <span aria-hidden="true">⏳</span> {formatShelvesIn(tab.shelvesAt - now)}
              </span>
              <div className="flex gap-1 shrink-0">
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={busy}
                  aria-label={`Tag to keep ${tab.title}`}
                  onClick={() => {
                    setTagError('');
                    setTagTarget({
                      key: `tab:${tab.tabId}`,
                      url: tab.url,
                      title: tab.title,
                      tagNames: tab.tagNames,
                    });
                  }}
                >
                  Tag to keep
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={busy}
                  aria-label={`Shelve now ${tab.title}`}
                  onClick={() => void shelveOne(tab.tabId)}
                >
                  Shelve now
                </button>
              </div>
            </li>
          ))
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
                <div className="text-sm truncate">{entry.title}</div>
                <div className="text-xs font-mono text-base-content/45 truncate">
                  {domainOf(entry.url)}
                </div>
              </div>
              <span className="text-xs text-base-content/50 whitespace-nowrap shrink-0">
                {entry.undoneAt === undefined
                  ? `${formatAge(now - entry.shelvedAt)} ago`
                  : entry.interrupted
                    ? 'interrupted, tab left open'
                    : 'restored'}
              </span>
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

function ChoiceSelect<T extends number | null>({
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
      className="select select-sm w-36"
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
        <Row title="Never shelved" help="Pinned and audible tabs. Fixed, not configurable.">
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

/** The first-run card (`tagged.html#welcome`): one sentence about Shelf, off unless accepted. */
export function WelcomeCard({
  transport,
  onDone,
}: {
  transport: PaletteTransport;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The one opt-in beyond Shelf (§7.10). Off by default: nothing changes unless it is ticked.
  const [jump, setJump] = useState(false);
  // The tick is independent of Shelf: it applies on either button.
  const notNow = async () => {
    setBusy(true);
    try {
      if (jump) await transport.send('duplicates.set', { patch: { action: 'jump' } });
      setBusy(false);
      onDone();
    } catch {
      setError('Could not save that. Nothing was changed.');
      setBusy(false);
    }
  };
  const turnOn = async () => {
    setBusy(true);
    try {
      await transport.send('shelf.settings.set', { patch: { enabled: true } });
      if (jump) await transport.send('duplicates.set', { patch: { action: 'jump' } });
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
          <h2 className="card-title">Welcome to Tagged</h2>
          <p className="text-sm">
            Shelf can tidy your tabs for you: a tab you have not opened for a day is saved as a
            bookmark first, then closed, and you can undo it from the Shelf page.
          </p>
          <p className="text-xs text-base-content/60">
            It is off until you turn it on. Pinned and playing tabs are never touched.
          </p>
          <label className="flex items-center gap-3 cursor-pointer text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={jump}
              disabled={busy}
              onChange={(e) => setJump(e.target.checked)}
            />
            When I open a page that's already open, jump to it.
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
              onClick={() => void notNow()}
            >
              Not now
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void turnOn()}
            >
              Turn on Shelf
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
