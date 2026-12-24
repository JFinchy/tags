// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteIcon as Component } from './SiteIcon';

/** RGBA pixels of what Chrome hands back. A page not listed gets its default globe. */
const GLOBE = [90, 90, 90, 255];
const RED = [200, 0, 0, 255];
const WHITE = [255, 255, 255, 255];
const CLEAR = [0, 0, 0, 0];
let cache: Record<string, number[]>;
/** Every picture loaded off screen, by the page asked for. */
let asked: string[];
/** Off-screen loads of these pages fail, once each entry. */
let failing: string[];
let SiteIcon: typeof Component;

const pageOf = (src: string) => new URL(src).searchParams.get('pageUrl') as string;

beforeEach(async () => {
  cache = {};
  asked = [];
  failing = [];
  vi.stubGlobal('chrome', { runtime: { getURL: (p: string) => `chrome-extension://me${p}` } });
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void;
      onerror?: () => void;
      naturalWidth = 32;
      naturalHeight = 32;
      url = '';
      set src(value: string) {
        this.url = value;
        const page = pageOf(value);
        asked.push(page);
        const at = failing.indexOf(page);
        if (at >= 0) failing.splice(at, 1);
        queueMicrotask(() => (at >= 0 ? this.onerror?.() : this.onload?.()));
      }
      get src() {
        return this.url;
      }
    }
  );
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(32);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(32);
  let drawn = GLOBE;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        drawImage: (from: { src: string }) => {
          drawn = cache[pageOf(from.src)] ?? GLOBE;
        },
        getImageData: () => ({ data: Uint8ClampedArray.from(drawn) }),
      }) as never
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => `data:${drawn}`);
  // A fresh copy: what one test read must not stand in for the next one's.
  vi.resetModules();
  ({ SiteIcon } = await import('./SiteIcon'));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PAGE = 'https://a.example/x?q=1&b=2#c';
const ROOT = 'https://a.example/';
const BLANK = 'http://no-icon.invalid/';
const show = (url = PAGE) => render(<SiteIcon url={url} letter="A" />);
const img = (c: HTMLElement) => c.querySelector('img');
const load = (c: HTMLElement) => fireEvent.load(img(c) as HTMLImageElement);
const shownPage = (c: HTMLElement) => pageOf(img(c)?.getAttribute('src') as string);
const letterGone = (c: HTMLElement) => waitFor(() => expect(c.textContent).toBe(''));
const imageGone = (c: HTMLElement) => waitFor(() => expect(img(c)).toBeNull());

