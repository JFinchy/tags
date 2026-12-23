# Tagged: nothing from private windows

Branch: `feat/tagged-m4` (from `feat/tagged-m3-3`, ported to `feat/tagged-m2b-3`)
Files changed: see `git log` on the branch.

## What to verify

The automated tests use a fake browser; only real Chrome has private windows.

## Steps

1. In `chrome://extensions`, turn on "Allow in Incognito" for Tagged.
2. Open a private window with a page whose title you can recognise.
3. From a normal window, search for it in the palette, the popup and the `t` omnibox keyword.
4. In the private window, open the popup and run "Stash tab"; press the stash and tag shortcuts.
5. In the private window, try "Snooze" and "Mark this site private" from the popup.
   In the private window the palette and tag shortcuts must open no popover over the page.
6. In a normal window, check the Shelf, Snoozed, Snapshots and Performance pages.

## Pass criteria

The private page is never listed or suggested. Every save or tag attempt says
"Tagged doesn't save anything from private windows." and no bookmark appears.
