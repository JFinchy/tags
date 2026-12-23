# Tagged: closing tabs, in-page palette and keyboard fixes

Branch: `fix/tagged-foundations`
Files changed: see `git log 1abc40b..` on the branch

## What to verify

Review fixes for M1. They were checked in headless Chromium only, which cannot press real
shortcuts and draws no real "Leave site?" dialog, badge or toolbar popup.

## Steps

Use a page that asks before closing (any editor with unsaved text, or run
`addEventListener('beforeunload', e => e.preventDefault())` in its console, then click the page).

1. On that page press the "Stash current tab" shortcut. Leave the dialog open for 10 seconds,
   then stash another, ordinary tab.
2. Press Cancel. Restart Chrome's extension (reload it) and check the tab is still open.
3. Stash the same page again, wait 10 seconds, press Leave.
4. Wait a minute after step 1 before answering (the worker may have slept), then press Leave.
5. Turn Shelf on with a short idle time and leave the asking page in the background.
6. Press the stash shortcut on an ordinary page, then on `chrome://settings`, and watch the
   toolbar button (badge and tooltip).
7. Open the in-page palette with the shortcut. Click a result with the mouse on: a normal page,
   a page zoomed with Cmd +, and a dark-themed page (or with a dark mode extension).
8. With the in-page palette open, click the address bar.
9. With the in-page palette open, click blank space in it, then press Esc. Press Tab repeatedly.
10. On a `chrome://` page press "Tag current tab".
11. Tag editor: with tags `api-gateway` and `api`, type `api`, press Enter. Then type `ap`, Enter.


### A second close while the page is asking (do this in headed, stable Chrome)

Type something into the asking page first, and check after each step that it is still there.

12. Press the stash shortcut. With the dialog still open, press it again (and again).
13. Same, but the second time use the palette's "close other tabs" from another tab; then the
    other way round (close other tabs first, then stash).
14. Press Cancel, then stash the page again. Then reload it (answer "Reload"), type again and
    stash once more.
15. Close the tab by hand and press Leave.

### Around a kept tab, and the other round 2 fixes

16. After Cancel on an asking page, leave the tab open: Settings "Reset data" (on a throwaway
    profile) goes ahead, and so does "Merge duplicates" for other pages.
17. With only asking tabs besides the current one, "close other tabs", then close one and press
    Leave: "Undo last bulk close" brings it back.
18. Mark a site private while its tab is asking, then Leave: nothing about it appears in Tagged.
19. Press the "swap panes" shortcut with no split, and "tile halves" with one window.
20. Shelve a group holding the same page twice, then Undo it. Undo a single Shelf entry whose
    window is closed while a private window is in front.
21. Open the in-page palette while the cursor is in the address bar or devtools, and on a slow
    page: it may close and open the toolbar popup instead. Check that this is acceptable.

## Pass criteria

1. The palette or badge answers within about 5 seconds; the other tab stashes.
2. The tab stays; it is not closed or asked again by itself.
3. and 4. The tab closes and appears once in Tagged, with one bookmark.
5. The dialog appears at most once.
6. A check for success, "!" for a refusal, the reason in the tooltip; both clear after a few seconds.
7. Every click acts (no "Click ignored").
8. The palette closes (in the first second or two the toolbar popup may open instead).
9. Esc closes the palette; Tab cycles inside it and never closes it.
10. The toolbar popup opens in tag mode.
11. `api` is added; then a new tag `ap` is created.
12. to 14. The tab never closes and never loses what was typed. The reply says the page is asking
    and to answer it or close the tab yourself. No new dialog is raised by a repeat, not even after
    Cancel or a reload of the same address: Tagged cannot tell them from a dialog still open.
15. The tab closes; if it was stashed, it appears once in Tagged.
16. and 17. Both work as described.
18. No Shelf entry, page or tag for it (the bookmark made before the close stays).
19. The toolbar badge shows "!", with the reason in the tooltip.
20. Both tabs come back; the single entry opens in a normal window.
21. The palette or the popup is usable.
