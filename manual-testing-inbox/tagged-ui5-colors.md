# UI-5: Theme picker and workspace tint (`tags-nofs`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/settings/LookScreen.tsx`, `themes/use-look.ts`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Settings: Color themes**, **What to try: Color themes**.

## Checks
- [ ] Look at all 14 themes once, in the dialog and in the full page.
- [ ] Point at a theme: Tagged changes. Move away or press Esc: the kept one is back.
- [ ] Keep one with Enter: the dialog, the popup and an open full page all change.
- [ ] Choose **Follow the computer** and switch the Mac between light and dark.
- [ ] The tint switch is kept after a reload. (The tint itself comes with the Workspaces screen.)

## Pass criteria

Every theme is readable, and trying one never keeps it.
