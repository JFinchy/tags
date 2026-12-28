# Search by when (`tags-smwq`)

Branch: `feat/r2-later`
Files changed: `domain/tabs/when.ts`, `domain/tabs/list.ts`, `domain/omnibox/`, `background/omnibox.ts`, `ui/next/tabs/`

## What to verify

Days in a search find what you really used then. Tests use made-up days; only you know what you did yesterday, and tests cannot type in Chrome's own address bar.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Tabs: Search by when** and **What to try: Search by when**.

## Steps
- [ ] In the dialog type `yesterday`. Compare with **What to try: Search by when**: the day is in green above the list, nothing is offered to create, and pages you used yesterday are there.
- [ ] A row that says **not saved** opens with Enter, and it is the right page.
- [ ] Add a word: `yesterday` and part of a title. Only matching pages stay.
- [ ] Type `last week`, and compare with **Tabs: Search by when**.
- [ ] Type `today`, then press **Search for the word “today” instead**: titles with the word are listed. Press **Use it as a date**: it is a day again.
- [ ] Type the name of a month: it is searched as a word.
- [ ] Do the first three in the full page.
- [ ] In the address bar type `t`, a space and `yesterday`: the same pages. Pick one marked **Not saved**: it opens. Type `"today"` with the quotes: it looks for the word.

## Pass criteria

Every page listed was used or saved on that day, and the dialog, full page and address bar list the same ones.
