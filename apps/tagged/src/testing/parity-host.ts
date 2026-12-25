import { createMessageRouter, MESSAGE_TYPE } from '../background/messages';
import { TaggedDb } from '../domain/db';
import { createMruTracker } from '../domain/mru';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { createSiteRegistry } from '../domain/sites';
import { tagPage } from '../domain/tags/tags';
import { saveWorkspace } from '../domain/workspaces/store';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../platform/locks';
import type { PaletteTransport } from '../ui/runtime-client';

/** The prototype's fixed "today": 2026-12-24T14:00:00Z. */
export const PARITY_NOW = Date.UTC(2026, 11, 24, 14);
const EXT_ID = 'parity-test-extension';
const ORIGIN = `chrome-extension://${EXT_ID}`;

export interface ParityHost {
  transport: PaletteTransport;
  close(): void;
}

/**
 * Self-contained in-browser host for the parity test page (`entrypoints/parity/`).
 * Uses the real `createMessageRouter` over a fake Chrome API and a fresh IndexedDB per load,
 * with a fixed clock and zero network calls.
 */
export async function createParityHost(): Promise<ParityHost> {
  const api = createFakeChromeApi({ autoLoad: false });
  const db = new TaggedDb(`parity-${crypto.randomUUID()}`);
  const locks = createInMemoryLockManager();
  const now = () => PARITY_NOW;
  const sites = createSiteRegistry({ api, db, locks, now });
  await sites.ready();
  const mru = createMruTracker(api, { now, sites });
  await api.storage.local.set({ [UI_NEXT_KEY]: true });

  // Seed representative sample tabs, tags, and workspaces for parity rendering.
  const win = api.fake.addWindow({ focused: true });
  const pageTab = api.fake.addTab({
    windowId: win.id,
    url: `${ORIGIN}/tagged.html`,
    title: 'Tagged',
    active: true,
  });
  api.fake.addTab({
    windowId: win.id,
    url: 'https://github.com/acme/tags/pull/482',
    title: 'Fix login redirect loop, pull request 482',
    active: false,
  });
  api.fake.addTab({
    windowId: win.id,
    url: 'https://docs.example.com/oauth-redirects',
    title: 'OAuth 2.0 redirect URIs explained',
    active: false,
  });

  await tagPage(
    db,
    {
      url: 'https://github.com/acme/tags/pull/482',
      title: 'Fix login redirect loop, pull request 482',
    },
    ['work', 'auth'],
    { now }
  );
  await saveWorkspace(
    db,
    { name: 'Client site', color: 'blue', include: ['work'], exclude: ['research'] },
    PARITY_NOW
  );

  const router = createMessageRouter(
    { api, db, mru, locks, now, sites },
    { extensionId: EXT_ID, origin: ORIGIN }
  );
  const sender = { id: EXT_ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab };

  const transport: PaletteTransport = {
    async send(op, args) {
      const reply = await router.handle({ type: MESSAGE_TYPE, op, args }, sender);
      if (!reply || !reply.ok) {
        throw new Error(`Parity message ${op} failed: ${reply ? reply.error : 'no reply'}`);
      }
      return reply.value as never;
    },
  };

  return {
    transport,
    close() {
      db.close();
      void db.delete();
    },
  };
}
