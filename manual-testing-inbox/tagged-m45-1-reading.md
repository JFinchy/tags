# Tagged M4.5-1 Reading page

Branch: `feat/tagged-m45-1`
Files changed: see `git log 96781f9..feat/tagged-m45-1`

## What to verify

A Reading view for articles to read later (spec §7.18). Automated tests run on a fake browser and
one headless Chromium flow; a person needs to check it on real articles with real page access.

## Steps

1. `pnpm turbo run build --filter=@tag-manager/tagged`, then load the unpacked build in Chrome.
2. On an article, open the Tagged toolbar popup, type `>`, run "Add to Reading". The tab must stay open.
3. On another article run "Add to Reading and close". The tab closes and a bookmark is in
   Other bookmarks, Tagged.
4. Open the full tab, Reading. Check tiles and list, the filters and the three sorts.
5. "Add links": paste a few URLs, one twice, one `ftp://` address. Press Preview, check the counts,
   press Add, then "Undo adding N articles". Then add again, open one of them, and Undo: the
   opened one stays and the message says how many were kept.
6. Click an article title, scroll to its end, come back to the Reading tab. Its status is
   "Reading". Length and "Finished" offer appear only if Tagged has access to that site. A short
   page that fits the window, or one you have not scrolled, offers nothing.
7. Turn on "Add tags automatically when they clearly match", add an article whose title names one
   of your tags, check the tag was added, then Undo. Rename that tag: a suggestion for it shows
   the new name.
8. Mark that article's site private (Sites). It leaves Reading.
9. From a private window, try to add a page. Nothing is added.
10. With the keyboard only: Tab to the list, arrows to move, Enter opens, `f` finished, `u` unread,
    Delete removes.
11. In the palette, select two tabs, press Cmd K, "Add 2 to Reading". In the Shelf view use
    "Read later".
12. Remove an article with "Delete the saved page, its tags and note": the message says what went.
    Focus lands on the next article; Undo brings the page, tags and note back.
13. In dark and in light theme, the selected Tiles/List button and status filter are obvious
    (tick and ring). With a screen reader, each is announced as pressed.
14. Restore a stashed group that had a page you deleted: the message says one is no longer saved.
15. In a split view, the palette says "Add to Reading and close (this pane only)". Run it: that
    pane closes and the other stays.
16. Remove an article with "Delete the saved page...", rename or merge one of its tags, then Undo
    the removal: the page comes back with the new tag.
17. "Add links": paste a few hundred links, and while it adds, press no other key; then Undo. All
    of them leave. Repeat with "Add to Reading and close" on many tabs from the palette: the Reading
    tab offers no Undo until it has finished.
18. Stash with Tidy, reopen the tabs, add one to Reading and give it a tag of your own, then undo the
    Tidy stash: the page stays in Reading with your tag only.
19. Close "Add links" with Escape, and press an Undo button: focus stays visible on the page.

## Pass criteria

No tab closes except in step 3; no saved page loses a tag; Undo returns the list to what it was.
