import type { Page } from '@playwright/test';
import {
  createGroupedTab,
  expect,
  queryTabs,
  sendMessage,
  test,
  waitForTabCount,
} from './support/no-twins-fixtures';

// Real navigations (context.newPage() + page.goto()) are used to create
// duplicates wherever possible instead of driving chrome.tabs.create()
// directly from the background context, because that's the only way to
// reproduce the tabs.onCreated → onUpdated timing (blank tab, then URL
// arrives later) that background.ts's native-duplicate heuristic depends
// on — using chrome.tabs.create({url}) would give the new tab its URL at
// birth and could be mistaken for Chrome's own "Duplicate tab" command.

/**
 * Navigates a page that No Twins is expected to close as a duplicate. The
 * close can land while goto() is still waiting for the response, and
 * Playwright then rejects goto() (for example "Object with guid response@…
 * was not bound in the connection"). That rejection is the expected outcome,
 * so the test waits for the close and ignores a goto() failure only once
 * the page has actually closed.
 */
async function expectClosedDuringNavigation(page: Page, url: string): Promise<void> {
  const closed = page.waitForEvent('close', { timeout: 10000 });
  const navigation = page.goto(url).then(
    () => undefined,
    (error: unknown) => error
  );
  await closed;
  const navError = await navigation;
  if (navError && !page.isClosed()) throw navError;
}

test.describe('No Twins — duplicate resolution', () => {
  test('same-window duplicate: new tab closes, original survives and gains focus', async ({
    context,
    background,
  }) => {
    const original = await context.newPage();
    await original.goto('https://example.com/');
    await waitForTabCount(background, 'example.com', 1);

    const dupe = await context.newPage();
    await expectClosedDuringNavigation(dupe, 'https://example.com/');
    const survivors = await waitForTabCount(background, 'example.com', 1);
    expect(survivors[0].active).toBe(true);
  });

  test('different paths on the same domain are not treated as duplicates by default', async ({
    context,
    background,
  }) => {
    const a = await context.newPage();
    await a.goto('https://example.com/');
    const b = await context.newPage();
    await b.goto('https://example.com/page2');

    await waitForTabCount(background, 'example.com', 2);
    expect(a.isClosed()).toBe(false);
    expect(b.isClosed()).toBe(false);
  });

  test("cross-window duplicate: original tab is moved into the new tab's window, not the other way around", async ({
    context,
    background,
  }) => {
    const original = await context.newPage();
    await original.goto('https://example.net/');
    const [beforeMove] = await waitForTabCount(background, 'example.net', 1);
    const originalWindowId = beforeMove.windowId;

    const created = await background.evaluate(async (url) => {
      const win = await chrome.windows.create({ url });
      const [tab] = await chrome.tabs.query({ windowId: win.id });
      return tab.id!;
    }, 'https://example.net/');

    const survivors = await waitForTabCount(background, 'example.net', 1);
    expect(survivors[0].windowId).not.toBe(originalWindowId);
    expect(survivors[0].active).toBe(true);

    // the id changed under us (original tab got moved, duplicate got
    // removed) — the surviving id should not be the one windows.create()
    // handed back, confirming the *new* tab was the one that got closed.
    expect(survivors[0].id).not.toBe(created);
  });

  test('duplicate of a grouped tab: new tab closes, focus jumps to the grouped tab, group membership is untouched', async ({
    context,
    background,
  }) => {
    const { id: groupedTabId, groupId } = await createGroupedTab(
      background,
      'https://example.org/'
    );
    await waitForTabCount(background, 'example.org', 1);

    const dupe = await context.newPage();
    await expectClosedDuringNavigation(dupe, 'https://example.org/');
    const survivors = await waitForTabCount(background, 'example.org', 1);
    expect(survivors[0].id).toBe(groupedTabId);
    expect(survivors[0].groupId).toBe(groupId);
    expect(survivors[0].active).toBe(true);
  });

  test('a new grouped tab wins over an existing ungrouped duplicate', async ({
    context,
    background,
  }) => {
    const ungrouped = await context.newPage();
    await ungrouped.goto('https://example.com/grouped-win-test');
    await waitForTabCount(background, 'grouped-win-test', 1);

    const { id: newGroupedId, groupId } = await createGroupedTab(
      background,
      'https://example.com/grouped-win-test'
    );

    const survivors = await waitForTabCount(background, 'grouped-win-test', 1);
    expect(survivors[0].id).toBe(newGroupedId);
    expect(survivors[0].groupId).toBe(groupId);
  });

  test('a burst of related tabs (two duplicates + one new) consolidates instead of scattering', async ({
    context,
    background,
  }) => {
    const p = await context.newPage();
    await p.goto('https://example.com/burst-p');
    const q = await context.newPage();
    await q.goto('https://example.com/burst-q');
    await waitForTabCount(background, 'burst-p', 1);
    await waitForTabCount(background, 'burst-q', 1);

    // Fire the "burst" from the background context so all three arrive
    // within the consolidation window, mirroring three links opened from
    // Slack in quick succession.
    await background.evaluate(async () => {
      await Promise.all([
        chrome.tabs.create({ url: 'https://example.com/burst-p' }),
        chrome.tabs.create({ url: 'https://example.com/burst-q' }),
        chrome.tabs.create({ url: 'https://example.com/burst-r' }),
      ]);
    });

    const [survivorP] = await waitForTabCount(background, 'burst-p', 1);
    const [survivorQ] = await waitForTabCount(background, 'burst-q', 1);
    const [survivorR] = await waitForTabCount(background, 'burst-r', 1);

    expect(survivorP.windowId).toBe(survivorQ.windowId);
    expect(survivorQ.windowId).toBe(survivorR.windowId);

    const indices = [survivorP.index, survivorQ.index, survivorR.index].sort((a, b) => a - b);
    expect(indices[2] - indices[0]).toBe(2); // three consecutive positions, in some order
  });

  test('a per-site rule with ignoreQueryString overrides the global default match strategy', async ({
    context,
    background,
    extensionId,
  }) => {
    await sendMessage(context, extensionId, {
      type: 'ADD_RULE',
      payload: {
        pattern: 'example.com',
        preventDuplicates: true,
        matchStrategy: { ignorePath: false, ignoreQueryString: true, ignoreHash: true },
      },
    });

    const a = await context.newPage();
    await a.goto('https://example.com/search?q=cats');
    await waitForTabCount(background, '/search', 1);

    const b = await context.newPage();
    // With ignoreQueryString on for this domain, ?q=cats and ?q=dogs count
    // as the same tab, so the second one should get closed like any other
    // duplicate.
    await expectClosedDuringNavigation(b, 'https://example.com/search?q=dogs');
    await waitForTabCount(background, '/search', 1);
  });

  test('disabling the extension via UPDATE_SETTINGS stops duplicate prevention entirely', async ({
    context,
    background,
    extensionId,
  }) => {
    await sendMessage(context, extensionId, {
      type: 'UPDATE_SETTINGS',
      payload: { enabled: false },
    });

    const a = await context.newPage();
    await a.goto('https://example.com/disabled-test');
    const b = await context.newPage();
    await b.goto('https://example.com/disabled-test');

    await waitForTabCount(background, 'disabled-test', 2);
    expect(a.isClosed()).toBe(false);
    expect(b.isClosed()).toBe(false);
  });
});
