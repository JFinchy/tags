import type { Cookie } from '../../platform/chrome-api';
import type { HistoryAdapterDeps } from '../history/adapters';
import type { HistoryAdapter, PartOutcome } from '../history/store';
import type { HistoryPart } from '../history/types';
import {
  type Change,
  mayRead,
  mayReadCookies,
  pagesOf,
  type Ref,
  readRefs,
  writeChanges,
} from './change';
import { forgetKept, readKept, STORED_LOCK } from './kept';

const failed = (note: string): PartOutcome => ({ status: 'failed', note });
const turned = (c: Change): Change => ({ ...c, from: c.to, to: c.from }) as Change;

const plain = (v: string | Cookie | null | undefined) =>
  typeof v === 'string' ? v : (v?.value ?? null);
const refOf = (c: Change): Ref => {
  if (c.type !== 'cookie') return { type: c.type, key: c.key };
  const { name, path, domain } = (c.from ?? c.to) as Cookie;
  return { type: 'cookie', key: name, path, ...(domain ? { domain } : {}) };
};

/** Undo for one changed stored value, from what is kept in memory (`kept.ts`). */
export function createStoredChangeAdapter({ api, isPrivate }: HistoryAdapterDeps): HistoryAdapter {
  async function flip(part: HistoryPart, back: boolean): Promise<PartOutcome> {
    const [id = '', n] = part.id.split('/');
    const kept = await readKept(api, id);
    const change = kept?.changes[Number(n)];
    if (!kept || !change) return failed('Its old value is gone, so it can no longer be undone.');
    const { origin, tabId } = kept;
    const { host } = new URL(origin);
    const { loaded } = await pagesOf(api, origin, isPrivate);
    const own = loaded.find((t) => t.id === tabId);
    const tab = change.type === 'session' ? own : (own ?? loaded[0]);
    if (!tab) {
      return failed(
        change.type === 'session'
          ? 'Its tab is closed or shows another page.'
          : `Open a page of ${host} first.`
      );
    }
    const allowed =
      (await mayRead(api, origin)) && (change.type !== 'cookie' || (await mayReadCookies(api)));
    if (!allowed) return failed(`Tagged has no access to ${host} any more.`);
    const { outcome } = await writeChanges(api, tab.id, origin, [back ? turned(change) : change]);
    if (outcome === 'ok') return { status: 'ok' };
    if (outcome === 'moved') return failed('That page moved on or did not answer.');
    if (outcome === 'failed') return failed('The old value was not accepted.');
    // Chrome stopped Tagged before it was written: then there is nothing to put back.
    const goal = back ? change.from : change.to;
    const now = await readRefs(api, tab, origin, [refOf(change)]);
    if (now && plain(now[0]) === plain(goal)) return { status: 'ok' };
    // Never over what the site wrote since. Letting go of it keeps ⌘Z from stopping here.
    await forgetKept(api, [id]);
    return failed('The site changed it since, so it was left alone.');
  }
  const safe = (part: HistoryPart, back: boolean) =>
    // What went wrong is not passed on: it can hold a value.
    flip(part, back).catch(() => failed('That did not work.'));
  return {
    locks: [STORED_LOCK],
    undoPart: (part) => safe(part, true),
    redoPart: (part) => safe(part, false),
  };
}
