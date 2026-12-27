# UI-5: Address bar (`tags-qqed`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/domain/omnibox/tab-list.ts`, `src/ui/next/next.tsx`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: Search from the address bar**. Chrome draws this list itself, so only the words and the order can match.

## Checks
- [ ] In the address bar type `t`, a space and a word from an open tab. Compare the first result with the first one in the dialog for the same word.
- [ ] Change the sort order in the dialog, then search in the address bar again: the order follows.
- [ ] Type a word that finds nothing and press Enter: Tagged opens in a tab with that search.
- [ ] Do that again with another word while that tab is open: the same tab shows the new search.
- [ ] Search for a word from a private site: it is not listed.

## Pass criteria

The first result is the same as in the dialog.
