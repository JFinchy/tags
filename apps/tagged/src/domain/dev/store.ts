/**
 * CRUD for the IndexedDB v9 dev tables (§7.6 `!` mode): environments, query presets and auth
 * profiles. Every write validates here, at save time, so the palette and the worker only ever
 * see stored rows that are usable — a bad origin, pattern or duplicate name never reaches the
 * table. Names/labels are unique case-insensitively (`fold`), because the palette matches typed
 * tokens case-insensitively; the unique index (`&label`/`&name`) is the storage-level backstop.
 */

import type { TaggedDb } from '../db';
import { fold } from '../tags/names';
import { DevInputError, type Environment, normaliseOrigin } from './environments';
import type { QueryPreset } from './presets';
import {
  type AuthProfile,
  COOKIE_FIELDS,
  type ProfileCookie,
  pickCookieFields,
  SAME_SITE,
  validateProfilePattern,
} from './profiles';

const MAX_NAME = 64;
const MAX_PARAMS = 32;
const MAX_KEYS = 100;
const MAX_VALUE = 1000;
/** A profile's localStorage value: tokens are long. */
const MAX_STORAGE_BYTES = 16 * 1024;
/** Chrome's own limit on a cookie's name plus value. */
const MAX_COOKIE_BYTES = 4096;
const MAX_COOKIES = 50;

type Now = () => number;

function checkName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new DevInputError(`A ${what} needs a name.`);
  if (trimmed.length > MAX_NAME) throw new DevInputError(`That ${what} name is too long.`);
  return trimmed;
}

/** Throws when another row of the same kind already holds this folded name. */
async function assertNameFree(
  table: { toArray(): Promise<Array<{ id: string; name?: string; label?: string }>> },
  id: string,
  folded: string,
  what: string
): Promise<void> {
  const rows = await table.toArray();
  const clash = rows.some(
    (row) => row.id !== id && fold((row.name ?? row.label ?? '').trim()) === folded
  );
  if (clash) throw new DevInputError(`A ${what} named "${folded}" already exists.`);
}

async function requireExisting<T extends { id: string }>(
  table: { get(id: string): Promise<T | undefined> },
  id: string
): Promise<T> {
  const row = await table.get(id);
  if (!row) throw new DevInputError(`That dev item no longer exists.`);
  return row;
}

// ---- environments -----------------------------------------------------------

export async function listEnvironments(db: TaggedDb): Promise<Environment[]> {
  return db.devEnvironments.orderBy('createdAt').toArray();
}

export async function saveEnvironment(
  db: TaggedDb,
  input: { id?: string; label: string; origin: string },
  now: Now
): Promise<Environment> {
  const label = checkName(input.label, 'environment');
  const origin = normaliseOrigin(input.origin);
  const id = input.id ?? crypto.randomUUID();
  if (input.id !== undefined) await requireExisting(db.devEnvironments, input.id);
  await assertNameFree(db.devEnvironments, id, fold(label), 'environment');
  const existing = input.id === undefined ? undefined : await db.devEnvironments.get(input.id);
  const row: Environment = { id, label, origin, createdAt: existing?.createdAt ?? now() };
  await db.devEnvironments.put(row);
  return row;
}

export async function deleteEnvironment(db: TaggedDb, id: string): Promise<boolean> {
  const existing = await db.devEnvironments.get(id);
  if (!existing) return false;
  await db.devEnvironments.delete(id);
  return true;
}

// ---- query presets ----------------------------------------------------------

export async function listPresets(db: TaggedDb): Promise<QueryPreset[]> {
  return db.queryPresets.orderBy('createdAt').toArray();
}

function checkParams(params: unknown): Record<string, string> {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    throw new DevInputError('A preset needs query params.');
  }
  const entries = Object.entries(params as Record<string, unknown>);
  if (entries.length === 0) throw new DevInputError('A preset needs at least one query param.');
  if (entries.length > MAX_PARAMS) throw new DevInputError('That preset has too many params.');
  const out: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (key.length === 0 || key.length > MAX_KEYS || typeof value !== 'string') {
      throw new DevInputError('Preset params must be non-empty keys with string values.');
    }
    if (value.length > MAX_VALUE) throw new DevInputError('That preset value is too long.');
    out[key] = value;
  }
  return out;
}

export async function savePreset(
  db: TaggedDb,
  input: { id?: string; name: string; params: Record<string, string> },
  now: Now
): Promise<QueryPreset> {
  const name = checkName(input.name, 'preset');
  const params = checkParams(input.params);
  const id = input.id ?? crypto.randomUUID();
  if (input.id !== undefined) await requireExisting(db.queryPresets, input.id);
  await assertNameFree(db.queryPresets, id, fold(name), 'preset');
  const existing = input.id === undefined ? undefined : await db.queryPresets.get(input.id);
  const row: QueryPreset = { id, name, params, createdAt: existing?.createdAt ?? now() };
  await db.queryPresets.put(row);
  return row;
}

export async function deletePreset(db: TaggedDb, id: string): Promise<boolean> {
  const existing = await db.queryPresets.get(id);
  if (!existing) return false;
  await db.queryPresets.delete(id);
  return true;
}

// ---- profiles ---------------------------------------------------------------

export async function listProfiles(db: TaggedDb): Promise<AuthProfile[]> {
  return db.authProfiles.orderBy('createdAt').toArray();
}

const bytes = (s: string) => new TextEncoder().encode(s).length;
const checkKey = (key: unknown): key is string =>
  typeof key === 'string' && key.length > 0 && key.length <= MAX_KEYS;

/** What a save may say about one cookie: without a `value`, the stored one is kept. */
export type CookieInput = Omit<ProfileCookie, 'value'> & { value?: string };

