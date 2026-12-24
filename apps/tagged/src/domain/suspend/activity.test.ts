import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  ACTIVITY_KEY,
  ACTIVITY_WRITE_STEP_MS,
  LOAD_SETTLE_MS,
  readActivity,
  registerActivity,
} from './activity';

const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function setup() {
  const api = createFakeChromeApi();
  const clock = { t: 1_000_000 };
  const start = () => {
    const log = registerActivity({ api, now: () => clock.t });
    stops.push(log.stop);
    return log;
  };
  // Past the settle time, so what it does next counts as a change.
  const bg = (path = 'a') => {
    const tab = api.fake.addTab({ url: `https://example.com/${path}`, active: false });
    clock.t += LOAD_SETTLE_MS;
    return tab;
  };
  const of = async (id: number) => (await readActivity(api))[String(id)];
  return { api, clock, start, bg, of };
}

describe('what a tab did lately', () => {
  it('records when sound started and when it stopped', async () => {
    const { api, clock, start, bg, of } = setup();
    const log = start();
    const tab = bg();
    const at = clock.t;
    api.fake.setAudible(tab.id, true);
    await log.settled();
    expect((await of(tab.id))?.sound).toBe(at);
    clock.t += 5 * 60_000;
    api.fake.setAudible(tab.id, false);
    await log.settled();
    expect((await of(tab.id))?.sound).toBe(at + 5 * 60_000);
  });

  it('records a title or icon change in a background tab, not in the tab in front', async () => {
    const { api, clock, start, bg, of } = setup();
    const log = start();
    const titled = bg('t');
    const iconed = bg('i');
    const front = api.fake.addTab({ url: 'https://example.com/front', active: true });
    // The page's own icon, which belongs to its load.
    api.fake.setTabFavicon(iconed.id, 'https://example.com/own.png');
    clock.t += LOAD_SETTLE_MS;
    api.fake.setTabTitle(titled.id, '(1) New message');
    api.fake.setTabFavicon(iconed.id, 'https://example.com/unread.png');
    api.fake.setTabTitle(front.id, 'typing');
    await log.settled();
    expect((await of(titled.id))?.changed).toBeDefined();
    expect((await of(iconed.id))?.changed).toBeDefined();
    expect((await of(front.id))?.changed).toBeUndefined();
  });

  it('a page that is loading, or has only just loaded, has not "changed"', async () => {
    const { api, clock, start, bg, of } = setup();
    const log = start();
    const loading = api.fake.addTab({
      url: 'https://example.com/slow',
      active: false,
      loading: true,
    });
    api.fake.setTabTitle(loading.id, 'Loading…');
    const loaded = bg();
    await api.tabs.update(loaded.id, { url: 'https://example.com/next' });
    api.fake.completeLoad(loaded.id);
    clock.t += LOAD_SETTLE_MS - 1;
    api.fake.setTabFavicon(loaded.id, 'https://example.com/late.ico');
    await log.settled();
    expect((await of(loading.id))?.changed).toBeUndefined();
    expect((await of(loaded.id))?.changed).toBeUndefined();
    clock.t += 1;
    api.fake.setTabTitle(loaded.id, 'changed later');
    await log.settled();
    expect((await of(loaded.id))?.changed).toBeDefined();
  });

  it('an icon that arrives long after the load is still part of the load', async () => {
    const { api, clock, start, of } = setup();
    const log = start();
    const tab = api.fake.addTab({ url: 'https://example.com/a', active: false });
    await api.tabs.update(tab.id, { url: 'https://example.com/b' });
    api.fake.completeLoad(tab.id);
    clock.t += 25 * 60 * 60_000;
    api.fake.setTabFavicon(tab.id, 'https://example.com/slow.ico');
    await log.settled();
    expect((await of(tab.id))?.changed).toBeUndefined();
    // The next icon is the page doing something.
    api.fake.setTabFavicon(tab.id, 'https://example.com/unread.ico');
    await log.settled();
    expect((await of(tab.id))?.changed).toBe(clock.t);
  });

  it('a swapped id keeps what the new id was already told', async () => {
    const { api, start, of } = setup();
    const tab = api.fake.addTab({ url: 'https://example.com/a', active: false });
    // Chrome may report the swap after the new id was activated.
    await api.storage.session.set({
      [ACTIVITY_KEY]: {
        [String(tab.id)]: { left: 5 },
        [String(tab.id + 1)]: { front: tab.windowId },
      },
    });
    const log = start();
    const next = api.fake.replaceTab(tab.id);
    await log.settled();
    expect(next.id).toBe(tab.id + 1);
    expect(await of(next.id)).toEqual({ front: tab.windowId, left: 5 });
  });

  it('notes the tabs that were open before it began watching', async () => {
    const { api, clock, start, of } = setup();
    const old = api.fake.addTab({ url: 'https://example.com/old', active: false });
    const log = start();
    await log.settled();
    expect((await of(old.id))?.watched).toBe(clock.t);
    // A worker restart is not a fresh start.
    log.stop();
    const at = clock.t;
    clock.t += 60 * 60_000;
    await start().settled();
    expect((await of(old.id))?.watched).toBe(at);
  });

  it('never records a private-window tab', async () => {
    const { api, start, bg, of } = setup();
    const log = start();
    const tab = bg();
    api.fake.setIncognito(tab.id, true);
    api.fake.setAudible(tab.id, true);
    api.fake.setTabTitle(tab.id, 'x');
    await log.settled();
    expect(await of(tab.id)).toBeUndefined();
  });

  it('writes once per step for a title that changes every second', async () => {
    const { api, clock, start, bg, of } = setup();
    const log = start();
    const tab = bg();
    await log.settled();
    const set = vi.spyOn(api.storage.session, 'set');
    const seconds = (3 * ACTIVITY_WRITE_STEP_MS) / 1000;
    for (let i = 0; i < seconds; i += 1) {
      clock.t += 1000;
      api.fake.setTabTitle(tab.id, `tick ${i}`);
    }
    await log.settled();
    expect(set).toHaveBeenCalledTimes(3);
    // The stored time is never more than one step behind the latest change.
    expect(clock.t - ((await of(tab.id))?.changed ?? 0)).toBeLessThan(ACTIVITY_WRITE_STEP_MS);
  });

  it('a worker restart keeps the record, and does not rewrite what is fresh', async () => {
    const { api, clock, start, bg, of } = setup();
    const first = start();
    const tab = bg();
    const at = clock.t;
    api.fake.setAudible(tab.id, true);
    await first.settled();
    first.stop();
    const second = start();
    const set = vi.spyOn(api.storage.session, 'set');
    api.fake.setAudible(tab.id, false);
    await second.settled();
    expect((await of(tab.id))?.sound).toBe(at);
    expect(set).not.toHaveBeenCalled();
  });

  it('the record follows a swapped tab id and goes when the tab closes', async () => {
    const { api, start, bg, of } = setup();
    const log = start();
    const tab = bg();
    api.fake.setAudible(tab.id, true);
    const next = api.fake.replaceTab(tab.id);
    await log.settled();
    expect(await of(tab.id)).toBeUndefined();
    expect((await of(next.id))?.sound).toBeDefined();
    await api.tabs.remove(next.id);
    await log.settled();
    expect(await of(next.id)).toBeUndefined();
  });
});

describe('when a tab was left', () => {
  it('is stamped on the tab you switch away from, in its own window only', async () => {
    const { api, clock, start, bg, of } = setup();
    const mail = api.fake.addTab({ url: 'https://example.com/mail', active: true });
    const other = bg('other');
    const log = start();
    await log.settled();
    clock.t += 3 * 60 * 60_000;
    await api.tabs.update(other.id, { active: true });
    await log.settled();
    expect((await of(mail.id))?.left).toBe(clock.t);
    expect((await of(other.id))?.left).toBeUndefined();
  });
});
