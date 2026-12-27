# UI-0: The four tabs and the empty frame (`tags-wj8e`)

Branch: `feat/tagged-ui`

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Ways in: Dialog over a page (⌥T)**, **Ways in: Toolbar button, for pages that allow no dialog**, **Ways in: Full page (⌥E)**, **What to try: Dialog and full page**, and **What to try: Settings in the palette**.

## Checks
- [ ] With `ui.next` off, the old interface is completely unchanged.
- [ ] With `ui.next` on, **Tabs**, **Tags**, **Workspaces**, and **Site** appear at the top of the dialog, toolbar popup, and full page with no separate Home button.
- [ ] Clicking **Tabs** from Settings, Shortcuts, or any other tab returns to the clean first screen.
- [ ] Press `?` (or the `?` icon) to open **Shortcuts**; confirm keys match `ACTION_TABLE` (`⌥T`, `⌥L`, `⌥F`, etc.). Press `Esc` once to close Shortcuts (dialog stays open), then `Esc` again to close the dialog.
- [ ] In the dialog, open **Settings → Private sites** (or Export/Import/Reset/GitHub/Test users); confirm **Open in full page** opens the full page at that exact spot in one press.
- [ ] Resize the full page to 1440, 760, and 480 wide (and test at 125% / 200% browser zoom); confirm zero clipped/overflowing tabs.
- [ ] Reload the extension while an in-page dialog is open; confirm closing shows the reload recovery message instead of `"Press Esc again"`.
- [ ] Click **Use the old interface** to confirm clean rollback.
