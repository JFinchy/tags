/**
 * Window tiling (§7.15). Extensions cannot size the panes inside a split, so halves and quarters
 * size WINDOWS, on the work area of the screen the current window is on (negative coordinates and
 * all). Every change can be undone: the old bounds and states are kept for the session.
 */

import type { BrowserWindow, ChromeApi, DisplayInfo, Rect } from '../../platform/chrome-api';

export const LAYOUTS = ['halves', 'main-side', 'quarters', 'left', 'right'] as const;
export type Layout = (typeof LAYOUTS)[number];

/** Chrome will not make a browser window narrower than about this. */
export const MIN_WIDTH = 500;
export const MIN_HEIGHT = 300;

export const LAYOUT_UNDO_KEY = 'tagged.layout.undo';

/** A slot at least as big as Chrome allows, moved back inside the work area if that pushes it out. */
function fit(area: Rect, r: Rect): Rect {
  const width = Math.min(area.width, Math.max(MIN_WIDTH, r.width));
  const height = Math.min(area.height, Math.max(MIN_HEIGHT, r.height));
  return {
    left: Math.min(r.left, area.left + area.width - width),
    top: Math.min(r.top, area.top + area.height - height),
    width,
    height,
  };
}

function columns(area: Rect, first: number): [Rect, Rect] {
  const w = Math.floor(area.width * first);
  return [
    fit(area, { ...area, width: w }),
    fit(area, { ...area, left: area.left + w, width: area.width - w }),
  ];
}

export const halves = (area: Rect) => columns(area, 1 / 2);

export function slotsFor(layout: Layout, area: Rect): Rect[] {
  if (layout === 'halves') return halves(area);
  if (layout === 'main-side') return columns(area, 2 / 3);
  if (layout === 'left') return [halves(area)[0]];
  if (layout === 'right') return [halves(area)[1]];
  const h = Math.floor(area.height / 2);
  return halves(area).flatMap((c) => [
    fit(area, { ...c, height: h }),
    fit(area, { ...c, top: area.top + h, height: area.height - h }),
  ]);
}

const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));

const rectOf = (w: BrowserWindow): Rect => ({
  left: w.left ?? 0,
  top: w.top ?? 0,
  width: w.width ?? 1280,
  height: w.height ?? 720,
});

/** The screen most of the window is on, else the primary one. */
export function displayOf(
  displays: readonly DisplayInfo[],
  w: BrowserWindow
): DisplayInfo | undefined {
  const at = rectOf(w);
  const best = [...displays].sort((a, b) => overlap(b.bounds, at) - overlap(a.bounds, at))[0];
  if (best && overlap(best.bounds, at) > 0) return best;
  return displays.find((d) => d.isPrimary) ?? best;
}

async function workAreaFor(api: ChromeApi, w: BrowserWindow): Promise<Rect> {
  const found = displayOf(await api.system.display.getInfo().catch(() => []), w);
  return found?.workArea ?? rectOf(w);
}

/** A full-screen, maximised or minimised window ignores bounds until it is normal again. */
async function setBounds(api: ChromeApi, w: BrowserWindow, bounds: Rect): Promise<void> {
  if (w.state !== undefined && w.state !== 'normal') {
    await api.windows.update(w.id, { state: 'normal' });
  }
  await api.windows.update(w.id, { state: 'normal', ...bounds });
}

export interface WindowPlace extends Rect {
  id: number;
  state?: BrowserWindow['state'];
}

export const placeOfWindow = (w: BrowserWindow): WindowPlace => ({
  id: w.id,
  state: w.state,
  ...rectOf(w),
});

/** Puts windows back. A window that is gone is skipped; a place now off screen is brought on. */
export async function restorePlaces(
  api: ChromeApi,
  places: readonly WindowPlace[]
): Promise<number> {
  let restored = 0;
  for (const { id, state, ...rect } of places) {
    try {
      const now = await api.windows.get(id);
      try {
        await setBounds(api, now, rect);
      } catch {
        // Chrome refuses bounds less than half on screen (a screen was unplugged).
        const area = await workAreaFor(api, now);
        await setBounds(
          api,
          await api.windows.get(id),
          fit(area, { ...rect, left: area.left, top: area.top })
        );
      }
      if (state && state !== 'normal' && state !== 'locked-fullscreen') {
        await api.windows.update(id, { state });
      }
      restored += 1;
    } catch {
      // Closed since.
    }
  }
  return restored;
}

/** Normal, non-private windows: the ones tiling and merging may touch. */
export async function ownWindows(api: ChromeApi): Promise<BrowserWindow[]> {
  return (await api.windows.getAll()).filter(
    (w) =>
      w.incognito !== true && (w.type ?? 'normal') === 'normal' && w.state !== 'locked-fullscreen'
  );
}

/** Tiles two given windows. False (with both put back) when Chrome refuses. */
export async function tileTwo(
  api: ChromeApi,
  first: BrowserWindow,
  secondId: number,
  slots: (area: Rect) => [Rect, Rect]
): Promise<boolean> {
  const places = [placeOfWindow(first)];
  try {
    const second = await api.windows.get(secondId);
    places.push(placeOfWindow(second));
    const [a, b] = slots(await workAreaFor(api, first));
    await setBounds(api, first, a);
    await setBounds(api, second, b);
    return true;
  } catch {
    await restorePlaces(api, places);
    return false;
  }
}

export interface TileResult {
  status: 'done' | 'refused' | 'failed';
  summary: string;
  /** The old places, for Undo. */
  undo?: WindowPlace[];
}

const NAMES: Record<Layout, string> = {
  halves: 'in halves',
  'main-side': 'as main and side',
  quarters: 'in quarters',
  left: 'on the left half',
  right: 'on the right half',
};

/**
 * Tiles the current window and, for the multi-window layouts, the others: those on the same screen
 * first, visible before minimised, most recently used (`recent`) first.
 */
export async function tileWindows(
  api: ChromeApi,
  currentId: number,
  layout: Layout,
  recent: readonly number[] = []
): Promise<TileResult> {
  const all = await ownWindows(api);
  const current = all.find((w) => w.id === currentId);
  if (!current) return { status: 'refused', summary: 'Private and popup windows are not tiled.' };
  const displays = await api.system.display.getInfo().catch(() => []);
  const here = displayOf(displays, current);
  const area = here?.workArea ?? rectOf(current);
  const slots = slotsFor(layout, area);
  const rank = (w: BrowserWindow) => {
    const at = recent.indexOf(w.id);
    return (
      (displayOf(displays, w)?.id === here?.id ? 0 : 2_000_000) +
      (w.state === 'minimized' ? 1_000_000 : 0) +
      (at < 0 ? recent.length : at)
    );
  };
  const chosen = [
    current,
    ...all.filter((w) => w.id !== currentId).sort((a, b) => rank(a) - rank(b)),
  ].slice(0, slots.length);
  if (slots.length > 1 && chosen.length < 2) {
    return { status: 'refused', summary: 'Tiling needs at least two windows.' };
  }
  const undo = chosen.map(placeOfWindow);
  try {
    for (const [i, w] of chosen.entries()) await setBounds(api, w, slots[i] as Rect);
  } catch {
    await restorePlaces(api, undo);
    return {
      status: 'failed',
      summary: 'Chrome would not place the windows, so they were put back.',
    };
  }
  const n = chosen.length;
  return {
    status: 'done',
    summary: `Tiled ${n} ${n === 1 ? 'window' : 'windows'} ${NAMES[layout]}.`,
    undo,
  };
}
