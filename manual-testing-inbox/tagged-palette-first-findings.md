# Tagged palette: first test findings

Branch: `fix/tagged-palette-ui`
Files changed: see `git log` on the branch

## What to verify

The actions menu is no longer cut off, the website shows behind the in-page palette, the boxes in
the list can be clicked, the split view actions only show when they can do something, and "Add tags"
is third in the menu. A person is needed for the real toolbar popup (tests cannot drive it), real
websites, and real split views (Chrome 155+).

## Steps

1. Build and load Tagged. Open a light website and a dark one, and on each open the in-page palette
   with its shortcut.
2. The website should be visible, dimmed, around the dialog. There should be no white or black flash
   as it opens. Try it with macOS in Light and in Dark appearance.
3. Type until one result is left, press Cmd+K. The whole menu should show, past the bottom of the
   dialog. Click the last item.
4. Make the browser window very short, open the menu again, and press Down to the end. The menu
   should scroll and the highlighted item should stay visible. Do the same with "Snooze…".
5. Repeat steps 3 and 4 in the toolbar popup.
6. Click the box at the left of a result, in the popover and in the popup. It should tick, not open
   the page, and you should be able to keep typing. Workspaces (`@`) have no box.
7. With the current tab in a split view, press Cmd+K on another result: "Replace the other pane"
   (Option+Enter), and no "Open beside this tab". On the other pane's own result: neither.
8. On the result for the tab you are on: neither.
9. With the current tab in a split view, run `>review PR` or `!` compare (Cmd+Enter): the second page
   opens in another window and the split stays as it was.

10. Open the palette over sites that declare a dark colour scheme (GitHub in dark mode, for one).
    The site should show through, dimmed, never a white sheet.
11. Tick several boxes: no row should move. Double click one box: no other row gets ticked.
12. With several selected, use "Copy N URLs" in the bar and in the Cmd+K menu, and paste.
13. With two windows open, rows say "This window" or "Window 2".
14. In a real split view (Chrome 155+), press Option+Enter on another tab. Check that the message
    names both tabs. Note whether the palette is still open to read it: over a page, Chrome may
    close it as the other pane takes the focus.

## Pass criteria

Every step behaves as written, and no tab is closed by any of them.
