import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { Protection } from '../domain/suspend/protect';
import type { PaletteTransport } from './runtime-client';

type View = MessageMap['performance.get']['result']['view'];

const mb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const pct = (f: number) => `${Math.round(f * 100)}%`;
const idle = (ms: number) => {
  const h = Math.floor(ms / 3_600_000);
  return h >= 48
    ? `${Math.floor(h / 24)} days`
    : h >= 1
      ? `${h} h`
      : `${Math.max(1, Math.floor(ms / 60_000))} min`;
};
const REASON: Record<string, string> = {
  pressure: 'low memory',
  budget: 'over the tab limit',
};
const THRESHOLD: Record<string, string> = {
  off: 'off',
  '0.25': '25%',
  '0.15': '15%',
  '0.1': '10%',
};

const KEPT: Record<Protection, string> = {
  'call-site': 'on meeting sites',
  chat: 'on chat or mail sites used lately',
  pdf: 'PDFs',
  'recent-sound': 'played sound lately',
  changed: 'changed lately',
  'other-extension': 'kept by another extension',
};
const keptText = (kept: View['kept']) =>
  Object.entries(kept)
    .map(([reason, n]) => `${n} ${KEPT[reason as Protection]}`)
    .join(', ');

/** Chrome's own tools, as copyable text: extensions cannot open either of them (§7.14). */
const CHROME_ADVICE = `Chrome Task Manager: Shift+Esc (Windows and Linux) or Window > Task Manager (Mac).
Chrome performance settings: copy this into the address bar — chrome://settings/performance
Fewer extensions help most. An ad blocker like uBlock Origin Lite costs less than a full-featured one.`;

