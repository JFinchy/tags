# Tagged M4: final review fixes (tabs, windows, low power)

Branch: `feat/tagged-final-b`
Files changed: see `git log` on the branch.

## What to verify

Behaviour that depends on real Chrome: split view, tab ids after suspending, muting across an
extension reload, and what Chrome revokes with all-sites access.

## Steps

1. With Shelf on and GitHub connected, put a merged pull request beside another page in split view.
   Press "Shelve merged" with only the pull request ticked.
2. With Duplicates set to "close the older one", put a page in split view, then open the same page
   in a new tab.
3. Merge two windows, turn low power on (tabs are suspended), then run "Undo" for the merge.
4. With low power on and background tabs muted, reload Tagged in `chrome://extensions`, then turn
   low power off.
5. Restart Chrome with low power on and muted tabs, then turn low power off.
6. Allow all sites, connect GitHub and a localhost dev profile, then turn off "Lighten open pages".

## Pass criteria

1. The pull request closes; the other pane stays.
2. The split stays whole and the duplicate is flagged.
3. Every tab is back in its window, and the count matches.
4. The tabs Tagged muted are audible again; a tab you muted yourself stays muted.
5. Note whether Chrome kept the mutes and whether they were undone.
6. The dead-link card says "Needs access again"; GitHub and the profile offer "Reconnect".
