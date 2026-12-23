# Tagged M4-3b: lineage, other devices, archive health, learned rules, crash banner

Branch: `feat/tagged-m4-3b`
Files changed: see `git log` on the branch (`apps/tagged/src/domain/context/`)

## What to verify

The parts that need a real Chrome profile: an actual crash, a real second device, the permission
prompts and hand dragging in the tab strip. The automated tests use a fake browser.

Build with `pnpm turbo run build --filter=@tag-manager/tagged` and load
`apps/tagged/.output/chrome-mv3` unpacked.

## Steps

1. Crash banner: set Chrome to "Continue where you left off". Open 6 web tabs, open Tagged >
   Snapshots > "Snapshot now". Quit Chrome normally and reopen it, wait 2 minutes: no banner.
2. Close the 6 tabs yourself, quit, reopen, wait 2 minutes: no banner.
3. Open the 6 tabs again, snapshot, then kill Chrome (`kill -9` its main process) and reopen
   without pressing Chrome's own "Restore". After 2 minutes open the popup.
4. Press "Restore tabs", then check no page is open twice.
5. With "Open the New Tab page" set instead, quit and reopen: no banner.
6. At `chrome://extensions` press reload on Tagged: no banner.
7. From a page, cmd-click two links, then cmd-click one inside a child. In the palette, search a
   child: it says "opened from". Run "> Stash this tab and the tabs it opened"; repeat with
   "> Group this tab with the tabs it opened".
8. Settings > Tabs from other devices: turn on, accept the prompt, type `>` and part of the title
   of a tab open on your phone, open it. Turn it off: the rows disappear.
9. Make groups "Inbox" and "Reading". Drag two pages of one site, one at a time, from Inbox to
   Reading. Tagged offers a rule; press "No", drag a third: no new offer.
10. Link a group to a workspace and drag a tab into it: Tagged offers the tag. Nothing is tagged
    until you press it.
11. Save the same page as `http://` and `https://`, then Settings > Archive health > Merge, check
    tags, note and bookmarks, then "Undo last merge".
12. "Allow access to all sites" > "Check links" with one saved page that 404s. Only it is listed,
    and nothing is deleted.

## Pass criteria

No banner after a normal quit or reload, one after the kill with no duplicate tabs; every offer
waits for a yes; merge and Undo lose nothing.

## Review round 1 changes

- Settings > Archive health > Check links: Cancel shows while it runs and stops it. A saved sign-out or token link is listed under "not checked".
- Ctrl-click a link in a tab of a linked workspace group: no tag offer. Drag an ungrouped tab into that group: an offer.
- Palette "Group this tab with the tabs it opened", then Undo: the old order comes back with no new group.
- Crash banner (kill Chrome with many tabs): it names the snapshot time and how many tabs it holds.
