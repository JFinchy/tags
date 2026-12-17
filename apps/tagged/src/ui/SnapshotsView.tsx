import { useCallback, useEffect, useRef, useState } from 'react';
import type { SnapshotDetail, SnapshotSummary } from '../background/snapshots';
import { formatBytes, formatSnapshotTime, REASON_LABEL } from '../domain/snapshots/format';
import type { PaletteTransport } from './runtime-client';

/**
 * `#snapshots` (M2-3): the saved sessions. Each row says when, why, how big, and how many of its
 * tabs are NOT open now; expanding it lists the windows and tabs, with Restore all, Restore window
 * and a per-tab Open. Restores open new windows and never close or move anything you have open.
 */

type Toast = { kind: 'success' | 'info' | 'error'; text: string };

interface PendingConfirm {
  id: string;
  windowIds?: number[];
  wouldOpen: number;
}

const TOAST_CLASS = {
  success: 'alert-success',
  info: 'alert-info',
  error: 'alert-error',
} as const;

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function TabLine({
  tab,
  onOpen,
  busy,
}: {
  tab: SnapshotDetail['windows'][number]['tabs'][number];
  onOpen: () => void;
  busy: boolean;
}) {
  return (
    <li className="flex items-center gap-2 py-1 text-sm">
      <span className="w-4 text-center" aria-hidden="true">
        {tab.pinned ? '📌' : ''}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{tab.title || tab.url}</span>
        <span className="block truncate text-xs opacity-60">{tab.url}</span>
      </span>
      {tab.status === 'open' ? <span className="badge badge-ghost badge-sm">open</span> : null}
      {tab.status === 'blocked' ? (
        <span
          className="badge badge-ghost badge-sm"
          title="Browser, file and extension pages cannot be restored"
        >
          not restorable
        </span>
      ) : null}
      {tab.status === 'closed' ? (
        <button type="button" className="btn btn-xs" disabled={busy} onClick={onOpen}>
          Open
        </button>
      ) : null}
    </li>
  );
}

