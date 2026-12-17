# Tagged M2: Shelf (two-tier auto-archive), undo, warning and onboarding

Branch: `feat/tagged-m2` (worktree `../tags-m2`)
Files changed: see `git log` on the branch (`apps/tagged/src/domain/shelf/*`, `domain/settings/*`,
`background/shelf.ts`, `ui/ShelfView.tsx`, `ui/FullTabShell.tsx`)

## What to verify

Shelf is the first Tagged feature that closes tabs on its own. Automated tests prove the order
(bookmark first, close second) and the guards in a fake and in headless Chromium, but only a
person can confirm it in a real profile with real tabs, real bookmarks and a real clock: that the
bookmarks land in Other bookmarks > Tagged > Shelf, that nothing you are using disappears, and
that Undo brings it back.

## Setup

1. Build and load: `pnpm --filter @tag-manager/tagged build`, then load
   `apps/tagged/.output/chrome-mv3` at `chrome://extensions` (Developer mode > Load unpacked).
   Loading a fresh copy opens `tagged.html#welcome` (the first-run card).
2. Use a throwaway profile if you can; Shelf closes tabs.

## Steps

There is no way to wait less than the real idle time, because Tagged reads the browser's own
"last used" times. The practical shortcut is the system clock, which the extension's timer follows.

1. **Onboarding (default off).** On the welcome tab read the Shelf card. Click **Not now**. Open
   the **Shelf** tab: status line reads "Shelf off". Reload the extension from
   `chrome://extensions` (the update path): no welcome tab opens. Remove and re-add it: the
   welcome tab opens again. This time click **Turn on Shelf**.
2. **Settings card.** On the Shelf tab check the card offers exactly: untagged 12 hours / 1 day /
   3 days; tagged 3 days / 7 days / 30 days / Never; warning 1 / 2 / 6 hours; sweep 30 minutes /
   1 hour; "Pinned and audible tabs" shown as always on. Set **Untagged tabs** to 12 hours.
3. **Prepare tabs** (all in one normal window, in this order). Open five background tabs:
   A and B ordinary pages, C a page you tag with `#keep` (palette, `Cmd/Ctrl+E`), D pinned,
   E a YouTube video (or any page with sound) playing audio. Put a different tab in front.
4. **Skip the first sweep.** The first sweep after the browser starts closes nothing. On the
   Shelf tab click **Shelf now** once (expect "Shelf just started..."), then once more (expect
   "Shelved 0"). Tabs A to E are now "seen".
5. **Warning.** Change the system
   clock forward by 11 hours (System Settings > Date & Time, turn off "Set time and date
   automatically"). Open the palette (`Cmd/Ctrl+Shift+Space` or your binding): A and B show
   "shelves in 1h" (within the 2 hour warning window). C, D and E do not.
6. **Shelve.** Move the clock forward another 2 hours (13 hours total) and click **Shelf now**
   on the Shelf tab. A big clock jump looks like waking from sleep, so the first click is
   deliberately a pause: expect "Shelf paused one sweep after a long sleep" and nothing closes
   (the status line says the same). Click **Shelf now** again: expect "Shelved 2". A and B are closed. C (tagged, threshold 7 days), D
   (pinned) and E (audible) are still open.
7. **Bookmarks.** In the bookmark manager open Other bookmarks > Tagged > Shelf: A and B are
   there, with their titles. Under Recently shelved on the Shelf tab both are listed.
8. **Undo.** Click **Undo** on A. A reopens (in its old window, not stealing focus) and its
   bookmark is gone from Shelf; the entry shows "restored". Click Undo on it again: the button
   is disabled. In the palette, run `>Undo last Shelf`: B reopens and is focused.
8b. **Row actions.** Before step 6, on the Upcoming list, click **Tag to keep** on one row: the
   tag editor opens for that page, add a tag, and the row leaves Upcoming (tagged pages wait 7
   days). Click **Shelve now** on another row: only that tab closes, with a bookmark in Shelf.
9. **Palette commands.** `>Run Shelf now`, `>Open Shelf` (focuses the Shelf tab).
10. **Safety.** With Shelf on and a tab still loading, or a tab inside a Chrome tab group,
    confirm those are never shelved. Click a tab in the warning list so it becomes active:
    it drops out of "Upcoming".
11. **Theme.** With the system in light mode the Tagged tab is light; in dark mode it is dark.
12. **Restore the system clock** (turn automatic time back on).

## Pass criteria

- Nothing closes before step 6, and the first sweep after launching the browser never closes
  anything.
- At step 6 exactly the untagged, unpinned, silent, ungrouped background tabs that are older than
  the chosen idle time are closed, and each has a bookmark in Tagged > Shelf.
- Pinned, audible, tagged-but-not-yet-due, grouped and active tabs stay open.
- Undo reopens the page and removes only its own Shelf bookmark; a second Undo does nothing.
- Turning Shelf off on the Shelf tab stops sweeps (the status line reads "Shelf off").
