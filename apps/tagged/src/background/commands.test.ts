import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRIVATE_WINDOW_MESSAGE } from '../platform/chrome-api';
import { type Env, makeEnv, tabExists, taggedFolderChildren } from '../test-support/env';
import { handleCommand, summariseStash } from './commands';
import { mountPopoverFrame, popoverCapabilityKey } from './popover';
import { RESULT_MS, showShortcutResult } from './shortcut-result';

let env: Env;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

describe('handleCommand', () => {
  it('stash-tab stashes the active tab of the focused window and reports', async () => {
    const other = env.api.fake.addTab({ url: 'https://example.com/other', active: false });
    const current = env.api.fake.addTab({ url: 'https://example.com/current', title: 'Current' });
    const reports: string[] = [];

    const outcome = await handleCommand('stash-tab', { ...env, report: (m) => reports.push(m) });
    expect(outcome).toMatchObject({ status: 'stashed', summary: 'Stashed 1' });

    expect(await tabExists(env.api, current.id)).toBe(false);
    expect(await tabExists(env.api, other.id)).toBe(true);
    expect((await taggedFolderChildren(env)).map((n) => n.title)).toEqual(['Current']);
    expect(reports).toEqual(['Stashed 1']);
  });

  it('injects only the fixed popover function, with separate palette and tag modes', async () => {
    const tab = env.api.fake.addTab({ url: 'https://example.com/x', active: true });
    env.api.fake.grantActiveTab(tab.id);
    expect(await handleCommand('open-palette', env)).toEqual({
      status: 'popover-opened',
      tabId: tab.id,
    });
    expect(await handleCommand('tag-tab', env)).toEqual({
      status: 'popover-opened',
      tabId: tab.id,
    });
    const calls = env.api.fake.scriptingCalls;
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.func)).toEqual([mountPopoverFrame, mountPopoverFrame]);
    expect(calls.map((call) => call.tabId)).toEqual([tab.id, tab.id]);
    expect(calls.map((call) => new URL(String(call.args?.[0])).searchParams.get('mode'))).toEqual([
      'palette',
      'tag',
    ]);
    expect(calls[0]?.args?.[0]).not.toEqual(calls[1]?.args?.[0]);
    expect(env.api.fake.log.filter((entry) => entry.op === 'scripting.executeScript')).toEqual([
      expect.objectContaining({ detail: { tabId: tab.id } }),
      expect.objectContaining({ detail: { tabId: tab.id } }),
    ]);
  });

  it('falls back to the toolbar popup for unsupported pages and injection failures, revoking failed grants', async () => {
    env.api.fake.addTab({ url: 'chrome://settings', active: true });
    expect(await handleCommand('open-palette', env)).toEqual({
      status: 'popup-opened',
      reason: 'unsupported-page',
    });
    expect(env.api.fake.scriptingCalls).toHaveLength(0);

    for (const storeUrl of [
      'https://chromewebstore.google.com/detail/example/abcdefghijklmnopabcdefghijklmnop',
      'https://chrome.google.com/webstore/detail/example/abcdefghijklmnopabcdefghijklmnop',
    ]) {
      const storeTab = env.api.fake.addTab({ url: storeUrl, active: true });
      expect(await handleCommand('open-palette', env)).toEqual({
        status: 'popup-opened',
        reason: 'unsupported-page',
      });
      expect(await env.api.storage.session.get(popoverCapabilityKey(storeTab.id))).toEqual({});
    }

    const tab = env.api.fake.addTab({ url: 'https://example.com/x', active: true });
    expect(await handleCommand('open-palette', env)).toEqual({
      status: 'popup-opened',
      reason: 'injection-failed',
    });
    expect(await env.api.storage.session.get(popoverCapabilityKey(tab.id))).toEqual({});
    expect(
      env.api.fake.log.filter((entry) => entry.op === 'scripting.executeScript').at(-1)
    ).toMatchObject({
      outcome: 'failed',
      detail: { tabId: tab.id },
    });
  });

  it('reports a typed failure if neither injection nor the popup can open', async () => {
    env.api.fake.addTab({ url: 'chrome://settings', active: true });
    env.api.fake.failNext('action.openPopup', 'No user gesture');
    expect(await handleCommand('open-palette', env)).toMatchObject({
      status: 'failed',
      error: /unsupported-page/,
    });
  });

  it.each([
    'open-palette',
    'tag-tab',
  ])('%s in a private window refuses, writes no grant and injects nothing', async (command) => {
    const tab = env.api.fake.addTab({ url: 'https://example.com/x', active: true });
    env.api.fake.grantActiveTab(tab.id);
    env.api.fake.setIncognito(tab.id, true);
    const reports: string[] = [];
    expect(await handleCommand(command, { ...env, report: (m) => reports.push(m) })).toEqual({
      status: 'failed',
      error: "Tagged doesn't save anything from private windows.",
    });
    expect(reports).toEqual(["Tagged doesn't save anything from private windows."]);
    expect(await env.api.storage.session.get(popoverCapabilityKey(tab.id))).toEqual({});
    expect(env.api.fake.scriptingCalls).toHaveLength(0);
    expect(env.api.fake.ops()).not.toContain('action.openPopup');
  });

  it('ignores unknown commands without touching tabs or bookmarks', async () => {
    const tab = env.api.fake.addTab({ url: 'https://example.com/x' });
    expect(await handleCommand('nope', env)).toEqual({
      status: 'unknown-command',
      command: 'nope',
    });
    expect(await tabExists(env.api, tab.id)).toBe(true);
    expect(env.api.fake.ops()).not.toContain('bookmarks.create');
  });

  it('toggles between the last two tabs in the same window on previous-tab', async () => {
    const a = env.api.fake.addTab({ url: 'https://example.com/a', active: false });
    const b = env.api.fake.addTab({ url: 'https://example.com/b', active: false });
    await env.api.tabs.update(a.id, { active: true });
    await env.api.tabs.update(b.id, { active: true });

    expect(await handleCommand('previous-tab', env)).toEqual({
      status: 'jumped',
      tabId: a.id,
      windowId: a.windowId,
    });
    expect((await env.api.tabs.get(a.id)).active).toBe(true);

    expect(await handleCommand('previous-tab', env)).toEqual({
      status: 'jumped',
      tabId: b.id,
      windowId: b.windowId,
    });
    expect((await env.api.tabs.get(b.id)).active).toBe(true);
  });

  it('toggles across windows, focusing the target window without clobbering MRU', async () => {
    const win1 = await env.api.windows.get(1);
    const a = env.api.fake.addTab({
      windowId: win1.id,
      url: 'https://example.com/w1-a',
      active: true,
    });
    const win2 = env.api.fake.addWindow({ focused: true });
    const unrelated = env.api.fake.addTab({
      windowId: win2.id,
      url: 'https://example.com/w2-other',
      active: false,
    });
    const b = env.api.fake.addTab({
      windowId: win2.id,
      url: 'https://example.com/w2-b',
      active: true,
    });

    // Activate unrelated briefly, then b, then focus win1/a, then return to win2/b.
    await env.api.tabs.update(unrelated.id, { active: true });
    await env.api.tabs.update(b.id, { active: true });
    await env.api.windows.update(win1.id, { focused: true });
    await env.api.tabs.update(a.id, { active: true });

    expect(await handleCommand('previous-tab', env)).toEqual({
      status: 'jumped',
      tabId: b.id,
      windowId: win2.id,
    });
    expect((await env.api.tabs.get(b.id)).active).toBe(true);
    expect((await env.api.windows.get(win2.id)).focused).toBe(true);

    expect(await handleCommand('previous-tab', env)).toEqual({
      status: 'jumped',
      tabId: a.id,
      windowId: win1.id,
    });
    expect((await env.api.tabs.get(a.id)).active).toBe(true);
    expect((await env.api.windows.get(win1.id)).focused).toBe(true);
  });

  it('returns no-previous-tab when only one tab exists, and no-active-tab when no focused tab exists', async () => {
    expect(await handleCommand('previous-tab', env)).toEqual({ status: 'no-previous-tab' });

    const [only] = await env.api.tabs.query({});
    await env.api.tabs.remove((only as NonNullable<typeof only>).id);
    expect(await handleCommand('previous-tab', env)).toEqual({ status: 'no-active-tab' });
  });

  it('falls back cleanly if the previous tab vanishes mid-call', async () => {
    const a = env.api.fake.addTab({ url: 'https://example.com/a', active: false });
    const b = env.api.fake.addTab({ url: 'https://example.com/b', active: false });
    const c = env.api.fake.addTab({ url: 'https://example.com/c', active: false });
    await env.api.tabs.update(a.id, { active: true });
    await env.api.tabs.update(b.id, { active: true });
    await env.api.tabs.update(c.id, { active: true });

    // Remove `b` right as `tabs.update` is about to focus it: falls back to `a`.
    env.api.fake.beforeCall('tabs.update', async () => {
      await env.api.tabs.remove(b.id);
    });
    expect(await handleCommand('previous-tab', env)).toEqual({
      status: 'jumped',
      tabId: a.id,
      windowId: a.windowId,
    });
    expect((await env.api.tabs.get(a.id)).active).toBe(true);

    // Now if the remaining candidate disappears too, report no-previous-tab cleanly.
    for (const t of await env.api.tabs.query({})) {
      if (t.id !== a.id && t.id !== c.id) {
        await env.api.tabs.remove(t.id);
      }
    }
    env.api.fake.beforeCall('tabs.update', async () => {
      await env.api.tabs.remove(c.id);
    });
    expect(await handleCommand('previous-tab', env)).toEqual({ status: 'no-previous-tab' });
  });

  it('leaves a non-stashable active tab alone', async () => {
    // The initial tab is the new-tab page.
    await handleCommand('stash-tab', env);
    expect((await env.api.tabs.query({})).length).toBe(1);
  });

  it('refuses to stash an active tab inside a shared Chrome tab group (Minor #1)', async () => {
    const shared = env.api.fake.addTab({ url: 'https://shared.example/doc', active: true });
    env.api.fake.addGroup([shared.id], { title: 'Team', color: 'blue', shared: true });
    const reports: string[] = [];

    const outcome = await handleCommand('stash-tab', { ...env, report: (m) => reports.push(m) });
    expect(outcome).toMatchObject({
      status: 'stashed',
      summary: 'Stashed 0 · skipped 1 in shared group',
    });
    expect(await tabExists(env.api, shared.id)).toBe(true);
    expect(await taggedFolderChildren(env)).toHaveLength(0);
    expect(reports).toEqual(['Stashed 0 · skipped 1 in shared group']);
  });
});

