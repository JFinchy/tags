import { useEffect, useState } from 'react';
import type { SnapshotDetail, SnapshotSummary } from '../../../background/snapshots';
import type { PaletteTransport } from '../../runtime-client';
import { ConfirmButton } from '../ConfirmButton';
import { Button } from '../parts';
import { Screen } from '../Screen';

interface SessionsScreenProps {
  transport: PaletteTransport;
  onBack: () => void;
  onDone: (summary: string) => void;
}

interface DeviceGroup {
  deviceName: string;
  tabs: Array<{ sessionId: string; title: string; url: string; lastModified: number }>;
}

/**
 * Earlier sessions (`tags-ydi2`): restore whole sessions (asks above 50 tabs), single windows,
 * single tabs, delete snapshots, and show other-device tabs when permitted.
 */
export function SessionsScreen({ transport, onBack, onDone }: SessionsScreenProps) {
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [expanded, setExpanded] = useState<Record<string, SnapshotDetail>>({});
  const [devices, setDevices] = useState<DeviceGroup[]>([]);
  const [devicesGranted, setDevicesGranted] = useState(false);
  const [confirmId, setConfirmId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    transport.send('snapshots.list', {}).then(
      (res) => {
        if (alive) setSnapshots(res.snapshots ?? []);
      },
      () => {
        if (alive) setError('Could not load earlier sessions.');
      }
    );
    transport.send('tabs.devices', {}).then(
      (res) => {
        if (!alive) return;
        setDevicesGranted(res.granted);
        setDevices(res.devices ?? []);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport]);

  const toggleExpand = async (id: string) => {
    if (expanded[id]) {
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    try {
      const res = await transport.send('snapshots.get', { id });
      if (res?.snapshot) {
        setExpanded((prev) => ({ ...prev, [id]: res.snapshot }));
      }
    } catch {
      setError('Could not load that session.');
    }
  };

  const runBusy = async (fn: () => Promise<void>, failMsg: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch {
      setError(failMsg);
    } finally {
      setBusy(false);
    }
  };

  const restore = (id: string, tabCount: number, windowIds?: number[], confirmed = false) => {
    if (tabCount > 50 && !confirmed && !windowIds) {
      setConfirmId(id);
      return;
    }
    setConfirmId(undefined);
    return runBusy(async () => {
      const res = await transport.send('snapshots.restore', {
        id,
        ...(windowIds ? { windowIds } : {}),
        ...(confirmed ? { confirmed: true } : {}),
      });
      onDone(
        'summary' in res && typeof res.summary === 'string' ? res.summary : 'Session restored.'
      );
    }, 'Could not restore that session.');
  };

  const restoreTab = (id: string, windowId: number, tabIndex: number) =>
    runBusy(
      async () =>
        onDone((await transport.send('snapshots.restoreTab', { id, windowId, tabIndex })).summary),
      'Could not open that tab.'
    );

  const openDevice = (sessionId: string) =>
    runBusy(
      async () => onDone((await transport.send('tabs.openDevice', { sessionId })).summary),
      'Could not open that tab.'
    );

  const remove = (id: string) =>
    runBusy(async () => {
      await transport.send('snapshots.delete', { id });
      setSnapshots((prev) => prev.filter((s) => s.id !== id));
    }, 'Could not delete that session.');

  return (
    <Screen title="Earlier sessions" onBack={onBack}>
      <div className="tabs-form">
        {error ? (
          <p className="small" role="alert">
            {error}
          </p>
        ) : null}

        {snapshots.length === 0 ? (
          <p className="soft">No earlier sessions saved yet.</p>
        ) : (
          snapshots.map((snap) => {
            const detail = expanded[snap.id];
            const when = new Date(snap.takenAt).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            });
            return (
              <section key={snap.id} className="section" data-part="section">
                <div className="tabs-form-row">
                  <button
                    type="button"
                    className="link"
                    data-part="link"
                    onClick={() => void toggleExpand(snap.id)}
                  >
                    {when}
                  </button>
                  <span className="soft small">
                    {snap.tabCount} tabs · {snap.windowCount} windows
                  </span>
                  <span className="right" />
                  {confirmId === snap.id ? (
                    <Button
                      variant="go"
                      disabled={busy}
                      onClick={() => void restore(snap.id, snap.tabCount, undefined, true)}
                    >
                      Open all {snap.tabCount} tabs?
                    </Button>
                  ) : (
                    <Button disabled={busy} onClick={() => void restore(snap.id, snap.tabCount)}>
                      Open all
                    </Button>
                  )}
                  <ConfirmButton
                    label="Delete"
                    sure="Delete?"
                    onConfirm={() => void remove(snap.id)}
                  />
                </div>
                {detail ? (
                  <div className="tabs-form" style={{ paddingLeft: 12, marginTop: 6 }}>
                    {detail.windows.map((win, wi) => (
                      <div key={win.windowId}>
                        <div className="tabs-form-row">
                          <span className="soft small">
                            Window {wi + 1} ({win.tabs.length} tabs)
                          </span>
                          <Button
                            disabled={busy}
                            onClick={() => void restore(snap.id, win.tabs.length, [win.windowId])}
                          >
                            Open window
                          </Button>
                        </div>
                        <ul>
                          {win.tabs.map((tab, ti) => (
                            <li key={`${win.windowId}:${ti}`} className="shortcut-row">
                              <span className="what">
                                <span dir="auto">{tab.title || tab.url}</span>
                              </span>
                              {tab.status !== 'blocked' ? (
                                <Button
                                  disabled={busy}
                                  onClick={() => void restoreTab(snap.id, win.windowId, ti)}
                                >
                                  Open
                                </Button>
                              ) : (
                                <span className="badge" data-part="badge">
                                  Cannot open
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })
        )}

        {devicesGranted && devices.length > 0 ? (
          <section className="section" data-part="section" aria-label="Other devices">
            <h3 className="set-head">Other devices</h3>
            {devices.map((d) => (
              <div key={d.deviceName}>
                <p className="soft small">{d.deviceName}</p>
                <ul>
                  {d.tabs.map((t) => (
                    <li key={t.sessionId} className="shortcut-row">
                      <span className="what" dir="auto">
                        {t.title}
                      </span>
                      <Button disabled={busy} onClick={() => void openDevice(t.sessionId)}>
                        Open
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ) : null}
      </div>
    </Screen>
  );
}
