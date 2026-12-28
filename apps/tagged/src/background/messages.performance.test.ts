import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readPerformanceSettings, updatePerformanceSettings } from '../domain/settings';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { type Env, makeEnv } from '../test-support/env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';
import { mintPopoverUrl } from './popover';

/**
 * §7.12/§7.14 sender policy: the performance settings and actions belong to the full tab only
 * (`tagged.html`), exactly like `shelf.*`. The popup's little chip may read `performance.status`,
 * but nothing that changes anything may come from there.
 */

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const TAB = { id: 5, url: 'https://news.example/' };
const fullTab = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: TAB };
const popup = { id: ID, origin: ORIGIN, url: `${ORIGIN}/popup.html` };

const OPS: Array<[string, unknown]> = [
  ['performance.get', {}],
  ['performance.set', { patch: { memory: { action: 'suspend' } } }],
  ['performance.flagged', { action: 'dismiss' }],
  ['performance.lowPower', { on: true }],
];

let e: Env;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
    { extensionId: ID, origin: ORIGIN }
  );
});
// Written for the old interface, where the full page alone may do more.
beforeEach(() => e.api.storage.local.set({ [UI_NEXT_KEY]: false }));
afterEach(() => e.close());

const call = (op: string, args: unknown, sender: unknown = fullTab) =>
  router.handle({ type: MESSAGE_TYPE, op, args }, sender as never) as Promise<MessageResponse>;

describe('performance.* sender policy', () => {
  it('the changing ops are full-tab only: refused from the popup and the popover', async () => {
    const host = await e.api.tabs.create({ url: 'https://host.example/', active: true });
    const url = await mintPopoverUrl(e.api, host.id, 'palette', (p) => `${ORIGIN}${p}`);
    const popover = { id: ID, url, frameId: 2, tab: host };
    // The popover's capability is real: a non-shelf op from it succeeds.
    expect((await call('tags.suggest', { prefix: '' }, popover)).ok).toBe(true);
    for (const [op, args] of OPS) {
      expect(await call(op, args, popup), `${op} from popup`).toEqual({
        ok: false,
        error: 'bad-request',
      });
      expect(await call(op, args, popover), `${op} from popover`).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect((await readPerformanceSettings(e.api)).settings.memory.action).toBe('flag');
  });

  it('an allowed page that is not on shelfPages is refused too', async () => {
    const narrow = createMessageRouter(
      { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.now },
      {
        extensionId: ID,
        origin: ORIGIN,
        shelfPages: ['/harness.html'],
        allowedPages: ['/tagged.html', '/harness.html'],
      }
    );
    for (const [op, args] of OPS) {
      expect(await narrow.handle({ type: MESSAGE_TYPE, op, args }, fullTab as never)).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
  });

  it('performance.status is open to the popup (the chip) but still rejects an untrusted sender', async () => {
    const status = await call('performance.status', {}, popup);
    expect(status.ok).toBe(true);
    expect(await call('performance.status', {}, { id: 'z'.repeat(32), url: 'https://x/' })).toEqual(
      { ok: false, error: 'rejected' }
    );
  });

  it('performance.get from the full tab returns a view with the settings', async () => {
    const r = await call('performance.get', {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { view } = r.value as { view: { settings: { memory: { action: string } } } };
    expect(view.settings.memory.action).toBe('flag');
  });

  it('performance.set validates the patch and writes it', async () => {
    expect(await call('performance.set', {})).toEqual({ ok: false, error: 'bad-request' });
    expect(await call('performance.set', { patch: { memory: { action: 'close' } } })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    expect(await call('performance.set', { patch: {}, extra: 1 })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    const r = await call('performance.set', { patch: { memory: { action: 'suspend' } } });
    expect(r.ok).toBe(true);
    expect((await readPerformanceSettings(e.api)).settings.memory.action).toBe('suspend');
  });

  it('performance.flagged only accepts the three actions, and does nothing with none flagged', async () => {
    for (const action of ['nope', '', 1, null, 'Suspend']) {
      expect(await call('performance.flagged', { action })).toEqual({
        ok: false,
        error: 'bad-request',
      });
      expect(await call('performance.flagged', { action, extra: 1 })).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    const r = await call('performance.flagged', { action: 'dismiss' });
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect((r.value as { summary: string }).summary).toContain('Nothing is flagged');
  });

  it('performance.lowPower only accepts a boolean on', async () => {
    for (const on of ['yes', 1, null, undefined, 'true']) {
      expect(await call('performance.lowPower', { on })).toEqual({
        ok: false,
        error: 'bad-request',
      });
    }
    expect(await call('performance.lowPower', { on: true, extra: 1 })).toEqual({
      ok: false,
      error: 'bad-request',
    });
    // With low power mode off in Settings the toggle explains itself and changes nothing.
    await updatePerformanceSettings(e.api, { lowPower: { mode: 'off' } });
    const r = await call('performance.lowPower', { on: true });
    if (!r.ok) throw new Error(r.error);
    expect((r.value as { summary: string }).summary).toContain('off in Settings');
    // In auto it turns the manual switch on.
    await updatePerformanceSettings(e.api, { lowPower: { mode: 'auto' } });
    const on = await call('performance.lowPower', { on: true });
    expect(on).toMatchObject({ ok: true });
    if (on.ok) expect((on.value as { state: { on: boolean } }).state.on).toBe(true);
    const off = await call('performance.lowPower', { on: false });
    if (off.ok) {
      expect((off.value as { state: { on: boolean; manual: boolean } }).state.manual).toBe(false);
    } else throw new Error(off.error);
  });
});
