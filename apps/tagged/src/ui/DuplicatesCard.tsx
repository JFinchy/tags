import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

type State = MessageMap['duplicates.get']['result'];

export const DUPLICATE_ACTION_LABEL = {
  flag: 'Mark them (a "dup" tag in search); close nothing',
  jump: 'Jump to the tab that is already open',
  'close-old': 'Keep the new tab, close the older one',
  allow: 'Do nothing',
} as const;

export const DUPLICATE_MATCH_LABEL = {
  exact: 'The exact address',
  'ignore-hash': 'Ignore the #fragment',
  'ignore-query': 'Ignore the ?query and #fragment',
  'same-path': 'Same site and path',
} as const;

/** Settings, Duplicates card (§7.10): what happens when a page you open is already open. */
export function DuplicatesCard({ transport }: { transport: PaletteTransport }) {
  const [state, setState] = useState<State>();
  const [message, setMessage] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await transport.send('duplicates.get', {});
      if (alive.current) setState(next);
      // Ask No Twins again now that Settings is open; the answer lands on the next read.
      const refreshed = await transport.send('duplicates.refresh', {});
      if (alive.current) setState((s) => (s ? { ...s, noTwins: refreshed.noTwins } : s));
    } catch {
      if (alive.current) setMessage('Could not read the duplicate settings.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const save = async (patch: Partial<State['settings']>) => {
    try {
      const r = await transport.send('duplicates.set', { patch });
      setState((s) => (s ? { ...s, settings: r.settings } : s));
      setMessage('Saved');
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  const handledByNoTwins = state?.noTwins.installed === true && state.noTwins.dedupeEnabled;

  return (
    <section
      className="card bg-base-100 border border-base-300"
      aria-labelledby="settings-duplicates"
      data-testid="duplicates-card"
    >
      <div className="card-body gap-2">
        <h2 id="settings-duplicates" className="card-title text-base">
          Duplicates
        </h2>
        {!state ? (
          message ? (
            <p role="alert" className="text-sm">
              {message}
            </p>
          ) : (
            <span className="loading loading-spinner" role="img" aria-label="Loading" />
          )
        ) : (
          <>
            {handledByNoTwins ? (
              <p className="text-sm font-medium" data-testid="no-twins-status">
                Handled by No Twins
                <span className="block text-xs font-normal opacity-70">
                  The No Twins extension is closing duplicate tabs, so Tagged is not touching them.
                  Turn off its duplicate handling to use these settings.
                </span>
              </p>
            ) : null}
            <label className="grid gap-1 text-sm">
              When I open a page that is already open
              <select
                className="select select-sm select-bordered"
                value={state.settings.action}
                disabled={handledByNoTwins}
                onChange={(e) => void save({ action: e.target.value as never })}
              >
                {(
                  Object.keys(DUPLICATE_ACTION_LABEL) as Array<keyof typeof DUPLICATE_ACTION_LABEL>
                ).map((a) => (
                  <option key={a} value={a}>
                    {DUPLICATE_ACTION_LABEL[a]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Count two pages as the same when they have
              <select
                className="select select-sm select-bordered"
                value={state.settings.match}
                disabled={handledByNoTwins}
                onChange={(e) => void save({ match: e.target.value as never })}
              >
                {(
                  Object.keys(DUPLICATE_MATCH_LABEL) as Array<keyof typeof DUPLICATE_MATCH_LABEL>
                ).map((m) => (
                  <option key={m} value={m}>
                    {DUPLICATE_MATCH_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            {state.noTwins.installed && !state.noTwins.dedupeEnabled ? (
              <p className="text-xs opacity-70">
                No Twins is installed but its duplicate handling is off.
              </p>
            ) : null}
            <p className="text-xs opacity-70" data-testid="reuse-note">
              Pages Tagged opens for you (restoring, Undo, opening a saved page) reuse a tab that is
              already open; they are never treated as duplicates. Pinned tabs, private sites and
              incognito windows are never touched. A site rule on the Sites page can override this
              for one site. When Tagged would close the older copy but it is playing, on screen or
              may be in a call, it is marked "dup" instead.
            </p>
            <output aria-live="polite" className="text-sm min-h-5 block">
              {message}
            </output>
          </>
        )}
      </div>
    </section>
  );
}
