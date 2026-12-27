# UI-5: Back up, import, reset and check saved pages (`tags-6q0l`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/settings/page/**`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Settings: Back up, import and reset**, **Settings: Check saved pages**.

## Checks
- [ ] Use a **test profile**, because this includes Reset.
- [ ] Export, reset, then restore the file: tags, notes and workspaces are back.
- [ ] Import a real OneTab, Toby, Session Buddy or Tabox file: **Look first** matches what is added. **Stop**, **Go on**, and **Undo this import** work.
- [ ] Read the **Deleted** and **Kept** lists after typing `reset`, then check that they are true.
- [ ] Save the same page twice and press **Join them**, then **Undo the last join**.
- [ ] **Check links** asks for access. Stop halfway and go on. Turn off Wi-Fi and try: it says you are offline.

## Pass criteria

Nothing is lost that the text did not name.