/** Fills in kept values (`null`) from the stored profile, then validates. */
function localValues(
  input: Record<string, string | null>,
  stored: Record<string, string> = {}
): Record<string, string> {
  const entries = Object.entries(input);
  if (entries.length > MAX_PARAMS) throw new DevInputError('That profile has too many keys.');
  const out = entries.map(([key, given]) => {
    const value = given ?? (Object.hasOwn(stored, key) ? stored[key] : undefined);
    if (!checkKey(key)) {
      throw new DevInputError('Profile localStorage must be non-empty keys with string values.');
    }
    if (value === undefined) throw new DevInputError(`localStorage "${key}" needs a value.`);
    if (typeof value !== 'string') {
      throw new DevInputError('Profile localStorage must be non-empty keys with string values.');
    }
    if (bytes(value) > MAX_STORAGE_BYTES) {
      throw new DevInputError(`The value of "${key}" is over 16 KB.`);
    }
    return [key, value] as const;
  });
  return Object.fromEntries(out);
}

function checkCookieFlags(c: ProfileCookie): void {
  if (c.secure !== undefined && typeof c.secure !== 'boolean') {
    throw new DevInputError(`Cookie "${c.name}": Secure is true or false.`);
  }
  if (c.httpOnly !== undefined && typeof c.httpOnly !== 'boolean') {
    throw new DevInputError(`Cookie "${c.name}": HttpOnly is true or false.`);
  }
  if (c.sameSite !== undefined && !SAME_SITE.includes(c.sameSite)) {
    throw new DevInputError(`Cookie "${c.name}": SameSite is lax, strict or no_restriction.`);
  }
  if (c.sameSite === 'no_restriction' && c.secure !== true) {
    throw new DevInputError(`Cookie "${c.name}": SameSite no_restriction needs Secure.`);
  }
  const days = c.expiresInDays;
  if (days !== undefined && !(typeof days === 'number' && days > 0 && days <= 400)) {
    throw new DevInputError(`Cookie "${c.name}": expiry is 1 to 400 days.`);
  }
  const path = c.path;
  if (path !== undefined && !(typeof path === 'string' && /^\/[^*;?#\s]*$/.test(path))) {
    throw new DevInputError(`Cookie "${c.name}": the path starts with / and has no wildcard.`);
  }
}

function cookieValue(input: CookieInput, stored: readonly ProfileCookie[]): ProfileCookie {
  if (input === null || typeof input !== 'object' || !checkKey(input.name)) {
    throw new DevInputError('Profile cookies need a non-empty name and a string value.');
  }
  const unknown = Object.keys(input).find((k) => !(COOKIE_FIELDS as readonly string[]).includes(k));
  if (unknown !== undefined) {
    throw new DevInputError(`Cookie "${input.name}": unknown field "${unknown.slice(0, 40)}".`);
  }
  const kept = input.value === undefined ? stored.find((c) => c.name === input.name) : undefined;
  if (input.value === undefined && !kept) {
    throw new DevInputError(`Cookie "${input.name}" needs a value.`);
  }
  const cookie = pickCookieFields({ ...kept, ...input } as ProfileCookie);
  if (kept) cookie.value = kept.value;
  if (typeof cookie.value !== 'string') {
    throw new DevInputError('Profile cookies need a non-empty name and a string value.');
  }
  if (bytes(cookie.name) + bytes(cookie.value) > MAX_COOKIE_BYTES) {
    throw new DevInputError(
      `Cookie "${cookie.name}" is over Chrome's 4 KB limit for a name and value together.`
    );
  }
  checkCookieFlags(cookie);
  return cookie;
}

function cookieValues(
  input: CookieInput[],
  stored: readonly ProfileCookie[] = []
): ProfileCookie[] {
  if (!Array.isArray(input) || input.length > MAX_COOKIES) {
    throw new DevInputError('A profile has at most 50 cookies.');
  }
  return input.map((c) => cookieValue(c, stored));
}

function checkPort(port: unknown): void {
  if (port === undefined) return;
  if (!(Number.isInteger(port) && (port as number) > 0 && (port as number) <= 65_535)) {
    throw new DevInputError('A port is a whole number from 1 to 65535.');
  }
}

export async function saveProfile(
  db: TaggedDb,
  input: {
    id?: string;
    name: string;
    pattern: string;
    port?: number;
    /** A `null` value keeps the stored one. */
    localStorage?: Record<string, string | null>;
    cookies?: CookieInput[];
  },
  now: Now
): Promise<AuthProfile> {
  const name = checkName(input.name, 'profile');
  validateProfilePattern(input.pattern);
  checkPort(input.port);
  const id = input.id ?? crypto.randomUUID();
  const existing =
    input.id === undefined
      ? undefined
      : await requireExisting<AuthProfile>(db.authProfiles, input.id);
  await assertNameFree(db.authProfiles, id, fold(name), 'profile');
  const row: AuthProfile = {
    id,
    name,
    pattern: input.pattern,
    ...(input.port === undefined ? {} : { port: input.port }),
    ...(input.localStorage === undefined
      ? {}
      : { localStorage: localValues(input.localStorage, existing?.localStorage) }),
    ...(input.cookies === undefined
      ? {}
      : { cookies: cookieValues(input.cookies, existing?.cookies) }),
    createdAt: existing?.createdAt ?? now(),
  };
  await db.authProfiles.put(row);
  return row;
}

export async function deleteProfile(db: TaggedDb, id: string): Promise<boolean> {
  const existing = await db.authProfiles.get(id);
  if (!existing) return false;
  await db.authProfiles.delete(id);
  return true;
}
