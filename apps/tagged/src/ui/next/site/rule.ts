import type { ComponentType } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import type { MessageMap } from '../../../background/messages';
import { isBuiltinSiteRule } from '../../../domain/sites/builtins';
import { parseSitePattern } from '../../../domain/sites/pattern';
import { matchingRules } from '../../../domain/sites/resolve';
import {
  type DuplicateAction,
  isHomePath,
  MAX_NAME,
  type MemoryMode,
  type ShelfOverride,
} from '../../../domain/sites/types';
import type { PaletteTransport } from '../../runtime-client';
import type { Perms } from '../perms';
import { SAME } from '../same-page';
import type { Said, useRun } from '../use-rpc';

export type Listed = MessageMap['sites.list']['result'];
export type Rule = Listed['rules'][number];
/** What a person can set in a rule. */
export type Fields = Omit<Rule, 'id' | 'pattern' | 'createdAt' | 'updatedAt' | 'extra'>;
export type Patch = { [K in keyof Fields]?: Fields[K] | undefined };

/** The address a rule is for, and the rule itself when it was picked from the list. */
export interface Target {
  key: string;
  id?: string;
  /** Other rules for this address (two computers can each make one): never stand-ins for `id`. */
  not?: readonly string[];
}

export interface SiteProps {
  perms: Perms;
  onOpenFull: (spot: FullSpot) => Promise<void>;
}

export interface Address {
  /** '' for the site's own. */
  id: string;
  label: string;
  origin: string;
}

/** What the dialog leaves out: loaded only by the full page and the popup, from `site/page/`. */
export interface SiteTools {
  AddressTools: ComponentType<{
    transport: PaletteTransport;
    site: string;
    addresses: readonly Address[];
    /** The one chosen in the list. */
    at: Address | undefined;
    act: (work: () => Promise<Said | string | undefined>) => void;
    reload: () => Promise<void>;
    /** Chooses an address; without one, the site's own. */
    onBase: (origin?: string) => void;
    onOpened: () => void;
  }>;
  UserPick: ComponentType<{
    users: ReadonlyArray<{ id: string; name: string }>;
    value: string;
    onChange: (id: string) => void;
  }>;
  Users: ComponentType<{
    transport: PaletteTransport;
    perms: Perms;
    /** '' when no website is known. */
    host: string;
    origin: string;
    /** The full page: only there are values shown, or read from a page. */
    full: boolean;
    /** Starts with what is stored now, as a new test user. */
    fromStored: boolean;
    bar: ReturnType<typeof useRun>;
    onOpenFull: (spot: FullSpot) => Promise<void>;
    onOpened: () => void;
  }>;
  /** What the site has stored. Only the full page may ask the worker for it. */
  Stored: ComponentType<{
    transport: PaletteTransport;
    perms: Perms;
    origin: string;
    bar: ReturnType<typeof useRun>;
    onSaveAsUser: () => void;
  }>;
  ClearSite: ComponentType<{
    transport: PaletteTransport;
    perms: Perms;
    origin: string;
    bar: ReturnType<typeof useRun>;
  }>;
}

export const DUPLICATE: Record<DuplicateAction, string> = {
  jump: 'Take me to the open one',
  'close-old': 'Close the older one',
  allow: 'Let me open it twice',
  flag: 'Mark both',
};
export const IDLE: Record<ShelfOverride, string> = {
  fast: 'Save and close it after 2 hours',
  slow: 'Save and close it after 3 days',
  never: 'Never close it',
  default: 'Always follow my usual setting',
};
export const MEMORY: Record<MemoryMode, string> = {
  'keep-loaded': 'Always keep it loaded',
  'suspend-first': 'Suspend it before others',
  chrome: 'Always let Chrome decide',
};
export type OpenKind = 'group' | 'window' | 'anywhere';
export const OPEN: Record<OpenKind, string> = {
  group: 'In a tab group for this site',
  window: 'In their own window',
  anywhere: 'Always wherever they open',
};

const GROUP = 'group:';
export const openKind = (openIn: string | undefined): OpenKind | undefined =>
  openIn?.startsWith(GROUP) ? 'group' : (openIn as OpenKind | undefined);
export const groupName = (openIn: string | undefined): string =>
  openIn?.startsWith(GROUP) ? openIn.slice(GROUP.length) : '';
export const intoGroup = (typed: string) => {
  const name = typed.trim().replace(/^@/, '').trim().slice(0, MAX_NAME).trim();
  return name ? (`group:${name}` as const) : undefined;
};

/** `site.com`, `site.com/docs`, `*.site.com`: how a rule's address is stored; '' when it is not one. */
export function addressOf(typed: string): string {
  try {
    return parseSitePattern(typed).canonical;
  } catch {
    return '';
  }
}

