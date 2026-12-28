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

### Added with `tags-h9st` (steps that were missing)
- [ ] Settings, **Closing idle tabs**, **Save and close now** with two or more tabs due: the message has **Undo**, and it brings all of them back in their places. A group comes back as a group.
- [ ] Do it again, then press ⌘Z instead of **Undo**. Then press **Undo** in the list of closed tabs: no tab opens twice.
- [ ] Add two open tabs to To read and close them. ⌘Z brings the tabs back and takes the articles off the list.
- [ ] Save and close a tab from the command box, and one with its keyboard shortcut. Each is a step in History.
- [ ] Save and close a page whose bookmark is in the Tagged folder already, then undo: the older bookmark is still there.
- [ ] Import a list of links, then undo it from History.
- [ ] Rename a tag, then delete another. Press ⌘Z twice: both come back, with their pages.
- [ ] Open a workspace from the command box, then ⌘Z: only the tabs it opened close.
- [ ] Put tabs of one group into a new group, then ⌘Z: the old group is back with its name and color.
- [ ] Save and close a tab, move its bookmark to a folder of yours, then undo: the tab is back and your bookmark is still there.

## Pass criteria

Each step is undone alone, and every refusal says why.
