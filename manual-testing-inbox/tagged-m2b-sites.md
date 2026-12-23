# Tagged M2b-1 Per-site rules, private sites and duplicate tabs

Branch: `feat/tagged-m2b-1` (worktree `tags-m2b-1`)
Files changed: see `git log main..feat/tagged-m2b-1`; main areas `apps/tagged/src/domain/sites/`, `apps/tagged/src/domain/duplicates/`, `packages/url/src/find-duplicate.ts`, `apps/tagged/src/ui/SitesView.tsx`, `apps/tagged/src/ui/DuplicatesCard.tsx`

## What to verify

Site rules (tags, Shelf speed, duplicate handling, memory, private) sync through Chrome Sync and apply field by field. Private sites are a privacy guarantee: Tagged must never save, search, snapshot, stash, shelve, count or bulk-close them. Duplicate handling defaults to flag-only. The automated tests use a fake browser and a local server; only a human can check real Chrome Sync, `chrome://discards`, a real second extension (No Twins), and how the pages feel.

## Steps

1. Load the production build (`pnpm --filter @tag-manager/tagged build`, load `.output/chrome-mv3`) in a profile signed in to Chrome Sync.
2. Open the Tagged tab, go to **Sites**, click **Add rule**. Type `github.com`: the editor says "Matches N open tabs". Set Shelf to "Tidy fast", tags `work`, Save. Try the pattern `http://` and a `*` pattern like `*.example.com/docs/*`: the invalid one cannot be saved.
3. In **Which rule applies?** paste `https://github.com/acme/app`: each field names the rule it came from (or "your global setting"). Add a second rule `github.com/acme` with Shelf "Never tidy": the same address now says Shelf: never (rule github.com/acme) and tags still come from the first rule.
4. Open `chrome://sync-internals` or a second signed-in profile: the rules appear there (they are `site:<id>` items). In a second profile, edit one rule: the first profile's Sites page shows the change after a reload.
5. Stash a github.com tab: the Add tags editor pre-fills `#work` as a removable chip; the stashed page carries it.
6. **Private**: open a tab on a site, then on any page use the palette (`>`) command "Mark {site} private". Then: (a) open 3 tabs including one on that site and run "Stash this window": the toast says "Stashed 2 · left 1 private tab open" and the private tab stays; (b) search for the site in the palette and with the omnibox `t`: not listed; (c) run "Snapshot now" and open the Snapshots page: the private URL is absent; (d) "Close other tabs" skips it and the toast counts it as private; (e) a page you saved from that site earlier is hidden from search, and comes back if you delete the rule.
7. **Duplicates, flag** (default): open the same page twice (different windows). Search `is:dup`: both tabs show a "dup" badge; nothing closed. Close one: the other loses the badge.
8. **Jump**: Settings > Duplicates > "Jump to the tab that is already open". Open a page that is already open, in the foreground: the new tab closes and the old one comes to front. Open it in the background (middle-click a link): it is only flagged, not closed. A pinned or playing tab is never closed.
9. **Close the older one**: with that setting, open a page already open in another window: the older one closes, a snapshot "before bulk close" exists on the Snapshots page, and the older tab can be restored from it. A pinned, playing or active older tab is left alone.
10. Restore a snapshot window (Snapshots > Restore window) while the Duplicates action is "Jump" or "Close the older one": nothing is closed by the restore.
11. **Keep loaded**: add a rule `example.com` with Memory "Keep loaded", open an example.com tab, open `chrome://discards`: that tab's "Auto Discardable" is off. Delete the rule: it turns on again. A tab you set to non-discardable yourself in `chrome://discards` is not changed back.
12. **No Twins**: install the No Twins extension with its duplicate handling on. Open Tagged Settings: the Duplicates card says "Handled by No Twins" and duplicates are no longer flagged or closed by Tagged. Turn No Twins' handling off (or remove it) and reopen Settings: Tagged handles duplicates again.
13. First-run card (open `tagged.html#welcome`): the box "When I open a page that's already open, jump to it." is unticked; ticking it and pressing Not now sets Duplicates to Jump.
14. Settings > Data > Export, then Import into a fresh profile with "Import settings" ticked: the rules and descriptions come back. Without that tick only private rules come back.
15. **Private data never reaches storage.local**: mark a site private, then in the Tagged service worker console (`chrome://extensions` > Tagged > service worker) run `chrome.storage.local.get(null).then(v => console.log(JSON.stringify(v).includes('<that host>')))`. It prints `false` (the site rule itself holds only the pattern, not a URL; use a host that is not the pattern, e.g. mark `news.example` and visit `news.example/inbox`). Do this after switching between tabs on the private site, and after "Shelf now".
16. **Export hides private pages**: stash or tag a page, then mark its site private. Settings > Data > Export: open the JSON, the page and its stashed-group entry are absent and the private rule is present. Remove the rule: the page is back in search and in the next export.
17. **Wildcards and trailing dots**: add a private rule `*.example.org`; visit `https://a.example.org./` (note the trailing dot): the page is treated as private. A rule with more than 8 `*` or over 512 characters says why it cannot be saved. A rule like `a*a*a*a*a*a*a*b.com` saves and never slows the browser.
18. **Startup**: with "Jump" selected and a page open twice from your last session ("Continue where you left off"), restart Chrome: both tabs are still there for the first ~10 seconds (they are flagged), nothing is closed by session restore.
19. **Hash-routed apps**: with "Jump", open `https://example.com/app#/a` then `https://example.com/app#/b` (any single-page app with `#/` routes): the second is not closed. Plain `#section` fragments are still treated as the same page.
20. **Mark private conflict**: add a rule `example.com/open` with Private turned OFF explicitly (use the Sites editor), then "Mark example.com private" on `example.com/open/x`: the toast says the page is still NOT private because of that rule.
21. **Keep loaded survives a reload**: with a keep-loaded rule active (step 11), reload the extension in `chrome://extensions`, then delete the rule: the tab's "Auto Discardable" turns on again.

## Pass criteria

Every numbered step behaves as described, nothing is ever closed unless a rule or setting asks for it, and a private site never shows up in search, snapshots or stash.