/** The first part of the page's path as an address of its own, when a rule can be made for it. */
export function partOf(site: string, url: string | undefined): string {
  try {
    const u = new URL(url ?? '');
    const part = u.pathname.split('/').find(Boolean);
    return u.host === site && part && !part.includes('*') ? addressOf(`${site}/${part}`) : '';
  } catch {
    return '';
  }
}

const isAt = (r: Rule, key: string) => (addressOf(r.pattern) || r.pattern) === key;

export const ruleFor = (rules: readonly Rule[], { key, id, not }: Target): Rule | undefined =>
  // A rule that was deleted and came back has another id.
  rules.find((r) => r.id === id) ?? rules.find((r) => isAt(r, key) && !not?.includes(r.id));

export const othersAt = (rules: readonly Rule[], key: string, own?: Rule): string[] =>
  rules.filter((r) => r.id !== own?.id && isAt(r, addressOf(key) || key)).map((r) => r.id);

/** The rules a page at `key` also follows, the most exact first. A `*` address has no one page. */
export function widerRules(rules: readonly Rule[], { key }: Target, own?: Rule): Rule[] {
  if (key.includes('*')) return [];
  return matchingRules(
    `https://${key}`,
    rules.filter((r) => r.id !== own?.id && r.pattern !== key)
  ) as Rule[];
}

const OWN = new Set(['id', 'pattern', 'createdAt', 'updatedAt', 'extra', 'description']);

/** The whole rule as the worker wants it: a save replaces every field, so each one is sent. */
export function bodyOf(pattern: string, rule: Rule | undefined, patch: Patch) {
  const merged: Record<string, unknown> = { ...rule, ...patch };
  const set = Object.entries(merged).filter(([k, v]) => v !== undefined && !OWN.has(k));
  return { ...Object.fromEntries(set), pattern };
}

/** Nothing left in it: the rule can go. */
export const isEmpty = (rule: Rule | undefined, body: object, description: string): boolean =>
  Object.keys(body).length === 1 &&
  !description &&
  !rule?.extra &&
  !(rule && isBuiltinSiteRule(rule.id));

/** `/inbox` out of what was typed or pasted; undefined when it is somewhere else. */
export function homeFrom(typed: string, key: string): string | undefined {
  const text = typed.trim();
  if (text.startsWith('/')) return isHomePath(text) ? text : undefined;
  try {
    const u = new URL(text.includes('://') ? text : `https://${text}`);
    const host = key.split('/')[0] as string;
    const here = u.host === host || u.hostname === host;
    const path = u.pathname + u.search + u.hash;
    return here && isHomePath(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

/** The rule in a few words, for the list. */
export function says(r: Rule): string {
  const open = openKind(r.openIn);
  const parts = [
    r.private === true && 'Private',
    r.private === false && 'Not private',
    r.defaultTags?.length && `Adds ${r.defaultTags.map((t) => `#${t}`).join(' ')}`,
    r.memory && { ...MEMORY, 'keep-loaded': 'Always loaded' }[r.memory],
    r.shelf &&
      {
        ...IDLE,
        fast: 'Closed after 2 hours',
        slow: 'Closed after 3 days',
        never: 'Never closed',
      }[r.shelf],
    r.duplicates?.action &&
      {
        jump: 'Goes to the open tab',
        'close-old': 'Closes the older tab',
        allow: 'May open twice',
        flag: 'Marks both when open twice',
      }[r.duplicates.action],
    r.duplicates?.match && `Same page: ${SAME[r.duplicates.match].toLowerCase()}`,
    open &&
      {
        group: `Opens in the group ${groupName(r.openIn)}`,
        window: 'Opens in its own window',
        anywhere: 'Opens anywhere',
      }[open],
    r.openBeside === true && 'Links open beside the page',
    r.openBeside === false && 'Links never open beside the page',
    r.homeUrl && `Home is ${r.homeUrl}`,
    r.autoTags !== undefined && `Work tags ${r.autoTags ? 'on' : 'off'}`,
  ];
  return parts.filter(Boolean).join(', ') || 'Nothing set yet';
}

export const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/;

/** An address as people type it: `localhost:4000`, `staging.site.com`, or a whole link. */
export function originFrom(typed: string): string | undefined {
  const text = typed.trim();
  if (!text) return undefined;
  try {
    const u = new URL(
      text.includes('://') ? text : `${LOOPBACK.test(text) ? 'http' : 'https'}://${text}`
    );
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.origin : undefined;
  } catch {
    return undefined;
  }
}