/** The Performance page (§7.14): what Tagged can see making Chrome heavy, and what it did about it. */
export function PerformanceView({ transport }: { transport: PaletteTransport }) {
  const [view, setView] = useState<View>();
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await transport.send('performance.get', {});
      if (alive.current) {
        setView(r.view);
        setError(undefined);
      }
    } catch {
      if (alive.current) setError('Could not read performance data from the extension.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      setMessage(await fn());
    } catch {
      setMessage('That did not work. Nothing was changed.');
    } finally {
      setBusy(false);
      await load();
    }
  };
  const flagged = (action: 'suspend' | 'shelve-untagged' | 'dismiss') =>
    run(async () => (await transport.send('performance.flagged', { action })).summary);
  const toggleLowPower = (on: boolean) =>
    run(async () => (await transport.send('performance.lowPower', { on })).summary);
  const copyAdvice = () =>
    run(async () => {
      await navigator.clipboard.writeText(CHROME_ADVICE);
      return 'Copied. Paste it somewhere to read the steps.';
    });

  if (error) {
    return (
      <div className="p-6" role="alert">
        {error}
      </div>
    );
  }
  if (!view) {
    return (
      <div className="p-6">
        <span className="loading loading-spinner" role="img" aria-label="Loading" />
      </div>
    );
  }
  const lp = view.lowPower;
  return (
    <div className="p-6 grid gap-4 max-w-3xl" data-testid="performance-view">
      <section className="card bg-base-100 border border-base-300" aria-labelledby="perf-state">
        <div className="card-body gap-2">
          <h2 id="perf-state" className="card-title text-base">
            What's making Chrome heavy?
          </h2>
          <p className="text-sm" data-testid="perf-memory">
            {view.memory
              ? `Memory: ${pct(view.memory.free)} free of ${mb(view.memory.capacity)}, acting below ${THRESHOLD[String(view.settings.memory.freeThreshold)] ?? String(view.settings.memory.freeThreshold)}${view.memory.pressure ? ' (low now)' : ''}`
              : `Memory: not available (threshold ${THRESHOLD[String(view.settings.memory.freeThreshold)] ?? String(view.settings.memory.freeThreshold)})`}
          </p>
          <p className="text-sm" data-testid="perf-cpu">
            {view.cpu.load === undefined ? 'CPU: measuring' : `CPU: ${pct(view.cpu.load)} busy`}
          </p>
          {view.battery.watching ? (
            <p className="text-sm" data-testid="perf-battery">
              {view.battery.reading?.supported
                ? `Battery: ${pct(view.battery.reading.level)}, ${view.battery.reading.charging ? 'charging' : 'unplugged'}`
                : 'Battery: not available on this computer'}
            </p>
          ) : null}
          <p className="text-sm" data-testid="perf-duplicates">
            Duplicate tabs: {view.duplicates}
          </p>
          {keptText(view.kept) ? (
            <p className="text-sm" data-testid="perf-kept">
              Not suspended or closed for memory: {keptText(view.kept)}.
            </p>
          ) : null}
          {view.memoryStalled ? (
            <p className="text-sm" data-testid="perf-stalled">
              Suspending for memory has stopped: the last tabs freed nothing Tagged can measure. It
              starts again once free memory recovers.
            </p>
          ) : null}
          {view.overBudget.length > 0 ? (
            <ul className="text-sm list-disc pl-5" data-testid="perf-over-budget">
              {view.overBudget.map((w) => (
                <li key={w.windowId}>
                  {w.label}: {w.loaded} loaded tabs (limit {w.budget})
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      <section className="card bg-base-100 border border-base-300" aria-labelledby="perf-lp">
        <div className="card-body gap-2">
          <h2 id="perf-lp" className="card-title text-base">
            Low power mode
          </h2>
          <p className="text-sm" data-testid="perf-lp-state">
            {lp.state.on
              ? `On (${lp.state.reasons.join(', ') || 'manual'}). Background tabs are muted and idle ones suspended${lp.shelfScaled ? '; Shelf runs 4 times sooner' : ''}.`
              : 'Off.'}
          </p>
          {lp.transitions.length > 0 ? (
            <ul className="text-xs opacity-70 list-disc pl-5">
              {lp.transitions.slice(-5).map((t) => (
                <li key={t.at}>
                  {new Date(t.at).toLocaleTimeString()}: {t.on ? 'on' : 'off'}
                  {t.reasons.length ? ` (${t.reasons.join(', ')})` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          <div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void toggleLowPower(!lp.state.manual)}
            >
              {lp.state.manual ? 'Turn low power off' : 'Turn low power on now'}
            </button>
          </div>
        </div>
      </section>

      <section className="card bg-base-100 border border-base-300" aria-labelledby="perf-flagged">
        <div className="card-body gap-2">
          <h2 id="perf-flagged" className="card-title text-base">
            Flagged tabs ({view.flagged.length})
          </h2>
          {view.flagged.length === 0 ? (
            <p className="text-sm opacity-70">
              Nothing is flagged. Search is:flagged to find them.
            </p>
          ) : (
            <>
              <ul className="text-sm grid gap-1" data-testid="perf-flagged-list">
                {view.flagged.map((f) => (
                  <li key={f.tabId}>
                    <span className="font-medium">{f.title || f.url}</span>{' '}
                    <span className="text-xs opacity-70">
                      {f.reasons.map((r) => REASON[r] ?? r).join(', ')} · idle {idle(f.idleMs)}
                      {f.tagged ? ' · tagged (never closed)' : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="card-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void flagged('suspend')}
                >
                  Suspend these
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void flagged('shelve-untagged')}
                >
                  Shelve the untagged ones
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busy}
                  onClick={() => void flagged('dismiss')}
                >
                  Dismiss
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="card bg-base-100 border border-base-300" aria-labelledby="perf-more">
        <div className="card-body gap-2">
          <h2 id="perf-more" className="card-title text-base">
            Also worth a look
          </h2>
          <p className="text-sm" data-testid="perf-idle">
            Tabs not used for a day or more: {view.idleOverDay.length}
          </p>
          {view.idleOverDay.length > 0 ? (
            <ul className="text-xs text-base-content/60" data-testid="perf-idle-rows">
              {view.idleOverDay.slice(0, 5).map((r) => (
                <li key={r.tabId} className="truncate">
                  {r.title} · idle {idle(r.idleMs)}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-sm" data-testid="perf-audio">
            Background tabs playing sound: {view.audio.length}
          </p>
          {view.audio.length > 0 ? (
            <ul className="text-xs text-base-content/60" data-testid="perf-audio-rows">
              {view.audio.slice(0, 5).map((r) => (
                <li key={r.tabId} className="truncate">
                  {r.title}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="text-sm grid gap-2" data-testid="perf-advice">
            <p>
              Chrome's Task Manager (Shift+Esc on Windows and Linux, Window then Task Manager on
              Mac) shows what each tab and extension costs. Chrome's own settings are at{' '}
              <code>chrome://settings/performance</code> (copy it into the address bar; extensions
              cannot open it).
            </p>
            <p>
              Fewer extensions help most. An ad blocker like uBlock Origin Lite costs less than a
              full-featured one.
            </p>
            <div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={busy}
                onClick={() => void copyAdvice()}
              >
                Copy these steps
              </button>
            </div>
          </div>
        </div>
      </section>
      <output aria-live="polite" className="text-sm min-h-5 block">
        {message}
      </output>
    </div>
  );
}
