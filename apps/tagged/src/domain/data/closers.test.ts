/** A file never makes Tagged close more tabs than it does now without the person being told. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { SETTINGS_KEY } from '../settings';
import { importExport } from './index';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let e: Env;
beforeEach(async () => {
  e = makeEnv();
  await e.sites.ready();
});
afterEach(() => e.close());

const deps = () => ({ api: e.api, db: e.db, locks: e.locks, now: e.now, sites: e.sites });
const file = (extra: object) =>
  JSON.stringify({
    format: 'tagged-export',
    version: 1,
    tags: [],
    pages: [],
    stashedGroups: [],
    ...extra,
  });
const load = async (extra: object, includeSettings = true) => {
  const r = await importExport(deps(), file(extra), { includeSettings });
  if (!r.ok) throw new Error(r.error);
  return r;
};
const have = (settings: object) => e.api.storage.sync.set({ [SETTINGS_KEY]: settings });
const stored = async () =>
  (await e.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as Record<
    string,
    Record<string, unknown>
  >;
const rule = (pattern: string) => e.sites.rules().find((r) => r.pattern === pattern);

describe('site rules from a file', () => {
  const closing = {
    pattern: 'docs.example',
    name: 'Docs',
    duplicates: { action: 'close-old', match: 'same-path' },
    openIn: 'window',
  };

  it.each(['jump', 'close-old'])('bring no "%s" duplicate action, and say so', async (action) => {
    const report = await load({ sites: [{ ...closing, duplicates: { action } }] });
    expect(rule('docs.example')).toMatchObject({ name: 'Docs', openIn: 'window' });
    expect(rule('docs.example')?.duplicates).toBeUndefined();
    expect(report).toMatchObject({ sitesAdded: 1, rulesLimited: 1 });
  });

  it('bring no looser duplicate match while something here closes duplicates', async () => {
    await have({ duplicates: { action: 'close-old', match: 'exact' } });
    const report = await load({
      sites: [{ pattern: 'docs.example', duplicates: { match: 'same-path' } }],
    });
    expect(rule('docs.example')?.duplicates).toBeUndefined();
    expect(report.rulesLimited).toBe(1);
  });

  it('keep what closes nothing', async () => {
    const report = await load({
      sites: [{ pattern: 'docs.example', duplicates: { action: 'flag' }, shelf: 'fast' }],
    });
    // Shelf is off here, so its speed closes nothing until the person turns Shelf on.
    expect(rule('docs.example')).toMatchObject({ duplicates: { action: 'flag' }, shelf: 'fast' });
    expect(report.rulesLimited).toBeUndefined();
  });

  it.each(['fast', 'slow', 'default'])('bring no "%s" into a Shelf that is on', async (shelf) => {
    await have({ shelf: { enabled: true, taggedIdleMs: null } });
    const report = await load({ sites: [{ pattern: 'docs.example', shelf }] });
    expect(rule('docs.example')?.shelf).toBeUndefined();
    expect(report.rulesLimited).toBe(1);
  });

  it('keep "never shelve" into a Shelf that is on', async () => {
    await have({ shelf: { enabled: true } });
    await load({ sites: [{ pattern: 'docs.example', shelf: 'never' }] });
    expect(rule('docs.example')?.shelf).toBe('never');
  });

  it('do not override "never shelve" or "keep loaded" while memory pressure shelves', async () => {
    await have({ memory: { action: 'shelve-untagged' } });
    await load({ sites: [{ pattern: 'docs.example', shelf: 'default', memory: 'chrome' }] });
    expect(rule('docs.example')?.shelf).toBeUndefined();
    expect(rule('docs.example')?.memory).toBeUndefined();
  });

  it('do not take a private site of this device out of hiding', async () => {
    await e.sites.create({ pattern: 'bank.example', private: true });
    await load({ sites: [{ pattern: 'bank.example/open', private: false }] });
    expect(e.sites.isPrivateUrl('https://bank.example/open')).toBe(true);
  });

  it('limit the built-in rule the same way', async () => {
    await e.sites.ready();
    const builtin = e.sites.rules().find((r) => r.updatedAt === 0);
    if (!builtin) throw new Error('no built-in rule');
    await load({
      sites: [{ pattern: builtin.pattern, duplicates: { action: 'jump' }, updatedAt: 5 }],
    });
    expect(rule(builtin.pattern)?.duplicates).toBeUndefined();
  });
});

describe('settings from a file', () => {
  it('bring no shorter idle times into a Shelf that is on, and name them', async () => {
    await have({ shelf: { enabled: true, untaggedIdleMs: DAY, taggedIdleMs: null } });
    const report = await load({
      settings: {
        shelf: { untaggedIdleMs: 12 * HOUR, taggedIdleMs: 3 * DAY, warnLeadMs: HOUR },
      },
    });
    expect((await stored()).shelf).toMatchObject({ untaggedIdleMs: DAY, taggedIdleMs: null });
    expect(report.settingsApplied).toEqual(['shelf.warnLeadMs']);
    expect(report.settingsLeftOut).toEqual(['shelf.untaggedIdleMs', 'shelf.taggedIdleMs']);
  });

  it('bring longer idle times, and any into a Shelf that is off', async () => {
    await have({ shelf: { enabled: true } });
    await load({ settings: { shelf: { untaggedIdleMs: 3 * DAY, taggedIdleMs: null } } });
    expect((await stored()).shelf).toMatchObject({
      untaggedIdleMs: 3 * DAY,
      taggedIdleMs: null,
    });
    await have({ shelf: { enabled: false } });
    const off = await load({ settings: { shelf: { untaggedIdleMs: 12 * HOUR } } });
    expect((await stored()).shelf?.untaggedIdleMs).toBe(12 * HOUR);
    expect(off.settingsLeftOut).toBeUndefined();
  });

  it('say that what closes tabs was not switched on', async () => {
    const report = await load({
      settings: {
        shelf: { enabled: true },
        duplicates: { action: 'jump' },
        memory: { action: 'shelve-untagged' },
      },
    });
    expect(report.settingsLeftOut).toEqual(['shelf.enabled', 'duplicates.action', 'memory.action']);
  });

  it('do not widen what counts as a duplicate while duplicates close', async () => {
    await have({
      duplicates: { action: 'close-old', match: 'exact' },
      developer: { subPagesAsOne: false, providers: { github: false } },
    });
    const report = await load({
      settings: {
        duplicates: { match: 'same-path' },
        developer: { subPagesAsOne: true, providers: { github: true } },
      },
    });
    expect((await stored()).duplicates?.match).toBe('exact');
    expect((await stored()).developer).toMatchObject({
      subPagesAsOne: false,
      providers: { github: false },
    });
    expect(report.settingsLeftOut).toEqual([
      'developer.subPagesAsOne',
      'developer.providers',
      'duplicates.match',
    ]);
  });

  it('do not take tagged sub-pages out of their longer idle time', async () => {
    await have({ shelf: { enabled: true } });
    await load({ settings: { developer: { subPagesAsOne: false, enabled: false } } });
    expect((await stored()).developer?.subPagesAsOne ?? true).toBe(true);
    expect((await stored()).developer?.enabled ?? true).toBe(true);
  });

  it('do not make memory pressure shelve more', async () => {
    await have({ memory: { action: 'shelve-untagged', freeThreshold: 0.1, tabBudget: 'off' } });
    const report = await load({ settings: { memory: { freeThreshold: 0.25, tabBudget: 25 } } });
    expect((await stored()).memory).toMatchObject({ freeThreshold: 0.1, tabBudget: 'off' });
    expect(report.settingsLeftOut).toEqual(['memory.freeThreshold', 'memory.tabBudget']);
  });

  it('do not bring low power on more often, which would hurry a Shelf that is on', async () => {
    await have({
      shelf: { enabled: true },
      lowPower: { mode: 'auto', cpuThreshold: 0.85, battery: 'off' },
      memory: { freeThreshold: 'off' },
    });
    await load({
      settings: {
        lowPower: { mode: 'on', cpuThreshold: 0.7, battery: 'unplugged' },
        memory: { freeThreshold: 0.25 },
      },
    });
    expect((await stored()).lowPower).toMatchObject({
      mode: 'auto',
      cpuThreshold: 0.85,
      battery: 'off',
    });
    expect((await stored()).memory?.freeThreshold).toBe('off');
  });

  it('are written under the settings lock, as every other change is', async () => {
    let release = () => {};
    const held = e.locks.request(
      'tagged-settings',
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    let done = false;
    const run = load({ settings: { search: { retrievalCounter: false } } }).then(() => {
      done = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(done).toBe(false);
    expect((await stored())?.search).toBeUndefined();
    release();
    await Promise.all([held, run]);
    expect((await stored()).search?.retrievalCounter).toBe(false);
  });
});
