import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MeaningStatus } from '../domain/search/service';
import type { PaletteTransport } from './runtime-client';

/** The all-sites grant behind "index the text of every stashed page", asked from a click. */
export interface AllSitesPort {
  request(): Promise<boolean>;
  /** Access can be changed outside this page, in the browser's own settings. */
  onChange?(listener: () => void): () => void;
}

const allSitesPermission: AllSitesPort = {
  request: () => browser.permissions.request({ origins: ['<all_urls>'] }),
  onChange: (listener) => {
    // The last one: lightening is switched in another card.
    const events = [
      browser?.permissions?.onAdded,
      browser?.permissions?.onRemoved,
      browser?.storage?.local?.onChanged,
    ];
    for (const event of events) event?.addListener(listener as never);
    return () => {
      for (const event of events) event?.removeListener(listener as never);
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
  const [confirming, setConfirming] = useState(false);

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
  // Turning it off needs no call here: the worker gives back access nothing else uses.
  const indexEveryPage = (on: boolean) => {
    const asked = on ? permission.request() : Promise.resolve(true);
    void apply(async () => {
      if (!(await asked)) {
        setTimeout(() => setMessage('All-sites access was not granted, so nothing changed.'));
        return transport.send('meaning.status', {});
      }
      return transport.send('meaning.set', { indexAll: on });
    });
  };
  const removeAccess = () =>
    void apply(async () => {
      setConfirming(false);
      await transport.send('access.removeAllSites', {});
      return transport.send('meaning.status', {});
    });

  if (!status) {
    return message ? (
      <div role="alert" className="alert alert-error alert-soft">
        {message}
      </div>
    ) : null;
  }
  const { enabled, indexAll, allSitesGranted, lightening, indexed, pages, excerpts, paused } =
    status;
  const users = [
    ...(lightening ? ['Lighten open pages in low power'] : []),
    ...(enabled && indexAll ? ['Index the text of every stashed page'] : []),
  ];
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
            on this device. Saves a text excerpt of the tab you stash.{' '}
            {lightening
              ? 'Turning it off keeps access to all sites, which page lightening in low power still uses.'
              : 'Turning it off gives back access to all sites, which the dead-link check also uses. Localhost, GitHub or dev-site access may go with it.'}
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
              Private sites and incognito tabs are never read. Turning it off gives back that access
              unless page lightening uses it, and then the dead-link check needs it again.
            </span>
          </span>
        </label>
      ) : null}
      {indexAll && !allSitesGranted ? (
        <p className="text-sm text-warning">
          All-sites access was removed, so only the tab you stash yourself is read.
        </p>
      ) : null}
      {allSitesGranted && !confirming ? (
        <p className="flex items-center gap-3 text-sm">
          <span>
            Tagged has access to all sites
            {lightening ? ', used by page lightening in low power' : ''}.
          </span>
          <button type="button" className="btn btn-xs" onClick={() => setConfirming(true)}>
            Remove access
          </button>
        </p>
      ) : null}
      {allSitesGranted && confirming ? (
        <fieldset className="grid gap-2 text-sm border border-base-300 rounded p-2">
          <legend className="font-medium">Remove access to all sites?</legend>
          <p>
            {users.length > 0
              ? `This turns off: ${users.join('; ')}.`
              : 'Nothing switched on uses it.'}{' '}
            The dead-link check will need access again.
          </p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-xs btn-warning" onClick={removeAccess}>
              Remove it
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => setConfirming(false)}
            >
              Keep it
            </button>
          </div>
        </fieldset>
      ) : null}
      {allSitesGranted ? (
        <p className="text-xs opacity-70">
          Removing access to all sites may also remove localhost access for dev profiles and local
          AI, and GitHub and dev-site access. Those then show Reconnect.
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
