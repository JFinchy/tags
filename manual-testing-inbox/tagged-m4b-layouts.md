# Tagged M4b-2 Split view and window tiling

Branch: `feat/tagged-m4b-2`
Files changed: see `git log` on the branch (mostly `apps/tagged/src/domain/layouts/`).

## What to verify

The test browser is Chromium 143, which has no `tabs.createSplit`, `tabs.unsplit` or
`tabs.create({ splitWithTabId })` (Chrome 155+). Every split behaviour has only been run against
the in-memory fake, so it needs a person with Chrome 155 or later. Tiling across real monitors and
full-screen windows needs a person too.

## Steps (Chrome 155 or later)

1. Load `apps/tagged/.output/chrome-mv3`. Chrome must not show a new permission warning for
   `system.display`.
2. Open two pages. In the Tagged popup, search for the other one and press Alt+Enter.
3. With a third page, press Cmd/Ctrl+K on its row and choose "Replace the other pane".
4. Run the command "Swap panes". Note how much it flickers.
5. Drag one pane out, move it, and close one pane by hand. Nothing else may close.
6. Stash one pane (Alt+Shift+S). Both panes should stash. Open one again: the split returns.
7. Do the same with a tab group stash, a snapshot restore, a workspace switch and Snooze.
8. Leave a split on screen and run "Suspend other tabs": neither pane is discarded.
9. Settings, Sites: add a rule with "Open beside this tab", then click a link to that site.
10. Try Alt+Enter from a pinned tab, a shared group and an Incognito window: refused with a reason.

11. Add the "open beside" rule, then Cmd-click a matching link: it splits beside the page, and the
    tab you are on and the window focus do not change. This relies on `createSplit` not activating
    anything, which the fake assumes and the docs do not say.
12. Set one pane's site to "never shelve" and run "Shelve now" on the other: both stay, with a reason.

## Steps (any Chrome, ideally two monitors with one left of or above the primary)

1. Run "Tile windows in halves", then quarters and main + side, on each monitor.
2. Repeat with one window full screen and one minimised. "Undo window layout" restores them.
3. Make windows with pinned tabs and a tab group, run "Merge all windows", then Undo.
4. In Chrome 143 (no split view), "Open beside this tab" puts two windows side by side.
5. Merge windows, then put one merged tab in a shared group, pin another and drag a third away.
   Undo leaves those three where they are and says how many stayed.
6. Merge again, drag one merged tab to another place in the same window, then Undo. It stays; the
   rest go back. (Swapping two neighbours leaves both.)
7. Give one site both "Open beside this tab" and Open in a tab group. A clicked link splits (Chrome
   155+) and is not grouped; a typed address, or any link on an older Chrome, joins the group.

## Pass criteria

No tab is ever closed or lost, no half-made split is left behind, pinned tabs and groups stay as
they were, and Undo restores window sizes and positions.
