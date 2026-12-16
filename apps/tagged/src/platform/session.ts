import type { ChromeApi } from './chrome-api';

const SESSION_KEY = 'taggedSessionId';

/**
 * A random id that is stable for one browser session. `storage.session` survives service worker
 * restarts and is cleared when the browser restarts, which is exactly when tab ids stop meaning
 * anything. A journal row stamped with the session id can be trusted to refer to a live tab id
 * only while the id matches.
 */
export async function getOrCreateSessionId(api: ChromeApi): Promise<string> {
  const stored = (await api.storage.session.get(SESSION_KEY))[SESSION_KEY];
  if (typeof stored === 'string' && stored !== '') return stored;
  const id = globalThis.crypto.randomUUID();
  await api.storage.session.set({ [SESSION_KEY]: id });
  return id;
}
