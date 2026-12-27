# UI-1: History (`tags-v9tj`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/history/**`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Tabs: History, undo any step (⌥H)**, **What to try: History**.

## Checks
- [ ] Close a tab, tag a page and move a tab. Press ⌥H: the three steps are under **Today**, newest first.
- [ ] Press **Undo** on the middle one. Only that one is undone, and its button says **Do again**.
- [ ] Press ⌘Z, then ⌘⇧Z: the latest step goes back and forth, with a message each time. In a field with text, ⌘Z undoes the typing.
- [ ] Undo a tag you have since changed by hand: the message says what was left alone.
- [ ] Open History in two windows and undo the same step in both: nothing happens twice.
- [ ] **Clear History** needs two presses; clicking elsewhere after the first takes it back.

## Pass criteria

Each step is undone alone, and every refusal says why.
