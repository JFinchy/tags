import { useCallback, useEffect, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { formatSnapshotTime } from '../domain/snapshots/format';
import type { PaletteTransport } from './runtime-client';

type Offers = MessageMap['offers.get']['result'];

export const ruleText = (r: Offers['rules'][number]): string =>
  r.kind === 'group'
    ? `Suggest the group "${r.value}" for ${r.host}`
    : `Stop suggesting #${r.value} on ${r.host}${r.replacement ? `, suggest #${r.replacement}` : ''}`;

/**
 * Questions that wait for the person: restore after a crash, tag a tab dropped into a workspace
 * group, and learned rules. Nothing happens without a yes.
 */
export function OffersBanner({ transport }: { transport: PaletteTransport }) {
  const [offers, setOffers] = useState<Offers>();
  const [status, setStatus] = useState('');
  const load = useCallback(() => {
    void transport
      .send('offers.get', {})
      .then(setOffers)
      .catch(() => undefined); // no banner is better than a broken page
  }, [transport]);
  useEffect(() => {
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  const act = async (work: () => Promise<{ summary?: string }>) => {
    try {
      setStatus((await work()).summary ?? '');
    } catch {
      setStatus('That did not work.');
    }
    load();
  };
  if (!offers?.crash && !offers?.tags?.length && !offers?.rules?.length && !status) return null;
  const crash = offers?.crash;
  return (
    <section aria-label="Suggestions" className="mx-6 mt-3 grid gap-2">
      {crash ? (
        <div className="alert alert-warning alert-soft" data-testid="crash-banner">
          <span>
            It looks like Chrome closed unexpectedly. The snapshot taken{' '}
            {formatSnapshotTime(crash.takenAt, Date.now())} holds {crash.total} tabs; {crash.tabs}{' '}
            of them are not open.
          </span>
          <button
            type="button"
            className="btn btn-xs btn-primary"
            onClick={() => void act(() => transport.send('crash.answer', { restore: true }))}
          >
            Restore tabs
          </button>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => void act(() => transport.send('crash.answer', { restore: false }))}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {offers?.tags?.map((o) => (
        <div key={o.tabId} className="alert alert-soft" data-testid="tag-offer">
          <span>
            Tag "{o.title}" for {o.workspace}?
          </span>
          {o.tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => void act(() => transport.send('offers.tag', { tabId: o.tabId, tag }))}
            >
              Tag #{tag}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => void act(() => transport.send('offers.tag', { tabId: o.tabId }))}
          >
            Not now
          </button>
        </div>
      ))}
      {offers?.rules?.map((r) => (
        <div key={r.id} className="alert alert-soft" data-testid="rule-offer">
          <span>{ruleText(r)}? You did this twice.</span>
          {[true, false].map((yes) => (
            <button
              key={String(yes)}
              type="button"
              className={`btn btn-xs ${yes ? 'btn-primary' : ''}`}
              onClick={() =>
                void act(async () => {
                  await transport.send('learned.answer', { id: r.id, yes });
                  return { summary: yes ? 'Rule saved' : 'You will not be asked again' };
                })
              }
            >
              {yes ? 'Add rule' : 'No'}
            </button>
          ))}
        </div>
      ))}
      <output aria-live="polite" className="text-sm">
        {status}
      </output>
    </section>
  );
}
