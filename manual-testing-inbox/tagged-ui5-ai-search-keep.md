# UI-5: AI, search, what’s worth keeping, learned habits (`tags-5vwx`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/settings/page/**`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Settings: AI**, **Settings: Search**, **Settings: What Tagged has learned**, **Tabs: Suggest tab groups**, **Tabs: What’s worth keeping?**.

## Checks
- [ ] With no AI: **Suggest tab groups** and **What’s worth keeping?** both work.
- [ ] Connect a real Ollama and choose a model. Then stop Ollama: the message says what is wrong.
- [ ] Tick a bookmark folder and press **Search these**: its pages are found in search.
- [ ] **Turn folder names into tags**, then **Undo folder tags**.
- [ ] Turn on **Search by meaning**: progress, **Stop**, and trying again work.
- [ ] In **What’s worth keeping?**, move a tab to the other pile, press the button, then **Undo**: all come back.
- [ ] **Take back access to all sites** names what it turns off, and asks twice.

## Pass criteria

Nothing closes or moves before a button is pressed, and all of it works with no AI.
