# Tagged M2-3: session snapshots and bulk tab actions

Branch: `feat/tagged-m2-3` (worktree `tags-m2-3`)
Files changed: see `git log` on the branch (`apps/tagged/src/domain/snapshots/`, `domain/bulk/`, `ui/SnapshotsView.tsx`, `tests/tagged-m2-snapshots.spec.ts`)

## What to verify

Tagged saves your open tabs every 30 minutes and before it closes tabs for you; the Snapshots page restores them. Bulk commands (close to the right, close a site, sort) snapshot first and offer Undo. Automated tests use a throwaway profile; a human must confirm it against a real profile and a real Chrome quit and restart.

## Steps

1. Build and load: `pnpm --filter @tag-manager/tagged build`, then load `apps/tagged/.output/chrome-mv3` unpacked in Chrome.
2. Open two windows with a few real pages each; pin one tab and put two tabs in a named, coloured group.
3. Press the Tagged shortcut, type `>snapshot now`, Enter. Expect "Snapshot saved (N tabs)". Run it again: "Nothing has changed".
4. Open the Tagged tab, go to Snapshots (`#snapshots`). Expect a row "Today HH:MM", reason, window and tab counts, and "Storage used".
5. Quit Chrome completely (Cmd+Q), start it again, wait about 2 minutes. Open Snapshots: a "Browser start" snapshot should exist, and the earlier one must still be there.
6. Close three tabs of one window. Snapshots now shows "3 not open now".
7. Expand the row, press "Restore window" for that window. A new window opens with the tabs in order, the pinned tab pinned, the group named and coloured; only the first tab loaded (others unloaded until clicked).
8. Expand again and press "Open" on one closed tab: it opens in this window. Pressing Restore again must not duplicate open tabs.
9. In a window of 6+ tabs, click the 2nd tab, run `>close tabs to the right`. Expect "Closed N tabs" and an Undo button. Press Undo: tabs return at the same positions with their group.
10. With 11+ tabs to close, the first Enter shows "Close N tabs? Enter to confirm"; Esc cancels and closes nothing; a second Enter closes.
11. Run `>sort tabs by site` in a window with a pinned tab and a group: pinned tabs stay first, the group moves as one block, same-site tabs end up together.
12. Run `>restore last snapshot`: it asks first, then reopens only what is closed.
13. Open 12+ real pages (slow ones are best), click the first, run `>close tabs to the right`, confirm, then press Undo straight away. Every tab must come back with its real title and page (none blank); click a few to check.
14. Open a `file:///` page and a `chrome://settings` tab next to other pages, run `>close other tabs`. Expect "left 2 tabs open that can't be reopened"; those two tabs must still be open.
15. Close tabs, then wait more than an hour (or restart Chrome) and press Undo: it says Undo is no longer available and points to Snapshots; the tabs are in the newest snapshot.
16. Open a tab playing sound (a video) and run `>close other tabs`: the playing tab stays ("1 playing sound").
17. Start `>sort tabs by site` in a window of 30+ tabs and open a new tab while it runs: it either finishes sorted or says "Sort interrupted"; no tab ends up inside a group it did not belong to.
18. Run `>close other tabs`, let the toast disappear, then run `>undo last bulk close`: the tabs come back. Run it again: it says there is nothing to undo.

## Pass criteria

Every expectation above holds, pinned tabs and the tab you run from are never closed by a bulk action, and no restore ever closes or moves an existing tab.
