# Tagged UI-6 looks: finished screens against the prototype

Branch: `fix/ui6-looks`
Files changed: see `git log` on the branch

## What to verify

`tests/parity/looks.spec.ts` compares the text, sizes, colors, lines and controls of the finished
screens with the prototype. It does not see hover, focus, an open list box, the toolbar popup or
narrow windows, and it cannot say whether the allowed differences are fine with you.

## Steps

1. Open `docs/reset/mockups/2026-12-ui-v2.html` (version 2.1) beside Tagged with the new interface on.
   Saved pages and the lists in Settings, Site and Ask show each site's real icon; a letter only
   when Chrome has none. Look at a black and a white icon in a dark and a light theme.
2. Compare History, Settings and each screen in it, Site, and Ask, in a dark and a light theme.
3. Settings, "Duplicates, groups and snooze": open "If a page is already open" with the mouse, wait a
   second, choose another value. Open it again and press Escape once.
4. Move the pointer over buttons and rows on each screen, and go through them with Tab.
5. Make the window narrower than 480 px, and open the toolbar popup.
6. Read the reasons in `tests/parity/looks-allowed.ts`. For each one you agree with, put the date in
   `approved`.

## Pass criteria

The screens look the same apart from sample data and the allowed differences. The list box takes the
choice, and Escape closes only its list. Nothing is cut off in the popup or a narrow window.
