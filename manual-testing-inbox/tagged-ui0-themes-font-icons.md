# UI-0: Colors, 14 themes, font and icons (`tags-d0t7`)

Branch: `feat/tagged-ui`

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: New: light** and **App map → Look** (all 14 themes).

## Checks
- [ ] With `ui.next` off, the old interface looks and behaves identically (none of `.tagged-next`, `instrument-sans.woff2`, or the 14 lazy theme CSS files load).
- [ ] With `ui.next` on, `NextApp` renders in Instrument Sans (no external network requests in DevTools Network tab).
- [ ] Switching macOS System Settings → Appearance between Dark and Light updates `.tagged-next` live between Graphite (`data-theme="dark"`) and Porcelain (`data-theme="light"`).
- [ ] Switching back via **Use the old interface** restores the old interface cleanly with zero leaked styles from `.tagged-next` (no changed fonts, colors, or box-sizing on the old UI).
- [ ] In DevTools Network tab, loading a specific theme (`data-theme-id`) fetches only that single `~220 B` CSS chunk under `popover/`.
