# Tagged M4-4 Nested tags

Branch: `feat/tagged-m4-4`
Files changed: see `git log` on the branch

## What to verify

A tag with slashes (`work/client-a`) sits under `work`. The automated tests use a fake browser and
one short e2e; a person needs to check the Tags view, a rename on a real profile with `#tags` in
titles and Chrome Sync on, and that nothing is lost.

## Steps

1. Before loading this build, have at least one tag with a slash (for example `ci/cd`). After
   loading it, open Tagged: a one-time note mentions such tags. Press "Got it"; reload: it is gone.
2. Tag three pages `work / client-a`, `work/client-b` and `workshop`.
3. Open the Tags tab. `client-a` and `client-b` are indented under `work` (2 pages); `workshop` is
   separate. Collapse and expand `work`.
4. In Find, type `#work ` (both client pages, not workshop). Type `=#work ` (only pages tagged
   exactly `work`). Type `#cli`: the client pages show. A result chip reads `#client-a` and shows
   `#work/client-a` on hover.
5. Make a workspace including `work` and excluding `work/client-b`: the preview shows
   "bumped because #work/client-b".
6. Add a site rule with default tag `work/client-a`. Turn on Settings -> "Show tags in bookmark
   titles".
7. In Tags, Rename `work` to `job` (Preview, then Rename). Check the pages, the workspace, the site
   rule and the bookmark titles all say `job/...`, with no leftover `#work/...` in a title.
8. Press Undo: everything says `work` again.
9. Rename `work` to a tag that already exists: the preview says it merges; no page loses a tag.
10. Delete `work` with "Only this tag" (children stay), Undo, then "everything under it", Undo.
    With a workspace that excludes `work`, the delete preview names it; after deleting, the
    exclude is gone from it, and Undo puts it back.
11. Make a new tag `work/new` and set a colour on `work`: the new child shows it. A tag that
    existed before this build keeps the colour it shows today, as does one made by stashing a
    Chrome group. Run "Group tabs by tag": one group for the subtree.
12. Mark a site private and check its pages are not counted in the Tags view.
13. In Tags, open Rename: the cursor is in the name field, Escape closes it, and Preview is off
    until the name changes. Type in "Filter tags": only matches and their parents show.

## Pass criteria

No page ever loses a tag except by Delete, Undo restores it, `workshop` is never touched by
anything done to `work`, and no `ci/cd`-style tag is renamed or split.
