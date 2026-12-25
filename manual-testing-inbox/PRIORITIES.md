# Manual testing priorities

## Critical

- [ ] Tagged UI-0 History log and undo: 7-day log, write-ahead entries, idempotent retry, place permissions, tags adapter - see `tagged-ui0-history.md`
- [ ] Tagged UI-0 extension parity loop: test-only parity host excluded from prod build, catches planted 2px/copy mistakes - see `tagged-ui0-test-loop.md`
- [ ] Tagged UI-0 action table: single source for keys, menus, commands, and shortcuts screen - see `tagged-ui0-action-table.md`
- [ ] Tagged UI-0 opening times and opener page: respects "Count pages I find again", skips private sites/windows, clears on reset/purge - see `tagged-ui0-openings.md`
- [ ] Tagged UI-0 which place may do what: message permissions for dialog, popup and full page, private sites hidden in dialog, full-page spot links - see `tagged-ui0-which-place.md`
- [ ] Tagged UI-0 saved fields: database upgrade on a real profile, export and import with the new fields, three developer addresses - see `tagged-ui0-saved-fields.md`
- [ ] Suspending never costs a call or typed text (low power on) - see `tagged-mem-safe-suspend.md`
- [ ] Tagged foundations fixes: pages asking before they close, in-page palette clicks and focus, shortcut feedback - see `tagged-foundations-fixes.md`
- [ ] Tagged: nothing listed or saved from private windows - see `tagged-private-windows.md`
- [ ] Tagged M2b-1 Per-site rules, private sites, duplicate tabs and keep-loaded memory - see `tagged-m2b-sites.md`
- [ ] Tagged M2-3 Snapshots and bulk tab actions: snapshot, restart, restore, close-right Undo, sort - see `tagged-m2-snapshots.md`
- [ ] Tagged M2-2b Data: adopt bookmarks, export/reset/import, #tags in titles, folder repair - see `tagged-m2-data.md`
- [ ] Tagged M2 Shelf: auto-archive, undo, warning and onboarding - see `tagged-m2-shelf.md`
- [ ] No Twins 0.2.0 after the M0a lint and format pass - see `no-twins-m0a-lint-pass.md`

## Important

- [ ] Tagged UI-0 `ui.next` switch: placeholder in the dialog, popup and full page, Esc, the way back - see `tagged-ui0-new-interface-switch.md`
- [ ] Tagged setup over your own tabs and bookmarks: counts, folder names to tags and Undo, tab groups, shortcut, resume - see `tagged-onboarding.md`
- [ ] Tagged palette first findings: menu not cut off, website behind the dialog, clickable boxes, split actions, Add tags higher - see `tagged-palette-first-findings.md`
- [ ] Tagged Keep loaded sites skipped by group suspends, and real site icons in Reading - see `tagged-keep-loaded-icons.md`
- [ ] Tagged M5-1 Importers: real OneTab, Toby, Session Buddy and Tabox exports, Stop, re-import, Undo - see `tagged-m5-1-importers.md`
- [ ] Tagged M4.5-1 Reading page: add, read, filter, auto-tags, remove and Undo - see `tagged-m45-1-reading.md`
- [ ] Tagged review fixes: long private addresses, snooze wake windows and duplicates, low power mutes across reload and restart, dev actions in shared groups - see `tagged-private-snooze-low-power.md`
- [ ] Tagged M4 final fixes, tabs and low power: splits when shelving and de-duplicating, merge Undo after suspend, mutes across a reload, lost access - see `tagged-m4-final-fixes-b.md`
- [ ] Tagged M4-4 Nested tags: rename, merge, delete and Undo of a subtree, search, workspaces, titles - see `tagged-m4-4-nested-tags.md`
- [ ] Tagged M4b-1 Connected GitHub (read-only): live PR state, shelve merged, review queue - see `tagged-m4b-connected-github.md`
- [ ] Tagged M4-5 Type what you want done: preview, confirm, refusals - see `tagged-m4-5-type-what-you-want.md`
- [ ] Tagged M4b-2 Split view (needs Chrome 155+), window tiling and merge - see `tagged-m4b-layouts.md`
- [ ] Tagged M4 final fixes: merge keeps saved text, private purge of Undo records, crash relink, private-window shortcuts, Tidy name sources, command-box ignored words, tag changes across a merge Undo - see `tagged-m4-final-fixes.md`
- [ ] Tagged M4 last fixes: "only close X" in the command box, "Suspend these" with a new site rule, video after switching back - see `tagged-m4-last-fixes.md`
- [ ] Tagged M3-3 Work-item chips, threads, >open, !pr, >copy, >review PR, and profiles on https hosts - see `tagged-m3-surface.md` and steps 13-16 of `tagged-m3-dev.md`
- [ ] Tagged M4-3a Local AI, Tidy my tabs, tag suggestions and summaries - see `tagged-m4-local-ai.md`
- [ ] Tagged M4-3b Lineage, other devices, archive health, learned rules, crash banner - see `tagged-m4-context-safety.md`
- [ ] Tagged M4-2 Meaning search, and the offscreen battery report fix - see `tagged-m4-meaning-search.md`
- [ ] Tagged workspaces (M4-1) - see `tagged-workspaces.md`
- [ ] Tagged M3-2 Developer integrations Tier 0: auto-tags, one-PR-one-page, Developer settings - see `tagged-m3-dev-integrations.md`
- [ ] Tagged M3-1 Environments, query presets, #dev, auth profiles and compare - see `tagged-m3-dev.md`
- [ ] Tagged M2b-3 Memory and tab load, low power mode and the Performance panel - see `tagged-m2b-performance.md` (step 8, battery low power, can now be tested)
- [ ] Tagged M2b-2 Tab groups (group by tag/site, Shelf as one unit, suspend collapsed) and Snooze - see `tagged-m2b-groups.md`
- [ ] Tagged scaffold and stash with close journal - see `tagged-scaffold-stash.md`
- [ ] Tagged M1b palette, popup and popover - see `tagged-m1b-palette-popover.md`
- [ ] Tagged M1c commands, tab groups, previous-tab and Copy as Markdown - see `tagged-m1c-commands-groups.md`
- [ ] Tagged M2-2a Find: omnibox, suspend, tag suggestions, retrieval counter - see `tagged-m2-find.md`
- [ ] No Twins port-aware matching and canonical rule hosts - see `no-twins-port-aware-matching.md`
- [ ] Tagged M4 merged behaviour: private windows, learned rules in Tidy, shared localhost access - see `tagged-m4-merge.md`
- [ ] Tagged Open in, Home URL, lighter pages, paused extensions, clear site data - see `tagged-m4b-calm.md`

## Minor

- [ ] Tagged UI-0 prototype as the test reference: what `?release=1` hides - see `tagged-ui0-prototype-reference.md`

## Backlog (passed)
