import { useCallback, useEffect, useState } from 'react';
import type { FinishedTab } from '../background/messages.github';
import type { PaletteTransport } from './runtime-client';

/** `#merged`: the tabs of merged or closed pull requests, and which of them to shelve. */
export function MergedView({ transport }: { transport: PaletteTransport }) {
  const [tabs, setTabs] = useState<FinishedTab[]>();
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [more, setMore] = useState(0);
  /** Listed in this batch and the ones before it, so the next one does not repeat them. */
  const [seen, setSeen] = useState<number[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    (skip: number[]) => {
      setMessage('');
      return transport.send('github.finished', { seen: skip }).then(
        (next) => {
          setTabs(next.tabs);
          setMore(next.more);
          setTicked(new Set(next.tabs.filter((t) => t.ticked).map((t) => t.tabId)));
          setSeen([...skip, ...next.tabs.map((t) => t.tabId)]);
        },
        () => setMessage('Could not list the tabs.')
      );
    },
    [transport]
  );
  useEffect(() => {
    void load([]);
  }, [load]);

  const shelve = () => {
    const chosen = (tabs ?? []).filter((t) => ticked.has(t.tabId));
    setBusy(true);
    transport
      .send('github.shelve', { tabs: chosen.map(({ tabId, url }) => ({ tabId, url })) })
      .then(({ summary }) => {
        setTabs(undefined);
        setMessage(summary);
      })
      .catch(() => setMessage('That did not work.'))
      .finally(() => setBusy(false));
  };

  const toggle = (id: number) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    setTicked(next);
  };

  return (
    <div className="p-6 max-w-3xl mx-auto grid gap-4">
      <h1 className="text-xl font-semibold">Tabs of merged or closed pull requests</h1>
      <p className="text-sm opacity-70">
        Ticked tabs are bookmarked, then closed, with Undo on the Shelf. GitHub is asked again
        before anything closes. Tagged cannot see unsaved text without access to the page, so check
        for a comment you were writing.
      </p>
      {tabs && tabs.length === 0 ? (
        <p className="text-sm">No tabs of merged or closed pull requests.</p>
      ) : null}
      {tabs && tabs.length > 0 ? (
        <>
          <ul className="grid gap-2">
            {tabs.map((tab) => (
              <li key={tab.tabId}>
                <label className="flex gap-2 items-center text-sm">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs"
                    checked={ticked.has(tab.tabId)}
                    onChange={() => toggle(tab.tabId)}
                  />
                  <span className="grow truncate">{tab.title}</span>
                  <span className="opacity-60">
                    {tab.name} · {tab.state}
                    {tab.reason ? ` · unticked: ${tab.reason}` : ''}
                    {tab.split
                      ? ' · in a split view: the other pane stays open unless it is ticked'
                      : ''}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn btn-sm justify-self-start"
            disabled={busy || ticked.size === 0}
            onClick={shelve}
          >
            Shelve {ticked.size} {ticked.size === 1 ? 'tab' : 'tabs'}
          </button>
        </>
      ) : null}
      {more > 0 ? (
        <div className="flex gap-2 items-center text-sm">
          <p>{`${more} more ${more === 1 ? 'tab' : 'tabs'} after these.`}</p>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => void load(seen)}
          >
            Show the next batch
          </button>
        </div>
      ) : null}
      <output aria-live="polite" className="text-sm block min-h-5">
        {message}
      </output>
    </div>
  );
}
