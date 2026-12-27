import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiProblem } from '../../domain/ai/local';
import { tagKey } from '../../domain/tags/names';
import type { PaletteTransport } from '../runtime-client';
import type { TagOption } from './parts';

/** Every tag, so the field itself can find middles and slips. The worker sorts by use. */
export const TAG_LIMIT = 1000;

/** What a tag field offers: your tags and, for one page, the ones its site's other pages carry. */
export function useTagOptions(transport: PaletteTransport, url?: string): TagOption[] {
  const [tags, setTags] = useState<TagOption[]>([]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const all = await transport.send('tags.suggest', { prefix: '', limit: TAG_LIMIT });
      if (!alive || !Array.isArray(all)) return;
      setTags(all);
      if (!url) return;
      const near = await transport.send('tags.suggestForPage', { url, limit: 10 });
      if (!alive || !Array.isArray(near)) return;
      const site = new URL(url).host;
      const by = new Map(near.map((n) => [tagKey(n.name), { count: n.count, site }]));
      setTags(all.map((t) => ({ ...t, near: by.get(tagKey(t.name)) })));
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [transport, url]);
  return tags;
}

export interface PageToTag {
  url: string;
  title: string;
  tagNames: readonly string[];
}

export interface Offer {
  /** `similar`: from pages like it, without AI. `model`: from the model that is set up. */
  kind: 'similar' | 'model';
  tags: string[];
  source?: string;
  model?: string;
  problem?: AiProblem;
}

/**
 * For adding tags to one page: what its site's rule fills in, and what AI suggests. Taking a
 * filled-in tag off is a correction, sent with what was added instead when it is saved.
 */
export function usePageTags(transport: PaletteTransport, page: PageToTag | undefined) {
  const [defaults, setDefaults] = useState<string[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const removed = useRef(new Set<string>());
  const url = page?.url;
  const title = page?.title ?? '';
  const own = page?.tagNames.map(tagKey).join('\n') ?? '';

  useEffect(() => {
    let alive = true;
    removed.current = new Set();
    setDefaults([]);
    setOffers([]);
    if (!url) return;
    const has = new Set(own.split('\n'));
    const fresh = (names: unknown) =>
      (Array.isArray(names) ? (names as string[]) : []).filter((n) => !has.has(tagKey(n)));
    const quiet = () => undefined;
    const requestId = crypto.randomUUID();
    transport.send('tags.defaultsForPage', { url, title }).then((r) => {
      if (alive) setDefaults(fresh(r?.tags));
    }, quiet);
    for (const kind of ['similar', 'model'] as const) {
      const id = kind === 'model' ? { requestId } : {};
      transport.send('ai.suggestTags', { url, title, kind, ...id }).then((r) => {
        if (!alive || !r) return;
        const { source, model, problem } = r;
        setOffers((old) => [
          ...old.filter((o) => o.kind !== kind),
          { kind, tags: fresh(r.tags), source, model, problem },
        ]);
      }, quiet);
    }
    return () => {
      alive = false;
      // The model may still be thinking about a page nobody is tagging any more.
      transport.send('ai.cancel', { requestId })?.then(quiet, quiet);
    };
  }, [transport, url, title, own]);

  const removeDefault = useCallback((name: string) => {
    removed.current.add(name);
    setDefaults((old) => old.filter((n) => n !== name));
  }, []);

  /** Call when the tags are saved. `added`: the one tag put there instead, if there was one. */
  const reportCorrections = useCallback(
    (added?: string) => {
      if (!url) return;
      for (const name of removed.current) {
        transport
          .send('learned.tagCorrection', { url, removed: name, ...(added ? { added } : {}) })
          ?.catch(() => undefined);
      }
      removed.current = new Set();
    },
    [transport, url]
  );

  return { defaults, offers, removeDefault, reportCorrections };
}
