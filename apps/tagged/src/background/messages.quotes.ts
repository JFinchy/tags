/** Quotes saved with a page (`tags-6hbg`). All held while presenting. */
import type { Quote, TaggedDb } from '../domain/db';
import {
  applyQuote,
  cleanQuote,
  MAX_QUOTE,
  MAX_QUOTES,
  type QuoteChange,
  quoteUrl,
} from '../domain/quotes/quotes';
import { selectionOf, showText } from '../domain/quotes/selection';
import { workCollapseOptions } from '../domain/settings';
import { isHttpUrl, matchKeyOf, normalisedKey, stripCredentials } from '../domain/url-key';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import type { Place } from './access';
import { recordHistorySafe } from './history-wire';

export interface QuotesMessages {
  /** What is selected on the page Tagged was opened over. */
  'quotes.offer': {
    args: Record<string, never>;
    result: { text: string; url: string; title: string; cut?: true } | null;
  };
  'quotes.save': {
    args: { url: string; text: string };
    result: { summary: string; step?: string };
  };
  'quotes.list': {
    args: { url: string };
    result: {
      key: string;
      /** It is the page Tagged was opened over. */
      here: boolean;
      /** `link` leads to the sentence. Chrome follows it there only from a click. */
      quotes: Array<Quote & { link: string }>;
    };
  };
  'quotes.remove': {
    args: { key: string; at: number };
    result: { summary: string; step?: string };
  };
  /** Shows it on the page Tagged was opened over, which is already loaded. */
  'quotes.open': { args: { key: string; at: number }; result: { found: boolean } };
}

interface Deps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
  sites: { ready(): Promise<void> };
}

const urlOf = (t: Tab) => t.url || t.pendingUrl || '';
const isPage = (t: Tab, key: string) => normalisedKey(urlOf(t)) === key;

