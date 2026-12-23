# Tagged M4: final review fixes

Branch: `feat/tagged-m4`
Files changed: see `git log` on the branch.

## What to verify

Behaviour that depends on real Chrome: saved text after a merge, private sites, crash restore and private windows.

## Steps

1. With Meaning search on, stash two copies of one page (`http://` and `https://`), summarise one, then merge them in Settings > Archive health. Undo.
2. Stash with Tidy, then mark that site private. Press Undo.
3. With a linked workspace group open, kill Chrome (`killall -9 "Google Chrome"`), start it, and choose "Restore tabs" on the banner.
4. In a private window (Tagged allowed in Incognito), press the palette and tag shortcuts.
5. In Tidy, preview with an accepted group rule and local AI on.

## Pass criteria

1. The kept page has the text and summary; after Undo each page has its own again.
2. Nothing about the private site is listed or restored by Undo.
3. The restored group jumps and offers tags like the original.
4. No popover appears on the private page.
5. Each group says where its name came from.

## Last review: command box, tags, private sites, GitHub

6. With local AI on, type "close duplicate tabs" and then "close the boring github.com tabs" into "Do this…".
7. Merge two copies of a page in Archive health, delete one of its tags, then undo the merge.
8. Preview renaming a site rule's default tag to 101 characters.

Pass: 6. The first offers only normal commands; the second says "Ignored: boring", Enter does not
press "Do it", and closing takes a second button. 7. The deleted tag does not come back. 8. The
preview refuses and names the site rule.
