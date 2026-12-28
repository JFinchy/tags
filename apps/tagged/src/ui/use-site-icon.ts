import { type SyntheticEvent, useState } from 'react';

type Tone = 'white' | 'dark' | 'plain';

/** `.invalid` never resolves, so Chrome can only ever answer this with its default globe. */
const NO_SUCH_PAGE = 'http://no-icon.invalid/';

/**
 * Chrome's cached icon for a page (the `favicon` permission): read from the browser, no request to
 * the site. Only for Tagged's own pages: `_favicon` is never web accessible.
 */
function faviconUrl(page: string): string | undefined {
  if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) return undefined;
  return `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(page)}&size=32`;
}

/** The front page of the page's site; undefined when the page is that, or is not on the web. */
function rootOf(page: string): string | undefined {
  try {
    const url = new URL(page);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    const root = `${url.origin}/`;
    return root === url.href ? undefined : root;
  } catch {
    return undefined;
  }
}

/** Whether nearly all that can be seen is near white or near black, which a like plate would hide. */
function toneOf(rgba: Uint8ClampedArray): Tone {
  let seen = 0;
  let pale = 0;
  let deep = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] as number) < 32) continue;
    const [r, g, b] = [rgba[i] as number, rgba[i + 1] as number, rgba[i + 2] as number];
    seen += 1;
    if (Math.min(r, g, b) >= 225) pale += 1;
    else if (Math.max(r, g, b) <= 64) deep += 1;
  }
  if (!seen) return 'plain';
  return pale >= seen * 0.95 ? 'white' : deep >= seen * 0.95 ? 'dark' : 'plain';
}

/** The picture itself, to compare two and to choose its plate; undefined when unreadable. */
function read(img: HTMLImageElement): { pixels: string; tone: Tone } | undefined {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(img, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return { pixels: canvas.toDataURL(), tone: toneOf(data) };
  } catch {
    return undefined;
  }
}

function fetchPicture(page: string): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(undefined);
    img.src = faviconUrl(page) as string;
  });
}

let globe: Promise<string | undefined> | undefined;
/** What Chrome answers for a site it has no icon for. Read once; a failure is read again. */
function globePixels(): Promise<string | undefined> {
  globe ??= fetchPicture(NO_SUCH_PAGE).then((img) => {
    const found = img && read(img)?.pixels;
    if (found === undefined) globe = undefined;
    return found;
  });
  return globe;
}

type Look = 'globe' | Tone;

async function lookAt(img: HTMLImageElement): Promise<Look> {
  const own = read(img);
  // Asked twice: one failed read must not leave globes on screen.
  const none = (await globePixels()) ?? (await globePixels());
  if (!own) return 'plain';
  if (own.pixels === none) return 'globe';
  return own.tone;
}

const roots = new Map<string, Promise<Look | 'failed'>>();
/** One look per site, however many of its articles are listed, until the page is reloaded. */
function lookAtRoot(root: string): Promise<Look | 'failed'> {
  let look = roots.get(root);
  if (!look) {
    look = fetchPicture(root).then((img) => {
      if (img) return lookAt(img);
      roots.delete(root);
      return 'failed' as const;
    });
    roots.set(root, look);
  }
  return look;
}

interface Judged {
  of: string;
  /** Absent: the letter. */
  shown?: { src: string; tone: Tone };
}

/**
 * The icon to show for a page. Chrome knows icons by exact page, so a page it has none for borrows
 * its site's front page's. `img`: the picture to put on the page, unseen until `tone` is there;
 * absent when only the letter is left.
 */
export function useSiteIcon(url: string): {
  tone?: Tone;
  img?: {
    key: string;
    src: string;
    onLoad?: (e: SyntheticEvent<HTMLImageElement>) => void;
    onError: () => void;
  };
} {
  const page = faviconUrl(url);
  const [state, setState] = useState<Judged>();
  const judged = state && state.of === page ? state : undefined;
  const shown = judged?.shown;
  const judge = async (img: HTMLImageElement, of: string) => {
    let src = of;
    let look: Look | 'failed' = await lookAt(img);
    const root = look === 'globe' ? rootOf(url) : undefined;
    if (root) {
      src = faviconUrl(root) as string;
      look = await lookAtRoot(root);
    }
    setState({
      of,
      ...(look === 'globe' || look === 'failed' ? {} : { shown: { src, tone: look } }),
    });
  };
  if (!page || (judged && !shown)) return {};
  return {
    tone: shown?.tone,
    img: {
      key: page,
      src: shown?.src ?? page,
      onLoad: judged ? undefined : (e) => void judge(e.currentTarget, page),
      onError: () => setState({ of: page }),
    },
  };
}
