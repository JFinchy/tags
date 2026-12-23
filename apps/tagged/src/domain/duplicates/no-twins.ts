import type { ChromeApi } from '../../platform/chrome-api';

/**
 * Coordination with the No Twins extension (reset proposal §7.10). No Twins closes duplicate tabs
 * on its own; two extensions doing that would fight. Tagged asks No Twins one question (does it
 * answer `{ type: 'tagged-ping' }`, and is its duplicate handling on?) and, when it is, pauses its
 * OWN duplicate handling and says "Handled by No Twins" in Settings.
 *
 * The question is `runtime.sendMessage(<extension id>, ...)`. The ids to ask are the ones No Twins
 * is known to ship under. Chrome rejects the send at once when no such extension is installed
 * (checked against real Chrome in the contract suite), and a timeout covers one that never
 * answers, so asking can never hold up startup: callers do not await it on the startup path.
 */

/** No Twins on the Chrome Web Store (apps/no-twins/README.md). */
export const NO_TWINS_WEB_STORE_ID = 'eoaeamkgdgnmfgfdkkmffhmpncfjidfo';
/**
 * Ids of unpacked / development builds. An unpacked extension's id comes from its folder path, so
 * there is no fixed one to list. TODO: add the id of a published dev channel here, if there is one.
 */
export const NO_TWINS_DEV_IDS: readonly string[] = [];
export const NO_TWINS_IDS: readonly string[] = [NO_TWINS_WEB_STORE_ID, ...NO_TWINS_DEV_IDS];

export const NO_TWINS_STATE_KEY = 'tagged.noTwins';
export const PING_TIMEOUT_MS = 1500;
/** How long a remembered answer is trusted before something refreshes it. */
export const NO_TWINS_FRESH_MS = 10 * 60_000;

export interface NoTwinsState {
  /** When this was asked, ms. */
  at: number;
  installed: boolean;
  /** Only meaningful when `installed`. */
  dedupeEnabled: boolean;
  version?: string;
  id?: string;
}

interface PingReply {
  app: 'no-twins';
  version: string;
  dedupeEnabled: boolean;
}

export function isPingReply(v: unknown): v is PingReply {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as PingReply).app === 'no-twins' &&
    typeof (v as PingReply).version === 'string' &&
    typeof (v as PingReply).dedupeEnabled === 'boolean'
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });
}

/**
 * Asks every known id at once and reports the first valid answer. Never rejects and never takes
 * longer than `timeoutMs`.
 */
export async function pingNoTwins(
  api: ChromeApi,
  now: () => number,
  options: { ids?: readonly string[]; timeoutMs?: number } = {}
): Promise<NoTwinsState> {
  const ids = options.ids ?? NO_TWINS_IDS;
  const answers = await Promise.all(
    ids.map(async (id) => {
      const reply = await withTimeout(
        api.runtime.sendMessageToExtension(id, { type: 'tagged-ping' }),
        options.timeoutMs ?? PING_TIMEOUT_MS
      );
      return isPingReply(reply) ? { id, reply } : undefined;
    })
  );
  const found = answers.find((a) => a !== undefined);
  return found
    ? {
        at: now(),
        installed: true,
        dedupeEnabled: found.reply.dedupeEnabled,
        version: found.reply.version,
        id: found.id,
      }
    : { at: now(), installed: false, dedupeEnabled: false };
}

export async function readNoTwinsState(api: ChromeApi): Promise<NoTwinsState | undefined> {
  try {
    const raw = (await api.storage.session.get(NO_TWINS_STATE_KEY))[NO_TWINS_STATE_KEY] as
      | Partial<NoTwinsState>
      | undefined;
    if (!raw || typeof raw.at !== 'number' || typeof raw.installed !== 'boolean') return undefined;
    return {
      at: raw.at,
      installed: raw.installed,
      dedupeEnabled: raw.dedupeEnabled === true,
      ...(typeof raw.version === 'string' ? { version: raw.version } : {}),
      ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Asks, remembers the answer in `storage.session`, and returns it. Never rejects. */
export async function refreshNoTwins(
  api: ChromeApi,
  now: () => number,
  options?: { ids?: readonly string[]; timeoutMs?: number }
): Promise<NoTwinsState> {
  const state = await pingNoTwins(api, now, options);
  await api.storage.session.set({ [NO_TWINS_STATE_KEY]: state }).catch(() => undefined);
  return state;
}

/** Whether Tagged must stand down: No Twins is installed and handling duplicates. */
export const pausedByNoTwins = (state: NoTwinsState | undefined): boolean =>
  state?.installed === true && state.dedupeEnabled;
