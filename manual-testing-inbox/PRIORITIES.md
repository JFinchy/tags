# Manual testing priorities

## Critical

- [ ] Tagged review notes, version 2: this page first, Open now and Saved, workspace only, red Close, small window, old pages and old bookmarks (deletes real bookmarks when asked; Undo) - see `tagged-review-notes-dec28.md`
- [ ] Tagged UI-7 Presenting: nothing private shows while you present; and the key for tagging the page you are on - see `tagged-ui7-presenting.md`
- [ ] Tagged UI-7 What I did today: the list is what you used, without mail or private sites, and pastes well - see `tagged-ui7-today.md`
- [ ] Tagged UI-7 End of day and the next morning: closes real tabs and gives all of them back, also after a restart - see `tagged-ui7-end-of-day.md`
- [ ] Tagged UI-8 Stored data: see, change and clear what a site has stored; cookies stay on Clear all - see `tagged-ui8-stored-data.md`
- [ ] Tagged UI-6 the new interface by default: update your own profile, key, going back and forth - see `tagged-ui6-turn-on.md`
- [ ] Tagged UI-1 & UI-2 Tabs view: tab list, filters, layouts, search/commands, Peek, full page, To read, bulk actions, tag rack, Snooze/sessions, drag reorder, group/workspace, pin/rename/note, side by side (compare with Tabs screens) - see `tagged-ui1-tabs.md`
- [ ] Tagged UI-3 Tags & Workspaces: nested tags, drag-drop, rename/merge/delete preview, emoji picker, suggested tags, inline workspace rules, safe switch with warning & mood bar, `@` and `⌥⇧1–9` (compare with Tags & Workspaces screens) - see `tagged-ui3-tags-workspaces.md`
- [ ] Tagged UI-5 back up, import, reset and check saved pages (use a test profile; compare with Settings: Back up, import and reset) - see `tagged-ui5-data.md`
- [ ] Tagged UI-0 History adapters & migration: 18 History kinds, place refusal matrix, cross-interface Undo idempotency, 7-day bulk close surviving restart, transactional legacy migration (compare with App map → History) - see `tagged-ui0-history-adapters.md`
- [ ] Tagged UI-0 worker tab list, visibility filter and live signal: enriched `tabs.list`, Presenting/private/incognito filter audit, coalesced `tagged:changed` signal (compare with App map → Tabs & Presenting) - see `tagged-ui0-tabs-list.md`
- [ ] Tagged UI-0 motion: prototype curves/durations, interruptible FLIP, zero animation while typing/arrowing, reduced motion - see `tagged-ui0-motion.md`
- [ ] Tagged UI-0 shared parts: Tag (3 sizes), PageRow (3 layouts, RTL/emoji/badges), Button/Switch/Checkbox/Select/Field/Menu/MessageBar, keyboard-only focus ring - see `tagged-ui0-shared-parts.md`
- [ ] Tagged UI-0 four-tab frame: Tabs/Tags/Workspaces/Site, focus/click guards, Shortcuts, full-page gate, reload message, 1440/760/480 (compare with Ways in: Dialog over a page & Settings in the palette) - see `tagged-ui0-frame.md`
- [ ] Tagged UI-0 colors, 14 themes, font and icons: lazy theme CSS, bundled Instrument Sans, Lucide icons, live OS dark/light follow (compare with What to try: New: light) - see `tagged-ui0-themes-font-icons.md`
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

- [ ] Tagged UI-8 Steps for a push to production: write, start, follow and finish, with a restart in between - see `tagged-ui8-steps.md`
- [ ] Tagged UI-8 Everything about this page: what goes with a pull request, with GitHub and without - see `tagged-ui8-about.md`
- [ ] Tagged release 2, search by when: yesterday, last week, tuesday, in the dialog, full page and address bar - see `tagged-r2-search-when.md`
- [ ] Tagged release 2, paste a pile of links: save, open, workspace, copy, one Undo - see `tagged-r2-pile.md`
- [ ] Tagged release 2, snooze until something happens: a merge, a workspace, a website, and the 2-week limit - see `tagged-r2-snooze-until.md`
- [ ] Tagged UI-9 Why is this open: the trail of a page, opening times, close what it led to (compare with Tabs: Why is this open?) - see `tagged-ui9-why-open.md`
- [ ] Tagged UI-10 Save a quote: select text, open Tagged, save, find and jump to it (compare with What to try: Save a quote) - see `tagged-ui10-quotes.md`
- [ ] Tagged UI-11 You saved this before: a dot on the button and one line (compare with What to try: You have been here before) - see `tagged-ui11-saved-before.md`
- [ ] Tagged UI-7 Pick up where you left off: the page you left, your note and what changed - see `tagged-ui7-pick-up.md`
- [ ] Tagged UI-6 accessibility: VoiceOver, keyboard, 200% zoom and contrast themes in History, Settings, Site, Ask and News (compare with Settings: All settings) - see `tagged-ui6-accessibility.md`
- [ ] Closing a page that asks "Leave site?", after a reload - see `tagged-close-notes-after-reload.md`
- [ ] Tagged UI-1 History screen (compare with Tabs: History, undo any step) - see `tagged-ui1-history.md`
- [ ] Tagged UI-6 looks: finished screens against the prototype, allowed differences to approve - see `tagged-ui6-looks.md`
- [ ] Tagged UI-5 Settings and tidy tabs (compare with Settings: All settings) - see `tagged-ui5-settings.md`
- [ ] UI-4: Site rules and pages - see `tagged-ui4-site-rules.md`
- [ ] UI-4: Paths, addresses and compare - see `tagged-ui4-paths.md`
- [ ] UI-4: Test users - see `tagged-ui4-test-users.md`
- [ ] UI-5: First-time setup - see `tagged-ui5-setup.md`
- [ ] Tagged UI-5 AI, search, what’s worth keeping, learned habits (compare with Settings: AI) - see `tagged-ui5-ai-search-keep.md`
- [ ] Tagged UI-5 GitHub settings (compare with Settings: GitHub) - see `tagged-ui5-github.md`
- [ ] Tagged UI-1 tag suggestions (compare with What to try: New: tag suggestions) - see `tagged-ui1-tag-suggestions.md`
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
- [ ] Settings that ask Chrome for access, from the toolbar popup - see `popup-permission-question.md`
- [ ] Tagged UI-5 say what you want done (compare with What to try: Say what you want done) - see `tagged-ui5-ask.md`
- [ ] Tagged UI-5 one line for news (compare with What to try: One quiet line for news) - see `tagged-ui5-news.md`
- [ ] Tagged UI-5 address bar (compare with What to try: Search from the address bar) - see `tagged-ui5-address-bar.md`

## Minor

- [ ] Tagged UI-8 A project sorted by kind: a workspace under pull requests, issues, decisions and more - see `tagged-ui8-project-by-kind.md`
- [ ] Tagged UI-12 Your week and key tips: the Monday line, the screen, a key after three clicks (compare with What to try: Your week) - see `tagged-ui12-your-week.md`
- [ ] Tagged UI-5 theme picker and workspace tint (compare with Settings: Color themes) - see `tagged-ui5-colors.md`
- [ ] Tagged UI-0 prototype as the test reference: what `?release=1` hides - see `tagged-ui0-prototype-reference.md`
- [ ] Memory experiment: one command, about an hour on a quiet computer - see `memory-experiment.md`

## Backlog (passed)
