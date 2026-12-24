# Tagged setup over your own tabs and bookmarks

Branch: `feat/tagged-onboarding`
Files changed: see `git log` on the branch

## What to verify

A new install opens a short setup in the full tab: counts, searchable bookmarks, folder names as
tags (with Undo), tab groups, import, the palette shortcut, Shelf and a summary. It needs a person
because it runs over a real profile: your folder names, your bookmark count, Chrome's own shortcut
page and the toolbar popup.

## Steps

1. Export your bookmarks first (chrome://bookmarks, three dots, Export bookmarks).
2. `pnpm turbo run build --filter=@tag-manager/tagged`, then load
   `apps/tagged/.output/chrome-mv3` unpacked in a profile that has your bookmarks and tabs. The
   setup should open by itself.
3. "Welcome to Tagged": does it say what Tagged is? Compare the numbers with what you know. Open an
   incognito window and check it is not counted.
4. "Your bookmarks": tick All bookmarks and press **Show folder tags** (or **Next**): the ticks are
   added to search first. Are the right folders ticked? Rename one tag, untick one folder, press
   **Add tags**. On a large tree press **Next** while it runs: a progress line with **Stop** stays
   on every step and view. Reload the page: it carries on. Press **Stop**, then check that the
   summary says "Not finished" and that **Continue** finishes it. Do the same during
   **Undo folder tags** (leave, reload): the Undo completes.
5. Close the setup tab. Open the Tagged tab again and use **Resume setup**.
6. "Your open tabs" (with two windows open): "This window only" is selected. **Suggest groups**,
   **Make tab groups**, **Undo**. Then choose **All 2 windows** and repeat: no tab changes window,
   and one Undo ungroups both.
7. "Coming from another extension?": skip, or import a real export.
8. "Try it": type part of one of your pages' names in the box and open a result. Then
   **Open Chrome's shortcut settings**, set a shortcut for "Open the Tagged palette", go back: it
   should appear within a second or two. Press it: the palette opens and the step says "It works".
9. "Shelf": choose **Leave it off** or **Turn on Shelf**. Read the summary and check each line.
10. In Settings, tag one of the pages yourself, then **Undo folder tags**. Your tag and that page's
    folder tag stay; the other folder tags go.
11. **Run setup again** in Settings: the Shelf step shows what is on now, and **Keep Shelf on**
    changes nothing.
12. Compare your bookmarks with the export: nothing moved, renamed or deleted.
13. Update an existing install (reload the extension over old data): no setup tab opens.

## Pass criteria

Every number and summary line matches the browser; Undo takes back only what the setup added;
bookmarks are exactly as before; Back, leaving a step and resuming work with the keyboard alone.
