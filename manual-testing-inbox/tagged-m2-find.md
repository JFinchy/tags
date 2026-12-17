# Tagged M2-2a: Find (omnibox keyword, suspend, tag suggestions, retrieval counter)

Branch: `feat/tagged-m2-2` (worktree `../tags-m2-2`)
Files changed: see `git log` on the branch (`apps/tagged/src/domain/omnibox/*`,
`domain/suspend/*`, `domain/retrieval/*`, `domain/settings/sections.ts`, `domain/tags/site.ts`,
`background/omnibox.ts`, `background/open.ts`, `ui/SettingsView.tsx`, `ui/tag-editor.tsx`)

## What to verify

Automated tests drive the omnibox handlers directly (Playwright cannot type into the address bar),
discard a tab in headless Chromium and check every rule in a fake. Only a person can confirm that
the real address bar shows the dropdown, that Enter does what the dropdown row says, that a real
suspended tab keeps its place and idle clock, and that the suggestion chips feel right.

## Setup

1. `pnpm --filter @tag-manager/tagged build`, load `apps/tagged/.output/chrome-mv3` at
   `chrome://extensions` (Developer mode > Load unpacked), in a profile with some bookmarked and
   tagged pages. Open five or six ordinary http(s) tabs, one of them on a site you have tagged pages for.

## Steps

1. **Omnibox.** Focus the address bar, type `t`, press Space. A hint row reads "Search open tabs and
   saved pages for ...". Type a word from an open tab's title: that tab is the first row, labelled
   "Open tab", then saved pages labelled "Saved", at most 8 rows. Press Down to the tab row and Enter:
   you jump to it, no duplicate opens. Repeat with a saved page that is NOT open and Enter: it opens
   in a new tab (from the new-tab page it reuses that tab). Alt+Enter opens in a new foreground tab,
   and Alt+Shift+Enter in a background tab. The page you were on never gets navigated away.
2. **No result.** Type `t ` then gibberish like `qqzzxx` and Enter: Tagged opens at
   `#search?q=qqzzxx` with the text already in the search box.
3. **Odd titles.** Open a page whose title has `<` `&` quotes (a local file served over http with
   `<title>&lt;b&gt; & "x"</title>` works). Its dropdown row shows the characters literally and does
   not break.
4. **Suspend from Cmd+K.** Open Tagged (toolbar popup or full tab), select an open tab, press
   Cmd/Ctrl+K and choose **Suspend**. The tab greys out in the tab strip, the row shows the
   suspended glyph, a toast reads "Suspended 1 tab". `is:suspended` lists it. Click it: it reloads.
   The tab you are looking at is never suspended (toast says "skipped 1 (1 the active tab)").
5. **Bulk and commands.** Shift-select three open tabs and click **Suspend** in the bar. Type
   `>suspend`: run **Suspend this tab** (you land on your previous tab, the old one is suspended)
   and **Suspend other tabs in window** (pinned and audible tabs stay awake).
6. **Tag suggestions.** On an open page whose site has tagged pages, open Add tags (Cmd/Ctrl+E).
   With the box empty, up to 5 "Suggested" chips appear (same site first); one click adds the tag.
   Start typing: the chips disappear. In **Settings** (`tagged.html#settings`) turn off "Suggest
   tags from the same site": no chips appear any more.
7. **Retrieval counter.** In Settings > Search read "N this week". Reopen a saved page that is not
   open from search or the omnibox: N goes up by one (reopening the same page within 10 minutes does
   not count again). Jumping to an already-open tab or Shelf Undo do not count. Turn the counter off,
   reopen another saved page: no change, counts are kept. Click **Clear**: it asks "Clear? Click again to confirm"; click it a second time
   (within a few seconds, or it disarms) and the counts go to zero.

## Pass criteria

Every step behaves as described, nothing navigates away from a page you were using, and no step
produces a console error on the service worker (`chrome://extensions` > Inspect views).