export function createQuotesHandlers<D extends Deps, C extends { place?: Place }>(wire: {
  bad: () => Error;
  gone: () => Error;
  /** The page Tagged was opened over. */
  front: (deps: D, ctx?: C) => Promise<Tab | undefined>;
}) {
  const fields = (raw: unknown): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wire.bad();
    return raw as Record<string, unknown>;
  };
  const text = (v: unknown, max = 8192): string => {
    if (typeof v !== 'string' || v === '' || v.length > max) throw wire.bad();
    return v;
  };
  /** The page behind Tagged, unless nothing of it may be kept. */
  const behind = async (deps: D, ctx?: C) => {
    await deps.sites.ready();
    const tab = await wire.front(deps, ctx);
    if (!tab || tab.incognito || !isHttpUrl(urlOf(tab)) || deps.isPrivate(urlOf(tab))) return;
    return tab;
  };
  /** A pull request is one page, whichever part of it is open. */
  const pageAt = async (deps: D, url: string) => {
    const own = await deps.db.pages.get(normalisedKey(url));
    if (own) return own;
    const collapse = await workCollapseOptions(deps.api);
    const work = collapse && matchKeyOf(url, collapse);
    return work ? deps.db.pages.where('matchKey').equals(work).first() : undefined;
  };
  const record = async (deps: D, ctx: C | undefined, label: string, change: QuoteChange) => {
    const row = await recordHistorySafe(deps.db, {
      kind: 'quotes.change',
      label,
      place: ctx?.place ?? 'dialog',
      at: deps.now(),
      urls: [change.url],
      isPrivate: deps.isPrivate,
      parts: [{ id: 'quote', payload: change }],
    });
    return row ? { step: row.id } : {};
  };
  const saved = async (deps: D, raw: unknown) => {
    const { key, at } = fields(raw);
    await deps.sites.ready();
    const page = await deps.db.pages.get(text(key));
    const quote = page?.quotes?.find((q) => q.at === at);
    if (!page || !quote || deps.isPrivate(page.url)) throw wire.gone();
    return { page, quote };
  };

  return {
    async 'quotes.offer'(_raw: unknown, deps: D, ctx?: C) {
      const tab = await behind(deps, ctx);
      if (!tab) return null;
      // One more than is kept, to know that it was more.
      const read = await selectionOf(deps.api, tab.id, MAX_QUOTE * 2);
      if (!read || !isHttpUrl(read.href) || deps.isPrivate(read.href)) return null;
      const { text: words, cut } = cleanQuote(read.text);
      if (!words) return null;
      const url = stripCredentials(read.href);
      const have = (await pageAt(deps, url))?.quotes;
      if (have?.some((q) => q.text === words)) return null;
      return { text: words, url, title: tab.title || url, ...(cut ? { cut: true as const } : {}) };
    },

    async 'quotes.save'(raw: unknown, deps: D, ctx?: C) {
      const a = fields(raw);
      const url = stripCredentials(text(a.url));
      const { text: words } = cleanQuote(text(a.text, MAX_QUOTE));
      if (!words || !isHttpUrl(url)) throw wire.bad();
      const tab = await behind(deps, ctx);
      // The page behind Tagged went elsewhere meanwhile, or its site is private now.
      if (!tab || deps.isPrivate(url) || normalisedKey(urlOf(tab)) !== normalisedKey(url)) {
        throw wire.gone();
      }
      const now = deps.now();
      const key = (await pageAt(deps, url))?.key ?? normalisedKey(url);
      const matchKey = matchKeyOf(url, await workCollapseOptions(deps.api));
      return deps.db.transaction('rw', deps.db.pages, deps.db.history, async () => {
        const page = await deps.db.pages.get(key);
        if ((page?.quotes?.length ?? 0) >= MAX_QUOTES) {
          return { summary: `A page keeps up to ${MAX_QUOTES} quotes. Remove one first.` };
        }
        let at = now;
        while (page?.quotes?.some((q) => q.at === at)) at += 1;
        const change: QuoteChange = {
          op: 'add',
          key,
          url: page?.url ?? url,
          title: page?.title ?? (tab.title || url),
          quote: { text: words, at },
          ...(page ? {} : { made: true, ...(matchKey ? { matchKey } : {}) }),
        };
        if (!(await applyQuote(deps.db, change, false, now))) {
          return { summary: 'That quote is saved already.' };
        }
        return {
          summary: 'Saved the quote with this page. Search finds it by its words.',
          ...(await record(deps, ctx, `Saved a quote from “${change.title}”`, change)),
        };
      });
    },

    async 'quotes.list'(raw: unknown, deps: D, ctx?: C) {
      const url = text(fields(raw).url);
      await deps.sites.ready();
      const none = { key: '', here: false, quotes: [] };
      if (!isHttpUrl(url) || deps.isPrivate(url)) return none;
      const page = await pageAt(deps, url);
      if (!page?.quotes || deps.isPrivate(page.url)) return none;
      const tab = await behind(deps, ctx);
      return {
        key: page.key,
        here: tab !== undefined && isPage(tab, page.key),
        quotes: page.quotes.map((q) => ({ ...q, link: quoteUrl(page.url, q.text) })),
      };
    },

    async 'quotes.remove'(raw: unknown, deps: D, ctx?: C) {
      const { page, quote } = await saved(deps, raw);
      const { key, url, title } = page;
      const change: QuoteChange = { op: 'remove', key, url, title, quote };
      return deps.db.transaction('rw', deps.db.pages, deps.db.history, async () => {
        if (!(await applyQuote(deps.db, change, false, deps.now()))) throw wire.gone();
        const step = await record(deps, ctx, `Removed a quote from “${title}”`, change);
        return { summary: 'Removed the quote', ...step };
      });
    },

    async 'quotes.open'(raw: unknown, deps: D, ctx?: C) {
      const { page, quote } = await saved(deps, raw);
      const tab = await behind(deps, ctx);
      if (!tab || !isPage(tab, page.key)) throw wire.gone();
      const [frame] = await deps.api.scripting.executeScript({
        target: { tabId: tab.id },
        func: showText,
        args: [quote.text.split('\n')[0] as string],
      });
      return { found: frame?.result === true };
    },
  };
}
