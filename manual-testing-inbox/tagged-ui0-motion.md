# UI-0: Motion (`tags-ukhi`)

Branch: `feat/tagged-ui`

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → tag swing, row glide, and sliding nav pill.

## Checks
- [ ] Pressing a tag or action rapidly cancels the previous animation cleanly (no piling or visual jitter).
- [ ] Closing the dialog mid-flight leaves no lingering animations.
- [ ] Typing and arrow keys never animate.
- [ ] With macOS Reduce Motion turned on, all animations and transitions turn off immediately.
