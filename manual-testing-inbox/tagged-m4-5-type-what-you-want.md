# Tagged M4-5 "Type what you want done"

Branch: `feat/tagged-m4-5`
Files changed: see `git log` on the branch (`src/domain/request/`, `messages.request.ts`, `RequestPanel.tsx`).

## What to verify

The palette can turn a typed request into an existing command, shows what will change and waits for
a click. A person needs to judge whether real requests are understood, with and without a local
model, and whether the preview reads clearly in the popover and popup.

## Steps

1. With Local AI off, open several tabs from two sites and open the palette.
2. Type `suspend tabs from <site>`. Check the normal results do not move, and that a "Do this…" row
   sits under them. Highlight it and press Enter.
3. Check the line, the listed tabs and "Suggested without AI". Press Enter again: nothing runs.
   Click "Do it".
4. Try `close tabs from <site>` with more than 10 tabs (a second confirmation, then Undo), `stash my
   <tag> tabs`, `group my tabs` (a follow-up question), `snooze this tab` (asks when).
5. Preview something, open another tab from that site, then click "Do it": a new preview appears and
   nothing changed.
6. Try `reset tagged`, `export my data`, `delete the <tag> tag`, `send my tabs to someone`.
7. Run `> Do this…`. Then turn Local AI on and repeat steps 2 to 4 in your own words.
8. Repeat step 2 in the popover over a web page and in the toolbar popup.

9. With Local AI off and then on: `close everything except <site>` (the line says "Keeps N from
   <site>" and lists both), `don't close <site>` (nothing is offered), and the same from the full
   Tagged tab in a second window (only that window is listed). Try your own wordings of "everything
   but" and check that none ever offers to close the site you named.
10. Close more than 10 tabs: the "Yes, close N tabs" button appears above the list, wakes after a
    moment, and Enter does not press it.

## Pass criteria

Nothing changes without a click on "Do it" (or the second confirmation). The list matches what
changed. Step 6 is refused. Private-site tabs never appear in a list.
