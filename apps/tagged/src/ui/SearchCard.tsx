import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MeaningStatus } from '../domain/search/service';
import type { PaletteTransport } from './runtime-client';

/** The all-sites grant behind "index the text of every stashed page". Both calls need a click. */
export interface AllSitesPort {
  request(): Promise<boolean>;
  remove(): Promise<boolean>;
  /** Access can be changed outside this page, in the browser's own settings. */
  onChange?(listener: () => void): () => void;
}

const allSitesPermission: AllSitesPort = {
  request: () => browser.permissions.request({ origins: ['<all_urls>'] }),
  remove: () => browser.permissions.remove({ origins: ['<all_urls>'] }),
  onChange: (listener) => {
    const events = [browser?.permissions?.onAdded, browser?.permissions?.onRemoved];
    for (const event of events) event?.addListener(listener);
    return () => {
      for (const event of events) event?.removeListener(listener);
    };
  },
};

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;
const POLL_MS = 500;

/** The Meaning search rows of Settings > Search (§7.9). */
export function SearchCard({
  transport,
  permission = allSitesPermission,
}: {
  transport: PaletteTransport;
  permission?: AllSitesPort;
}) {
  const [status, setStatus] = useState<MeaningStatus | null>();
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      setStatus(await transport.send('meaning.status', {}));
    } catch {
      setMessage('Could not read the search settings.');
    }
  }, [transport]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => permission.onChange?.(() => void load()), [permission, load]);

  const downloading = status?.model.state === 'downloading';
  // Indexing runs in the background too: keep the count honest while this card is open.
  const indexing = status?.enabled === true && status.indexed < status.pages;
  useEffect(() => {
    if (!downloading && !indexing) return;
    const timer = setInterval(() => void load(), downloading ? POLL_MS : POLL_MS * 4);
    return () => clearInterval(timer);
  }, [downloading, indexing, load]);

  const apply = async (work: () => Promise<MeaningStatus | null>) => {
    try {
      setStatus(await work());
      setMessage('');
    } catch {
      setMessage('That did not work.');
      await load();
    }
  };
  const model = (action: 'retry' | 'cancel' | 'remove' | 'deleteText') =>
    void apply(() => transport.send('meaning.model', { action }));

  // `permissions.request` only works inside the click: no await before it (§7.2).
  const indexEveryPage = (on: boolean) => {
    const asked = on ? permission.request() : permission.remove();
    void apply(async () => {
      const done = await asked;
      if (on && !done) {
        setTimeout(() => setMessage('All-sites access was not granted, so nothing changed.'));
        return transport.send('meaning.status', {});
      }
      return transport.send('meaning.set', { indexAll: on });
    });
  };

  if (!status) {
    return message ? (
      <div role="alert" className="alert alert-error alert-soft">
        {message}
      </div>
    ) : null;
  }
  const { enabled, indexAll, allSitesGranted, indexed, pages, excerpts, paused } = status;
  const { state, received, total, error } = status.model;
  return (
    <div className="grid gap-2" data-testid="meaning-search">
      <label className="flex items-center gap-3 cursor-pointer">
        <input
          type="checkbox"
          className="toggle toggle-sm"
          aria-label="Meaning search"
          checked={enabled}
          onChange={(e) =>
            void apply(() => transport.send('meaning.set', { enabled: e.target.checked }))
          }
        />
        <span>
          Meaning search
          <span className="block text-xs opacity-70">
            Finds saved pages by what they are about. Downloads a {megabytes(total)} model once from
            huggingface.co. That download is its only network request: your pages and searches stay
            on this device. Saves a text excerpt of the tab you stash. Turning it off gives back any
            access to all sites.
          </span>
        </span>
      </label>
      {state === 'downloading' ? (
        <div className="flex items-center gap-3 text-sm">
          <progress
            className="progress progress-primary w-48"
            aria-label="Model download"
            value={received}
            max={total}
          />
          <span>
            {megabytes(received)} of {megabytes(total)}
          </span>
          <button type="button" className="btn btn-xs" onClick={() => model('cancel')}>
            Cancel
          </button>
        </div>
      ) : null}
      {enabled && state === 'ready' ? (
        <output className="text-sm">
          Ready. {Math.min(indexed, pages)} of {pages} saved pages indexed.
          {paused && indexed < pages ? ' Indexing is paused while low power is on.' : ''}
        </output>
      ) : null}
      {enabled && (state === 'failed' || state === 'absent') ? (
        <div role="alert" className="alert alert-warning alert-soft text-sm">
          <span>
            {state === 'failed'
              ? `The model is not available: ${error ?? 'unknown error'}.`
              : `${error ?? 'The model has not been downloaded'}.`}{' '}
            Search still works by keyword.
          </span>
          <button type="button" className="btn btn-xs" onClick={() => model('retry')}>
            {state === 'failed' ? 'Retry' : 'Download'}
          </button>
        </div>
      ) : null}
      {enabled ? (
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            className="toggle toggle-sm"
            aria-label="Index the text of every stashed page"
            checked={indexAll && allSitesGranted}
            onChange={(e) => indexEveryPage(e.target.checked)}
          />
          <span>
            Index the text of every stashed page
            <span className="block text-xs opacity-70">
              Asks for access to all sites, to read a page as it is stashed (bulk and Shelf too).
              Private sites and incognito tabs are never read.
            </span>
          </span>
        </label>
      ) : null}
      {indexAll && !allSitesGranted ? (
        <p className="text-sm text-warning">
          All-sites access was removed, so only the tab you stash yourself is read.
        </p>
      ) : null}
      {allSitesGranted && !(enabled && indexAll) ? (
        <p className="flex items-center gap-3 text-sm">
          <span>Tagged has access to all sites.</span>
          <button type="button" className="btn btn-xs" onClick={() => indexEveryPage(false)}>
            Remove access
          </button>
        </p>
      ) : null}
      {allSitesGranted ? (
        <p className="text-xs opacity-70">
          Removing access to all sites (turning either switch off, or removing the model) may also
          remove localhost access for dev profiles and local AI.
        </p>
      ) : null}
      {excerpts > 0 ? (
        <button type="button" className="btn btn-xs w-fit" onClick={() => model('deleteText')}>
          Delete captured text
        </button>
      ) : null}
      {enabled || state === 'ready' || indexed > 0 ? (
        <button type="button" className="btn btn-xs w-fit" onClick={() => model('remove')}>
          Remove model and index
        </button>
      ) : null}
      {message ? <output className="text-sm">{message}</output> : null}
    </div>
  );
}
