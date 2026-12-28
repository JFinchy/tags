// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fav as Component } from './Fav';

const GLOBE = [90, 90, 90, 255];
const PAGE = 'https://a.example/x';
let cache: Record<string, number[]>;
let Fav: typeof Component;
const pageOf = (src: string) => new URL(src).searchParams.get('pageUrl') as string;

beforeEach(async () => {
  cache = {};
  vi.stubGlobal('chrome', { runtime: { getURL: (p: string) => `chrome-extension://me${p}` } });
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void;
      naturalWidth = 32;
      naturalHeight = 32;
      url = '';
      set src(value: string) {
        this.url = value;
        queueMicrotask(() => this.onload?.());
      }
      get src() {
        return this.url;
      }
    }
  );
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
  vi.resetModules();
  ({ Fav } = await import('./Fav'));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const box = (c: HTMLElement) => c.firstElementChild as HTMLElement;
const load = (c: HTMLElement) => fireEvent.load(c.querySelector('img') as HTMLImageElement);

describe('Fav', () => {
  it.each([
    ['a colored mark on no plate', [200, 0, 0, 255], 'plain'],
    ['a white mark on a dark plate', [250, 250, 250, 255], 'white'],
    ['a black mark on a white plate', [10, 10, 10, 255], 'dark'],
    ['a black mark with some color on no plate', [10, 10, 10, 255, 200, 0, 0, 255], 'plain'],
  ])('draws %s', async (_, pixels, tone) => {
    cache[PAGE] = pixels;
    const { container } = render(<Fav site="a.example" url={PAGE} />);
    expect(container.textContent).toBe('A');
    load(container);
    await waitFor(() => expect(box(container).className).toBe(`fav ${tone}`));
    expect(container.textContent).toBe('');
  });

  it('keeps the letter for a site Chrome has no icon for', async () => {
    const { container } = render(<Fav site="a.example" url={PAGE} />);
    load(container);
    await waitFor(() => expect(container.querySelector('img')).toBeNull());
    expect(box(container).className).toBe('fav letter');
    expect(container.textContent).toBe('A');
  });

  it('falls back to what Chrome kept when the tab’s own icon does not load', () => {
    const own = 'https://a.example/i.png';
    const { container } = render(<Fav site="a.example" url={PAGE} own={own} />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(own);
    load(container);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(own);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(pageOf(container.querySelector('img')?.getAttribute('src') as string)).toBe(PAGE);
  });

  it('is a letter for a page with no site, and outside the extension', () => {
    vi.stubGlobal('chrome', undefined);
    const { container } = render(<Fav site="" url="https:///" />);
    expect(container.textContent).toBe('?');
    expect(container.querySelector('img')).toBeNull();
  });
});
