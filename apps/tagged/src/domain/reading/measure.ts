/**
 * Length and "how far" (§7.18), read from the open tab. It works only where Tagged already has
 * page access (the tab the person just used it on, or sites they granted for another feature);
 * elsewhere the script is refused and both stay unknown. No permission is asked for.
 */
import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { isHttpUrl, normalisedKey } from '../url-key';

export interface Measure {
  words: number;
  progress: number;
  title: string;
}

const TIMEOUT_MS = 1500;

/** Injected into the page: no closure, so Chrome can serialise it. */
export function readArticle() {
  const root = document.scrollingElement ?? document.documentElement;
  const body = (document.querySelector('article') ?? document.body) as HTMLElement | null;
  const height = root?.scrollHeight ?? 0;
  // Word boundaries of the language, so text written without spaces is counted too.
  let words = 0;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  for (const part of segmenter.segment(body?.innerText ?? '')) if (part.isWordLike) words += 1;
  // Nothing scrolled (the page fits, or scrolls inside itself) says nothing about how far.
  const top = root?.scrollTop ?? 0;
  return {
    href: location.href,
    title: document.title,
    words,
    progress: top > 0 && height > 0 ? Math.min(1, (top + window.innerHeight) / height) : 0,
  };
}

export async function measureTab(api: ChromeApi, tab: Tab): Promise<Measure | undefined> {
  const url = tab.url;
  if (!isHttpUrl(url) || tab.incognito || tab.discarded || tab.status === 'unloaded') return;
  let timer: ReturnType<typeof setTimeout> | number | undefined;
  try {
    const result = await Promise.race([
      api.scripting.executeScript({ target: { tabId: tab.id }, func: readArticle }),
      new Promise<undefined>((done) => {
        timer = setTimeout(done, TIMEOUT_MS);
      }),
    ]);
    const read = result?.[0]?.result;
    // The tab may have moved on since it was listed: another page's numbers are not kept.
    if (!read || normalisedKey(read.href) !== normalisedKey(url)) return;
    return {
      words: Number(read.words) || 0,
      progress: Number(read.progress) || 0,
      title: String(read.title ?? '').slice(0, 2000),
    };
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }
}
