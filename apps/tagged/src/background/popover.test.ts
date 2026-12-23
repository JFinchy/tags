import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../platform/chrome-api.fake';
import { type Env, makeEnv } from '../test-support/env';
import {
  canInjectPopover,
  getPopoverCapability,
  hasPopoverCapability,
  mintPopoverUrl,
  popoverCapabilityKey,
  popupWantsTag,
  registerPopoverCleanup,
  rememberPopupMode,
  revokePopoverCapability,
} from './popover';

const ORIGIN = 'chrome-extension://tagged.test';
const runtimeUrl = (path: string) => `${ORIGIN}${path}`;

let env: Env;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

describe('popover capability lifecycle', () => {
  it('validates 43-char base64url tokens and rejects short/malformed tokens even if digest matches (kills M1)', async () => {
    const tab = env.api.fake.addTab({ url: 'https://example.com/1' });
    const url = await mintPopoverUrl(env.api, tab.id, 'palette', runtimeUrl);
    expect(await hasPopoverCapability(env.api, tab.id, url)).toBe(true);

    // Plant a valid SHA-256 digest of a short token directly to prove format validation rejects before/besides hash matching.
    const shortToken = 'short';
    const shortDigest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(shortToken))
    );
    const shortHex = [...shortDigest].map((b) => b.toString(16).padStart(2, '0')).join('');
    await env.api.storage.session.set({
      [popoverCapabilityKey(tab.id)]: { hash: shortHex, mode: 'palette' },
    });

    expect(
      await hasPopoverCapability(
        env.api,
        tab.id,
        `${ORIGIN}/popover.html?capability=${shortToken}&mode=palette`
      )
    ).toBe(false);
    expect(
      await hasPopoverCapability(
        env.api,
        tab.id,
        `${ORIGIN}/popover.html?capability=${'a'.repeat(42)}&mode=palette`
      )
    ).toBe(false);
    expect(
      await hasPopoverCapability(
        env.api,
        tab.id,
        `${ORIGIN}/popover.html?capability=${'a'.repeat(44)}&mode=palette`
      )
    ).toBe(false);
    expect(
      await hasPopoverCapability(
        env.api,
        tab.id,
        `${ORIGIN}/popover.html?capability=${`${'a'.repeat(42)}+`}&mode=palette`
      )
    ).toBe(false);

    // A different valid 43-char base64url token for the same tab and mode must be rejected (kills M26).
    const parsed = new URL(url);
    const realToken = parsed.searchParams.get('capability') as string;
    const wrongChar = realToken[0] === 'A' ? 'B' : 'A';
    const wrongSameMode = `${wrongChar}${realToken.slice(1)}`;
    parsed.searchParams.set('capability', wrongSameMode);
    expect(await getPopoverCapability(env.api, tab.id, parsed.toString())).toBeNull();
    expect(await hasPopoverCapability(env.api, tab.id, parsed.toString())).toBe(false);
  });

  it('rejects a tampered ?mode= query parameter and returns the verified mode when valid', async () => {
    const tab = env.api.fake.addTab({ url: 'https://example.com/1' });
    const url = await mintPopoverUrl(env.api, tab.id, 'palette', runtimeUrl);
    const parsed = new URL(url);
    parsed.searchParams.set('mode', 'tag');
    expect(await getPopoverCapability(env.api, tab.id, parsed.toString())).toBeNull();
    expect(await hasPopoverCapability(env.api, tab.id, parsed.toString())).toBe(false);

    const tagUrl = await mintPopoverUrl(env.api, tab.id, 'tag', runtimeUrl);
    expect(await getPopoverCapability(env.api, tab.id, tagUrl)).toMatchObject({ mode: 'tag' });
  });

  it('does not resurrect a revoked grant when interleaved with another tab mint', async () => {
    const t1 = env.api.fake.addTab({ url: 'https://example.com/1' });
    const t2 = env.api.fake.addTab({ url: 'https://example.com/2' });
    const url1 = await mintPopoverUrl(env.api, t1.id, 'palette', runtimeUrl);

    let url2Promise: Promise<string> | undefined;
    env.api.fake.beforeCall('storage.session.remove', async () => {
      url2Promise = mintPopoverUrl(env.api, t2.id, 'palette', runtimeUrl);
    });

    await revokePopoverCapability(env.api, t1.id);
    const url2 = await (url2Promise as Promise<string>);

    expect(await hasPopoverCapability(env.api, t1.id, url1)).toBe(false);
    expect(await hasPopoverCapability(env.api, t2.id, url2)).toBe(true);
  });

  it('registerPopoverCleanup revokes on tab removal, URL navigation, and replacement', async () => {
    const stop = registerPopoverCleanup(env.api);
    const t1 = env.api.fake.addTab({ url: 'https://example.com/1' });
    const t2 = env.api.fake.addTab({ url: 'https://example.com/2' });
    const t3 = env.api.fake.addTab({ url: 'https://example.com/3' });
    const u1 = await mintPopoverUrl(env.api, t1.id, 'palette', runtimeUrl, t1.url);
    const u2 = await mintPopoverUrl(env.api, t2.id, 'palette', runtimeUrl, t2.url);
    const u3 = await mintPopoverUrl(env.api, t3.id, 'palette', runtimeUrl, t3.url);

    // Title-only update must NOT revoke t2's grant.
    env.api.fake.setTabTitle(t2.id, 'New Title');
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t2.id, u2)).toBe(true);

    // Same-origin SPA history updates (Chrome emits status: 'loading' + url) preserve t2's grant.
    env.api.fake.pushStateUrl(t2.id, 'https://example.com/2#spa-hash');
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t2.id, u2)).toBe(true);
    env.api.fake.pushStateUrl(t2.id, 'https://example.com/2/next-route');
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t2.id, u2)).toBe(true);

    // Cross-origin URL change revokes t2's grant.
    env.api.fake.pushStateUrl(t2.id, 'https://other.example/x');
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t2.id, u2)).toBe(false);

    // Tab removal revokes t1.
    await env.api.tabs.remove(t1.id);
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t1.id, u1)).toBe(false);

    // Reload / top-level navigation (status: 'loading' without changeInfo.url) revokes t2.
    const u2b = await mintPopoverUrl(env.api, t2.id, 'palette', runtimeUrl, t2.url);
    await env.api.tabs.update(t2.id, { url: 'https://other.example/reload' });
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t2.id, u2b)).toBe(false);
    env.api.fake.completeLoad(t2.id);
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t2.id, u2b)).toBe(false);

    // Tab replacement revokes old tab t3.
    env.api.fake.replaceTab(t3.id);
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t3.id, u3)).toBe(false);

    // Unsubscribing stops cleanup listeners.
    stop();
    const t4 = env.api.fake.addTab({ url: 'https://example.com/4' });
    const u4 = await mintPopoverUrl(env.api, t4.id, 'palette', runtimeUrl);
    await env.api.tabs.remove(t4.id);
    await Promise.resolve();
    expect(await hasPopoverCapability(env.api, t4.id, u4)).toBe(true);
  });

  it('canInjectPopover allows http/https pages and excludes browser/Web Store URLs', () => {
    const base = { id: 1, windowId: 1, index: 0, active: true, pinned: false };
    expect(canInjectPopover({ ...base, url: 'https://example.com/a' })).toBe(true);
    expect(canInjectPopover({ ...base, url: 'http://127.0.0.1:8080/' })).toBe(true);
    expect(canInjectPopover({ ...base, url: 'chrome://extensions' })).toBe(false);
    expect(canInjectPopover({ ...base, url: 'file:///tmp/a.html' })).toBe(false);
    expect(
      canInjectPopover({ ...base, url: 'https://chromewebstore.google.com/detail/foo/bar' })
    ).toBe(false);
    expect(
      canInjectPopover({ ...base, url: 'https://chrome.google.com/webstore/detail/foo/bar' })
    ).toBe(false);
    expect(canInjectPopover({ ...base, url: 'https://chrome.google.com/docs' })).toBe(true);
  });
});

describe('tag mode carried to the toolbar popup', () => {
  it('lasts a few seconds, and any other opening clears it', async () => {
    const api = createFakeChromeApi();
    await rememberPopupMode(api, 'tag', 1_000);
    expect(await popupWantsTag(api, 2_000)).toBe(true);
    expect(await popupWantsTag(api, 10_000)).toBe(false);
    await rememberPopupMode(api, 'palette', 2_000);
    expect(await popupWantsTag(api, 2_000)).toBe(false);
  });
});
