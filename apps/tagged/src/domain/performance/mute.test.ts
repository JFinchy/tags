import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  MUTED_BY_US_KEY,
  moveClaim,
  muteTabs,
  pruneClaims,
  readClaims,
  releaseClaim,
  unmuteClaimed,
  unmuteShown,
} from './mute';

/**
 * §7.14: low power mutes background tabs and, when it ends, unmutes ONLY the tabs Tagged muted.
 * A mute the person (or the page) made is never claimed, so it is never taken away.
 */

const setup = () => {
  const api = createFakeChromeApi({ autoLoad: false });
  /** An unfocused tab. `muted` is the person muting it through Chrome, then we re-read. */
  const tab = async (props: { muted?: boolean; active?: boolean } = {}) => {
    const t = api.fake.addTab({ url: 'https://example.com/x', active: props.active ?? false });
    if (props.muted) api.fake.setMuted(t.id, true);
    return api.tabs.get(t.id);
  };
  return { api, tab };
};
const mutedIds = async (api: ReturnType<typeof createFakeChromeApi>) =>
  (await api.tabs.query({})).filter((t) => t.muted === true).map((t) => t.id);

describe('muteTabs claims only the tabs it mutes', () => {
  it('mutes unmuted tabs and records the claim before the mute', async () => {
    const { api, tab } = setup();
    const a = await tab();
    const b = await tab();
    const already = await tab({ muted: true });
    const n = await muteTabs(api, [a, b, already]);
    expect(n).toBe(2);
    expect((await readClaims(api)).sort()).toEqual([a.id, b.id].sort());
    expect(await mutedIds(api)).toHaveLength(3);
    expect((await mutedIds(api)).includes(already.id)).toBe(true);
  });

  it('a tab already muted is never claimed, so the person keeps their mute', async () => {
    const { api, tab } = setup();
    const userMuted = await tab({ muted: true });
    await muteTabs(api, [userMuted]);
    expect(await readClaims(api)).toEqual([]);
    await unmuteClaimed(api);
    expect((await api.tabs.get(userMuted.id)).muted).toBe(true);
  });

  it('claims nothing when every tab is already muted', async () => {
    const { api, tab } = setup();
    const m = await tab({ muted: true });
    expect(await muteTabs(api, [m])).toBe(0);
    expect(await readClaims(api)).toEqual([]);
    expect((await api.storage.session.get(MUTED_BY_US_KEY))[MUTED_BY_US_KEY]).toBeUndefined();
  });
});

describe('unmuteClaimed gives back only what Tagged took', () => {
  it('unmutes every claimed tab still muted and clears the claims', async () => {
    const { api, tab } = setup();
    const a = await tab();
    const b = await tab();
    await muteTabs(api, [a, b]);
    expect(await unmuteClaimed(api)).toBe(2);
    expect(await mutedIds(api)).toEqual([]);
    expect(await readClaims(api)).toEqual([]);
  });

  it('a user-muted tab sitting next to ours stays muted', async () => {
    const { api, tab } = setup();
    const ours = await tab();
    const theirs = await tab({ muted: true });
    await muteTabs(api, [ours, theirs]);
    expect(await readClaims(api)).toEqual([ours.id]);
    await unmuteClaimed(api);
    expect((await api.tabs.get(ours.id)).muted).toBe(false);
    expect((await api.tabs.get(theirs.id)).muted).toBe(true);
  });

  it('a claimed tab the person unmuted themselves is left alone and the claim dropped', async () => {
    const { api, tab } = setup();
    const t = await tab();
    await muteTabs(api, [t]);
    api.fake.setMuted(t.id, false);
    expect(await releaseClaim(api, t.id)).toBe(true);
    expect(await unmuteClaimed(api)).toBe(0);
    expect((await api.tabs.get(t.id)).muted).toBe(false);
    expect(await readClaims(api)).toEqual([]);
  });

  it('a claimed tab that is already unmuted is skipped but its claim goes', async () => {
    const { api, tab } = setup();
    const t = await tab();
    await muteTabs(api, [t]);
    await api.tabs.update(t.id, { muted: false });
    expect(await unmuteClaimed(api)).toBe(0);
    expect(await readClaims(api)).toEqual([]);
  });

  it('a claim on a tab that has closed is harmless', async () => {
    const { api, tab } = setup();
    const t = await tab();
    await muteTabs(api, [t]);
    await api.tabs.remove(t.id);
    expect(await unmuteClaimed(api)).toBe(0);
    expect(await readClaims(api)).toEqual([]);
  });

  it('unmuting twice is a no-op the second time', async () => {
    const { api, tab } = setup();
    await muteTabs(api, [await tab()]);
    expect(await unmuteClaimed(api)).toBe(1);
    expect(await unmuteClaimed(api)).toBe(0);
  });
});