describe('summariseStash', () => {
  it('reads like the toast in the spec and formats shared-group counts (kills M4)', () => {
    expect(
      summariseStash({
        stashed: 11,
        alreadySaved: 0,
        skippedPinned: 0,
        leftPrivate: 1,
        skippedUnsupported: 0,
        alreadyClosed: 0,
        failed: 0,
        failures: [],
      })
    ).toBe('Stashed 11 · left 1 private tab open');

    expect(
      summariseStash({
        stashed: 1,
        alreadySaved: 0,
        skippedPinned: 0,
        skippedShared: 1,
        leftPrivate: 0,
        skippedUnsupported: 0,
        alreadyClosed: 0,
        failed: 0,
        failures: [],
      })
    ).toBe('Stashed 1 · skipped 1 in shared group');

    expect(
      summariseStash({
        stashed: 1,
        alreadySaved: 0,
        skippedPinned: 0,
        skippedShared: 2,
        leftPrivate: 0,
        skippedUnsupported: 0,
        alreadyClosed: 0,
        failed: 0,
        failures: [],
      })
    ).toBe('Stashed 1 · skipped 2 in shared groups');
  });
});

describe('a shortcut shows its result on the toolbar button', () => {
  const badge = async (api: Env['api']) => [
    await api.action.getBadgeText({}),
    await api.action.getTitle({}),
  ];

  it('says what was stashed', async () => {
    env.api.fake.addTab({ url: 'https://example.com/x' });
    await handleCommand('stash-tab', env);
    expect(await badge(env.api)).toEqual(['✓', 'Tagged: Stashed 1']);
  });

  it('marks a tab left open, with the reason', async () => {
    const shared = env.api.fake.addTab({ url: 'https://shared.example/doc' });
    env.api.fake.addGroup([shared.id], { title: 'Team', color: 'blue', shared: true });
    await handleCommand('stash-tab', env);
    expect(await badge(env.api)).toEqual(['!', 'Tagged: Stashed 0 · skipped 1 in shared group']);
  });

  it('marks a refusal in a private window', async () => {
    const w = env.api.fake.addWindow();
    env.api.fake.addTab({ url: 'https://example.com/y', windowId: w.id });
    const real = env.api.tabs.query;
    env.api.tabs.query = async (q) => (await real(q)).map((t) => ({ ...t, incognito: true }));
    await handleCommand('stash-tab', env);
    expect(await badge(env.api)).toEqual(['!', `Tagged: ${PRIVATE_WINDOW_MESSAGE}`]);
  });

  it('marks a failure that throws', async () => {
    env.api.fake.addTab({ url: 'https://example.com/z' });
    const locks = { request: () => Promise.reject(new Error('no lock')) };
    await expect(handleCommand('stash-tab', { ...env, locks })).rejects.toThrow('no lock');
    expect(await badge(env.api)).toEqual(['!', 'Tagged: Nothing was stashed: no lock']);
  });

  it.each(['swap-panes', 'tile-halves'])('shows "!" when %s did nothing', async (command) => {
    env.api.fake.addTab({ url: 'https://a.example/x', active: true });
    expect(await handleCommand(command, env)).toMatchObject({ status: 'layout' });
    expect((await badge(env.api))[0]).toBe('!');
  });

  it('clears after a few seconds', async () => {
    vi.useFakeTimers();
    try {
      await showShortcutResult(env.api, true, 'Done');
      await vi.advanceTimersByTimeAsync(RESULT_MS);
      expect(await badge(env.api)).toEqual(['', '']);
    } finally {
      vi.useRealTimers();
    }
  });
});
