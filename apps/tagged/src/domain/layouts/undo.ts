/** One level of Undo for the last tiling or merge, kept for the browser session. */

import type { ChromeApi } from '../../platform/chrome-api';
import { type MergeRecord, unmerge } from './merge';
import { LAYOUT_UNDO_KEY, restorePlaces, type WindowPlace } from './tile';

export type LayoutUndo = { places: WindowPlace[] } | { merge: MergeRecord };

/** Reading and rewriting the record take turns: tabs are suspended many at a time. */
let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn);
  chain = next.catch(() => undefined);
  return next;
}

const read = async (api: ChromeApi) =>
  (await api.storage.session.get(LAYOUT_UNDO_KEY))[LAYOUT_UNDO_KEY] as LayoutUndo | undefined;

/**
 * Chrome may give a tab a new id when it discards it: the merge record follows, or Undo would
 * take the tab for a closed one. Register synchronously at worker start.
 */
export function registerLayoutUndo(api: ChromeApi): () => void {
  return api.tabs.onReplaced((added, removed) => {
    inTurn(async () => {
      const undo = await read(api);
      if (!undo || !('merge' in undo)) return;
      const id = (old: number) => (old === removed ? added : old);
      const { merge } = undo;
      await saveLayoutUndo(api, {
        merge: {
          ...merge,
          order: merge.order.map(id),
          windows: merge.windows.map((w) => ({
            ...w,
            tabs: w.tabs.map((t) => ({ ...t, id: id(t.id) })),
            splits: w.splits.map(([a, b]) => [id(a), id(b)]),
          })),
        },
      });
    }).catch((e) => console.error('[tagged] layout undo: could not follow a tab', String(e)));
  });
}

export async function saveLayoutUndo(api: ChromeApi, undo: LayoutUndo): Promise<void> {
  await api.storage.session.set({ [LAYOUT_UNDO_KEY]: undo });
}

export async function undoLayout(api: ChromeApi): Promise<string> {
  const undo = await inTurn(async () => {
    const taken = await read(api);
    if (taken) await api.storage.session.remove(LAYOUT_UNDO_KEY);
    return taken;
  });
  if (!undo) return 'No tiling or merge to undo.';
  if ('places' in undo) {
    const n = await restorePlaces(api, undo.places);
    return `Put ${n} ${n === 1 ? 'window' : 'windows'} back.`;
  }
  const r = await unmerge(api, undo.merge);
  const said = [`Moved ${r.tabs} ${r.tabs === 1 ? 'tab' : 'tabs'} back to their windows.`];
  if (r.left > 0) {
    const stayed = r.left === 1 ? '1 stayed where it is' : `${r.left} stayed where they are`;
    said.push(`${stayed} (shared, private or moved since).`);
  }
  if (r.failed > 0) said.push(`${r.failed} could not be moved and are still in this one.`);
  if (r.gone > 0) said.push(`${r.gone} ${r.gone === 1 ? 'is' : 'are'} no longer open.`);
  return said.join(' ');
}