describe('SiteIcon', () => {
  it('asks Chrome for the cached icon of exactly this page, lazily and as decoration', () => {
    const { container } = show();
    const el = img(container) as HTMLImageElement;
    const src = new URL(el.getAttribute('src') as string);
    expect(src.pathname).toBe('/_favicon/');
    expect(src.searchParams.get('pageUrl')).toBe(PAGE);
    expect(src.searchParams.get('size')).toBe('32');
    expect(el.getAttribute('alt')).toBe('');
    expect(el.getAttribute('loading')).toBe('lazy');
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    // The letter holds the place until the icon is known to be one.
    expect(container.textContent).toBe('A');
    expect(el.className).toContain('opacity-0');
    expect(asked).toEqual([]);
  });

  it('shows a site’s own icon at its own size, on a white plate', async () => {
    cache[PAGE] = RED;
    const { container } = show();
    load(container);
    await letterGone(container);
    const classes = img(container)?.className.split(' ');
    expect(classes).toContain('bg-white');
    expect(classes).toContain('size-8');
    expect(classes).not.toContain('opacity-0');
    expect(classes?.some((c) => /^p-[1-9]/.test(c))).toBe(false);
    expect(asked).toEqual([BLANK]);
  });

  it.each([
    ['all white', [...WHITE, ...WHITE, ...CLEAR], 'bg-neutral-800'],
    ['nearly all near-white', [...Array(19).fill(WHITE).flat(), ...RED], 'bg-neutral-800'],
    ['white with a good part coloured', [...WHITE, ...WHITE, ...RED], 'bg-white'],
    ['light grey, not near white', [200, 200, 200, 255], 'bg-white'],
    ['yellow', [255, 255, 0, 255], 'bg-white'],
    ['a faint white haze round a dark mark', [255, 255, 255, 10, ...RED], 'bg-white'],
    ['nothing visible', [...CLEAR], 'bg-white'],
  ])('plates an icon that is %s on %s', async (_, pixels, plate) => {
    cache[PAGE] = pixels;
    const { container } = show();
    load(container);
    await letterGone(container);
    expect(img(container)?.className.split(' ')).toContain(plate);
  });

  it('tries the site’s root when the page only has Chrome’s globe', async () => {
    cache[ROOT] = WHITE;
    const { container } = show();
    load(container);
    await letterGone(container);
    expect(shownPage(container)).toBe(ROOT);
    expect(img(container)?.className).toContain('bg-neutral-800');
    // Its own load changes nothing.
    load(container);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shownPage(container)).toBe(ROOT);
  });

  it('keeps the letter when neither the page nor the root has an icon', async () => {
    const { container } = show();
    load(container);
    await imageGone(container);
    expect(container.textContent).toBe('A');
  });

  it('looks each root and the globe up once, however many articles ask', async () => {
    cache[ROOT] = RED;
    const { container } = render(
      <>
        {[1, 2, 3].map((n) => (
          <SiteIcon key={n} url={`https://a.example/${n}`} letter="A" />
        ))}
        <SiteIcon url="https://b.example/1" letter="B" />
      </>
    );
    for (const el of container.querySelectorAll('img')) fireEvent.load(el);
    await waitFor(() => expect(container.textContent).toBe('B'));
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(3));
    expect([...asked].sort()).toEqual([ROOT, 'https://b.example/', BLANK].sort());
  });

  it('asks no root for a page that is the root, or is not on the web', async () => {
    for (const url of [ROOT, 'file:///tmp/a.html', 'not a url']) {
      const { container } = show(url);
      load(container);
      await imageGone(container);
      cleanup();
    }
    expect(asked).toEqual([BLANK]);
  });

  it('reads a root again after it failed to load', async () => {
    cache[ROOT] = RED;
    failing = [ROOT];
    const first = show();
    load(first.container);
    await imageGone(first.container);
    cleanup();
    const second = show();
    load(second.container);
    await letterGone(second.container);
  });

  it('keeps the letter when the picture fails', () => {
    const { container } = show();
    fireEvent.error(img(container) as HTMLImageElement);
    expect(img(container)).toBeNull();
    expect(container.textContent).toBe('A');
  });

  it('keeps the letter when the root’s picture fails on screen', async () => {
    cache[ROOT] = RED;
    const { container } = show();
    load(container);
    await letterGone(container);
    fireEvent.error(img(container) as HTMLImageElement);
    expect(container.textContent).toBe('A');
  });

  it('reads the globe again after one failure, for every icon that was waiting', async () => {
    failing = [BLANK];
    const { container } = render(
      <>
        <SiteIcon url="https://a.example/1" letter="A" />
        <SiteIcon url="https://b.example/1" letter="B" />
      </>
    );
    for (const el of container.querySelectorAll('img')) fireEvent.load(el);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(0));
    expect(container.textContent).toBe('AB');
    expect(asked.filter((p) => p === BLANK)).toHaveLength(2);
  });

  it('does not keep a failed globe read for later icons', async () => {
    failing = [BLANK, BLANK];
    const first = show();
    load(first.container);
    // Nothing to compare with: what Chrome gave is shown.
    await letterGone(first.container);
    cleanup();
    const second = show();
    load(second.container);
    await imageGone(second.container);
  });

  it('shows what Chrome gives when pictures cannot be read', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { container } = show();
    load(container);
    await letterGone(container);
    expect(img(container)?.className).toContain('bg-white');
    expect(shownPage(container)).toBe(PAGE);
  });

  it('judges a new address afresh, in a new image', async () => {
    const { container, rerender } = show();
    const before = img(container);
    load(container);
    await imageGone(container);
    rerender(<SiteIcon url={PAGE} letter="A" />);
    expect(img(container)).toBeNull();
    cache['https://b.example/'] = RED;
    rerender(<SiteIcon url="https://b.example/" letter="B" />);
    expect(shownPage(container)).toBe('https://b.example/');
    expect(img(container)).not.toBe(before);
    load(container);
    await letterGone(container);
    const red = img(container);
    rerender(<SiteIcon url="https://c.example/" letter="C" />);
    expect(img(container)).not.toBe(red);
  });

  it('is the letter where there is no extension runtime', () => {
    vi.stubGlobal('chrome', undefined);
    const { container } = show();
    expect(img(container)).toBeNull();
    expect(container.textContent).toBe('A');
  });
});
