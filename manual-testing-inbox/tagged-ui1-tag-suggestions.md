# UI-1: Tag suggestions (`tags-b2y9`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/parts/TagSuggest.tsx`, `tag-rank.ts`, `tag-source.ts`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: New: tag suggestions**.

## Checks
- [ ] So far the field is only in **Settings → What Tagged has learned → Change** (on a tag habit). Type part of a tag there: the order matches the prototype for the same letters.
- [ ] Type a tag with one letter wrong, and “food” when you have #recipes: both are found.
- [ ] ↓, ↑, Enter, Tab and Esc work as in the prototype. Esc closes the list first, not the screen.
- [ ] With VoiceOver on, the marked suggestion is read out while moving.

## Pass criteria

The same letters give the same list in both.
