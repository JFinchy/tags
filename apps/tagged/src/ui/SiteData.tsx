import { useState } from 'react';
import { browser } from 'wxt/browser';
import { registrableDomain } from '../domain/tags/site';
import type { PaletteTransport } from './runtime-client';

export type RequestSiteData = () => Promise<boolean>;

const request: RequestSiteData = () =>
  browser.permissions.request({ permissions: ['browsingData'] } as never);

/** The confirmation for "Clear site data" (§7.14): shows the exact origin before anything goes. */
export function SiteData({
  transport,
  environment,
  onDone,
  ask = request,
}: {
  transport: PaletteTransport;
  environment: { id: string; name: string; detail: string };
  onDone: (message?: string) => void;
  ask?: RequestSiteData;
}) {
  const [busy, setBusy] = useState(false);
  const origin = environment.detail;

  const { hostname } = new URL(origin);
  // What Chrome would widen a cookie removal to.
  const domain = registrableDomain(hostname) ?? hostname;

  const clear = () => {
    // The permission prompt is this click: nothing is awaited before it.
    const asked = ask();
    setBusy(true);
    void asked
      .then(async (ok) => {
        if (!ok) return 'Access was not allowed. Nothing was cleared.';
        const { status } = await transport.send('dev.clearSiteData', {
          id: environment.id,
          origin,
          confirm: true,
        });
        if (status === 'cleared') return `Cleared site data for ${origin}.`;
        return status === 'denied'
          ? 'Access was not allowed. Nothing was cleared.'
          : 'That environment changed. Nothing was cleared.';
      })
      .catch(() => 'That did not work.')
      .then(onDone);
  };

  return (
    <fieldset className="grid gap-2 text-sm border border-base-300 rounded p-2">
      <legend className="font-medium">Clear site data for {environment.name}?</legend>
      <p>
        Removes the Cache Storage, HTTP cache, file systems, IndexedDB, local storage and service
        workers of <code>{origin}</code>. There is no undo.
      </p>
      <p>Cookies are not cleared, because Chrome would also clear them for the rest of {domain}.</p>
      {/^prod(uction)?$/i.test(environment.name.trim()) ? (
        <p role="alert" className="text-warning">
          This environment is named {environment.name}: this is production.
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="button" className="btn btn-sm btn-warning" disabled={busy} onClick={clear}>
          Clear {origin}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </fieldset>
  );
}
