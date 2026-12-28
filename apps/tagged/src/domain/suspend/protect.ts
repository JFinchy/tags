import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { keptTabIds } from '../sites/memory';
import type { SiteLookup } from '../sites/registry';
import { readActivity, type TabActivity } from './activity';

/**
 * What automatic suspending leaves loaded, beyond the obvious (pinned, playing, in front).
 *
 * `tabs.discard` skips the protections Chrome gives its own Memory Saver, and Chrome tells an
 * extension neither that a tab is in a call or sharing the screen nor that text is half typed. So
 * this is a set of signs, shared by every suspend or close the person did not pick tab by tab. It cannot
 * see a silent call on a site not listed here, or a draft on a page that shows no other sign.
 */

/** Sound this recently: a call or a talk that has paused, or music between tracks. */
export const SOUND_WINDOW_MS = 10 * 60_000;

/**
 * A title or icon change in the background this recently: a new message, a finished job, a timer.
 * Long enough for a chat that speaks a few times an hour. It stops counting once the tab is unused
 * for `DRAFT_IDLE_MS`, or a page whose title never stops changing would never be freed.
 */
export const CHANGE_WINDOW_MS = 30 * 60_000;

/**
 * How long after the tab was last in front it stops being held for a draft (chat and mail sites)
 * or for a changing title (every other page: unread counts, tickers, live scores).
 */
export const DRAFT_IDLE_MS = 2 * 60 * 60_000;

/** A meeting site not looked at for this long is last night's meeting, not a call. */
export const CALL_IDLE_MS = 12 * 60 * 60_000;

interface Site {
  host: string;
  /** Only addresses under this path. */
  path?: string;
}

const sites = (...list: string[]): Site[] =>
  list.map((entry) => {
    const slash = entry.indexOf('/');
    return slash < 0 ? { host: entry } : { host: entry.slice(0, slash), path: entry.slice(slash) };
  });

/** Meeting sites: a silent tab may well be a call or a screen share. */
const MEETING = sites(
  'meet.google.com',
  'zoom.us',
  'zoomgov.com',
  'teams.microsoft.com',
  'teams.live.com',
  'teams.cloud.microsoft',
  'webex.com',
  'whereby.com',
  'meet.jit.si',
  '8x8.vc',
  'meet.goto.com',
  'gotomeeting.com',
  'v.ringcentral.com',
  'meet.zoho.com',
  'app.chime.aws',
  'gather.town',
  'riverside.fm',
  'streamyard.com'
);

/** Chat sites that can take calls. A call there is told by its sound; otherwise, a draft. */
const CHAT = sites(
  'app.slack.com',
  'discord.com',
  'web.whatsapp.com',
  'messenger.com',
  'facebook.com/messages',
  'web.telegram.org',
  'chat.google.com'
);

/** Mail: a draft only. */
const MAIL = sites(
  'mail.google.com',
  'outlook.live.com',
  'outlook.office.com',
  'outlook.office365.com',
  'outlook.cloud.microsoft',
  'mail.yahoo.com',
  'mail.proton.me',
  'app.fastmail.com'
);

export const PROTECTIONS = [
  'call-site',
  'chat',
  'pdf',
  'recent-sound',
  'changed',
  'other-extension',
] as const;

export type Protection = (typeof PROTECTIONS)[number];

/** A host matches itself and its subdomains. */
function onSite(list: readonly Site[], url: string | undefined): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url ?? '');
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  return list.some(
    ({ host: h, path }) =>
      (host === h || host.endsWith(`.${h}`)) &&
      (path === undefined || parsed.pathname === path || parsed.pathname.startsWith(`${path}/`))
  );
}

/** A meeting site, or a chat site with calls: muted there, you would not hear the others. */
export const takesCalls = (url: string | undefined): boolean =>
  onSite(MEETING, url) || onSite(CHAT, url);

/** Mail by the names mail servers go by, and services that use another. */
const MAIL_HOST = /(^|\.)((web|g)?mail|outlook|owa|roundcube)\./i;
const MORE_MAIL = sites('app.hey.com', 'app.tuta.com', 'fastmail.com/mail', 'icloud.com/mail');

/** Where the person reads their mail: left out of what they may paste to others. */
export function isMailSite(url: string | undefined): boolean {
  if (onSite(MAIL, url) || onSite(MORE_MAIL, url)) return true;
  try {
    return MAIL_HOST.test(new URL(url ?? '').hostname);
  } catch {
    return false;
  }
}

/** A PDF may hold a filled-in form, and loses its place. Known by its address or its title. */
function isPdf(tab: Tab): boolean {
  if (/\.pdf$/i.test(tab.title?.trim() ?? '')) return true;
  try {
    return /\.pdf$/i.test(new URL(tab.url || tab.pendingUrl || '').pathname);
  } catch {
    return false;
  }
}

export interface ProtectionFacts {
  now: number;
  activity?: TabActivity | undefined;
  /** `autoDiscardable: false` on this tab was set by Tagged itself. */
  ownClaim: boolean;
  /** The site's rule is "Suspend first": it wins over every guess, not over a likely call. */
  suspendFirst?: boolean;
}

/** How long since the tab was in front. Unknown counts as just now. */
function awayFor(tab: Tab, facts: ProtectionFacts): number {
  const { front, left = 0, watched = 0 } = facts.activity ?? {};
  // Still marked as in front: it was not seen being left (or has only this moment been).
  if (front !== undefined) return 0;
  const last = Math.max(tab.lastAccessed ?? 0, left, watched);
  return last > 0 ? facts.now - last : 0;
}

export function protectionOf(tab: Tab, facts: ProtectionFacts): Protection | undefined {
  const within = (at: number | undefined, window: number) =>
    at !== undefined && facts.now - at < window;
  const at = (list: readonly Site[]) => onSite(list, tab.url) || onSite(list, tab.pendingUrl);
  const away = awayFor(tab, facts);
  // Likely calls first: nothing overrides these.
  if (within(facts.activity?.sound, SOUND_WINDOW_MS)) return 'recent-sound';
  if (at(MEETING) && away < CALL_IDLE_MS) return 'call-site';
  if (tab.autoDiscardable === false && !facts.ownClaim) return 'other-extension';
  if (facts.suspendFirst) return undefined;
  const lately = away < DRAFT_IDLE_MS;
  if (lately && (at(CHAT) || at(MAIL))) return 'chat';
  if (isPdf(tab)) return 'pdf';
  if (lately && within(facts.activity?.changed, CHANGE_WINDOW_MS)) return 'changed';
  return undefined;
}

export type ProtectionCheck = (tab: Tab) => Protection | undefined;

/** Signs of a call going on, which even a suspend asked for in bulk leaves alone. */
export const isLikelyCall = (sign: Protection | undefined): boolean =>
  sign === 'call-site' || sign === 'recent-sound';

/**
 * Reads what the check needs, once. Read again right before acting: a call may have started.
 * Pass `rules` where the tab would only be unloaded: "Suspend first" never helps close one.
 */
export async function readProtection(
  api: ChromeApi,
  now: () => number,
  rules?: Pick<SiteLookup, 'resolve'>
): Promise<ProtectionCheck> {
  const [activity, own] = await Promise.all([readActivity(api), keptTabIds(api)]);
  return (tab) =>
    protectionOf(tab, {
      now: now(),
      activity: activity[String(tab.id)],
      ownClaim: own.has(tab.id),
      suspendFirst: !!tab.url && rules?.resolve(tab.url).fields.memory === 'suspend-first',
    });
}
