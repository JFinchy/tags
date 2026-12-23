import type { ChromeApi, OffscreenReason } from '../../platform/chrome-api';

/**
 * The one offscreen document (§7.16 rule 9). Chrome allows ONE per extension and fixes its reasons
 * when it is created, so every user of it (the battery check now, embedding workers in M4) goes
 * through this manager:
 *  - `ensureOffscreen(reason)` records that the reason is wanted and makes sure a document exists
 *    that was created WITH every wanted reason (closing and recreating it if a new reason joins);
 *  - `releaseOffscreen(reason)` drops the reason and closes the document only when no reason is
 *    left.
 * Calls are serialised in this context, so two callers racing to create it get one document, and a
 * "Only a single offscreen document" rejection (another context, or a worker that died mid-call)
 * is treated as "it exists", not as a failure.
 *
 * The wanted reasons live in `storage.session`: an extension reload closes the document and clears
 * session storage together, so the two stay in step. A document found with no record of what it
 * was created for is closed and recreated rather than guessed at.
 */

export const OFFSCREEN_URL = 'offscreen.html';
export const OFFSCREEN_REASONS_KEY = 'tagged.offscreen.reasons';

const JUSTIFICATION: Record<OffscreenReason, string> = {
  BATTERY_STATUS:
    'Reads the battery level and charging state for low power mode (navigator.getBattery is not available to a service worker).',
  WORKERS: 'Runs the local search model off the main thread.',
};

interface Record_ {
  /** What the live document was created with. */
  created: OffscreenReason[];
  /** What callers currently want. */
  wanted: OffscreenReason[];
}

const REASONS: readonly OffscreenReason[] = ['BATTERY_STATUS', 'WORKERS'];
const clean = (v: unknown): OffscreenReason[] =>
  Array.isArray(v) ? REASONS.filter((r) => v.includes(r)) : [];

export interface OffscreenManager {
  ensure(reason: OffscreenReason): Promise<void>;
  release(reason: OffscreenReason): Promise<void>;
  /** The reasons callers want now. */
  wanted(): Promise<OffscreenReason[]>;
  /** Re-checks the document against the wanted reasons (a worker that just woke up). */
  reconcile(): Promise<void>;
}

export function createOffscreenManager(api: ChromeApi): OffscreenManager {
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };

  async function read(): Promise<Record_> {
    try {
      const raw = (await api.storage.session.get(OFFSCREEN_REASONS_KEY))[OFFSCREEN_REASONS_KEY];
      if (typeof raw === 'object' && raw !== null) {
        const r = raw as Record<string, unknown>;
        return { created: clean(r.created), wanted: clean(r.wanted) };
      }
    } catch {
      // Treated as no record.
    }
    return { created: [], wanted: [] };
  }
  const write = (r: Record_) => api.storage.session.set({ [OFFSCREEN_REASONS_KEY]: r });

  async function create(reasons: OffscreenReason[]): Promise<void> {
    try {
      await api.offscreen.createDocument({
        url: OFFSCREEN_URL,
        reasons,
        justification: reasons.map((r) => JUSTIFICATION[r]).join(' '),
      });
    } catch (e) {
      // Another context made it first: fine only if it exists now. We will not know its reasons.
      if (!(await api.offscreen.hasDocument().catch(() => false))) throw e;
      throw new RecreateNeeded();
    }
  }

  /** Brings the document in line with `record.wanted`. */
  async function converge(record: Record_): Promise<Record_> {
    const exists = await api.offscreen.hasDocument().catch(() => false);
    const wanted = record.wanted;
    if (wanted.length === 0) {
      if (exists) await api.offscreen.closeDocument().catch(() => undefined);
      return { created: [], wanted: [] };
    }
    const sameReasons =
      record.created.length > 0 && wanted.every((r) => record.created.includes(r));
    if (exists && sameReasons) return record;
    if (exists) await api.offscreen.closeDocument().catch(() => undefined);
    try {
      await create(wanted);
    } catch (e) {
      if (!(e instanceof RecreateNeeded)) throw e;
      // It exists but we cannot tell what for: close it and make ours.
      await api.offscreen.closeDocument().catch(() => undefined);
      await create(wanted);
    }
    return { created: wanted, wanted };
  }

  const update = async (change: (wanted: OffscreenReason[]) => OffscreenReason[]) => {
    const record = await read();
    const wanted = REASONS.filter((r) => change(record.wanted).includes(r));
    const next = await converge({ created: record.created, wanted });
    await write(next);
  };

  return {
    ensure: (reason) => serial(() => update((w) => [...w, reason])),
    release: (reason) => serial(() => update((w) => w.filter((r) => r !== reason))),
    wanted: async () => (await read()).wanted,
    reconcile: () => serial(() => update((w) => w)),
  };
}

class RecreateNeeded extends Error {}
