import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { resetData } from '../data';
import { updateSection } from '../settings';
import { tagPage } from '../tags/tags';
import { normalisedKey } from '../url-key';
import {
  listOpenings,
  MAX_OPENINGS,
  purgePrivateOpenings,
  REDIRECT_DEDUPE_MS,
  recordOpening,
} from './store';

describe('openings store (tags-doek)', () => {
  it('records up to 20 openings per page and captures opener URL and key', async () => {
    const env = makeEnv();
    try {
      let t = 1_000;
      const deps = {
        api: env.api,
        db: env.db,
        now: () => t,
        isPrivate: () => false,
      };
      const opener = env.api.fake.addTab({ url: 'https://source.example/index' });
      const target = 'https://dest.example/article';
      const key = normalisedKey(target);

      for (let i = 0; i < MAX_OPENINGS + 5; i++) {
        t += REDIRECT_DEDUPE_MS + 100;
        const ok = await recordOpening(deps, {
          url: target,
          openerTabId: opener.id,
          incognito: false,
        });
        expect(ok).toBe(true);
      }

      const entries = await listOpenings(env.db, key);
      expect(entries).toHaveLength(MAX_OPENINGS);
      expect(entries[0]?.at).toBe(1_000 + 6 * (REDIRECT_DEDUPE_MS + 100));
      expect(entries.at(-1)?.openerUrl).toBe('https://source.example/index');
      expect(entries.at(-1)?.openerKey).toBe(normalisedKey('https://source.example/index'));
    } finally {
      env.close();
    }
  });

  it('respects search.retrievalCounter when turned off', async () => {
    const env = makeEnv();
    try {
      await updateSection(env.api, 'search', { retrievalCounter: false });
      const ok = await recordOpening(
        { api: env.api, db: env.db, now: () => 5_000, isPrivate: () => false },
        { url: 'https://example.com/a', incognito: false }
      );
      expect(ok).toBe(false);
      expect(await env.db.openings.count()).toBe(0);
    } finally {
      env.close();
    }
  });

  it('never records private sites, private windows, or private opener URLs', async () => {
    const env = makeEnv();
    try {
      const isPrivate = (url: string) => url.includes('secret.example');
      const deps = { api: env.api, db: env.db, now: () => 5_000, isPrivate };
      const privateOpener = await env.api.tabs.create({ url: 'https://secret.example/dash' });

      expect(await recordOpening(deps, { url: 'https://secret.example/p', incognito: false })).toBe(
        false
      );
      expect(await recordOpening(deps, { url: 'https://public.example/p', incognito: true })).toBe(
        false
      );
      expect(await env.db.openings.count()).toBe(0);

      // Public page opened from a private opener still records the time, never the opener URL.
      expect(
        await recordOpening(deps, {
          url: 'https://public.example/doc',
          openerTabId: privateOpener.id,
          incognito: false,
        })
      ).toBe(true);
      const entries = await listOpenings(env.db, normalisedKey('https://public.example/doc'));
      expect(entries).toHaveLength(1);
      expect(entries[0]?.openerUrl).toBeUndefined();
      expect(entries[0]?.openerKey).toBeUndefined();
    } finally {
      env.close();
    }
  });

  it('handles browser restart (missing openerTabId) and deduplicates rapid redirects', async () => {
    const env = makeEnv();
    try {
      const deps = { api: env.api, db: env.db, now: () => 10_000, isPrivate: () => false };
      const target = 'https://redirect.example/final';

      expect(await recordOpening(deps, { url: target, openerTabId: 99999, now: 10_000 })).toBe(
        true
      );
      expect(await recordOpening(deps, { url: target, now: 10_500 })).toBe(false);
      expect(await recordOpening(deps, { url: target, now: 10_000 + REDIRECT_DEDUPE_MS })).toBe(
        true
      );

      const entries = await listOpenings(env.db, normalisedKey(target));
      expect(entries).toHaveLength(2);
      expect(entries[0]?.openerUrl).toBeUndefined();
    } finally {
      env.close();
    }
  });

  it('clears on reset, private-site purge, and page deletion', async () => {
    const env = makeEnv();
    try {
      const deps = { api: env.api, db: env.db, now: () => 1_000, isPrivate: () => false };
      const opener = env.api.fake.addTab({ url: 'https://bank.example/home' });
      const pubUrl = 'https://pub.example/1';
      const privUrl = 'https://bank.example/account';
      await recordOpening(deps, { url: pubUrl, openerTabId: opener.id, now: 1_000 });
      await recordOpening(deps, { url: privUrl, now: 2_000 });

      const purged = await purgePrivateOpenings(env.db, (u) => u.includes('bank.example'));
      expect(purged).toBe(2);
      expect(await env.db.openings.get(normalisedKey(privUrl))).toBeUndefined();
      const pubEntries = await listOpenings(env.db, normalisedKey(pubUrl));
      expect(pubEntries).toHaveLength(1);
      expect(pubEntries[0]?.openerUrl).toBeUndefined();

      // Deleting the page deletes its opening row.
      const saved = await tagPage(env.db, { url: pubUrl }, ['work'], { now: () => 3_000 });
      await env.db.pages.delete(saved.key);
      await new Promise((r) => setTimeout(r, 20));
      expect(await env.db.openings.get(saved.key)).toBeUndefined();

      // Reset clears remaining openings.
      await recordOpening(deps, { url: 'https://other.example', now: 5_000 });
      expect(await env.db.openings.count()).toBe(1);
      await resetData({ api: env.api, db: env.db, locks: env.locks, now: () => 6_000 });
      expect(await env.db.openings.count()).toBe(0);
    } finally {
      env.close();
    }
  });
});
