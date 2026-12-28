import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { AiCard } from './AiCard';
import { ContextCard } from './ContextCard';
import { DataCard } from './DataCard';
import { DeveloperCard } from './DeveloperCard';
import { DuplicatesCard } from './DuplicatesCard';
import { GitHubCard } from './GitHubCard';
import { GroupsCard } from './GroupsCard';
import { GoNew } from './go-new';
import { PerformanceCard } from './PerformanceCard';
import type { PaletteTransport } from './runtime-client';
import { SearchCard } from './SearchCard';
import { WorkspacesCard } from './WorkspacesCard';

type Stats = MessageMap['retrieval.stats']['result'];
type Settings = MessageMap['settings.get']['result'];

/**
 * Describes the retrieval counter for the Search card. The count never leaves the device: the
 * counter is plain local numbers and nothing here makes a network request.
 */
export function describeStats(stats: Stats): string {
  const week = `${stats.thisWeek} this week`;
  return stats.streak > 0 ? `${week} \u00b7 ${stats.streak}-week streak` : week;
}

/** How long the first Clear click stays armed. */
export const CLEAR_CONFIRM_MS = 4000;

/** The Settings view (`#settings`): Tags, Search and Data cards. */
export function SettingsView({ transport }: { transport: PaletteTransport }) {
  const [settings, setSettings] = useState<Settings>();
  const [stats, setStats] = useState<Stats>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  // Bumped by Reset: remounting the Developer card rereads it and drops open editors.
  const [resets, setResets] = useState(0);
  // Clear is two clicks: the first arms it for CLEAR_CONFIRM_MS, the second (while armed) clears.
  const [clearArmed, setClearArmed] = useState(false);
  const disarm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([
        transport.send('settings.get', {}),
        transport.send('retrieval.stats', {}),
      ]);
      if (!alive.current) return;
      setSettings(s);
      setStats(r);
    } catch {
      if (alive.current) setMessage('Could not read settings from the extension.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      clearTimeout(disarm.current);
    };
  }, [load]);

  const onClear = () => {
    clearTimeout(disarm.current);
    if (!clearArmed) {
      setClearArmed(true);
      disarm.current = setTimeout(() => setClearArmed(false), CLEAR_CONFIRM_MS);
      return;
    }
    setClearArmed(false);
    void run(async () => {
      await transport.send('retrieval.clear', {});
      return 'Retrieval counts cleared';
    });
  };

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      setMessage(await work());
    } catch {
      setMessage('That did not work. Nothing was changed.');
    } finally {
      if (alive.current) setBusy(false);
      await load();
    }
  };

  if (!settings || !stats) {
    return (
      <div className="p-6 max-w-3xl mx-auto" data-testid="settings-view">
        {message ? (
          <div role="alert" className="alert alert-error alert-soft">
            {message}
          </div>
        ) : (
          <span className="loading loading-spinner" role="img" aria-label="Loading settings" />
        )}
      </div>
    );
  }

  return (
    <div className="p-6 max-w-3xl mx-auto grid gap-4" data-testid="settings-view">
      <h1 className="text-xl font-semibold">Settings</h1>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await transport.send('setup.save', { step: 0, status: 'active' });
              window.location.hash = '#setup';
              return '';
            })
          }
        >
          Run setup again
        </button>
        <span className="text-xs opacity-70">
          Nothing you have set or saved is reset by running it.
        </span>
      </div>

      <section className="card bg-base-100 border border-base-300" aria-labelledby="settings-tags">
        <div className="card-body gap-2">
          <h2 id="settings-tags" className="card-title text-base">
            Tags
          </h2>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              checked={settings.tags.domainSuggestions}
              disabled={busy}
              onChange={(e) =>
                void run(async () => {
                  await transport.send('settings.set', {
                    section: 'tags',
                    patch: { domainSuggestions: e.target.checked },
                  });
                  return 'Saved';
                })
              }
            />
            <span>
              Suggest tags from the same site
              <span className="block text-xs opacity-70">
                Shows tags your other pages on this site carry when you add tags.
              </span>
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              checked={settings.tags.titleTags}
              disabled={busy}
              onChange={(e) =>
                void run(async () => {
                  const r = await transport.send('settings.set', {
                    section: 'tags',
                    patch: { titleTags: e.target.checked },
                  });
                  const n = r.titles?.rewritten ?? 0;
                  return `Saved. ${n} bookmark title${n === 1 ? '' : 's'} updated.`;
                })
              }
            />
            <span>
              Show tags in bookmark titles
              <span className="block text-xs opacity-70">
                Writes #tags after the title of bookmarks in the Tagged folder, so they travel with
                Chrome Sync. Edit a title there and the tags follow; removing every #tag from a
                title does not untag the page (use Tagged for that). Hashtags that are part of a
                title stay part of it. Bookmarks outside the Tagged folder are never renamed; their
                tags stay on this device.
              </span>
            </span>
          </label>
        </div>
      </section>

      <section
        className="card bg-base-100 border border-base-300"
        aria-labelledby="settings-search"
      >
        <div className="card-body gap-2">
          <h2 id="settings-search" className="card-title text-base">
            Search
          </h2>
          <SearchCard transport={transport} />
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              checked={settings.search.retrievalCounter}
              disabled={busy}
              onChange={(e) =>
                void run(async () => {
                  await transport.send('settings.set', {
                    section: 'search',
                    patch: { retrievalCounter: e.target.checked },
                  });
                  return 'Saved';
                })
              }
            />
            <span>
              Count pages I find again
              <span className="block text-xs opacity-70">
                Counts a saved page you reopen from search. Stored on this device only. Turning it
                off keeps the counts you have.
              </span>
            </span>
          </label>
          <p data-testid="retrieval-stats" className="text-sm">
            {describeStats(stats)}
            {stats.enabled ? '' : ' (counting is off)'}
          </p>
          <p className="text-xs opacity-70">
            Last 4 weeks, oldest first: {stats.recent.map((w) => w.count).join(', ')}. A streak is
            weeks in a row with 3 or more.
          </p>
          <div>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={onClear}>
              {clearArmed ? 'Clear? Click again to confirm' : 'Clear'}
            </button>
          </div>
        </div>
      </section>

      <AiCard transport={transport} />

      <DuplicatesCard transport={transport} />

      <PerformanceCard transport={transport} />

      <GroupsCard transport={transport} />

      <WorkspacesCard transport={transport} />

      <ContextCard key={`context-${resets}`} transport={transport} />

      <DataCard transport={transport} onReset={() => setResets((n) => n + 1)} />

      <DeveloperCard key={resets} transport={transport} />
      <GitHubCard key={`github-${resets}`} transport={transport} />

      <NewInterface />

      <output aria-live="polite" className="text-sm min-h-5 block">
        {message}
      </output>
    </div>
  );
}

/** The way back to the new interface, and what its History has of the changes made in this one. */
function NewInterface() {
  const goNew = useContext(GoNew);
  const [failed, setFailed] = useState(false);
  if (!goNew) return null;
  return (
    <section className="card bg-base-100 border border-base-300" aria-labelledby="settings-new">
      <div className="card-body gap-3">
        <h2 id="settings-new" className="card-title text-base">
          New interface
        </h2>
        <p className="text-sm">
          You are using the old interface, which goes away later. Your tabs, tags and settings are
          the same in both.
        </p>
        <p className="text-sm">
          Changes you make here are listed in History too, which is in the new interface. There you
          can undo older ones, not only the last.
        </p>
        <div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setFailed(false);
              goNew().catch(() => setFailed(true));
            }}
          >
            Use the new interface
          </button>
        </div>
        {failed ? (
          <p role="alert" className="text-sm">
            Could not switch. Try again.
          </p>
        ) : null}
      </div>
    </section>
  );
}
