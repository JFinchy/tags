Branch: feat/tagged-ui

# Tagged UI-1 & UI-2: Tabs view

Compare each step against `docs/reset/mockups/2026-12-ui-v2.html?bare&release=1` in dark and light themes.

## Checklist

- [ ] **Tab list & virtualization** (compare with *What to try: New: one line per page*, *Tabs: Saved pages*): Open the dialog (`⌥T`) and full page (`⌥E`) with 500+ tabs; scrolling stays smooth and counts match.
- [ ] **Filters, sorting, layouts** (compare with *Tabs: Filters*, *Tabs: Three layouts and sorting*): Switch pills, cycle sorts (`⌥O`), cycle layouts (`⌥V`); reload and confirm dialog and full-page choices persist independently. Confirm *Snoozed* appears only when >0.
- [ ] **Search & prefixes** (compare with *Tabs: Search, with -word to leave out*, *Tabs: > commands*, *Workspaces: @ to jump to one*, *Site: ! developer commands*): Try `-word`, `#tag`, `>`, `@`, `!`, and non-prefix create offers.
- [ ] **Peek with Space** (compare with *Tabs: Peek without opening (space)*): Press `ArrowDown` then `Space` with empty search; confirm note/summary/tags/related appear. Type text in search and press `Space` to confirm it types a space.
- [ ] **Full page** (compare with *Ways in: Full page (⌥E)*, *What to try: New: the full page*): Check left facets (*Show*, *Saved pages too*, *Workspaces*, *Tags* click-twice exclude), window headings, and URL hash reload/Back. Check at 1440, 760, and 480px.
- [ ] **To read & Add links** (compare with *Tabs: To read*, *Tabs: Add links to To read*): Check *Read next*, *Something else*, *Mark as read*, duration buckets (with unknown length separate), *Still want these?* Keep/Let go, and *Add links*.
- [ ] **Selection & bulk bar** (compare with *Tabs: Select, then act on all*): Click to select, `Shift`-click range, `Enter`/double-click to open, test *Tag*, *Group*, *Save and close*, *More* menu, and Undo via History. Confirm >10 tab close asks confirmation.
- [ ] **Tag rack** (compare with *Tags: Number keys*, *What to try: New: tags that land*): Press `⌥1`–`⌥9`, hover to dim non-matching rows, and drag a row onto a tag button.
- [ ] **Snooze & Earlier sessions** (compare with *Tabs: Snoozed*, *Tabs: Earlier sessions*): Snooze with keys `1`–`5` and custom future time; wake/cancel from *Snoozed*. Restore a snapshot tab, window, and >50-tab session (confirm prompt).
- [ ] **UI-2 actions** (compare with *Tabs: Drag to reorder, move windows*, *Tabs: Pin, rename, notes*, *Tabs: Side by side*): Drag/reorder (`⌥↑`/`⌥↓`), pin (`⌥P`), rename/note (`⌥N`), create group/workspace, and open side by side (`⌥B`).
