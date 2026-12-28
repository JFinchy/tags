import type { HistoryAdapterDeps } from '../history/adapters/tabs-adapters';
import type { HistoryAdapter, PartOutcome } from '../history/store';
import { applyQuote, type QuoteChange } from './quotes';

const isChange = (v: unknown): v is QuoteChange => {
  const c = v as Partial<QuoteChange> | null;
  return (
    typeof c?.key === 'string' && typeof c.url === 'string' && typeof c.quote?.text === 'string'
  );
};

export function createQuotesAdapter(deps: Pick<HistoryAdapterDeps, 'isPrivate'>): HistoryAdapter {
  const step =
    (back: boolean): HistoryAdapter['undoPart'] =>
    async (part, db, now, isPrivate): Promise<PartOutcome> => {
      const change = part.payload;
      if (!isChange(change)) return { status: 'failed', note: 'Malformed quote entry.' };
      if (isPrivate?.(change.url) || deps.isPrivate(change.url)) {
        return { status: 'skipped', note: 'Left alone: site is private.' };
      }
      const done = await db.transaction('rw', db.pages, () => applyQuote(db, change, back, now));
      return done ? { status: 'ok' } : { status: 'skipped', note: 'The quotes changed since.' };
    };
  return { undoPart: step(true), redoPart: step(false) };
}
