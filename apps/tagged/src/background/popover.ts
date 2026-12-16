import type { ChromeApi, Tab } from '../platform/chrome-api';

export const POPOVER_HOST_ID = 'tagged-popover-host';
export const POPOVER_PORT_NAME = 'tagged-popover';
const CAPABILITY_PREFIX = 'tagged.popoverCap.v1.';
const CAPABILITY_PARAM = 'capability';
const TOKEN_BYTES = 32;
const CAPABILITY_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export const popoverCapabilityKey = (tabId: number) => `${CAPABILITY_PREFIX}${tabId}`;

export type PopoverMode = 'palette' | 'tag';
export type PopoverCapability = { hash: string; mode: PopoverMode; origin?: string };

function originFromHttpUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

const bytesToHex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
};

async function digestBytes(token: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] as number) ^ (b[i] as number);
  }
  return diff === 0;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  // base64url without padding: one URL-safe, 256-bit bearer value per injection.
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** Replaces any earlier grant for this tab. The returned URL contains the only raw token copy. */
export async function mintPopoverUrl(
  api: ChromeApi,
  tabId: number,
  mode: PopoverMode,
  runtimeUrl: (path: string) => string,
  pageUrl?: string
): Promise<string> {
  const token = newToken();
  const origin = originFromHttpUrl(pageUrl);
  const grant: PopoverCapability = {
    hash: bytesToHex(await digestBytes(token)),
    mode,
    ...(origin ? { origin } : {}),
  };
  await api.storage.session.set({ [popoverCapabilityKey(tabId)]: grant });
  const url = new URL(runtimeUrl('/popover.html'));
  url.searchParams.set(CAPABILITY_PARAM, token);
  url.searchParams.set('mode', mode);
  return url.toString();
}

/**
 * Validates the capability token and mode query parameter against the tab's stored session grant.
 * Raw tokens are compared only as SHA-256 digests in fixed time and never appear in logs/errors.
 */
export async function getPopoverCapability(
  api: ChromeApi,
  tabId: number,
  senderUrl: string
): Promise<PopoverCapability | null> {
  let parsed: URL;
  try {
    parsed = new URL(senderUrl);
  } catch {
    return null;
  }
  const token = parsed.searchParams.get(CAPABILITY_PARAM);
  if (!token || !CAPABILITY_TOKEN_RE.test(token)) return null;
  const urlMode = parsed.searchParams.get('mode');
  const key = popoverCapabilityKey(tabId);
  const raw = (await api.storage.session.get(key))[key];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as { hash?: unknown; mode?: unknown; origin?: unknown };
  if (
    typeof candidate.hash !== 'string' ||
    !SHA256_HEX_RE.test(candidate.hash) ||
    (candidate.mode !== 'palette' && candidate.mode !== 'tag') ||
    (candidate.origin !== undefined && typeof candidate.origin !== 'string')
  ) {
    return null;
  }
  if (urlMode !== candidate.mode) return null;
  const actual = await digestBytes(token);
  const expected = hexToBytes(candidate.hash);
  if (!timingSafeEqual(actual, expected)) return null;
  return {
    hash: candidate.hash,
    mode: candidate.mode,
    ...(typeof candidate.origin === 'string' ? { origin: candidate.origin } : {}),
  };
}

/** Raw tokens are compared only as digests and are never included in errors or log details. */
export async function hasPopoverCapability(
  api: ChromeApi,
  tabId: number,
  senderUrl: string
): Promise<boolean> {
  return (await getPopoverCapability(api, tabId, senderUrl)) !== null;
}

export async function revokePopoverCapability(api: ChromeApi, tabId: number): Promise<void> {
  await api.storage.session.remove(popoverCapabilityKey(tabId));
}

export async function revokePopoverCapabilityIfHashMatches(
  api: ChromeApi,
  tabId: number,
  expectedHash: string
): Promise<boolean> {
  const key = popoverCapabilityKey(tabId);
  const raw = (await api.storage.session.get(key))[key];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if ((raw as { hash?: unknown }).hash !== expectedHash) return false;
  await api.storage.session.remove(key);
  return true;
}

async function revokePopoverCapabilityOnOriginChange(
  api: ChromeApi,
  tabId: number,
  nextUrl: string
): Promise<void> {
  const key = popoverCapabilityKey(tabId);
  const raw = (await api.storage.session.get(key))[key];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const storedOrigin = (raw as { origin?: unknown }).origin;
  if (typeof storedOrigin !== 'string') return;
  if (originFromHttpUrl(nextUrl) !== storedOrigin) {
    await api.storage.session.remove(key);
  }
}

export function registerPopoverCleanup(api: ChromeApi): () => void {
  const safeRevoke = (tabId: number) => {
    void revokePopoverCapability(api, tabId).catch(() => undefined);
  };
  const offRemoved = api.tabs.onRemoved((tabId) => {
    safeRevoke(tabId);
  });
  const offUpdated = api.tabs.onUpdated((tabId, changeInfo) => {
    if (changeInfo.status === 'loading' && changeInfo.url === undefined) {
      safeRevoke(tabId);
      return;
    }
    if (changeInfo.url !== undefined) {
      void revokePopoverCapabilityOnOriginChange(api, tabId, changeInfo.url).catch(() => undefined);
    }
  });
  const offReplaced = api.tabs.onReplaced((_addedTabId, removedTabId) => {
    safeRevoke(removedTabId);
  });
  return () => {
    offRemoved();
    offUpdated();
    offReplaced();
  };
}

export function canInjectPopover(tab: Tab | undefined): tab is Tab {
  if (!tab?.url) return false;
  try {
    const url = new URL(tab.url);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    const host = url.hostname.toLowerCase();
    if (host === 'chromewebstore.google.com') return false;
    if (host === 'chrome.google.com' && url.pathname.startsWith('/webstore')) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Executed by chrome.scripting in the page's isolated world. Keep this function self-contained:
 * Chrome serialises it and supplies only `src`. A closed shadow root prevents page JS reading the
 * capability-bearing iframe URL; page CSS cannot reach the palette inside the extension iframe.
 */
export function mountPopoverFrame(src: string): true {
  document.getElementById('tagged-popover-host')?.remove();
  const host = document.createElement('div');
  host.id = 'tagged-popover-host';
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    ':host{all:initial!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:2147483647!important;display:block!important;pointer-events:auto!important;margin:0!important;padding:0!important;border:0!important;max-width:none!important;max-height:none!important}iframe{display:block;width:100%;height:100%;border:0;background:transparent}'
  );
  shadow.adoptedStyleSheets = [sheet];
  const frame = document.createElement('iframe');
  frame.title = 'Tagged palette';
  frame.setAttribute('aria-label', 'Tagged palette');
  frame.allow = 'clipboard-write *';
  frame.addEventListener(
    'load',
    () => {
      frame.focus();
    },
    { once: true }
  );
  frame.src = src;
  shadow.append(frame);
  (document.documentElement ?? document.body).append(host);
  return true;
}

/** Fixed close function: no argument, source text, selector or other page-controlled input. */
export function removePopoverFrame(): true {
  document.getElementById('tagged-popover-host')?.remove();
  return true;
}
