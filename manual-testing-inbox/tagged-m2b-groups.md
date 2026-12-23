# Tagged M2b-2 Tab groups, collapsed-group suspend and Snooze

Branch: `feat/tagged-m2b-2` (worktree `tags-m2b-2`), stacked on `feat/tagged-m2b-1`
Files changed: see `git log feat/tagged-m2b-1..feat/tagged-m2b-2`; main areas `apps/tagged/src/domain/groups/`, `apps/tagged/src/domain/shelf/group-shelf.ts`, `apps/tagged/src/domain/snooze/`, `apps/tagged/src/ui/SnoozedView.tsx`, `apps/tagged/src/ui/GroupsCard.tsx`

## What to verify

Group tabs by tag or site, Shelf closing a whole idle tab group as one unit, suspending collapsed groups, and Snooze. The automated tests use a fake browser plus a real Chromium run of the e2e build with a moved clock. Only a human can check the optional notifications permission (it needs a real click), the notification itself and clicking it, a real browser restart (collapse times and Snooze waking after the browser was closed), a group really shared with another person, and how the new panels feel.

## Steps

1. Load the production build (`pnpm --filter @tag-manager/tagged build`, load `.output/chrome-mv3`).
2. **Group by tag**: tag three ungrouped open pages `#proj` (palette, Cmd+K, Add tags). Press the Tagged shortcut, type `>group`, run "Group tabs by tag". One group named `proj`, in the tag's colour, appears; a tab already in a group, a pinned tab and untagged tabs are untouched. Press Undo in the toast: the tabs are ungrouped and back at their old positions.
3. **Group by site**: with three ungrouped tabs on one site and one on another, run "Group tabs by site": the three become one group titled with the site (or its Site rule name), the lone tab stays ungrouped (a new group needs two tabs). Run it again: nothing changes.
4. **Shared groups** (needs a profile with a group shared by another person): none of Group by tag/site, Sort tabs by site, Close other tabs/to the right/from site, Move tabs from site to a new window, Stash window, Snooze, Shelf now or the suspend below ever moves, regroups, closes or changes its tabs. Sort leaves the shared group where it is and sorts the tabs on each side of it separately.
5. **Shelf a group as one unit**: Shelf > Tab groups should read "Shelve a group as one unit" (default). Turn Shelf on. Make a group of three tabs and leave it alone; in Shelf > Upcoming it is one row ("Group “name” · 3 tabs"). When Shelf runs (or "Shelf now" after the idle time, or move the clock in a test profile) all three close together and Recently shelved shows one row. In Other bookmarks > Tagged > Shelf there is a subfolder "<group name> <date>" holding the three bookmarks. Press Undo: the three tabs come back in a group with the same title and colour, in the same window (or the last focused one), and the bookmarks and the empty subfolder are gone.
6. Keep rule: a group with one pinned-looking exempt member (playing audio, the tab you are on, or a recently used tab) is not shelved at all, even though the others are idle. Tag one page in the group: the whole group waits the tagged time. A site rule "never shelve" on one member keeps the group. Switch Tab groups to "Shelve each tab on its own": idle grouped tabs go one at a time with no subfolder; "Never shelve grouped tabs" keeps them all.
7. **Suspend collapsed groups**: Settings > Tab groups and Snooze > "Suspend a tab group once it has been collapsed" > After 10 minutes. Collapse a group (click its chip). After 10 minutes `chrome://discards` shows its tabs discarded; expand it before then and nothing happens. Quit and restart the browser while a group is collapsed: the countdown starts again from the restart. A tab on a "keep loaded" site in that group stays loaded.
8. **Snooze**: open a page, Cmd+K > Snooze… > "Later today" (or `>snooze` > "Snooze this tab…"). The tab closes; Other bookmarks > Tagged has its bookmark; Tagged > Snoozed lists it with the wake time, Wake now and Cancel. Try Custom with a time two minutes ahead: at that time the page reopens in the background (not active, not loaded until you click it). Wake now brings one back immediately. Cancel keeps the bookmark and the page never wakes.
9. Snooze a group (`>snooze` > "Snooze group…"): when it wakes the group is recreated with its title and colour. A page you opened yourself again before it woke is not opened twice.
10. Quit the browser with a snooze due in a few minutes, wait past it, start the browser: the tab comes back at startup.
11. **Notifications**: Settings > Tab groups and Snooze > switch on "Tell me when a snoozed tab comes back": the browser asks for the Notifications permission. Allow it. Snooze a tab for two minutes: when it wakes you get one notification ("1 tab is back"); clicking it focuses the window the tab came back to. Switch the toggle off: the permission is gone (chrome://extensions > Tagged > details). With the permission off, a woken tab reopens quietly and the palette shows "N tabs back from snooze" once the next time it opens, then not again.
12. Snoozing a tab on a private site, or in a group shared with another person, is refused with a message and the tab stays open.
13. Palette: `is:snoozed` lists the saved pages that are asleep; once they wake they no longer match.

## Pass criteria

Every numbered step behaves as described, no tab is lost (every Snooze and Shelf close leaves a verified bookmark first), nothing in a shared group is ever touched, and a snoozed tab wakes exactly once.
