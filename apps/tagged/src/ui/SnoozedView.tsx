import { useCallback, useEffect, useRef, useState } from 'react';
import type { SnoozeView } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

/** "Tue, 9:00 AM" style: the weekday and time, with the date when it is a week or more away. */
export function formatWake(wakeAt: number, now: number): string {
  const d = new Date(wakeAt);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(d);
  const week = 7 * 24 * 3_600_000;
  const day =
    Math.abs(wakeAt - now) < week
      ? new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(d)
      : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(d);
  return `${day}, ${time}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type Toast = { kind: 'success' | 'info' | 'error'; text: string };

/**
 * The Snoozed view (`#snoozed`, full tab only): what is asleep, when it wakes, "Wake now" and
 * "Cancel". Cancel only stops the wake: the page stays saved in Tagged, so nothing is lost.
 */
export function SnoozedView({
  transport,
  now = Date.now,
}: {
  transport: PaletteTransport;
  now?: () => number;
}) {
  const [snoozes, setSnoozes] = useState<SnoozeView[]>();
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<Toast>();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const r = await transport.send('snooze.list', {});
      if (alive.current) {
        setSnoozes(r.snoozes);
        setError(undefined);
      }
    } catch {
      if (alive.current) setError('Could not read snoozed tabs from the extension.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      alive.current = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const act = async (work: () => Promise<Toast>) => {
    setBusy(true);
    try {
      setToast(await work());
    } catch {
      setToast({ kind: 'error', text: 'That did not work. Nothing was changed.' });
    } finally {
      if (alive.current) setBusy(false);
      await refresh();
    }
  };
  const wake = (id: string) =>
    act(async () => {
      const r = await transport.send('snooze.wakeNow', { id });
      return { kind: r.reopened > 0 ? 'success' : 'info', text: r.summary };
    });
  const cancel = (id: string) =>
    act(async () => {
      const r = await transport.send('snooze.cancel', { id });
      return { kind: 'info', text: r.summary };
    });

  if (!snoozes) {
    return (
      <div className="p-6 max-w-4xl mx-auto" data-testid="snoozed-view">
        {error ? (
          <div role="alert" className="alert alert-error alert-soft">
            {error}
          </div>
        ) : (
          <span className="loading loading-spinner" role="img" aria-label="Loading snoozed tabs" />
        )}
      </div>
    );
  }
  const t = now();
  return (
    <div className="p-6 max-w-4xl mx-auto" data-testid="snoozed-view">
      <h2 className="text-xl font-semibold">Snoozed</h2>
      <p className="text-sm text-base-content/60 mb-4">
        Closed until the time shown, then reopened in the background. Every snoozed page is also
        saved as a bookmark in Other bookmarks › Tagged.
      </p>
      {toast ? (
        <output
          className={`alert mb-4 alert-soft ${
            toast.kind === 'error' ? 'alert-error' : toast.kind === 'success' ? 'alert-success' : ''
          }`}
        >
          {toast.text}
        </output>
      ) : null}
      <ul
        className="list bg-base-100 rounded-box border border-base-content/10"
        aria-label="Snoozed"
      >
        {snoozes.length === 0 ? (
          <li className="list-row text-sm text-base-content/60">Nothing is snoozed.</li>
        ) : (
          snoozes.map((s) => {
            const title = s.group
              ? `Group “${s.group.title.trim() || 'Untitled group'}” · ${s.items.length} ${s.items.length === 1 ? 'tab' : 'tabs'}`
              : s.items.length === 1
                ? (s.items[0]?.title ?? '')
                : `${s.items.length} tabs`;
            return (
              <li key={s.id} className="list-row items-center py-2.5">
                <div className="min-w-0">
                  <div className="text-sm truncate">{title}</div>
                  <div className="text-xs font-mono text-base-content/45 truncate">
                    {[...new Set(s.items.map((i) => hostOf(i.url)))].join(', ')}
                  </div>
                </div>
                <span className="badge badge-sm badge-soft whitespace-nowrap shrink-0">
                  {s.failed
                    ? 'could not wake'
                    : s.wakeAt <= t
                      ? 'waking soon'
                      : s.until
                        ? `until ${s.until}, or ${formatWake(s.wakeAt, t)}`
                        : `wakes ${formatWake(s.wakeAt, t)}`}
                </span>
                <div className="flex gap-1 shrink-0">
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    aria-label={`Wake now ${title}`}
                    onClick={() => void wake(s.id)}
                  >
                    Wake now
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    aria-label={`Cancel ${title}`}
                    onClick={() => void cancel(s.id)}
                  >
                    Cancel
                  </button>
                </div>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
