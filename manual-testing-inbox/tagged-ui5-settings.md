# UI-5: Settings and tidy tabs (`tags-lw33`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/settings/**`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Settings: All settings**, **Settings: Closing idle tabs**, **Settings: Duplicates, groups and snooze**, **Settings: Memory and low power**.

## Checks
- [ ] Every row opens its screen in the full page and in the real toolbar popup (no automatic test can open that one). Backup opens the full page from the popup. Esc goes back to the list, then out.
- [ ] In the dialog, a row marked **Full page** opens the full page at that screen with one press.
- [ ] Turn on **Closing idle tabs**. Press **Keep open** on a tab under **Next to go**: it moves to **Kept open**, and is still there after restarting Chrome.
- [ ] Press **Save and close** on one tab, then **Undo**.
- [ ] Turn low power on: a leaf appears at the top. Turn it off.
- [ ] Turn on **Lighten open pages** and **Pause extensions**: Chrome asks each time. Say no once: the switch stays off.
- [ ] Remove a permission in chrome://extensions while the screen is open: the switch follows.
- [ ] **Run setup again** and **Test users** open the old interface at the right place, and you can come back.

## Pass criteria

No setting of the old interface is missing, and each one is kept after a reload.