describe('claims follow the tab and forget the dead', () => {
  it('a discard swapping a tab id moves the claim', async () => {
    const { api, tab } = setup();
    const t = await tab();
    await muteTabs(api, [t]);
    await moveClaim(api, t.id, 4242);
    expect(await readClaims(api)).toEqual([4242]);
  });

  it('moveClaim ignores ids it does not hold', async () => {
    const { api, tab } = setup();
    const t = await tab();
    await muteTabs(api, [t]);
    await moveClaim(api, 9, 10);
    expect(await readClaims(api)).toEqual([t.id]);
  });

  it('pruneClaims drops ids that no longer exist', async () => {
    const { api, tab } = setup();
    const a = await tab();
    const b = await tab();
    await muteTabs(api, [a, b]);
    await api.tabs.remove(b.id);
    await pruneClaims(api);
    expect(await readClaims(api)).toEqual([a.id]);
  });

  it('releaseClaim reports whether it held the id at all', async () => {
    const { api, tab } = setup();
    const t = await tab();
    expect(await releaseClaim(api, t.id)).toBe(false);
    await muteTabs(api, [t]);
    expect(await releaseClaim(api, t.id)).toBe(true);
    expect(await releaseClaim(api, t.id)).toBe(false);
  });
});

describe('claims survive overlapping changes', () => {
  it('two mutes at once keep both claims, so both get their sound back', async () => {
    const { api, tab } = setup();
    const a = await tab();
    const b = await tab();
    await Promise.all([muteTabs(api, [a]), muteTabs(api, [b])]);
    expect((await readClaims(api)).sort()).toEqual([a.id, b.id].sort());
    await unmuteClaimed(api);
    expect(await mutedIds(api)).toEqual([]);
  });

  it('a tab closing while another is muted loses neither change', async () => {
    const { api, tab } = setup();
    const a = await tab();
    const b = await tab();
    await muteTabs(api, [a]);
    await Promise.all([muteTabs(api, [b]), releaseClaim(api, a.id)]);
    expect(await readClaims(api)).toEqual([b.id]);
  });

  it('low power ending while a tab is being muted leaves nothing muted', async () => {
    const { api, tab } = setup();
    const a = await tab();
    await Promise.all([muteTabs(api, [a]), unmuteClaimed(api)]);
    expect(await mutedIds(api)).toEqual([]);
  });

  it('does not mute once low power has ended', async () => {
    const { api, tab } = setup();
    const a = await tab();
    expect(await muteTabs(api, [a], () => false)).toBe(0);
    expect(await mutedIds(api)).toEqual([]);
  });

  it('a mute the person made after the list was read is not claimed', async () => {
    const { api, tab } = setup();
    const stale = await tab();
    api.fake.setMuted(stale.id, true);
    await muteTabs(api, [stale]);
    expect(await readClaims(api)).toEqual([]);
    await unmuteClaimed(api);
    expect((await api.tabs.get(stale.id)).muted).toBe(true);
  });

  it('keeps the claim when the browser refuses to unmute, and tries again', async () => {
    const { api, tab } = setup();
    const a = await tab();
    await muteTabs(api, [a]);
    api.fake.failNext('tabs.update', 'Tabs cannot be edited right now');
    await unmuteClaimed(api);
    expect(await readClaims(api)).toEqual([a.id]);
    await unmuteClaimed(api);
    expect(await mutedIds(api)).toEqual([]);
    expect(await readClaims(api)).toEqual([]);
  });

  it('switching to a tab while it is being muted leaves it audible', async () => {
    const { api, tab } = setup();
    const a = await tab();
    const muting = muteTabs(api, [a]);
    await unmuteShown(api, [a.id]);
    await muting;
    expect(await mutedIds(api)).toEqual([]);
  });
});

describe('the tab in front', () => {
  it('is never muted, even when it came to the front after the list was read', async () => {
    const { api, tab } = setup();
    const a = await tab({ active: true });
    expect(await muteTabs(api, [{ ...a, active: false }])).toBe(0);
    expect(await mutedIds(api)).toEqual([]);
  });
});

describe('a refused unmute on switching to a tab', () => {
  it('keeps the claim, so the end of low power tries again', async () => {
    const { api, tab } = setup();
    const t = await tab();
    await muteTabs(api, [t]);
    api.fake.failNext('tabs.update', 'Tabs cannot be edited right now');
    await unmuteShown(api, [t.id]);
    expect(await readClaims(api)).toEqual([t.id]);
    expect(await unmuteClaimed(api)).toBe(1);
  });
});
