# UI-0: Shared parts (`tags-bknm`)

Branch: `feat/tagged-ui`

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: New: tags that land** and **What to try: New: one line per page**.

## Checks
- [ ] Tags render in 3 sizes (`sm`, `md`, `lg`) with the cut end and punched hole in both dark and light themes; names with spaces, symbols, or `<script>` render as plain text.
- [ ] Rows render in `short`, `big`, and `grid` layouts; long titles truncate cleanly; RTL (`مرحبا بالعالم`) and emoji-only names render cleanly; site icon cross-fades into the checkbox on hover/selection.
- [ ] Menus near any window edge stay inside the viewport with an 8px margin.
- [ ] Focus rings appear only while moving by keyboard (`Tab` / arrow keys), never after a pointer click.
- [ ] Message bar displays Undo and Dismiss actions cleanly.