export function SnapshotsView({ transport }: { transport: PaletteTransport }) {
  const [rows, setRows] = useState<SnapshotSummary[]>();
  const [usage, setUsage] = useState({ count: 0, bytes: 0 });
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<Toast>();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string>();
  const [detail, setDetail] = useState<SnapshotDetail>();
  const [confirm, setConfirm] = useState<PendingConfirm>();
  const alive = useRef(true);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const r = await transport.send('snapshots.list', {});
      if (!alive.current) return;
      setRows(r.snapshots);
      setUsage(r.usage);
      setError(undefined);
      setNow(Date.now());
    } catch {
      if (alive.current) setError('Could not read the snapshots from the extension.');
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

  const loadDetail = useCallback(
    async (id: string) => {
      try {
        const r = await transport.send('snapshots.get', { id });
        if (alive.current) setDetail(r.snapshot);
      } catch {
        if (alive.current) setDetail(undefined);
      }
    },
    [transport]
  );

  const act = async (run: () => Promise<Toast>, reopen?: string) => {
    setBusy(true);
    try {
      setToast(await run());
    } catch {
      setToast({ kind: 'error', text: 'That did not work. Nothing was changed.' });
    } finally {
      setBusy(false);
      await refresh();
      if (reopen) await loadDetail(reopen);
    }
  };

  const toggle = (id: string) => {
    setConfirm(undefined);
    if (open === id) {
      setOpen(undefined);
      setDetail(undefined);
      return;
    }
    setOpen(id);
    setDetail(undefined);
    void loadDetail(id);
  };

  const restore = (id: string, windowIds?: number[], confirmed?: boolean) =>
    act(async () => {
      const r = await transport.send('snapshots.restore', {
        id,
        ...(windowIds ? { windowIds } : {}),
        ...(confirmed ? { confirmed: true } : {}),
      });
      if (r.status === 'confirm') {
        setConfirm({ id, ...(windowIds ? { windowIds } : {}), wouldOpen: r.wouldOpen });
        return { kind: 'info', text: r.summary };
      }
      setConfirm(undefined);
      return { kind: r.status === 'restored' ? 'success' : 'info', text: r.summary };
    }, open);

  const openTab = (id: string, windowId: number, tabIndex: number) =>
    act(async () => {
      const r = await transport.send('snapshots.restoreTab', { id, windowId, tabIndex });
      return { kind: r.status === 'opened' ? 'success' : 'info', text: r.summary };
    }, open);

  const snapshotNow = () =>
    act(async () => {
      const r = await transport.send('commands.run', { id: 'snapshot-now' });
      return { kind: 'success', text: r.summary };
    });

  const remove = (id: string) =>
    act(async () => {
      await transport.send('snapshots.delete', { id });
      if (open === id) {
        setOpen(undefined);
        setDetail(undefined);
      }
      return { kind: 'info', text: 'Snapshot deleted.' };
    });

  if (!rows) {
    return (
      <div className="p-6 max-w-4xl mx-auto" data-testid="snapshots-view">
        {error ? (
          <div role="alert" className="alert alert-error alert-soft">
            {error}
          </div>
        ) : (
          <span className="loading loading-spinner" role="img" aria-label="Loading snapshots" />
        )}
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-4" data-testid="snapshots-view">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Snapshots</h1>
          <p className="text-sm opacity-70">
            Tagged saves your open tabs every 30 minutes, and before it closes tabs for you.
            Restoring opens new windows and never touches the tabs you have open.
          </p>
          <p className="text-xs opacity-60" data-testid="snapshots-storage">
            Storage used: {formatBytes(usage.bytes)} in {plural(usage.count, 'snapshot')}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void snapshotNow()}
        >
          Snapshot now
        </button>
      </header>

      {toast ? (
        <output className={`alert alert-soft ${TOAST_CLASS[toast.kind]}`}>{toast.text}</output>
      ) : null}

      {rows.length === 0 ? (
        <p className="opacity-70">
          No snapshots yet. Use "Snapshot now", or the &gt; command of the same name; the first one
          also happens within 30 minutes.
        </p>
      ) : (
        <ul className="divide-y divide-base-300 rounded-box border border-base-300">
          {rows.map((row) => {
            const expanded = open === row.id;
            return (
              <li key={row.id} data-testid="snapshot-row">
                <div className="flex items-center gap-3 p-3">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} ${formatSnapshotTime(row.takenAt, now)}`}
                    onClick={() => toggle(row.id)}
                  >
                    {expanded ? '▾' : '▸'}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{formatSnapshotTime(row.takenAt, now)}</div>
                    <div className="text-xs opacity-70">
                      {REASON_LABEL[row.reason] ?? row.reason} · {plural(row.windowCount, 'window')}{' '}
                      · {plural(row.tabCount, 'tab')}
                    </div>
                  </div>
                  <span className={`badge ${row.notOpen > 0 ? 'badge-warning' : 'badge-ghost'}`}>
                    {row.notOpen > 0 ? `${row.notOpen} not open now` : 'all open'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busy || row.notOpen === 0}
                    onClick={() => void restore(row.id)}
                  >
                    Restore all
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    aria-label={`Delete snapshot ${formatSnapshotTime(row.takenAt, now)}`}
                    onClick={() => void remove(row.id)}
                  >
                    Delete
                  </button>
                </div>
                {confirm?.id === row.id ? (
                  <div
                    className="flex items-center gap-3 bg-base-200 px-3 py-2 text-sm"
                    role="alertdialog"
                    aria-label="Confirm restore"
                  >
                    <span className="flex-1">
                      This opens {confirm.wouldOpen} tabs. They load only when you click them.
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy}
                      onClick={() => void restore(confirm.id, confirm.windowIds, true)}
                    >
                      Restore {confirm.wouldOpen} tabs
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setConfirm(undefined)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : null}
                {expanded ? (
                  <div className="space-y-3 bg-base-100 px-4 pb-3">
                    {!detail ? (
                      <span
                        className="loading loading-spinner loading-sm"
                        role="img"
                        aria-label="Loading tabs"
                      />
                    ) : (
                      detail.windows.map((w, wi) => (
                        <section key={w.windowId} aria-label={`Window ${wi + 1}`}>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-semibold">
                              Window {wi + 1} · {plural(w.tabs.length, 'tab')}
                            </h3>
                            <button
                              type="button"
                              className="btn btn-xs"
                              disabled={busy || w.notOpen === 0}
                              onClick={() => void restore(row.id, [w.windowId])}
                            >
                              Restore window
                            </button>
                          </div>
                          <ul className="divide-y divide-base-200">
                            {w.tabs.map((t, ti) => (
                              <TabLine
                                key={`${w.windowId}:${ti}`}
                                tab={t}
                                busy={busy}
                                onOpen={() => void openTab(row.id, w.windowId, ti)}
                              />
                            ))}
                          </ul>
                        </section>
                      ))
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
