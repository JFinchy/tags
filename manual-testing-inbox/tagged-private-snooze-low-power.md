# Tagged: private sites, snooze wake and low power mutes (review fixes on main)

Branch: `fix/tagged-snooze-private`
Files changed: see `git log 1abc40b..HEAD`

## What to verify

Fixes for a review of main. The automated tests use a fake browser, apart from the mute one, which runs in headless Chromium. These need a real profile, real sound and a real browser restart.

## Steps

1. Mark a site private in Sites. Open a page on it with a very long address (add `?q=` and several thousand characters). Run Stash and Snooze on it.
2. In Sites, try the private pattern `mün*.de`.
3. Snooze two tabs that show the same page. Before they wake, close every normal window but keep a private one open (needs "Allow in Incognito"). Wait for the wake.
4. Snooze a group, let it wake, and click one of its tabs straight away.
5. Start sound in a few background tabs, mute one yourself, run `>low power`, then reload Tagged in `chrome://extensions`.
6. Repeat step 5 but quit and reopen Chrome instead, with "Continue where you left off" on.
7. Put a tab in a shared tab group and run `!` with a query preset, then with an environment.

## Pass criteria

1. Both actions refuse because the site is private, and no bookmark appears.
2. The rule is refused with a message about `*` and letters like ü.
3. Both tabs come back, in a new normal window, never in the private one.
4. The tab you clicked stays loaded.
5. and 6. The tabs Tagged muted are audible again (with low power still triggered by memory or battery, Tagged may mute them again, and turning low power off unmutes them). The tab you muted yourself: note whether it stays muted.
7. Both refuse and say the tab is in a shared tab group.
