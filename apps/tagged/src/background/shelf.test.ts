import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateShelfSettings } from '../domain/settings';
import { SHELF_ALARM } from '../domain/shelf';
import { tabExists } from '../test-support/env';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { handleInstalled, registerShelf } from './shelf';

let e: ShelfEnv;
beforeEach(() => {
  e = makeShelfEnv();
});
afterEach(() => e.close());

describe('the Shelf alarm follows the settings', () => {
  it('is absent while Shelf is off, and created with the interval when it is turned on', async () => {
    const reg = registerShelf(e.deps);
    await reg.ready;
    expect(await e.api.alarms.get(SHELF_ALARM)).toBeUndefined();
    await updateShelfSettings(e.api, { enabled: true });
    await vi_waitForAlarm(e);
    expect(await e.api.alarms.get(SHELF_ALARM)).toMatchObject({ periodInMinutes: 30 });
    reg.stop();
  });

  it('a settings change (this device or another) reschedules, and turning Shelf off clears it', async () => {
    await updateShelfSettings(e.api, { enabled: true });
    const reg = registerShelf(e.deps);
    await reg.ready;
    await updateShelfSettings(e.api, { sweepIntervalMin: 60 });
    await vi_waitForAlarm(e, 60);
    expect((await e.api.alarms.get(SHELF_ALARM))?.periodInMinutes).toBe(60);
    // Another device writes the key: only storage.onChanged tells us.
    await e.api.storage.sync.set({ 'tagged.settings': { shelf: { enabled: false } } });
    await vi_waitForAlarm(e, undefined);
    expect(await e.api.alarms.get(SHELF_ALARM)).toBeUndefined();
    reg.stop();
  });

  it('re-creating at worker start is idempotent: a correct alarm is not pushed back', async () => {
    await updateShelfSettings(e.api, { enabled: true });
    const first = registerShelf(e.deps);
    await first.ready;
    const before = await e.api.alarms.get(SHELF_ALARM);
    first.stop();
    e.api.fake.clearLog();
    const second = registerShelf(e.deps);
    await second.ready;
    expect(e.api.fake.ops()).not.toContain('alarms.create');
    expect(await e.api.alarms.get(SHELF_ALARM)).toEqual(before);
    second.stop();
  });

  it('a storage.sync failure at start leaves Shelf off and the alarm absent, without throwing', async () => {
    await updateShelfSettings(e.api, { enabled: true });
    e.api.fake.failNext('storage.sync.get', 'unavailable');
    const reg = registerShelf(e.deps);
    await reg.ready;
    expect(await e.api.alarms.get(SHELF_ALARM)).toBeUndefined();
    reg.stop();
  });

  it('the alarm runs a sweep; other alarms are ignored; a stopped registration ignores it', async () => {
    await updateShelfSettings(e.api, { enabled: true });
    const reg = registerShelf(e.deps);
    await reg.ready;
    await e.pastGrace();
    const t = e.idleTab('https://example.com/a', 0);
    await e.seen();
    e.clock.t += 2 * 24 * 3_600_000;
    await e.keepAlive();
    await e.api.alarms.create('other', { delayInMinutes: 1 });
    e.api.fake.fireAlarm('other');
    await new Promise((r) => setTimeout(r, 20));
    expect(await tabExists(e.api, t.id)).toBe(true);
    e.api.fake.fireAlarm(SHELF_ALARM);
    await vi_until(async () => !(await tabExists(e.api, t.id)));
    expect(await tabExists(e.api, t.id)).toBe(false);
    reg.stop();
  });
});

describe('handleInstalled', () => {
  const url = (p: string) => `chrome-extension://x${p}`;
  it('opens the welcome page on install only', async () => {
    expect(await handleInstalled(e.api, { reason: 'update' }, url)).toBe(false);
    expect(await handleInstalled(e.api, { reason: 'chrome_update' }, url)).toBe(false);
    expect((await e.api.tabs.query({})).some((t) => t.pendingUrl?.includes('welcome'))).toBe(false);
    expect(await handleInstalled(e.api, { reason: 'install' }, url)).toBe(true);
    const tabs = await e.api.tabs.query({});
    expect(tabs.some((t) => (t.pendingUrl ?? t.url)?.endsWith('/tagged.html#welcome'))).toBe(true);
  });
});

async function vi_until(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
}
async function vi_waitForAlarm(env: ShelfEnv, period?: number) {
  await vi_until(async () => (await env.api.alarms.get(SHELF_ALARM))?.periodInMinutes === period);
}
