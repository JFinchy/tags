/** Pick up where you left off (`tags-qza8`): the cards on leaving and coming back to a workspace. */
import type { TaggedDb } from '../domain/db';
import type { SiteLookup } from '../domain/sites/registry';
import { MAX_WORKSPACE_NOTE } from '../domain/text-fields';
import { collectPages, matchWorkspace } from '../domain/workspaces';
import { newsSince, readPickup, whenLeft, writePickup } from '../domain/workspaces/left';
import { WORKSPACE_LOCK } from '../domain/workspaces/links';
import type { ChromeApi } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import type { Place } from './access';
import { recordHistorySafe } from './history-wire';

export interface PickupView {
  /** You came back to this one, and there is a note or news. */
  back?: { id: string; name: string; when: string; note?: string; news: string[] };
  /** You left this one. */
  ask?: { id: string; name: string; note?: string };
}

export interface PickupMessages {
  'workspaces.pickup': { args: Record<string, never>; result: PickupView };
  'workspaces.pickupHide': { args: { card: 'back' | 'ask' }; result: { done: true } };
  /** Writes the note, or clears it with an empty one, and hides the card it was asked from. */
  'workspaces.note': {
    args: { id: string; note: string; card: 'back' | 'ask' };
    result: { summary: string; step?: string };
  };
}

interface PickupDeps {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: SiteLookup;
}

export function createPickupHandlers<D extends PickupDeps, C extends { place?: Place }>(
  bad: () => Error
) {
  const object = (raw: unknown): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw bad();
    return raw as Record<string, unknown>;
  };
  const cardOf = (v: unknown): 'back' | 'ask' => {
    if (v !== 'back' && v !== 'ask') throw bad();
    return v;
  };
  const hide = async (deps: D, card: 'back' | 'ask', id?: string) => {
    const now = await readPickup(deps.api);
    if (id !== undefined && now[card]?.id !== id) return;
    const { [card]: _, ...rest } = now;
    await writePickup(deps.api, rest);
  };
  return {
    async 'workspaces.pickup'(_raw: unknown, deps: D): Promise<PickupView> {
      const { back, ask } = await readPickup(deps.api);
      const out: PickupView = {};
      const left = ask && (await deps.db.workspaces.get(ask.id));
      if (left) {
        out.ask = { id: left.id, name: left.name, ...(left.note ? { note: left.note } : {}) };
      }
      const here = back && (await deps.db.workspaces.get(back.id));
      if (back && here) {
        const pages = await collectPages(deps.api, deps.db, deps.sites);
        const { matched } = matchWorkspace(here, pages);
        const news = await newsSince(deps.db, matched, back.since, back.until);
        if (here.note || news.length) {
          out.back = {
            id: here.id,
            name: here.name,
            when: whenLeft(back.since, deps.now()),
            ...(here.note ? { note: here.note } : {}),
            news,
          };
        }
      }
      return out;
    },

    async 'workspaces.pickupHide'(raw: unknown, deps: D): Promise<{ done: true }> {
      const card = cardOf(object(raw).card);
      await deps.locks.request(WORKSPACE_LOCK, () => hide(deps, card));
      return { done: true };
    },

    async 'workspaces.note'(raw: unknown, deps: D, ctx?: C) {
      const { id, note: typed, card: from } = object(raw);
      const card = cardOf(from);
      if (typeof id !== 'string' || id.length > 100) throw bad();
      if (typeof typed !== 'string' || typed.length > MAX_WORKSPACE_NOTE) throw bad();
      const after = typed.trim();
      return deps.locks.request(WORKSPACE_LOCK, async () => {
        const done = await deps.db.transaction('rw', deps.db.workspaces, async () => {
          const row = await deps.db.workspaces.get(id);
          if (!row) return undefined;
          const { note: before = '', ...rest } = row;
          if (before !== after) {
            await deps.db.workspaces.put({
              ...rest,
              ...(after ? { note: after } : {}),
              updatedAt: deps.now(),
            });
          }
          return { name: row.name, before };
        });
        await hide(deps, card, id);
        if (!done) return { summary: 'That workspace no longer exists.' };
        const { name, before } = done;
        if (before === after) return { summary: '' };
        const row = await recordHistorySafe(deps.db, {
          kind: 'workspaces.note',
          label: after ? `Wrote a note for “${name}”` : `Cleared the note of “${name}”`,
          place: ctx?.place ?? 'page',
          at: deps.now(),
          parts: [{ id: 'note', payload: { id, before, after } }],
        });
        return {
          summary: after
            ? `Saved. You will see it when you come back to ${name}.`
            : 'Cleared the note',
          ...(row ? { step: row.id } : {}),
        };
      });
    },
  };
}
